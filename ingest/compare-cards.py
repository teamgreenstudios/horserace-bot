#!/usr/bin/env python3
"""
Compare two Thoro-Graph card markdown files page-by-page and report
whitespace-normalized token-Jaccard. Use it to check a freshly converted card
against the gold (data/cards/FRIDAY_SARATOGA1.md).

    python ingest/compare-cards.py data/cards/_regen_FRIDAY_SARATOGA1.md \\
                                   data/cards/FRIDAY_SARATOGA1.md

Token-Jaccard is order- and whitespace-independent: it measures how much of the
*content* matches, ignoring column spacing and line ordering.
"""
from __future__ import annotations

import re
import statistics
import sys
from pathlib import Path

PAGE_RE = re.compile(r"##\s*Page\s+(\d+)\s*\n+```(?:text)?\n([\s\S]*?)```")


def parse_pages(md: str) -> dict[int, str]:
    return {int(n): t for n, t in PAGE_RE.findall(md)}


def jaccard(a: str, b: str) -> float:
    A, B = set(a.split()), set(b.split())
    if not A and not B:
        return 1.0
    return len(A & B) / len(A | B)


def classify(txt: str) -> str:
    head = txt[:400]
    if re.search(r"\bRace\s*\d+\b", head, re.I) and re.search(r"\b10L\b", head):
        return "race-summary"
    if "Trainer Profile" in txt or "RUNS-BASED" in txt:
        return "horse-detail"
    return "unknown"


def main(argv: list[str]) -> int:
    if len(argv) < 2:
        print("usage: compare-cards.py <candidate.md> <gold.md>", file=sys.stderr)
        return 2
    cand = parse_pages(Path(argv[0]).read_text(encoding="utf-8"))
    gold = parse_pages(Path(argv[1]).read_text(encoding="utf-8"))

    pages = sorted(set(cand) & set(gold))
    missing = sorted(set(gold) - set(cand))
    rows = []
    for n in pages:
        rows.append((n, classify(gold[n]), jaccard(cand[n], gold[n])))

    vals = [j for _, _, j in rows]
    by: dict[str, list[float]] = {}
    for _, k, j in rows:
        by.setdefault(k, []).append(j)

    print(f"Pages compared: {len(pages)}"
          + (f"  (missing in candidate: {missing})" if missing else ""))
    print(f"Median Jaccard : {statistics.median(vals):.4f}")
    print(f"Mean Jaccard   : {statistics.fmean(vals):.4f}")
    print(f"Min Jaccard    : {min(vals):.4f}")
    print(f"Pages >= 0.97  : {sum(1 for v in vals if v >= 0.97)}/{len(vals)}")
    print(f"Pages >= 0.95  : {sum(1 for v in vals if v >= 0.95)}/{len(vals)}")
    print("By kind (median):")
    for k in sorted(by):
        v = by[k]
        print(f"  {k:13s} n={len(v):3d}  median={statistics.median(v):.4f}  min={min(v):.4f}")
    worst = sorted(rows, key=lambda r: r[2])[:12]
    print("Worst pages:", [(n, k[:4], round(j, 3)) for n, k, j in worst])
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
