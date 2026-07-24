"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import type { IndexJob, SearchStatus } from "@/lib/search";

type IndexInfo = { status: SearchStatus; job: IndexJob };

function Switch({
  checked,
  disabled,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-40",
        checked ? "bg-primary" : "bg-muted-foreground/30",
      )}
    >
      <span
        className={cn(
          "inline-block size-3 rounded-full bg-background shadow-sm transition-transform",
          checked ? "translate-x-3.5" : "translate-x-0.5",
        )}
      />
    </button>
  );
}

/**
 * App-level settings. Today it hosts the one advanced toggle — semantic search
 * (qmd), which is off by default because it loads a native engine and downloads
 * ~300MB of models. Detailed index status stays on the footer status dot.
 */
export function SettingsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [info, setInfo] = useState<IndexInfo | null>(null);
  const [pending, setPending] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/search/index");
      const j = await r.json();
      if (r.ok) setInfo(j as IndexInfo);
    } catch {
      // next open / poll retries
    }
  }, []);

  // Load on open; poll while open so a build kicked by enabling shows progress.
  useEffect(() => {
    if (!open) return;
    load();
    const t = setInterval(load, 2000);
    return () => clearInterval(t);
  }, [open, load]);

  const setEnabled = useCallback(
    async (enabled: boolean) => {
      setPending(true);
      try {
        const r = await fetch("/api/search/index", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ enabled }),
        });
        const j = await r.json();
        if (r.ok) setInfo(j as IndexInfo);
      } finally {
        setPending(false);
      }
    },
    [],
  );

  const status = info?.status ?? null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Settings</DialogTitle>
          <DialogDescription>Preferences for this dashboard.</DialogDescription>
        </DialogHeader>

        <section className="flex flex-col gap-2">
          <h3 className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            Search
          </h3>
          {status ? (
            <SearchSetting status={status} pending={pending} onToggle={setEnabled} />
          ) : (
            <p className="text-xs text-muted-foreground">Loading…</p>
          )}
        </section>
      </DialogContent>
    </Dialog>
  );
}

function SearchSetting({
  status,
  pending,
  onToggle,
}: {
  status: SearchStatus;
  pending: boolean;
  onToggle: (enabled: boolean) => void;
}) {
  if (status.remoteUrl) {
    return (
      <div className="rounded-lg border bg-muted/30 px-3 py-2.5 text-xs">
        <p className="text-foreground">Using a remote index</p>
        <p className="mt-0.5 break-all font-mono text-[11px] text-muted-foreground">
          {status.remoteUrl}
        </p>
        <p className="mt-1 text-muted-foreground">Semantic search runs on the remote server.</p>
      </div>
    );
  }

  const on = status.enabled;
  return (
    <div className="rounded-lg border px-3 py-2.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm text-foreground">Semantic search (qmd)</p>
          <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
            Advanced. Loads a local engine and downloads ~300&nbsp;MB of models on first use.
            Off keeps zero-setup keyword search.
          </p>
        </div>
        <div className="flex items-center gap-1.5 pt-0.5">
          {pending && <Spinner className="size-3" />}
          <Switch checked={on} disabled={pending || !status.engineInstalled} onChange={onToggle} />
        </div>
      </div>

      {!status.engineInstalled && (
        <p className="mt-2 rounded border bg-muted/40 px-2 py-1.5 text-[11px] leading-relaxed text-muted-foreground">
          Engine not installed. Run{" "}
          <span className="font-mono text-foreground">claude-directory search enable</span> in your
          terminal (one-time, ~300&nbsp;MB), then turn this on.
        </p>
      )}

      {on && status.engineInstalled && (
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
          <span>{status.corpusFiles} sessions</span>
          {status.index && (
            <>
              <span>· {status.index.totalDocuments} indexed</span>
              <span>
                · embeddings {status.index.totalDocuments - status.index.needsEmbedding}/
                {status.index.totalDocuments}
              </span>
            </>
          )}
          <span className="w-full text-muted-foreground/70">Details on the footer status dot.</span>
        </div>
      )}
    </div>
  );
}
