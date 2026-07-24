"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import {
  DetailBody,
  DetailHeader,
  EmptyDetail,
  SidebarHeader,
  Toggle,
  formatBytes,
  formatDate,
} from "@/components/file-browser";
import { cn } from "@/lib/utils";
import type { SettingsBackup, SettingsData } from "@/lib/settings";

type Tab = "parsed" | "raw";

const KNOWN_SECTIONS = [
  "env",
  "permissions",
  "hooks",
  "statusLine",
  "enabledPlugins",
  "extraKnownMarketplaces",
] as const;

export function SettingsView({ data, rootPath }: { data: SettingsData; rootPath: string }) {
  const [tab, setTab] = useState<Tab>("parsed");

  if (data.raw === null) {
    return (
      <EmptyDetail
        title="No settings.json"
        hint="Expected at ~/.claude/settings.json — file not found."
      />
    );
  }

  return (
    <div className="flex h-full min-h-0 w-full">
      <section className="flex-1 min-w-0 min-h-0 flex flex-col">
        <DetailHeader
          title="settings.json"
          subtitle="~/.claude/settings.json"
          filePath={`${rootPath}/settings.json`}
          badges={
            <>
              {data.size !== null && (
                <Badge variant="secondary" size="sm" className="tabular-nums">
                  {formatBytes(data.size)}
                </Badge>
              )}
              {data.mtimeMs !== null && (
                <Badge variant="secondary" size="sm" className="tabular-nums">
                  {formatDate(data.mtimeMs)}
                </Badge>
              )}
              {data.parseError && (
                <Badge variant="destructive" size="sm">
                  parse error
                </Badge>
              )}
            </>
          }
        />
        <div className="flex shrink-0 h-row items-center gap-1.5 px-4">
          <Toggle active={tab === "parsed"} onClick={() => setTab("parsed")}>
            parsed
          </Toggle>
          <Toggle active={tab === "raw"} onClick={() => setTab("raw")}>
            raw json
          </Toggle>
        </div>
        <Separator />
        <div className="flex-1 min-h-0 overflow-y-auto">
          {tab === "raw" ? (
            <pre className="px-4 py-3 text-xs font-mono whitespace-pre-wrap leading-relaxed">
              {data.raw}
            </pre>
          ) : data.parsed ? (
            <ParsedView parsed={data.parsed} />
          ) : (
            <div className="px-4 py-3 text-xs text-destructive">
              Could not parse settings.json: {data.parseError}
            </div>
          )}
        </div>
      </section>
      <BackupsPanel backups={data.backups} />
    </div>
  );
}

function ParsedView({ parsed }: { parsed: Record<string, unknown> }) {
  const known = KNOWN_SECTIONS.filter((k) => k in parsed);
  const otherKeys = Object.keys(parsed).filter(
    (k) => !(KNOWN_SECTIONS as readonly string[]).includes(k),
  );

  return (
    <div className="px-4 py-3 space-y-5">
      {known.map((key) => (
        <Section key={key} name={key} value={parsed[key]} />
      ))}
      {otherKeys.length > 0 && (
        <div>
          <h2 className="text-xs text-muted-foreground mb-2">
            Other
          </h2>
          <div className="space-y-3">
            {otherKeys.map((k) => (
              <Section key={k} name={k} value={parsed[k]} />
            ))}
          </div>
        </div>
      )}
      {known.length === 0 && otherKeys.length === 0 && (
        <DetailBody>(empty)</DetailBody>
      )}
    </div>
  );
}

function Section({ name, value }: { name: string; value: unknown }) {
  if (name === "env") return <EnvSection value={value} />;
  if (name === "permissions") return <PermissionsSection value={value} />;
  if (name === "hooks") return <HooksSection value={value} />;
  if (name === "statusLine") return <StatusLineSection value={value} />;
  if (name === "enabledPlugins") return <EnabledPluginsSection value={value} />;
  if (name === "extraKnownMarketplaces")
    return <ExtraMarketplacesSection value={value} />;
  return (
    <SectionShell title={name}>
      <JsonBlock value={value} />
    </SectionShell>
  );
}

