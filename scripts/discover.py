"""Stage 2: find machine-readable file (MRF) links for the sampled hospitals.

CMS requires every hospital to publish a plain text file named cms-hpt.txt
at the root of its public website (45 CFR 180.50(d)(6)). The file lists, for
each hospital location, the location name, the source page and the direct
URL of the MRF. This stage reads scripts/hospital_candidates.csv (the
sampling frame), requests cms-hpt.txt from each domain and stores the
parsed entries in work/discovery.json. Contact names and emails that the
file may carry are not stored.
"""
from __future__ import annotations

import concurrent.futures as cf
import csv
import sys

import requests

from common import ROOT, UA, WORK, read_json, utc_now, write_json

FRAME = ROOT / "scripts" / "hospital_candidates.csv"
OUT = WORK / "discovery.json"
HEADERS = {"User-Agent": UA, "Accept": "text/plain,*/*;q=0.8", "Accept-Language": "en-US,en;q=0.9"}


def parse_hpt(text: str) -> list[dict]:
    entries, cur = [], {}
    for raw in text.splitlines():
        line = raw.strip().lstrip("\ufeff")
        if ":" not in line:
            continue
        key, val = line.split(":", 1)
        key, val = key.strip().lower(), val.strip()
        if key == "location-name":
            if cur.get("mrf_url"):
                entries.append(cur)
            cur = {"location_name": val}
        elif key == "source-page-url":
            cur["source_page_url"] = val
        elif key == "mrf-url":
            cur["mrf_url"] = val
    if cur.get("mrf_url"):
        entries.append(cur)
    return entries


def probe(domain: str) -> dict:
    hosts = [f"www.{domain}", domain] if domain.count(".") == 1 else [domain, f"www.{domain}"]
    rec = {"domain": domain, "status": "not_found", "retrieved_utc": utc_now(), "entries": []}
    for host in hosts:
        url = f"https://{host}/cms-hpt.txt"
        try:
            r = requests.get(url, headers=HEADERS, timeout=25, allow_redirects=True)
        except Exception as e:  # network, TLS or DNS failure
            rec["error"] = type(e).__name__
            continue
        rec["http"] = r.status_code
        if r.status_code == 200 and "mrf-url" in r.text.lower():
            entries = parse_hpt(r.text)
            if entries:
                rec.update(status="ok", hpt_url=url, entries=entries)
                rec.pop("error", None)
                return rec
    return rec


def main(force: bool = False) -> None:
    done = {} if force else (read_json(OUT, {}) or {})
    with open(FRAME, newline="") as f:
        frame = list(csv.DictReader(f))
    todo = [r["domain"] for r in frame if r["domain"] not in done]
    print(f"discover: {len(frame)} domains in frame, {len(todo)} to probe", flush=True)
    with cf.ThreadPoolExecutor(max_workers=32) as ex:
        for i, rec in enumerate(ex.map(probe, todo), 1):
            done[rec["domain"]] = rec
            if i % 50 == 0:
                print(f"  probed {i}/{len(todo)}", flush=True)
                write_json(OUT, done)
    write_json(OUT, done)
    ok = sum(1 for r in done.values() if r["status"] == "ok")
    n_entries = sum(len(r["entries"]) for r in done.values())
    print(f"discover: {ok}/{len(done)} domains publish cms-hpt.txt, {n_entries} hospital entries", flush=True)


if __name__ == "__main__":
    sys.exit(main(force="--force" in sys.argv))
