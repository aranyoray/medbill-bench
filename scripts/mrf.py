"""Stage 3: stream each sampled hospital MRF, keep per-code medians, discard the file.

For every selected hospital the stage downloads the machine-readable file to
a temporary path (hashing it on the way), parses it in the CMS template
format (CSV tall, CSV wide or JSON, versions 2.x and 3.x), writes a small
per-hospital extract to work/extracts/ and deletes the download.

Row filters (see METHODOLOGY.md, section 4):
  * the row carries exactly one distinct code of type CPT or HCPCS that has
    the five character shape of a CPT or HCPCS Level II code;
  * the row has no modifier;
  * the row is not a drug row (no drug unit of measurement, no NDC code);
  * a charge counts only if it is a number greater than 0 and below 10,000,000.

Per hospital and code the stage keeps the median of each charge type:
gross charge, discounted cash price and payer-specific negotiated dollar
amount (median over all payer and plan rows).
"""
from __future__ import annotations

import array
import csv
import gzip
import hashlib
import io
import json
import multiprocessing as mp
import os
import re
import signal
import statistics
import sys
import time
import urllib.parse
import zipfile
from pathlib import Path

import ijson
import requests

from common import EXTRACTS, TMP, UA, WORK, read_json, utc_now, write_json

# skip any MRF larger than this as served; MEDBILL_MAX_MB overrides it for a targeted pass
MAX_FILE_BYTES = int(os.environ.get("MEDBILL_MAX_MB", "150")) * 1024 * 1024
TOTAL_BYTE_BUDGET = 22 * 1024 ** 3       # stop sampling before 25 GB of downloads
TARGET_HOSPITALS = 150                   # stop once this many files parse
MAX_PER_DOMAIN = 2                       # at most two locations per health system site
PARSE_TIMEOUT_S = 2400                   # wall clock limit for one file, download and parse together
DOWNLOAD_TIMEOUT_S = 1500                # give up on a file that is still downloading after this
WORKERS = 16

STATUS_DIR = WORK / "mrf_status"
DISCOVERY = WORK / "discovery.json"
FRAME = Path(__file__).resolve().parent / "hospital_candidates.csv"

CODE_RE = re.compile(r"^(?:[0-9]{4}[0-9AFMTU]|[A-V][0-9]{4})$")
ACCEPT_TYPES = {"CPT", "HCPCS"}
MAX_CHARGE = 1e7

csv.field_size_limit(1 << 30)


class Skip(Exception):
    """Raised when a file cannot be used. The message is logged as the reason."""


def hid_for(url: str) -> str:
    return hashlib.sha1(url.encode("utf-8")).hexdigest()[:10]


def num(v):
    if v is None:
        return None
    if isinstance(v, (int, float)):
        x = float(v)
    else:
        s = str(v).strip()
        if not s:
            return None
        s = s.replace("$", "").replace(",", "")
        try:
            x = float(s)
        except ValueError:
            return None
    if x != x or x <= 0 or x >= MAX_CHARGE:
        return None
    return x


class Acc:
    """Collects charges per code for one hospital."""

    def __init__(self):
        self.by_code: dict[str, list] = {}
        self.seen_items: set[int] = set()
        self.rows_read = 0
        self.rows_used = 0

    def slot(self, code: str):
        s = self.by_code.get(code)
        if s is None:
            s = [array.array("d"), array.array("d"), array.array("d")]
            self.by_code[code] = s
        return s

    def summary(self) -> dict:
        out = {}
        for code, (g, c, n) in self.by_code.items():
            if not (g or c or n):
                continue
            out[code] = [
                len(g), round(statistics.median(g), 2) if g else None,
                len(c), round(statistics.median(c), 2) if c else None,
                len(n), round(statistics.median(n), 2) if n else None,
            ]
        return out


def norm_header(c: str) -> str:
    return re.sub(r"\s*\|\s*", "|", c.strip().lower().lstrip("\ufeff"))


