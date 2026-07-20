"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

type NavItem = { name: string; href: string };
type NavSection = { title: string; items: NavItem[] };

const navigation: NavSection[] = [
  {
    title: "Getting started",
    items: [
      { name: "Overview", href: "/" },
      { name: "Quick start", href: "/quick-start" },
      { name: "Installation", href: "/installation" },
    ],
  },
  {
    title: "Guide",
    items: [
      { name: "Explain mode", href: "/explain-mode" },
      { name: "CLI reference", href: "/cli-reference" },
      { name: "Configuration", href: "/configuration" },
    ],
  },
  {
    title: "About",
    items: [{ name: "Privacy & security", href: "/privacy-security" }],
  },
];

export function Sidebar() {
  const pathname = usePathname();

  return (
    <nav className="space-y-6 pb-8">
      {navigation.map((section) => (
        <div key={section.title}>
          <h4 className="mb-2 text-xs font-medium uppercase tracking-wider text-[var(--muted-foreground)]">
            {section.title}
          </h4>
          <ul className="space-y-1">
            {section.items.map((item) => {
              const isActive = pathname === item.href;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={isActive ? "page" : undefined}
                    className={
                      "block py-1 text-sm transition-colors " +
                      (isActive
                        ? "font-medium text-[var(--foreground)]"
                        : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]")
                    }
                  >
                    {item.name}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}
