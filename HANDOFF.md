# Horserace Bot — Handoff

Standalone chatbot that answers questions about **Thoro-Graph race-card data**
(race shapes, past performances, trainer stats, breeding, TG figures). Built one
milestone at a time. This doc is the source of truth for picking the work back up.

_Last updated: end of the session that completed Milestone 2 and got the live
ingestion pipeline working end-to-end._

---

## TL;DR — where things stand

- **M1 (scaffold + DB schema): done.**
- **M2 (ingestion pipeline + eval): done and verified.** The live Anthropic
  extraction path was debugged and works (3 bugs fixed — see "Bugs fixed").
- **Supabase project is live** and migrated (`0001` + `0002`).
- **In flight:** running the full 184-page card through the pipeline into Supabase.
- **M3 (chat API + query tools + web UI): not started.** This is the next build.

---

## What this is / decisions already made

- **Standalone** app (not part of the green-phoenix dashboard).
- Stack: **Next.js 16** (App Router, Turbopack) + React 19 + TypeScript, **Tailwind
  v4**, **Supabase** (Postgres), **Anthropic SDK**.
- Extraction approach: **LLM-assisted** (Claude reads each layout-preserved PDF
  page → structured JSON). Chosen because the text is messy two-column monospace
  with OCR artifacts; deterministic parsing was rejected.
- Data model: **shared reference dataset** (public-read RLS; writes via
  service-role / direct Postgres). Not per-user.
- Scope: reusable for future cards (drop a new card markdown in `data/cards/`).
- Handles both **factual lookups** and **handicapping analysis**.

---

## Repo / where the code lives

- **Dedicated repo:** `teamgreenstudios/horserace-bot` (created, currently empty —
  the prior cloud session had **read-only** GitHub access and could not push).
- The code was developed in a subfolder `horserace-bot/` inside the
  `teamgreenstudios/green-phoenix` repo on branch `claude/quirky-cray-rSmZg`, and
  delivered to the user as a zip. The user's local copy is at:
  `C:\Users\Rob\Documents\Claude\Code\Horserace Chatbot`.
- **Action for the new session:** push this project to
  `teamgreenstudios/horserace-bot` (its own repo root, not a subfolder). The
  local folder is already the project root (`package.json` at top).

---

## Supabase (already provisioned)

- **Org:** `Team Green Studios` (`ebmjgjfrcipgeumftnzl`)
- **Project:** `horserace-bot` — ref **`othbcpfwgrblcwlrtzgu`**
- **URL:** `https://othbcpfwgrblcwlrtzgu.supabase.co`
- **Publishable key:** `sb_publishable_hfV7runxr_bxqS9WGgtyWg_Aio-rTpU`
- **Migrations applied:** `0001_init` (8 tables, RLS public-read, service-role
  write) and `0002_harden_set_updated_at` (revokes EXECUTE on the trigger fn;
  security advisors are clean).
- **DB password / service-role key / `DATABASE_URL`:** held by the user only —
  not in the repo. `DATABASE_URL` is the Session-pooler URI:
  `postgresql://postgres.othbcpfwgrblcwlrtzgu:[PASSWORD]@aws-0-us-east-1.pooler.supabase.com:5432/postgres`

---

## Project layout

```
app/                     Next.js app (status landing page only so far)
lib/
  anthropic.ts           Anthropic client + model defaults
  supabase/{client,server,admin,env}.ts
  types.ts               TS shapes mirroring the schema
ingest/
  split.ts               page splitter + classifier (race-summary | horse-detail)
  schema.ts              Zod schemas for extraction output
  normalize.ts           ISO dates, track-code split, fractional lengths, figures
  extract.ts             Claude tool-use extraction (STREAMING, prompt-cached)
  db.ts                  pg pool over DATABASE_URL
  load.ts                transactional loader; detail pages matched to entries by name
  run.ts                 orchestrator (flags: --dry-run --no-db --pages --limit --fixtures)
  eval.ts                7 hand-verified facts vs the DB
  load-env.ts            loads .env.local then .env
  fixtures/page-1.json, page-17.json   pre-extracted Race 1 + Storming (no-API path)
supabase/migrations/0001_init.sql, 0002_harden_set_updated_at.sql
data/cards/FRIDAY_SARATOGA1.md         the test card (Saratoga 06/05/26, 184 pages)
```

---

## How to run

