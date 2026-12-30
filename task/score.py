#!/usr/bin/env python3
"""Score predictions on the MedBill Bench bill-audit task.

    python3 task/score.py task/labels_test.jsonl predictions.jsonl

Both files hold one JSON object per bill:
    {"bill_id": "test-0001", "errors": [{"line": 4, "type": "duplicate"}]}
A prediction is correct when its bill, line number and type all match a label.
Prints precision, recall and F1 for each error type and overall (micro-averaged),
and the share of error-free bills that were wrongly flagged.
"""
import json, sys

TYPES = ["duplicate", "unbundled", "units", "overcharge"]


def read(path):
    out = {}
    with open(path) as f:
        for line in f:
            if line.strip():
                o = json.loads(line)
                out[o["bill_id"]] = {(int(e["line"]), e["type"]) for e in o.get("errors", [])}
    return out


def prf(tp, fp, fn):
    p = tp / (tp + fp) if tp + fp else 0.0
    r = tp / (tp + fn) if tp + fn else 0.0
    f = 2 * p * r / (p + r) if p + r else 0.0
    return {"precision": round(100 * p, 1), "recall": round(100 * r, 1), "f1": round(100 * f, 1),
            "tp": tp, "fp": fp, "fn": fn}


def score(gold, pred):
    c = {t: [0, 0, 0] for t in TYPES}
    clean = flagged_clean = 0
    for bid, g in gold.items():
        p = pred.get(bid, set())
        for item in p:
            if item[1] in c:
                c[item[1]][0 if item in g else 1] += 1
        for item in g - p:
            c[item[1]][2] += 1
        if not g:
            clean += 1
            flagged_clean += bool(p)
    res = {t: prf(*c[t]) for t in TYPES}
    res["all"] = prf(*[sum(c[t][i] for t in TYPES) for i in range(3)])
    res["clean_bills"] = clean
    res["clean_bills_flagged_pct"] = round(100 * flagged_clean / clean, 1) if clean else 0.0
    return res


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    print(json.dumps(score(read(sys.argv[1]), read(sys.argv[2])), indent=2))
