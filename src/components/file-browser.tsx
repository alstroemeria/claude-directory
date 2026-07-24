"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronLeft, PanelLeftClose } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { useIsMobile } from "@/hooks/use-is-mobile";
import { cn } from "@/lib/utils";

export type FileBrowserItem = {
  id: string;
  title: ReactNode;
  subtitle?: ReactNode;
  meta?: ReactNode;
  searchText?: string;
};

function nodeToText(node: ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(nodeToText).join(" ");
  if (typeof node === "object" && "props" in node) {
    return nodeToText((node as { props: { children?: ReactNode } }).props.children);
  }
  return "";
}

export function SidebarHeader({
  label,
  count,
  filter,
  onFilterChange,
  filterPlaceholder,
  onToggleCollapse,
}: {
  label: string;
  count?: number;
  filter?: string;
  onFilterChange?: (v: string) => void;
  filterPlaceholder?: string;
  onToggleCollapse?: () => void;
}) {
  const showFilter = onFilterChange !== undefined;
  return (
    <>
      <div className="flex shrink-0 h-row items-center gap-2 px-3">
        <span className="text-xs text-muted-foreground shrink-0">{label}</span>
        {showFilter && (
          <input
            type="text"
            value={filter ?? ""}
            onChange={(e) => onFilterChange?.(e.target.value)}
            placeholder={filterPlaceholder ?? "filter…"}
            className="flex-1 min-w-0 bg-transparent text-xs outline-none placeholder:text-muted-foreground/60"
          />
        )}
        {count !== undefined && (
          <Badge
            variant="secondary"
            size="sm"
            className={cn("tabular-nums shrink-0", !showFilter && "ml-auto")}
          >
            {count}
          </Badge>
        )}
        {onToggleCollapse && (
          <button
            type="button"
            onClick={onToggleCollapse}
            title="Collapse"
            className={cn(
              "shrink-0 rounded p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
              count === undefined && !showFilter && "ml-auto",
            )}
          >
            <PanelLeftClose className="size-3.5" />
          </button>
        )}
      </div>
      <Separator />
    </>
  );
}

