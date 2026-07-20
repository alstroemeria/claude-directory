import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";
import { Sidebar } from "@/components/sidebar";

const description =
  "Explore your Claude Code home (~/.claude) — a local, read-only, educational dashboard for sessions, transcripts, agents, skills, hooks, commands, memory, todos, plans, and history, with an explain mode aligned to Anthropic's official .claude directory docs. Unofficial; not affiliated with Anthropic.";

export const metadata: Metadata = {
  title: {
    default: "claude-directory docs",
    template: "%s · claude-directory docs",
  },
  description,
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="antialiased">
        <header className="sticky top-0 z-50 border-b border-[var(--border)] bg-[var(--background)]/90 backdrop-blur-sm">
          <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-6">
            <Link href="/" className="font-mono text-sm font-semibold tracking-tight">
              claude-directory
              <span className="ml-1.5 font-sans font-normal text-[var(--muted-foreground)]">
                docs
              </span>
            </Link>
            <nav className="flex items-center gap-4 text-sm text-[var(--muted-foreground)]">
              <a
                href="https://github.com/alstroemeria/claude-directory"
                target="_blank"
                rel="noopener noreferrer"
                className="transition-colors hover:text-[var(--foreground)]"
              >
                GitHub
              </a>
              <a
                href="https://www.npmjs.com/package/@alstroemeria/claude-directory"
                target="_blank"
                rel="noopener noreferrer"
                className="transition-colors hover:text-[var(--foreground)]"
              >
                npm
              </a>
            </nav>
          </div>
        </header>

        <div className="mx-auto flex max-w-5xl gap-16 px-6 py-8 lg:py-12">
          <aside className="sticky top-28 hidden h-[calc(100vh-7rem)] w-48 shrink-0 overflow-y-auto lg:block">
            <Sidebar />
          </aside>
          <main className="min-w-0 max-w-2xl flex-1 pb-20">
            <article className="prose">{children}</article>
          </main>
        </div>
      </body>
    </html>
  );
}
