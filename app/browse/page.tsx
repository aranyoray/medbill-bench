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
          Amounts are US dollars; medians are across the sampled hospital files. HCPCS Level II codes carry the short
          description CMS publishes. CPT codes are listed by number alone, because CPT descriptors are copyright of the American
          Medical Association.
        </p>
      </div>
      <BrowseTable initialRows={meta.firstRows} total={meta.counts.codes} categories={meta.categories} systems={meta.systems} />
    </div>
  );
}
