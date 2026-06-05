-- Migration 0001 — Thoro-Graph race-card schema (horserace-bot).
--
-- Stores parsed Thoro-Graph "race shapes" cards: one card per track/day, many
-- races per card, many entries (horses) per race, and per-entry past lines,
-- breeding profile, trainer stats, and monthly TG figures.
--
-- Design notes:
--   * This is a SHARED REFERENCE dataset (public race data), not per-user data,
--     so rows are NOT scoped to auth.users. RLS is enabled with public SELECT;
--     all writes happen through the ingestion script using the service-role key.
--   * Every table keeps a *_raw / line_raw column alongside parsed fields so the
--     original layout-preserved text is never lost and parses can be audited.
--   * Re-ingesting a card is idempotent on race_cards.source_filename: delete the
--     card row (cascade) and re-insert.

-- ---------------------------------------------------------------------------
-- updated_at helper
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- race_cards — one row per track per race-day (the ingest unit)
-- ---------------------------------------------------------------------------
create table if not exists public.race_cards (
  id              uuid primary key default gen_random_uuid(),
  track           text not null,                  -- e.g. "Saratoga" / "SAR"
  race_date       date,                           -- 06/05/26 -> 2026-06-05
  source_filename text not null unique,            -- ingest idempotency key
  source_title    text,                           -- the document's H1 line
  page_count      int,
  ingested_at     timestamptz not null default now(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create trigger race_cards_updated_at before update on public.race_cards
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- races — one row per race on a card
-- ---------------------------------------------------------------------------
create table if not exists public.races (
  id           uuid primary key default gen_random_uuid(),
  card_id      uuid not null references public.race_cards(id) on delete cascade,
  race_number  int not null,                      -- 1..N
  distance     text,                              -- "1-1/8M", "6F", "5-1/2F"
  surface      text,                              -- "DIRT" / "TURF"
  race_class   text,                              -- "MSW","AOC","STK","ALW","CLM"...
  header_raw   text,                              -- full header line as printed
  created_at   timestamptz not null default now(),
  unique (card_id, race_number)
);
create index if not exists races_card_idx on public.races (card_id, race_number);

-- ---------------------------------------------------------------------------
-- entries — one row per horse in a race
-- ---------------------------------------------------------------------------
create table if not exists public.entries (
  id                uuid primary key default gen_random_uuid(),
  race_id           uuid not null references public.races(id) on delete cascade,
  post_position     int,                           -- null for AE/scratched-style rows
  post_label        text,                          -- "1".."12","AE" as printed
  is_also_eligible  boolean not null default false,
  program_number    text,
  horse_name        text not null,
  jockey_today      text,                          -- today's rider
  trainer           text,
  notes             text,                          -- "One run","bl off","bl on", etc.
  -- "Race shape": where the horse sits at first call, from the 10L..1L columns.
  shape_bucket      int,                           -- 1..10 (1L = closest to lead end)
  shape_figure      numeric,                       -- the time figure printed in the shape row
  is_unraced        boolean not null default false,
  raw               text,                          -- the entry's summary block, verbatim
  created_at        timestamptz not null default now(),
  unique (race_id, horse_name)
);
create index if not exists entries_race_idx on public.entries (race_id);
create index if not exists entries_horse_name_idx on public.entries (lower(horse_name));

-- ---------------------------------------------------------------------------
-- past_lines — a horse's recent race lines (most recent first)
--   e.g. "08May26 GP6 ft 1M MSW 4 5 2¼ 24.36s bl  Vasquez, MiguelAngel"
-- ---------------------------------------------------------------------------
create table if not exists public.past_lines (
  id                  uuid primary key default gen_random_uuid(),
  entry_id            uuid not null references public.entries(id) on delete cascade,
  line_no             int not null,                -- 0 = most recent, for ordering
  race_date           date,
  track_code          text,                        -- "GP","AQU","SAR","KEE"...
  track_race_number   int,                         -- the trailing digits ("GP6" -> 6)
  is_turf             boolean not null default false, -- the leading "T" marker
  surface_condition   text,                        -- "ft","sy","my","gd","fm","yl"
  distance            text,
  race_class          text,
  post                int,
  finish_pos          int,
  beaten_lengths_raw  text,                        -- "2¼","½","hd","1"  (unicode kept)
  beaten_lengths_num  numeric,                     -- parsed best-effort (½ -> 0.5)
  tg_figure_raw       text,                        -- "24.36s","XX","??"
  tg_figure           numeric,                     -- parsed figure when numeric
  equip_flags         text,                        -- "bl", etc.
  jockey              text,
  line_raw            text not null,               -- the whole line, verbatim
  created_at          timestamptz not null default now()
);
create index if not exists past_lines_entry_idx on public.past_lines (entry_id, line_no);

-- ---------------------------------------------------------------------------
-- horse_profiles — breeding / bio (one row per entry)
-- ---------------------------------------------------------------------------
create table if not exists public.horse_profiles (
  id            uuid primary key default gen_random_uuid(),
  entry_id      uuid not null unique references public.entries(id) on delete cascade,
  age           int,
  sex           text,                              -- "c","f","g","m","h"
  color         text,                              -- "b","ch","gr","dk b"...
  sire          text,
  dam           text,
  dam_sire      text,                              -- broodmare sire (in parens)
  tg_top_figure numeric,                           -- the big number by the name, e.g. "120"
  raw           text,
  created_at    timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- trainer_stats — the trainer-profile split rows on each horse's detail page
-- ---------------------------------------------------------------------------
create table if not exists public.trainer_stats (
  id             uuid primary key default gen_random_uuid(),
  entry_id       uuid not null references public.entries(id) on delete cascade,
  trainer        text,
  category       text not null,                    -- "Overall","Dirt","At SAR","3-y-o",...
  starts         int,
  win_pct        numeric,
  itm_pct        numeric,
  roi            numeric,
  -- TG figure-based columns (Top% / Pair% / Off% / X%) when present
  tg_starts      int,
  tg_top_pct     numeric,
  tg_pair_pct    numeric,
  tg_off_pct     numeric,
  tg_x_pct       numeric,
  raw            text,
  created_at     timestamptz not null default now()
);
create index if not exists trainer_stats_entry_idx on public.trainer_stats (entry_id);

-- ---------------------------------------------------------------------------
-- tg_monthly — the per-month TG figure "graph" columns (DEC/NOV/OCT/...)
-- Figures kept as jsonb (an array of figure entries) since shape varies.
-- ---------------------------------------------------------------------------
create table if not exists public.tg_monthly (
  id          uuid primary key default gen_random_uuid(),
  entry_id    uuid not null references public.entries(id) on delete cascade,
  month_label text not null,                       -- "DEC","NOV","OCT","SEP","AUG"...
  figures     jsonb not null default '[]'::jsonb,
  raw         text,
  created_at  timestamptz not null default now()
);
create index if not exists tg_monthly_entry_idx on public.tg_monthly (entry_id);

-- ---------------------------------------------------------------------------
-- parse_warnings — anything low-confidence / OCR junk gets quarantined here
-- instead of being silently dropped, so ingest accuracy can be audited.
-- ---------------------------------------------------------------------------
create table if not exists public.parse_warnings (
  id           uuid primary key default gen_random_uuid(),
  card_id      uuid references public.race_cards(id) on delete cascade,
  page_number  int,
  context      text,                               -- e.g. "entry: On the Hill"
  message      text not null,                      -- what looked wrong
  raw_excerpt  text,
  created_at   timestamptz not null default now()
);
create index if not exists parse_warnings_card_idx on public.parse_warnings (card_id);

-- ---------------------------------------------------------------------------
-- Row-level security: public read, service-role write.
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'race_cards','races','entries','past_lines',
    'horse_profiles','trainer_stats','tg_monthly','parse_warnings'
  ]
  loop
    execute format('alter table public.%I enable row level security;', t);
    execute format(
      'create policy %I on public.%I for select to anon, authenticated using (true);',
      t || '_public_read', t);
    -- service_role bypasses RLS, but grant DML explicitly for clarity.
    execute format('grant select on table public.%I to anon, authenticated;', t);
    execute format('grant select, insert, update, delete on table public.%I to service_role;', t);
  end loop;
end $$;
