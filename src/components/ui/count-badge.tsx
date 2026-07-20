import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

const countBadgeVariants = cva("h-3.5 min-w-4 px-1 text-[9px] tabular-nums", {
  variants: {
    tone: {
      neutral: "",
      error: "bg-destructive/20 text-destructive",
      warning: "bg-warning/20 text-warning",
    },
  },
  defaultVariants: {
    tone: "neutral",
  },
});

/**
 * Numeric counters inside filter pills and tab labels
 * (error counts, warning counts, request totals).
 */
function CountBadge({
  className,
  tone = "neutral",
  ...props
}: React.ComponentProps<typeof Badge> &
  VariantProps<typeof countBadgeVariants>) {
  return (
    <Badge
      variant="secondary"
      data-slot="count-badge"
      className={cn(countBadgeVariants({ tone }), className)}
      {...props}
    />
  );
}

/**
 * The slightly larger h-4 counter used in panel headers
 * (Activity count, session tab count, extension count).
 */
function HeaderCountBadge({
  className,
  ...props
}: React.ComponentProps<typeof Badge>) {
  return (
    <Badge
      variant="secondary"
      data-slot="header-count-badge"
      className={cn("h-4 px-1.5 text-[10px] tabular-nums", className)}
      {...props}
    />
  );
}

export { CountBadge, HeaderCountBadge, countBadgeVariants };
