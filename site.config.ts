// Facts about the project that are not in the data files. Edit here; every
// page and the README-style blocks on the site read from this one object.

export const site = {
  name: "MedBill Bench",
  version: "1.0",
  year: 2026,
  url: "https://medbill-bench.vercel.app",
  repoUrl: "https://github.com/aranyoray/medbill-bench",
  // Set to the paper's URL (DOI or IEEE Xplore page) once it is public.
  paperUrl: null as string | null,
  citationKey: "medbillbench2026",
  citationAuthor: "{MedBill Bench contributors}",
  citationTitle:
    "MedBill Bench: An Open Benchmark of US Medical Billing Codes Compiled from Public CMS Files",
  codeLicence: "MIT",
  dataLicence: "CC BY 4.0",
  dataLicenceUrl: "https://creativecommons.org/licenses/by/4.0/",
};

// Used only when the data pipeline has not supplied its own notice.
export const defaultNotice =
  "CPT is a registered trademark of the American Medical Association (AMA). CPT codes and descriptors are copyright of the AMA, all rights reserved. MedBill Bench lists codes as they appear in public CMS files and labels them with its own short working names. It does not reproduce CPT long descriptors. Anyone who needs the full CPT descriptors must obtain them under licence from the AMA.";
