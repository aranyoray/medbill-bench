import type { Metadata } from "next";
import { getMethodology } from "@/lib/data";
import { renderMarkdown } from "@/lib/markdown";
import { site } from "@/site.config";

export const metadata: Metadata = {
  title: "Methodology",
  description: "How MedBill Bench is compiled: which CMS files are read, how prices are summarised, and how each derived value is computed.",
};

export default function MethodologyPage() {
  const { title, html, toc } = renderMarkdown(getMethodology());
  const sections = toc.filter((t) => t.depth <= 3);
  return (
    <div className="wrap">
      <div className="page-head">
        <h1>{title ?? "Methodology"}</h1>
        <p>
          This page renders <a href={`${site.repoUrl}/blob/main/METHODOLOGY.md`}>METHODOLOGY.md</a> from the repository, so the text
          here and the text shipped with the data are the same file.
        </p>
      </div>
      <div className="doc">
        {sections.length > 1 ? (
          <nav className="toc" aria-label="On this page">
            <h2>On this page</h2>
            <ol>
              {sections.map((t) => (
                <li key={t.id} className={`d${t.depth}`}>
                  <a href={`#${t.id}`}>{t.text}</a>
                </li>
              ))}
            </ol>
          </nav>
        ) : (
          <div />
        )}
        <article className="prose" dangerouslySetInnerHTML={{ __html: html }} />
      </div>
    </div>
  );
}
