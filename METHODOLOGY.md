# Methodology

medbill-bench is a table of US procedure codes with, for each code, a Medicare reference amount, the distribution of hospital prices across a sample of hospitals, the CMS unit limit and the CMS bundling edits. Every number comes from a file listed in `data/sources.json`. Where a source does not give a value the field is `null`. Nothing is estimated or filled in.

Counts for the published build (codes, hospitals, coverage, dates) are in `data/stats.json`.

## 1. Files

| File | Contents |
| --- | --- |
| `data/benchmark.json`, `data/benchmark.csv` | One record per code. The CSV is the same data flattened. |
| `data/sources.json` | Every source file: id, title, publisher, url, retrieval time, version, SHA-256, licence. |
| `data/hospitals.json` | Every sampled hospital file that was used. |
| `data/stats.json` | Counts and coverage. |
| `data/carereceipt_procedures.ts` | The 68-code table of the CareReceipt app, rebuilt from this dataset. |
| `data/hospital_prices.csv.gz` | Per hospital and code: the median gross charge, cash price and negotiated rate, with the number of rows behind each. This is the archived input for the price distributions. |
| `data/ncci_ptp_pairs.csv.gz` | Every active NCCI edit pair with both tables' modifier indicators, effective dates and rationale. |
| `data/mue_values.csv` | Every MUE value with its adjudication indicator, one column group per table. |
| `data/medicare_rates.csv` | The CLFS, OPPS and PFS amounts side by side for every code that has one. |
| `data/mrf_skips.json` | Every hospital file that was tried and not used, with the reason. |
| `data/sampling_frame_results.csv` | Every site in the sampling frame and what its `cms-hpt.txt` request returned. |

## 2. Sources

All CMS reference files are the 2026 fourth quarter releases, the ones in force on the retrieval date.

| Record field | Source | Source id |
| --- | --- | --- |
| `medicare` (labs) | Clinical Laboratory Fee Schedule, 26CLABQ4 | `clfs_2026q4` |
| `medicare` (hospital outpatient) | OPPS Addendum B, October 2026 | `opps_addendum_b_2026oct` |
| `medicare` (professional) | Physician Fee Schedule relative value file RVU26D, non-QPP file | `pfs_rvu26d` |
| `mue` | NCCI MUE tables: practitioner, outpatient hospital, DME, effective 2026-10-01 | `mue_2026q4` |
| `bundled_into`, `bundles`, `ptp_pair_count` | NCCI PTP edits v32.3: practitioner (4 files) and hospital outpatient (4 files) | `ncci_ptp_2026q4` |
| `cash_price`, `gross_charge`, `negotiated`, `fair_*` | Hospital price transparency machine-readable files | `hpt_mrf_sample_2026` |
| `short_name` (HCPCS Level II only) | CMS alpha-numeric HCPCS file, October 2026 | `hcpcs_level2_2026oct` |
| hospital `ccn`, type, ownership | CMS Hospital General Information | `cms_hospital_general_information` |

OPPS Addendum A (`opps_addendum_a_2026oct`) gives the payment rate of each APC. It is used only to cross-check Addendum B: `stats.json` reports for how many codes the Addendum B rate equals the Addendum A rate of the code's APC. APC group titles are not published, because the title of a single-code APC can repeat that code's descriptor.

`sources.json` holds one entry per file. The ids `ncci_ptp_2026q4`, `mue_2026q4` and `hpt_mrf_sample_2026` are group entries that list their member files; their `sha256` is the SHA-256 of the members' hashes, sorted and joined.

Access notes. On the build machine the default DNS route to `www.cms.gov` returned HTTP 403. The same URLs returned the files when the host was resolved through Google Public DNS (8.8.8.8); `scripts/common.py` retries that way. `data.cms.gov` returned 403 on both routes, so the Hospital General Information file is the Internet Archive copy captured on 2026-10-06, and its entry in `sources.json` says so.

One source was checked and rejected. The Federal Register table of 70 CMS-specified shoppable services (84 FR 65524, Table 3) looked like a CMS-written list of plain names. Six of the eleven laboratory names in it are word for word the consumer friendly descriptors printed in the CLFS file, which are AMA text. The table is not used.

## 3. Hospital sample

**Frame.** `scripts/hospital_candidates.csv` lists 681 hospital and health system websites in all 50 states and the District of Columbia. The list was written by hand to mix academic medical centres, community hospitals, rural and critical access hospitals, public hospitals and investor-owned chains. It is a purposive sample. It is not a random sample of US hospitals, and the distributions should be read as "across these hospitals".

**Discovery.** CMS requires each hospital to publish a text file named `cms-hpt.txt` at the root of its website that gives the direct URL of its machine-readable file (45 CFR 180.50(d)(6)). `scripts/discover.py` requests that file from every site in the frame. Sites that do not return one are logged in `data/sampling_frame_results.csv` and not pursued.

