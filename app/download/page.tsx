import type { Metadata } from "next";
import Link from "next/link";
import { getMeta } from "@/lib/data";
import { bytes, int } from "@/lib/format";
import { renderInlineBlock } from "@/lib/markdown";
import { defaultNotice, noticeBody, site } from "@/site.config";

export const metadata: Metadata = {
  title: "Download",
  description: "Download MedBill Bench as JSON, CSV or a TypeScript drop-in file.",
};

const schema: [string, string, string][] = [
  ["code", "string", "The billing code as it appears in the CMS files."],
  ["code_system", "string", "The code set the code belongs to."],
  ["short_name", "string", "The CMS short description for HCPCS Level II codes. Always null for CPT codes: no CPT descriptor is included."],
  ["category", "string", "Broad service group, a function of the code alone."],
  ["medicare.amount", "number", "Medicare reference amount in US dollars."],
  ["medicare.basis", "string", "Which fee schedule or payment rule the amount comes from."],
  ["medicare.source_id, medicare.year", "string, number", "The source file (an id in sources.json) and its payment year."],
  ["cash_price", "object", "Discounted cash prices across the sampled hospitals, one value per hospital: n (hospitals), min, p10, p50, p90, max."],
  ["gross_charge", "object", "Gross (chargemaster) charges across the sampled hospitals, same six fields."],
  ["negotiated", "object", "Payer-negotiated rates across the sampled hospitals, same six fields."],
  ["mue.practitioner, mue.outpatient_hospital, mue.dme", "number", "Medically Unlikely Edit unit limits by claim type."],
  ["mue.adjudication_indicator, mue.source_id", "string", "The MUE adjudication indicator and the source file id."],
  ["bundled_into", "array", "Codes this code is a component of under the NCCI procedure-to-procedure edits. At most 25 are listed."],
  ["bundles", "array", "Codes that are components of this code. At most 25 are listed."],
  ["ptp_pair_count", "number", "Number of active procedure-to-procedure edit pairs involving the code."],
  ["fair_low, fair_typical, fair_high", "number", "The 10th, 50th and 90th percentile of the cash price, published only when enough hospitals list the code."],
  ["fair_basis", "string", "The rule used to derive the fair range, or the reason it is not published."],
  ["provenance", "array", "The source files that contributed to the record."],
];

// One line per supporting table, written from its column headings.
const supporting: Record<string, string> = {
  "medicare_rates.csv":
    "Medicare rates per code from each fee schedule, before one is chosen as the reference amount: the CLFS rate, the OPPS payment rate with its status indicator and APC, and the PFS amount with its setting, total RVU and conversion factor.",
  "mue_values.csv": "The MUE value and adjudication indicator per code for practitioner, outpatient hospital and DME supplier claims.",
  "ncci_ptp_pairs.csv.gz":
    "Every active NCCI procedure-to-procedure pair (column 1 and column 2 code) with the modifier indicator and effective date for the practitioner and hospital outpatient edits. The record arrays bundled_into and bundles are cut from this table.",
  "hospital_prices.csv.gz": "One row per hospital file and code: the median gross charge, cash price and negotiated rate in that file, with the number of rows behind each.",
  "sampling_frame_results.csv": "The hospital sampling frame: every site that was checked for a cms-hpt.txt index file, and what came back.",
  "mrf_skips.json": "Hospital price files that were attempted and not used, each with the reason.",
};

