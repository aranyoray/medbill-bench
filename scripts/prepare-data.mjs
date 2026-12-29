// Turns the dataset files into what the site serves.
//
// Reads   data/ (the real dataset) or, when data/benchmark.json is absent,
//         fixtures/ (placeholders, flagged as such on every page).
// Writes  public/api/v1/      static JSON API, one file per code plus the full set
//         public/downloads/   the TypeScript drop-in file
//         generated/          lookup files read by the pages at render time
//
// Runs before `next dev` and `next build`. All three output folders are
// disposable and are not committed.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const ROOT = process.cwd();
const DATA = process.env.MEDBILL_DATA_DIR ? path.resolve(process.env.MEDBILL_DATA_DIR) : path.join(ROOT, "data");
const FIXTURES = path.join(ROOT, "fixtures");
const API = path.join(ROOT, "public", "api", "v1");
const DOWNLOADS = path.join(ROOT, "public", "downloads");
const GEN = path.join(ROOT, "generated");
const PRERENDER = Number(process.env.PRERENDER_CODES ?? 800);

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
}
function asArray(value, keys) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === "object") {
    for (const k of keys) if (Array.isArray(value[k])) return value[k];
  }
  return undefined;
}
function reset(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
}
function fileInfo(file) {
  const buf = fs.readFileSync(file);
  return { bytes: buf.length, sha256: crypto.createHash("sha256").update(buf).digest("hex") };
}

// ---------------------------------------------------------------- pick the input

let records = asArray(readJson(path.join(DATA, "benchmark.json")), ["records", "codes", "data", "benchmark"]);
const isFixture = !records || records.length === 0;
const SRC = isFixture ? FIXTURES : DATA;
if (isFixture) {
  if (!fs.existsSync(path.join(FIXTURES, "benchmark.json"))) {
    await import("./make-fixtures.mjs");
  }
  records = readJson(path.join(FIXTURES, "benchmark.json")) ?? [];
  console.log("prepare-data: data/benchmark.json not found, using fixtures/ (flagged on every page)");
} else {
  console.log(`prepare-data: using data/ with ${records.length} records`);
}

const sources = asArray(readJson(path.join(SRC, "sources.json")), ["sources", "files"]) ?? [];
const hospitals = asArray(readJson(path.join(SRC, "hospitals.json")), ["hospitals", "sample"]) ?? [];
const statsFile = readJson(path.join(SRC, "stats.json"));

// ---------------------------------------------------------------- helpers on records

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const distOk = (d) => !!d && typeof d === "object" && (num(d.p50) != null || num(d.min) != null || num(d.max) != null);
const relCode = (e) => (typeof e === "string" || typeof e === "number" ? String(e) : e && typeof e === "object" ? String(e.code ?? e.id ?? "") : "");
const mueAny = (m) => (m ? (num(m.practitioner) ?? num(m.outpatient_hospital) ?? num(m.dme)) : null);
const slugify = (s) => String(s).trim().replace(/[^A-Za-z0-9._-]+/g, "_");

// One URL slug per record. A code that appears under two code systems keeps
// the bare code for its first record and gets the system appended after that.
const seen = new Map();
const slugs = records.map((r) => {
  let slug = slugify(r.code);
  if (!slug) slug = "unknown";
  if (seen.has(slug.toUpperCase())) slug = `${slug}-${slugify(r.code_system ?? "x")}`;
  let n = 2;
  const base = slug;
  while (seen.has(slug.toUpperCase())) slug = `${base}-${n++}`;
  seen.set(slug.toUpperCase(), true);
  return slug;
});

// ---------------------------------------------------------------- static API

reset(API);
reset(DOWNLOADS);
reset(GEN);
fs.mkdirSync(path.join(API, "code"), { recursive: true });
fs.mkdirSync(path.join(GEN, "shards"), { recursive: true });

const benchmarkOut = path.join(API, "benchmark.json");
if (fs.existsSync(path.join(SRC, "benchmark.json"))) fs.copyFileSync(path.join(SRC, "benchmark.json"), benchmarkOut);
else fs.writeFileSync(benchmarkOut, JSON.stringify(records));

records.forEach((r, i) => {
  fs.writeFileSync(path.join(API, "code", `${slugs[i]}.json`), JSON.stringify(r));
});

