// name-boat: names a boat with AI, embeds it, finds its twin and assigns a fleet.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });

type AiResult = {
  name: string;
  description_en: string;
  offensive: boolean;
  constellation_name: string;
};

const TIMEOUT_MS = 8000;
const SIMILARITY_JOIN = 0.8;

const prompt = (sentence: string) => `You name boats for a hackathon in Manta, Ecuador.
A builder described their project in one sentence (Spanish or English):
"""${sentence}"""
Return JSON with:
- name: a playful Spanish boat name, 2-5 words, Manta / sea / port themed (e.g. "El Cevichero Errante"). No quotes, no emojis.
- description_en: one short neutral English sentence describing the project (max 20 words).
- offensive: true only if the sentence is hateful, sexual, violent, or harassing.
- constellation_name: a poetic Spanish constellation name for a group of similar projects (e.g. "La Red de los Pescadores de Datos").`;

async function callGemini(sentence: string, key: string): Promise<AiResult> {
  const res = await fetch(
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
    {
      method: "POST",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt(sentence) }] }],
        generationConfig: {
          responseMimeType: "application/json",
          responseSchema: {
            type: "OBJECT",
            properties: {
              name: { type: "STRING" },
              description_en: { type: "STRING" },
              offensive: { type: "BOOLEAN" },
              constellation_name: { type: "STRING" },
            },
            required: ["name", "description_en", "offensive", "constellation_name"],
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
  return JSON.parse(text) as AiResult;
}

async function callDeepSeek(sentence: string, key: string): Promise<AiResult> {
  const res = await fetch("https://api.deepseek.com/chat/completions", {
    method: "POST",
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: "deepseek-chat",
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: "Reply with a single JSON object only." },
        { role: "user", content: prompt(sentence) },
      ],
    }),
  });
  if (!res.ok) throw new Error(`deepseek ${res.status}: ${await res.text()}`);
  const data = await res.json();
  return JSON.parse(data?.choices?.[0]?.message?.content ?? "") as AiResult;
}

async function nameWithAi(sentence: string): Promise<AiResult | null> {
  const gemini = Deno.env.get("GEMINI_API_KEY");
  if (gemini) {
    try {
      return await callGemini(sentence, gemini);
    } catch (e) {
      console.error("gemini failed", e);
    }
  }
  const deepseek = Deno.env.get("DEEPSEEK_API_KEY");
  if (deepseek) {
    try {
      return await callDeepSeek(sentence, deepseek);
    } catch (e) {
      console.error("deepseek failed", e);
    }
  }
  return null;
}

const embedder = new Supabase.ai.Session("gte-small");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);

  try {
    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      { auth: { persistSession: false } },
    );

    const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!jwt) return json({ ok: false, error: "missing_auth" }, 401);
    const { data: userData, error: userErr } = await admin.auth.getUser(jwt);
    if (userErr || !userData?.user) return json({ ok: false, error: "invalid_auth" }, 401);

    const { boat_id } = await req.json().catch(() => ({}));
    if (!boat_id) return json({ ok: false, error: "missing_boat_id" }, 400);

    const { data: boat, error: boatErr } = await admin
      .from("boats")
      .select("id, user_id, sentence, ai_name, description_en")
      .eq("id", boat_id)
      .single();
    if (boatErr || !boat) return json({ ok: false, error: "boat_not_found" }, 404);
    if (boat.user_id !== userData.user.id) return json({ ok: false, error: "not_owner" }, 403);

    // 1) AI naming (never fatal)
    const ai = await nameWithAi(boat.sentence);
    const flagged = ai?.offensive === true;
    const ai_name = ai?.name?.trim() || boat.ai_name || null;
    const description_en = ai?.description_en?.trim() || boat.description_en || null;

    // 2) Embedding (description_en, or raw sentence as fallback)
    let embedding: number[] | null = null;
    try {
      const out = await embedder.run(description_en ?? boat.sentence, {
        mean_pool: true,
        normalize: true,
      });
      embedding = Array.from(out as ArrayLike<number>);
    } catch (e) {
      console.error("embedding failed", e);
    }

    const update: Record<string, unknown> = { ai_name, description_en, flagged };
    if (embedding) update.embedding = JSON.stringify(embedding);
    const { error: updErr } = await admin.from("boats").update(update).eq("id", boat.id);
    if (updErr) throw updErr;

    // 3) Twin + fleet (skip for flagged or un-embedded boats)
    let twin_id: string | null = null;
    let similarity: number | null = null;
    let fleet_id: number | null = null;

    if (!flagged && embedding) {
      const { data: match, error: matchErr } = await admin.rpc("match_twin", { boat: boat.id });
      if (matchErr) console.error("match_twin failed", matchErr);
      const top = Array.isArray(match) ? match[0] : null;
      if (top) {
        twin_id = top.twin_id;
        similarity = top.similarity;
      }

      if (twin_id && similarity !== null && similarity > SIMILARITY_JOIN) {
        const { data: twin } = await admin.from("boats").select("fleet_id").eq("id", twin_id).single();
        fleet_id = twin?.fleet_id ?? null;
      }

      if (fleet_id === null) {
        const { data: fleet, error: fleetErr } = await admin
          .from("constellations")
          .insert({ name: ai?.constellation_name?.trim() || `Constelación de ${ai_name ?? "un barco"}` })
          .select("id")
          .single();
        if (fleetErr) console.error("constellation insert failed", fleetErr);
        fleet_id = fleet?.id ?? null;
        // Very similar twin without a fleet sails with us into the new constellation.
        if (fleet_id !== null && twin_id && similarity !== null && similarity > SIMILARITY_JOIN) {
          await admin.from("boats").update({ fleet_id }).eq("id", twin_id).is("fleet_id", null);
        }
      } else {
        await admin.from("constellations").update({ updated_at: new Date().toISOString() }).eq("id", fleet_id);
      }

      await admin.from("boats").update({ twin_id, fleet_id }).eq("id", boat.id);
    }

    return json({
      ok: true,
      boat_id: boat.id,
      ai_name,
      description_en,
      flagged,
      twin_id,
      similarity,
      fleet_id,
      ai_used: ai !== null,
    });
  } catch (e) {
    console.error("name-boat error", e);
    return json({ ok: false, error: String((e as Error)?.message ?? e) }, 500);
  }
});
