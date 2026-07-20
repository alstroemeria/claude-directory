import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * The size-5 quiet icon button used in every panel header
 * (clear, refresh, add, close-all). `boxed` adds the hover
 * background used in the session tree header.
 */
function IconButton({
  className,
  boxed = false,
  ...props
}: React.ComponentProps<"button"> & { boxed?: boolean }) {
  return (
    <button
      type="button"
      data-slot="icon-button"
      className={cn(
        "flex size-5 items-center justify-center rounded text-muted-foreground transition-colors hover:text-foreground disabled:opacity-40",
        boxed && "hover:bg-muted",
        className,
      )}
      {...props}
    />
  );
}

export { IconButton };
