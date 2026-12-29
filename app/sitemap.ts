import type { MetadataRoute } from "next";
import { getNames } from "@/lib/data";
import { site } from "@/site.config";

export const dynamic = "force-static";

export default function sitemap(): MetadataRoute.Sitemap {
  const pages = ["", "/browse", "/sources", "/methodology", "/download"].map((p) => ({ url: `${site.url}${p}` }));
  const codes = Object.values(getNames()).map(([slug]) => ({ url: `${site.url}/code/${slug}` }));
  return [...pages, ...codes];
}
