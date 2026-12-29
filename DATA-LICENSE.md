# Data licence and third-party rights

## What is released

The compiled dataset (every file under `data/`) and the documentation are released under **CC0 1.0 Universal**. To the extent the compilers hold any copyright or database right in the selection, arrangement or computation of these facts, that right is waived worldwide.

The code (the build scripts under `scripts/` and the website) is released under the **MIT License**.

Both legal texts are in `LICENSE`.

CC0 covers only what the compilers can give away. It does not, and cannot, waive rights that belong to anyone else. Those rights are listed below.

## CPT

CPT® is a registered trademark of the American Medical Association (AMA). CPT codes, descriptions and other data are copyright American Medical Association. All rights reserved.

What this dataset contains:

- Five-character CPT code numbers, used only as identifiers, as they appear in the public CMS files and hospital files listed in `data/sources.json`.
- Numbers that CMS and hospitals publish against those codes: payment amounts, charges, unit limits and edit pairs.

What this dataset does not contain:

- No CPT long descriptors.
- No CPT short descriptors.
- No CPT consumer friendly descriptors.
- No CPT guidelines, notes or instructions.

The `short_name` field is `null` for every CPT code. Anyone who needs CPT descriptors must license them from the AMA: https://www.ama-assn.org/practice-management/cpt/cpt-licensing. Descriptors for a single code can be read, under CMS's own licence, in the CMS Physician Fee Schedule look-up tool: https://www.cms.gov/medicare/physician-fee-schedule/search.

No fee schedules, relative value units or conversion factors are part of CPT. The AMA does not assign them and is not responsible for them. The AMA has not reviewed or endorsed this dataset.

### What the CMS download pages say

CMS serves several of the source files (the NCCI procedure-to-procedure edit files, the Physician Fee Schedule relative value file, the Clinical Laboratory Fee Schedule and the OPPS addenda) behind an AMA "point and click" licence page. That licence text authorises use of "CPT only as contained in" the CMS materials "internally within your organization within the United States", limited to "use in Medicare, Medicaid or other programs administered by CMS", and prohibits, among other things, "transferring copies of CPT to any party not bound by this agreement" and "creating any modified or derivative work of CPT". The MUE tables carry the notice "CPT codes, descriptions and other data only are copyright American Medical Association" without a click-through page.

This project's position is that a price, a unit limit and the fact that two codes form an edit pair are facts published by the US government, that facts are not protected by copyright (Feist Publications v. Rural Telephone Service, 499 U.S. 340 (1991)), and that the dataset therefore reproduces no protected CPT content: it carries the code numbers as identifiers and none of the descriptive text. The AMA takes a broader view of its rights in the code set. This file states the project's position and is not legal advice. Anyone building a commercial product on the dataset, or joining it to descriptors, should settle the question with the AMA first.

## HCPCS Level II

HCPCS Level II codes and their descriptors are maintained by CMS and are in the public domain. `short_name` holds the CMS short description for HCPCS Level II codes, taken from the CMS alpha-numeric HCPCS file.

Dental codes (D codes) belong to the Code on Dental Procedures and Nomenclature (CDT), copyright American Dental Association. No CDT descriptors are included.

## CMS files

Files written by the Centers for Medicare & Medicaid Services are works of the US Government and are not subject to copyright in the United States (17 U.S.C. 105). The values taken from them here are: Medicare payment amounts, MUE values and adjudication indicators, NCCI edit pairs with their modifier indicators, effective dates and CMS's edit rationale labels, OPPS status indicators and APC group titles, and hospital type and ownership.

## Hospital machine-readable files

Hospitals publish their standard charges under the federal Hospital Price Transparency rule (45 CFR 180.50), which requires that the files be free, public and reachable without barriers. This dataset keeps only code numbers and dollar amounts from those files, reduced to one median per hospital and code. It keeps no item descriptions, no payer or plan names and no contact details. Each file is listed with its URL, retrieval time and SHA-256 in `data/hospitals.json` and `data/sources.json`.

## How to cite

medbill-bench: an open benchmark of US medical procedure prices and coding edits compiled from public CMS sources and hospital price transparency files. Retrieval dates and file hashes are in `data/sources.json`.
