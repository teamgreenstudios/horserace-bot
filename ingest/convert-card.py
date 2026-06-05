#!/usr/bin/env python3
"""
Convert a Thoro-Graph race-card PDF into the layout-preserved markdown that the
ingest pipeline (ingest/split.ts -> extract -> load) consumes.

One physical PDF page == one logical unit == one `## Page N` block. Early pages
are race summaries; the rest are one horse-detail each. The text inside each
block is pdfplumber's `extract_text(layout=True)` output (monospace, columns
preserved), right-trimmed with leading/trailing blank lines removed.

Usage:
    python ingest/convert-card.py data/FRIDAY\\ SARATOGA-1.pdf -o data/cards/out.md
    python ingest/convert-card.py data/saturday.pdf            # -> data/cards/<stem>.md

Tuning knobs (defaults reproduce data/cards/FRIDAY_SARATOGA1.md):
    --x-density     points of width per output character column (smaller = wider,
                    columns separate more). pdfplumber default is 7.25.
    --x-tolerance   max horizontal gap (pts) for two chars to join one "word".
                    Smaller keeps tight numeric columns (placing/lengths,
                    trainer-stats grid) from merging into one token.
    --y-tolerance   max vertical gap (pts) for chars to share a line.

Header/title are auto-derived from page 1 ("SARATOGA - 06/05/26") but can be
overridden with --title / --source-name for cards that don't parse cleanly.
"""
from __future__ import annotations

import argparse
import datetime as _dt
import re
import sys
from pathlib import Path

import pdfplumber

# Defaults chosen to match the gold card data/cards/FRIDAY_SARATOGA1.md.
#   x_density   ~3.7 reproduces the gold's column widths (cosmetic; does not
#               affect tokenization or the Jaccard parity score).
#   x_tolerance 1.0 splits the tight numeric columns (placing/lengths "5 2¼",
#               trainer-stats grid "21 51") into separate tokens like the gold.
#   y_tolerance 1.5 clusters each text row without lumping the dense detail-page
#               graph/grid rows together (the dominant accuracy knob — see
#               ingest/CONVERT_NOTES.md).
DEFAULT_X_DENSITY = 3.7
DEFAULT_X_TOLERANCE = 1.0
DEFAULT_Y_TOLERANCE = 1.5

_WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]


def render_page_text(
    page: "pdfplumber.page.Page",
    *,
    x_density: float = DEFAULT_X_DENSITY,
    x_tolerance: float = DEFAULT_X_TOLERANCE,
    y_tolerance: float = DEFAULT_Y_TOLERANCE,
) -> str:
    """Layout-preserved text for one page: right-trimmed, no blank top/bottom lines.

    `char_dir_rotated="btt"` reads the vertical month-axis labels on detail pages
    bottom-to-top (DEC, NOV, ...) instead of pdfplumber's default top-to-bottom,
    which would emit them reversed (CED, VON, ...).
    """
    txt = (
        page.extract_text(
            layout=True,
            x_density=x_density,
            x_tolerance=x_tolerance,
            y_tolerance=y_tolerance,
            char_dir_rotated="btt",
        )
        or ""
    )
    lines = [ln.rstrip() for ln in txt.split("\n")]
    while lines and not lines[0].strip():
        lines.pop(0)
    while lines and not lines[-1].strip():
        lines.pop()
    return "\n".join(lines)


def derive_meta(first_page_text: str, *, pdf_name: str, override_title: str | None) -> str:
    """Build the H1 title line. Auto-derives 'Track, Weekday MM/DD/YY' from page 1."""
    if override_title:
        return override_title

    track = "Unknown"
    weekday = ""
    date_str = ""
    # The card banner has "<TRACK>  - MM/DD/YY" on one line (e.g. "SARATOGA - 06/05/26").
    # Match within a single line so the layout-spread title above it can't bleed in.
    m = re.search(
        r"^[^\S\n]*([A-Z][A-Za-z.]+(?:[ ]+[A-Z][A-Za-z.]+)*)[ ]*-[ ]*(\d{2}/\d{2}/\d{2})[ ]*$",
        first_page_text,
        re.MULTILINE,
    )
    if not m:  # fall back to just the date if the track line isn't where we expect
        m2 = re.search(r"\b(\d{2}/\d{2}/\d{2})\b", first_page_text)
        date_str = m2.group(1) if m2 else ""
    else:
        track = m.group(1).strip().title()
        date_str = m.group(2)
    if date_str:
        mm, dd, yy = (int(x) for x in date_str.split("/"))
        try:
            weekday = _WEEKDAYS[_dt.date(2000 + yy, mm, dd).weekday()]
        except ValueError:
            weekday = ""

    head = f"Thoro-Graph Race Shapes — {track}"
    if weekday and date_str:
        head += f", {weekday} {date_str}"
    elif date_str:
        head += f", {date_str}"
    return head


def convert(
    pdf_path: Path,
    *,
    x_density: float = DEFAULT_X_DENSITY,
    x_tolerance: float = DEFAULT_X_TOLERANCE,
    y_tolerance: float = DEFAULT_Y_TOLERANCE,
    title: str | None = None,
    source_name: str | None = None,
) -> str:
    """Return the full markdown document for a Thoro-Graph card PDF."""
    with pdfplumber.open(str(pdf_path)) as pdf:
        pages = [
            render_page_text(
                p, x_density=x_density, x_tolerance=x_tolerance, y_tolerance=y_tolerance
            )
            for p in pdf.pages
        ]

    n = len(pages)
    src = source_name or pdf_path.name.replace(" ", "_")
    head = derive_meta(pages[0] if pages else "", pdf_name=src, override_title=title)

    out: list[str] = [f"# {head}", ""]
    out.append(
        f"Converted from {src} ({n} pages). "
        "Layout-preserved text; each page in a monospace block."
    )
    out.append("")
    for i, text in enumerate(pages, start=1):
        out.append(f"## Page {i}")
        out.append("")
        out.append("```text")
        out.append(text)
        out.append("```")
        out.append("")
    return "\n".join(out).rstrip() + "\n"


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Convert a Thoro-Graph card PDF to ingest markdown.")
    ap.add_argument("pdf", type=Path, help="input PDF path")
    ap.add_argument("-o", "--output", type=Path, default=None, help="output .md (default data/cards/<stem>.md)")
    ap.add_argument("--x-density", type=float, default=DEFAULT_X_DENSITY)
    ap.add_argument("--x-tolerance", type=float, default=DEFAULT_X_TOLERANCE)
    ap.add_argument("--y-tolerance", type=float, default=DEFAULT_Y_TOLERANCE)
    ap.add_argument("--title", default=None, help="override the H1 title line")
    ap.add_argument("--source-name", default=None, help="override the 'Converted from <name>' filename")
    args = ap.parse_args(argv)

    if not args.pdf.exists():
        print(f"error: no such PDF: {args.pdf}", file=sys.stderr)
        return 2

    md = convert(
        args.pdf,
        x_density=args.x_density,
        x_tolerance=args.x_tolerance,
        y_tolerance=args.y_tolerance,
        title=args.title,
        source_name=args.source_name,
    )

    out = args.output or Path("data/cards") / (args.pdf.stem.replace(" ", "_") + ".md")
    out.parent.mkdir(parents=True, exist_ok=True)
    # Force LF newlines (gold is LF-only); the pipeline's page-split regex in
    # ingest/split.ts breaks on a stray CR before the ```text fence.
    out.write_text(md, encoding="utf-8", newline="\n")
    print(f"Wrote {out} ({md.count('## Page ')} pages).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
