"use client";

/**
 * Last-resort error boundary. Every loader degrades to an empty payload on
 * missing/malformed input, so landing here means a genuine bug — show the
 * message instead of Next's blank 500 and offer a retry.
 */
export default function DashboardError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="flex h-screen flex-col items-center justify-center gap-3 p-8 text-center">
      <div className="text-sm font-semibold">Something went wrong</div>
      <div className="max-w-md font-mono text-xs text-muted-foreground break-words">
        {error.message}
      </div>
      <button
        onClick={reset}
        className="rounded-md border px-3 py-1.5 text-xs hover:bg-accent"
      >
        Try again
      </button>
    </div>
  );
}
