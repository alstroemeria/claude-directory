"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import {
  DetailHeader,
  EmptyDetail,
  FileBrowser,
  formatDate,
  type FileBrowserItem,
} from "@/components/file-browser";
import { cn } from "@/lib/utils";
import type { TeamEntry, TeamMember, TeamsData } from "@/lib/teams";

export function TeamsView({ data, rootPath }: { data: TeamsData; rootPath: string }) {
  const [selected, setSelected] = useState<string | null>(
    data.entries[0]?.id ?? null,
  );

  if (data.entries.length === 0) {
    return (
      <div className="flex h-full w-full items-center justify-center">
        <EmptyDetail
          title="No teams yet"
          hint="Team configs live in ~/.claude/teams. They show up here once Claude Code creates them."
        />
      </div>
    );
  }

  const current = data.entries.find((e) => e.id === selected) ?? null;

  const items: FileBrowserItem[] = data.entries.map((e) => ({
    id: e.id,
    title: e.name,
    subtitle: e.description || undefined,
    meta: e.createdAt ? formatDate(e.createdAt) : undefined,
  }));

  return (
    <FileBrowser
      label="Teams"
      items={items}
      selected={selected}
      onSelect={setSelected}
      width="w-72"
      filterPlaceholder="filter teams…"
      hint={
        <>
          Teams are multi-agent setups (lead + teammates) Claude Code can orchestrate. Configs live in{" "}
          <span className="font-mono">~/.claude/teams/{"<id>"}/config.json</span>.
        </>
      }
      detail={
        current ? (
          <TeamDetail entry={current} rootPath={rootPath} />
        ) : (
          <EmptyDetail title="Select a team" hint="Pick a team on the left." />
        )
      }
    />
  );
}

function TeamDetail({ entry, rootPath }: { entry: TeamEntry; rootPath: string }) {
  return (
    <>
      <DetailHeader
        title={entry.name}
        subtitle={entry.description || undefined}
        meta={entry.id}
        filePath={`${rootPath}/teams/${entry.id}/config.json`}
        badges={
          <>
            <Badge variant="secondary" size="sm">
              {entry.members.length} member{entry.members.length === 1 ? "" : "s"}
            </Badge>
            <Badge variant="secondary" size="sm">
              {entry.inboxesCount} inbox{entry.inboxesCount === 1 ? "" : "es"}
            </Badge>
          </>
        }
      />
      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3 space-y-5">
        <section className="space-y-1.5 text-sm">
          <h2 className="text-xs text-muted-foreground">
            Overview
          </h2>
          <KV k="Created" v={entry.createdAt ? new Date(entry.createdAt).toLocaleString("en-US") : "—"} />
          <KV k="Lead agent" v={entry.leadAgentId ?? "—"} mono />
          <KV k="Lead session" v={entry.leadSessionId ?? "—"} mono />
          <KV k="Inboxes" v={String(entry.inboxesCount)} />
        </section>

        <section className="space-y-2">
          <h2 className="text-xs text-muted-foreground">
            Members ({entry.members.length})
          </h2>
          {entry.members.length === 0 ? (
            <p className="text-sm text-muted-foreground italic">
              No members listed in config.
            </p>
          ) : (
            <MembersTable members={entry.members} leadAgentId={entry.leadAgentId} />
          )}
        </section>
      </div>
    </>
  );
}

function MembersTable({
  members,
  leadAgentId,
}: {
  members: TeamMember[];
  leadAgentId?: string;
}) {
  return (
    <div className="border rounded overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-muted/40 text-xs text-muted-foreground">
          <tr>
            <th className="text-left px-3 py-2 font-medium">Name</th>
            <th className="text-left px-3 py-2 font-medium">Agent type</th>
            <th className="text-left px-3 py-2 font-medium">Model</th>
            <th className="text-left px-3 py-2 font-medium">cwd</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {members.map((m, i) => {
            const isLead = !!m.agentId && m.agentId === leadAgentId;
            return (
              <tr key={m.agentId ?? i} className="hover:bg-accent/20">
                <td className="px-3 py-2 align-top">
                  <div className="flex items-center gap-2 flex-wrap">
                    {m.color && (
                      <span
                        aria-hidden
                        className={cn(
                          "inline-block h-2.5 w-2.5 rounded-full border border-border",
                        )}
                        style={{ backgroundColor: m.color }}
                      />
                    )}
                    <span>{m.name ?? "—"}</span>
                    {isLead && (
                      <Badge variant="secondary" size="sm">
                        lead
                      </Badge>
                    )}
                  </div>
                  {m.agentId && (
                    <div className="text-[11px] text-muted-foreground font-mono mt-0.5">
                      {m.agentId}
                    </div>
                  )}
                </td>
                <td className="px-3 py-2 align-top text-xs font-mono">
                  {m.agentType ?? "—"}
                </td>
                <td className="px-3 py-2 align-top text-xs font-mono">
                  {m.model ?? "—"}
                </td>
                <td className="px-3 py-2 align-top text-xs font-mono break-all">
                  {m.cwd ?? "—"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function KV({ k, v, mono = false }: { k: string; v: string; mono?: boolean }) {
  return (
    <div className="flex gap-3">
      <span className="text-muted-foreground w-32 shrink-0">{k}</span>
      <span className={cn("min-w-0 break-all", mono && "font-mono text-xs")}>{v}</span>
    </div>
  );
}