// Counts taken straight from the records, so the pages can always show coverage
// even if stats.json is missing or shaped differently than expected.
const counts = {
  codes: records.length,
  with_medicare_amount: 0,
  with_cash_price: 0,
  with_gross_charge: 0,
  with_negotiated_rate: 0,
  with_any_hospital_price: 0,
  with_mue: 0,
  with_ncci_relationship: 0,
  with_fair_range: 0,
};
const catCount = new Map();
const sysCount = new Map();
for (const r of records) {
  const cash = distOk(r.cash_price);
  const gross = distOk(r.gross_charge);
  const neg = distOk(r.negotiated);
  if (num(r.medicare?.amount) != null) counts.with_medicare_amount++;
  if (cash) counts.with_cash_price++;
  if (gross) counts.with_gross_charge++;
  if (neg) counts.with_negotiated_rate++;
  if (cash || gross || neg) counts.with_any_hospital_price++;
  if (mueAny(r.mue) != null) counts.with_mue++;
  if ((r.bundled_into?.length ?? 0) + (r.bundles?.length ?? 0) > 0 || (num(r.ptp_pair_count) ?? 0) > 0) counts.with_ncci_relationship++;
  if (num(r.fair_typical) != null) counts.with_fair_range++;
  const c = r.category ?? "Uncategorised";
  const s = r.code_system ?? "Unknown";
  catCount.set(c, (catCount.get(c) ?? 0) + 1);
  sysCount.set(s, (sysCount.get(s) ?? 0) + 1);
}
const byCount = (m) => [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name, count]) => ({ name, count }));

const stats = statsFile ?? { note: "stats.json was not present; these counts were taken from benchmark.json at build time", ...counts };
fs.writeFileSync(path.join(API, "stats.json"), JSON.stringify(stats, null, 2));
fs.writeFileSync(path.join(API, "sources.json"), JSON.stringify(sources, null, 2));
fs.writeFileSync(path.join(API, "hospitals.json"), JSON.stringify(hospitals, null, 2));

// Compact table for the Browse page: one array per code, columns named once.
const indexColumns = [
  "code", "code_system", "short_name", "category", "medicare_amount",
  "cash_p50", "gross_p50", "negotiated_p50", "fair_typical", "mue", "ptp_pair_count", "slug",
];
const indexRows = records.map((r, i) => [
  String(r.code ?? ""),
  r.code_system ?? null,
  r.short_name ?? null,
  r.category ?? null,
  num(r.medicare?.amount),
  num(r.cash_price?.p50),
  num(r.gross_charge?.p50),
  num(r.negotiated?.p50),
  num(r.fair_typical),
  mueAny(r.mue),
  num(r.ptp_pair_count),
  slugs[i] === String(r.code) ? null : slugs[i],
]);
fs.writeFileSync(path.join(API, "index.json"), JSON.stringify({ columns: indexColumns, rows: indexRows }));

