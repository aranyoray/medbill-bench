// Writes placeholder files into fixtures/ so the site can be developed and
// built before the real data lands in data/. Every record is labelled as a
// fixture: codes start with "FX", names say "Fixture record", and the numbers
// come from a seeded random generator. Nothing here is a result.
//
// Usage: node scripts/make-fixtures.mjs [rows]

import fs from "node:fs";
import path from "node:path";

const ROWS = Number(process.argv[2] ?? 240);
const OUT = path.join(process.cwd(), "fixtures");
fs.mkdirSync(OUT, { recursive: true });

// Small seeded generator (mulberry32) so the files are stable between runs.
let seed = 20261229;
function rnd() {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
const round2 = (v) => Math.round(v * 100) / 100;

const categories = ["Fixture group A", "Fixture group B", "Fixture group C", "Fixture group D", "Fixture group E"];
const systems = ["FIXTURE-1", "FIXTURE-2"];
const codeOf = (i) => `FX${String(i).padStart(ROWS > 999 ? 5 : 3, "0")}`;

function dist(base, spread, n) {
  const p50 = base * (0.8 + rnd() * 0.6);
  const p10 = p50 * (1 - spread * (0.3 + rnd() * 0.3));
  const p90 = p50 * (1 + spread * (0.6 + rnd() * 1.2));
  const min = p10 * (0.4 + rnd() * 0.5);
  const max = p90 * (1.2 + rnd() * 2.5);
  return { n, min: round2(min), p10: round2(p10), p50: round2(p50), p90: round2(p90), max: round2(max) };
}

const records = [];
for (let i = 1; i <= ROWS; i++) {
  const base = Math.exp(2 + rnd() * 7);
  const hasMedicare = rnd() > 0.15;
  const hasHospital = rnd() > 0.35;
  const hasMue = rnd() > 0.2;
  const medicareAmount = hasMedicare ? round2(base) : null;
  const cash = hasHospital && rnd() > 0.2 ? dist(base * 2.2, 0.8, 3 + Math.floor(rnd() * 40)) : null;
  const gross = hasHospital ? dist(base * 4.5, 1.0, 3 + Math.floor(rnd() * 40)) : null;
  const negotiated = hasHospital && rnd() > 0.1 ? dist(base * 1.7, 0.7, 10 + Math.floor(rnd() * 400)) : null;

  const into = [];
  const bundles = [];
  const nInto = rnd() > 0.6 ? Math.floor(rnd() * 5) : 0;
  const nBundles = rnd() > 0.7 ? Math.floor(rnd() * 12) : 0;
  for (let k = 0; k < nInto; k++) into.push(codeOf(1 + Math.floor(rnd() * ROWS)));
  for (let k = 0; k < nBundles; k++) bundles.push(codeOf(1 + Math.floor(rnd() * ROWS)));
  const self = codeOf(i);
  const uniq = (a) => [...new Set(a)].filter((c) => c !== self).sort();

  const provenance = [];
  if (hasMedicare) provenance.push("fixture-fee-schedule");
  if (hasHospital) provenance.push("fixture-hospital-files");
  if (hasMue) provenance.push("fixture-unit-limits");
  if (nInto + nBundles > 0) provenance.push("fixture-edit-pairs");

  const fairTypical = medicareAmount != null ? round2(medicareAmount * 1.5) : negotiated ? negotiated.p50 : null;
  records.push({
    code: self,
    code_system: pick(systems),
    short_name: `Fixture record ${String(i).padStart(3, "0")}`,
    category: pick(categories),
    medicare: {
      amount: medicareAmount,
      basis: hasMedicare ? "Fixture basis" : null,
      source_id: hasMedicare ? "fixture-fee-schedule" : null,
      year: hasMedicare ? 2026 : null,
    },
    cash_price: cash,
    gross_charge: gross,
    negotiated,
    mue: {
      practitioner: hasMue ? 1 + Math.floor(rnd() * 4) : null,
      outpatient_hospital: hasMue ? 1 + Math.floor(rnd() * 4) : null,
      dme: null,
      adjudication_indicator: hasMue ? pick(["1", "2", "3"]) : null,
      source_id: hasMue ? "fixture-unit-limits" : null,
    },
    bundled_into: uniq(into),
    bundles: uniq(bundles),
    ptp_pair_count: uniq(into).length + uniq(bundles).length,
    fair_low: fairTypical != null ? round2(fairTypical * 0.7) : null,
    fair_typical: fairTypical,
    fair_high: fairTypical != null ? round2(fairTypical * 1.6) : null,
    fair_basis: fairTypical != null ? "Fixture rule" : null,
    provenance,
  });
}

const sources = [
  ["fixture-fee-schedule", "Fixture fee schedule file"],
  ["fixture-hospital-files", "Fixture hospital price files"],
  ["fixture-unit-limits", "Fixture unit limit file"],
  ["fixture-edit-pairs", "Fixture edit pair file"],
].map(([id, title], i) => ({
  id,
  title,
  publisher: "Fixture publisher",
  url: `https://example.org/fixture-source-${i + 1}`,
  retrieved_utc: "2026-12-29T00:00:00Z",
  version_or_quarter: "fixture",
  sha256: String(i + 1).repeat(64),
  licence: "Fixture",
}));

const hospitals = Array.from({ length: 6 }, (_, i) => ({
  name: `Fixture hospital ${i + 1}`,
  city: "Fixture city",
  state: "ZZ",
  ccn: `00000${i + 1}`,
  npi: null,
  mrf_url: `https://example.org/fixture-hospital-${i + 1}.json`,
  retrieved_utc: "2026-12-29T00:00:00Z",
  rows_used: 1000 * (i + 1),
}));

const has = (r, k) => r[k] != null && r[k].p50 != null;
const stats = {
  fixture: true,
  codes: records.length,
  codes_with_medicare_amount: records.filter((r) => r.medicare.amount != null).length,
  codes_with_cash_price: records.filter((r) => has(r, "cash_price")).length,
  codes_with_gross_charge: records.filter((r) => has(r, "gross_charge")).length,
  codes_with_negotiated_rate: records.filter((r) => has(r, "negotiated")).length,
  codes_with_mue: records.filter((r) => r.mue.practitioner != null).length,
  hospitals_sampled: hospitals.length,
  sources: sources.length,
};

const csvCols = [
  "code", "code_system", "short_name", "category",
  "medicare_amount", "medicare_basis", "medicare_year",
  "cash_n", "cash_p10", "cash_p50", "cash_p90",
  "gross_n", "gross_p50", "negotiated_n", "negotiated_p50",
  "mue_practitioner", "mue_outpatient_hospital", "ptp_pair_count",
  "fair_low", "fair_typical", "fair_high",
];
const cell = (v) => (v == null ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
const csv = [csvCols.join(",")]
  .concat(
    records.map((r) =>
      [
        r.code, r.code_system, r.short_name, r.category,
        r.medicare.amount, r.medicare.basis, r.medicare.year,
        r.cash_price?.n, r.cash_price?.p10, r.cash_price?.p50, r.cash_price?.p90,
        r.gross_charge?.n, r.gross_charge?.p50, r.negotiated?.n, r.negotiated?.p50,
        r.mue.practitioner, r.mue.outpatient_hospital, r.ptp_pair_count,
        r.fair_low, r.fair_typical, r.fair_high,
      ].map(cell).join(","),
    ),
  )
  .join("\n");

const methodology = `# Methodology (fixture)

This file is a placeholder. The real methodology document is written by the
data pipeline and lives at \`METHODOLOGY.md\` in the repository root. When that
file exists the site renders it instead of this one.

## What the fixture contains

- ${records.length} placeholder records whose codes start with \`FX\`
- ${sources.length} placeholder source entries
- ${hospitals.length} placeholder hospital entries

None of the numbers in the fixture describe a real service, payer or hospital.

## Table rendering check

| Column | Meaning |
| --- | --- |
| \`code\` | Placeholder code |
| \`p50\` | Placeholder median |
`;

fs.writeFileSync(path.join(OUT, "benchmark.json"), JSON.stringify(records, null, 1));
fs.writeFileSync(path.join(OUT, "benchmark.csv"), csv + "\n");
fs.writeFileSync(path.join(OUT, "sources.json"), JSON.stringify(sources, null, 2));
fs.writeFileSync(path.join(OUT, "hospitals.json"), JSON.stringify(hospitals, null, 2));
fs.writeFileSync(path.join(OUT, "stats.json"), JSON.stringify(stats, null, 2));
fs.writeFileSync(path.join(OUT, "METHODOLOGY.md"), methodology);
console.log(`fixtures: wrote ${records.length} records to ${OUT}`);
