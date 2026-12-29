"use client";

// The full code table. The server sends the first rows so the page has content
// immediately; the complete compact index (/api/v1/index.json) is fetched once
// and then searched, filtered and sorted in memory. Only the rows near the
// viewport are in the DOM, so the page stays quick with tens of thousands of codes.

import Link from "next/link";
import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useWindowVirtualizer } from "@tanstack/react-virtual";
import type { IndexRow } from "@/lib/types";
import { int, usdTable } from "@/lib/format";

const COL = { code: 0, sys: 1, name: 2, cat: 3, medicare: 4, cash: 5, gross: 6, negotiated: 7, fair: 8, mue: 9, ptp: 10, slug: 11 } as const;

type SortKey = "code" | "name" | "cat" | "sys" | "medicare" | "cash" | "gross" | "negotiated" | "fair" | "mue" | "ptp";
type PriceFilter = "any" | "hospital" | "medicare" | "none";

const columns: { key: SortKey; label: string; full: string; cls: string; numeric: boolean }[] = [
  { key: "code", label: "Code", full: "Code", cls: "c-code", numeric: false },
  { key: "name", label: "Name", full: "Name", cls: "c-name", numeric: false },
  { key: "cat", label: "Category", full: "Category", cls: "c-cat", numeric: false },
  { key: "sys", label: "System", full: "Code system", cls: "c-sys", numeric: false },
  { key: "medicare", label: "Medicare", full: "Medicare amount", cls: "c-med r", numeric: true },
  { key: "cash", label: "Cash median", full: "Cash price, median", cls: "c-cash r", numeric: true },
  { key: "gross", label: "Gross median", full: "Gross charge, median", cls: "c-gross r", numeric: true },
  { key: "negotiated", label: "Negotiated median", full: "Negotiated rate, median", cls: "c-neg r", numeric: true },
  { key: "fair", label: "Fair typical", full: "Fair range, typical", cls: "c-fair r", numeric: true },
  { key: "mue", label: "MUE", full: "MUE unit limit", cls: "c-mue r", numeric: true },
  { key: "ptp", label: "NCCI pairs", full: "NCCI edit pairs", cls: "c-ptp r", numeric: true },
];

const collator = new Intl.Collator("en-US", { numeric: true, sensitivity: "base" });
let indexCache: IndexRow[] | null = null;

interface Props {
  initialRows: IndexRow[];
  total: number;
  categories: { name: string; count: number }[];
  systems: { name: string; count: number }[];
}

interface View {
  q: string;
  cat: string;
  sys: string;
  price: PriceFilter;
  sort: SortKey;
  desc: boolean;
}

const defaults: View = { q: "", cat: "", sys: "", price: "any", sort: "code", desc: false };

function readUrl(): View {
  const p = new URLSearchParams(window.location.search);
  const sort = p.get("sort") as SortKey | null;
  const price = p.get("price") as PriceFilter | null;
  return {
    q: p.get("q") ?? "",
    cat: p.get("category") ?? "",
    sys: p.get("system") ?? "",
    price: price && ["any", "hospital", "medicare", "none"].includes(price) ? price : "any",
    sort: sort && columns.some((c) => c.key === sort) ? sort : "code",
    desc: p.get("dir") === "desc",
  };
}

function writeUrl(v: View) {
  const p = new URLSearchParams();
  if (v.q) p.set("q", v.q);
  if (v.cat) p.set("category", v.cat);
  if (v.sys) p.set("system", v.sys);
  if (v.price !== "any") p.set("price", v.price);
  if (v.sort !== "code" || v.desc) {
    p.set("sort", v.sort);
    if (v.desc) p.set("dir", "desc");
  }
  const qs = p.toString();
  window.history.replaceState(window.history.state, "", qs ? `?${qs}` : window.location.pathname);
}

