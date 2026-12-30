#!/usr/bin/env python3
"""Two rule-based baselines for the bill-audit task.

    python3 task/baseline.py            # writes predictions and task/baseline_results.json

national   uses only data/benchmark.json and the NCCI and MUE tables. A charge is
           called an overcharge when its unit price is above the national p90
           gross charge. It does not know which hospital sent the bill.
hospital   the same rules, but a charge is an overcharge when its unit price is
           more than 25% above that hospital's own listed gross charge.
"""
import csv, gzip, json
from pathlib import Path
from score import read, score

ROOT = Path(__file__).resolve().parent.parent
DATA, OUT = ROOT / "data", Path(__file__).resolve().parent
REPEAT = {"91", "76", "77"}
DISTINCT = {"59", "XE", "XS", "XP", "XU"}


def load():
    bench = {r["code"]: r for r in json.load(open(DATA / "benchmark.json"))}
    ptp = {}
    with gzip.open(DATA / "ncci_ptp_pairs.csv.gz", "rt", newline="") as f:
        for row in csv.DictReader(f):
            if row["hospital_modifier_indicator"] in ("0", "1"):
                ptp[(row["column_1"], row["column_2"])] = row["hospital_modifier_indicator"]
    listed = {}
    with gzip.open(DATA / "hospital_prices.csv.gz", "rt", newline="") as f:
        for row in csv.DictReader(f):
            if row["gross_median"]:
                listed[(row["source_id"], row["code"])] = float(row["gross_median"])
    return bench, ptp, listed


def audit(bill, bench, ptp, listed, mode):
    found, seen = [], set()
    for l in bill["lines"]:
        rec = bench.get(l["code"], {})
        # A repeat that carries a repeat modifier is stated, not a duplicate.
        key = (l["code"], l["date"])
        if l["modifier"] not in REPEAT:
            if key in seen:
                found.append({"line": l["line"], "type": "duplicate"})
            seen.add(key)
        for o in bill["lines"]:
            if o is l or o["date"] != l["date"]:
                continue
            ind = ptp.get((o["code"], l["code"]))
            if ind == "0" or (ind == "1" and l["modifier"] not in DISTINCT):
                found.append({"line": l["line"], "type": "unbundled"})
                break
        limit = (rec.get("mue") or {}).get("outpatient_hospital")
        if limit is not None and l["units"] > limit:
            found.append({"line": l["line"], "type": "units"})
        unit_price = l["charge"] / max(l["units"], 1)
        if mode == "national":
            p90 = (rec.get("gross_charge") or {}).get("p90")
            if p90 and unit_price > p90:
                found.append({"line": l["line"], "type": "overcharge"})
        else:
            own = listed.get((bill["hospital_source_id"], l["code"]))
            if own and unit_price > 1.25 * own:
                found.append({"line": l["line"], "type": "overcharge"})
    return found


def main():
    bench, ptp, listed = load()
    results = {}
    for split in ("dev", "test"):
        bills = [json.loads(x) for x in open(OUT / f"bills_{split}.jsonl")]
        gold = read(OUT / f"labels_{split}.jsonl")
        for mode in ("national", "hospital"):
            path = OUT / "predictions" / f"{mode}_{split}.jsonl"
            path.parent.mkdir(exist_ok=True)
            with open(path, "w") as f:
                for b in bills:
                    f.write(json.dumps({"bill_id": b["bill_id"], "errors": audit(b, bench, ptp, listed, mode)}) + "\n")
            results[f"{mode}_{split}"] = score(gold, read(path))
    json.dump(results, open(OUT / "baseline_results.json", "w"), indent=2)
    for k, v in results.items():
        print(k, {t: v[t]["f1"] for t in ("duplicate", "unbundled", "units", "overcharge", "all")},
              "P", v["all"]["precision"], "R", v["all"]["recall"], "clean flagged", v["clean_bills_flagged_pct"])


if __name__ == "__main__":
    main()
