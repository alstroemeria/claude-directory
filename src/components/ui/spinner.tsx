import * as React from "react";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

/** The muted size-3 spinner used inline across panels. */
function Spinner({
  className,
  ...props
}: React.ComponentProps<typeof Loader2>) {
  return (
    <Loader2
      data-slot="spinner"
      className={cn("size-3 animate-spin text-muted-foreground", className)}
      {...props}
    />
  );
}

export { Spinner };
