import { getPool } from "./db";

/**
 * Read queries behind the chatbot's tools. Everything is parameterized; the one
 * free-form path (`runReadonlySql`) is guarded and runs in a read-only
 * transaction. All structured queries scope to the most recently ingested card.
 */

// Subquery for "the active card" — the latest ingest. Keeps tools single-card
// without threading a card id through every call (there's one card today; this
// stays correct when more are added).
const ACTIVE_CARD = `(select id from public.race_cards order by ingested_at desc limit 1)`;

export interface CardInfo {
  id: string;
  track: string;
  race_date: string | null;
  source_title: string | null;
  page_count: number | null;
}

export async function getActiveCard(): Promise<CardInfo | null> {
  const { rows } = await getPool().query<CardInfo>(
    `select id, track, race_date::text as race_date, source_title, page_count
     from public.race_cards order by ingested_at desc limit 1`,
  );
  return rows[0] ?? null;
}

export interface RaceRow {
  race_number: number;
  distance: string | null;
  surface: string | null;
  race_class: string | null;
  entry_count: number;
}

/** Races on the active card — drives the UI's race selector. */
export async function listRaces(): Promise<RaceRow[]> {
  const { rows } = await getPool().query<RaceRow>(
    `select r.race_number, r.distance, r.surface, r.race_class,
            (select count(*)::int from public.entries e where e.race_id = r.id) as entry_count
     from public.races r
     where r.card_id = ${ACTIVE_CARD}
     order by r.race_number`,
  );
  return rows;
}

export interface FindEntriesArgs {
  race_number?: number | null;
  horse?: string | null;
  jockey?: string | null;
  trainer?: string | null;
  limit?: number | null;
}

export async function findEntries(a: FindEntriesArgs) {
  const limit = Math.min(Math.max(a.limit ?? 50, 1), 200);
  const { rows } = await getPool().query(
    `select e.id as entry_id, r.race_number, e.post_position, e.post_label,
            e.is_also_eligible, e.horse_name, e.jockey_today, e.trainer,
            e.is_unraced, e.shape_bucket, e.shape_figure, hp.tg_top_figure
     from public.entries e
     join public.races r on r.id = e.race_id
     left join public.horse_profiles hp on hp.entry_id = e.id
     where r.card_id = ${ACTIVE_CARD}
       and ($1::int  is null or r.race_number = $1)
       and ($2::text is null or e.horse_name  ilike '%'||$2||'%')
       and ($3::text is null or e.jockey_today ilike '%'||$3||'%')
       and ($4::text is null or e.trainer     ilike '%'||$4||'%')
     order by r.race_number, e.post_position nulls last
     limit $5`,
    [a.race_number ?? null, a.horse ?? null, a.jockey ?? null, a.trainer ?? null, limit],
  );
  return { count: rows.length, entries: rows };
}

export async function getEntryDetail(entryId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(entryId)) {
    return { error: `invalid entry_id "${entryId}" — expected a uuid from find_entries.` };
  }
  const pool = getPool();
  const entry = (
    await pool.query(
      `select e.id as entry_id, r.race_number, r.distance, r.surface, r.race_class,
              e.post_position, e.post_label, e.is_also_eligible, e.horse_name,
              e.jockey_today, e.trainer, e.notes, e.shape_bucket, e.shape_figure, e.is_unraced
       from public.entries e
       join public.races r on r.id = e.race_id
       where e.id = $1`,
      [entryId],
    )
  ).rows[0];
  if (!entry) return { error: `no entry found for id ${entryId}` };

  const [profile, pastLines, trainerStats, tgMonthly] = await Promise.all([
    pool.query(
      `select age, sex, color, sire, dam, dam_sire, tg_top_figure
       from public.horse_profiles where entry_id = $1`,
      [entryId],
    ),
    pool.query(
      `select line_no, race_date, track_code, track_race_number, is_turf, surface_condition,
              distance, race_class, post, finish_pos, beaten_lengths_raw, beaten_lengths_num,
              tg_figure_raw, tg_figure, equip_flags, jockey, line_raw
       from public.past_lines where entry_id = $1 order by line_no`,
      [entryId],
    ),
    pool.query(
      `select trainer, category, starts, win_pct, itm_pct, roi,
              tg_starts, tg_top_pct, tg_pair_pct, tg_off_pct, tg_x_pct
       from public.trainer_stats where entry_id = $1 order by id`,
      [entryId],
    ),
    pool.query(
      `select month_label, figures from public.tg_monthly where entry_id = $1 order by id`,
      [entryId],
    ),
  ]);

  return {
    ...entry,
    profile: profile.rows[0] ?? null,
    past_lines: pastLines.rows,
    trainer_stats: trainerStats.rows,
    tg_monthly: tgMonthly.rows,
  };
}

