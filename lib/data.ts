// Server-side readers for the lookup files that scripts/prepare-data.mjs
// writes into generated/. Pages call these while rendering; nothing here runs
// in the browser.

import fs from "node:fs";
import path from "node:path";
import type { CodeRecord, Hospital, Meta, Related, Source } from "./types";

const GEN = path.join(process.cwd(), "generated");
const cache = new Map<string, unknown>();

function read<T>(file: string, fallback: T): T {
  if (cache.has(file)) return cache.get(file) as T;
  let value = fallback;
  try {
    value = JSON.parse(fs.readFileSync(path.join(GEN, file), "utf8")) as T;
  } catch {
    // A missing file means the code or shard does not exist.
  }
  cache.set(file, value);
  return value;
}

export function getMeta(): Meta {
  const meta = read<Meta | null>("meta.json", null);
  if (!meta) throw new Error("generated/meta.json is missing. Run `npm run prepare-data` first.");
  return meta;
}

export const getSources = () => read<Source[]>("sources.json", []);
export const getHospitals = () => read<Hospital[]>("hospitals.json", []);
export const getStats = () => read<Record<string, unknown>>("stats.json", {});
export const getNames = () => read<Record<string, [slug: string, name: string]>>("names.json", {});

export function getMethodology(): string {
  try {
    return fs.readFileSync(path.join(GEN, "methodology.md"), "utf8");
  } catch {
    return "# Methodology\n";
  }
}

export function getRecord(slug: string): { slug: string; record: CodeRecord } | null {
  const clean = slug.trim();
  if (!clean || clean.length > 64 || /[^A-Za-z0-9._-]/.test(clean)) return null;
  const key = clean.slice(0, 3).toUpperCase().replace(/[^A-Z0-9]/g, "_");
  const shard = read<Record<string, { slug: string; record: CodeRecord }>>(`shards/${key}.json`, {});
  return shard[clean.toUpperCase()] ?? null;
}

export function relatedCode(entry: Related): string {
  if (typeof entry === "string" || typeof entry === "number") return String(entry);
  return entry && typeof entry === "object" && entry.code != null ? String(entry.code) : "";
}

export function sourceById(id: string | null | undefined): Source | undefined {
  if (!id) return undefined;
  return getSources().find((s) => s.id === id);
}
