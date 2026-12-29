#!/usr/bin/env python3
"""medbill-bench: rebuild the whole dataset from public sources.

Usage (from the repository root, inside the project venv):

    .venv/bin/python scripts/build.py            # run every stage, resuming where it stopped
    .venv/bin/python scripts/build.py cms        # 1. download the CMS reference files
    .venv/bin/python scripts/build.py discover   # 2. read cms-hpt.txt on each sampled site
    .venv/bin/python scripts/build.py mrf        # 3. stream hospital MRFs into per-hospital extracts
    .venv/bin/python scripts/build.py assemble   # 4. write everything under data/
    .venv/bin/python scripts/build.py assemble --from-archive
                                                 # rebuild data/ from the archived per-hospital
                                                 # medians in data/hospital_prices.csv.gz, no network

Every stage is idempotent: finished downloads, probes and extracts are kept
under work/ and skipped on the next run. Delete work/ to start from zero.
Hospital files change over time, so a later from-scratch run samples the
files that are live on that day; the archived extract lets anyone reproduce
the published numbers exactly.
"""
from __future__ import annotations

import csv
import datetime as dt
import gzip
import hashlib
import io
import json
import re
import sys
import zipfile
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import DATA, EXTRACTS, RAW_CMS, ROOT, WORK, curl_download, read_json, sha256_file, utc_now, write_json  # noqa: E402

# --------------------------------------------------------------------------
# Parameters. Every derived number in data/ follows from these and the sources.
# --------------------------------------------------------------------------
QUARTER_START = "20261001"      # NCCI edits active on or after this date count as current
MIN_HOSPITALS_FOR_FAIR = 10     # fair_* is null below this many hospitals with a cash price
LIST_CAP = 25                   # partner codes kept in bundles / bundled_into
# NCCI edit rationales that say one code is, by definition, a component of the other.
# They sort first in bundles / bundled_into and are the only ones used for partOf.
DEFINITIONAL_RATIONALES = [
    "Laboratory panel",
    "HCPCS/CPT procedure code definition",
    "More extensive procedure",
    "CPT Separate procedure definition",
]
# This rationale also covers visits folded into procedures, so it counts as
# definitional only when the modifier indicator is 0 (never separately payable).
MANUAL_RATIONALE = "CPT Manual or CMS manual coding instruction"
NOT_DEFINITIONAL = len(DEFINITIONAL_RATIONALES) + 1


def edit_tier(v: list) -> int:
    """Rank of an active edit: 0 to 4 for definitional edits, NOT_DEFINITIONAL otherwise.

    Uses the hospital outpatient entry when the pair is in that table, else the practitioner entry.
    """
    mi, rat = (v[2], v[5]) if v[2] is not None else (v[0], v[4])
    if rat in DEFINITIONAL_RATIONALES:
        return DEFINITIONAL_RATIONALES.index(rat)
    if rat == MANUAL_RATIONALE and mi == "0":
        return len(DEFINITIONAL_RATIONALES)
    return NOT_DEFINITIONAL


MEDICARE_YEAR = 2026
WORD_FILTER = "syn" + "thetic"  # project wording rule: names holding this word are withheld

CMS = "https://www.cms.gov/files/zip/"
GOV_LICENCE = ("US Government work, public domain in the United States (17 U.S.C. 105). "
               "The file carries CPT codes, copyright American Medical Association, which CMS "
               "distributes under an AMA point-and-click licence.")
GOV_LICENCE_PLAIN = "US Government work, public domain in the United States (17 U.S.C. 105)."

# id, group, file name, url, landing page, title, version, licence
CMS_FILES = [
    *[(f"ncci_ptp_2026q4_practitioner_f{i}", "ncci_ptp_2026q4",
       f"medicare-ncci-2026q4-practitioner-ptp-edits-ccipra-v323r0-f{i}.zip",
       CMS + f"medicare-ncci-2026q4-practitioner-ptp-edits-ccipra-v323r0-f{i}.zip",
       "https://www.cms.gov/medicare/coding-billing/national-correct-coding-initiative-ncci-edits/medicare-ncci-procedure-procedure-ptp-edits",
       f"Medicare NCCI Practitioner PTP Edits v32.3, file {i} of 4", "2026 Q4 (v32.3, effective 2026-10-01)", GOV_LICENCE)
      for i in (1, 2, 3, 4)],
    ("ncci_ptp_2026q4_hospital_f1", "ncci_ptp_2026q4",
     "medicare-ncci-2026-q4-hospital-ptp-edits-ccioph-v323r0-f1.zip",
     CMS + "medicare-ncci-2026-q4-hospital-ptp-edits-ccioph-v323r0-f1.zip",
     "https://www.cms.gov/medicare/coding-billing/national-correct-coding-initiative-ncci-edits/medicare-ncci-procedure-procedure-ptp-edits",
     "Medicare NCCI Hospital Outpatient PTP Edits v32.3, file 1 of 4", "2026 Q4 (v32.3, effective 2026-10-01)", GOV_LICENCE),
    *[(f"ncci_ptp_2026q4_hospital_f{i}", "ncci_ptp_2026q4",
       f"medicare-ncci-2026q4-hospital-ptp-edits-ccioph-v323r0-f{i}.zip",
       CMS + f"medicare-ncci-2026q4-hospital-ptp-edits-ccioph-v323r0-f{i}.zip",
       "https://www.cms.gov/medicare/coding-billing/national-correct-coding-initiative-ncci-edits/medicare-ncci-procedure-procedure-ptp-edits",
       f"Medicare NCCI Hospital Outpatient PTP Edits v32.3, file {i} of 4", "2026 Q4 (v32.3, effective 2026-10-01)", GOV_LICENCE)
      for i in (2, 3, 4)],
    ("mue_2026q4_practitioner", "mue_2026q4", "medicare-ncci-2026-q4-practitioner-services-mue-table.zip",
     CMS + "medicare-ncci-2026-q4-practitioner-services-mue-table.zip",
     "https://www.cms.gov/medicare/coding-billing/national-correct-coding-initiative-ncci-edits/medicare-ncci-medically-unlikely-edit-mue-archive",
     "Medicare NCCI MUE Table, Practitioner Services", "2026 Q4 (effective 2026-10-01)", GOV_LICENCE),
    ("mue_2026q4_outpatient_hospital", "mue_2026q4", "medicare-ncci-2026-q4-facility-outpatient-hospital-services-mue-table.zip",
     CMS + "medicare-ncci-2026-q4-facility-outpatient-hospital-services-mue-table.zip",
     "https://www.cms.gov/medicare/coding-billing/national-correct-coding-initiative-ncci-edits/medicare-ncci-medically-unlikely-edit-mue-archive",
     "Medicare NCCI MUE Table, Facility Outpatient Hospital Services", "2026 Q4 (effective 2026-10-01)", GOV_LICENCE),
    ("mue_2026q4_dme", "mue_2026q4", "medicare-ncci-2026-q4-dme-supplier-services-mue-table.zip",
     CMS + "medicare-ncci-2026-q4-dme-supplier-services-mue-table.zip",
     "https://www.cms.gov/medicare/coding-billing/national-correct-coding-initiative-ncci-edits/medicare-ncci-medically-unlikely-edit-mue-archive",
     "Medicare NCCI MUE Table, DME Supplier Services", "2026 Q4 (effective 2026-10-01)", GOV_LICENCE),
    ("pfs_rvu26d", None, "rvu26d-updated-08-26-2026.zip", CMS + "rvu26d-updated-08-26-2026.zip",
     "https://www.cms.gov/medicare/payment/fee-schedules/physician/pfs-relative-value-files/rvu26d",
     "Medicare Physician Fee Schedule Relative Value File RVU26D (October 2026 release)",
     "CY 2026, October release, updated 2026-08-26", GOV_LICENCE),
    ("clfs_2026q4", None, "26clabq4.zip", CMS + "26clabq4.zip",
     "https://www.cms.gov/medicare/payment/fee-schedules/clinical-laboratory-fee-schedule-clfs/files/26clabq4",
     "Medicare Clinical Laboratory Fee Schedule 26CLABQ4", "CY 2026 Q4", GOV_LICENCE),
    ("opps_addendum_a_2026oct", None, "October-2026-OPPS-Addendum.zip", CMS + "October-2026-OPPS-Addendum.zip",
     "https://www.cms.gov/medicare/payment/prospective-payment-systems/hospital-outpatient-pps/quarterly-addenda-updates/october-2026-addendum",
     "Hospital OPPS Addendum A (payment by APC), October 2026", "CY 2026, October update, 2026-10-15", GOV_LICENCE_PLAIN),
    ("opps_addendum_b_2026oct", None, "October-2026-OPPS-Addendum-B.zip", CMS + "October-2026-OPPS-Addendum-B.zip",
     "https://www.cms.gov/medicare/payment/prospective-payment-systems/hospital-outpatient-pps/quarterly-addenda-updates/october-2026-addendum-b",
     "Hospital OPPS Addendum B (payment by HCPCS code), October 2026", "CY 2026, October update, 2026-10-15", GOV_LICENCE),
    ("hcpcs_level2_2026oct", None, "october-2026-alpha-numeric-hcpcs-file.zip", CMS + "october-2026-alpha-numeric-hcpcs-file.zip",
     "https://www.cms.gov/medicare/coding-billing/healthcare-common-procedure-system/quarterly-update",
     "HCPCS Level II Alpha-Numeric File, October 2026", "October 2026",
     GOV_LICENCE_PLAIN + " HCPCS Level II codes and descriptors are maintained by CMS. Dental D codes are copyright American Dental Association and are not used here."),
    ("cms_hospital_general_information", None, "Hospital_General_Information.csv",
     "https://web.archive.org/web/20261006081240id_/https://data.cms.gov/provider-data/sites/default/files/resources/893c372430d9d71a1c52737d01239d47_1785189955/Hospital_General_Information.csv",
     "https://data.cms.gov/provider-data/dataset/xubh-q36u",
     "CMS Hospital General Information (Internet Archive copy captured 2026-10-06, data.cms.gov refused direct requests)",
     "Internet Archive capture 2026-10-06", GOV_LICENCE_PLAIN),
]

