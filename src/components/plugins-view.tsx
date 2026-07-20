"use client";

import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import {
  DetailHeader,
  EmptyDetail,
  ListButton,
  MasterDetail,
  SidebarHeader,
} from "@/components/file-browser";
import type { MarketplaceEntry, PluginEntry, PluginsData } from "@/lib/plugins";

type Selection =
  | { kind: "plugin"; key: string }
  | { kind: "marketplace"; name: string }
  | null;

export function PluginsView({ data, rootPath }: { data: PluginsData; rootPath: string }) {
  const [selected, setSelected] = useState<Selection>(
    data.plugins[0]
      ? { kind: "plugin", key: data.plugins[0].key }
      : data.marketplaces[0]
        ? { kind: "marketplace", name: data.marketplaces[0].name }
        : null,
  );
  const [filter, setFilter] = useState("");

  const needle = filter.trim().toLowerCase();
  const visiblePlugins = useMemo(
    () =>
      needle
        ? data.plugins.filter(
            (p) =>
              p.name.toLowerCase().includes(needle) ||
              p.marketplace.toLowerCase().includes(needle),
          )
        : data.plugins,
    [data.plugins, needle],
  );
  const visibleMarketplaces = useMemo(
    () =>
      needle
        ? data.marketplaces.filter(
            (m) =>
              m.name.toLowerCase().includes(needle) ||
              m.sourceRepo.toLowerCase().includes(needle),
          )
        : data.marketplaces,
    [data.marketplaces, needle],
  );

  if (data.plugins.length === 0 && data.marketplaces.length === 0) {
    return (
      <div className="flex h-full w-full items-center justify-center">
        <EmptyDetail
          title="No plugins yet"
          hint="Installed plugins are recorded in ~/.claude/plugins/installed_plugins.json. Install one with /plugin in Claude Code."
        />
      </div>
    );
  }

  const currentPlugin =
    selected?.kind === "plugin"
      ? data.plugins.find((p) => p.key === selected.key) ?? null
      : null;
  const currentMarketplace =
    selected?.kind === "marketplace"
      ? data.marketplaces.find((m) => m.name === selected.name) ?? null
      : null;

  return (
    <MasterDetail
      backLabel="Plugins"
      asideWidth="w-80"
      aside={
        <>
        <SidebarHeader
          label="Plugins"
          count={needle ? visiblePlugins.length + visibleMarketplaces.length : data.plugins.length + data.marketplaces.length}
          filter={filter}
          onFilterChange={setFilter}
          filterPlaceholder="filter plugins…"
        />
        <div className="flex-1 min-h-0 overflow-y-auto py-1">
          {visiblePlugins.length > 0 && (
            <SectionLabel>installed plugins</SectionLabel>
          )}
          {visiblePlugins.map((p) => (
            <ListButton
              key={p.key}
              selected={selected?.kind === "plugin" && selected.key === p.key}
              onClick={() => setSelected({ kind: "plugin", key: p.key })}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate">{p.name}</span>
                <span className="font-mono text-[10px] text-muted-foreground/80 shrink-0">
                  {p.installs[0]?.version && p.installs[0].version !== "unknown"
                    ? `v${p.installs[0].version}`
                    : ""}
                </span>
              </div>
              <div className="text-[11px] text-muted-foreground/80 mt-0.5 font-mono truncate">
                {p.marketplace}
              </div>
            </ListButton>
          ))}
          {visibleMarketplaces.length > 0 && (
            <SectionLabel>marketplaces</SectionLabel>
          )}
          {visibleMarketplaces.map((m) => (
            <ListButton
              key={m.name}
              selected={selected?.kind === "marketplace" && selected.name === m.name}
              onClick={() => setSelected({ kind: "marketplace", name: m.name })}
            >
              <div className="truncate">{m.name}</div>
              <div className="text-[11px] text-muted-foreground/80 mt-0.5 font-mono truncate">
                {m.sourceRepo}
              </div>
            </ListButton>
          ))}
        </div>
        </>
      }
      detail={
        <>
          <div className="flex h-10 items-center px-4 border-b text-[11px] text-muted-foreground shrink-0">
            <span className="truncate">
              Plugins extend Claude Code with skills, agents, and MCP servers. State lives under{" "}
              <span className="font-mono">~/.claude/plugins/</span>.
            </span>
          </div>
          {currentPlugin ? (
            <PluginDetail entry={currentPlugin} rootPath={rootPath} />
          ) : currentMarketplace ? (
            <MarketplaceDetail entry={currentMarketplace} />
          ) : (
            <EmptyDetail title="Select a plugin" hint="Pick one on the left." />
          )}
        </>
      }
    />
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <div className="px-3 pt-2 pb-1 text-[10px] uppercase tracking-wide text-muted-foreground/70 border-b border-border/50">
      {children}
    </div>
  );
}

function formatIso(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.valueOf())) return iso;
  return d.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
}

function PluginDetail({ entry, rootPath }: { entry: PluginEntry; rootPath: string }) {
  return (
    <>
      <DetailHeader
        title={entry.name}
        subtitle={<span className="font-mono">{entry.key}</span>}
        meta={`${entry.installs.length} install${entry.installs.length === 1 ? "" : "s"}`}
        filePath={`${rootPath}/plugins/installed_plugins.json`}
        badges={
          entry.marketplace ? (
            <Badge variant="secondary" size="sm">
              {entry.marketplace}
            </Badge>
          ) : undefined
        }
      />
      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3 space-y-3">
        {entry.installs.map((ins, i) => (
          <div key={i} className="rounded border border-border/60 px-3 py-2">
            <div className="flex items-center gap-2 text-xs">
              <Badge variant="secondary" size="sm">
                {ins.scope || "user"}
              </Badge>
              <span className="font-mono">
                {ins.version && ins.version !== "unknown" ? `v${ins.version}` : "(unversioned)"}
              </span>
              <span className="ml-auto text-[11px] text-muted-foreground tabular-nums">
                installed {formatIso(ins.installedAt)}
                {ins.lastUpdated && ins.lastUpdated !== ins.installedAt
                  ? ` · updated ${formatIso(ins.lastUpdated)}`
                  : ""}
              </span>
            </div>
            {ins.installPath && (
              <div className="mt-1.5 font-mono text-[11px] text-muted-foreground break-all">
                {ins.installPath}
              </div>
            )}
          </div>
        ))}
      </div>
    </>
  );
}

function MarketplaceDetail({ entry }: { entry: MarketplaceEntry }) {
  const isGithub = entry.sourceKind === "github" && entry.sourceRepo;
  return (
    <>
      <DetailHeader
        title={entry.name}
        subtitle={
          isGithub ? (
            <a
              href={`https://github.com/${entry.sourceRepo}`}
              target="_blank"
              rel="noreferrer"
              className="font-mono hover:underline"
            >
              github.com/{entry.sourceRepo}
            </a>
          ) : (
            <span className="font-mono">{entry.sourceRepo}</span>
          )
        }
        meta={entry.lastUpdated ? `updated ${formatIso(entry.lastUpdated)}` : undefined}
        filePath={entry.installLocation || undefined}
        badges={
          <Badge variant="secondary" size="sm">
            {entry.sourceKind || "marketplace"}
          </Badge>
        }
      />
      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3">
        {entry.installLocation && (
          <div className="font-mono text-[11px] text-muted-foreground break-all">
            {entry.installLocation}
          </div>
        )}
      </div>
    </>
  );
}
