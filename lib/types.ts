// Shape of one record in data/benchmark.json. Every value may be null, and the
// relationship and provenance arrays may hold plain strings or small objects.

export interface Distribution {
  n?: number | null;
  min?: number | null;
  p10?: number | null;
  p50?: number | null;
  p90?: number | null;
  max?: number | null;
}

export interface Medicare {
  amount?: number | null;
  basis?: string | null;
  source_id?: string | null;
  year?: number | string | null;
}

export interface Mue {
  practitioner?: number | null;
  outpatient_hospital?: number | null;
  dme?: number | null;
  adjudication_indicator?: string | number | null;
  source_id?: string | null;
}

export type Related = string | number | { code?: string; [key: string]: unknown };
export type ProvenanceEntry = string | { source_id?: string; source?: string; id?: string; field?: string; [key: string]: unknown };

export interface CodeRecord {
  code: string;
  code_system?: string | null;
  short_name?: string | null;
  category?: string | null;
  medicare?: Medicare | null;
  cash_price?: Distribution | null;
  gross_charge?: Distribution | null;
  negotiated?: Distribution | null;
  mue?: Mue | null;
  bundled_into?: Related[] | null;
  bundles?: Related[] | null;
  ptp_pair_count?: number | null;
  fair_low?: number | null;
  fair_typical?: number | null;
  fair_high?: number | null;
  fair_basis?: string | null;
  provenance?: ProvenanceEntry[] | null;
}

export interface Source {
  id: string;
  title?: string | null;
  publisher?: string | null;
  url?: string | null;
  retrieved_utc?: string | null;
  version_or_quarter?: string | null;
  sha256?: string | null;
  licence?: string | null;
  license?: string | null;
  landing_page?: string | null;
  file_name?: string | null;
  bytes?: number | string | null;
  // A file that belongs to a group names it here; the group entry lists its members.
  group?: string | null;
  members?: string[] | null;
  sha256_note?: string | null;
}

export interface Hospital {
  name?: string | null;
  city?: string | null;
  state?: string | null;
  ccn?: string | null;
  npi?: string | null;
  mrf_url?: string | null;
  retrieved_utc?: string | null;
  rows_used?: number | null;
  source_id?: string | null;
  sha256?: string | null;
  bytes?: number | null;
  listed_name?: string | null;
  mrf_last_updated_on?: string | null;
  codes_with_prices?: number | null;
  hospital_type?: string | null;
  ownership?: string | null;
}

// One row of /api/v1/index.json, in column order.
export type IndexRow = [
  code: string,
  codeSystem: string | null,
  shortName: string | null,
  category: string | null,
  medicare: number | null,
  cashP50: number | null,
  grossP50: number | null,
  negotiatedP50: number | null,
  fairTypical: number | null,
  mue: number | null,
  ptpPairs: number | null,
  slug: string | null,
];

export interface FileInfo {
  bytes: number;
  sha256: string;
}

export interface Meta {
  isFixture: boolean;
  inputDir: string;
  counts: {
    codes: number;
    with_medicare_amount: number;
    with_cash_price: number;
    with_gross_charge: number;
    with_negotiated_rate: number;
    with_any_hospital_price: number;
    with_mue: number;
    with_ncci_relationship: number;
    with_fair_range: number;
  };
  categories: { name: string; count: number }[];
  systems: { name: string; count: number }[];
  sourcesCount: number;
  hospitalsCount: number;
  retrievedFirst: string | null;
  retrievedLast: string | null;
  specimen: string | null;
  prerender: string[];
  notice: string | null;
  noticeFrom: string | null;
  files: { json: FileInfo; csv: FileInfo; ts: FileInfo & { name: string; shipped: boolean }; index: FileInfo };
  extras: (FileInfo & { name: string })[];
  firstRows: IndexRow[];
}