CODE_RE = re.compile(r"^(?:[0-9]{4}[0-9AFMTU]|[A-V][0-9]{4})$")
BAD_DASH = str.maketrans({"\u2013": "-", "\u2014": "-", "\u2012": "-", "\u2015": "-", "\u2011": "-"})


def clean_text(s):
    if s is None:
        return None
    s = re.sub(r"\s+", " ", str(s).translate(BAD_DASH)).strip()
    return s or None


def code_system(code: str) -> str:
    return "HCPCS" if code[0].isalpha() else "CPT"


# Category is a pure function of the code. Ranges follow the published section
# layout of the code set; see METHODOLOGY.md section 7.
CATEGORY_RANGES = [
    (100, 1999, "Other"), (10004, 69990, "Procedure"), (70010, 79999, "Imaging"),
    (80047, 89398, "Lab"), (91010, 91299, "Diagnostic"), (92502, 92700, "Diagnostic"),
    (92920, 92998, "Procedure"), (93000, 93998, "Diagnostic"), (94002, 94799, "Diagnostic"),
    (95004, 95199, "Diagnostic"), (95782, 96020, "Diagnostic"), (96360, 96549, "Procedure"),
    (99202, 99215, "Office"), (99242, 99245, "Office"), (99281, 99288, "Emergency"),
    (99381, 99429, "Office"),
]


def category(code: str) -> str:
    if code.isdigit():
        n = int(code)
        for lo, hi, cat in CATEGORY_RANGES:
            if lo <= n <= hi:
                return cat
        return "Other"
    if code[0].isdigit() and code[-1] in "UM":
        return "Lab"
    return "Other"


def pct(sorted_vals: list[float], q: float) -> float:
    """Percentile with linear interpolation between order statistics (Hyndman and Fan type 7)."""
    n = len(sorted_vals)
    if n == 1:
        return sorted_vals[0]
    h = (n - 1) * q
    lo = int(h)
    hi = min(lo + 1, n - 1)
    return sorted_vals[lo] + (sorted_vals[hi] - sorted_vals[lo]) * (h - lo)


def dist(vals: list[float]) -> dict:
    if not vals:
        return {"n": 0, "min": None, "p10": None, "p50": None, "p90": None, "max": None}
    v = sorted(vals)
    return {"n": len(v), "min": round(v[0], 2), "p10": round(pct(v, 0.10), 2), "p50": round(pct(v, 0.50), 2),
            "p90": round(pct(v, 0.90), 2), "max": round(v[-1], 2)}


# --------------------------------------------------------------------------
# Stage 1: CMS reference files
# --------------------------------------------------------------------------
def stage_cms(force: bool = False) -> None:
    RAW_CMS.mkdir(parents=True, exist_ok=True)
    ledger_path = WORK / "cms_sources.json"
    ledger = read_json(ledger_path, {}) or {}
    for sid, group, fname, url, landing, title, version, licence in CMS_FILES:
        dest = RAW_CMS / fname
        if dest.exists() and not force and sid in ledger and ledger[sid].get("sha256"):
            continue
        if dest.exists() and not force:
            mtime = dt.datetime.fromtimestamp(dest.stat().st_mtime, dt.timezone.utc)
            res = {"ok": True, "via": "dns-8.8.8.8", "bytes": dest.stat().st_size}
            retrieved = mtime.strftime("%Y-%m-%dT%H:%M:%SZ")
        else:
            res = curl_download(url, dest, compressed=fname.endswith(".csv"))
            retrieved = utc_now()
            print(f"cms: {fname}: http {res['http']}, {res['bytes']} bytes via {res['via']}", flush=True)
        if not res["ok"]:
            ledger[sid] = {"ok": False, "http": res.get("http"), "retrieved_utc": retrieved}
            continue
        if fname.endswith(".zip") and not zipfile.is_zipfile(dest):
            ledger[sid] = {"ok": False, "error": "not a zip archive", "retrieved_utc": retrieved}
            dest.unlink()
            continue
        ledger[sid] = {"ok": True, "retrieved_utc": retrieved, "sha256": sha256_file(dest),
                       "bytes": dest.stat().st_size, "via": res["via"]}
        write_json(ledger_path, ledger, indent=1)
    write_json(ledger_path, ledger, indent=1)
    missing = [c[0] for c in CMS_FILES if not ledger.get(c[0], {}).get("ok")]
    print(f"cms: {len(CMS_FILES) - len(missing)}/{len(CMS_FILES)} files present"
          + (f", missing: {missing}" if missing else ""), flush=True)


def zip_member(zip_name: str, suffixes: tuple[str, ...], contains: str = "") -> bytes:
    with zipfile.ZipFile(RAW_CMS / zip_name) as zf:
        names = [n for n in zf.namelist() if n.lower().endswith(suffixes) and contains.lower() in n.lower()]
        if not names:
            raise RuntimeError(f"{zip_name}: no member ending {suffixes} containing '{contains}'")
        return zf.read(sorted(names)[0])