**Selection.** For each site that answers, the first two distinct file URLs in its `cms-hpt.txt` are queued, so one health system contributes at most two hospitals. The queue takes the first site of every state, then the second site of every state, and so on, and only then moves to second locations, so that an early stop still leaves a spread of states.

**Limits.** A file is skipped when it is larger than the size limit as served, when its download runs past the download time limit, or when download and parsing together run past the per-file time limit. The build machine had about 3 MB/s of bandwidth, and the limits were tuned during the run: the size limit was 350 MB for the first few files, then 250 MB, then 150 MB; the download time limit was 600 seconds, then 1,500 seconds; the per-file limit was 1,500 seconds, then 2,400 seconds. Each record in `data/mrf_skips.json` states the limit that stopped it. Files stopped by the 600 second limit were tried again under the longer one. Sampling stops at 150 parsed hospitals or at 22 GB of downloads, whichever comes first. Each file is hashed while it downloads, parsed, and deleted.

**Passes.** The main pass ran the queue until 150 hospitals had parsed. A second pass retried, once, the first location of the 38 sites whose first attempt had ended in a dropped connection, a timeout, or one of two parser gaps that were fixed during the run (a UTF-8 byte order mark at the head of a JSON file, and a zip archive served with gzip transfer encoding). A third pass raised the size limit to 400 MB for the first location of four sites of one investor-owned hospital system (`wesleymc.com`, `alaskaregional.com`, `memorialhealth.com`, `mountainstar.com`), whose files are all larger than 150 MB, because the main pass had kept few investor-owned hospitals. The commands are `scripts/mrf.py --only-sites=... --retry-reason=... --max-per-site=1` and the same with `MEDBILL_MAX_MB=400` and `--retry-sites=...`.

**Formats.** Files must follow the CMS template (CSV tall, CSV wide or JSON; template versions 2.x and 3.x; plain, gzip or zip). Files in any other layout are skipped and logged.

**Hospital identity.** `name` is the hospital name inside the file. `npi` is the first Type 2 NPI in the file (template 3.0 files carry one). `ccn`, `hospital_type` and `ownership` come from the CMS Hospital General Information file and are set only when the file's address matches exactly one CMS hospital on ZIP code and street number, or failing that when the name and state match exactly one CMS hospital. Otherwise they are `null`. `city` and `state` come from the matched CMS record, or else from the address inside the file.

## 4. Which hospital rows count

A row of a hospital file (a CSV row, or a `standard_charges` object in JSON) is used when all of these hold:

1. It carries exactly one distinct code whose type is `CPT` or `HCPCS` and whose shape is a five-character CPT or HCPCS Level II code. Rows with two different such codes are dropped as ambiguous.
2. It has no modifier.
3. It is not a drug row: it has no drug unit of measurement and no code of type `NDC`. Drug rows are priced per package unit, which is usually not the HCPCS billing unit, so they cannot be compared across hospitals.
4. The charge is a number greater than 0 and below 10,000,000.

Three charge types are read:

- **gross charge**: `standard_charge|gross` (JSON `gross_charge`).
- **cash price**: `standard_charge|discounted_cash` (JSON `discounted_cash`).
- **negotiated**: `standard_charge|negotiated_dollar` for every payer and plan the hospital lists (JSON `standard_charge_dollar`). Commercial, Medicare Advantage and Medicaid managed care plans all count. Rates given only as a percentage or an algorithm are not converted and do not count.

In tall CSV files the gross charge and cash price repeat on every payer row; each distinct item (code, description, setting, gross, cash) is counted once.

## 5. From rows to one value per hospital

For hospital *h* and code *c*, let G, C and N be the lists of gross charges, cash prices and negotiated dollar amounts that pass section 4. The hospital's values are

    gross(h, c)      = median(G)
    cash(h, c)       = median(C)
    negotiated(h, c) = median(N)

each rounded to cents. A hospital with no usable value of a type contributes nothing to that type. `data/hospital_prices.csv.gz` holds these values and the row counts.

Codes that appear in hospital files but in none of the CMS reference files are dropped; the count is in `stats.json`.

## 6. Distributions across hospitals

For each code and charge type, let x(1) <= ... <= x(n) be the per-hospital values. Then

    n   = number of hospitals with a value
    min = x(1)
    max = x(n)
    p_q = x(k+1) + (h - k) * (x(k+2) - x(k+1)),   h = (n - 1) * q,   k = floor(h)

for q = 0.10, 0.50 and 0.90 (linear interpolation between order statistics, Hyndman and Fan type 7, the default in NumPy and R). With n = 1 every statistic equals the single value. Results are rounded to cents. Every hospital has weight 1.

