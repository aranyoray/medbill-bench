// Small helpers that turn a record into what the chart and tables draw.

import type { RangeRow } from "@/components/RangeChart";
import type { CodeRecord, Distribution } from "./types";
import { isNum } from "./format";

export const distributionLabels = [
  ["gross_charge", "Gross charge"],
  ["cash_price", "Cash price"],
  ["negotiated", "Negotiated rate"],
] as const;

export function hasDistribution(d: Distribution | null | undefined): d is Distribution {
  return !!d && [d.min, d.p10, d.p50, d.p90, d.max].some(isNum);
}

export function chartRows(r: CodeRecord): RangeRow[] {
  const rows: RangeRow[] = distributionLabels.map(([key, label]) => {
    const d = r[key];
    return {
      key,
      label,
      kind: "distribution" as const,
      n: d?.n ?? null,
      min: d?.min ?? null,
      p10: d?.p10 ?? null,
      p50: d?.p50 ?? null,
      p90: d?.p90 ?? null,
      max: d?.max ?? null,
    };
  });
  if (isNum(r.fair_low) || isNum(r.fair_typical) || isNum(r.fair_high)) {
    rows.push({ key: "fair", label: "Fair range", kind: "range", p10: r.fair_low ?? null, p50: r.fair_typical ?? null, p90: r.fair_high ?? null });
  }
  return rows;
}

export function hasAnyPrice(r: CodeRecord): boolean {
  return distributionLabels.some(([key]) => hasDistribution(r[key])) || isNum(r.fair_typical) || isNum(r.medicare?.amount);
}
