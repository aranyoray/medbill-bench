import Link from "next/link";
import { CodeBlock } from "@/components/CopyButton";
import { RangeChart } from "@/components/RangeChart";
import { getMeta, getRecord, getSources, getStats } from "@/lib/data";
import { humanKey, int, isNum, isoDate, percent } from "@/lib/format";
import { chartRows } from "@/lib/record";
import { site } from "@/site.config";

function flattenStats(stats: Record<string, unknown>): { label: string; value: string }[] {
  const rows: { label: string; value: string }[] = [];
  const show = (v: unknown): string | null => {
    if (isNum(v)) return Number.isInteger(v) ? (int(v) as string) : String(Math.round(v * 1000) / 1000);
    if (typeof v === "string" && v.length <= 80) return v;
    if (typeof v === "boolean") return v ? "yes" : "no";
    return null;
  };
  const list = (v: unknown): string | null =>
    Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === "string" || typeof x === "number") ? v.join(", ") : null;
  for (const [key, value] of Object.entries(stats)) {
    const direct = show(value) ?? list(value);
    if (direct !== null) {
      rows.push({ label: humanKey(key), value: direct });
    } else if (value && typeof value === "object" && !Array.isArray(value)) {
      for (const [k2, v2] of Object.entries(value as Record<string, unknown>)) {
        const inner = show(v2) ?? list(v2);
        if (inner !== null) rows.push({ label: `${humanKey(key)}: ${k2.replace(/_/g, " ")}`, value: inner });
      }
    }
  }
  return rows;
}