## 7. fair_low, fair_typical, fair_high

    if code is a drug code:
        fair_low = fair_typical = fair_high = null
        fair_basis = "not published: drug code (J series or OPPS status G or K), hospital prices are not per billing unit; cash_price n=<n> hospitals"
    else if cash_price.n >= 10:
        fair_low     = cash_price.p10
        fair_typical = cash_price.p50
        fair_high    = cash_price.p90
        fair_basis   = "cash_price p10/p50/p90, n=<n> hospitals"
    else:
        fair_low = fair_typical = fair_high = null
        fair_basis = "not published: cash_price n=<n> hospitals, minimum is 10"

A drug code is an HCPCS code in the J series, or any code whose OPPS status indicator in Addendum B is G or K (separately payable drugs and biologicals). Hospitals price drugs per vial, millilitre or package, and the rows that survive section 4 for these codes do not say which, so their cash prices spread over several orders of magnitude and no range is published. The three distributions for drug codes are still in the record as observed.

The rule is the same for every code. There is no fallback to negotiated rates or gross charges and no manual adjustment. The threshold is the constant `MIN_HOSPITALS_FOR_FAIR` in `scripts/build.py`.

What the number means: it is the range of prices these hospitals publish for patients who pay cash. Hospitals usually set that price as a fixed discount off their gross charge, so it runs well above Medicare and above the median negotiated rate. The `negotiated` and `medicare` blocks are in the same record for anyone who prefers another reference.

## 8. Medicare reference amount

One amount per code, taken from the first of these that has a rate above zero:

1. **CLFS**: the `RATE` column of the 2026 Q4 file, row with no modifier.
2. **OPPS**: the national unadjusted `Payment Rate` in Addendum B, October 2026, kept to the three decimals CMS publishes for drugs.
3. **PFS**: for codes with status A, R or T in the RVU26D non-QPP file, row with no modifier,

       amount = total RVU * conversion factor

   with the non-facility total RVU, or the facility total RVU when the non-facility practice expense column is flagged `NA`, and the conversion factor in the file (33.4009).

All three are national amounts with no geographic adjustment, no sequestration and no beneficiary cost sharing split. OPPS is placed before PFS because the price data are hospital charges, for which the outpatient facility rate is the like-for-like reference. `data/medicare_rates.csv` gives all three amounts for every code so that any other choice can be made. Anesthesia codes are paid from base units and have no amount in these files, so their `medicare` block is `null`.

## 9. MUE

`mue.practitioner`, `mue.outpatient_hospital` and `mue.dme` are the values in the three CMS tables, kept separate. `null` means the code is not in that table (CMS also keeps some MUE values confidential). `mue.adjudication_indicator` is the MUE Adjudication Indicator (1, 2 or 3) from the outpatient hospital table, or from the practitioner table when the code is not in the outpatient table, or else from the DME table. `data/mue_values.csv` has the indicator for each table.

## 10. NCCI PTP edits

An edit is active when its modifier indicator is 0 or 1 and its deletion date is `*` or on or after 2026-10-01. The practitioner and hospital outpatient tables are read separately and combined by pair.

- `ptp_pair_count`: the number of distinct active pairs, in either table, in which the code is Column 1 or Column 2.
- `bundles`: Column 2 codes of the pairs in which this code is Column 1.
- `bundled_into`: Column 1 codes of the pairs in which this code is Column 2.

Some codes have thousands of partners, so both lists hold at most 25 codes. They are ordered by (a) edit tier, (b) the number of sampled hospitals that list the partner code, highest first, (c) code. The tier comes from CMS's own rationale label for the edit, read from the hospital outpatient table when the pair is there and from the practitioner table otherwise:

| Tier | CMS rationale |
| --- | --- |
| 0 | Laboratory panel |
| 1 | HCPCS/CPT procedure code definition |
| 2 | More extensive procedure |
| 3 | CPT Separate procedure definition |
| 4 | CPT Manual or CMS manual coding instruction, modifier indicator 0 |
| 5 | every other rationale |

Tiers 0 to 4 are edits in which one code is a component of the other by definition. The complete pair table is `data/ncci_ptp_pairs.csv.gz`.

## 11. Category

`category` is a function of the code only.

| Codes | Category |
| --- | --- |
| 10004 to 69990 | Procedure |
| 70010 to 79999 | Imaging |
| 80047 to 89398, and codes ending in U or M | Lab |
| 91010 to 91299, 92502 to 92700, 93000 to 93998, 94002 to 94799, 95004 to 95199, 95782 to 96020 | Diagnostic |
| 92920 to 92998, 96360 to 96549 | Procedure |
| 99202 to 99215, 99242 to 99245, 99381 to 99429 | Office |
| 99281 to 99288 | Emergency |
| every other code, including anesthesia (00100 to 01999) and all HCPCS Level II | Other |

## 12. short_name

