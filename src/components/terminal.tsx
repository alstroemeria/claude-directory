import { cn } from "@/lib/utils";
import { ClampBox } from "@/components/ui/clamp-box";

type TerminalProps = {
  command?: string;
  output?: string;
  language?: string;
  exitCode?: number;
  maxHeight?: string;
  className?: string;
  /** Hide the chrome dots / header bar entirely. */
  bare?: boolean;
};

export function Terminal({
  command,
  output,
  language,
  exitCode,
  maxHeight = "24rem",
  className,
  bare = false,
}: TerminalProps) {
  const failed = typeof exitCode === "number" && exitCode !== 0;
  return (
    <div
      className={cn(
        "rounded-md border border-terminal-border bg-terminal-bg text-terminal-fg overflow-hidden",
        className,
      )}
    >
      {!bare && (
        <div className="flex items-center gap-2 px-3 py-1.5 border-b border-terminal-border bg-black/20">
          <span className="flex gap-1.5">
            <span className="size-2.5 rounded-full bg-red-500/70" aria-hidden />
            <span className="size-2.5 rounded-full bg-yellow-500/70" aria-hidden />
            <span className="size-2.5 rounded-full bg-green-500/70" aria-hidden />
          </span>
          <span className="text-[10px] uppercase tracking-wider text-muted-foreground/80 ml-2">
            {language ?? "shell"}
          </span>
          {failed && (
            <span className="ml-auto text-[10px] font-mono text-destructive">exit {exitCode}</span>
          )}
        </div>
      )}
      <ClampBox collapsedHeight={remToPx(maxHeight)} fadeClassName="from-terminal-bg">
        {command !== undefined && (
          <pre className="px-3 py-2 text-[12.5px] font-mono leading-relaxed whitespace-pre-wrap break-all">
            <span className="text-success select-none">$ </span>
            <span>{command}</span>
          </pre>
        )}
        {output !== undefined && (
          <pre
            className={cn(
              "px-3 py-2 text-[12.5px] font-mono leading-relaxed whitespace-pre-wrap break-words",
              command !== undefined && "border-t border-terminal-border/50",
            )}
          >
            {output || <span className="opacity-60 italic">(empty)</span>}
          </pre>
        )}
      </ClampBox>
    </div>
  );
}

/** Best-effort convert a CSS length ("24rem" | "384px" | "384") to pixels. */
function remToPx(value: string): number {
  const n = parseFloat(value);
  if (Number.isNaN(n)) return 384;
  return value.includes("rem") ? n * 16 : n;
}
