# 🐎 Horserace Bot

A standalone chatbot that answers questions about **Thoro-Graph race-card data**
(race shapes, past performances, trainer stats, breeding, and TG figures). Built
to ingest a card once into a structured Postgres database, then answer both
**factual lookups** ("who rides Dark Assault in Race 1?") and **handicapping
analysis** ("which horse profiles best at the distance in Race 7?").

> Built to migrate to the dedicated repo `teamgreenstudios/horserace-bot`. It
> currently lives in a self-contained folder while that repo is wired into the
> session — nothing here depends on the surrounding project.

## Stack

- **Next.js 16** (App Router) + **React 19** + TypeScript
- **Supabase** (Postgres) — structured store for parsed cards
- **Anthropic SDK** (`@anthropic-ai/sdk`) — LLM-assisted extraction + the chatbot
- **Tailwind v4**

## How it works

1. **Ingest** (`ingest/`): a Thoro-Graph PDF is converted to layout-preserved
   markdown (one monospace block per page). The pipeline splits it into pages,
   classifies each (race-summary vs horse-detail), and uses Claude to extract
   structured JSON against a strict schema, which is loaded into Postgres. Messy
   / low-confidence bits are quarantined in `parse_warnings` rather than dropped.
2. **Query** (later milestone): the chatbot uses Claude with DB-backed tools to
   answer questions, grounded in the parsed rows.

## Data model

See `supabase/migrations/0001_init.sql`:
`race_cards` → `races` → `entries` → (`past_lines`, `horse_profiles`,
`trainer_stats`, `tg_monthly`), plus `parse_warnings`. Race data is treated as a
**shared reference dataset** (public read; writes via the service-role key).

## Setup

```bash
cp .env.local.example .env.local   # fill in Supabase + Anthropic + DATABASE_URL
npm install
# Apply supabase/migrations/0001_init.sql to your Supabase project
#   (SQL editor, or `supabase db push` if using the CLI).
npm run dev                        # http://localhost:3000 — setup status board
```

`DATABASE_URL` is the direct Postgres connection used by ingestion/eval (Supabase
→ Project Settings → Database → Connection string, or any local Postgres).
`ANTHROPIC_API_KEY` is needed for live extraction.

## Ingestion pipeline

```bash
# Full run: split → Claude extraction → validate → load into Postgres
npm run ingest -- data/cards/FRIDAY_SARATOGA1.md

# Useful flags
npm run ingest -- <file> --dry-run        # split/classify only, no API/DB
npm run ingest -- <file> --no-db          # extract + validate, don't write
npm run ingest -- <file> --pages=1-3      # limit to a page range
npm run ingest -- <file> --limit=10       # cap pages extracted
npm run ingest -- <file> --fixtures=ingest/fixtures  # use pre-extracted JSON (no API)
```

The pipeline (`ingest/`):
`split.ts` (pages) → `extract.ts` (Claude tool-use, prompt-cached) →
`schema.ts` (Zod validation) → `normalize.ts` (ISO dates, fractional lengths,
numeric figures) → `load.ts` (one transaction; horse-detail pages matched to
entries by name; low-confidence rows quarantined in `parse_warnings`).

## Parse-accuracy eval

```bash
npm run eval     # asserts hand-verified facts from the Saratoga card vs the DB
```

`ingest/fixtures/` holds hand-extracted JSON for Race 1 + the Storming detail
page, so the loader, normalization, and eval can be verified end-to-end without
calling the API. Current status: **7/7 facts pass** against the fixtures.

## Roadmap / milestones

1. ~~Scaffold + schema~~ ✅
2. ~~Ingestion pipeline (LLM extraction → Postgres) + parse-accuracy eval~~ ✅
   (verified end-to-end via fixtures; a live full-card run needs `ANTHROPIC_API_KEY`)
3. Query tools + chat API route ← next
4. Web chat UI + deploy

## Sample data

`data/cards/FRIDAY_SARATOGA1.md` — Saratoga, Friday 06/05/26 (14 races, 184
pages), the first test card.
