# PDF → markdown converter notes

`convert-card.py` turns a Thoro-Graph race-card PDF into the layout-preserved
markdown the ingest pipeline consumes. `compare-cards.py` scores a converted
card against the gold (`data/cards/FRIDAY_SARATOGA1.md`) by whitespace-normalized
token-Jaccard, page by page. `_tune.py` is the dev harness used to find the
params below (renders straight from the PDF and scores against gold).

## How to run

```bash
# Convert (defaults reproduce the gold's structure):
python ingest/convert-card.py "data/FRIDAY SARATOGA-1.pdf" -o data/cards/_regen_FRIDAY_SARATOGA1.md

# Score vs gold:
python ingest/compare-cards.py data/cards/_regen_FRIDAY_SARATOGA1.md data/cards/FRIDAY_SARATOGA1.md

# Future cards (title/date auto-derived from page 1; output defaults to data/cards/<stem>.md):
python ingest/convert-card.py data/saturday.pdf
```

## What gold is, and the params that match it

Gold is one `## Page N` block per physical PDF page (184 total: pages 1–16 race
summaries, 17–184 one horse-detail each), each a `pdfplumber.extract_text(layout=True)`
render, **right-trimmed, LF newlines, leading/trailing blank lines dropped**.

Chosen params (`convert-card.py` defaults):

| param | value | why |
|-------|-------|-----|
| `x_density` | 3.7 | reproduces gold's column widths. **Cosmetic only** — token-Jaccard is whitespace-normalized, so this does not change the score. |
| `x_tolerance` | 1.0 | keeps tight numeric columns as separate tokens: placing/lengths `5 2¼` (not `52¼`) and the trainer-stats grid `21 51` (not `2151`). |
| `y_tolerance` | 1.5 | **the dominant accuracy knob.** Clusters each text row without lumping the dense detail-page rows together. At the pdfplumber default (3.0) detail pages collapse to ~0.55 Jaccard (dates shred, baselines interleave). |
| `char_dir_rotated` | `"btt"` | the vertical month-axis labels on detail pages read bottom-to-top. Without this they come out reversed (`CED`/`VON` instead of `DEC`/`NOV`) and sorted to the top of the page. |

LF newlines matter: `ingest/split.ts`'s page-split regex breaks on a stray `\r`
before the ` ```text ` fence, so a CRLF file classifies as **0 pages**.

## Parity result

`compare-cards.py` over all 184 pages:

```
Median Jaccard : 0.9438
Mean Jaccard   : 0.9444
By kind: race-summary 0.981 (n=14) | horse-detail 0.937 (n=146) | unknown 1.000 (n=24)
```

Pipeline `--dry-run` classifies **14 race-summary + 146 horse-detail + 24 unknown**
— identical to gold. The fixtures path (`--fixtures=ingest/fixtures --no-db`)
picks up page 1 and page 17 and passes Zod validation, identical to gold.

## Why the median is 0.944 and not 0.97

The remaining ~5% is entirely in the **TG figure scatter-graph** on detail pages,
and **no data is lost** — it is a tokenization/grouping difference, e.g.:

- gold groups a plotted point's marker with its track code: `AQU▲`, `SAR●`;
  this converter emits `AQU` and `▲` as adjacent-but-separate tokens.
- gold groups a figure with its surface suffix: `101mys`, `61gds`; this converter
  splits them because the suffix sits on a different baseline.
- each TG graph figure is a 2-digit number whose digits are at **different font
  sizes and ~2 pt-offset baselines** (`'3'@top378/sz8` + `'5'@top380/sz10` = `35`).
  Grouping them needs `y_tolerance ≥ ~2.1`, but that value merges adjacent dense
  rows elsewhere on the page — a genuine multi-scale conflict.

This was verified to be **not reachable by pdfplumber parameter tuning**: a full
sweep of `x_density × x_tolerance × y_tolerance` (+ `x/y_tolerance_ratio`,
`use_text_flow`) and **four pdfplumber versions (0.9.0, 0.10.0, 0.11.4, 0.11.9)**
all cap the detail-page median at ~0.94; several detail pages cannot exceed ~0.90
at *any* config. The gold's graph region appears to have been produced with a
different grouping behavior (a custom baseline-aware pass, or an unknown recipe)
that no single pdfplumber call reproduces.

Closing the gap would mean a custom baseline-aware line-clustering renderer (snap
sub/superscript and marker glyphs onto their visual row before word-grouping),
which can lift detail pages but is more code and overfits to the TG graph format.
Left out pending a decision, since the data is already complete and the pipeline
classifies and validates correctly.
