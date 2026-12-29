import type { Metadata } from "next";
import { getMeta } from "@/lib/data";
import { int } from "@/lib/format";
import { BrowseTable } from "./BrowseTable";

export const metadata: Metadata = {
  title: "Browse codes",
  description: "Search, filter and sort every billing code in MedBill Bench.",
};

export default function BrowsePage() {
  const meta = getMeta();
  return (
    <div className="wrap">
      <div className="page-head">
        <h1>Browse codes</h1>
        <p>
          All {int(meta.counts.codes)} codes in the benchmark. Search by code or name, filter, and select a column heading to sort.
          Amounts are US dollars; medians are across the sampled hospital files. A code has a name only where the public source
          files give one, so most CPT codes are listed by number alone.
        </p>
      </div>
      <BrowseTable initialRows={meta.firstRows} total={meta.counts.codes} categories={meta.categories} systems={meta.systems} />
    </div>
  );
}
