# Del Puerto al Cielo — shared contract (backend <-> frontend)

"You arrive as a boat, you leave as a star." Builders scan a QR, sign in anonymously, write ONE sentence about what they build + pick a color. Day: boats in the sea of Manta. Dusk: lanterns. Night: stars; fleets become constellations. Sky follows real Ecuador time (fixed UTC-5, never device time).

## Tables (schema public)

### boats
| column | type | notes |
|---|---|---|
| id | uuid pk default gen_random_uuid() | |
| user_id | uuid unique not null default auth.uid() | FK auth.users, never exposed to other users |
| boat_no | bigint generated always as identity | "Barco #N" fallback name |
| sentence | text not null, 3..140 chars | raw text, owner-only visibility |
| color | text not null, hex `#rrggbb` | |
| ai_name | text null | set by edge function |
| description_en | text null | set by edge function |
| flagged | boolean default false | offensive -> hidden from public |
| embedding | vector(384) null | gte-small |
| twin_id | uuid null | most similar boat |
| fleet_id | int null | fk constellations.id |
| interest_count | int default 0 | |
| horn_count | int default 0 | |
| flag_url | text null | Storage public URL (bucket `flags`) |
| is_seed | boolean default false | |
| created_at | timestamptz default now() | |

RLS: insert/update own row only (user_id = auth.uid()); users may only update `sentence`, `color`, `flag_url` (AI columns via service role only). Public reads go through view `boats_public`.

### view boats_public (security invoker off / definer-style view readable by anon+authenticated)
`id, boat_no, display_name (coalesce(ai_name, 'Barco #'||boat_no)), description_en, color, twin_id, fleet_id, interest_count, horn_count, flag_url, is_seed, created_at` — excludes flagged rows, user_id, sentence, embedding.

### constellations
`id int pk, name text, updated_at timestamptz`.

### sky_state (single row id=1)
| column | type |
|---|---|
| id | int pk check (id=1) |
| mode | text 'real' or 'override' |
| base_hour | numeric — Ecuador hour (0..24, fractional) at anchor_at |
| speed | numeric — sky hours advanced per real minute (0 = frozen) |
| anchor_at | timestamptz |
| expires_at | timestamptz — auto-return to real time after this |
| updated_at | timestamptz |

RLS: select for everyone; update ONLY when `auth.jwt()->>'email' = 'jhonsuarez1612@gmail.com'` and `coalesce((auth.jwt()->>'is_anonymous')::boolean,false) = false`.

Client hour computation:
```
if mode='override' and now < expires_at: hour = (base_hour + speed * minutesSince(anchor_at)) mod 24
else: hour = Ecuador hour from Date.now() (UTC-5 fixed)
```

### interactions
`id bigint identity, from_boat uuid, to_boat uuid, kind text ('interest'|'horn'), created_at`.

## RPCs (security definer, callable by authenticated incl. anonymous)
- `my_boat()` -> the caller's full boats row (incl. sentence) or null.
- `interact(target uuid, kind text)` -> json `{ok bool, reason text}`. interest: once per (from,to), increments interest_count. horn: cooldown 20s per sender, increments horn_count. Cannot target own boat.

## Realtime
- Postgres changes publication: `boats`, `sky_state`, `constellations` (clients may refetch `boats_public` on any boats change).
- Broadcast channel `harbor`, event `horn`: payload `{from_boat, to_boat, kind: 'horn'|'wink'}` — sent by the client after a successful `interact(...,'horn')`. The target phone vibrates (`navigator.vibrate`), big screen shows an effect.
- Presence on channel `harbor`: `{boat_id}` for "online now" count.

## Edge function `name-boat`
POST `{ boat_id }` with user JWT. Uses Gemini Flash (`GEMINI_API_KEY` secret) to return `{name (Spanish, playful, Manta/sea themed, e.g. "El Cevichero Errante"), description_en, offensive bool}`; embeds description_en with `Supabase.ai.Session('gte-small')`; stores; sets twin_id via nearest neighbour (rpc `match_twin`); fleet assignment: join twin's fleet if similarity > 0.8 else new fleet. Never blocks: client calls it fire-and-forget; on failure the boat keeps "Barco #N".

## Routes (frontend)
- `/` phone: landing (live scene background, "Zarpa tu barco") -> anonymous sign-in -> form (sentence + color) -> my boat in the scene, tap boats for card.
- `/screen` big screen: view-only full-screen scene, always moving, shows QR to the site.
- `/captain` owner login (email OTP magic link) + presenter controls (time-lapse, +1h, back to real time).
