# Supabase backend
1. SQL Editor: run `migrations/0001_init.sql`, then `seed.sql` (both re-runnable).
2. Dashboard > Authentication > Sign In / Providers: enable **Anonymous sign-ins** and **Email** (magic link for `/captain`).
3. Secrets: `npx supabase secrets set GEMINI_API_KEY=... --project-ref refeyqaiwhezcwztusse` (optional `DEEPSEEK_API_KEY`).
4. Deploy: `npx supabase functions deploy name-boat --project-ref refeyqaiwhezcwztusse`
5. Client: read boats via view `boats_public`; own row via `rpc('my_boat')`; after insert call `functions.invoke('name-boat', { body: { boat_id } })` fire-and-forget.
