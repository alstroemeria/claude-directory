"use client";

import { useState } from "react";
import { BookOpen, Check, ChevronDown, Copy, ExternalLink } from "lucide-react";
import { CatalogIcon } from "@/components/ui/catalog-icon";
import { MarkdownBody } from "@/components/markdown";
import { BADGE_STYLES, type CatalogNode } from "@/lib/claude-catalog";
import { cn } from "@/lib/utils";

/** Inline markdown (code spans + links) with paragraph margins stripped. */
function InlineMd({ children, className }: { children: string; className?: string }) {
  return <MarkdownBody className={cn("[&_p]:my-0", className)}>{children}</MarkdownBody>;
}

function CatalogPills({ node }: { node: CatalogNode }) {
  const keys = [node.autogen ? ("autogen" as const) : null, node.badge ?? null].filter(
    (k): k is NonNullable<typeof k> => k !== null,
  );
  if (keys.length === 0) return null;
  return (
    <span className="flex shrink-0 gap-1">
      {keys.map((k) => (
        <span
          key={k}
          style={{ color: `var(${BADGE_STYLES[k].cssVar})` }}
          className="rounded border border-border bg-muted/40 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide"
        >
          {BADGE_STYLES[k].label}
        </span>
      ))}
    </span>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() =>
        navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        })
      }
      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-[#9c9a92] transition-colors hover:text-[#e8e6dc]"
    >
      {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

function ExampleBlock({ label, intro, code }: { label: string; intro?: string; code: string }) {
  return (
    <div>
      {intro && <InlineMd className="mb-2 text-sm text-muted-foreground">{intro}</InlineMd>}
      <div className="overflow-hidden rounded-lg border">
        <div className="flex items-center justify-between border-b bg-muted/50 px-3 py-1.5">
          <span className="font-mono text-[11px] font-semibold text-muted-foreground">{label}</span>
          <CopyButton text={code} />
        </div>
        <pre className="overflow-x-auto bg-[#1a1918] px-3.5 py-3 font-mono text-[12.5px] leading-relaxed text-[#e8e6dc]">
          {code}
        </pre>
      </div>
    </div>
  );
}

function WhenStrip({ children }: { children: string }) {
  return (
    <div
      className="rounded-md border px-3 py-2"
      style={{ background: "var(--cat-when-bg)", borderColor: "var(--cat-when-border)" }}
    >
      <div
        className="mb-0.5 text-[10px] font-bold uppercase tracking-wider opacity-70"
        style={{ color: "var(--cat-when)" }}
      >
        When it loads
      </div>
      <InlineMd className="text-sm font-medium [&_p]:text-[color:var(--cat-when)]">{children}</InlineMd>
    </div>
  );
}

/**
 * Full education render for one catalog node — shared by the ghost detail pane
 * and the expanded About strip. `headerless` omits the title/pills (the caller
 * already shows them).
 */
export function CatalogEducation({
  node,
  ghost = false,
  headerless = false,
}: {
  node: CatalogNode;
  ghost?: boolean;
  headerless?: boolean;
}) {
  return (
    <div className="space-y-4">
      {!headerless && (
        <div className="flex items-start gap-3">
          <span className="mt-0.5 shrink-0">
            <CatalogIcon icon={node.icon} color={node.color} size={26} ghost={ghost} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h2 className="text-lg font-semibold">{node.label}</h2>
              <CatalogPills node={node} />
            </div>
            {node.oneLiner && <p className="mt-0.5 text-sm text-muted-foreground">{node.oneLiner}</p>}
          </div>
        </div>
      )}

      {ghost && (
        <div className="rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground">
          Not present on your machine. This is what Claude Code would read here if you added it.
        </div>
      )}

      {node.when && <WhenStrip>{node.when}</WhenStrip>}

      {node.description && (
        <div className="text-sm leading-relaxed text-foreground/90">
          <MarkdownBody>{node.description}</MarkdownBody>
        </div>
      )}

      {node.contains && node.contains.length > 0 && (
        <div>
          <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
            Common keys
          </div>
          <ul className="space-y-1">
            {node.contains.map((item, i) => (
              <li key={i} className="flex gap-2 text-sm">
                <span className="mt-1.5 size-1 shrink-0 rounded-full bg-muted-foreground" />
                <InlineMd>{item}</InlineMd>
              </li>
            ))}
          </ul>
        </div>
      )}

      {node.tips && node.tips.length > 0 && (
        <div className="rounded-lg border bg-muted/40 px-3.5 py-3">
          <div
            className="mb-1.5 text-[11px] font-bold uppercase tracking-wider"
            style={{ color: "var(--cat-accent)" }}
          >
            Tips
          </div>
          <ul className="space-y-1">
            {node.tips.map((tip, i) => (
              <li key={i} className="flex gap-2 text-sm">
                <span
                  className="mt-1.5 size-1 shrink-0 rounded-full"
                  style={{ background: "var(--cat-accent)" }}
                />
                <InlineMd>{tip}</InlineMd>
              </li>
            ))}
          </ul>
        </div>
      )}

      {node.example && <ExampleBlock label={node.label} intro={node.exampleIntro} code={node.example} />}

      {node.docsLink && (
        <a
          href={node.docsLink}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors"
          style={{
            color: "var(--cat-accent)",
            borderColor: "color-mix(in srgb, var(--cat-accent) 30%, transparent)",
            background: "color-mix(in srgb, var(--cat-accent) 10%, transparent)",
          }}
        >
          View docs <ExternalLink className="size-3" />
        </a>
      )}
    </div>
  );
}

/** Full-pane ghost education: a catalog entry not present on disk. */
export function GhostView({ node, scopeLabel }: { node: CatalogNode; scopeLabel: string }) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 h-row-2 flex-col justify-center gap-0.5 px-4">
        <div className="flex items-center gap-2">
          <h1 className="truncate text-sm font-medium">{node.label}</h1>
          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">not present</span>
        </div>
        <p className="truncate font-mono text-[11px] text-muted-foreground/80">{scopeLabel}</p>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <CatalogEducation node={node} ghost />
      </div>
    </div>
  );
}

/**
 * Collapsible "About <name>" strip shown above a real file/dir's content when
 * it matches a catalog node — an upgrade of the plain hint strip. Collapsed by
 * default: one line (oneLiner + docs link); expands to the full education.
 */
export function AboutStrip({ node }: { node: CatalogNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="shrink-0 border-b bg-muted/20">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-2 px-4 py-2 text-left text-xs transition-colors hover:bg-muted/40"
      >
        <BookOpen className="size-3.5 shrink-0" style={{ color: "var(--cat-accent)" }} />
        <span className="shrink-0 font-medium text-foreground">About {node.label}</span>
        {node.oneLiner && (
          <span className="truncate text-muted-foreground">— {node.oneLiner}</span>
        )}
        <ChevronDown
          className={cn(
            "ml-auto size-3.5 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-180",
          )}
        />
      </button>
      {open && (
        <div className="border-t px-4 py-3">
          <CatalogEducation node={node} headerless />
        </div>
      )}
    </div>
  );
}
