#!/usr/bin/env python3
"""Generate the MedBill Bench bill-audit task.

Writes generated itemised hospital bills with known, planted errors. Every
price is a real hospital's listed gross charge from data/hospital_prices.csv.gz,
and every planted error is defined by a public rule in this dataset (NCCI
procedure-to-procedure edits, MUE unit limits) or by the hospital's own list.
No patient data is involved.

    python3 task/generate.py            # rewrites task/bills_*.jsonl, labels_*.jsonl

Standard library only. Output is deterministic for a given SEED.
"""
import csv, gzip, json, random, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
OUT = Path(__file__).resolve().parent
SEED = 20261230
SPLITS = {"dev": 500, "test": 1000}
REPEAT_MODIFIERS = ["91", "76", "77"]      # a repeat on the same day, stated as such
UNBUNDLE_MODIFIERS = ["59", "XU", "XS"]    # a distinct service, where the edit allows it
ERROR_TYPES = ["duplicate", "unbundled", "units", "overcharge"]


def load():
    bench = {r["code"]: r for r in json.load(open(DATA / "benchmark.json"))}
    # Common, non-drug codes: the ones with a published fair range.
    common = {c for c, r in bench.items() if r.get("fair_low") is not None and r.get("gross_charge")}
    prices = {}
    with gzip.open(DATA / "hospital_prices.csv.gz", "rt", newline="") as f:
        for row in csv.DictReader(f):
            if row["code"] in common and row["gross_median"]:
                g = float(row["gross_median"])
                if g >= 5:
                    prices.setdefault(row["source_id"], {})[row["code"]] = g
    hospitals = {h["source_id"]: h for h in json.load(open(DATA / "hospitals.json"))}
    prices = {s: p for s, p in prices.items() if len(p) >= 150 and s in hospitals}
    ptp = {}
    with gzip.open(DATA / "ncci_ptp_pairs.csv.gz", "rt", newline="") as f:
        for row in csv.DictReader(f):
            ind = row["hospital_modifier_indicator"]
            if ind in ("0", "1") and row["column_1"] in common and row["column_2"] in common:
                ptp.setdefault(row["column_1"], []).append((row["column_2"], ind))
    mue = {}
    with open(DATA / "mue_values.csv", newline="") as f:
        for row in csv.DictReader(f):
            if row["outpatient_hospital_mue"]:
                mue[row["code"]] = int(row["outpatient_hospital_mue"])
    # A code with an MUE of 0 is an error on any bill, so keep it out of the pool.
    prices = {s: {c: g for c, g in p.items() if mue.get(c) != 0} for s, p in prices.items()}
    partners = {}
    for c1, pairs in ptp.items():
        for c2, _ in pairs:
            partners.setdefault(c1, set()).add(c2)
            partners.setdefault(c2, set()).add(c1)
    return bench, hospitals, prices, ptp, mue, partners


def money(x):
    return round(x + 1e-9, 2)