```bash
npm install

# .env.local (NOT committed) needs:
#   ANTHROPIC_API_KEY=...
#   ANTHROPIC_INGEST_MODEL=claude-sonnet-4-6   (default; cheaper than Opus)
#   DATABASE_URL=postgres://...                (Supabase session pooler)
#   NEXT_PUBLIC_SUPABASE_URL=https://othbcpfwgrblcwlrtzgu.supabase.co
#   NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_hfV7runxr_bxqS9WGgtyWg_Aio-rTpU

# Ingest (idempotent on source_filename — deletes + reloads the whole card):
npm run ingest -- data/cards/FRIDAY_SARATOGA1.md            # full card
npm run ingest -- data/cards/FRIDAY_SARATOGA1.md --dry-run  # split/classify only
npm run ingest -- data/cards/FRIDAY_SARATOGA1.md --no-db    # extract+validate, no write
npm run ingest -- data/cards/FRIDAY_SARATOGA1.md --pages=1-1
npm run ingest -- data/cards/FRIDAY_SARATOGA1.md --fixtures=ingest/fixtures  # no API

npm run eval        # 7/7 hand-verified facts against the DB
npm run dev         # http://localhost:3000
npm run build       # passes
```

A clean full run is roughly **14 races, ~130 entries, several hundred past lines**,
plus non-zero `horse_profiles / trainer_stats / tg_monthly` from the 146 detail
pages. Some `parse_warnings` rows are normal (OCR `??`/`XX`). `npm run eval` → 7/7.

---

## Bugs fixed while getting the live path working (don't regress these)

1. **`input_schema.type: Field required`** — `zodToJsonSchema(schema, "Name")`
   emits a `$ref`-wrapped doc with no top-level `type`. Fixed with
   `toInputSchema()` (`$refStrategy: "none"` + strip `$schema`).
2. **`entries Required` (Zod)** — dense pages exceeded `max_tokens: 8192`, so the
   tool call truncated. Raised to **32000** + explicit `stop_reason==="max_tokens"`
   error.
3. **`Streaming is required ...`** — non-streaming API rejects high-`max_tokens`
   calls. Switched to `client.messages.stream(...).finalMessage()`.

---

## Known environment limitations of the PREVIOUS (cloud) session

These are why some things were done by hand/zip rather than pushed. A local
session with the user's machine/credentials should not hit them:

- **GitHub read-only** → couldn't push; code shipped via zip + patches.
- **Empty SSH signing key** (`/home/claude/.ssh/commit_signing_key.pub` is 0 bytes)
  → all commits show **Unverified**. Re-sign locally if desired:
  `git rebase --exec "git commit --amend --no-edit -S" origin/main`.
- **Supabase MCP org scope** had to be re-auth'd to reach `Team Green Studios`.
- **No `ANTHROPIC_API_KEY`** exposed to scripts → live extraction couldn't be run
  from the cloud session (only verified via fixtures).

---

## Next steps (in order)

1. **Finish/confirm the full-card ingest** into Supabase; run `npm run eval` (7/7);
   spot-check `entries` / `past_lines` / `horse_profiles` in the dashboard.
2. **Push to `teamgreenstudios/horserace-bot`** (dedicated repo, project at root).
3. **Milestone 3 — chatbot:**
   - Query layer: Claude **tool-use over the DB** (not free SQL to users). Tools:
     `find_entries(race?, horse?, jockey?, trainer?)`,
     `get_entry_detail(entry_id)`, `compare_entries(race_number)`, and a guarded
     read-only `run_readonly_sql`.
   - System prompt encodes Thoro-Graph vocabulary (TG figures, "shape",
     lengths-back, ITM, class codes MSW/AOC/STK/ALW/CLM).
   - `app/api/chat` route (streamed) + a minimal Next.js chat UI with a race
     selector. Frame analysis answers as "from the data, not betting advice."
   - Uses `CHAT_MODEL` (default `claude-opus-4-8`).
4. **PWA/deploy** to Vercel (optional, later).

---

## Conventions / gotchas

- This is **Next.js 16**: middleware file is `proxy.ts` (not used yet here);
  read `node_modules/next/dist/docs/` before using unfamiliar APIs.
- Ingestion uses a **direct Postgres connection** (`pg` + `DATABASE_URL`), not
  supabase-js — better for bulk writes. The app reads via supabase-js.
- The loader is **idempotent per `source_filename`**: it deletes the card (cascade)
  and reloads. Re-running ingest replaces, never duplicates.
- `tsx` runs the ingest scripts; they use **relative imports** for `lib/*` (the
  `@/*` alias is for the Next app).
- 24 pages classify as `unknown` (continuation pages) and are skipped — a known,
  acceptable gap for now.
- **Rate limits / cost:** the Anthropic org is on **Tier 1** for `claude-sonnet-4-6`
  (~8k output-tok/min, 50 req/min). The live extraction path must run at
  `--concurrency=1` with retry-after backoff (`createAnthropic({ maxRetries })`),
  taking ~60–90 min and ~$5–7 for a full card. **Next time, port extraction to the
  Message Batches API** (~50% cheaper, much higher throughput, async) — or raise the
  usage tier to run live at higher concurrency. Always ingest with Sonnet, not Opus
  (~5× cost): `ANTHROPIC_INGEST_MODEL` is currently *commented out* in `.env.local`,
  so it defaults to Opus unless set/forced.