function SectionShell({
  title,
  badges,
  children,
}: {
  title: string;
  badges?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="flex items-center gap-2 mb-2">
        <h2 className="text-sm font-semibold">{title}</h2>
        {badges}
      </div>
      {children}
    </div>
  );
}

function EnvSection({ value }: { value: unknown }) {
  const obj = isPlainObject(value) ? value : {};
  const entries = Object.entries(obj);
  return (
    <SectionShell
      title="env"
      badges={
        <Badge variant="secondary" size="sm">
          {entries.length}
        </Badge>
      }
    >
      {entries.length === 0 ? (
        <Empty>(none)</Empty>
      ) : (
        <div className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1 text-xs font-mono">
          {entries.map(([k, v]) => (
            <Row key={k} k={k} v={v} />
          ))}
        </div>
      )}
    </SectionShell>
  );
}

function PermissionsSection({ value }: { value: unknown }) {
  const obj = isPlainObject(value) ? value : {};
  const allow = Array.isArray(obj.allow) ? (obj.allow as unknown[]) : [];
  const deny = Array.isArray(obj.deny) ? (obj.deny as unknown[]) : [];
  const ask = Array.isArray(obj.ask) ? (obj.ask as unknown[]) : [];
  const defaultMode = typeof obj.defaultMode === "string" ? obj.defaultMode : null;
  const otherEntries = Object.entries(obj).filter(
    ([k]) => !["allow", "deny", "ask", "defaultMode"].includes(k),
  );

  return (
    <SectionShell title="permissions">
      <div className="space-y-3">
        {defaultMode && (
          <div className="text-xs">
            <span className="text-muted-foreground">defaultMode</span>{" "}
            <Badge variant="secondary" size="sm">{defaultMode}</Badge>
          </div>
        )}
        <PermissionList label="allow" items={allow} tone="success" />
        <PermissionList label="deny" items={deny} tone="destructive" />
        <PermissionList label="ask" items={ask} tone="warning" />
        {otherEntries.length > 0 && (
          <div className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1 text-xs font-mono">
            {otherEntries.map(([k, v]) => (
              <Row key={k} k={k} v={v} />
            ))}
          </div>
        )}
      </div>
    </SectionShell>
  );
}

function PermissionList({
  label,
  items,
  tone,
}: {
  label: string;
  items: unknown[];
  tone: "success" | "destructive" | "warning";
}) {
  if (items.length === 0) return null;
  const toneClass =
    tone === "success"
      ? "bg-success/15 text-success"
      : tone === "destructive"
        ? "bg-destructive/15 text-destructive"
        : "bg-warning/15 text-warning";
  return (
    <div>
      <div className="text-xs text-muted-foreground mb-1.5">{label}</div>
      <div className="flex flex-wrap gap-1.5">
        {items.map((it, i) => (
          <Badge
            key={i}
            variant="secondary"
            className={cn("text-[10px] font-mono", toneClass)}
          >
            {String(it)}
          </Badge>
        ))}
      </div>
    </div>
  );
}

function HooksSection({ value }: { value: unknown }) {
  const obj = isPlainObject(value) ? value : {};
  const events = Object.entries(obj);
  return (
    <SectionShell
      title="hooks"
      badges={
        <Badge variant="secondary" size="sm">
          {events.length} event{events.length === 1 ? "" : "s"}
        </Badge>
      }
    >
      {events.length === 0 ? (
        <Empty>(none)</Empty>
      ) : (
        <div className="space-y-3">
          {events.map(([event, list]) => (
            <div key={event}>
              <div className="text-xs font-mono mb-1">{event}</div>
              <JsonBlock value={list} />
            </div>
          ))}
        </div>
      )}
    </SectionShell>
  );
}

function StatusLineSection({ value }: { value: unknown }) {
  const obj = isPlainObject(value) ? value : null;
  return (
    <SectionShell title="statusLine">
      {obj ? (
        <div className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1 text-xs font-mono">
          {Object.entries(obj).map(([k, v]) => (
            <Row key={k} k={k} v={v} />
          ))}
        </div>
      ) : (
        <JsonBlock value={value} />
      )}
    </SectionShell>
  );
}