HCPCS Level II codes get the CMS short description from the alpha-numeric HCPCS file. D codes are left `null`. CPT codes are always `null`: every CPT descriptor that CMS prints is AMA text (see `DATA-LICENSE.md`). A small number of Level II descriptions are withheld by a project wording filter (`WORD_FILTER` in `scripts/build.py`); the count is in `stats.json`.

## 13. Which codes get a record

A code gets a record when it appears in a CMS reference file and has at least one of: a Medicare amount, an MUE value, an active PTP pair, or a hospital price. `code_system` is `HCPCS` when the code starts with a letter and `CPT` otherwise.

## 14. CareReceipt table

`data/carereceipt_procedures.ts` keeps all 68 codes, names and categories of the app's hand-built table and replaces its numbers:

- `fairLow`, `fairTypical`, `fairHigh`: `fair_low`, `fair_typical`, `fair_high` of the code.
- `maxUnits`: the outpatient hospital MUE; if absent or 0 the practitioner MUE; if absent or 0 the DME MUE. A value of 0 means Medicare does not pay the code in that setting and is passed over.
- `partOf`: among the 68 codes, the Column 1 code of a tier 0 to 4 edit in which this code is Column 2. The lowest tier wins; then a candidate that is not itself Column 2 to another candidate; then modifier indicator 0 before 1; then the lowest code. `BUNDLED_INTO` in the same file lists every Column 1 code for every rationale.

Where the dataset cannot support a field, the previous hand-built value is kept and the line is marked `UNSOURCED`; the affected codes are also exported as arrays.

## 15. Reproducing the build

    /opt/homebrew/bin/python3 -m venv .venv
    .venv/bin/pip install -r requirements.txt
    .venv/bin/python scripts/build.py                            # all stages, resumable
    .venv/bin/python scripts/build.py assemble --from-archive    # rebuild data/ offline

Stages: `cms` downloads the reference files, `discover` reads `cms-hpt.txt` on each site, `mrf` streams the hospital files, `assemble` writes `data/`. Each stage skips work that is already under `work/`. Hospitals replace their files during the year, so a from-scratch run on a later day samples different files and will not match the published hashes; `--from-archive` rebuilds the published numbers from `data/hospital_prices.csv.gz` and the cached CMS files.

## 16. Bill-audit task

`task/generate.py` writes 500 development and 1,000 test bills from the published data, with a fixed seed. No patient data is used.

**Bills.** Each bill takes one sampled hospital that lists a gross charge for at least 150 common codes. A common code is one with a published fair range. Codes with an outpatient hospital MUE of 0 are left out. A bill gets 4 to 12 correct lines on one or two dates, each charged at that hospital's median listed gross charge times the units. Correct lines never repeat a code, never form an NCCI pair, and stay within the MUE.

**Lines that look wrong and are not.** With probability 0.25 each: a repeat that carries modifier 91, 76 or 77; a pair under a modifier-indicator-1 edit whose component carries modifier 59, XU or XS; a line with units exactly at the MUE.

**Planted errors.** 35% of bills get none. The others get one to three, of different types: `duplicate` (a line repeated on its date with no modifier), `unbundled` (the column 2 code of a hospital outpatient PTP edit billed on the same date as its column 1 code, with indicator 0, or with indicator 1 and no modifier), `units` (1 to 3 units above the outpatient hospital MUE) and `overcharge` (a unit price 1.5 to 4 times the hospital's listed gross charge). An error is never planted on a line that already carries one.

**Scoring.** A prediction is correct when bill, line and type match a label. `task/score.py` reports precision, recall and F1 by type and micro-averaged, and the share of error-free bills that were flagged.

**Baselines.** `task/baseline.py` applies the duplicate, PTP and MUE rules, and one of two price rules: unit price above the national p90 gross charge (`national`), or more than 25% above the hospital's own listed gross charge (`hospital`). Results are in `task/baseline_results.json`. `hospital` scores 100% by construction and shows that the labels and the rules agree. The counts are in `task/summary.json`.

**Limits.** Services are drawn at random from a price list and do not resemble a real visit. Error rates are the generator's. Test labels are public.

## 17. Limits

- The hospital sample is purposive and capped by file size, which leaves out the largest files. Large academic centres publish the largest files and are under-represented.
- Two hospitals of one system often share a chargemaster. They count as two hospitals.
- Hospital files are retrieved in December 2026 and carry their own `last_updated_on` dates; the range is in `stats.json`.
- Gross charges and cash prices are list prices. They are not what was paid.
- Rows with modifiers are dropped, so professional-component and technical-component prices are not separated out.
- Drug rows are dropped (section 4) and no fair range is published for drug codes (section 7). A code that is sold in different units by different hospitals and is caught by neither rule can still carry a wide range.
- Medicare amounts are national and unadjusted.
- NCCI and MUE are Medicare claim edits. Other payers may edit differently.
