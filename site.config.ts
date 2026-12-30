// Facts about the project that are not in the data files. Edit here; every
// page and the README-style blocks on the site read from this one object.

export const site = {
  name: "MedBill Bench",
  version: "1.0",
  year: 2026,
  url: "https://medbill-bench.vercel.app",
  repoUrl: "https://github.com/nigamanvesha/medbill-bench",
  // Set to the paper's URL (DOI or IEEE Xplore page) once it is public.
  paperUrl: null as string | null,
  citationKey: "medbillbench2026",
  // BibTeX form, then the form printed in the plain citation.
  citationAuthor: "Nigam, Anvesha and Taneja, Vittesh and Kumar, Shreyas",
  citationAuthorPlain: "A. Nigam, V. Taneja, and S. Kumar",
  citationTitle:
    "MedBill Bench: An Open Benchmark of US Medical Billing Codes Compiled from Public CMS Files",
  codeLicence: "MIT",
  dataLicence: "CC0 1.0",
  dataLicenceUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
};

// Used only when the data pipeline has not supplied its own notice.
export const defaultNotice =
  "CPT is a registered trademark of the American Medical Association. CPT codes, descriptions and other data are copyright American Medical Association. All rights reserved. This dataset includes CPT code numbers as identifiers only. It includes no CPT descriptors of any kind. Users who need CPT descriptors must license them from the American Medical Association.";

// Paragraphs of the pipeline's notice, without any title lines that come
// before the first paragraph about rights.
export function noticeBody(notice: string): string {
  const paragraphs = notice.split(/\n\s*\n/);
  const first = paragraphs.findIndex((p) => /CPT|AMA|licen[cs]e|copyright|trademark/i.test(p));
  return paragraphs.slice(first === -1 ? 0 : first).join("\n\n");
}
