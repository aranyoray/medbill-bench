import type { Metadata } from "next";
import { getHospitals, getSources } from "@/lib/data";
import { bytes, int, isoDate } from "@/lib/format";
import type { Source } from "@/lib/types";

export const metadata: Metadata = {
  title: "Sources",
  description: "Every source file behind MedBill Bench, with publisher, version, retrieval date and SHA-256 hash.",
};

function None({ children = "n/a" }: { children?: React.ReactNode }) {
  return <span className="none">{children}</span>;
}

const isHttp = (url: string | null | undefined): url is string => !!url && /^https?:\/\//.test(url);

// Hospitals write the update date of their file as either 2026-07-23 or
// 7/23/2026 (month first). Both are shown in the first form.
function fileDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value.trim());
  if (us) return `${us[3]}-${us[1].padStart(2, "0")}-${us[2].padStart(2, "0")}`;
  return isoDate(value) ?? value;
}

// Date on one line, time of day under it, both in UTC.
function Retrieved({ value }: { value: string | null | undefined }) {
  const date = isoDate(value);
  if (!date) return <None />;
  const time = /[T ](\d{2}:\d{2})/.exec(value ?? "")?.[1];
  return (
    <span className="stack">
      <span className="nowrap">{date}</span>
      {time && <span className="sub">{time} UTC</span>}
    </span>
  );
}

function SourceRow({ s, member, hospitalGroup }: { s: Source; member?: boolean; hospitalGroup?: boolean }) {
  const size = s.bytes != null && Number.isFinite(Number(s.bytes)) ? bytes(Number(s.bytes)) : null;
  const isGroup = (s.members?.length ?? 0) > 0;
  return (
    <tr id={`source-${s.id}`} className={member ? "member" : isGroup ? "group" : undefined}>
      <th scope="row" data-label="File" className="url">
        {isHttp(s.url) ? <a href={s.url}>{s.title ?? s.id}</a> : hospitalGroup ? <a href="#hospitals">{s.title ?? s.id}</a> : (s.title ?? s.id)}
        {isGroup && (
          <span className="sub">
            {hospitalGroup
              ? `${int(s.members?.length)} files, listed under Sampled hospitals below`
              : `Group of ${int(s.members?.length)} files, listed below`}
          </span>
        )}
        {!isGroup && s.file_name && <span className="sub">{s.file_name}{size ? `, ${size}` : ""}</span>}
      </th>
      <td data-label="Publisher">{s.publisher ?? <None />}</td>
      <td data-label="Version">{s.version_or_quarter ?? <None />}</td>
      <td data-label="Retrieved" title={s.retrieved_utc ?? undefined}>
        <Retrieved value={s.retrieved_utc} />
      </td>
      <td data-label="Licence">{s.licence ?? s.license ?? <None />}</td>
      <td data-label="SHA-256" className="hash">
        {s.sha256 ?? <None />}
        {s.sha256_note && <span className="sub">{s.sha256_note}</span>}
      </td>
    </tr>
  );
}

