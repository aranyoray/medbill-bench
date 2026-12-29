import type { Metadata } from "next";
import { getHospitals, getSources } from "@/lib/data";
import { int, isoDate, isoMinute } from "@/lib/format";

export const metadata: Metadata = {
  title: "Sources",
  description: "Every source file behind MedBill Bench, with publisher, version, retrieval date and SHA-256 hash.",
};

function None({ children = "n/a" }: { children?: React.ReactNode }) {
  return <span className="none">{children}</span>;
}

export default function SourcesPage() {
  const sources = getSources();
  const hospitals = getHospitals();
  return (
    <div className="wrap">
      <div className="page-head">
        <h1>Sources</h1>
        <p>
          Every file the benchmark is compiled from, with the date it was retrieved and the SHA-256 hash of the bytes that were used.
          Download a file, hash it, and compare: if the hash matches, you are rebuilding from the same input.
        </p>
      </div>

      <section className="section stack" id="files">
        <h2>Source files</h2>
        <div className="section-body">
          {sources.length > 0 ? (
            <table className="data-table reflow">
              <thead>
                <tr>
                  <th scope="col">File</th>
                  <th scope="col">Publisher</th>
                  <th scope="col">Version or quarter</th>
                  <th scope="col">Retrieved (UTC)</th>
                  <th scope="col">Licence</th>
                  <th scope="col">SHA-256</th>
                </tr>
              </thead>
              <tbody>
                {sources.map((s) => (
                  <tr key={s.id} id={`source-${s.id}`}>
                    <th scope="row" data-label="File" className="url">
                      {s.url ? <a href={s.url}>{s.title ?? s.id}</a> : (s.title ?? s.id)}
                    </th>
                    <td data-label="Publisher">{s.publisher ?? <None />}</td>
                    <td data-label="Version">{s.version_or_quarter ?? <None />}</td>
                    <td data-label="Retrieved" className="nowrap" title={s.retrieved_utc ?? undefined}>
                      {isoMinute(s.retrieved_utc)?.replace(" UTC", "") ?? <None />}
                    </td>
                    <td data-label="Licence">{s.licence ?? s.license ?? <None />}</td>
                    <td data-label="SHA-256" className="hash">
                      {s.sha256 ?? <None />}
                    </td>
                  </tr>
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
            under the federal Hospital Price Transparency rule. These are the hospitals whose files were read, and how many rows of
            each were used.
          </p>
          {hospitals.length > 0 ? (
            <table className="data-table reflow">
              <thead>
                <tr>
                  <th scope="col">Hospital</th>
                  <th scope="col">Location</th>
                  <th scope="col">CCN or NPI</th>
                  <th scope="col" className="r">
                    Rows used
                  </th>
                  <th scope="col">Retrieved</th>
                  <th scope="col">Price file</th>
                </tr>
              </thead>
              <tbody>
                {hospitals.map((h, i) => {
                  const id = [h.ccn ? `CCN ${h.ccn}` : null, h.npi ? `NPI ${h.npi}` : null].filter(Boolean).join(", ");
                  let host: string | null = null;
                  try {
                    host = h.mrf_url ? new URL(h.mrf_url).hostname : null;
                  } catch {
                    host = h.mrf_url ?? null;
                  }
                  return (
                    <tr key={`${h.name}-${i}`}>
                      <th scope="row" data-label="Hospital">
                        {h.name ?? <None />}
                      </th>
                      <td data-label="Location">{[h.city, h.state].filter(Boolean).join(", ") || <None />}</td>
                      <td data-label="CCN or NPI">{id || <None />}</td>
                      <td data-label="Rows used" className="r">
                        {int(h.rows_used) ?? <None />}
                      </td>
                      <td data-label="Retrieved" title={h.retrieved_utc ?? undefined}>
                        {isoDate(h.retrieved_utc) ?? <None />}
                      </td>
                      <td data-label="Price file" className="url">
                        {h.mrf_url ? <a href={h.mrf_url}>{host}</a> : <None />}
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
            .
          </p>
        </div>
      </section>
    </div>
  );
}