def parse_csv(text_stream, acc: Acc) -> dict:
    reader = csv.reader(text_stream)
    head_rows, header = [], None
    for i, row in enumerate(reader):
        low = [norm_header(c) for c in row]
        if "description" in low and any(re.match(r"^code\|\d+$", c) for c in low):
            header = low
            break
        head_rows.append(row)
        if i >= 15:
            break
    if header is None:
        raise Skip("no CMS template header row (description, code|1) in the first 16 rows")

    meta = {}
    if len(head_rows) >= 2:
        keys = [norm_header(c) for c in head_rows[0]]
        vals = head_rows[1]
        for k, v in zip(keys, vals):
            v = v.strip()
            if not k or not v:
                continue
            if k in ("hospital_name", "last_updated_on", "version", "hospital_address", "type_2_npi"):
                meta[k] = v
            elif k in ("hospital_location", "location_name"):
                meta["location_name"] = v
            elif k.startswith("license_number|"):
                meta["license_state"] = k.split("|", 1)[1].strip().upper()[:2]

    code_idx, type_idx = {}, {}
    for j, c in enumerate(header):
        m = re.match(r"^code\|(\d+)$", c)
        if m:
            code_idx[m.group(1)] = j
        m = re.match(r"^code\|(\d+)\|type$", c)
        if m:
            type_idx[m.group(1)] = j
    pairs = [(code_idx[k], type_idx[k]) for k in code_idx if k in type_idx]
    if not pairs:
        raise Skip("no code|i and code|i|type column pair")

    def col(name):
        return header.index(name) if name in header else None

    i_desc, i_set = col("description"), col("setting")
    i_gross, i_cash = col("standard_charge|gross"), col("standard_charge|discounted_cash")
    i_mod, i_drug = col("modifiers"), col("drug_unit_of_measurement")
    i_neg_tall = col("standard_charge|negotiated_dollar")
    i_neg_wide = [j for j, c in enumerate(header)
                  if c.startswith("standard_charge|") and c.endswith("|negotiated_dollar") and c.count("|") >= 3]
    meta["layout"] = "csv_tall" if i_neg_tall is not None else ("csv_wide" if i_neg_wide else "csv_no_negotiated")
    if i_gross is None and i_cash is None and i_neg_tall is None and not i_neg_wide:
        raise Skip("no standard charge columns")

    seen = acc.seen_items
    for row in reader:
        acc.rows_read += 1
        n = len(row)
        code, ndc, multi = None, False, False
        for ci, ti in pairs:
            if ci >= n or ti >= n:
                continue
            c = row[ci].strip().upper()
            if not c:
                continue
            t = row[ti].strip().upper()
            if t == "NDC":
                ndc = True
            elif t in ACCEPT_TYPES and CODE_RE.match(c):
                if code is None:
                    code = c
                elif c != code:
                    multi = True
        if code is None or ndc or multi:
            continue
        if i_mod is not None and i_mod < n and row[i_mod].strip():
            continue
        if i_drug is not None and i_drug < n and row[i_drug].strip():
            continue
        gs = row[i_gross] if i_gross is not None and i_gross < n else ""
        cs = row[i_cash] if i_cash is not None and i_cash < n else ""
        used = False
        slot = None
        key = hash((code, row[i_desc] if i_desc is not None and i_desc < n else "",
                    row[i_set] if i_set is not None and i_set < n else "", gs, cs))
        if key not in seen:
            seen.add(key)
            g, c_ = num(gs), num(cs)
            if g is not None or c_ is not None:
                slot = acc.slot(code)
                if g is not None:
                    slot[0].append(g)
                if c_ is not None:
                    slot[1].append(c_)
                used = True
        if i_neg_tall is not None and i_neg_tall < n:
            v = num(row[i_neg_tall])
            if v is not None:
                slot = slot or acc.slot(code)
                slot[2].append(v)
                used = True
        for j in i_neg_wide:
            if j < n and row[j]:
                v = num(row[j])
                if v is not None:
                    slot = slot or acc.slot(code)
                    slot[2].append(v)
                    used = True
        if used:
            acc.rows_used += 1
    return meta


