// Markdown to HTML for METHODOLOGY.md and the trademark notice. The input is
// the repository's own text, rendered at build time.

import { Marked, type Tokens } from "marked";

export interface TocEntry {
  id: string;
  text: string;
  depth: number;
}

function slug(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/<[^>]+>/g, "")
      .replace(/&[a-z]+;/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "section"
  );
}

function plain(tokens: Tokens.Generic[] | undefined, fallback: string): string {
  if (!tokens) return fallback;
  return tokens.map((t) => ("tokens" in t && t.tokens ? plain(t.tokens as Tokens.Generic[], t.raw) : "text" in t ? String(t.text) : t.raw)).join("");
}

export function renderMarkdown(source: string): { title: string | null; html: string; toc: TocEntry[] } {
  const used = new Map<string, number>();
  const toc: TocEntry[] = [];
  let title: string | null = null;

  const marked = new Marked({ gfm: true });
  marked.use({
    renderer: {
      heading(token: Tokens.Heading) {
        const inner = this.parser.parseInline(token.tokens);
        const text = plain(token.tokens as Tokens.Generic[], token.text);
        if (token.depth === 1 && title === null) {
          // The first top-level heading becomes the page title.
          title = text;
          return "";
        }
        let id = slug(text);
        const seen = used.get(id) ?? 0;
        used.set(id, seen + 1);
        if (seen) id = `${id}-${seen + 1}`;
        if (token.depth <= 3) toc.push({ id, text, depth: token.depth });
        return `<h${token.depth} id="${id}">${inner}</h${token.depth}>\n`;
      },
    },
  });

  let html = marked.parse(source, { async: false }) as string;
  // Wide tables scroll inside their own box instead of pushing the page sideways.
  html = html.replace(/<table>/g, '<div class="table-scroll" tabindex="0"><table>').replace(/<\/table>/g, "</table></div>");
  html = html.replace(/<a href="(https?:\/\/[^"]+)"/g, '<a href="$1" rel="noopener"');
  return { title, html, toc };
}

export function renderInlineBlock(source: string): string {
  const marked = new Marked({ gfm: true });
  const html = marked.parse(source, { async: false }) as string;
  return html.replace(/<a href="(https?:\/\/[^"]+)"/g, '<a href="$1" rel="noopener"');
}
