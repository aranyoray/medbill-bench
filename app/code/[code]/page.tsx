import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CodeBlock } from "@/components/CopyButton";
import { RangeChart } from "@/components/RangeChart";
import { getMeta, getNames, getRecord, getSources, relatedCode } from "@/lib/data";
import { humanKey, int, isNum, isoDate, usd } from "@/lib/format";
import { chartRows, distributionLabels, hasDistribution } from "@/lib/record";
import type { ProvenanceEntry, Related, Source } from "@/lib/types";
import { site } from "@/site.config";

// The best-covered codes are built ahead of time. Any other code is rendered
// on its first request and then served from the cache like a static page.
export const dynamicParams = true;
export const revalidate = false;

export function generateStaticParams() {
  return getMeta().prerender.map((code) => ({ code }));
}

type Params = { params: Promise<{ code: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { code } = await params;
  const hit = getRecord(code);
  if (!hit) return { title: "Code not found" };
  const r = hit.record;
  return {
    title: `${r.code} ${r.short_name ?? ""}`.trim(),
    description: `Medicare reference amount, hospital price distribution, MUE unit limits and NCCI bundling relationships for code ${r.code}.`,
    alternates: { canonical: `/code/${hit.slug}` },
  };
}

function None({ children = "No data" }: { children?: React.ReactNode }) {
  return <span className="none">{children}</span>;
}

const isHttp = (url: string | null | undefined): url is string => !!url && /^https?:\/\//.test(url);

// Where a source's title should lead: the file itself when it has a web
// address, otherwise its entry on the Sources page.
function sourceHref(s: Source): string {
  return isHttp(s.url) ? s.url : `/sources#source-${s.id}`;
}

function SourceLink({ id, sources }: { id: string | null | undefined; sources: Source[] }) {
  if (!id) return <None>Not recorded</None>;
  const s = sources.find((x) => x.id === id);
  if (!s) return <>{id}</>;
  return <a href={sourceHref(s)}>{s.title ?? s.id}</a>;
}

function RelatedList({ entries, names }: { entries: Related[]; names: Record<string, [string, string]> }) {
  const item = (entry: Related, i: number) => {
    const code = relatedCode(entry);
    if (!code) return null;
    const known = names[code];
    return (
      <li key={`${code}-${i}`}>
        <span className="rel-code">{known ? <Link href={`/code/${known[0]}`}>{code}</Link> : code}</span>
        <span className="rel-name">{known ? known[1] : "Not in this dataset"}</span>
      </li>
    );
  };
  // Long lists open on request, and very long ones stop at 500 on the page;
  // the JSON record always carries the complete list.
  const first = entries.slice(0, 30);
  const rest = entries.slice(30, 500);
  const beyond = entries.length - 500;
  return (
    <>
      <ul className="rel-list">{first.map(item)}</ul>
      {rest.length > 0 && (
        <details className="more">
          <summary>Show {int(rest.length)} more</summary>
          <ul className="rel-list">{rest.map((e, i) => item(e, i + 30))}</ul>
          {beyond > 0 && <p className="note">The remaining {int(beyond)} are in the JSON record linked at the foot of this page.</p>}
        </details>
      )}
    </>
  );
}

export default async function CodePage({ params }: Params) {
  const { code } = await params;
  const hit = getRecord(code);
  if (!hit) notFound();
  const { slug, record: r } = hit;
  const sources = getSources();
  const names = getNames();
  const meta = getMeta();

  const medicare = r.medicare ?? {};
  const mue = r.mue ?? {};
  const rows = chartRows(r);
  const hasChart = rows.some((row) => [row.min, row.p10, row.p50, row.p90, row.max].some(isNum));
  const into = r.bundled_into ?? [];
  const bundles = r.bundles ?? [];
  const provenance = r.provenance ?? [];
  const hasMue = [mue.practitioner, mue.outpatient_hospital, mue.dme].some(isNum) || mue.adjudication_indicator != null;
  const apiPath = `/api/v1/code/${slug}.json`;

  // A provenance entry is either a bare source id or an object naming one.
  const provRows = provenance.map((p: ProvenanceEntry, i: number) => {
    const id = typeof p === "string" ? p : (p.source_id ?? p.source ?? p.id ?? null);
    const source = id ? sources.find((s) => s.id === id) : undefined;
    const extra =
      typeof p === "string"
        ? []
        : Object.entries(p).filter(([k, v]) => !["source_id", "source", "id"].includes(k) && v != null && typeof v !== "object");
    return { key: `${id ?? "p"}-${i}`, id, source, extra };
  });

  return (
    <div className="wrap">
      <div className="record-head">
        <p className="crumb">
          <Link href="/browse">All codes</Link>
        </p>
        <h1 className="record-title">
          <span className="record-code">{r.code}</span>
          {r.short_name && <span className="record-name">{r.short_name}</span>}
        </h1>
        <dl className="record-meta">
          <div>
            <dt>Code system</dt>
            <dd>{r.code_system ?? <None>Not recorded</None>}</dd>
          </div>
          <div>
            <dt>Category</dt>
            <dd>{r.category ?? <None>Not recorded</None>}</dd>
          </div>
          {!r.short_name && (
            <div>
              <dt>Name</dt>
              <dd className="plain">
                {r.code_system === "CPT"
                  ? "Not included. CPT descriptors are copyright of the American Medical Association."
                  : "None in this dataset"}
              </dd>
            </div>
          )}
          {meta.isFixture && (
            <div>
              <dt>Status</dt>
              <dd>Fixture placeholder</dd>
            </div>
          )}
        </dl>
      </div>

      <section className="section" id="prices">
        <h2>Price distribution</h2>
        <div className="section-body">
          {hasChart ? (
            <>
              <RangeChart
                title={`Price ranges for code ${r.code}`}
                rows={rows}
                reference={isNum(medicare.amount) ? { label: "Medicare", value: medicare.amount } : null}
              />
              <div>
                <table className="data-table reflow">
                  <caption>The same values as a table, in US dollars</caption>
                  <thead>
                    <tr>
                      <th scope="col">Measure</th>
                      <th scope="col" className="r">
                        Hospitals
                      </th>
                      <th scope="col" className="r">
                        Minimum
                      </th>
                      <th scope="col" className="r">
                        10th pct
                      </th>
                      <th scope="col" className="r">
                        Median
                      </th>
                      <th scope="col" className="r">
                        90th pct
                      </th>
                      <th scope="col" className="r">
                        Maximum
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {distributionLabels.map(([key, label]) => {
                      const d = r[key];
                      const ok = hasDistribution(d);
                      const cell = (v: unknown) => (isNum(v) ? usd(v) : <None>n/a</None>);
                      return (
                        <tr key={key}>
                          <th scope="row" data-label="Measure">
                            {label}
                          </th>
                          <td className="r" data-label="Hospitals">
                            {ok && isNum(d.n) ? int(d.n) : <None>n/a</None>}
                          </td>
                          <td className="r" data-label="Minimum">
                            {cell(d?.min)}
                          </td>
                          <td className="r" data-label="10th percentile">
                            {cell(d?.p10)}
                          </td>
                          <td className="r" data-label="Median">
                            {cell(d?.p50)}
                          </td>
                          <td className="r" data-label="90th percentile">
                            {cell(d?.p90)}
                          </td>
                          <td className="r" data-label="Maximum">
                            {cell(d?.max)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <p className="note">
              No hospital price data and no reference amount were found for this code in the sampled files. The unit limits and
              bundling relationships below still apply.
            </p>
          )}
        </div>
      </section>

      <section className="section" id="reference">
        <h2>Medicare reference and fair range</h2>
        <div className="section-body">
          <h3>Medicare reference</h3>
          <dl className="fields">
            <div className="field">
              <dt>Amount</dt>
              <dd>{usd(medicare.amount) ?? <None />}</dd>
            </div>
            <div className="field">
              <dt>Year</dt>
              <dd>{medicare.year ?? <None />}</dd>
            </div>
            <div className="field wide">
              <dt>Basis</dt>
              <dd className="text">{medicare.basis ?? <None />}</dd>
            </div>
            <div className="field wide">
              <dt>Source file</dt>
              <dd className="text">
                <SourceLink id={medicare.source_id} sources={sources} />
              </dd>
            </div>
          </dl>
          <h3>Fair range</h3>
          {r.fair_low == null && r.fair_typical == null && r.fair_high == null ? (
            <dl className="fields">
              <div className="field wide">
                <dt>Not published for this code</dt>
                <dd className="text">{r.fair_basis?.replace(/^not published:\s*/i, "") ?? "No basis recorded"}</dd>
              </div>
            </dl>
          ) : (
            <dl className="fields">
              <div className="field">
                <dt>Low</dt>
                <dd>{usd(r.fair_low) ?? <None />}</dd>
              </div>
              <div className="field">
                <dt>Typical</dt>
                <dd>{usd(r.fair_typical) ?? <None />}</dd>
              </div>
              <div className="field">
                <dt>High</dt>
                <dd>{usd(r.fair_high) ?? <None />}</dd>
              </div>
              <div className="field wide">
                <dt>Basis</dt>
                <dd className="text">{r.fair_basis ?? <None />}</dd>
              </div>
            </dl>
          )}
          <p className="note">
            The fair range is the 10th, 50th and 90th percentile of the cash price, published only when enough sampled hospitals
            list one for the code. The basis line states the count. See the <Link href="/methodology">methodology</Link> for the
            rule.
          </p>
        </div>
      </section>

      <section className="section" id="mue">
        <h2>MUE unit limits</h2>
        <div className="section-body">
          {hasMue ? (
            <dl className="fields">
              <div className="field">
                <dt>Practitioner</dt>
                <dd>{int(mue.practitioner) ?? <None />}</dd>
              </div>
              <div className="field">
                <dt>Outpatient hospital</dt>
                <dd>{int(mue.outpatient_hospital) ?? <None />}</dd>
              </div>
              <div className="field">
                <dt>DME supplier</dt>
                <dd>{int(mue.dme) ?? <None />}</dd>
              </div>
              <div className="field">
                <dt>Adjudication indicator</dt>
                <dd className={String(mue.adjudication_indicator ?? "").length > 3 ? "text" : undefined}>{mue.adjudication_indicator ?? <None />}</dd>
              </div>
              <div className="field wide">
                <dt>Source file</dt>
                <dd className="text">
                  <SourceLink id={mue.source_id} sources={sources} />
                </dd>
              </div>
            </dl>
          ) : (
            <p className="note">No Medically Unlikely Edit value is published for this code in the source files.</p>
          )}
          <p className="note">
            A Medically Unlikely Edit is the most units of a service Medicare normally accepts for one patient on one date of
            service, set separately for each claim type.
          </p>
        </div>
      </section>

      <section className="section" id="ncci">
        <h2>NCCI relationships</h2>
        <div className="section-body">
          <h3>{r.code} is a component of</h3>
          {into.length > 0 ? (
            <RelatedList entries={into} names={names} />
          ) : (
            <p className="note">No procedure-to-procedure edit lists this code as a component of another.</p>
          )}
          <h3>These are components of {r.code}</h3>
          {bundles.length > 0 ? (
            <RelatedList entries={bundles} names={names} />
          ) : (
            <p className="note">No procedure-to-procedure edit lists another code as a component of this one.</p>
          )}
          {isNum(r.ptp_pair_count) && r.ptp_pair_count > 0 && (
            <p className="note">
              This code appears in <span className="num">{int(r.ptp_pair_count)}</span> active edit{" "}
              {r.ptp_pair_count === 1 ? "pair" : "pairs"}.
              {r.ptp_pair_count > into.length + bundles.length && (
                <>
                  {" "}
                  Each list above holds at most {int(Math.max(into.length, bundles.length))} codes. Every pair is in the{" "}
                  <Link href="/download#supporting">pair table on the Download page</Link>.
                </>
              )}
            </p>
          )}
        </div>
      </section>

      <section className="section" id="provenance">
        <h2>Provenance</h2>
        <div className="section-body">
          {provRows.length > 0 ? (
            <table className="data-table reflow">
              <thead>
                <tr>
                  <th scope="col">Source file</th>
                  <th scope="col">Version</th>
                  <th scope="col">Retrieved</th>
                  <th scope="col">Reproducibility</th>
                </tr>
              </thead>
              <tbody>
                {provRows.map((p) => (
                  <tr key={p.key}>
                    <th scope="row" data-label="Source file" className="url">
                      {p.source ? <a href={sourceHref(p.source)}>{p.source.title ?? p.id}</a> : (p.id ?? <None>Not recorded</None>)}
                    </th>
                    <td data-label="Version">{p.source?.version_or_quarter ?? <None>n/a</None>}</td>
                    <td data-label="Retrieved" className="nowrap">
                      {isoDate(p.source?.retrieved_utc) ?? <None>n/a</None>}
                    </td>
                    <td data-label="Hash">
                      {p.source ? <Link href={`/sources#source-${p.source.id}`}>Hash and file details</Link> : <None>n/a</None>}
                      {p.extra.length > 0 && <span className="sub">{p.extra.map(([k, v]) => `${humanKey(k)}: ${String(v)}`).join("; ")}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="note">No provenance entries are recorded for this code.</p>
          )}
          <p className="note">
            The <Link href="/sources">Sources page</Link> lists every file with its SHA-256 hash.
          </p>
        </div>
      </section>

      <section className="section" id="json">
        <h2>This record as JSON</h2>
        <div className="section-body">
          <p>
            <a href={apiPath}>
              <code>{apiPath}</code>
            </a>
          </p>
          <CodeBlock title="Shell" code={`curl ${site.url}${apiPath}`} />
        </div>
      </section>
    </div>
  );
}
