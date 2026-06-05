import type { PoolClient } from "pg";
import type { CardMeta } from "./split";
import type { HorseDetailPage, RaceSummary } from "./schema";
import { isoDate, parseFigure, parseLengths, splitTrack } from "./normalize";

/** A page whose extraction failed (and was retried) — quarantined, not dropped. */
export interface FailedPage {
  pageNumber: number;
  kind: string;
  error: string;
}

export interface LoadInput {
  meta: CardMeta;
  sourceFilename: string;
  pageCount: number;
  raceSummaries: RaceSummary[];
  horseDetailPages: { pageNumber: number; data: HorseDetailPage }[];
  /** Pages that failed extraction; recorded as parse_warnings so nothing is silently lost. */
  failedPages?: FailedPage[];
}

export interface LoadResult {
  cardId: string;
  races: number;
  entries: number;
  pastLines: number;
  profiles: number;
  trainerStats: number;
  tgMonthly: number;
  warnings: number;
}

/** Normalize a name for matching detail pages to entries (case/whitespace/quotes). */
function nameKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Load one fully-extracted card into Postgres inside a single transaction.
 * Idempotent on source_filename: an existing card (and its children, via ON
 * DELETE CASCADE) is removed first, then re-inserted.
 */
export async function loadCard(
  client: PoolClient,
  input: LoadInput,
): Promise<LoadResult> {
  const result: LoadResult = {
    cardId: "",
    races: 0,
    entries: 0,
    pastLines: 0,
    profiles: 0,
    trainerStats: 0,
    tgMonthly: 0,
    warnings: 0,
  };

  await client.query("begin");
  try {
    await client.query("delete from public.race_cards where source_filename = $1", [
      input.sourceFilename,
    ]);

    const card = await client.query<{ id: string }>(
      `insert into public.race_cards (track, race_date, source_filename, source_title, page_count)
       values ($1, $2, $3, $4, $5) returning id`,
      [
        input.meta.track,
        input.meta.raceDate,
        input.sourceFilename,
        input.meta.title,
        input.pageCount,
      ],
    );
    const cardId = card.rows[0].id;
    result.cardId = cardId;

    // Map of name -> entry_id for attaching detail pages afterward.
    const entryByName = new Map<string, string>();

    for (const race of input.raceSummaries) {
      const r = await client.query<{ id: string }>(
        `insert into public.races (card_id, race_number, distance, surface, race_class, header_raw)
         values ($1, $2, $3, $4, $5, $6) returning id`,
        [cardId, race.raceNumber, race.distance, race.surface, race.raceClass, race.headerRaw],
      );
      const raceId = r.rows[0].id;
      result.races++;

      for (const e of race.entries) {
        const en = await client.query<{ id: string }>(
          `insert into public.entries
             (race_id, post_position, post_label, is_also_eligible, horse_name,
              jockey_today, trainer, notes, shape_bucket, shape_figure, is_unraced)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
           on conflict (race_id, horse_name) do nothing
           returning id`,
          [
            raceId,
            e.postPosition,
            e.postLabel,
            e.isAlsoEligible,
            e.horseName,
            e.jockeyToday,
            e.trainer,
            e.notes,
            e.shapeBucket,
            e.shapeFigure,
            e.isUnraced,
          ],
        );
        if (en.rowCount === 0) {
          await warn(client, cardId, race.raceNumber, `entry: ${e.horseName}`,
            "duplicate horse_name in race — skipped", e.horseName);
          result.warnings++;
          continue;
        }
        const entryId = en.rows[0].id;
        result.entries++;
        entryByName.set(nameKey(e.horseName), entryId);

        let lineNo = 0;
        for (const pl of e.pastLines) {
          const { trackCode, trackRaceNumber } = splitTrack(pl.track);
          await client.query(
            `insert into public.past_lines
               (entry_id, line_no, race_date, track_code, track_race_number, is_turf,
                surface_condition, distance, race_class, post, finish_pos,
                beaten_lengths_raw, beaten_lengths_num, tg_figure_raw, tg_figure,
                equip_flags, jockey, line_raw)
             values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
            [
              entryId,
              lineNo++,
              isoDate(pl.dateRaw),
              trackCode,
              trackRaceNumber,
              pl.isTurf,
              pl.surfaceCondition,
              pl.distance,
              pl.raceClass,
              pl.post,
              pl.finishPos,
              pl.beatenLengths,
              pl.beatenLengths ? parseLengths(pl.beatenLengths) : null,
              pl.tgFigure,
              parseFigure(pl.tgFigure),
              pl.equip,
              pl.jockey,
              pl.lineRaw,
            ],
          );
          result.pastLines++;
        }
      }
    }

    // Attach horse-detail pages to their entries by name.
    for (const page of input.horseDetailPages) {
      for (const h of page.data.horses) {
        const entryId = entryByName.get(nameKey(h.horseName));
        if (!entryId) {
          await warn(client, cardId, page.pageNumber, `horse-detail: ${h.horseName}`,
            "no matching entry for detail page", h.horseName);
          result.warnings++;
          continue;
        }

        if (h.profile || h.tgTopFigure != null) {
          await client.query(
            `insert into public.horse_profiles
               (entry_id, age, sex, color, sire, dam, dam_sire, tg_top_figure)
             values ($1,$2,$3,$4,$5,$6,$7,$8)
             on conflict (entry_id) do update set
               age=excluded.age, sex=excluded.sex, color=excluded.color,
               sire=excluded.sire, dam=excluded.dam, dam_sire=excluded.dam_sire,
               tg_top_figure=excluded.tg_top_figure`,
            [
              entryId,
              h.profile?.age ?? null,
              h.profile?.sex ?? null,
              h.profile?.color ?? null,
              h.profile?.sire ?? null,
              h.profile?.dam ?? null,
              h.profile?.damSire ?? null,
              h.tgTopFigure,
            ],
          );
          result.profiles++;
        }

        for (const ts of h.trainerStats) {
          await client.query(
            `insert into public.trainer_stats
               (entry_id, trainer, category, starts, win_pct, itm_pct, roi,
                tg_starts, tg_top_pct, tg_pair_pct, tg_off_pct, tg_x_pct)
             values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
            [
              entryId,
              h.trainer,
              ts.category,
              ts.starts,
              ts.winPct,
              ts.itmPct,
              ts.roi,
              ts.tgStarts,
              ts.tgTopPct,
              ts.tgPairPct,
              ts.tgOffPct,
              ts.tgXPct,
            ],
          );
          result.trainerStats++;
        }

        for (const m of h.tgMonthly) {
          await client.query(
            `insert into public.tg_monthly (entry_id, month_label, figures)
             values ($1, $2, $3::jsonb)`,
            [entryId, m.monthLabel, JSON.stringify(m.figures)],
          );
          result.tgMonthly++;
        }
      }
    }

    // Quarantine pages that failed extraction entirely, so the gap is visible
    // in the DB rather than silently missing.
    for (const fp of input.failedPages ?? []) {
      await warn(client, cardId, fp.pageNumber, `page-extract: ${fp.kind}`,
        `extraction failed after retry: ${fp.error}`, "");
      result.warnings++;
    }

    await client.query("commit");
    return result;
  } catch (err) {
    await client.query("rollback");
    throw err;
  }
}

async function warn(
  client: PoolClient,
  cardId: string,
  page: number,
  context: string,
  message: string,
  excerpt: string,
): Promise<void> {
  await client.query(
    `insert into public.parse_warnings (card_id, page_number, context, message, raw_excerpt)
     values ($1,$2,$3,$4,$5)`,
    [cardId, page, context, message, excerpt],
  );
}