export default function DownloadPage() {
  const meta = getMeta();
  const noticeHtml = renderInlineBlock(noticeBody(meta.notice ?? defaultNotice));
  const files = [
    {
      name: "benchmark.json",
      href: "/api/v1/benchmark.json",
      desc: `Every record as one JSON array, ${int(meta.counts.codes)} codes. This is the canonical file.`,
      info: meta.files.json,
    },
    {
      name: "benchmark.csv",
      href: "/api/v1/benchmark.csv",
      desc: "The same data flattened to one row per code, for spreadsheets, R and pandas.",
      info: meta.files.csv,
    },
    {
      name: meta.files.ts.name,
      href: `/downloads/${meta.files.ts.name}`,
      desc: meta.files.ts.shipped
        ? "TypeScript drop-in: a typed PROCEDURES table for the CareReceipt bill-checking engine, with fair ranges, unit limits and bundling parents taken from this dataset. The comment at the top of the file states how each field is filled."
        : "TypeScript drop-in: a typed PROCEDURES array and a lookup by code, ready to import into an application.",
      info: meta.files.ts,
    },
  ];
  return (
    <div className="wrap">
      <div className="page-head">
        <h1>Download</h1>
        <p>
          The dataset as JSON, as CSV and as a TypeScript table. The files are static and the links are stable for this version, so
          they can be fetched directly from scripts.
        </p>
      </div>

      {meta.isFixture && (
        <p className="notice flagged" role="note">
          <strong>These are fixture files.</strong> The real dataset has not been loaded into this build. Do not use the downloads
          from this build for analysis.
        </p>
      )}

      <section className="section" id="files">
        <h2>Files</h2>
        <div className="section-body">
          <ul className="file-list">
            {files.map((f) => (
              <li key={f.name}>
                <div>
                  <div className="file-name">{f.name}</div>
                  <p className="file-desc">{f.desc}</p>
                  <p className="file-meta">
                    {bytes(f.info.bytes)}, sha256 {f.info.sha256}
                  </p>
                </div>
                <a className="button" href={f.href} download={f.name}>
                  Download {f.name.split(".").pop()?.toUpperCase()}
                </a>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="section" id="task">
        <h2>Bill-audit task</h2>
        <div className="section-body">
          <p className="prose-line">
            1,500 synthetic hospital bills with planted errors, a scorer and two rule-based baselines, for testing software that
            checks bills. The files and their formats are in the{" "}
            <a href={`${site.repoUrl}/tree/main/task`}>task folder of the repository</a>, and the method is on the{" "}
            <Link href="/methodology">methodology page</Link>.
          </p>
        </div>
      </section>

      <section className="section" id="supporting">
        <h2>Supporting tables</h2>
        <div className="section-body">
          <p className="prose-line">
            The intermediate tables the records are built from, and the three small files that describe the build. To rebuild
            everything from the CMS files, follow the README in the <a href={site.repoUrl}>repository</a>.
          </p>
          <ul className="file-list compact">
            {[
              { name: "sources.json", href: "/api/v1/sources.json", desc: "Every source file with its URL, retrieval time, version and SHA-256 hash." },
              { name: "hospitals.json", href: "/api/v1/hospitals.json", desc: "The sampled hospitals and their price files." },
              { name: "stats.json", href: "/api/v1/stats.json", desc: "Counts and coverage for this build." },
              ...meta.extras.map((x) => ({ name: x.name, href: `/downloads/${x.name}`, desc: supporting[x.name] ?? "", bytes: x.bytes })),
            ].map((f) => (
              <li key={f.name}>
                <div>
                  <div className="file-name">
                    <a href={f.href}>{f.name}</a>
                    {"bytes" in f && typeof f.bytes === "number" && <span className="file-size"> {bytes(f.bytes)}</span>}
                  </div>
                  {f.desc && <p className="file-desc">{f.desc}</p>}
                </div>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="section" id="notice">
        <h2>CPT trademark and licensing notice</h2>
        <div className="section-body">
          <div className="notice" dangerouslySetInnerHTML={{ __html: noticeHtml }} />
          <p className="note">
            Data and documentation: <a href={site.dataLicenceUrl}>{site.dataLicence}</a>. Code: {site.codeLicence}. The legal texts
            are in <a href={`${site.repoUrl}/blob/main/LICENSE`}>LICENSE</a>, and the full statement of third-party rights is in{" "}
            <a href={`${site.repoUrl}/blob/main/DATA-LICENSE.md`}>DATA-LICENSE.md</a>. Please{" "}
            <Link href="/#cite">cite the dataset</Link> when you use it.
          </p>
        </div>
      </section>

      <section className="section" id="schema">
        <h2>Record fields</h2>
        <div className="section-body">
          <p className="prose-line">
            Each record in benchmark.json has these fields. Any value can be null when the source files do not cover the code. The{" "}
            <Link href="/methodology">methodology</Link> defines each one precisely.
          </p>
          <table className="data-table reflow">
            <thead>
              <tr>
                <th scope="col">Field</th>
                <th scope="col">Type</th>
                <th scope="col">Meaning</th>
              </tr>
            </thead>
            <tbody>
              {schema.map(([field, type, meaning]) => (
                <tr key={field}>
                  <th scope="row" data-label="Field">
                    <code>{field}</code>
                  </th>
                  <td data-label="Type">{type}</td>
                  <td data-label="Meaning">{meaning}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