export function ListButton({
  selected,
  onClick,
  children,
}: {
  selected: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "w-full text-left px-3 py-2.5 md:py-1.5 text-xs transition-colors",
        selected
          ? "bg-muted text-foreground"
          : "text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

/**
 * Phone-width breadcrumb strip: a back button on the left, optional actions on
 * the right. Used wherever a desktop multi-column layout collapses into a
 * one-column-at-a-time drill-down.
 */
export function MobileBackBar({
  label,
  onBack,
  children,
}: {
  label: ReactNode;
  onBack: () => void;
  children?: ReactNode;
}) {
  return (
    <>
      <div className="flex h-row shrink-0 items-center gap-1 pr-3">
        <button
          type="button"
          onClick={onBack}
          className="flex h-full min-w-0 items-center gap-1 px-2 text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          <ChevronLeft className="size-4 shrink-0" />
          <span className="truncate">{label}</span>
        </button>
        {children && (
          <div className="ml-auto flex min-w-0 shrink-0 items-center gap-1.5">{children}</div>
        )}
      </div>
      <Separator />
    </>
  );
}

export function Toggle({
  active,
  onClick,
  children,
  disabled,
  title,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={cn(
        "rounded px-1.5 py-0.5 text-[10px] transition-colors",
        active
          ? "bg-muted text-foreground"
          : "text-muted-foreground hover:text-foreground",
        disabled && "opacity-50 cursor-not-allowed",
      )}
    >
      {children}
    </button>
  );
}

/**
 * Desktop: fixed-width list rail beside a detail pane. Phone: the list fills
 * the screen and any button tap inside it (every button in the rail is a
 * selection) flips to the detail pane, with a back bar to return.
 */
export function MasterDetail({
  backLabel,
  asideWidth = "w-72",
  aside,
  detail,
}: {
  backLabel: string;
  asideWidth?: string;
  aside: ReactNode;
  detail: ReactNode;
}) {
  const isMobile = useIsMobile();
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);
  const detailPane = (
    <section className="flex-1 min-w-0 min-h-0 flex flex-col">{detail}</section>
  );
  if (isMobile) {
    return (
      <div className="flex h-full min-h-0 w-full flex-col">
        {mobileDetailOpen ? (
          <>
            <MobileBackBar label={backLabel} onBack={() => setMobileDetailOpen(false)} />
            {detailPane}
          </>
        ) : (
          <aside
            className="w-full flex-1 flex flex-col min-h-0"
            // Bubble phase, so the tapped ListButton commits its selection
            // before this flips the pane away and unmounts it.
            onClick={(e) => {
              if ((e.target as HTMLElement).closest("button")) setMobileDetailOpen(true);
            }}
          >
            {aside}
          </aside>
        )}
      </div>
    );
  }
  return (
    <div className="flex h-full min-h-0 w-full">
      <aside className={cn(asideWidth, "shrink-0 flex flex-col min-h-0")}>{aside}</aside>
      <Separator orientation="vertical" />
      {detailPane}
    </div>
  );
}

export function FileBrowser({
  label,
  items,
  selected,
  onSelect,
  detail,
  width = "w-72",
  emptyHint,
  filterable = true,
  filterPlaceholder,
  hint,
}: {
  label: string;
  items: FileBrowserItem[];
  selected: string | null;
  onSelect: (id: string) => void;
  detail: ReactNode;
  width?: string;
  emptyHint?: string;
  filterable?: boolean;
  filterPlaceholder?: string;
  hint?: ReactNode;
}) {
  const isMobile = useIsMobile();
  // On phones the list and detail take turns filling the screen; tapping an
  // item flips to the detail, the back bar flips back to the list.
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const filtered = useMemo(() => {
    if (!filterable || !filter.trim()) return items;
    const needle = filter.trim().toLowerCase();
    return items.filter((it) => {
      const text = (
        it.searchText ??
        `${nodeToText(it.title)} ${nodeToText(it.subtitle)} ${nodeToText(it.meta)}`
      ).toLowerCase();
      return text.includes(needle);
    });
  }, [items, filter, filterable]);
  const list = (
    <aside
      className={cn(
        isMobile ? "w-full flex-1" : cn(width, "shrink-0"),
        "flex flex-col min-h-0",
      )}
    >
      <SidebarHeader
        label={label}
        count={filterable && filter ? filtered.length : items.length}
        filter={filterable ? filter : undefined}
        onFilterChange={filterable ? setFilter : undefined}
        filterPlaceholder={filterPlaceholder}
      />
      <div className="flex-1 min-h-0 overflow-y-auto py-1">
        {items.length === 0 ? (
          <div className="px-3 py-4 text-xs text-muted-foreground">
            {emptyHint ?? "Nothing here yet."}
          </div>
        ) : filtered.length === 0 ? (
          <div className="px-3 py-4 text-xs text-muted-foreground">
            No matches for &ldquo;{filter}&rdquo;.
          </div>
        ) : (
          filtered.map((it) => (
            <ListButton
              key={it.id}
              selected={selected === it.id}
              onClick={() => {
                onSelect(it.id);
                setMobileDetailOpen(true);
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate">{it.title}</span>
                {it.meta && <span className="text-[10px] text-muted-foreground/80 shrink-0 tabular-nums">{it.meta}</span>}
              </div>
              {it.subtitle && (
                <div className="text-[11px] text-muted-foreground/80 line-clamp-2 mt-0.5">{it.subtitle}</div>
              )}
            </ListButton>
          ))
        )}
      </div>
    </aside>
  );
  const detailPane = (
    <section className="flex-1 min-w-0 min-h-0 flex flex-col">
      {hint && <PaneHint>{hint}</PaneHint>}
      {detail}
    </section>
  );
  if (isMobile) {
    return (
      <div className="flex h-full min-h-0 w-full flex-col">
        {mobileDetailOpen && selected != null ? (
          <>
            <MobileBackBar label={label} onBack={() => setMobileDetailOpen(false)} />
            {detailPane}
          </>
        ) : (
          list
        )}
      </div>
    );
  }
  return (
    <div className="flex h-full min-h-0 w-full">
      {list}
      <Separator orientation="vertical" />
      {detailPane}
    </div>
  );
}

/**
 * One-row explainer strip above a detail pane. Same grid unit as
 * SidebarHeader (h-row + Separator) so their bottom edges align across
 * columns.
 */
export function PaneHint({ children }: { children: ReactNode }) {
  return (
    <>
      <div className="flex h-row items-center px-4 text-[11px] text-muted-foreground shrink-0">
        <span className="truncate">{children}</span>
      </div>
      <Separator />
    </>
  );
}

export function DetailHeader({
  title,
  subtitle,
  meta,
  badges,
  filePath,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  meta?: ReactNode;
  badges?: ReactNode;
  filePath?: string;
}) {
  return (
    <>
      <header className="flex shrink-0 h-row-2 flex-col justify-center gap-0.5 px-4 overflow-hidden">
        <div className="flex items-center gap-2 min-w-0">
          <h1 className="text-sm font-medium truncate">{title}</h1>
          {badges}
          {filePath && <FileActions filePath={filePath} />}
        </div>
        {subtitle != null && (
          <p className="text-xs text-muted-foreground truncate">{subtitle}</p>
        )}
        {meta != null && (
          <p className="text-[11px] text-muted-foreground/80 font-mono truncate">{meta}</p>
        )}
      </header>
      <Separator />
    </>
  );
}

// "Open in editor" via each editor's URL scheme. The launching CLI knows which
// editors this machine has, so the server (`/api/editors`) probes PATH and
// $VISUAL/$EDITOR and we render ONLY what's actually installed — no dead links.
// A terminal editor ($EDITOR=nvim etc.) has no URL scheme a browser can invoke,
// so it's offered as a copy-able command. Opening still happens client-side via
// the URL scheme; the server never spawns an editor process, keeping the
// dashboard read-only / GET-only even when `--lan` exposes it. "copy path" is
// the universal fallback that works on every setup.
type EditorLink = { label: string; scheme: string };
type EditorInfo = { editors: EditorLink[]; terminalEditor: string | null };

const EMPTY_EDITORS: EditorInfo = { editors: [], terminalEditor: null };

// Fetch once per page load and share across every FileActions instance.
let editorsCache: EditorInfo | null = null;
let editorsPromise: Promise<EditorInfo> | null = null;

function useEditors(): EditorInfo {
  const [info, setInfo] = useState<EditorInfo>(editorsCache ?? EMPTY_EDITORS);
  useEffect(() => {
    if (editorsCache) {
      setInfo(editorsCache);
      return;
    }
    if (!editorsPromise) {
      editorsPromise = fetch("/api/editors")
        .then((r) => r.json())
        .then((d: Partial<EditorInfo>) => {
          editorsCache = { editors: d.editors ?? [], terminalEditor: d.terminalEditor ?? null };
          return editorsCache;
        })
        .catch(() => {
          editorsCache = EMPTY_EDITORS;
          return editorsCache;
        });
    }
    let alive = true;
    editorsPromise.then((d) => {
      if (alive) setInfo(d);
    });
    return () => {
      alive = false;
    };
  }, []);
  return info;
}

function FileActions({ filePath }: { filePath: string }) {
  const { editors, terminalEditor } = useEditors();
  const [copied, setCopied] = useState<null | "path" | "cmd">(null);
  const copy = (text: string, kind: "path" | "cmd") => {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(kind);
      setTimeout(() => setCopied(null), 1200);
    });
  };
  return (
    <div className="ml-auto flex items-center gap-1 shrink-0">
      {editors.map((editor) => (
        <a
          key={editor.label}
          href={editor.scheme.replace("{path}", filePath)}
          title={`Open in ${editor.label}`}
          className="text-[10px] text-muted-foreground hover:text-foreground rounded px-1.5 py-0.5"
        >
          {editor.label}
        </a>
      ))}
      {terminalEditor && (
        <button
          type="button"
          title={`Copy command: ${terminalEditor} ${filePath}`}
          onClick={() => copy(`${terminalEditor} ${filePath}`, "cmd")}
          className="text-[10px] text-muted-foreground hover:text-foreground rounded px-1.5 py-0.5 font-mono"
        >
          {copied === "cmd" ? "copied" : `copy \`${terminalEditor}\``}
        </button>
      )}
      <button
        type="button"
        title="Copy path"
        onClick={() => copy(filePath, "path")}
        className="text-[10px] text-muted-foreground hover:text-foreground rounded px-1.5 py-0.5 font-medium"
      >
        {copied === "path" ? "copied" : "copy path"}
      </button>
    </div>
  );
}

export function DetailBody({ children, mono = false }: { children: ReactNode; mono?: boolean }) {
  return (
    <div className="flex-1 min-h-0 overflow-y-auto">
      <pre
        className={cn(
          "px-4 py-3 text-sm whitespace-pre-wrap leading-relaxed",
          mono ? "font-mono" : "font-sans",
        )}
      >
        {children}
      </pre>
    </div>
  );
}

export function MarkdownScroll({ children }: { children: ReactNode }) {
  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-4">{children}</div>
  );
}

export function EmptyDetail({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="flex flex-col items-center justify-center h-full w-full text-center px-6">
      <h2 className="text-lg font-medium">{title}</h2>
      <p className="text-sm text-muted-foreground mt-1 max-w-sm">{hint}</p>
    </div>
  );
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)}KB`;
  return `${(n / 1024 / 1024).toFixed(1)}MB`;
}

export function formatDate(ms: number): string {
  const d = new Date(ms);
  const now = Date.now();
  const diffMs = now - ms;
  const day = 24 * 60 * 60 * 1000;
  if (diffMs < day) return d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
  if (diffMs < 7 * day) return d.toLocaleDateString("en-US", { weekday: "short" });
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function formatTime(ts: number | string, withSeconds = false): string {
  const d = new Date(ts);
  if (isNaN(d.valueOf())) return String(ts);
  return d.toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    ...(withSeconds ? { second: "2-digit" } : {}),
  });
}
