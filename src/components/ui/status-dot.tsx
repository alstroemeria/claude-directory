import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const statusDotVariants = cva("rounded-full", {
  variants: {
    tone: {
      success: "bg-success",
      error: "bg-destructive",
      warning: "bg-warning",
      neutral: "bg-muted-foreground",
    },
    size: {
      sm: "size-1.5",
      md: "size-2",
    },
  },
  defaultVariants: {
    tone: "neutral",
    size: "md",
  },
});

/**
 * Connection and error indicator dots: the viewport's Live dot,
 * the console tab's error dot.
 */
function StatusDot({
  className,
  tone = "neutral",
  size = "md",
  pulse = false,
  ...props
}: React.ComponentProps<"span"> &
  VariantProps<typeof statusDotVariants> & { pulse?: boolean }) {
  return (
    <span
      data-slot="status-dot"
      className={cn(
        "inline-flex",
        statusDotVariants({ tone, size }),
        pulse && "animate-pulse",
        className,
      )}
      {...props}
    />
  );
}

export { StatusDot, statusDotVariants };