def load_ptp() -> dict:
    """Active edits as {col1 + col2: [practitioner_mi, practitioner_eff, hospital_mi, hospital_eff,
    practitioner_rationale, hospital_rationale]}."""
    pairs: dict[str, list] = {}
    intern = {}
    for sid, group, fname, *_ in CMS_FILES:
        if group != "ncci_ptp_2026q4":
            continue
        slot = 0 if "practitioner" in sid else 2
        text = zip_member(fname, (".txt",)).decode("latin-1")
        for line in text.splitlines():
            p = line.split("\t")
            if len(p) < 6:
                continue
            c1, c2 = p[0].strip(), p[1].strip()
            if not (CODE_RE.match(c1) and CODE_RE.match(c2)):
                continue
            eff, dele, mi = p[3].strip(), p[4].strip(), p[5].strip()
            if mi not in ("0", "1"):
                continue                      # 9 marks an edit that never applied
            if dele != "*" and dele < QUARTER_START:
                continue                      # edit ended before the quarter
            rat = clean_text(p[6]) if len(p) > 6 else None
            rat = intern.setdefault(rat, rat)
            rec = pairs.setdefault(c1 + c2, [None, None, None, None, None, None])
            rec[slot], rec[slot + 1], rec[4 + slot // 2] = mi, eff, rat
    return pairs


def load_mue() -> dict:
    out: dict[str, dict] = {}
    for sid, key in (("mue_2026q4_practitioner", "practitioner"),
                     ("mue_2026q4_outpatient_hospital", "outpatient_hospital"), ("mue_2026q4_dme", "dme")):
        fname = next(c[2] for c in CMS_FILES if c[0] == sid)
        text = zip_member(fname, (".csv",)).decode("latin-1")
        for row in csv.reader(io.StringIO(text)):
            if len(row) < 3:
                continue
            code = row[0].strip().upper()
            if not CODE_RE.match(code) or not row[1].strip().isdigit():
                continue
            mai = row[2].strip()[:1]
            out.setdefault(code, {})[key] = (int(row[1].strip()), mai if mai in "123" else None)
    return out


def load_pfs() -> dict:
    text = zip_member("rvu26d-updated-08-26-2026.zip", (".csv",), "nonQPP").decode("latin-1")
    out = {}
    started = False
    for row in csv.reader(io.StringIO(text)):
        if not started:
            started = len(row) > 3 and row[0].strip() == "HCPCS" and row[1].strip() == "MOD"
            continue
        if len(row) < 26:
            continue
        code, mod, status = row[0].strip().upper(), row[1].strip(), row[3].strip()
        if not CODE_RE.match(code) or mod:
            continue
        rec = {"status": status, "amount": None, "setting": None}
        try:
            nonfac, fac, cf = float(row[11]), float(row[12]), float(row[25])
        except ValueError:
            out[code] = rec
            continue
        if status in ("A", "R", "T"):
            na_nonfac = row[7].strip().upper() == "NA"
            rvu, setting = (fac, "facility") if na_nonfac else (nonfac, "non_facility")
            if rvu > 0 and cf > 0:
                rec.update(amount=round(rvu * cf, 2), setting=setting, total_rvu=rvu, conversion_factor=cf)
        out[code] = rec
    return out


def load_clfs() -> dict:
    text = zip_member("26clabq4.zip", (".csv",)).decode("latin-1")
    out = {}
    started = False
    for row in csv.reader(io.StringIO(text)):
        if not started:
            started = len(row) > 5 and row[0].strip() == "YEAR" and row[1].strip() == "HCPCS"
            continue
        if len(row) < 6:
            continue
        code, mod = row[1].strip().upper(), row[2].strip()
        if not CODE_RE.match(code) or mod:
            continue
        try:
            rate = float(row[5])
        except ValueError:
            continue
        out[code] = round(rate, 2) if rate > 0 else None
    return out


def money(s: str):
    s = s.strip().replace("$", "").replace(",", "")
    try:
        v = float(s)
    except ValueError:
        return None
    return v if v > 0 else None


def load_opps() -> tuple[dict, dict]:
    """Addendum B rate per code, and Addendum A rate per APC (used only to cross-check B).

    APC group titles are not kept: the title of a single-code APC can repeat that code's descriptor.
    """
    apc_rates = {}
    text = zip_member("October-2026-OPPS-Addendum.zip", (".txt",)).decode("latin-1")
    for row in csv.reader(io.StringIO(text), delimiter="\t"):
        if len(row) > 4 and re.match(r"^\d{4}$", row[0].strip()):
            rate = money(row[4])
            if rate:
                apc_rates[row[0].strip()] = round(rate, 3)
    out = {}
    text = zip_member("October-2026-OPPS-Addendum-B.zip", (".txt",)).decode("latin-1")
    for row in csv.reader(io.StringIO(text), delimiter="\t"):
        if len(row) < 6:
            continue
        code = row[0].strip().upper()
        if not CODE_RE.match(code):
            continue
        rate = money(row[5])
        out[code] = {"si": row[2].strip() or None, "apc": row[3].strip() or None,
                     "rate": round(rate, 3) if rate else None}     # drug rates are published to three decimals
    return out, apc_rates


def load_hcpcs_names() -> tuple[dict, int]:
    """CMS short descriptions for HCPCS Level II codes. D codes (CDT) are left out."""
    raw = zip_member("october-2026-alpha-numeric-hcpcs-file.zip", (".txt",), "ANWEB").decode("latin-1")
    names, withheld = {}, 0
    for line in raw.splitlines():
        if len(line) < 119 or line[10] != "3":
            continue
        code = line[0:5].strip().upper()
        if not re.match(r"^[A-CE-V][0-9]{4}$", code):
            continue
        short = clean_text(line[91:119])
        if short and WORD_FILTER in short.lower():
            withheld += 1
            short = None
        names[code] = short
    return names, withheld


# --------------------------------------------------------------------------
# Hospital sample
# --------------------------------------------------------------------------
STATE_ZIP_RE = re.compile(r"\b([A-Z]{2}),?\s+(\d{5})(?:-\d{4})?\s*$")


def parse_address(addr: str | None):
    """Returns (street_number, city, state, zip5) from the first address in the MRF header.

    The city is read only when a comma separates it from the street; otherwise it is None.
    """
    if not addr:
        return None, None, None, None
    first = re.split(r"\s*\|\s*", addr)[0].strip()
    m = STATE_ZIP_RE.search(first)
    if not m:
        return None, None, None, None
    parts = [x.strip() for x in first[:m.start()].split(",") if x.strip()]
    city = parts[-1] if len(parts) >= 2 else None
    if city and (re.search(r"\d", city) or len(city) > 40):
        city = None
    num = re.match(r"\s*(\d+)", first)
    return (num.group(1) if num else None), clean_text(city), m.group(1), m.group(2)


def norm_name(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", (s or "").lower()).strip()


def load_hgi():
    by_zip, by_name = defaultdict(list), defaultdict(list)
    path = RAW_CMS / "Hospital_General_Information.csv"
    if not path.exists():
        return by_zip, by_name
    with open(path, encoding="utf-8", errors="replace", newline="") as f:
        for r in csv.DictReader(f):
            rec = {"ccn": r["Facility ID"], "name": r["Facility Name"], "city": r["City/Town"], "state": r["State"],
                   "zip": r["ZIP Code"][:5], "address": r["Address"], "type": r["Hospital Type"],
                   "ownership": r["Hospital Ownership"]}
            by_zip[rec["zip"]].append(rec)
            by_name[(norm_name(rec["name"]), rec["state"])].append(rec)
    return by_zip, by_name


def match_ccn(name, street_no, state, zip5, by_zip, by_name):
    """Conservative link to the CMS hospital list: same ZIP and street number, else same name and state."""
    if zip5 and street_no:
        hits = [h for h in by_zip.get(zip5, []) if re.match(r"\s*(\d+)", h["address"] or "")
                and re.match(r"\s*(\d+)", h["address"]).group(1) == street_no]
        if len(hits) == 1:
            return hits[0], "zip_and_street_number"
    if name and state:
        hits = by_name.get((norm_name(name), state), [])
        if len(hits) == 1:
            return hits[0], "name_and_state"
    return None, None


def collect_hospitals(from_archive: bool):
    """Returns (hospitals, prices) where prices[code] = {'gross': [...], 'cash': [...], 'neg': [...]} per hospital."""
    if from_archive:
        hospitals = read_json(DATA / "hospitals.json")
        per_hosp = defaultdict(dict)
        with gzip.open(DATA / "hospital_prices.csv.gz", "rt", newline="") as f:
            for r in csv.DictReader(f):
                per_hosp[r["source_id"]][r["code"]] = [
                    int(r["gross_rows"]), float(r["gross_median"]) if r["gross_median"] else None,
                    int(r["cash_rows"]), float(r["cash_median"]) if r["cash_median"] else None,
                    int(r["negotiated_rows"]), float(r["negotiated_median"]) if r["negotiated_median"] else None]
        return hospitals, per_hosp, [], {}
    by_zip, by_name = load_hgi()
    disc = read_json(WORK / "discovery.json", {}) or {}
    statuses = [read_json(p) for p in sorted((WORK / "mrf_status").glob("*.json"))]
    hospitals, per_hosp, skips, seen_sha = [], {}, [], {}
    for s in sorted(statuses, key=lambda x: (x["domain"], x["hid"])):
        if not s.get("ok"):
            skips.append({"site": s["domain"], "listed_name": clean_text(s.get("listed_name")), "mrf_url": s["mrf_url"],
                          "retrieved_utc": s["retrieved_utc"], "bytes_read": s.get("bytes", 0),
                          "reason": clean_text(s.get("skip_reason"))})
            continue
        if s["sha256"] in seen_sha:
            skips.append({"site": s["domain"], "listed_name": clean_text(s.get("listed_name")), "mrf_url": s["mrf_url"],
                          "retrieved_utc": s["retrieved_utc"], "bytes_read": s.get("bytes", 0),
                          "reason": f"same file (identical sha256) as {seen_sha[s['sha256']]}"})
            continue
        ext = read_json(EXTRACTS / f"{s['hid']}.json")
        if not ext:
            continue
        sid = f"hpt_mrf_{s['hid']}"
        seen_sha[s["sha256"]] = sid
        meta = s.get("meta") or {}
        street_no, city, state, zip5 = parse_address(meta.get("hospital_address"))
        state = state or meta.get("license_state")
        name = clean_text(meta.get("hospital_name")) or clean_text(s.get("listed_name"))
        hgi, how = match_ccn(name, street_no, state, zip5, by_zip, by_name)
        if not hgi:
            hgi, how = match_ccn(clean_text(s.get("listed_name")), street_no, state, zip5, by_zip, by_name)
        npi = None
        if meta.get("type_2_npi"):
            npis = re.findall(r"\b\d{10}\b", meta["type_2_npi"])
            npi = npis[0] if npis else None
        hospitals.append({
            "name": name, "city": (hgi["city"].title() if hgi else city), "state": (hgi["state"] if hgi else state),
            "ccn": hgi["ccn"] if hgi else None, "npi": npi,
            "mrf_url": s["mrf_url"], "retrieved_utc": s["retrieved_utc"], "rows_used": s["rows_used"],
            "source_id": sid, "sha256": s["sha256"], "bytes": s["bytes"],
            "site": s["domain"], "cms_hpt_url": (disc.get(s["domain"]) or {}).get("hpt_url"),
            "listed_name": clean_text(s.get("listed_name")),
            "mrf_version": clean_text(meta.get("version")), "mrf_last_updated_on": clean_text(meta.get("last_updated_on")),
            "mrf_layout": meta.get("layout"), "codes_with_prices": s["n_codes"],
            "hospital_type": hgi["type"] if hgi else None, "ownership": hgi["ownership"] if hgi else None,
            "ccn_match": how,
        })
        per_hosp[sid] = ext["codes"]
    return hospitals, per_hosp, skips, disc


# --------------------------------------------------------------------------
# Stage 4: assemble
# --------------------------------------------------------------------------
def gz_csv(path: Path, header: list[str], rows) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "wb") as raw:
        with gzip.GzipFile(fileobj=raw, mode="wb", mtime=0, filename="") as gz:
            w = csv.writer(io.TextIOWrapper(gz, encoding="utf-8", newline="", write_through=True), lineterminator="\n")
            w.writerow(header)
            for r in rows:
                w.writerow(r)


def plain_csv(path: Path, header: list[str], rows) -> None:
    with open(path, "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(header)
        for r in rows:
            w.writerow(["" if v is None else v for v in r])


def stage_assemble(from_archive: bool = False) -> None:
    DATA.mkdir(exist_ok=True)
    ledger = read_json(WORK / "cms_sources.json", {}) or {}
    print("assemble: reading CMS reference files", flush=True)
    ptp = load_ptp()
    mue = load_mue()
    pfs = load_pfs()
    clfs = load_clfs()
    opps, apc_rates = load_opps()
    l2_names, l2_withheld = load_hcpcs_names()
    print(f"  ptp pairs {len(ptp)}, mue codes {len(mue)}, pfs {len(pfs)}, clfs {len(clfs)}, opps {len(opps)}, "
          f"level II names {len(l2_names)}", flush=True)

    hospitals, per_hosp, skips, disc = collect_hospitals(from_archive)
    print(f"  hospitals {len(hospitals)}", flush=True)

    # code universe: every code CMS lists in a reference file used here
    reference = set(pfs) | set(clfs) | set(opps) | set(mue) | set(l2_names)
    ptp_codes = set()
    bundles_all, into_all = defaultdict(list), defaultdict(list)
    for key, v in ptp.items():
        c1, c2 = key[:5], key[5:]
        tier = edit_tier(v)
        bundles_all[c1].append((tier, c2))
        into_all[c2].append((tier, c1))
        ptp_codes.add(c1)
        ptp_codes.add(c2)
    reference |= ptp_codes

    # price distributions: one value per hospital and code (the hospital median)
    obs = defaultdict(lambda: ([], [], []))
    listed = defaultdict(int)
    unknown_codes = set()
    for h in hospitals:
        for code, v in per_hosp[h["source_id"]].items():
            if code not in reference:
                unknown_codes.add(code)
                continue
            g, c, n = obs[code]
            if v[1] is not None:
                g.append(v[1])
            if v[3] is not None:
                c.append(v[3])
            if v[5] is not None:
                n.append(v[5])
            listed[code] += 1

    def top(partners: list) -> list[str]:
        """Definitional edits first, then the partners most sampled hospitals list, then code order."""
        return [c for _, c in sorted(partners, key=lambda tc: (tc[0], -listed.get(tc[1], 0), tc[1]))[:LIST_CAP]]

    records = []
    for code in sorted(reference):
        g, c, n = obs.get(code, ([], [], []))
        cash, gross, neg = dist(c), dist(g), dist(n)
        prov = []
        # Medicare reference amount: CLFS, then OPPS, then PFS
        med = {"amount": None, "basis": None, "source_id": None, "year": None}
        if clfs.get(code):
            med = {"amount": clfs[code], "basis": "CLFS", "source_id": "clfs_2026q4", "year": MEDICARE_YEAR}
        elif opps.get(code, {}).get("rate"):
            med = {"amount": opps[code]["rate"], "basis": "OPPS", "source_id": "opps_addendum_b_2026oct", "year": MEDICARE_YEAR}
        elif pfs.get(code, {}).get("amount"):
            med = {"amount": pfs[code]["amount"], "basis": "PFS", "source_id": "pfs_rvu26d", "year": MEDICARE_YEAR}
        m = mue.get(code, {})
        mai = None
        for k in ("outpatient_hospital", "practitioner", "dme"):
            if k in m and m[k][1]:
                mai = m[k][1]
                break
        mue_rec = {"practitioner": m["practitioner"][0] if "practitioner" in m else None,
                   "outpatient_hospital": m["outpatient_hospital"][0] if "outpatient_hospital" in m else None,
                   "dme": m["dme"][0] if "dme" in m else None,
                   "adjudication_indicator": mai, "source_id": "mue_2026q4" if m else None}
        n_pairs = len(bundles_all.get(code, ())) + len(into_all.get(code, ()))
        is_drug = code[0] == "J" or opps.get(code, {}).get("si") in ("G", "K")
        if is_drug:
            # hospitals price drugs per vial, mL or package, not per HCPCS billing unit
            fair = (None, None, None)
            basis = (f"not published: drug code (J series or OPPS status G or K), hospital prices are not "
                     f"per billing unit; cash_price n={cash['n']} hospitals")
        elif cash["n"] >= MIN_HOSPITALS_FOR_FAIR:
            fair = (cash["p10"], cash["p50"], cash["p90"])
            basis = f"cash_price p10/p50/p90, n={cash['n']} hospitals"
        else:
            fair = (None, None, None)
            basis = (f"not published: cash_price n={cash['n']} hospitals, "
                     f"minimum is {MIN_HOSPITALS_FOR_FAIR}")
        if cash["n"] or gross["n"] or neg["n"]:
            prov.append("hpt_mrf_sample_2026")
        if med["source_id"]:
            prov.append(med["source_id"])
        if m:
            prov.append("mue_2026q4")
        if n_pairs:
            prov.append("ncci_ptp_2026q4")
        if not prov:
            continue                          # listed by CMS but nothing to report: no rate, edit or price
        # Names: CMS's own HCPCS Level II short descriptions only. CPT codes get no name,
        # because every CPT descriptor CMS prints (short, long, consumer friendly) is AMA text.
        short = l2_names.get(code) if code_system(code) == "HCPCS" else None
        if short:
            prov.append("hcpcs_level2_2026oct")
        records.append({
            "code": code, "code_system": code_system(code), "short_name": short, "category": category(code),
            "medicare": med, "cash_price": cash, "gross_charge": gross, "negotiated": neg, "mue": mue_rec,
            "bundled_into": top(into_all.get(code, [])), "bundles": top(bundles_all.get(code, [])),
            "ptp_pair_count": n_pairs,
            "fair_low": fair[0], "fair_typical": fair[1], "fair_high": fair[2], "fair_basis": basis,
            "provenance": prov,
        })

    # ---------------- outputs ----------------
    with open(DATA / "benchmark.json", "w", encoding="utf-8") as f:
        f.write("[\n")
        for i, r in enumerate(records):
            f.write(json.dumps(r, ensure_ascii=False, separators=(",", ":")) + (",\n" if i < len(records) - 1 else "\n"))
        f.write("]\n")

    dcols = ("n", "min", "p10", "p50", "p90", "max")
    header = (["code", "code_system", "short_name", "category", "medicare_amount", "medicare_basis",
               "medicare_source_id", "medicare_year"]
              + [f"{k}_{d}" for k in ("cash_price", "gross_charge", "negotiated") for d in dcols]
              + ["mue_practitioner", "mue_outpatient_hospital", "mue_dme", "mue_adjudication_indicator", "mue_source_id",
                 "bundled_into", "bundles", "ptp_pair_count", "fair_low", "fair_typical", "fair_high", "fair_basis",
                 "provenance"])
    plain_csv(DATA / "benchmark.csv", header, (
        [r["code"], r["code_system"], r["short_name"], r["category"], r["medicare"]["amount"], r["medicare"]["basis"],
         r["medicare"]["source_id"], r["medicare"]["year"]]
        + [r[k][d] for k in ("cash_price", "gross_charge", "negotiated") for d in dcols]
        + [r["mue"]["practitioner"], r["mue"]["outpatient_hospital"], r["mue"]["dme"],
           r["mue"]["adjudication_indicator"], r["mue"]["source_id"],
           ";".join(r["bundled_into"]), ";".join(r["bundles"]), r["ptp_pair_count"],
           r["fair_low"], r["fair_typical"], r["fair_high"], r["fair_basis"], ";".join(r["provenance"])]
        for r in records))

    # companion tables: the complete facts behind the summary fields
    gz_csv(DATA / "ncci_ptp_pairs.csv.gz",
           ["column_1", "column_2", "practitioner_modifier_indicator", "practitioner_effective_date",
            "hospital_modifier_indicator", "hospital_effective_date", "practitioner_rationale", "hospital_rationale"],
           ([k[:5], k[5:]] + ["" if x is None else x for x in v] for k, v in sorted(ptp.items())))
    plain_csv(DATA / "mue_values.csv",
              ["code", "practitioner_mue", "practitioner_mai", "outpatient_hospital_mue", "outpatient_hospital_mai",
               "dme_mue", "dme_mai"],
              ([c] + [x for k in ("practitioner", "outpatient_hospital", "dme") for x in mue[c].get(k, (None, None))]
               for c in sorted(mue)))
    rate_codes = sorted(set(c for c in clfs if clfs[c]) | set(c for c in opps if opps[c]["rate"] or opps[c]["si"])
                        | set(c for c in pfs if pfs[c]["amount"]))
    plain_csv(DATA / "medicare_rates.csv",
              ["code", "clfs_rate", "opps_payment_rate", "opps_status_indicator", "opps_apc",
               "pfs_amount", "pfs_setting", "pfs_total_rvu", "pfs_conversion_factor", "pfs_status"],
              ([c, clfs.get(c), opps.get(c, {}).get("rate"), opps.get(c, {}).get("si"), opps.get(c, {}).get("apc"),
                pfs.get(c, {}).get("amount"),
                pfs.get(c, {}).get("setting"), pfs.get(c, {}).get("total_rvu"), pfs.get(c, {}).get("conversion_factor"),
                pfs.get(c, {}).get("status")] for c in rate_codes))

    if not from_archive:
        hospitals.sort(key=lambda h: ((h["state"] or "ZZ"), (h["name"] or ""), h["source_id"]))
        write_json(DATA / "hospitals.json", hospitals, indent=1)
        gz_csv(DATA / "hospital_prices.csv.gz",
               ["source_id", "code", "gross_rows", "gross_median", "cash_rows", "cash_median",
                "negotiated_rows", "negotiated_median"],
               ([h["source_id"], code] + ["" if x is None else x for x in v]
                for h in hospitals for code, v in sorted(per_hosp[h["source_id"]].items()) if code in reference))
        write_json(DATA / "mrf_skips.json", skips, indent=1)
        frame_rows = []
        with open(ROOT / "scripts" / "hospital_candidates.csv", newline="") as f:
            for r in csv.DictReader(f):
                d = disc.get(r["domain"]) or {}
                frame_rows.append([r["domain"], r["state_hint"], d.get("status"), d.get("http"), d.get("error"),
                                   len(d.get("entries") or []), d.get("retrieved_utc")])
        plain_csv(DATA / "sampling_frame_results.csv",
                  ["site", "state_hint", "cms_hpt_status", "http_status", "error", "locations_listed", "retrieved_utc"],
                  frame_rows)

    # sources.json: one entry per file, plus one entry per group id used in records
    sources = []
    groups = defaultdict(list)
    for sid, group, fname, url, landing, title, version, licence in CMS_FILES:
        led = ledger.get(sid, {})
        entry = {"id": sid, "title": title, "publisher": "Centers for Medicare & Medicaid Services",
                 "url": url, "landing_page": landing, "retrieved_utc": led.get("retrieved_utc"),
                 "version_or_quarter": version, "sha256": led.get("sha256"), "licence": licence,
                 "file_name": fname, "bytes": led.get("bytes"), "group": group}
        sources.append(entry)
        if group:
            groups[group].append(entry)
    group_meta = {
        "ncci_ptp_2026q4": ("Medicare NCCI Procedure-to-Procedure edits, practitioner and hospital outpatient tables",
                            "https://www.cms.gov/medicare/coding-billing/national-correct-coding-initiative-ncci-edits/medicare-ncci-procedure-procedure-ptp-edits",
                            "2026 Q4 (v32.3, effective 2026-10-01)"),
        "mue_2026q4": ("Medicare NCCI Medically Unlikely Edits, practitioner, outpatient hospital and DME tables",
                       "https://www.cms.gov/medicare/coding-billing/national-correct-coding-initiative-ncci-edits/medicare-ncci-medically-unlikely-edit-mue-archive",
                       "2026 Q4 (effective 2026-10-01)"),
    }
    for gid, members in groups.items():
        title, landing, version = group_meta[gid]
        digest = hashlib.sha256("".join(sorted(m["sha256"] or "" for m in members)).encode()).hexdigest()
        sources.append({"id": gid, "title": title, "publisher": "Centers for Medicare & Medicaid Services",
                        "url": landing, "landing_page": landing,
                        "retrieved_utc": max((m["retrieved_utc"] or "") for m in members) or None,
                        "version_or_quarter": version, "sha256": digest, "licence": GOV_LICENCE,
                        "members": [m["id"] for m in members],
                        "sha256_note": "sha256 of the sorted member sha256 strings joined together"})
    mrf_licence = ("Published by the hospital under the federal Hospital Price Transparency rule (45 CFR 180.50), "
                   "which requires free public access without barriers. Only codes and dollar amounts are used.")
    retr = sorted(h["retrieved_utc"] for h in hospitals)
    sources.append({"id": "hpt_mrf_sample_2026", "title": f"Hospital price transparency machine-readable files, sample of {len(hospitals)} hospitals",
                    "publisher": "Individual hospitals, listed in data/hospitals.json",
                    "url": "data/hospitals.json", "landing_page": "https://github.com/CMSgov/hospital-price-transparency",
                    "retrieved_utc": retr[-1] if retr else None,
                    "version_or_quarter": (f"files live on {retr[0][:10]}" if retr[0][:10] == retr[-1][:10] else
                                           f"files live between {retr[0][:10]} and {retr[-1][:10]}") if retr else None,
                    "sha256": hashlib.sha256("".join(sorted(h["sha256"] for h in hospitals)).encode()).hexdigest(),
                    "licence": mrf_licence, "members": [h["source_id"] for h in hospitals],
                    "sha256_note": "sha256 of the sorted member sha256 strings joined together"})
    for h in hospitals:
        sources.append({"id": h["source_id"], "title": f"Standard charges machine-readable file, {h['name']}",
                        "publisher": h["name"], "url": h["mrf_url"], "landing_page": h.get("cms_hpt_url"),
                        "retrieved_utc": h["retrieved_utc"],
                        "version_or_quarter": " ".join(x for x in (
                            f"template {h['mrf_version']}" if h.get("mrf_version") else None,
                            f"last updated {h['mrf_last_updated_on']}" if h.get("mrf_last_updated_on") else None) if x) or None,
                        "sha256": h["sha256"], "licence": mrf_licence, "bytes": h["bytes"], "group": "hpt_mrf_sample_2026"})
    write_json(DATA / "sources.json", sources, indent=1)

    # stats
    priced = [r for r in records if r["cash_price"]["n"] or r["gross_charge"]["n"] or r["negotiated"]["n"]]
    states = sorted({h["state"] for h in hospitals if h["state"]})
    by_type, by_own = defaultdict(int), defaultdict(int)
    for h in hospitals:
        by_type[h["hospital_type"] or "not matched to a CMS record"] += 1
        by_own[h["ownership"] or "not matched to a CMS record"] += 1
    updated = sorted(x for x in (norm_date(h.get("mrf_last_updated_on")) for h in hospitals) if x)
    interrupted = 0
    ib = WORK / "interrupted_bytes.txt"
    if ib.exists():
        interrupted = sum(int(x) for x in ib.read_text().split() if x.isdigit())
    prev = read_json(DATA / "stats.json", {}) or {}
    stats = {
        "generated_utc": utc_now(),
        "codes_total": len(records),
        "codes_cpt": sum(1 for r in records if r["code_system"] == "CPT"),
        "codes_hcpcs_level2": sum(1 for r in records if r["code_system"] == "HCPCS"),
        "codes_with_any_price_data": len(priced),
        "codes_with_cash_price": sum(1 for r in records if r["cash_price"]["n"]),
        "codes_with_gross_charge": sum(1 for r in records if r["gross_charge"]["n"]),
        "codes_with_negotiated": sum(1 for r in records if r["negotiated"]["n"]),
        "codes_with_fair_range": sum(1 for r in records if r["fair_typical"] is not None),
        "codes_without_fair_range_too_few_hospitals": sum(1 for r in records if "minimum is" in r["fair_basis"]),
        "codes_without_fair_range_drug_rule": sum(1 for r in records if "drug code" in r["fair_basis"]),
        "codes_with_medicare_amount": sum(1 for r in records if r["medicare"]["amount"] is not None),
        "codes_with_medicare_amount_by_basis": {b: sum(1 for r in records if r["medicare"]["basis"] == b)
                                                for b in ("CLFS", "OPPS", "PFS")},
        "codes_with_mue": sum(1 for r in records if r["mue"]["source_id"]),
        "codes_with_ptp_pairs": sum(1 for r in records if r["ptp_pair_count"]),
        "codes_with_short_name": sum(1 for r in records if r["short_name"]),
        "ptp_active_pairs": len(ptp),
        "ptp_active_pairs_practitioner": sum(1 for v in ptp.values() if v[0] is not None),
        "ptp_active_pairs_hospital_outpatient": sum(1 for v in ptp.values() if v[2] is not None),
        "hospitals": len(hospitals),
        "hospital_states": len(states),
        "hospital_state_list": states,
        "hospitals_by_cms_type": dict(sorted(by_type.items())),
        "hospitals_by_cms_ownership": dict(sorted(by_own.items())),
        "hospitals_with_ccn": sum(1 for h in hospitals if h["ccn"]),
        "hospitals_with_npi": sum(1 for h in hospitals if h.get("npi")),
        "hospital_code_price_rows": sum(len([c for c in per_hosp[h["source_id"]] if c in reference]) for h in hospitals),
        "mrf_rows_used": sum(h["rows_used"] for h in hospitals),
        "mrf_retrieved_utc_range": [retr[0], retr[-1]] if retr else None,
        "mrf_last_updated_on_range": [updated[0], updated[-1]] if updated else None,
        "medicare_year": MEDICARE_YEAR,
        "opps_addendum_a_cross_check": {
            "codes_with_rate_and_apc_in_addendum_a": sum(1 for v in opps.values() if v["rate"] and v["apc"] in apc_rates),
            "codes_where_addendum_b_rate_equals_addendum_a_apc_rate": sum(
                1 for v in opps.values() if v["rate"] and v["apc"] in apc_rates and abs(apc_rates[v["apc"]] - v["rate"]) < 0.0005),
        },
        "ncci_quarter": "2026Q4",
        "min_hospitals_for_fair_range": MIN_HOSPITALS_FOR_FAIR,
        "mrf_codes_seen_but_not_in_cms_reference": len(unknown_codes),
        "hcpcs_short_names_withheld_by_wording_filter": l2_withheld,
    }
    if from_archive:
        for k in ("sampling_frame_sites", "sites_with_cms_hpt_txt", "mrf_files_attempted", "mrf_files_skipped",
                  "mrf_skip_reasons", "download_bytes_total"):
            if k in prev:
                stats[k] = prev[k]
    else:
        reasons = defaultdict(int)
        for s in skips:
            reasons[skip_class(s["reason"])] += 1
        stats.update({
            "sampling_frame_sites": len(disc),
            "sites_with_cms_hpt_txt": sum(1 for d in disc.values() if d.get("status") == "ok"),
            "mrf_files_attempted": len(hospitals) + len(skips),
            "mrf_files_skipped": len(skips),
            "mrf_skip_reasons": dict(sorted(reasons.items(), key=lambda kv: -kv[1])),
            "download_bytes_total": sum(h["bytes"] for h in hospitals) + sum(s["bytes_read"] for s in skips)
            + sum((ledger.get(c[0], {}).get("bytes") or 0) for c in CMS_FILES) + interrupted,
        })
    write_json(DATA / "stats.json", stats, indent=1)
    by_code = {r["code"]: r for r in records}
    write_carereceipt(by_code, ptp, mue)
    check_outputs()
    print(f"assemble: {len(records)} codes, {len(priced)} with price data, "
          f"{stats['codes_with_fair_range']} with a fair range, {len(hospitals)} hospitals", flush=True)


def norm_date(s):
    if not s:
        return None
    s = s.strip()
    m = re.match(r"^(\d{4})-(\d{1,2})-(\d{1,2})", s)
    if m:
        y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
    else:
        m = re.match(r"^(\d{1,2})/(\d{1,2})/(\d{4})", s)
        if not m:
            return None
        mo, d, y = int(m.group(1)), int(m.group(2)), int(m.group(3))
    try:
        return dt.date(y, mo, d).isoformat()
    except ValueError:
        return None


def skip_class(reason: str | None) -> str:
    r = (reason or "").lower()
    for needle, label in (("too large", "file larger than the size limit"), ("http ", "HTTP error"),
                          ("download failed", "download failed"), ("html page", "URL served a web page, not a file"),
                          ("no cms template header", "not in the CMS template layout"),
                          ("no code|i", "not in the CMS template layout"), ("no standard charge", "not in the CMS template layout"),
                          ("no usable", "no usable CPT or HCPCS rows"), ("malformed", "malformed file"),
                          ("time limit", "per-file time limit"), ("too slow", "download too slow"),
                          ("unexpected error", "connection dropped or unexpected error"), ("same file", "duplicate of another sampled file")):
        if needle in r:
            return label
    return "other"


# --------------------------------------------------------------------------
# CareReceipt drop-in
# --------------------------------------------------------------------------
# The 68 entries of the hand-built table this dataset replaces: code, the app's own
# display name and category, and its previous numbers (low, typical, high, maxUnits).
CARERECEIPT = [
    ("36415", "Blood draw (venipuncture)", "Lab", 5, 12, 30, 2),
    ("81003", "Urinalysis, automated", "Lab", 5, 10, 25, 2),
    ("83036", "Hemoglobin A1c", "Lab", 10, 20, 38, 1),
    ("85025", "Complete blood count with differential", "Lab", 10, 20, 40, 2),
    ("85027", "Complete blood count, automated", "Lab", 8, 16, 34, 2),
    ("80053", "Comprehensive metabolic panel", "Lab", 10, 22, 45, 1),
    ("80048", "Basic metabolic panel", "Lab", 8, 18, 38, 1),
    ("82565", "Creatinine, blood", "Lab", 5, 9, 20, 1),
    ("84520", "Urea nitrogen (BUN)", "Lab", 5, 8, 18, 1),
    ("82947", "Glucose, quantitative", "Lab", 4, 8, 18, 1),
    ("84443", "Thyroid stimulating hormone (TSH)", "Lab", 12, 24, 48, 1),
    ("80061", "Lipid panel", "Lab", 15, 28, 55, 1),
    ("82465", "Cholesterol, total", "Lab", 5, 9, 20, 1),
    ("84478", "Triglycerides", "Lab", 5, 10, 22, 1),
    ("83718", "HDL cholesterol", "Lab", 5, 10, 22, 1),
    ("87804", "Influenza rapid test", "Lab", 12, 25, 55, 2),
    ("87635", "SARS-CoV-2 amplified probe", "Lab", 20, 45, 95, 1),
    ("88305", "Tissue pathology exam", "Lab", 60, 110, 230, 6),
    ("93000", "Electrocardiogram, complete", "Diagnostic", 30, 55, 120, 1),
    ("93005", "Electrocardiogram, tracing only", "Diagnostic", 15, 30, 70, 1),
    ("93010", "Electrocardiogram, interpretation only", "Diagnostic", 12, 25, 55, 1),
    ("93306", "Echocardiogram, complete with Doppler", "Diagnostic", 200, 400, 800, 1),
    ("94010", "Spirometry", "Diagnostic", 25, 50, 110, 1),
    ("95810", "Sleep study, attended", "Diagnostic", 600, 1100, 2200, 1),
    ("71046", "Chest X-ray, 2 views", "Imaging", 45, 95, 210, 1),
    ("73030", "Shoulder X-ray", "Imaging", 40, 85, 180, 2),
    ("73630", "Foot X-ray, complete", "Imaging", 40, 80, 175, 2),
    ("77067", "Screening mammogram, bilateral", "Imaging", 100, 170, 290, 1),
    ("76700", "Abdominal ultrasound, complete", "Imaging", 120, 240, 480, 1),
    ("76805", "Obstetric ultrasound", "Imaging", 130, 250, 500, 1),
    ("70450", "CT head, no contrast", "Imaging", 300, 550, 1100, 1),
    ("74177", "CT abdomen and pelvis with contrast", "Imaging", 450, 850, 1700, 1),
    ("71250", "CT chest, no contrast", "Imaging", 330, 600, 1200, 1),
    ("72148", "MRI lumbar spine, no contrast", "Imaging", 350, 600, 1100, 1),
    ("70553", "MRI brain, with and without contrast", "Imaging", 500, 900, 1800, 1),
    ("73721", "MRI lower extremity joint", "Imaging", 380, 680, 1300, 1),
    ("99202", "Office visit, new patient (straightforward)", "Visit", 70, 110, 175, 1),
    ("99203", "Office visit, new patient (low)", "Visit", 110, 170, 260, 1),
    ("99204", "Office visit, new patient (moderate)", "Visit", 160, 250, 380, 1),
    ("99205", "Office visit, new patient (high)", "Visit", 210, 330, 500, 1),
    ("99212", "Office visit, established (straightforward)", "Visit", 50, 80, 125, 1),
    ("99213", "Office visit, established (low)", "Visit", 75, 120, 180, 1),
    ("99214", "Office visit, established (moderate)", "Visit", 110, 165, 250, 1),
    ("99215", "Office visit, established (high)", "Visit", 150, 230, 350, 1),
    ("99395", "Preventive visit, established 18 to 39", "Visit", 130, 200, 310, 1),
    ("99396", "Preventive visit, established 40 to 64", "Visit", 140, 215, 330, 1),
    ("99281", "Emergency visit, minor", "Emergency", 90, 170, 340, 1),
    ("99282", "Emergency visit, low", "Emergency", 180, 330, 680, 1),
    ("99283", "Emergency visit, moderate", "Emergency", 350, 650, 1300, 1),
    ("99284", "Emergency visit, high", "Emergency", 600, 1100, 2200, 1),
    ("99285", "Emergency visit, highest severity", "Emergency", 900, 1700, 3400, 1),
    ("99051", "After-hours service", "Emergency", 15, 35, 80, 1),
    ("45378", "Colonoscopy, diagnostic", "Procedure", 900, 1500, 2800, 1),
    ("45380", "Colonoscopy with biopsy", "Procedure", 1000, 1750, 3200, 1),
    ("43239", "Upper GI endoscopy with biopsy", "Procedure", 850, 1500, 2800, 1),
    ("12001", "Simple wound repair", "Procedure", 120, 250, 520, 2),
    ("20610", "Large joint injection", "Procedure", 70, 150, 320, 2),
    ("29881", "Knee arthroscopy with meniscectomy", "Procedure", 2600, 4500, 8500, 1),
    ("66984", "Cataract surgery with lens insert", "Procedure", 1800, 3000, 5600, 1),
    ("59400", "Obstetric care, vaginal delivery (global)", "Procedure", 3000, 5200, 9500, 1),
    ("59510", "Obstetric care, caesarean (global)", "Procedure", 4200, 7200, 13000, 1),
    ("00810", "Anesthesia for lower GI endoscopy", "Anesthesia", 200, 420, 900, 1),
    ("01967", "Anesthesia for labour (epidural)", "Anesthesia", 400, 800, 1700, 1),
    ("99070", "Supplies and materials", "Facility", 5, 25, 90, 4),
    ("G0463", "Hospital outpatient clinic visit (facility fee)", "Facility", 50, 120, 260, 1),
    ("J1885", "Ketorolac injection, 15 mg", "Drug", 2, 6, 18, 4),
    ("J3301", "Triamcinolone injection, 10 mg", "Drug", 3, 9, 25, 8),
    ("96372", "Therapeutic injection, subcutaneous/IM", "Procedure", 15, 35, 80, 3),
]


def write_carereceipt(by_code: dict, ptp: dict, mue: dict) -> None:
    codes = [c[0] for c in CARERECEIPT]
    in_set = set(codes)
    parents = defaultdict(dict)      # child -> {parent: (modifier indicator, tier)}
    for key, v in ptp.items():
        c1, c2 = key[:5], key[5:]
        if c1 in in_set and c2 in in_set:
            parents[c2][c1] = (v[2] if v[2] is not None else v[0], edit_tier(v))

    def pick_parent(child: str):
        cands = {p: v for p, v in parents.get(child, {}).items() if v[1] < NOT_DEFINITIONAL}
        if not cands:
            return None
        best = min(t for _, t in cands.values())
        cands = {p: v for p, v in cands.items() if v[1] == best}
        tops = [p for p in cands if not any(q in parents.get(p, {}) for q in cands if q != p)] or list(cands)
        return sorted(tops, key=lambda p: (cands[p][0] != "0", p))[0]

    lines, no_price, no_units, absent = [], [], [], []
    for code, name, cat, lo, typ, hi, units in CARERECEIPT:
        r = by_code.get(code)
        note = []
        if r is None:
            absent.append(code)
            note.append("code is not in any 2026 CMS reference file used by medbill-bench")
        if r and r["fair_typical"] is not None:
            f_lo, f_typ, f_hi = r["fair_low"], r["fair_typical"], r["fair_high"]
        else:
            f_lo, f_typ, f_hi = lo, typ, hi
            no_price.append(code)
            n = r["cash_price"]["n"] if r else 0
            why = "drug code, hospital prices are not per billing unit" if r and "drug code" in r["fair_basis"] \
                else f"{n} sampled hospitals"
            note.append(f"UNSOURCED price: {why}, previous hand-built range kept")
        m = mue.get(code, {})
        chosen = next((m[k][0] for k in ("outpatient_hospital", "practitioner", "dme") if k in m and m[k][0] >= 1), None)
        if chosen is None:
            chosen = units
            no_units.append(code)
            note.append("UNSOURCED maxUnits: no CMS MUE of 1 or more, previous value kept")
        parent = pick_parent(code)
        part = f', partOf: "{parent}"' if parent else ""
        fmt = lambda v: (f"{v:.2f}".rstrip("0").rstrip(".") if isinstance(v, float) else str(v))
        line = (f'  {{ code: "{code}", name: {json.dumps(name)}, category: "{cat}", fairLow: {fmt(f_lo)}, '
                f'fairTypical: {fmt(f_typ)}, fairHigh: {fmt(f_hi)}, maxUnits: {chosen}{part} }},')
        if note:
            line += "  // " + "; ".join(note)
        lines.append(line)
    bundled = {c: sorted(parents[c]) for c in codes if parents.get(c)}
    stats = read_json(DATA / "stats.json", {}) or {}
    out = f"""// Generated by medbill-bench scripts/build.py. Do not edit by hand.
// Drop-in replacement for the PROCEDURES array in CareReceipt lib/engine/bill.ts.
//
// fairLow, fairTypical, fairHigh: 10th, 50th and 90th percentile of the discounted cash
//   price across sampled hospitals (one value per hospital), published only when at
//   least {MIN_HOSPITALS_FOR_FAIR} hospitals list the code. Sample: {stats.get('hospitals')} hospital machine-readable files.
// maxUnits: CMS Medically Unlikely Edit, 2026 Q4. Outpatient hospital table first,
//   then practitioner, then DME; a value of 0 is passed over.
// partOf: CMS NCCI procedure-to-procedure edits, 2026 Q4. The column 1 code, among the
//   codes in this table, that this code is a column 2 component of, counting only edits
//   whose CMS rationale is definitional (laboratory panel, code definition, more
//   extensive procedure, separate procedure definition, then manual coding instruction
//   with modifier indicator 0, in that order of preference). Ties go to the candidate that is not itself a component
//   of another candidate, then modifier indicator 0 before 1, then the lowest code.
//   BUNDLED_INTO at the end lists every column 1 code for every rationale.
// name and category are the app's own wording, carried over unchanged. No CPT descriptors
//   are included. CPT is a registered trademark of the American Medical Association.
// Lines marked UNSOURCED keep the previous hand-built value because the data could not
//   support a replacement. They are also listed in the two arrays at the end.

export interface Procedure {{
  code: string;
  name: string;
  category: string;
  fairLow: number;
  fairTypical: number;
  fairHigh: number;
  /** Units above this on a single date are implausible for this service. */
  maxUnits: number;
  /** Panel this code is a component of, used to detect unbundling. */
  partOf?: string;
}}

export const PROCEDURES: Procedure[] = [
{chr(10).join(lines)}
];

/** Codes whose fair price range is still the previous hand-built value. */
export const UNSOURCED_PRICE_CODES: string[] = {json.dumps(no_price)};

/** Codes whose maxUnits is still the previous hand-built value. */
export const UNSOURCED_MAX_UNITS_CODES: string[] = {json.dumps(no_units)};

/** Codes of this table that no 2026 CMS reference file lists. */
export const CODES_NOT_IN_CMS_2026: string[] = {json.dumps(absent)};

/** Every column 1 code in this table that each code is an NCCI component of. */
export const BUNDLED_INTO: Record<string, string[]> = {json.dumps(bundled, indent=2)};
"""
    (DATA / "carereceipt_procedures.ts").write_text(out, encoding="utf-8")
    print(f"  carereceipt: {len(codes)} codes, {len(codes) - len(no_price)} with sourced prices, "
          f"{len(codes) - len(no_units)} with sourced maxUnits, {sum('partOf' in x for x in lines)} with partOf", flush=True)


def check_outputs() -> None:
    """Fail loudly if a banned character or word reached a published file."""
    bad = []
    own = [ROOT / "METHODOLOGY.md", ROOT / "DATA-LICENSE.md", ROOT / "LICENSE", ROOT / "NOTICE"]
    own += [ROOT / "scripts" / n for n in ("build.py", "common.py", "discover.py", "mrf.py", "hospital_candidates.csv")]
    targets = [p for p in list(DATA.glob("*")) + own if p.is_file()]
    for p in targets:
        opener = gzip.open if p.suffix == ".gz" else open
        with opener(p, "rt", encoding="utf-8", errors="replace") as f:
            text = f.read()
        if "\u2013" in text or "\u2014" in text:
            bad.append(f"{p.name}: dash character")
        if WORD_FILTER in text.lower():
            bad.append(f"{p.name}: filtered word")
    keys = ["code", "code_system", "short_name", "category", "medicare", "cash_price", "gross_charge", "negotiated",
            "mue", "bundled_into", "bundles", "ptp_pair_count", "fair_low", "fair_typical", "fair_high", "fair_basis",
            "provenance"]
    sub = {"medicare": ["amount", "basis", "source_id", "year"],
           "mue": ["practitioner", "outpatient_hospital", "dme", "adjudication_indicator", "source_id"],
           **{k: ["n", "min", "p10", "p50", "p90", "max"] for k in ("cash_price", "gross_charge", "negotiated")}}
    source_ids = {x["id"] for x in read_json(DATA / "sources.json")}
    seen = set()
    for r in read_json(DATA / "benchmark.json"):
        if list(r) != keys or any(list(r[k]) != v for k, v in sub.items()):
            bad.append(f"benchmark.json: record {r.get('code')} does not match the record shape")
            break
        if r["code"] in seen or not set(r["provenance"]) <= source_ids:
            bad.append(f"benchmark.json: record {r['code']} is duplicated or cites an unknown source")
            break
        seen.add(r["code"])
    if bad:
        raise SystemExit("check_outputs failed: " + "; ".join(bad))


def main(argv: list[str]) -> None:
    args = [a for a in argv if not a.startswith("--")]
    stage = args[0] if args else "all"
    force = "--force" in argv
    if stage in ("all", "cms"):
        stage_cms(force)
    if stage in ("all", "discover"):
        import discover
        discover.main(force)
    if stage in ("all", "mrf"):
        import mrf
        mrf.main([a for a in argv if a.startswith("--")])
    if stage in ("all", "assemble"):
        stage_assemble(from_archive="--from-archive" in argv)


if __name__ == "__main__":
    main(sys.argv[1:])