function EnabledPluginsSection({ value }: { value: unknown }) {
  const obj = isPlainObject(value) ? value : {};
  const entries = Object.entries(obj);
  const enabled = entries.filter(([, v]) => v === true);
  const disabled = entries.filter(([, v]) => v === false);
  return (
    <SectionShell
      title="enabledPlugins"
      badges={
        <Badge variant="secondary" size="sm">
          {enabled.length}/{entries.length} enabled
        </Badge>
      }
    >
      {entries.length === 0 ? (
        <Empty>(none)</Empty>
      ) : (
        <div className="space-y-1">
          {enabled.map(([k]) => (
            <PluginRow key={k} name={k} enabled />
          ))}
          {disabled.map(([k]) => (
            <PluginRow key={k} name={k} enabled={false} />
          ))}
        </div>
      )}
    </SectionShell>
  );
}

function PluginRow({ name, enabled }: { name: string; enabled: boolean }) {
  return (
    <div className="flex items-center gap-2 text-xs font-mono">
      <Badge
        variant="secondary"
        className={cn(
          "text-[10px]",
          enabled ? "bg-success/15 text-success" : "bg-muted text-muted-foreground",
        )}
      >
        {enabled ? "on" : "off"}
      </Badge>
      <span className={cn(!enabled && "text-muted-foreground line-through")}>{name}</span>
    </div>
  );
}

function ExtraMarketplacesSection({ value }: { value: unknown }) {
  const obj = isPlainObject(value) ? value : {};
  const entries = Object.entries(obj);
  return (
    <SectionShell
      title="extraKnownMarketplaces"
      badges={
        <Badge variant="secondary" size="sm">
          {entries.length}
        </Badge>
      }
    >
      {entries.length === 0 ? (
        <Empty>(none)</Empty>
      ) : (
        <div className="space-y-2">
          {entries.map(([k, v]) => {
            const src = isPlainObject(v) && isPlainObject((v as Record<string, unknown>).source)
              ? ((v as Record<string, unknown>).source as Record<string, unknown>)
              : null;
            return (
              <div key={k} className="text-xs">
                <div className="font-mono">{k}</div>
                {src && (
                  <div className="text-muted-foreground font-mono mt-0.5">
                    {String(src.source ?? "")}
                    {src.repo ? `: ${String(src.repo)}` : ""}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </SectionShell>
  );
}

function Row({ k, v }: { k: string; v: unknown }) {
  return (
    <>
      <div className="text-muted-foreground">{k}</div>
      <div className="min-w-0 break-all">{formatScalar(v)}</div>
    </>
  );
}

function JsonBlock({ value }: { value: unknown }) {
  return (
    <pre className="text-xs font-mono bg-muted/30 rounded px-3 py-2 overflow-auto whitespace-pre-wrap max-h-96">
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <div className="text-xs text-muted-foreground italic">{children}</div>;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function formatScalar(v: unknown): string {
  if (v === null) return "null";
  if (v === undefined) return "undefined";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return JSON.stringify(v);
}

function BackupsPanel({ backups }: { backups: SettingsBackup[] }) {
  // Informational rail — not worth a column on phones.
  return (
    <div className="hidden md:flex min-h-0">
      <Separator orientation="vertical" />
      <aside className="w-72 shrink-0 flex flex-col min-h-0">
        <SidebarHeader label="Backups" count={backups.length} />
        <div className="flex-1 min-h-0 overflow-y-auto py-1">
          {backups.length === 0 ? (
            <div className="px-3 py-4 text-xs text-muted-foreground">
              No backup files found.
            </div>
          ) : (
            backups.map((b) => (
              <div
                key={b.file}
                className="px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors"
              >
                <div className="font-mono truncate">{b.file}</div>
                <div className="text-[11px] text-muted-foreground/80 mt-0.5 flex justify-between gap-2 tabular-nums">
                  <span>{formatDate(b.mtimeMs)}</span>
                  <span>{formatBytes(b.size)}</span>
                </div>
              </div>
            ))
          )}
        </div>
      </aside>
    </div>
  );
}
