# MedBill Bench

An open benchmark of US medical billing codes, compiled from public files of the
Centers for Medicare & Medicaid Services (CMS) and from hospital price
transparency files.

For each code the benchmark records:

- the **Medicare reference amount** and the fee schedule it comes from
- the **spread of hospital prices** (cash price, gross charge, negotiated rate) as
  n, min, p10, p50, p90 and max across a sample of hospital machine-readable files
- the **MUE unit limits** Medicare applies per date of service
- the **NCCI bundling relationships**: which codes it is a component of, and which
  codes are components of it
- a derived **fair range** and the rule that produced it
- **provenance**: the source files each value came from

Site and API: https://medbill-bench.vercel.app

The counts for the current build (codes, hospitals sampled, coverage of each
field) are in `data/stats.json` and on the site's overview page.

It is meant for research on medical bill auditing: checking whether a charged
amount is far from reference prices, whether a line exceeds the units Medicare
allows, and whether two codes billed together should have been one.

## Sources

Every value comes from one of these public files. `data/sources.json` lists each
one with its URL, retrieval time and SHA-256 hash.

- Medicare Physician Fee Schedule Relative Value File, RVU26D (CMS)
- Medicare Clinical Laboratory Fee Schedule, 26CLABQ4 (CMS)
- Hospital OPPS Addendum A and Addendum B, October 2026 (CMS)
- HCPCS Level II Alpha-Numeric File, October 2026 (CMS)
- Medicare NCCI Procedure-to-Procedure edits, practitioner and hospital
  outpatient tables, 2026 Q4 (CMS)
- Medicare NCCI Medically Unlikely Edits, practitioner, outpatient hospital and
  DME tables, 2026 Q4 (CMS)
- CMS Hospital General Information, used to identify the sampled hospitals
- Hospital price transparency machine-readable files that hospitals publish
  under 45 CFR 180.50, one per sampled hospital, listed in `data/hospitals.json`

## Files

| File | Contents |
| --- | --- |
| `data/benchmark.json` | Every code record, as one JSON array. The canonical file. |
| `data/benchmark.csv` | The same data flattened to one row per code. |
| `data/sources.json` | Every source file: id, title, publisher, URL, retrieval time (UTC), version or quarter, SHA-256, licence. |
| `data/hospitals.json` | The sampled hospitals: name, city, state, CCN or NPI, price file URL, retrieval time, rows used. |
| `data/stats.json` | Counts and coverage. |
| `data/medicare_rates.csv` | Medicare rates per code from each fee schedule (CLFS, OPPS, PFS) before one is chosen as the reference amount. |
| `data/mue_values.csv` | MUE value and adjudication indicator per code for practitioner, outpatient hospital and DME supplier claims. |
| `data/ncci_ptp_pairs.csv.gz` | Every active NCCI procedure-to-procedure pair with modifier indicators and effective dates. |
| `data/hospital_prices.csv.gz` | One row per hospital file and code: median gross charge, cash price and negotiated rate. The archive a rebuild can start from. |
| `data/sampling_frame_results.csv` | The hospital sampling frame and what each site returned. |
| `data/mrf_skips.json` | Hospital price files that were attempted and not used, with the reason. |
| `data/carereceipt_procedures.ts` | TypeScript drop-in: a typed `PROCEDURES` table for the CareReceipt bill-checking engine. |
| `task/` | The bill-audit task: 1,500 generated bills with planted errors, a scorer and baselines. See `task/README.md`. |
| `METHODOLOGY.md` | How every value is compiled and derived. |

## Bill-audit task

`task/` holds a test for bill-checking software: 500 development and 1,000 test
bills with planted duplicate, unbundled, over-unit and overcharged lines, a
scorer, and two rule-based baselines. The bills are generated. Their prices are
real hospitals' listed gross charges, and the errors follow the NCCI and MUE
rules in this dataset.

    python3 task/score.py task/labels_test.jsonl my_predictions.jsonl

On the test split a rule-based checker finds every structural error. Judging
price from national figures alone reaches an F1 of 20.6 on overcharges and 63.8
overall. Details, file formats and limits are in `task/README.md`.

## Record schema

Each element of `data/benchmark.json` is one code. Any value can be `null` when the
source files do not cover the code.

| Field | Type | Meaning |
| --- | --- | --- |
| `code` | string | The billing code as it appears in the CMS files. |
| `code_system` | string | The code set the code belongs to. |
| `short_name` | string | The CMS short description for HCPCS Level II codes. Always `null` for CPT codes: no CPT descriptor is included. |
| `category` | string | Broad service group. |
| `medicare.amount` | number | Medicare reference amount, US dollars. |
| `medicare.basis` | string | Which fee schedule or payment rule the amount comes from. |
| `medicare.source_id` | string | Id of the source file in `sources.json`. |
| `medicare.year` | number | Payment year of the source file. |
| `cash_price` | object | Discounted cash prices across the sampled hospitals, one value per hospital: `n` (hospitals), `min`, `p10`, `p50`, `p90`, `max`. |
| `gross_charge` | object | Gross (chargemaster) charges, same six fields. |
| `negotiated` | object | Payer-negotiated rates, same six fields. |
| `mue.practitioner` | number | Medically Unlikely Edit unit limit, practitioner claims. |
| `mue.outpatient_hospital` | number | MUE unit limit, outpatient hospital claims. |
| `mue.dme` | number | MUE unit limit, durable medical equipment supplier claims. |
| `mue.adjudication_indicator` | string | MUE adjudication indicator. |
| `mue.source_id` | string | Id of the source file in `sources.json`. |
| `bundled_into` | array | Codes this code is a component of under the NCCI procedure-to-procedure edits. At most 25 are listed. |
| `bundles` | array | Codes that are components of this code. At most 25 are listed. |
| `ptp_pair_count` | number | Number of active procedure-to-procedure edit pairs involving the code. The full pair table is `data/ncci_ptp_pairs.csv.gz`. |
| `fair_low`, `fair_typical`, `fair_high` | number | The 10th, 50th and 90th percentile of the cash price, US dollars. Published only when at least 10 sampled hospitals list a cash price for the code. |
| `fair_basis` | string | The rule used to derive the fair range, or the reason it is not published. |
| `provenance` | array | The source files that contributed to the record. |