def skip_bom(bin_stream):
    """Position a binary stream after a UTF-8 byte order mark, if it has one."""
    if bin_stream.read(3) != b"\xef\xbb\xbf":
        bin_stream.seek(0)
    return bin_stream


def parse_json(bin_stream, acc: Acc) -> dict:
    for item in ijson.items(skip_bom(bin_stream), "standard_charge_information.item", use_float=True):
        acc.rows_read += 1
        if not isinstance(item, dict) or item.get("drug_information"):
            continue
        code, ndc, multi = None, False, False
        for ci in item.get("code_information") or []:
            if not isinstance(ci, dict):
                continue
            c = str(ci.get("code") or "").strip().upper()
            t = str(ci.get("type") or "").strip().upper()
            if not c:
                continue
            if t == "NDC":
                ndc = True
            elif t in ACCEPT_TYPES and CODE_RE.match(c):
                if code is None:
                    code = c
                elif c != code:
                    multi = True
        if code is None or ndc or multi:
            continue
        used = False
        for sc in item.get("standard_charges") or []:
            if not isinstance(sc, dict) or sc.get("modifier_code"):
                continue
            g, c_ = num(sc.get("gross_charge")), num(sc.get("discounted_cash"))
            slot = None
            if g is not None or c_ is not None:
                slot = acc.slot(code)
                if g is not None:
                    slot[0].append(g)
                if c_ is not None:
                    slot[1].append(c_)
                used = True
            for p in sc.get("payers_information") or []:
                if not isinstance(p, dict):
                    continue
                v = num(p.get("standard_charge_dollar"))
                if v is not None:
                    slot = slot or acc.slot(code)
                    slot[2].append(v)
                    used = True
        if used:
            acc.rows_used += 1
    return {"layout": "json"}


def json_meta(blob: bytes) -> dict:
    """Pull top-level MRF metadata out of the first or last megabyte of a JSON file."""
    s = blob.decode("utf-8", errors="replace")
    meta = {}
    for k in ("hospital_name", "last_updated_on", "version"):
        m = re.search(r'"%s"\s*:\s*"([^"]*)"' % k, s)
        if m:
            meta[k] = m.group(1).strip()
    for k, out in (("hospital_address", "hospital_address"), ("type_2_npi", "type_2_npi"),
                   ("location_name", "location_name"), ("hospital_location", "location_name")):
        m = re.search(r'"%s"\s*:\s*\[(.*?)\]' % k, s, re.S)
        if m and out not in meta:
            vals = re.findall(r'"([^"]*)"', m.group(1))
            if vals:
                meta[out] = " | ".join(v.strip() for v in vals)
    m = re.search(r'"license_information"\s*:\s*\{(.*?)\}', s, re.S)
    if m:
        st = re.search(r'"state"\s*:\s*"([A-Za-z]{2})"', m.group(1))
        if st:
            meta["license_state"] = st.group(1).upper()
    return meta


def sniff(path: Path) -> str:
    with open(path, "rb") as f:
        head = f.read(4096)
    if head[:2] == b"PK":
        return "zip"
    if head[:2] == b"\x1f\x8b":
        return "gzip"
    stripped = head.lstrip(b"\xef\xbb\xbf\xff\xfe \t\r\n\x00")
    if stripped[:1] in (b"{", b"["):
        return "json"
    low = stripped[:300].lower()
    if low.startswith(b"<!doctype") or low.startswith(b"<html") or b"<head" in low:
        return "html"
    return "csv"


def text_wrapper(bin_stream, head: bytes):
    enc = "utf-16" if head[:2] in (b"\xff\xfe", b"\xfe\xff") else "utf-8-sig"
    return io.TextIOWrapper(bin_stream, encoding=enc, errors="replace", newline="")


