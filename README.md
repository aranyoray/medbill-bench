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

It is meant for research on medical bill auditing: checking whether a charged
amount is far from reference prices, whether a line exceeds the units Medicare
allows, and whether two codes billed together should have been one.

## Files

| File | Contents |
| --- | --- |
| `data/benchmark.json` | Every code record, as one JSON array. The canonical file. |
| `data/benchmark.csv` | The same data flattened to one row per code. |
| `data/sources.json` | Every source file: id, title, publisher, URL, retrieval time (UTC), version or quarter, SHA-256, licence. |
| `data/hospitals.json` | The sampled hospitals: name, city, state, CCN or NPI, price file URL, retrieval time, rows used. |
| `data/stats.json` | Counts and coverage. |
| `METHODOLOGY.md` | How every value is compiled and derived. |

## Record schema

Each element of `data/benchmark.json` is one code. Any value can be `null` when the
source files do not cover the code.

| Field | Type | Meaning |
| --- | --- | --- |
| `code` | string | The billing code as it appears in the CMS files. |
| `code_system` | string | The code set the code belongs to. |
| `short_name` | string | A short working label. Never the CPT long descriptor. |
| `category` | string | Broad service group. |
| `medicare.amount` | number | Medicare reference amount, US dollars. |
| `medicare.basis` | string | Which fee schedule or payment rule the amount comes from. |
| `medicare.source_id` | string | Id of the source file in `sources.json`. |
| `medicare.year` | number | Payment year of the source file. |
| `cash_price` | object | Discounted cash prices across the sampled hospital files: `n`, `min`, `p10`, `p50`, `p90`, `max`. |
| `gross_charge` | object | Gross (chargemaster) charges, same six fields. |
| `negotiated` | object | Payer-negotiated rates, same six fields. |
| `mue.practitioner` | number | Medically Unlikely Edit unit limit, practitioner claims. |
| `mue.outpatient_hospital` | number | MUE unit limit, outpatient hospital claims. |
| `mue.dme` | number | MUE unit limit, durable medical equipment supplier claims. |
| `mue.adjudication_indicator` | string | MUE adjudication indicator. |
| `mue.source_id` | string | Id of the source file in `sources.json`. |
| `bundled_into` | array | Codes this code is a component of under the NCCI procedure-to-procedure edits. |
| `bundles` | array | Codes that are components of this code. |
| `ptp_pair_count` | number | Number of procedure-to-procedure edit pairs involving the code. |
| `fair_low`, `fair_typical`, `fair_high` | number | Derived reference range, US dollars. |
| `fair_basis` | string | The rule used to derive the fair range. |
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
| `/downloads/medbill-bench.ts` | TypeScript drop-in: a typed `PROCEDURES` array and a lookup by code |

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

The dataset is compiled from the files listed in `data/sources.json`. Each entry
gives the download URL, the retrieval time and the SHA-256 hash of the bytes that
were used, so a rebuild can confirm it starts from the same input.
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
- `public/downloads/medbill-bench.ts` the TypeScript drop-in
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
scripts/prepare-data.mjs data/ to public/api and generated/
scripts/make-fixtures.mjs placeholder records for development
site.config.ts           name, URLs, citation and licence text
```

## Licence

- Code: MIT, see `LICENSE`.
- Compiled dataset (`data/`): CC BY 4.0, https://creativecommons.org/licenses/by/4.0/
- Source files keep their own terms, listed per file in `data/sources.json`. CMS
  files are works of the US federal government.

### CPT notice

CPT is a registered trademark of the American Medical Association (AMA). CPT
codes and descriptors are copyright of the AMA, all rights reserved. This
repository lists codes as they appear in public CMS files and labels them with
its own short working names. It does not contain CPT long descriptors. Anyone
who needs the full CPT descriptors must obtain them under licence from the AMA.

MedBill Bench is an independent research artifact. It is not affiliated with or
endorsed by CMS or the AMA, and it is not billing, legal or medical advice.

## Cite

```bibtex
@misc{medbillbench2026,
  title        = {MedBill Bench: An Open Benchmark of US Medical Billing Codes Compiled from Public CMS Files},
  author       = {{MedBill Bench contributors}},
  year         = {2026},
  version      = {1.0},
  howpublished = {\url{https://medbill-bench.vercel.app}},
  note         = {Data and code: \url{https://github.com/aranyoray/medbill-bench}}
}
```
