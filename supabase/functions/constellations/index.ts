// constellations: periodic curation. Clusters embedded boats by cosine similarity,
// reassigns fleets, names changed clusters with Gemini, removes empty constellations.
// Called by pg_cron (deploy with --no-verify-jwt). Auth: header x-cron-secret == env CRON_SECRET.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const THRESHOLD = Number(Deno.env.get("CONSTELLATION_THRESHOLD") ?? "0.82");
const MAX_SIZE = 6;
const GEMINI_TIMEOUT_MS = 10000;
const EMPTY_GRACE_MS = 60_000; // don't delete rows created moments ago by name-boat

type Boat = {
  id: string;
  fleet_id: number | null;
  ai_name: string | null;
  description_en: string | null;
  vec: number[];
};

type Cluster = {
  members: Boat[];
  centroid: number[];
  id: number | null;
  isNew: boolean;
  changed: boolean;
  name?: string;
};

const parseVec = (v: unknown): number[] | null => {
  try {
    const arr = typeof v === "string" ? JSON.parse(v) : v;
    return Array.isArray(arr) && arr.length > 0 ? arr.map(Number) : null;
  } catch {
    return null;
  }
};

const normalize = (v: number[]) => {
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => x / n);
};

const dot = (a: number[], b: number[]) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};

function recomputeCentroid(c: Cluster) {
  const dim = c.members[0].vec.length;
  const sum = new Array(dim).fill(0);
  for (const m of c.members) for (let i = 0; i < dim; i++) sum[i] += m.vec[i];
  c.centroid = normalize(sum);
}

function greedyCluster(boats: Boat[]): Cluster[] {
  const clusters: Cluster[] = [];
  for (const b of boats) {
    let best: Cluster | null = null;
    let bestSim = -1;
    for (const c of clusters) {
      if (c.members.length >= MAX_SIZE) continue;
      const sim = dot(b.vec, c.centroid);
      if (sim >= THRESHOLD && sim > bestSim) {
        best = c;
        bestSim = sim;
      }
    }
    if (best) {
      best.members.push(b);
      recomputeCentroid(best);
    } else {
      clusters.push({ members: [b], centroid: b.vec, id: null, isNew: false, changed: false });
    }
  }
  return clusters;
}

const FALLBACK_STARS = ["del Faro", "de la Marea", "del Ancla", "de la Gaviota", "del Atún", "de la Brújula"];
const fallbackName = (n: number) => `Constelación ${FALLBACK_STARS[n % FALLBACK_STARS.length]} ${n + 1}`;

async function nameClusters(clusters: Cluster[], key: string): Promise<Map<number, string>> {
  const groups = clusters
    .map((c, i) =>
      `Group ${i}:\n` +
      c.members.map((m) => `- ${m.description_en ?? m.ai_name ?? "a hackathon project"}`).join("\n")
    )
    .join("\n\n");
  const prompt = `You name constellations in the night sky over Manta, Ecuador, during a hackathon.
Each group below is a cluster of similar hackathon projects. For EACH group return a poetic Spanish
constellation name, 3-5 words, sea / sky / fishing-port / Manta themed, reflecting what the projects
have in common (e.g. "La Red de los Pescadores de Datos"). No quotes, no emojis. Names must be distinct.

${groups}

Return a JSON array with one object per group: { "index": <group number>, "name": <name> }.`;

  const res = await fetch(
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
    {
      method: "POST",
      signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: "application/json",
          responseSchema: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              properties: {
                index: { type: "INTEGER" },
                name: { type: "STRING" },
              },
              required: ["index", "name"],
            },
          },
          thinkingConfig: { thinkingBudget: 0 },
        },
      }),
    },
  );
  if (!res.ok) throw new Error(`gemini ${res.status}: ${await res.text()}`);
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error("gemini: empty response");
  const out = new Map<number, string>();
  for (const r of JSON.parse(text) as { index: number; name: string }[]) {
    const name = String(r?.name ?? "").trim();
    if (Number.isInteger(r?.index) && name) out.set(r.index, name.slice(0, 80));
  }
  return out;
}