def parse_file(path: Path, acc: Acc) -> dict:
    kind = sniff(path)
    if kind == "html":
        raise Skip("URL returned an HTML page, not a machine-readable file")
    if kind == "zip":
        try:
            zf = zipfile.ZipFile(path)
        except zipfile.BadZipFile:
            raise Skip("corrupt zip archive")
        members = [m for m in zf.infolist() if not m.is_dir()
                   and m.filename.lower().rsplit(".", 1)[-1] in ("csv", "json", "txt")]
        if not members:
            raise Skip("zip archive holds no csv or json member")
        member = max(members, key=lambda m: m.file_size)
        with zf.open(member) as probe:
            head = probe.read(4096)
        inner = "json" if head.lstrip(b"\xef\xbb\xbf \t\r\n")[:1] in (b"{", b"[") else "csv"
        if inner == "json":
            with zf.open(member) as f:
                blob = f.read(1 << 20)
            meta = json_meta(blob)
            with zf.open(member) as f:
                meta.update(parse_json(f, acc))
        else:
            with zf.open(member) as f:
                meta = parse_csv(text_wrapper(f, head), acc)
        meta["container"] = "zip"
        return meta
    opener = gzip.open if kind == "gzip" else open
    with opener(path, "rb") as f:
        head = f.read(4096)
    if kind == "gzip" and head[:2] == b"PK":
        # a zip archive served with gzip transfer encoding: unwrap it once, then parse the zip
        inner = path.with_suffix(".inner")
        try:
            with gzip.open(path, "rb") as src, open(inner, "wb") as dst:
                while True:
                    block = src.read(1 << 20)
                    if not block:
                        break
                    dst.write(block)
            return parse_file(inner, acc)
        finally:
            if inner.exists():
                inner.unlink()
    if kind == "gzip":
        kind = "json" if head.lstrip(b"\xef\xbb\xbf \t\r\n")[:1] in (b"{", b"[") else "csv"
        container = "gzip"
    else:
        container = None
    if kind == "json":
        with opener(path, "rb") as f:
            blob = f.read(1 << 20)
        if opener is open:
            size = path.stat().st_size
            if size > (1 << 20):
                with open(path, "rb") as f:
                    f.seek(max(0, size - (1 << 20)))
                    blob += b"\n" + f.read()
        meta = json_meta(blob)
        with opener(path, "rb") as f:
            meta.update(parse_json(f, acc))
    else:
        with opener(path, "rb") as f:
            meta = parse_csv(text_wrapper(f, head), acc)
    if container:
        meta["container"] = container
    return meta


def download(url: str, dest: Path) -> dict:
    headers = {"User-Agent": UA, "Accept": "*/*", "Accept-Language": "en-US,en;q=0.9",
               "Accept-Encoding": "identity"}
    info = {"bytes": 0}
    h = hashlib.sha256()
    with requests.get(url, headers=headers, stream=True, timeout=(25, 90), allow_redirects=True) as r:
        info["http"] = r.status_code
        info["final_url"] = r.url
        info["content_type"] = r.headers.get("Content-Type")
        if r.status_code != 200:
            raise Skip(f"HTTP {r.status_code}")
        cl = r.headers.get("Content-Length")
        if cl and cl.isdigit() and int(cl) > MAX_FILE_BYTES:
            info["declared_bytes"] = int(cl)
            raise Skip(f"file too large: {int(cl) / 1e6:.0f} MB declared, limit {MAX_FILE_BYTES / 1e6:.0f} MB")
        t0 = time.time()
        with open(dest, "wb") as f:
            for chunk in r.raw.stream(1 << 18, decode_content=False):
                if not chunk:
                    continue
                if time.time() - t0 > DOWNLOAD_TIMEOUT_S:
                    info["bytes"] += len(chunk)
                    raise Skip(f"download too slow: not finished after {DOWNLOAD_TIMEOUT_S} s")
                info["bytes"] += len(chunk)
                if info["bytes"] > MAX_FILE_BYTES:
                    raise Skip(f"file too large: passed {MAX_FILE_BYTES / 1e6:.0f} MB while streaming")
                h.update(chunk)
                f.write(chunk)
        info["content_encoding"] = r.headers.get("Content-Encoding")
    info["sha256"] = h.hexdigest()
    return info