export async function compareEntries(raceNumber: number) {
  const { rows } = await getPool().query(
    `select e.id as entry_id, e.post_position, e.post_label, e.horse_name,
            e.jockey_today, e.trainer, e.is_unraced, e.shape_bucket, e.shape_figure,
            hp.tg_top_figure,
            (select count(*)::int from public.past_lines pl where pl.entry_id = e.id) as past_line_count,
            (select pl.tg_figure from public.past_lines pl
               where pl.entry_id = e.id and pl.tg_figure is not null
               order by pl.line_no asc limit 1) as last_tg_figure,
            (select min(pl.tg_figure) from public.past_lines pl
               where pl.entry_id = e.id and pl.tg_figure is not null) as best_tg_figure
     from public.entries e
     join public.races r on r.id = e.race_id
     left join public.horse_profiles hp on hp.entry_id = e.id
     where r.card_id = ${ACTIVE_CARD} and r.race_number = $1
     order by e.post_position nulls last`,
    [raceNumber],
  );
  if (rows.length === 0) return { error: `no entries found for race ${raceNumber} on the active card.` };
  return {
    race_number: raceNumber,
    note: "TG figures are like golf scores — LOWER is faster/better. last_tg_figure = most recent line; best_tg_figure = lifetime best.",
    entries: rows,
  };
}

const MAX_SQL_ROWS = 200;
// Whole-word denylist of anything that mutates or escapes a read. The read-only
// transaction below is the real guard; this just rejects obvious abuse early
// with a clear message.
const FORBIDDEN_SQL =
  /\b(insert|update|delete|drop|alter|create|truncate|grant|revoke|comment|copy|vacuum|analyze|reindex|refresh|call|do|merge|lock|set|reset|prepare|execute|listen|notify|begin|commit|rollback|savepoint)\b/i;

export async function runReadonlySql(sql: string) {
  const trimmed = (sql ?? "").trim().replace(/;\s*$/, "");
  if (!trimmed) return { error: "empty query." };
  if (trimmed.includes(";")) {
    return { error: "only a single statement is allowed (no semicolons)." };
  }
  if (!/^(select|with)\b/i.test(trimmed)) {
    return { error: "only read-only SELECT/WITH queries are allowed." };
  }
  if (FORBIDDEN_SQL.test(trimmed)) {
    return { error: "query contains a forbidden (non-read-only) keyword." };
  }

  const client = await getPool().connect();
  try {
    await client.query("begin");
    // Belt and suspenders: the transaction itself rejects any write, and a tight
    // timeout caps runaway scans.
    await client.query("set transaction read only");
    await client.query("set local statement_timeout = 5000");
    const res = await client.query(trimmed);
    await client.query("rollback");
    const truncated = res.rows.length > MAX_SQL_ROWS;
    return {
      row_count: res.rows.length,
      truncated,
      rows: truncated ? res.rows.slice(0, MAX_SQL_ROWS) : res.rows,
    };
  } catch (err) {
    try {
      await client.query("rollback");
    } catch {
      /* ignore */
    }
    return { error: err instanceof Error ? err.message : String(err) };
  } finally {
    client.release();
  }
}
