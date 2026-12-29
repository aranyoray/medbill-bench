import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { Public_Sans, STIX_Two_Text } from "next/font/google";
import { TabBar, TopNav } from "@/components/Nav";
import { ThemeToggle } from "@/components/ThemeToggle";
import { getMeta } from "@/lib/data";
import { renderInlineBlock } from "@/lib/markdown";
import { defaultNotice, noticeBody, site } from "@/site.config";
import "./globals.css";

const serif = STIX_Two_Text({ subsets: ["latin"], style: ["normal", "italic"], variable: "--font-serif", display: "swap" });
const sans = Public_Sans({ subsets: ["latin"], variable: "--font-sans", display: "swap" });

const description =
  "An open benchmark of US medical billing codes: Medicare reference amounts, hospital price distributions, unit limits and bundling relationships, compiled from public CMS files.";

export const metadata: Metadata = {
  metadataBase: new URL(site.url),
  title: { default: `${site.name}: open benchmark of US medical billing codes`, template: `%s | ${site.name}` },
  description,
  openGraph: { title: site.name, description, type: "website", url: site.url, siteName: site.name },
  twitter: { card: "summary", title: site.name, description },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#121815" },
  ],
};

// Applies a saved theme before first paint so the page does not flash.
const themeScript = `(function(){try{var t=localStorage.getItem("mb-theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}})()`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const meta = getMeta();
  const noticeHtml = renderInlineBlock(noticeBody(meta.notice ?? defaultNotice));
  return (
    <html lang="en" className={`${serif.variable} ${sans.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        <a className="skip" href="#main">
          Skip to content
        </a>
        <header className="site-header">
          <div className="wrap">
            <Link href="/" className="wordmark">
              {site.name}
            </Link>
            <TopNav />
            <div className="header-tools">
              {site.paperUrl && (
                <a className="header-link" href={site.paperUrl}>
                  Paper
                </a>
              )}
              <a className="header-link" href={site.repoUrl}>
                GitHub
              </a>
              <ThemeToggle />
            </div>
          </div>
        </header>
        {meta.isFixture && (
          <div className="flag" role="note">
            <div className="wrap">
              <strong>Fixture build.</strong> The real dataset has not been loaded into this build. Every record shown is a placeholder
              for interface development, and none of the numbers are results.
            </div>
          </div>
        )}
        <main id="main">{children}</main>
        <footer className="site-footer">
          <div className="wrap">
            <div>
              <h2>CPT trademark and licensing notice</h2>
              <div className="footer-notice" dangerouslySetInnerHTML={{ __html: noticeHtml }} />
            </div>
            <div>
              <h2>About this site</h2>
              <p>
                {site.name} is compiled from public files published by the Centers for Medicare &amp; Medicaid Services and from
                hospital price transparency files. It is an independent research artifact and is not affiliated with or endorsed by
                CMS or the AMA. It is not billing, legal or medical advice.
              </p>
              <p>
                Data and documentation: {site.dataLicence}. Code: {site.codeLicence}. Version {site.version}.
              </p>
              <ul className="footer-links">
                <li>
                  <a href={site.repoUrl}>Repository</a>
                </li>
                <li>
                  <Link href="/#cite">How to cite</Link>
                </li>
                <li>
                  <Link href="/#api">API</Link>
                </li>
                <li>
                  <Link href="/sources">Sources</Link>
                </li>
                <li>
                  <Link href="/download">Download</Link>
                </li>
              </ul>
            </div>
          </div>
        </footer>
        <TabBar />
      </body>
    </html>
  );
}
