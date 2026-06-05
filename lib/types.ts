/**
 * TypeScript shapes mirroring the 0001 schema. Kept hand-written (rather than
 * generated) for now so the app and ingest share one source of truth.
 */

export interface RaceCard {
  id: string;
  track: string;
  race_date: string | null;
  source_filename: string;
  source_title: string | null;
  page_count: number | null;
  ingested_at: string;
}

export interface Race {
  id: string;
  card_id: string;
  race_number: number;
  distance: string | null;
  surface: string | null;
  race_class: string | null;
  header_raw: string | null;
}

export interface Entry {
  id: string;
  race_id: string;
  post_position: number | null;
  post_label: string | null;
  is_also_eligible: boolean;
  program_number: string | null;
  horse_name: string;
  jockey_today: string | null;
  trainer: string | null;
  notes: string | null;
  shape_bucket: number | null;
  shape_figure: number | null;
  is_unraced: boolean;
  raw: string | null;
}

export interface PastLine {
  id: string;
  entry_id: string;
  line_no: number;
  race_date: string | null;
  track_code: string | null;
  track_race_number: number | null;
  is_turf: boolean;
  surface_condition: string | null;
  distance: string | null;
  race_class: string | null;
  post: number | null;
  finish_pos: number | null;
  beaten_lengths_raw: string | null;
  beaten_lengths_num: number | null;
  tg_figure_raw: string | null;
  tg_figure: number | null;
  equip_flags: string | null;
  jockey: string | null;
  line_raw: string;
}

export interface HorseProfile {
  id: string;
  entry_id: string;
  age: number | null;
  sex: string | null;
  color: string | null;
  sire: string | null;
  dam: string | null;
  dam_sire: string | null;
  tg_top_figure: number | null;
  raw: string | null;
}

export interface TrainerStat {
  id: string;
  entry_id: string;
  trainer: string | null;
  category: string;
  starts: number | null;
  win_pct: number | null;
  itm_pct: number | null;
  roi: number | null;
  tg_starts: number | null;
  tg_top_pct: number | null;
  tg_pair_pct: number | null;
  tg_off_pct: number | null;
  tg_x_pct: number | null;
  raw: string | null;
}

export interface TgMonthly {
  id: string;
  entry_id: string;
  month_label: string;
  figures: unknown;
  raw: string | null;
}

export interface ParseWarning {
  id: string;
  card_id: string | null;
  page_number: number | null;
  context: string | null;
  message: string;
  raw_excerpt: string | null;
}
