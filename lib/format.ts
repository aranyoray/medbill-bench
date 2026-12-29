// Number and date formatting. The locale is pinned so the server build and
// every browser print the same strings.

const LOCALE = "en-US";
const usd2 = new Intl.NumberFormat(LOCALE, { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usd0 = new Intl.NumberFormat(LOCALE, { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const int0 = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 0 });
const num2 = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 2 });

export const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export function usd(v: unknown): string | null {
  return isNum(v) ? usd2.format(v) : null;
}

// For dense table columns: cents up to $100,000, whole dollars above it.
export function usdTable(v: unknown): string | null {
  if (!isNum(v)) return null;
  return Math.abs(v) >= 100000 ? usd0.format(v) : usd2.format(v);
}

export function usdWhole(v: unknown): string | null {
  return isNum(v) ? usd0.format(v) : null;
}

// Short form for axis ticks: $0, $50, $1.5K, $20K, $1.2M.
export function usdTick(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e6) return `$${num2.format(Math.round(v / 1e4) / 100)}M`;
  if (a >= 1e3) return `$${num2.format(Math.round(v / 10) / 100)}K`;
  if (a > 0 && a < 1) return `$${v.toFixed(2)}`;
  return `$${num2.format(v)}`;
}

export function int(v: unknown): string | null {
  return isNum(v) ? int0.format(v) : null;
}

export function percent(part: number, whole: number): string {
  if (!whole) return "0%";
  const p = (part / whole) * 100;
  return `${p >= 10 || p === 0 ? Math.round(p) : p.toFixed(1)}%`;
}

export function bytes(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)} GB`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)} MB`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(0)} kB`;
  return `${n} B`;
}

// "2026-12-29" from an ISO timestamp, without going through local time zones.
export function isoDate(v: unknown): string | null {
  if (typeof v !== "string" || !v) return null;
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(v);
  return m ? m[1] : v;
}

export function isoMinute(v: unknown): string | null {
  if (typeof v !== "string" || !v) return null;
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/.exec(v);
  return m ? `${m[1]} ${m[2]} UTC` : v;
}

// "codes_with_medicare_amount" to "Codes with medicare amount".
const ACRONYMS = new Set(["cpt", "hcpcs", "mue", "ptp", "ncci", "cms", "utc", "clfs", "opps", "pfs", "mrf", "npi", "ccn", "dme", "hpt", "txt", "apc"]);

// Field names from the data files as readable labels: "codes_with_mue" to
// "Codes with MUE".
export function humanKey(key: string): string {
  const words = key
    .replace(/[_-]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .trim()
    .split(/\s+/)
    .map((w) => (ACRONYMS.has(w.toLowerCase()) ? w.toUpperCase() : w === "level2" ? "Level II" : w));
  const s = words.join(" ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}