export default function Home() {
  const meta = getMeta();
  const sources = getSources();
  const stats = getStats();
  const specimen = meta.specimen ? getRecord(meta.specimen) : null;
  const c = meta.counts;
  const exampleSlug = specimen?.slug ?? "99213";
  const statRows = flattenStats(stats);

  // Headline numbers come from stats.json. Where a key is absent, the same
  // count taken from the records at build time stands in.
  const st = (key: string): number | null => (isNum(stats[key]) ? (stats[key] as number) : null);
  const total = st("codes_total") ?? c.codes;
  // A share that would round up to 100% is given as a count instead.
  const share = (n: number) =>
    n < total && Math.round((n / total) * 100) >= 100 ? `all but ${int(total - n)} codes` : `${percent(n, total)} of codes`;
  const cpt = st("codes_cpt");
  const hcpcs = st("codes_hcpcs_level2");
  const withMedicare = st("codes_with_medicare_amount") ?? c.with_medicare_amount;
  const withPrices = st("codes_with_any_price_data") ?? c.with_any_hospital_price;
  const withMue = st("codes_with_mue") ?? c.with_mue;
  const withPtp = st("codes_with_ptp_pairs") ?? c.with_ncci_relationship;
  const withFair = st("codes_with_fair_range") ?? c.with_fair_range;
  const pairs = st("ptp_active_pairs");
  const hospitalCount = st("hospitals") ?? meta.hospitalsCount;
  const states = st("hospital_states");
  const minHospitals = st("min_hospitals_for_fair_range");
  const figures: { value: string; label: string; sub?: string }[] = [
    { value: int(total) ?? "0", label: "billing codes", sub: cpt !== null && hcpcs !== null ? `${int(cpt)} CPT, ${int(hcpcs)} HCPCS Level II` : undefined },
    { value: int(withMedicare) ?? "0", label: "with a Medicare reference amount", sub: share(withMedicare) },
    { value: int(withPrices) ?? "0", label: "with hospital price data", sub: share(withPrices) },
    { value: int(withMue) ?? "0", label: "with an MUE unit limit", sub: share(withMue) },
    { value: int(withPtp) ?? "0", label: "in at least one NCCI edit pair", sub: share(withPtp) },
    ...(pairs !== null ? [{ value: int(pairs) ?? "0", label: "active NCCI code pairs" }] : []),
    { value: int(hospitalCount) ?? "0", label: "hospital price files sampled", sub: states !== null ? `across ${int(states)} states` : undefined },
    {
      value: int(withFair) ?? "0",
      label: "with a published fair range",
      sub: minHospitals !== null ? `needs ${int(minHospitals)} or more hospitals` : share(withFair),
    },
  ];
  const topSources = sources.filter((x) => !x.group);
  const isHttp = (url: string | null | undefined): url is string => !!url && /^https?:\/\//.test(url);

  const bibtex = `@misc{${site.citationKey},
  title        = {${site.citationTitle}},
  author       = {${site.citationAuthor}},
  year         = {${site.year}},
  version      = {${site.version}},
  howpublished = {\\url{${site.url}}},
  note         = {Data and code: \\url{${site.repoUrl}}}
}`;
  const curl = `curl ${site.url}/api/v1/code/${exampleSlug}.json`;
  const python = `import pandas as pd

BASE = "${site.url}/api/v1"

codes = pd.read_json(f"{BASE}/benchmark.json")   # every record
one = pd.read_json(f"{BASE}/code/${exampleSlug}.json", typ="series")
flat = pd.read_csv(f"{BASE}/benchmark.csv")      # one row per code`;
  const js = `const base = "${site.url}/api/v1";
const record = await fetch(\`\${base}/code/${exampleSlug}.json\`).then((r) => r.json());
console.log(record.medicare, record.negotiated);`;

  return (
    <div className="wrap">
      <div className="intro">
        <div>
          <h1>{site.name}</h1>
          <p className="lede">
            An open benchmark of US medical billing codes. For each code it records the Medicare reference amount, the spread of prices
            that hospitals publish, the unit limits Medicare applies, and the codes it is bundled with.
          </p>
          <p className="intro-sub">
            Every value is compiled from public files of the Centers for Medicare &amp; Medicaid Services (CMS) and from hospital price
            transparency files, and every value can be traced to the file it came from.
          </p>
          <div className="actions">
            {site.paperUrl ? (
              <a className="button primary" href={site.paperUrl}>
                Read the paper
              </a>
            ) : (
              <span className="button pending">Paper link added on publication</span>
            )}
            <a className={site.paperUrl ? "button" : "button primary"} href={site.repoUrl}>
              Repository on GitHub
            </a>
            <Link className="button" href="/browse">
              Browse the codes
            </Link>
            <Link className="button" href="/download">
              Download the data
            </Link>
          </div>
        </div>

        {specimen && (
          <aside className="specimen" aria-label="Example record">
            <p className="specimen-caption">One record from the dataset{meta.isFixture ? " (fixture placeholder)" : ""}</p>
            <div className="specimen-id">
              <span className="specimen-code num">{specimen.record.code}</span>
              <span className="specimen-name">{specimen.record.short_name}</span>
            </div>
            <RangeChart
              title={`Price ranges for code ${specimen.record.code}`}
              rows={chartRows(specimen.record)}
              reference={isNum(specimen.record.medicare?.amount) ? { label: "Medicare", value: specimen.record.medicare!.amount as number } : null}
            />
            <p className="specimen-more">
              <Link href={`/code/${specimen.slug}`}>Open the full record for {specimen.record.code}</Link>
            </p>
          </aside>
        )}
      </div>

      <section className="section" id="coverage">
        <h2>Coverage</h2>
        <div className="section-body">
          <div className="figures">
            {figures.map((f) => (
              <div className="figure" key={f.label}>
                <div className="figure-value">{f.value}</div>
                <div className="figure-label">{f.label}</div>
                {f.sub && <div className="figure-share">{f.sub}</div>}
              </div>
            ))}
          </div>
          {meta.retrievedFirst && (
            <p className="note">
              {isoDate(meta.retrievedFirst) === isoDate(meta.retrievedLast)
                ? `Source files retrieved on ${isoDate(meta.retrievedFirst)}.`
                : `Source files retrieved between ${isoDate(meta.retrievedFirst)} and ${isoDate(meta.retrievedLast)}.`}{" "}
              The figures are read from <a href="/api/v1/stats.json">stats.json</a>.
            </p>
          )}
          {statRows.length > 0 && (
            <details className="more">
              <summary>All counts reported by the pipeline in stats.json</summary>
              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th scope="col">Measure</th>
                      <th scope="col" className="r">
                        Value
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {statRows.map((s) => (
                      <tr key={s.label}>
                        <td>{s.label}</td>
                        <td className="r">{s.value}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </div>
      </section>

      <section className="section" id="sources">
        <h2>Compiled from</h2>
        <div className="section-body">
          <p className="prose-line">
            The dataset is a compilation, not a survey. These are the public files it is built from. The{" "}
            <Link href="/sources">Sources page</Link> lists the retrieval date and SHA-256 hash of each one.
          </p>
          {topSources.length > 0 ? (
            <ul className="source-list">
              {topSources.map((s) => (
                <li key={s.id}>
                  <span>
                    {isHttp(s.url) ? <a href={s.url}>{s.title ?? s.id}</a> : <Link href="/sources#hospitals">{s.title ?? s.id}</Link>}
                    <span className="who block">
                      {[s.publisher, (s.members?.length ?? 0) > 0 ? `${int(s.members?.length)} files` : null].filter(Boolean).join(", ")}
                    </span>
                  </span>
                  <span className="ver num">{s.version_or_quarter}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="note">sources.json is not part of this build yet.</p>
          )}
        </div>
      </section>

      <section className="section" id="use">
        <h2>What it is for</h2>
        <div className="section-body">
          <p className="prose-line">
            The benchmark gives researchers one reproducible table to test bill-auditing methods against: is a charged amount far from
            the Medicare amount and from what hospitals post, does a line exceed the units Medicare allows on one day, and are two
            codes billed together when one is a component of the other.
          </p>
          <p className="prose-line">
            Hospital prices come from a sample of {int(hospitalCount)} hospital files, listed on the{" "}
            <Link href="/sources#hospitals">Sources page</Link>. They describe that sample and are not national estimates. The fair range is the 10th to 90th percentile of the cash
            prices those hospitals list for a code, as set out in the <Link href="/methodology">methodology</Link>. It is not a
            statement of what any patient owes.
          </p>
        </div>
      </section>

      <section className="section" id="api">
        <h2>API</h2>
        <div className="section-body">
          <p className="prose-line">
            The API is a set of static JSON files. There are no keys and no rate limits, and every route sends{" "}
            <code>Access-Control-Allow-Origin: *</code>, so it can be fetched from a notebook or a browser.
          </p>
          <div className="table-scroll">
            <table className="data-table endpoint-table">
              <thead>
                <tr>
                  <th scope="col">Route</th>
                  <th scope="col">Returns</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>
                    <a href={`/api/v1/code/${exampleSlug}.json`}>
                      <code>/api/v1/code/[code].json</code>
                    </a>
                  </td>
                  <td>One record. The link opens code {exampleSlug}.</td>
                </tr>
                <tr>
                  <td>
                    <a href="/api/v1/benchmark.json">
                      <code>/api/v1/benchmark.json</code>
                    </a>
                  </td>
                  <td>Every record, as one JSON array.</td>
                </tr>
                <tr>
                  <td>
                    <a href="/api/v1/stats.json">
                      <code>/api/v1/stats.json</code>
                    </a>
                  </td>
                  <td>Counts and coverage.</td>
                </tr>
                <tr>
                  <td>
                    <a href="/api/v1/benchmark.csv">
                      <code>/api/v1/benchmark.csv</code>
                    </a>
                  </td>
                  <td>The flattened table, one row per code.</td>
                </tr>
                <tr>
                  <td>
                    <a href="/api/v1/sources.json">
                      <code>/api/v1/sources.json</code>
                    </a>
                  </td>
                  <td>Source files with URLs, retrieval dates and hashes.</td>
                </tr>
                <tr>
                  <td>
                    <a href="/api/v1/hospitals.json">
                      <code>/api/v1/hospitals.json</code>
                    </a>
                  </td>
                  <td>The sampled hospitals and their price files.</td>
                </tr>
                <tr>
                  <td>
                    <a href="/api/v1/index.json">
                      <code>/api/v1/index.json</code>
                    </a>
                  </td>
                  <td>A compact table of headline columns, used by the Browse page.</td>
                </tr>
              </tbody>
            </table>
          </div>
          <CodeBlock title="Shell" code={curl} />
          <CodeBlock title="Python" code={python} />
          <CodeBlock title="JavaScript" code={js} />
        </div>
      </section>

      <section className="section" id="cite">
        <h2>How to cite</h2>
        <div className="section-body">
          <p className="prose-line">
            {site.citationAuthor.replace(/[{}]/g, "")}, &ldquo;{site.citationTitle},&rdquo; version {site.version}, {site.year}. [Online].
            Available: <a href={site.url}>{site.url}</a>
          </p>
          <CodeBlock title="BibTeX" code={bibtex} />
          <p className="note">
            {site.paperUrl ? (
              <>
                If you use the benchmark in published work, please also cite <a href={site.paperUrl}>the paper</a>.
              </>
            ) : (
              <>The companion paper is not public yet. Its reference will be added here when it is.</>
            )}
          </p>
        </div>
      </section>

      <section className="section" id="licence">
        <h2>Licence</h2>
        <div className="section-body">
          <p className="prose-line">
            The data files and the documentation are dedicated to the public domain under{" "}
            <a href={site.dataLicenceUrl}>{site.dataLicence}</a>. The code that builds them and this site is released under the{" "}
            {site.codeLicence} licence. Both texts are in the{" "}
            <a href={`${site.repoUrl}/blob/main/LICENSE`}>LICENSE file</a>.
          </p>
          <p className="prose-line">
            Neither licence covers rights held by others. CPT code numbers appear here as identifiers only, with no CPT descriptors;
            the trademark and licensing notice is at the foot of every page and on the <Link href="/download#notice">Download page</Link>,
            and the full statement of third-party rights is in{" "}
            <a href={`${site.repoUrl}/blob/main/DATA-LICENSE.md`}>DATA-LICENSE.md</a>. Each source file keeps its own terms, listed on
            the <Link href="/sources">Sources page</Link>.
          </p>
        </div>
      </section>
    </div>
  );
}
