"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const items = [
  { href: "/", label: "Overview", short: "Overview", icon: "home" },
  { href: "/browse", label: "Browse codes", short: "Browse", icon: "table" },
  { href: "/sources", label: "Sources", short: "Sources", icon: "stack" },
  { href: "/methodology", label: "Methodology", short: "Method", icon: "book" },
  { href: "/download", label: "Download", short: "Download", icon: "down" },
] as const;

function isCurrent(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  if (href === "/browse") return pathname.startsWith("/browse") || pathname.startsWith("/code");
  return pathname.startsWith(href);
}

function Icon({ name }: { name: (typeof items)[number]["icon"] }) {
  const common = { fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round", strokeLinejoin: "round" } as const;
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...common}>
      {name === "home" && <path d="M4 11.2 12 4l8 7.2V20h-5.2v-5.4H9.2V20H4z" />}
      {name === "table" && <path d="M4 5h16v14H4zM4 9.7h16M4 14.3h16M9.5 5v14" />}
      {name === "stack" && <path d="M12 4 4 8l8 4 8-4zM4 12l8 4 8-4M4 16l8 4 8-4" />}
      {name === "book" && <path d="M12 6.5C10.3 5.2 7.6 4.8 4 5v13.5c3.6-.2 6.3.2 8 1.5 1.7-1.3 4.4-1.7 8-1.5V5c-3.6-.2-6.3.2-8 1.5zM12 6.5V20" />}
      {name === "down" && <path d="M12 4v11.5M7 11l5 5 5-5M4.5 20h15" />}
    </svg>
  );
}

export function TopNav() {
  const pathname = usePathname() ?? "/";
  return (
    <nav className="nav" aria-label="Sections">
      {items.map((item) => (
        <Link key={item.href} href={item.href} aria-current={isCurrent(pathname, item.href) ? "page" : undefined}>
          {item.label}
        </Link>
      ))}
    </nav>
  );
}

export function TabBar() {
  const pathname = usePathname() ?? "/";
  return (
    <nav className="tabbar" aria-label="Sections">
      {items.map((item) => (
        <Link key={item.href} href={item.href} aria-current={isCurrent(pathname, item.href) ? "page" : undefined}>
          <Icon name={item.icon} />
          <span>{item.short}</span>
        </Link>
      ))}
    </nav>
  );
}