// CSV: the pipeline's own file when it exists, otherwise a flat rendering of the records.
const csvOut = path.join(API, "benchmark.csv");
if (fs.existsSync(path.join(SRC, "benchmark.csv"))) {
  fs.copyFileSync(path.join(SRC, "benchmark.csv"), csvOut);
} else {
  const cols = [
    ["code", (r) => r.code], ["code_system", (r) => r.code_system], ["short_name", (r) => r.short_name], ["category", (r) => r.category],
    ["medicare_amount", (r) => r.medicare?.amount], ["medicare_basis", (r) => r.medicare?.basis], ["medicare_year", (r) => r.medicare?.year],
    ...["cash_price", "gross_charge", "negotiated"].flatMap((k) => ["n", "min", "p10", "p50", "p90", "max"].map((f) => [`${k}_${f}`, (r) => r[k]?.[f]])),
    ["mue_practitioner", (r) => r.mue?.practitioner], ["mue_outpatient_hospital", (r) => r.mue?.outpatient_hospital], ["mue_dme", (r) => r.mue?.dme],
    ["mue_adjudication_indicator", (r) => r.mue?.adjudication_indicator],
    ["bundled_into", (r) => (r.bundled_into ?? []).map(relCode).join(" ")], ["bundles", (r) => (r.bundles ?? []).map(relCode).join(" ")],
    ["ptp_pair_count", (r) => r.ptp_pair_count],
    ["fair_low", (r) => r.fair_low], ["fair_typical", (r) => r.fair_typical], ["fair_high", (r) => r.fair_high], ["fair_basis", (r) => r.fair_basis],
  ];
  const cell = (v) => (v == null ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const lines = [cols.map((c) => c[0]).join(",")];
  for (const r of records) lines.push(cols.map((c) => cell(c[1](r))).join(","));
  fs.writeFileSync(csvOut, lines.join("\n") + "\n");
}

// ---------------------------------------------------------------- TypeScript drop-in

// If the pipeline ships its own .ts file, serve that one untouched and under
// its own name. Otherwise write a plain table from the records.
const shipped = isFixture
  ? undefined
  : fs
      .readdirSync(SRC)
      .filter((f) => f.endsWith(".ts"))
      .map((f) => path.join(SRC, f))[0];
const tsName = shipped ? path.basename(shipped) : "medbill-bench.ts";
const tsOut = path.join(DOWNLOADS, tsName);
if (shipped) {
  fs.copyFileSync(shipped, tsOut);
} else {
  const rows = records.map((r) => ({
    code: String(r.code ?? ""),
    codeSystem: r.code_system ?? null,
    name: r.short_name ?? null,
    category: r.category ?? null,
    medicare: num(r.medicare?.amount),
    fairLow: num(r.fair_low),
    fairTypical: num(r.fair_typical),
    fairHigh: num(r.fair_high),
    maxUnits: mueAny(r.mue),
    partOf: (r.bundled_into ?? []).map(relCode).filter(Boolean),
  }));
  const header = [
    "// MedBill Bench drop-in table.",
    isFixture
      ? "// FIXTURE BUILD: placeholder records only. Do not use these numbers."
      : "// Generated from data/benchmark.json. Do not edit by hand; rebuild instead.",
    "// Amounts are US dollars. maxUnits is the CMS Medically Unlikely Edit limit",
    "// (practitioner value, else outpatient hospital, else DME). partOf lists the",
    "// codes this code is a component of under the NCCI procedure-to-procedure edits.",
    "// CPT is a registered trademark of the American Medical Association. This file",
    "// carries codes and short working labels only, never CPT long descriptors.",
    "",
    "export interface BenchmarkProcedure {",
    "  code: string;",
    "  codeSystem: string | null;",
    "  name: string | null;",
    "  category: string | null;",
    "  medicare: number | null;",
    "  fairLow: number | null;",
    "  fairTypical: number | null;",
    "  fairHigh: number | null;",
    "  maxUnits: number | null;",
    "  partOf: string[];",
    "}",
    "",
    "export const PROCEDURES: BenchmarkProcedure[] = [",
  ];
  const body = rows.map((r) => `  ${JSON.stringify(r)},`);
  const footer = [
    "];",
    "",
    "export const PROCEDURE_BY_CODE: Record<string, BenchmarkProcedure> = Object.fromEntries(",
    "  PROCEDURES.map((p) => [p.code, p]),",
    ");",
    "",
  ];
  fs.writeFileSync(tsOut, header.concat(body, footer).join("\n"));
}

// Every other file the pipeline leaves in data/ is offered as a supporting
// download, unchanged.
const core = new Set(["benchmark.json", "benchmark.csv", "sources.json", "hospitals.json", "stats.json", "METHODOLOGY.md"]);
const extras = isFixture
  ? []
  : fs
      .readdirSync(SRC)
      .filter((f) => !core.has(f) && !f.endsWith(".ts") && !f.startsWith(".") && fs.statSync(path.join(SRC, f)).isFile())
      .sort()
      .map((f) => {
        fs.copyFileSync(path.join(SRC, f), path.join(DOWNLOADS, f));
        return { name: f, ...fileInfo(path.join(DOWNLOADS, f)) };
      });

// ---------------------------------------------------------------- lookup files for the pages

const shards = new Map();
const names = {};
records.forEach((r, i) => {
  const slug = slugs[i];
  const key = slug.slice(0, 3).toUpperCase().replace(/[^A-Z0-9]/g, "_");
  if (!shards.has(key)) shards.set(key, {});
  shards.get(key)[slug.toUpperCase()] = { slug, record: r };
  const code = String(r.code ?? "");
  if (!(code in names)) names[code] = [slug, r.short_name ?? ""];
});
for (const [key, value] of shards) fs.writeFileSync(path.join(GEN, "shards", `${key}.json`), JSON.stringify(value));
fs.writeFileSync(path.join(GEN, "names.json"), JSON.stringify(names));
fs.writeFileSync(path.join(GEN, "sources.json"), JSON.stringify(sources));
fs.writeFileSync(path.join(GEN, "hospitals.json"), JSON.stringify(hospitals));
fs.writeFileSync(path.join(GEN, "stats.json"), JSON.stringify(stats));

// Pages built ahead of time: the codes carrying the most data. Every other code
// page is rendered on first request and then cached like the rest.
const score = (r) =>
  (distOk(r.cash_price) ? 2 : 0) + (distOk(r.gross_charge) ? 2 : 0) + (distOk(r.negotiated) ? 2 : 0) +
  (num(r.medicare?.amount) != null ? 1 : 0) + (mueAny(r.mue) != null ? 1 : 0) +
  ((r.bundled_into?.length ?? 0) > 0 ? 1 : 0) + ((r.bundles?.length ?? 0) > 0 ? 1 : 0);
const ranked = records
  .map((r, i) => ({ slug: slugs[i], s: score(r), n: (num(r.cash_price?.n) ?? 0) + (num(r.negotiated?.n) ?? 0), code: String(r.code) }))
  .sort((a, b) => b.s - a.s || b.n - a.n || a.code.localeCompare(b.code));

// The home page shows one whole record as an example: a named code with all
// three price distributions and a published fair range, a familiar one if possible.
const complete = (r) =>
  !!r && !!r.short_name && distOk(r.cash_price) && distOk(r.gross_charge) && distOk(r.negotiated) && num(r.fair_typical) != null && num(r.medicare?.amount) != null;
const byCode = new Map(records.map((r, i) => [String(r.code), { r, slug: slugs[i] }]));
const preferred = ["80053", "85025", "80061", "36415", "71046", "93000", "99213"];
const specimen =
  preferred.map((c) => byCode.get(c)).find((x) => x && complete(x.r))?.slug ??
  ranked.find((x) => complete(byCode.get(x.code)?.r))?.slug ??
  ranked[0]?.slug ??
  null;

// Methodology text and the trademark notice. The pipeline may put the notice in
// its own file; otherwise it is taken from the matching METHODOLOGY.md section.
const methodologyPath = [path.join(ROOT, "METHODOLOGY.md"), path.join(DATA, "METHODOLOGY.md")].find((f) => !isFixture && fs.existsSync(f));
const methodology = methodologyPath
  ? fs.readFileSync(methodologyPath, "utf8")
  : isFixture
    ? fs.readFileSync(path.join(FIXTURES, "METHODOLOGY.md"), "utf8")
    : "# Methodology\n\nMETHODOLOGY.md was not found in the repository when this site was built.\n";
fs.writeFileSync(path.join(GEN, "methodology.md"), methodology);

let notice = null;
let noticeFrom = null;
for (const f of ["NOTICE.md", "NOTICE", "NOTICE.txt", "data/NOTICE.md", "data/NOTICE", "data/NOTICE.txt", "data/notice.txt", "CPT_NOTICE.md", "data/CPT_NOTICE.md"]) {
  const p = path.join(ROOT, f);
  if (fs.existsSync(p)) {
    notice = fs.readFileSync(p, "utf8").trim();
    noticeFrom = f;
    break;
  }
}
if (!notice && methodologyPath) {
  // Section whose heading mentions CPT, AMA, trademark or licensing.
  const lines = methodology.split("\n");
  let start = -1;
  let level = 0;
  for (let i = 0; i < lines.length; i++) {
    const m = /^(#{1,6})\s+(.*)$/.exec(lines[i]);
    if (!m) continue;
    if (start === -1 && /\b(CPT|AMA|trademark|licen[sc]ing|copyright)\b/i.test(m[2])) {
      start = i + 1;
      level = m[1].length;
    } else if (start !== -1 && m[1].length <= level) {
      notice = lines.slice(start, i).join("\n").trim();
      break;
    }
  }
  if (start !== -1 && !notice) notice = lines.slice(start).join("\n").trim();
  if (notice) noticeFrom = path.relative(ROOT, methodologyPath);
}

const retrieved = sources.map((s) => s.retrieved_utc).concat(hospitals.map((h) => h.retrieved_utc)).filter(Boolean).sort();
const meta = {
  isFixture,
  inputDir: path.relative(ROOT, SRC),
  counts,
  categories: byCount(catCount),
  systems: byCount(sysCount),
  sourcesCount: sources.length,
  hospitalsCount: hospitals.length,
  retrievedFirst: retrieved[0] ?? null,
  retrievedLast: retrieved[retrieved.length - 1] ?? null,
  specimen,
  prerender: ranked.slice(0, PRERENDER).map((x) => x.slug),
  notice,
  noticeFrom,
  files: {
    json: fileInfo(benchmarkOut),
    csv: fileInfo(csvOut),
    ts: { name: tsName, shipped: !!shipped, ...fileInfo(tsOut) },
    index: fileInfo(path.join(API, "index.json")),
  },
  extras,
  firstRows: indexRows.slice(0, 40),
};
fs.writeFileSync(path.join(GEN, "meta.json"), JSON.stringify(meta));

console.log(
  `prepare-data: ${records.length} code files, ${shards.size} shards, ${sources.length} sources, ${hospitals.length} hospitals, ` +
    `${meta.prerender.length} pages prebuilt, notice from ${noticeFrom ?? "built-in default"}`,
);
