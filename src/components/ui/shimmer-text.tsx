import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Animated working/streaming text ("Working...", running tool
 * labels). Pairs with the .shimmer-text keyframes in globals.css.
 */
function ShimmerText({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="shimmer-text"
      className={cn("shimmer-text", className)}
      {...props}
    />
  );
}

export { ShimmerText };
