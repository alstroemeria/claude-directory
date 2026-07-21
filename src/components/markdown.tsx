"use client";

import { memo, useState } from "react";
import { Code, Eye } from "lucide-react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/utils";

const components: Components = {
  h1: ({ className, ...p }) => (
    <h1 className={cn("text-[20px] font-semibold leading-snug mt-6 mb-3 first:mt-0", className)} {...p} />
  ),
  h2: ({ className, ...p }) => (
    <h2 className={cn("text-[17px] font-semibold leading-snug mt-5 mb-2 first:mt-0", className)} {...p} />
  ),
  h3: ({ className, ...p }) => (
    <h3 className={cn("text-[15px] font-semibold mt-[18px] mb-1.5 first:mt-0", className)} {...p} />
  ),
  h4: ({ className, ...p }) => (
    <h4 className={cn("text-[13.5px] font-semibold mt-3.5 mb-1 first:mt-0", className)} {...p} />
  ),
  h5: ({ className, ...p }) => (
    <h5 className={cn("text-[13px] font-semibold mt-3 mb-1 first:mt-0", className)} {...p} />
  ),
  h6: ({ className, ...p }) => (
    <h6 className={cn("text-xs font-semibold uppercase tracking-wide mt-3 mb-1 first:mt-0 text-muted-foreground", className)} {...p} />
  ),
  p: ({ className, ...p }) => (
    <p className={cn("text-sm leading-relaxed my-2 first:mt-0 last:mb-0", className)} {...p} />
  ),
  a: ({ className, href, ...p }) => (
    <a
      className={cn("text-info underline underline-offset-2 hover:no-underline", className)}
      href={href}
      target={href?.startsWith("http") ? "_blank" : undefined}
      rel={href?.startsWith("http") ? "noopener noreferrer" : undefined}
      {...p}
    />
  ),
  ul: ({ className, ...p }) => (
    <ul className={cn("text-sm list-disc pl-6 my-2 space-y-1", className)} {...p} />
  ),
  ol: ({ className, ...p }) => (
    <ol className={cn("text-sm list-decimal pl-6 my-2 space-y-1", className)} {...p} />
  ),
  li: ({ className, ...p }) => (
    <li className={cn("leading-relaxed", className)} {...p} />
  ),
  blockquote: ({ className, ...p }) => (
    <blockquote
      className={cn(
        "border-l-2 border-border pl-3 my-3 text-sm italic text-muted-foreground",
        className,
      )}
      {...p}
    />
  ),
  hr: ({ className, ...p }) => (
    <hr className={cn("my-4 border-border", className)} {...p} />
  ),
  code: ({ className, children, ...p }) => {
    const isBlock = /language-/.test(className ?? "");
    if (isBlock) {
      return (
        <code className={cn("font-mono text-xs", className)} {...p}>
          {children}
        </code>
      );
    }
    return (
      <code
        className={cn(
          "font-mono text-[0.85em] bg-muted/50 rounded px-1 py-0.5",
          className,
        )}
        {...p}
      >
        {children}
      </code>
    );
  },
  pre: ({ className, ...p }) => (
    <pre
      className={cn(
        "bg-muted/40 rounded px-3 py-2 my-3 text-xs overflow-x-auto",
        className,
      )}
      {...p}
    />
  ),
  table: ({ className, ...p }) => (
    <div className="my-3 overflow-x-auto">
      <table className={cn("text-sm border-collapse w-full", className)} {...p} />
    </div>
  ),
  thead: ({ className, ...p }) => (
    <thead className={cn("border-b", className)} {...p} />
  ),
  th: ({ className, ...p }) => (
    <th className={cn("text-left font-medium px-2 py-1.5", className)} {...p} />
  ),
  td: ({ className, ...p }) => (
    <td className={cn("px-2 py-1.5 border-t border-border", className)} {...p} />
  ),
  strong: ({ className, ...p }) => (
    <strong className={cn("font-semibold", className)} {...p} />
  ),
  em: ({ className, ...p }) => (
    <em className={cn("italic", className)} {...p} />
  ),
};

export const MarkdownBody = memo(function MarkdownBody({
  children,
  className,
}: {
  children: string;
  className?: string;
}) {
  return (
    <div className={cn("max-w-none", className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {children}
      </ReactMarkdown>
    </div>
  );
});

export function Markdown({ children, className }: { children: string; className?: string }) {
  const [raw, setRaw] = useState(false);
  return (
    <div className={cn("relative max-w-none", className)}>
      {raw ? (
        <pre className="font-mono text-xs whitespace-pre-wrap leading-relaxed text-foreground">
          {children}
        </pre>
      ) : (
        <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
          {children}
        </ReactMarkdown>
      )}
      <button
        type="button"
        onClick={() => setRaw((r) => !r)}
        title={raw ? "Show rendered" : "Show raw markdown"}
        className="absolute top-0 right-0 z-10 inline-flex items-center gap-1 rounded border border-border bg-background px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground transition-colors"
      >
        {raw ? <Eye className="h-3 w-3" /> : <Code className="h-3 w-3" />}
        {raw ? "Rendered" : "Raw"}
      </button>
    </div>
  );
}