Deno.serve(async (req) => {
  const secret = Deno.env.get("CRON_SECRET");
  if (!secret || req.headers.get("x-cron-secret") !== secret) {
    return json({ ok: false, error: "unauthorized" }, 401);
  }

  const started = Date.now();
  try {
    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      { auth: { persistSession: false } },
    );

    const [boatsRes, usedRes, constRes] = await Promise.all([
      admin
        .from("boats")
        .select("id, fleet_id, ai_name, description_en, embedding, created_at")
        .eq("flagged", false)
        .eq("is_seed", false)
        .not("embedding", "is", null)
        .order("created_at", { ascending: true }),
      admin.from("boats").select("fleet_id, is_seed").not("fleet_id", "is", null),
      admin.from("constellations").select("id, updated_at"),
    ]);
    if (boatsRes.error) throw boatsRes.error;
    if (usedRes.error) throw usedRes.error;
    if (constRes.error) throw constRes.error;

    // Seed constellations are never reused, renamed or deleted.
    const seedFleets = new Set<number>(
      (usedRes.data ?? []).filter((r) => r.is_seed).map((r) => r.fleet_id as number),
    );

    const boats: Boat[] = [];
    for (const r of boatsRes.data ?? []) {
      const vec = parseVec(r.embedding);
      if (!vec) continue;
      boats.push({
        id: r.id,
        fleet_id: r.fleet_id,
        ai_name: r.ai_name,
        description_en: r.description_en,
        vec: normalize(vec),
      });
    }

    // Previous membership (embedded boats only) per fleet.
    const prev = new Map<number, Set<string>>();
    for (const b of boats) {
      if (b.fleet_id === null) continue;
      if (!prev.has(b.fleet_id)) prev.set(b.fleet_id, new Set());
      prev.get(b.fleet_id)!.add(b.id);
    }

    const clusters = greedyCluster(boats);

    // Reuse ids: biggest clusters claim first; majority of members must share the fleet.
    const claimed = new Set<number>();
    const order = [...clusters].sort((a, b) => b.members.length - a.members.length);
    for (const c of order) {
      const counts = new Map<number, number>();
      for (const m of c.members) {
        if (m.fleet_id !== null && !seedFleets.has(m.fleet_id)) {
          counts.set(m.fleet_id, (counts.get(m.fleet_id) ?? 0) + 1);
        }
      }
      let bestId: number | null = null;
      let bestCount = 0;
      for (const [id, n] of counts) {
        if (!claimed.has(id) && n > bestCount) {
          bestId = id;
          bestCount = n;
        }
      }
      if (bestId !== null && bestCount * 2 > c.members.length) {
        c.id = bestId;
        claimed.add(bestId);
        const before = prev.get(bestId) ?? new Set<string>();
        c.changed = before.size !== c.members.length || c.members.some((m) => !before.has(m.id));
      } else {
        c.isNew = true;
        c.changed = true;
      }
    }

    // Name changed/new clusters with >= 2 boats in one batched Gemini call.
    const toName = clusters.filter((c) => c.changed && c.members.length >= 2);
    let aiUsed = false;
    const key = Deno.env.get("GEMINI_API_KEY");
    if (toName.length && key) {
      try {
        const names = await nameClusters(toName, key);
        toName.forEach((c, i) => {
          const n = names.get(i);
          if (n) c.name = n;
        });
        aiUsed = names.size > 0;
      } catch (e) {
        console.error("gemini naming failed", e);
      }
    }
    let fb = 0;
    for (const c of toName) if (!c.name) c.name = fallbackName(fb++);
    for (const c of clusters) {
      if (c.isNew && !c.name) {
        const m = c.members[0];
        c.name = m.ai_name ? `La Estrella de ${m.ai_name}` : fallbackName(fb++);
      }
    }

    // Create new constellation rows.
    const now = new Date().toISOString();
    const newClusters = clusters.filter((c) => c.isNew);
    if (newClusters.length) {
      const { data, error } = await admin
        .from("constellations")
        .insert(newClusters.map((c) => ({ name: c.name!, updated_at: now })))
        .select("id");
      if (error) throw error;
      // PostgREST returns bulk-insert rows in input order.
      newClusters.forEach((c, i) => (c.id = data?.[i]?.id ?? null));
    }

    // Reassign boats + rename changed existing constellations.
    const writes: PromiseLike<unknown>[] = [];
    let moved = 0;
    for (const c of clusters) {
      if (c.id === null) continue;
      const ids = c.members.filter((m) => m.fleet_id !== c.id).map((m) => m.id);
      if (ids.length) {
        moved += ids.length;
        writes.push(admin.from("boats").update({ fleet_id: c.id }).in("id", ids).then((r) => {
          if (r.error) console.error("boat update failed", r.error);
        }));
      }
      if (!c.isNew && c.changed) {
        const patch: Record<string, unknown> = { updated_at: now };
        if (c.name) patch.name = c.name;
        writes.push(admin.from("constellations").update(patch).eq("id", c.id).then((r) => {
          if (r.error) console.error("constellation update failed", r.error);
        }));
      }
    }
    await Promise.all(writes);

    // Delete constellations left without boats (never seed ones, never brand-new ones).
    const { data: stillUsed, error: usedErr } = await admin
      .from("boats")
      .select("fleet_id")
      .not("fleet_id", "is", null);
    if (usedErr) throw usedErr;
    const used = new Set<number>((stillUsed ?? []).map((r) => r.fleet_id as number));
    const cutoff = Date.now() - EMPTY_GRACE_MS;
    const emptyIds = (constRes.data ?? [])
      .filter((c) =>
        !used.has(c.id) && !seedFleets.has(c.id) && new Date(c.updated_at).getTime() < cutoff
      )
      .map((c) => c.id);
    if (emptyIds.length) {
      const { error } = await admin.from("constellations").delete().in("id", emptyIds);
      if (error) console.error("constellation delete failed", error);
    }

    return json({
      ok: true,
      boats: boats.length,
      clusters: clusters.length,
      multi: clusters.filter((c) => c.members.length >= 2).length,
      created: newClusters.length,
      renamed: toName.length,
      moved,
      deleted: emptyIds.length,
      ai_used: aiUsed,
      threshold: THRESHOLD,
      ms: Date.now() - started,
      constellations: clusters.map((c) => ({
        id: c.id,
        name: c.name ?? null,
        size: c.members.length,
        changed: c.changed,
      })),
    });
  } catch (e) {
    console.error("constellations error", e);
    return json({ ok: false, error: String((e as Error)?.message ?? e) }, 500);
  }
});
