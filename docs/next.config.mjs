import { fileURLToPath } from "node:url";
import createMDX from "@next/mdx";

const projectRoot = fileURLToPath(new URL(".", import.meta.url));

/** @type {import('next').NextConfig} */
const nextConfig = {
  pageExtensions: ["js", "jsx", "ts", "tsx", "md", "mdx"],
  // Pin the workspace root to this folder so Turbopack does not traverse up into
  // the parent app when multiple lockfiles are present.
  turbopack: {
    root: projectRoot,
  },
};

// With Turbopack, MDX plugins must be passed by name (a serializable string),
// not as imported functions.
const withMDX = createMDX({
  options: {
    remarkPlugins: [["remark-gfm"]],
  },
});

export default withMDX(nextConfig);
