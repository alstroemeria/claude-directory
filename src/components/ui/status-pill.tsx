import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

/**
 * The interactive h-4 outline pills in the viewport status bar
 * (color scheme, online/offline, dimensions). `tone="destructive"`
 * is the offline state.
 */
function StatusPill({
  className,
  tone = "default",
  ...props
}: React.ComponentProps<typeof Badge> & {
  tone?: "default" | "destructive";
}) {
  return (
    <Badge
      variant="outline"
      data-slot="status-pill"
      className={cn(
        "flex h-4 cursor-pointer items-center gap-1 px-1.5 text-[10px] hover:bg-muted",
        tone === "destructive" &&
          "border-destructive/50 bg-destructive/10 text-destructive hover:bg-destructive/20",
        className,
      )}
      {...props}
    />
  );
}

export { StatusPill };
