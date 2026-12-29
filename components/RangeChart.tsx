"use client";

// Price ranges on one shared dollar axis. Each row is drawn from five summary
// numbers: a thin line from minimum to maximum, a bar from the 10th to the 90th
// percentile, and a dot at the median. A dashed line marks the Medicare
// reference amount. Positions are percentages, so the chart is plain HTML that
// renders on the server and reflows without measuring.

import { useMemo, useState } from "react";
import { int, isNum, usd, usdTable, usdTick } from "@/lib/format";

export interface RangeRow {
  key: string;
  label: string;
  // "distribution" rows are observed prices; "range" rows are derived (low, typical, high).
  kind: "distribution" | "range";
  n?: number | null;
  min?: number | null;
  p10?: number | null;
  p50?: number | null;
  p90?: number | null;
  max?: number | null;
}

interface Props {
  rows: RangeRow[];
  reference?: { label: string; value: number } | null;
  title: string;
}

type Scale = "linear" | "log";

function niceStep(raw: number): number {
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / pow;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * pow;
}

function linearTicks(max: number): number[] {
  const step = niceStep(max / 4);
  const top = Math.ceil(max / step - 1e-9) * step;
  const out: number[] = [];
  for (let v = 0; v <= top + step / 2; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

function logTicks(min: number, max: number): number[] {
  const steps: number[] = [];
  for (let e = Math.floor(Math.log10(min)) - 1; e <= Math.ceil(Math.log10(max)) + 1; e++) {
    for (const m of [1, 2, 5]) steps.push(m * Math.pow(10, e));
  }
  let lo = 0;
  let hi = steps.length - 1;
  for (let i = 0; i < steps.length; i++) if (steps[i] <= min * 1.0000001) lo = i;
  for (let i = steps.length - 1; i >= 0; i--) if (steps[i] >= max * 0.9999999) hi = i;
  let ticks = steps.slice(lo, hi + 1);
  if (ticks.length > 7) {
    // Too many 1, 2, 5 steps: keep whole powers of ten plus both ends.
    const first = ticks[0];
    const last = ticks[ticks.length - 1];
    ticks = ticks.filter((t) => t === first || t === last || Math.abs(Math.log10(t) - Math.round(Math.log10(t))) < 1e-9);
  }
  return ticks;
}

export function RangeChart({ rows, reference, title }: Props) {
  const values = useMemo(() => {
    const all: number[] = [];
    for (const r of rows) for (const v of [r.min, r.p10, r.p50, r.p90, r.max]) if (isNum(v)) all.push(v);
    if (reference && isNum(reference.value)) all.push(reference.value);
    return all;
  }, [rows, reference]);

  const max = values.length ? Math.max(...values) : 0;
  const positive = values.filter((v) => v > 0);
  const minPositive = positive.length ? Math.min(...positive) : 0;
  const canLog = minPositive > 0 && max / minPositive > 3;
  const [choice, setChoice] = useState<Scale | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const scale: Scale = canLog ? (choice ?? (max / minPositive > 40 ? "log" : "linear")) : "linear";

  if (!values.length || max <= 0) return null;

  const ticks = scale === "log" ? logTicks(minPositive, max) : linearTicks(max);
  const lo = ticks[0];
  const hi = ticks[ticks.length - 1];
  const pos = (v: number): number => {
    const t = scale === "log" ? (Math.log10(Math.max(v, lo)) - Math.log10(lo)) / (Math.log10(hi) - Math.log10(lo)) : (v - lo) / (hi - lo);
    return Math.min(100, Math.max(0, t * 100));
  };

  const refPos = reference ? pos(reference.value) : null;

  // Labels dropped when the plot is narrow. A log axis keeps every second
  // tick counting back from the top one; a linear axis keeps both ends and
  // an exact midpoint.
  // A log axis can start on a step that sits close to the next decade, such
  // as $5 beside $10. Working from the right, a label that would land within
  // 12% of the plot width of the label kept after it is left out; its
  // gridline stays.
  const crowded = new Set<number>();
  let keptAt = 100;
  for (let i = ticks.length - 2; i >= 0; i--) {
    const at = pos(ticks[i]);
    if (keptAt - at < 12) crowded.add(i);
    else keptAt = at;
  }

  const minorTick = (i: number): boolean => {
    const last = ticks.length - 1;
    if (scale === "log") return (last - i) % 2 === 1;
    return !(i === 0 || i === last || (ticks.length % 2 === 1 && i === last / 2));
  };

  return (
    <div className="chart" role="group" aria-label={title}>
      <div className="chart-tools">
        <span>US dollars, {scale === "log" ? "log scale" : "linear scale"}</span>
        {canLog && (
          <span className="segmented" role="group" aria-label="Axis scale">
            <button type="button" aria-pressed={scale === "linear"} onClick={() => setChoice("linear")}>
              Linear
            </button>
            <button type="button" aria-pressed={scale === "log"} onClick={() => setChoice("log")}>
              Log
            </button>
          </span>
        )}
      </div>

      {reference && refPos !== null && (
        <div className="chart-grid" aria-hidden="true">
          <span />
          <div className="ref-label-row">
            <span
              className="ref-label"
              style={refPos > 55 ? { right: `${100 - refPos}%`, paddingRight: 6 } : { left: `${refPos}%`, paddingLeft: 6 }}
            >
              {reference.label} <b>{usdTable(reference.value)}</b>
            </span>
          </div>
          <span />
        </div>
      )}

      <div className="chart-grid">
        {rows.map((r) => {
          const has = [r.min, r.p10, r.p50, r.p90, r.max].some(isNum);
          const lowName = r.kind === "range" ? "Low" : "10th percentile";
          const midName = r.kind === "range" ? "Typical" : "Median";
          const highName = r.kind === "range" ? "High" : "90th percentile";
          const parts = [
            isNum(r.p50) ? `${midName.toLowerCase()} ${usd(r.p50)}` : null,
            isNum(r.p10) && isNum(r.p90) ? `${lowName.toLowerCase()} ${usd(r.p10)}, ${highName.toLowerCase()} ${usd(r.p90)}` : null,
            isNum(r.min) && isNum(r.max) ? `minimum ${usd(r.min)}, maximum ${usd(r.max)}` : null,
            isNum(r.n) ? `${int(r.n)} ${r.n === 1 ? "hospital" : "hospitals"}` : null,
          ].filter(Boolean);
          const anchor = isNum(r.p50) ? pos(r.p50) : isNum(r.p10) ? pos(r.p10) : 50;
          const tipStyle = anchor < 30 ? { left: 0 } : anchor > 70 ? { right: 0 } : { left: `${anchor}%`, transform: "translateX(-50%)" };
          const isActive = active === r.key;
          return (
            <div className="chart-row" key={r.key}>
              <div className="chart-label">
                {r.label}
                {isNum(r.n) && (
                  <small>
                    {int(r.n)} {r.n === 1 ? "hospital" : "hospitals"}
                  </small>
                )}
              </div>
              <div
                className={`track${r.kind === "range" ? " derived" : ""}${isActive ? " is-active" : ""}`}
                tabIndex={has ? 0 : undefined}
                role={has ? "img" : undefined}
                aria-label={has ? `${r.label}: ${parts.join("; ")}` : undefined}
                onPointerEnter={() => has && setActive(r.key)}
                onPointerLeave={() => setActive((k) => (k === r.key ? null : k))}
                onFocus={() => has && setActive(r.key)}
                onBlur={() => setActive((k) => (k === r.key ? null : k))}
              >
                {ticks.map((t, i) => (
                  <span key={t} className={`gridline${i === 0 ? " base" : ""}`} style={{ left: `${pos(t)}%` }} />
                ))}
                {refPos !== null && <span className="refline" style={{ left: `${refPos}%` }} />}
                {!has && <span className="empty-row">No data</span>}
                {isNum(r.min) && isNum(r.max) && (
                  <span className="whisker" style={{ left: `${pos(r.min)}%`, width: `${Math.max(0, pos(r.max) - pos(r.min))}%` }} />
                )}
                {isNum(r.p10) && isNum(r.p90) && (
                  <span className="box" style={{ left: `${pos(r.p10)}%`, width: `${Math.max(0, pos(r.p90) - pos(r.p10))}%` }} />
                )}
                {isNum(r.p50) && <span className="median" style={{ left: `${pos(r.p50)}%` }} />}
                {isActive && has && (
                  <div className="tip" style={tipStyle} role="presentation">
                    <div className="tip-title">{r.label}</div>
                    <dl>
                      {isNum(r.max) && (
                        <>
                          <dt>Maximum</dt>
                          <dd>{usd(r.max)}</dd>
                        </>
                      )}
                      {isNum(r.p90) && (
                        <>
                          <dt>{highName}</dt>
                          <dd>{usd(r.p90)}</dd>
                        </>
                      )}
                      {isNum(r.p50) && (
                        <>
                          <dt>{midName}</dt>
                          <dd>{usd(r.p50)}</dd>
                        </>
                      )}
                      {isNum(r.p10) && (
                        <>
                          <dt>{lowName}</dt>
                          <dd>{usd(r.p10)}</dd>
                        </>
                      )}
                      {isNum(r.min) && (
                        <>
                          <dt>Minimum</dt>
                          <dd>{usd(r.min)}</dd>
                        </>
                      )}
                      {isNum(r.n) && (
                        <>
                          <dt>Hospitals</dt>
                          <dd>{int(r.n)}</dd>
                        </>
                      )}
                    </dl>
                  </div>
                )}
              </div>
              <div className="chart-value">
                {isNum(r.p50) ? (
                  <>
                    {usdTable(r.p50)} <small>{r.kind === "range" ? "typical" : "median"}</small>
                  </>
                ) : (
                  <small>no median</small>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div className="chart-grid" aria-hidden="true">
        <span />
        <div className="axis">
          {ticks.map((t, i) => (
            <span
              key={t}
              className={`tick${i === 0 ? " first" : i === ticks.length - 1 ? " last" : ""}${minorTick(i) ? " minor" : ""}${crowded.has(i) ? " crowded" : ""}`}
              style={{ left: `${pos(t)}%` }}
            >
              {usdTick(t)}
            </span>
          ))}
        </div>
        <span />
      </div>

      <ul className="chart-key" aria-label="How to read the chart">
        <li>
          <span className="key-glyph k-whisker" />
          Minimum to maximum
        </li>
        <li>
          <span className="key-glyph k-box" />
          10th to 90th percentile
        </li>
        <li>
          <span className="key-glyph k-median" />
          Median
        </li>
        {rows.some((r) => r.kind === "range") && (
          <li>
            <span className="key-glyph k-derived" />
            Derived range, low to high
          </li>
        )}
        {reference && (
          <li>
            <span className="key-glyph k-ref" />
            {reference.label}
          </li>
        )}
      </ul>
    </div>
  );
}