export default function SourcesPage() {
  const sources = getSources();
  const hospitals = getHospitals();
  const hospitalSourceIds = new Set(hospitals.map((h) => h.source_id).filter(Boolean));
  const byId = new Map(sources.map((s) => [s.id, s]));
  // Top-level entries first, each group followed by its member files. The
  // hospital price files are members too, but they get their own table below.
  const top = sources.filter((s) => !s.group);
  const rows: { s: Source; member?: boolean; hospitalGroup?: boolean }[] = [];
  for (const s of top) {
    const members = (s.members ?? []).map((id) => byId.get(id)).filter((m): m is Source => !!m);
    const hospitalGroup = members.length > 0 && members.every((m) => hospitalSourceIds.has(m.id));
    rows.push({ s, hospitalGroup });
    if (!hospitalGroup) for (const m of members) rows.push({ s: m, member: true });
  }
  const listed = new Set(rows.map((r) => r.s.id));
  for (const s of sources) {
    if (!listed.has(s.id) && !hospitalSourceIds.has(s.id)) rows.push({ s });
  }

  return (
    <div className="wrap">
      <div className="page-head">
        <h1>Sources</h1>
        <p>
          Every file the benchmark is compiled from, with the time it was retrieved and the SHA-256 hash of the bytes that were used.
          Download a file, hash it, and compare: if the hash matches, you are rebuilding from the same input.
        </p>
      </div>

      <section className="section stack" id="files">
        <h2>Source files</h2>
        <div className="section-body">
          {rows.length > 0 ? (
            <table className="data-table reflow sources-table cols-files">
              <thead>
                <tr>
                  <th scope="col">File</th>
                  <th scope="col">Publisher</th>
                  <th scope="col">Version or quarter</th>
                  <th scope="col">Retrieved</th>
                  <th scope="col">Licence</th>
                  <th scope="col">SHA-256</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <SourceRow key={r.s.id} {...r} />
                ))}
              </tbody>
            </table>
          ) : (
            <p className="note">sources.json is not part of this build yet.</p>
          )}
          <p className="note">
            The same table is available as JSON at{" "}
            <a href="/api/v1/sources.json">
              <code>/api/v1/sources.json</code>
            </a>
            .
          </p>
        </div>
      </section>

      <section className="section stack" id="hospitals">
        <h2>Sampled hospitals</h2>
        <div className="section-body">
          <p className="prose-line">
            Cash prices, gross charges and negotiated rates come from the machine-readable price files that hospitals must publish
            under the federal Hospital Price Transparency rule. These are the {int(hospitals.length)} hospitals whose files were
            read. The sample is small and is not nationally representative; the methodology describes how it was drawn.
          </p>
          {hospitals.length > 0 ? (
            <table className="data-table reflow sources-table cols-hospitals">
              <thead>
                <tr>
                  <th scope="col">Hospital</th>
                  <th scope="col">Location</th>
                  <th scope="col">CCN or NPI</th>
                  <th scope="col" className="r">
                    Codes priced
                  </th>
                  <th scope="col" className="r">
                    Rows used
                  </th>
                  <th scope="col">File updated</th>
                  <th scope="col">Retrieved</th>
                  <th scope="col">SHA-256</th>
                </tr>
              </thead>
              <tbody>
                {hospitals.map((h, i) => {
                  const ids = [h.ccn ? `CCN ${h.ccn}` : null, h.npi ? `NPI ${h.npi}` : null].filter(Boolean);
                  let host: string | null = null;
                  try {
                    host = h.mrf_url ? new URL(h.mrf_url).hostname.replace(/^www\./, "") : null;
                  } catch {
                    host = null;
                  }
                  const also = h.listed_name && h.listed_name.toLowerCase() !== (h.name ?? "").toLowerCase() ? h.listed_name : null;
                  return (
                    <tr key={`${h.name}-${i}`} id={h.source_id ? `source-${h.source_id}` : undefined}>
                      <th scope="row" data-label="Hospital" className="url">
                        {isHttp(h.mrf_url) ? <a href={h.mrf_url}>{h.name ?? host}</a> : (h.name ?? <None />)}
                        {also && <span className="sub">Listed as {also}</span>}
                        {host && <span className="sub">Price file on {host}{h.bytes ? `, ${bytes(h.bytes)}` : ""}</span>}
                      </th>
                      <td data-label="Location">{[h.city, h.state].filter(Boolean).join(", ") || <None />}</td>
                      <td data-label="CCN or NPI">
                        {ids.length > 0 ? (
                          <span className="stack">
                            {ids.map((x) => (
                              <span key={x} className="line">
                                {x}
                              </span>
                            ))}
                          </span>
                        ) : (
                          <None />
                        )}
                      </td>
                      <td data-label="Codes priced" className="r">
                        {int(h.codes_with_prices) ?? <None />}
                      </td>
                      <td data-label="Rows used" className="r">
                        {int(h.rows_used) ?? <None />}
                      </td>
                      <td data-label="File updated" className="nowrap" title={h.mrf_last_updated_on ?? undefined}>
                        {fileDate(h.mrf_last_updated_on) ?? <None />}
                      </td>
                      <td data-label="Retrieved" title={h.retrieved_utc ?? undefined}>
                        <Retrieved value={h.retrieved_utc} />
                      </td>
                      <td data-label="SHA-256" className="hash">
                        {h.sha256 ?? <None />}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <p className="note">hospitals.json is not part of this build yet.</p>
          )}
          <p className="note">
            Also available as JSON at{" "}
            <a href="/api/v1/hospitals.json">
              <code>/api/v1/hospitals.json</code>
            </a>
            . Hospital names are given as each file states them.
          </p>
        </div>
      </section>
    </div>
  );
}
