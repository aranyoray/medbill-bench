"""Shared helpers for the medbill-bench build.

Paths, clock, hashing, and an HTTP fetcher that can fall back to an
alternate DNS resolver. Some networks resolve CMS hosts to an edge that
answers 403, so every CMS download is retried with the address that
Google Public DNS (8.8.8.8) returns for the host.
"""
from __future__ import annotations

import datetime as _dt
import hashlib
import json
import os
import subprocess
import urllib.parse
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
WORK = ROOT / "work"
RAW_CMS = WORK / "raw" / "cms"
EXTRACTS = WORK / "extracts"
TMP = WORK / "tmp"

UA = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)


def utc_now() -> str:
    return _dt.datetime.now(_dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def sha256_file(path: Path, chunk: int = 1 << 20) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while True:
            b = f.read(chunk)
            if not b:
                break
            h.update(b)
    return h.hexdigest()


def read_json(path: Path, default=None):
    if not path.exists():
        return default
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def write_json(path: Path, obj, indent=None) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".part")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=indent, sort_keys=False)
        f.write("\n")
    os.replace(tmp, path)


_DNS_CACHE: dict[str, str | None] = {}


def alt_dns_ip(host: str) -> str | None:
    """Resolve host through Google Public DNS (8.8.8.8). Returns None on failure."""
    if host in _DNS_CACHE:
        return _DNS_CACHE[host]
    ip = None
    try:
        out = subprocess.run(
            ["dig", "+short", "@8.8.8.8", host],
            capture_output=True, text=True, timeout=15,
        ).stdout
        for line in out.splitlines():
            parts = line.strip().split(".")
            if len(parts) == 4 and all(p.isdigit() for p in parts):
                ip = line.strip()
                break
    except Exception:
        ip = None
    _DNS_CACHE[host] = ip
    return ip


def curl_download(url: str, dest: Path, max_time: int = 900, compressed: bool = False) -> dict:
    """Download url to dest with curl. Tries system DNS first, then 8.8.8.8.

    Returns {"ok": bool, "http": int, "bytes": int, "via": "system-dns"|"dns-8.8.8.8"}.
    """
    dest.parent.mkdir(parents=True, exist_ok=True)
    host = urllib.parse.urlsplit(url).hostname or ""
    attempts = [("system-dns", [])]
    ip = alt_dns_ip(host)
    if ip:
        attempts.append(("dns-8.8.8.8", ["--resolve", f"{host}:443:{ip}"]))
    last = {"ok": False, "http": 0, "bytes": 0, "via": None}
    for via, extra in attempts:
        part = dest.with_suffix(dest.suffix + ".part")
        cmd = ["curl", "-sL", "--retry", "2", "--max-time", str(max_time), "-A", UA,
               "-o", str(part), "-w", "%{http_code} %{size_download}"] + extra
        if compressed:
            cmd.append("--compressed")
        cmd.append(url)
        try:
            res = subprocess.run(cmd, capture_output=True, text=True, timeout=max_time + 60)
            code_s, size_s = (res.stdout.strip().split() + ["0", "0"])[:2]
            code, size = int(code_s), int(float(size_s))
        except Exception:
            code, size = 0, 0
        last = {"ok": code == 200 and size > 0, "http": code, "bytes": size, "via": via}
        if last["ok"]:
            os.replace(part, dest)
            return last
        if part.exists():
            part.unlink()
    return last
