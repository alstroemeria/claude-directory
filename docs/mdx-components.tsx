import type { MDXComponents } from "mdx/types";
import type { ReactNode } from "react";
import Link from "next/link";

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\w\s-]/g, "")
    .replace(/\s+/g, "-")
    .trim();
}

function extractText(children: ReactNode): string {
  if (typeof children === "string") return children;
  if (typeof children === "number") return String(children);
  if (Array.isArray(children)) return children.map(extractText).join("");
  if (children && typeof children === "object") {
    const obj = children as unknown as Record<string, unknown>;
    if ("props" in obj) {
      const props = obj.props as { children?: ReactNode } | undefined;
      return extractText(props?.children);
    }
  }
  return "";
}

function heading(Tag: "h1" | "h2" | "h3") {
  return function Heading({ children }: { children?: ReactNode }) {
    const id = slugify(extractText(children));
    return (
      <Tag id={id} className="heading-anchor">
        {children}
        <a href={`#${id}`} aria-label="Link to this section">
          #
        </a>
      </Tag>
    );
  };
}

export function useMDXComponents(components: MDXComponents): MDXComponents {
  return {
    ...components,
    h1: heading("h1"),
    h2: heading("h2"),
    h3: heading("h3"),
    a: ({ href, children }: { href?: string; children?: ReactNode }) => {
      if (href?.startsWith("/") || href?.startsWith("#")) {
        return <Link href={href}>{children}</Link>;
      }
      return (
        <a href={href} target="_blank" rel="noopener noreferrer">
          {children}
        </a>
      );
    },
    pre: ({ children }: { children?: ReactNode }) => (
      <pre className="code-block">{children}</pre>
    ),
    code: ({ children, className }: { children?: ReactNode; className?: string }) => (
      <code className={className}>{children}</code>
    ),
    table: ({ children }: { children?: ReactNode }) => (
      <div className="table-wrap">
        <table>{children}</table>
      </div>
    ),
  };
}