def _alarm(signum, frame):
    raise Skip(f"time limit of {PARSE_TIMEOUT_S} s for one file reached")


def process(job: dict) -> dict:
    """Runs in a worker process. Never raises; returns the status record."""
    hid, url = job["hid"], job["mrf_url"]
    status = {"hid": hid, "domain": job["domain"], "listed_name": job["location_name"],
              "mrf_url": url, "retrieved_utc": utc_now(), "ok": False}
    tmp = TMP / f"{hid}.bin"
    TMP.mkdir(parents=True, exist_ok=True)
    info = {"bytes": 0}
    try:
        signal.signal(signal.SIGALRM, _alarm)
        signal.alarm(PARSE_TIMEOUT_S)
        t0 = time.time()
        try:
            info = download(url, tmp)
        finally:
            status["bytes"] = info.get("bytes", 0) or (tmp.stat().st_size if tmp.exists() else 0)
        status.update({k: info.get(k) for k in ("sha256", "final_url", "content_type")})
        if info.get("content_encoding") in ("gzip", "br", "deflate") and sniff(tmp) not in ("gzip", "zip"):
            # body was transfer-compressed; decode it once so the parser sees the document
            raise Skip(f"unsupported transfer encoding {info['content_encoding']}")
        acc = Acc()
        meta = parse_file(tmp, acc)
        codes = acc.summary()
        if not codes:
            raise Skip("no usable CPT or HCPCS priced rows after filters")
        status.update(ok=True, rows_read=acc.rows_read, rows_used=acc.rows_used,
                      n_codes=len(codes), seconds=round(time.time() - t0, 1), meta=meta)
        write_json(EXTRACTS / f"{hid}.json", {"hid": hid, "meta": meta, "codes": codes})
    except Skip as e:
        status["skip_reason"] = str(e)
    except requests.RequestException as e:
        status["skip_reason"] = f"download failed: {type(e).__name__}"
    except (ijson.JSONError, csv.Error, UnicodeError, zipfile.BadZipFile, EOFError, OSError) as e:
        status["skip_reason"] = f"malformed file: {type(e).__name__}: {str(e)[:120]}"
    except MemoryError:
        status["skip_reason"] = "out of memory while parsing"
    except Exception as e:  # keep the pool alive, record what happened
        status["skip_reason"] = f"unexpected error: {type(e).__name__}: {str(e)[:120]}"
    finally:
        signal.alarm(0)
        if tmp.exists():
            tmp.unlink()
    write_json(STATUS_DIR / f"{hid}.json", status)
    return status


def build_queue() -> list[dict]:
    """Order jobs so that the sample spreads across states before going deep."""
    disc = read_json(DISCOVERY, {}) or {}
    with open(FRAME, newline="") as f:
        frame = list(csv.DictReader(f))
    by_state: dict[str, list] = {}
    for r in frame:
        d = disc.get(r["domain"])
        if not d or d.get("status") != "ok":
            continue
        seen, picks = set(), []
        for e in d["entries"]:
            u = (e.get("mrf_url") or "").strip()
            if not u.lower().startswith("http") or u in seen:
                continue
            seen.add(u)
            picks.append({"hid": hid_for(u), "rank": len(picks), "domain": r["domain"], "state_hint": r["state_hint"],
                          "location_name": e.get("location_name", ""), "mrf_url": u,
                          "source_page_url": e.get("source_page_url")})
            if len(picks) >= MAX_PER_DOMAIN:
                break
        if picks:
            by_state.setdefault(r["state_hint"], []).append(picks)
    queue = []
    for rank in range(MAX_PER_DOMAIN):
        depth = 0
        while True:
            added = False
            for st in sorted(by_state):
                doms = by_state[st]
                if depth < len(doms) and rank < len(doms[depth]):
                    queue.append(doms[depth][rank])
                    added = True
                elif depth < len(doms):
                    added = True
            if not added:
                break
            depth += 1
    return queue