`METHODOLOGY.md` defines each field precisely.

## Use the data

The site serves the dataset as static JSON with open CORS, so it can be fetched
from a notebook or a browser. There are no keys and no rate limits.

| Route | Returns |
| --- | --- |
| `/api/v1/code/[code].json` | One record |
| `/api/v1/benchmark.json` | Every record |
| `/api/v1/stats.json` | Counts and coverage |
| `/api/v1/benchmark.csv` | The flattened table |
| `/api/v1/sources.json` | Source files with hashes |
| `/api/v1/hospitals.json` | Sampled hospitals |
| `/api/v1/index.json` | Compact table of headline columns |
| `/downloads/carereceipt_procedures.ts` | The TypeScript drop-in |
| `/downloads/[file]` | Each supporting table in `data/`, under its own file name |

```bash
curl https://medbill-bench.vercel.app/api/v1/code/99213.json
```

```python
import pandas as pd

BASE = "https://medbill-bench.vercel.app/api/v1"
codes = pd.read_json(f"{BASE}/benchmark.json")
flat = pd.read_csv(f"{BASE}/benchmark.csv")
```

## Rebuild

### The dataset

The pipeline is plain Python 3 with two packages.

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt

.venv/bin/python scripts/build.py            # every stage, resuming where it stopped
.venv/bin/python scripts/build.py cms        # 1. download the CMS reference files
.venv/bin/python scripts/build.py discover   # 2. read cms-hpt.txt on each sampled hospital site
.venv/bin/python scripts/build.py mrf        # 3. stream hospital price files into per-hospital extracts
.venv/bin/python scripts/build.py assemble   # 4. write everything under data/
```

To reproduce the published numbers exactly, without the network:

```bash
.venv/bin/python scripts/build.py assemble --from-archive
```

This rebuilds `data/` from the archived per-hospital medians in
`data/hospital_prices.csv.gz`. Hospital price files change over time, so a run
from scratch samples whatever is live on that day. Every stage keeps its
downloads and extracts under `work/` and skips finished work on the next run;
delete `work/` to start from zero.

`data/sources.json` gives the download URL, the retrieval time and the SHA-256
hash of every input file, so a rebuild can confirm it starts from the same bytes.
`METHODOLOGY.md` describes every step from the raw files to `data/benchmark.json`.

### The site

The site is a Next.js (App Router) project. It needs Node 20 or newer.

```bash
npm install
npm run dev      # http://localhost:3000
npm run build    # production build
```

Both commands first run `scripts/prepare-data.mjs`, which reads `data/` and writes:

- `public/api/v1/` the static JSON API, one file per code
- `public/downloads/` the TypeScript drop-in and the supporting tables
- `generated/` lookup files the pages read while rendering

These three folders are build output and are not committed. If
`data/benchmark.json` is missing, the script falls back to the placeholder
records in `fixtures/` and every page carries a banner saying so. Fixture
records have codes starting with `FX` and are never results.

The pages for the best-covered codes are built ahead of time (`PRERENDER_CODES`,
default 800). Every other code page is rendered on its first request and then
cached, so all pages are served as static files.

Layout:

```
app/                     pages: overview, browse, code/[code], sources, methodology, download
components/              navigation, range chart, copy button
lib/                     data readers, formatting, markdown
scripts/build.py         the dataset pipeline (with common.py, discover.py, mrf.py)
scripts/prepare-data.mjs data/ to public/api and generated/
scripts/make-fixtures.mjs placeholder records for development
site.config.ts           name, URLs, citation and licence text
```

## Licence

- Code (`scripts/`, the website and its configuration): MIT.
- Data and documentation (`data/`, `METHODOLOGY.md`, `DATA-LICENSE.md`, `NOTICE`):
  CC0 1.0 Universal, https://creativecommons.org/publicdomain/zero/1.0/
- Both legal texts are in `LICENSE`. Source files keep their own terms, listed per
  file in `data/sources.json`.

Neither licence covers rights held by others. `DATA-LICENSE.md` is the full
statement of third-party rights and `NOTICE` is the short form that the site
carries at the foot of every page.

### CPT notice

CPT is a registered trademark of the American Medical Association. CPT codes,
descriptions and other data are copyright American Medical Association. All
rights reserved.

This dataset includes CPT code numbers as identifiers only. It includes no CPT
descriptors of any kind (long, short or consumer friendly), so `short_name` is
`null` for every CPT code. HCPCS Level II codes carry the CMS short description.
Users who need CPT descriptors must license them from the American Medical
Association. The AMA has not reviewed or endorsed this dataset.

MedBill Bench is an independent research artifact. It is not affiliated with or
endorsed by CMS or the AMA, and it is not billing, legal or medical advice.

## Cite

```bibtex
@misc{medbillbench2026,
  title        = {MedBill Bench: An Open Benchmark of US Medical Billing Codes Compiled from Public CMS Files},
  author       = {Nigam, Anvesha and Taneja, Vittesh and Kumar, Shreyas},
  year         = {2026},
  version      = {1.0},
  howpublished = {\url{https://medbill-bench.vercel.app}},
  note         = {Data and code: \url{https://github.com/nigamanvesha/medbill-bench}}
}
```
