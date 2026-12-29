import type { Metadata } from "next";
import Link from "next/link";
import { getMeta } from "@/lib/data";
import { bytes, int } from "@/lib/format";
import { renderInlineBlock } from "@/lib/markdown";
import { defaultNotice, site } from "@/site.config";

export const metadata: Metadata = {
  title: "Download",
  description: "Download MedBill Bench as JSON, CSV or a TypeScript drop-in file.",
};

const schema: [string, string, string][] = [
  ["code", "string", "The billing code as it appears in the CMS files."],
  ["code_system", "string", "The code set the code belongs to."],
  ["short_name", "string", "A short working label. Never the CPT long descriptor."],
  ["category", "string", "Broad service group used for filtering."],
  ["medicare.amount", "number", "Medicare reference amount in US dollars."],
  ["medicare.basis", "string", "Which fee schedule or payment rule the amount comes from."],
  ["medicare.source_id, medicare.year", "string, number", "The source file (an id in sources.json) and its payment year."],
  ["cash_price", "object", "Discounted cash prices across the sampled hospital files: n, min, p10, p50, p90, max."],
  ["gross_charge", "object", "Gross (chargemaster) charges across the sampled hospital files, same six fields."],
  ["negotiated", "object", "Payer-negotiated rates across the sampled hospital files, same six fields."],
  ["mue.practitioner, mue.outpatient_hospital, mue.dme", "number", "Medically Unlikely Edit unit limits by claim type."],
  ["mue.adjudication_indicator, mue.source_id", "string", "The MUE adjudication indicator and the source file id."],
  ["bundled_into", "array", "Codes this code is a component of under the NCCI procedure-to-procedure edits."],
  ["bundles", "array", "Codes that are components of this code."],
  ["ptp_pair_count", "number", "Number of procedure-to-procedure edit pairs involving the code."],
  ["fair_low, fair_typical, fair_high", "number", "Derived reference range in US dollars."],
  ["fair_basis", "string", "The rule used to derive the fair range."],
  ["provenance", "array", "The source files that contributed to the record."],
];

export default function DownloadPage() {
  const meta = getMeta();
  const noticeHtml = renderInlineBlock(meta.notice ?? defaultNotice);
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
      name: "medbill-bench.ts",
      href: "/downloads/medbill-bench.ts",
      desc: "TypeScript drop-in: a typed PROCEDURES array and a lookup by code, ready to import into an application.",
      info: meta.files.ts,
    },
  ];
  return (
    <div className="wrap">
      <div className="page-head">
        <h1>Download</h1>
        <p>
          Three forms of the same dataset. The files are static and the links are stable for this version, so they can be fetched
          directly from scripts.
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
          <p className="note">
            Supporting files: <a href="/api/v1/sources.json">sources.json</a>, <a href="/api/v1/hospitals.json">hospitals.json</a> and{" "}
            <a href="/api/v1/stats.json">stats.json</a>. To rebuild everything from the CMS files, follow the README in the{" "}
            <a href={site.repoUrl}>repository</a>.
          </p>
        </div>
      </section>

      <section className="section" id="notice">
        <h2>CPT trademark and licensing notice</h2>
        <div className="section-body">
          <div className="notice" dangerouslySetInnerHTML={{ __html: noticeHtml }} />
          <p className="note">
            Dataset licence: <a href={site.dataLicenceUrl}>{site.dataLicence}</a>. Code licence: {site.codeLicence}. Please{" "}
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