def main(argv: list[str] | None = None) -> None:
    """Options, all optional:
      --only-sites=a.org,b.org   work only on these sites of the frame
      --retry-sites=a.org,b.org  forget earlier skips for these sites and try them again
      --retry-reason=REGEX       forget earlier skips whose reason matches and try them again
      --target=N                 stop after N parsed hospitals instead of TARGET_HOSPITALS
      --max-per-site=N           take at most N locations per site instead of MAX_PER_DOMAIN
    The size limit for a pass is set with the MEDBILL_MAX_MB environment variable.
    """
    opts = dict(a[2:].split("=", 1) for a in (argv or []) if a.startswith("--") and "=" in a)
    target = int(opts.get("target", TARGET_HOSPITALS))
    STATUS_DIR.mkdir(parents=True, exist_ok=True)
    EXTRACTS.mkdir(parents=True, exist_ok=True)
    queue = build_queue()
    if "only-sites" in opts:
        keep = set(opts["only-sites"].split(","))
        queue = [j for j in queue if j["domain"] in keep]
    if "max-per-site" in opts:
        queue = [j for j in queue if j["rank"] < int(opts["max-per-site"])]
    done = {p.stem: read_json(p) for p in STATUS_DIR.glob("*.json")}
    retry_sites = set(opts.get("retry-sites", "").split(",")) - {""}
    retry_re = re.compile(opts["retry-reason"]) if "retry-reason" in opts else None
    for hid, s in list(done.items()):
        if not s or s.get("ok"):
            continue
        if s["domain"] in retry_sites or (retry_re and retry_re.search(s.get("skip_reason") or "")):
            # keep the bytes of the abandoned attempt in the download ledger
            with open(WORK / "interrupted_bytes.txt", "a") as f:
                f.write(f"{s.get('bytes', 0)}\n")
            (STATUS_DIR / f"{hid}.json").unlink()
            del done[hid]
    total_bytes = sum((s or {}).get("bytes", 0) for s in done.values())
    n_ok = sum(1 for s in done.values() if s and s.get("ok"))
    todo = [j for j in queue if j["hid"] not in done]
    print(f"mrf: queue {len(queue)}, already attempted {len(done)} ({n_ok} ok, "
          f"{total_bytes / 1e9:.2f} GB), remaining {len(todo)}, size limit {MAX_FILE_BYTES / 1e6:.0f} MB", flush=True)
    if n_ok >= target or not todo:
        return
    ctx = mp.get_context("spawn")
    with ctx.Pool(WORKERS, maxtasksperchild=1) as pool:
        pending = []
        it = iter(todo)
        stop = False
        while True:
            while not stop and len(pending) < WORKERS:
                # hold back so the byte budget cannot be passed by files in flight
                if total_bytes + len(pending) * MAX_FILE_BYTES >= TOTAL_BYTE_BUDGET:
                    stop = True
                    break
                if n_ok + len(pending) >= target:
                    break
                job = next(it, None)
                if job is None:
                    stop = True
                    break
                pending.append(pool.apply_async(process, (job,)))
            if not pending:
                break
            time.sleep(0.5)
            still = []
            for p in pending:
                if p.ready():
                    s = p.get()
                    total_bytes += s.get("bytes", 0)
                    n_ok += 1 if s["ok"] else 0
                    tag = "ok  " if s["ok"] else "skip"
                    extra = (f"{s.get('n_codes')} codes, {s.get('rows_used')} rows" if s["ok"]
                             else s.get("skip_reason"))
                    print(f"  [{tag}] {s['domain']:<32} {s.get('bytes', 0) / 1e6:7.1f} MB  {extra}"
                          f"   (ok={n_ok}, {total_bytes / 1e9:.2f} GB)", flush=True)
                else:
                    still.append(p)
            pending = still
            if n_ok >= target and not pending:
                break
    print(f"mrf: done. {n_ok} hospitals parsed, {total_bytes / 1e9:.2f} GB downloaded in total", flush=True)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
