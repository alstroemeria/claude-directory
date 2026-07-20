import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * The tiny filter toggles that head the console, network, and
 * storage panels: quiet by default, bg-muted when selected.
 */
function FilterPill({
  className,
  active = false,
  ...props
}: React.ComponentProps<"button"> & { active?: boolean }) {
  return (
    <button
      type="button"
      data-slot="filter-pill"
      data-active={active || undefined}
      className={cn(
        "flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] transition-colors",
        active
          ? "bg-muted text-foreground"
          : "text-muted-foreground hover:text-foreground",
        className,
      )}
      {...props}
    />
  );
}

export { FilterPill };