const money = (v: number | null) => usdTable(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function Cell({ value, label }: { value: string | null; label?: string }) {
  return (
    <>
      {label && <span className="m-label">{label}</span>}
      {value ?? (
        <span className="none">
          <span aria-hidden="true">·</span>
          <span className="sr-only">no data</span>
        </span>
      )}
    </>
  );
}

export function BrowseTable({ initialRows, total, categories, systems }: Props) {
  const [rows, setRows] = useState<IndexRow[]>(initialRows);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [view, setView] = useState<View>(defaults);
  const [rowHeight, setRowHeight] = useState(36);
  const [margin, setMargin] = useState(0);
  const bodyRef = useRef<HTMLDivElement>(null);
  const deferredQ = useDeferredValue(view.q);

  // Pick up filters from the address bar, and reuse the index if this tab already has it.
  useLayoutEffect(() => {
    setView(readUrl());
    if (indexCache) {
      setRows(indexCache);
      setLoaded(true);
    }
    setMounted(true);
  }, []);

  useEffect(() => {
    if (indexCache) return;
    let cancelled = false;
    fetch("/api/v1/index.json")
      .then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json() as Promise<{ rows: IndexRow[] }>;
      })
      .then((data) => {
        if (cancelled) return;
        indexCache = data.rows;
        setRows(data.rows);
        setLoaded(true);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 700px)");
    const apply = () => setRowHeight(mq.matches ? 92 : 36);
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);

  useEffect(() => {
    if (mounted) writeUrl(view);
  }, [view, mounted]);

  const haystack = useMemo(() => rows.map((r) => `${r[COL.code]} ${r[COL.name] ?? ""} ${r[COL.cat] ?? ""}`.toLowerCase()), [rows]);

  const visible = useMemo(() => {
    const tokens = deferredQ.toLowerCase().split(/\s+/).filter(Boolean);
    const out: IndexRow[] = [];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (view.cat && (r[COL.cat] ?? "Uncategorised") !== view.cat) continue;
      if (view.sys && (r[COL.sys] ?? "Unknown") !== view.sys) continue;
      if (view.price !== "any") {
        const hospital = isNum(r[COL.cash]) || isNum(r[COL.gross]) || isNum(r[COL.negotiated]);
        const medicare = isNum(r[COL.medicare]);
        if (view.price === "hospital" && !hospital) continue;
        if (view.price === "medicare" && !medicare) continue;
        if (view.price === "none" && (hospital || medicare)) continue;
      }
      if (tokens.length) {
        const h = haystack[i];
        let ok = true;
        for (const t of tokens) {
          if (!h.includes(t)) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
      }
      out.push(r);
    }
    const idx = COL[view.sort];
    const numeric = columns.find((c) => c.key === view.sort)?.numeric ?? false;
    const sign = view.desc ? -1 : 1;
    out.sort((a, b) => {
      const x = a[idx];
      const y = b[idx];
      // Rows without a value always sink to the bottom, whichever way the sort runs.
      if (x == null && y == null) return collator.compare(a[COL.code], b[COL.code]);
      if (x == null) return 1;
      if (y == null) return -1;
      const d = numeric ? (x as number) - (y as number) : collator.compare(String(x), String(y));
      return d !== 0 ? d * sign : collator.compare(a[COL.code], b[COL.code]);
    });
    return out;
  }, [rows, haystack, deferredQ, view.cat, view.sys, view.price, view.sort, view.desc]);

  useLayoutEffect(() => {
    const measure = () => {
      if (bodyRef.current) setMargin(bodyRef.current.getBoundingClientRect().top + window.scrollY);
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [mounted, visible.length, rowHeight]);

  const virtualizer = useWindowVirtualizer({
    count: visible.length,
    estimateSize: () => rowHeight,
    overscan: 14,
    scrollMargin: margin,
  });

  useEffect(() => {
    virtualizer.measure();
  }, [rowHeight, virtualizer]);

  const set = (patch: Partial<View>) => setView((v) => ({ ...v, ...patch }));
  const sortBy = (key: SortKey) =>
    setView((v) => {
      const numeric = columns.find((c) => c.key === key)?.numeric ?? false;
      return v.sort === key ? { ...v, desc: !v.desc } : { ...v, sort: key, desc: numeric };
    });
  const filtered = view.q !== "" || view.cat !== "" || view.sys !== "" || view.price !== "any";

  const renderRow = (r: IndexRow, index: number, style?: React.CSSProperties) => {
    const slug = r[COL.slug] ?? r[COL.code];
    return (
      <div key={slug} role="row" className={`grid-row${index % 2 ? " odd" : ""}`} style={style}>
        <div role="cell" className="c-code">
          <Link href={`/code/${encodeURIComponent(slug)}`} prefetch={false}>
            {r[COL.code]}
          </Link>
          <span className="m-name">{r[COL.name]}</span>
        </div>
        <div role="cell" className="c-name" title={r[COL.name] ?? undefined}>
          <Cell value={r[COL.name]} />
        </div>
        <div role="cell" className="c-cat" title={r[COL.cat] ?? undefined}>
          <Cell value={r[COL.cat]} />
        </div>
        <div role="cell" className="c-sys">
          <Cell value={r[COL.sys]} />
        </div>
        <div role="cell" className="c-med r">
          <Cell value={money(r[COL.medicare])} label="Medicare" />
        </div>
        <div role="cell" className="c-cash r">
          <Cell value={money(r[COL.cash])} label="Cash median" />
        </div>
        <div role="cell" className="c-gross r">
          <Cell value={money(r[COL.gross])} />
        </div>
        <div role="cell" className="c-neg r">
          <Cell value={money(r[COL.negotiated])} label="Negotiated median" />
        </div>
        <div role="cell" className="c-fair r">
          <Cell value={money(r[COL.fair])} />
        </div>
        <div role="cell" className="c-mue r">
          <Cell value={int(r[COL.mue])} />
        </div>
        <div role="cell" className="c-ptp r">
          <Cell value={int(r[COL.ptp])} />
        </div>
      </div>
    );
  };

  return (
    <div>
      <form className="filters" role="search" onSubmit={(e) => e.preventDefault()}>
        <div className="control search-field">
          <label htmlFor="q">Search by code or name</label>
          <input
            id="q"
            type="search"
            inputMode="search"
            autoComplete="off"
            spellCheck={false}
            placeholder="For example 99213 or metabolic panel"
            value={view.q}
            onChange={(e) => set({ q: e.target.value })}
          />
        </div>
        <div className="control">
          <label htmlFor="category">Category</label>
          <select id="category" value={view.cat} onChange={(e) => set({ cat: e.target.value })}>
            <option value="">All categories</option>
            {categories.map((c) => (
              <option key={c.name} value={c.name}>
                {c.name} ({int(c.count)})
              </option>
            ))}
          </select>
        </div>
        <div className="control">
          <label htmlFor="system">Code system</label>
          <select id="system" value={view.sys} onChange={(e) => set({ sys: e.target.value })}>
            <option value="">All code systems</option>
            {systems.map((s) => (
              <option key={s.name} value={s.name}>
                {s.name} ({int(s.count)})
              </option>
            ))}
          </select>
        </div>
        <div className="control">
          <label htmlFor="price">Price data</label>
          <select id="price" value={view.price} onChange={(e) => set({ price: e.target.value as PriceFilter })}>
            <option value="any">Any</option>
            <option value="hospital">Has hospital prices</option>
            <option value="medicare">Has a Medicare amount</option>
            <option value="none">No price data</option>
          </select>
        </div>
        <div className="control sort-field">
          <label htmlFor="sort">Sort by</label>
          <select
            id="sort"
            value={`${view.sort}:${view.desc ? "desc" : "asc"}`}
            onChange={(e) => {
              const [key, dir] = e.target.value.split(":");
              set({ sort: key as SortKey, desc: dir === "desc" });
            }}
          >
            {columns.flatMap((c) =>
              c.numeric
                ? [
                    <option key={`${c.key}:desc`} value={`${c.key}:desc`}>
                      {c.full}, high to low
                    </option>,
                    <option key={`${c.key}:asc`} value={`${c.key}:asc`}>
                      {c.full}, low to high
                    </option>,
                  ]
                : [
                    <option key={`${c.key}:asc`} value={`${c.key}:asc`}>
                      {c.full}, A to Z
                    </option>,
                    <option key={`${c.key}:desc`} value={`${c.key}:desc`}>
                      {c.full}, Z to A
                    </option>,
                  ],
            )}
          </select>
        </div>
      </form>

      <div className="result-line" aria-live="polite">
        <span>
          {failed ? (
            <>The full index did not load. Showing the first {int(rows.length)} codes. Reload the page to try again.</>
          ) : !loaded ? (
            <>Loading all {int(total)} codes</>
          ) : filtered ? (
            <>
              <strong>{int(visible.length)}</strong> of {int(rows.length)} codes match
            </>
          ) : (
            <>
              <strong>{int(rows.length)}</strong> codes
            </>
          )}
        </span>
        {filtered && (
          <button type="button" className="linkish" onClick={() => setView((v) => ({ ...defaults, sort: v.sort, desc: v.desc }))}>
            Clear filters
          </button>
        )}
      </div>

      <div className="grid-table" role="table" aria-label="Billing codes" aria-rowcount={visible.length + 1}>
        <div className="grid-head" role="row">
          {columns.map((c) => (
            <div
              key={c.key}
              role="columnheader"
              className={c.cls}
              aria-sort={view.sort === c.key ? (view.desc ? "descending" : "ascending") : "none"}
            >
              <button type="button" onClick={() => sortBy(c.key)} title={`Sort by ${c.full.toLowerCase()}`}>
                <span>{c.label}</span>
                <svg className="sort-mark" viewBox="0 0 8 12" aria-hidden="true">
                  <path d="M4 1.5 7.5 7h-7z" fill="currentColor" />
                </svg>
              </button>
            </div>
          ))}
        </div>

        {visible.length === 0 ? (
          <div className="empty">
            <h3>No codes match these filters</h3>
            <p>Check the code for typing errors, or clear the filters to see the whole table.</p>
          </div>
        ) : !mounted ? (
          <div className="grid-body is-static" role="rowgroup">
            {visible.slice(0, 40).map((r, i) => renderRow(r, i))}
          </div>
        ) : (
          <div className="grid-body" role="rowgroup" ref={bodyRef} style={{ height: virtualizer.getTotalSize() }}>
            {virtualizer.getVirtualItems().map((item) =>
              renderRow(visible[item.index], item.index, {
                height: rowHeight,
                transform: `translateY(${item.start - virtualizer.options.scrollMargin}px)`,
              }),
            )}
          </div>
        )}
      </div>
    </div>
  );
}
