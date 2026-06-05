"""Tuning/eval harness: token-Jaccard of converted pages vs the gold card.

Loads convert-card.py, renders every page with given pdfplumber params, and
compares to data/cards/FRIDAY_SARATOGA1.md page-by-page (whitespace-normalized
token-Jaccard). Prints full-card median/min, count >= 0.97, by-kind, worst.

Usage:
  python ingest/_tune.py                 # grid search
  python ingest/_tune.py xt yt           # single config, full per-page detail
"""
from __future__ import annotations

import importlib.util
import logging
import re
import statistics
import sys
from pathlib import Path

logging.disable(logging.WARNING)
import pdfplumber

ROOT = Path(__file__).resolve().parent.parent
GOLD = ROOT / "data" / "cards" / "FRIDAY_SARATOGA1.md"
PDF = ROOT / "data" / "FRIDAY SARATOGA-1.pdf"

_spec = importlib.util.spec_from_file_location("convert_card", Path(__file__).parent / "convert-card.py")
cc = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(cc)


def parse_pages(md: str) -> dict[int, str]:
    out = {}
    for num, txt in re.findall(r"##\s*Page\s+(\d+)\s*\n+```(?:text)?\n([\s\S]*?)```", md):
        out[int(num)] = "\n".join(ln.rstrip() for ln in txt.split("\n")).strip("\n")
    return out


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


def evaluate(objs, gold, gkind, **params):
    scores = []
    for i, p in enumerate(objs, start=1):
        if i not in gold:
            continue
        mine = cc.render_page_text(p, **params)
        scores.append((i, jaccard(mine, gold[i])))
    vals = [s for _, s in scores]
    by = {}
    for n, s in scores:
        by.setdefault(gkind[n], []).append(s)
    return scores, {
        "median": statistics.median(vals),
        "mean": statistics.fmean(vals),
        "min": min(vals),
        "ge97": sum(1 for v in vals if v >= 0.97),
        "ge95": sum(1 for v in vals if v >= 0.95),
        "n": len(vals),
        "bykind": {k: round(statistics.median(v), 4) for k, v in by.items()},
    }


def main():
    gold = parse_pages(GOLD.read_text(encoding="utf-8"))
    gkind = {n: classify(t) for n, t in gold.items()}
    args = sys.argv[1:]

    with pdfplumber.open(str(PDF)) as pdf:
        objs = list(pdf.pages)
        if len(args) >= 2:
            xt, yt = float(args[0]), float(args[1])
            xtr = float(args[2]) if len(args) > 2 else None
            kw = dict(x_density=4.5, x_tolerance=xt, y_tolerance=yt)
            scores, stat = evaluate(objs, gold, gkind, **kw)
            print(f"xt={xt} yt={yt}: {stat}")
            worst = sorted(scores, key=lambda x: x[1])[:20]
            print("worst:", [(n, round(s, 3)) for n, s in worst])
            return
        grid = []
        for xt in (0.8, 1.0, 1.2):
            for yt in (1.3, 1.5, 1.7, 2.0):
                grid.append(dict(x_density=4.5, x_tolerance=xt, y_tolerance=yt))
        for kw in grid:
            _, stat = evaluate(objs, gold, gkind, **kw)
            print(f"xt={kw['x_tolerance']} yt={kw['y_tolerance']}: "
                  f"med={stat['median']:.4f} mean={stat['mean']:.4f} min={stat['min']:.3f} "
                  f">=0.97:{stat['ge97']}/{stat['n']} >=0.95:{stat['ge95']} bykind={stat['bykind']}")


if __name__ == "__main__":
    main()