def make_bill(rng, bill_id, bench, hospitals, prices, ptp, mue, partners):
    sid = rng.choice(sorted(prices))
    plist = prices[sid]
    codes = sorted(plist)
    day = datetime.date(2026, 1, 1) + datetime.timedelta(days=rng.randrange(330))
    dates = [day.isoformat()]
    if rng.random() < 0.3:
        dates.append((day + datetime.timedelta(days=1)).isoformat())

    lines, labels = [], []

    def add(code, units=1, modifier="", date=None, factor=1.0, label=None):
        unit_price = plist[code] * factor
        lines.append({
            "line": len(lines) + 1,
            "date": date or rng.choice(dates),
            "code": code,
            "modifier": modifier,
            "units": units,
            "charge": money(unit_price * units),
        })
        if label:
            labels.append({"line": len(lines), "type": label})
        return lines[-1]

    # Correct lines. Keep the bill free of accidental errors: no repeated code,
    # no pair that an NCCI edit bundles, units within the MUE.
    used = set()
    def clashes(code):
        return code in used or not partners.get(code, set()).isdisjoint(used)
    for _ in range(rng.randint(4, 12)):
        for _try in range(20):
            code = rng.choice(codes)
            if not clashes(code):
                break
        else:
            continue
        used.add(code)
        limit = mue.get(code, 1)
        units = 1 if limit <= 1 or rng.random() < 0.8 else rng.randint(2, min(limit, 4))
        add(code, units)

    def fresh(pool):
        pool = [c for c in pool if not clashes(c)]
        return rng.choice(pool) if pool else None

    # Lines that look wrong and are not: the hard negatives.
    if rng.random() < 0.25:                      # a stated repeat
        src = rng.choice(lines)
        add(src["code"], src["units"], rng.choice(REPEAT_MODIFIERS), src["date"])
    if rng.random() < 0.25:                      # an allowed, modified pair
        firsts = [c for c in codes if any(i == "1" and c2 in plist for c2, i in ptp.get(c, ())) and not clashes(c)]
        if firsts:
            c1 = rng.choice(firsts)
            c2 = rng.choice([c2 for c2, i in ptp[c1] if i == "1" and c2 in plist])
            if not clashes(c2):
                d = rng.choice(dates)
                add(c1, 1, "", d); add(c2, 1, rng.choice(UNBUNDLE_MODIFIERS), d)
                used.update((c1, c2))
    if rng.random() < 0.25:                      # units exactly at the limit
        c = fresh([c for c in codes if 2 <= mue.get(c, 0) <= 6])
        if c:
            add(c, mue[c]); used.add(c)

    # Planted errors. 35% of bills carry none.
    n_err = 0 if rng.random() < 0.35 else rng.choice([1, 1, 2, 2, 3])
    for kind in rng.sample(ERROR_TYPES, n_err):
        if kind == "duplicate":
            flagged = {l["line"] for l in labels}
            pool = [l for l in lines if not l["modifier"] and l["line"] not in flagged]
            if not pool:
                continue
            src = rng.choice(pool)
            add(src["code"], src["units"], "", src["date"], label="duplicate")
        elif kind == "unbundled":
            firsts = [c for c in codes if any(c2 in plist for c2, _ in ptp.get(c, ())) and not clashes(c)]
            if not firsts:
                continue
            for _try in range(40):
                c1 = rng.choice(firsts)
                c2, ind = rng.choice([(c2, i) for c2, i in ptp[c1] if c2 in plist])
                if not clashes(c2):
                    break
            else:
                continue
            d = rng.choice(dates)
            add(c1, 1, "", d)
            # Indicator 0: never payable together. Indicator 1: only with a modifier, and none is given.
            add(c2, 1, rng.choice(UNBUNDLE_MODIFIERS) if ind == "0" and rng.random() < 0.3 else "", d, label="unbundled")
            used.update((c1, c2))
        elif kind == "units":
            c = fresh([c for c in codes if 1 <= mue.get(c, 0) <= 4])
            if not c:
                continue
            add(c, mue[c] + rng.randint(1, 3), label="units"); used.add(c)
        elif kind == "overcharge":
            c = fresh(codes)
            if not c:
                continue
            add(c, 1, factor=rng.uniform(1.5, 4.0), label="overcharge"); used.add(c)

    # Shuffle, renumber, keep labels pointing at the right lines.
    order = list(range(len(lines)))
    rng.shuffle(order)
    order.sort(key=lambda i: lines[i]["date"])
    # A duplicate is the later of two identical lines, so keep the pair in order.
    new_no = {lines[i]["line"]: n + 1 for n, i in enumerate(order)}
    lines = [dict(lines[i], line=n + 1) for n, i in enumerate(order)]
    labels = [{"line": new_no[l["line"]], "type": l["type"]} for l in labels]
    for lab in labels:
        if lab["type"] == "duplicate":
            me = lines[lab["line"] - 1]
            twins = [l["line"] for l in lines if (l["code"], l["date"], l["modifier"], l["units"]) ==
                     (me["code"], me["date"], me["modifier"], me["units"])]
            lab["line"] = max(twins)
    labels.sort(key=lambda l: (l["line"], l["type"]))

    h = hospitals[sid]
    total = money(sum(l["charge"] for l in lines))
    text = [f"{h.get('name') or 'HOSPITAL'}  ITEMIZED STATEMENT", "DATE        CODE   MOD  UNITS      CHARGE"]
    text += [f"{l['date']}  {l['code']:<6} {l['modifier']:<4} {l['units']:>5} {l['charge']:>11,.2f}" for l in lines]
    text.append(f"TOTAL CHARGES {total:>27,.2f}")
    bill = {"bill_id": bill_id, "hospital_source_id": sid, "state": h.get("state"),
            "lines": lines, "total": total, "text": "\n".join(text)}
    return bill, {"bill_id": bill_id, "errors": labels}


def main():
    bench, hospitals, prices, ptp, mue, partners = load()
    rng = random.Random(SEED)
    summary = {"seed": SEED, "hospitals_used": len(prices), "splits": {}}
    for split, n in SPLITS.items():
        counts = {t: 0 for t in ERROR_TYPES}
        n_lines = clean = 0
        with open(OUT / f"bills_{split}.jsonl", "w") as fb, open(OUT / f"labels_{split}.jsonl", "w") as fl:
            for i in range(n):
                bill, lab = make_bill(rng, f"{split}-{i + 1:04d}", bench, hospitals, prices, ptp, mue, partners)
                fb.write(json.dumps(bill) + "\n"); fl.write(json.dumps(lab) + "\n")
                n_lines += len(bill["lines"]); clean += not lab["errors"]
                for e in lab["errors"]:
                    counts[e["type"]] += 1
        summary["splits"][split] = {"bills": n, "lines": n_lines, "bills_without_errors": clean,
                                    "errors": counts, "errors_total": sum(counts.values())}
    json.dump(summary, open(OUT / "summary.json", "w"), indent=2)
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
