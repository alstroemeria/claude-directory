import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Bordered on/off pill with an icon, like the activity feed's
 * persist toggle: accent-tinted when active, quiet otherwise.
 */
function TogglePill({
  className,
  active = false,
  ...props
}: React.ComponentProps<"button"> & { active?: boolean }) {
  return (
    <button
      type="button"
      data-slot="toggle-pill"
      data-active={active || undefined}
      className={cn(
        "flex h-5 items-center gap-1 rounded border px-1.5 text-[10px] transition-colors",
        active
          ? "border-accent-foreground/30 bg-accent text-accent-foreground"
          : "border-border text-muted-foreground hover:text-foreground",
        className,
      )}
      {...props}
    />
  );
}

export { TogglePill };
