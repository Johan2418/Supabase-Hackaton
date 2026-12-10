# Del Puerto al Cielo

> **You arrive as a boat, you leave as a star.**
> A live, shared sky for the builders of Supabase Builder Day Manta.

**Live demo:** https://del-puerto-al-cielo.vercel.app · **Big screen:** [/screen](https://del-puerto-al-cielo.vercel.app/screen)

Each builder scans a QR code, joins anonymously, writes **one sentence** about what they are building, and picks a color. Their project sets sail as a boat in the sea of Manta. AI names the boat, finds its "hackathon twin", and groups similar projects into fleets. As the real sun sets over Ecuador, the boats light their lanterns, the lanterns rise, and the fleets become named **constellations**.

The sky follows **real Ecuador time** (fixed UTC-5, never the device clock), and the event itself spans the real sunset, so the scene changes while people build.

## What you can do

| On your phone (`/`) | On the big screen (`/screen`) |
|---|---|
| Sail your boat: one sentence + a color | Live sea and sky that never stops moving |
| Tap any boat: **Me interesa** or **Bocinazo / Guiño** (vibrates the owner's phone, with sound) | Ripples, sparkles and a live event feed |
| **✨ Brillar**: send a burst of light to every screen | Shooting star + "¡Zarpó …!" when someone joins |
| **🎣 Pescar una idea**: catch a random builder's project and connect | "Constelaciones de esta noche" legend |
| **🌠 Atrapa la estrella fugaz**: every 20 s at night, first tap wins | Top 3 star catchers |
| See your AI name, your twin and your constellation | QR code to join |

**Presenter mode (`/captain`)**: only the owner account can take control of the sky. The **Del día a la noche** button runs a 45-second sunset time-lapse on every device and ends with a cinematic finale. The captain can also scrub the hour, freeze it, or return to real time (it also returns on its own after a few minutes).

## Built with Supabase

| Feature | How it is used |
|---|---|
| **Auth** | Anonymous sign-in for builders (zero friction), email magic link for the presenter |
| **Database + RLS** | Boats, constellations, interactions and a single `sky_state` row that only the owner can update. Column-level grants keep raw sentences and user IDs private; the public reads go through the `boats_public` view |
| **pgvector** | 384-dimension embeddings for twin matching (`match_twin`) and fleet clustering |
| **Edge Functions** | `name-boat`: Gemini names the boat, translates and moderates the sentence, then embeds it with the built-in `gte-small` model. `constellations`: reclusters fleets by similarity and asks Gemini for poetic constellation names |
| **pg_cron + pg_net** | Runs the constellation curation every 2 minutes |
| **Realtime** | Postgres changes for boats, constellations and the sky; Broadcast for horns, shine, fishing and the shooting-star game; Presence for the "online now" count |
| **Storage** | Optional flag photo for your boat |
| **RPCs** | `interact()` enforces limits on the backend: one interest per pair, a 20-second horn cooldown, no self-targeting |

AI never blocks entry: if the model fails, the boat sails as "Barco #N" and gets named later. Offensive sentences are flagged and hidden from the big screen.

## Stack

Vite + React + TypeScript, HTML canvas (no game engine), `@supabase/supabase-js` v2, Gemini 2.5 Flash, deployed on Vercel.

## Run locally

```bash
npm install
cp .env.example .env.local   # fill in VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY, VITE_OWNER_EMAIL
npm run dev
```

Backend setup (see `supabase/README.md`):

1. Run `supabase/migrations/0001_init.sql` and `supabase/seed.sql` in the SQL Editor.
2. Enable **Anonymous** and **Email** sign-ins.
3. Set the secrets `GEMINI_API_KEY` and `CRON_SECRET`, then deploy `name-boat` and `constellations` (the latter with `--no-verify-jwt`).
4. Run `supabase/migrations/0002_constellations_cron.sql`, replacing `__CRON_SECRET__` with your secret.

## Project structure

```
src/
  components/   Scene (canvas sea + sky), HarborFeed
  effects/      Arrival, Shine, Fishing, MeteorGame, Finale, horn sounds
  hooks/        useBoats, useSky, useHarbor (Realtime)
  lib/          sky.ts (Ecuador time + palettes), supabase client, types
  pages/        Home (phone), Screen (big screen), Captain (presenter)
supabase/
  migrations/   schema, RLS, RPCs, cron
  functions/    name-boat, constellations
docs/CONTRACT.md  shared backend/frontend contract
```

---

Built in 90 minutes at **Supabase Builder Day — Manta, Ecuador** (December 10, 2026).

*Llegaron como barcos. Se van como estrellas.*
