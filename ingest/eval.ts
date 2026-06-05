/**
 * Parse-accuracy check: a set of hand-verified facts from the Saratoga
 * 06/05/26 card, asserted against whatever has been loaded into Postgres.
 *
 *   npm run eval
 *
 * Exits non-zero if any fact fails, so it can gate a real ingest. Facts here
 * cover Race 1 and its detail pages; they hold whether you loaded the whole
 * card or just the Race 1 fixtures.
 */
import "./load-env";
import { createPool } from "./db";

interface Fact {
  name: string;
  sql: string;
  params?: unknown[];
  expect: (rows: Record<string, unknown>[]) => boolean;
}

const facts: Fact[] = [
  {
    name: "Race 1 is 1-1/8M DIRT MSW",
    sql: `select distance, surface, race_class from races r
          join race_cards c on c.id = r.card_id
          where r.race_number = 1`,
    expect: (r) =>
      r[0]?.distance === "1-1/8M" && r[0]?.surface === "DIRT" && r[0]?.race_class === "MSW",
  },
  {
    name: "Race 1 has 9 entries",
    sql: `select count(*)::int n from entries e
          join races r on r.id = e.race_id where r.race_number = 1`,
    expect: (r) => r[0]?.n === 9,
  },
  {
    name: "Post 1 in Race 1 is Storming, ridden by Ortiz, Jr., Irad, unraced",
    sql: `select horse_name, jockey_today, is_unraced from entries e
          join races r on r.id = e.race_id
          where r.race_number = 1 and e.post_position = 1`,
    expect: (r) =>
      r[0]?.horse_name === "Storming" &&
      r[0]?.jockey_today === "Ortiz, Jr., Irad" &&
      r[0]?.is_unraced === true,
  },
  {
    name: "Post 9 in Race 1 is Dark Assault, ridden by Franco, Manuel",
    sql: `select horse_name, jockey_today from entries e
          join races r on r.id = e.race_id
          where r.race_number = 1 and e.post_position = 9`,
    expect: (r) =>
      r[0]?.horse_name === "Dark Assault" && r[0]?.jockey_today === "Franco, Manuel",
  },
  {
    name: "Dark Assault has 6 past lines",
    sql: `select count(*)::int n from past_lines pl
          join entries e on e.id = pl.entry_id
          where e.horse_name = 'Dark Assault'`,
    expect: (r) => r[0]?.n === 6,
  },
  {
    name: "Dark Assault's most recent line: AQU, finish 2, fig 23.21",
    sql: `select track_code, finish_pos, tg_figure from past_lines pl
          join entries e on e.id = pl.entry_id
          where e.horse_name = 'Dark Assault' and pl.line_no = 0`,
    expect: (r) =>
      r[0]?.track_code === "AQU" &&
      r[0]?.finish_pos === 2 &&
      Number(r[0]?.tg_figure) === 23.21,
  },
  {
    name: "Storming detail matched: TG 120, sire Curlin, trainer Gargan, Danny",
    sql: `select hp.tg_top_figure, hp.sire, ts.trainer
          from entries e
          join horse_profiles hp on hp.entry_id = e.id
          left join lateral (
            select trainer from trainer_stats t where t.entry_id = e.id limit 1
          ) ts on true
          where e.horse_name = 'Storming'`,
    expect: (r) =>
      Number(r[0]?.tg_top_figure) === 120 &&
      r[0]?.sire === "Curlin" &&
      r[0]?.trainer === "Gargan, Danny",
  },
];

async function main() {
  const pool = createPool();
  let passed = 0;
  let failed = 0;
  try {
    for (const f of facts) {
      const { rows } = await pool.query(f.sql, f.params);
      const ok = f.expect(rows as Record<string, unknown>[]);
      console.log(`${ok ? "✓" : "✗"} ${f.name}`);
      if (ok) passed++;
      else {
        failed++;
        console.log(`    got: ${JSON.stringify(rows)}`);
      }
    }
  } finally {
    await pool.end();
  }
  console.log(`\n${passed}/${passed + failed} facts passed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
