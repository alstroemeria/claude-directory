import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Panel is the shell every side panel in the dashboard shares:
 * a full-height column with a compact header row, a hairline
 * separator, and a scrollable body.
 */
function Panel({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="panel"
      className={cn("flex h-full flex-col", className)}
      {...props}
    />
  );
}

function PanelHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="panel-header"
      className={cn("flex shrink-0 items-center gap-1.5 px-3 py-2", className)}
      {...props}
    />
  );
}

function PanelTitle({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="panel-title"
      className={cn("text-xs text-muted-foreground", className)}
      {...props}
    />
  );
}

function PanelBody({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="panel-body"
      className={cn("min-h-0 flex-1 overflow-y-auto", className)}
      {...props}
    />
  );
}

function PanelFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="panel-footer"
      className={cn("flex shrink-0 items-center gap-2 px-3 py-2", className)}
      {...props}
    />
  );
}

function EmptyState({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="empty-state"
      className={cn(
        "py-8 text-center text-xs text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}

export { Panel, PanelHeader, PanelTitle, PanelBody, PanelFooter, EmptyState };
