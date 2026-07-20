import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const standaloneDir = path.join(repoRoot, ".next", "standalone");

if (!fs.existsSync(standaloneDir)) {
  console.error(
    "Missing .next/standalone; run next build first (next.config.ts must use output: 'standalone')."
  );
  process.exit(1);
}

fs.rmSync(path.join(standaloneDir, ".claude"), {
  recursive: true,
  force: true,
});

fs.cpSync(
  path.join(repoRoot, ".next", "static"),
  path.join(standaloneDir, ".next", "static"),
  { recursive: true }
);

// Next.js standalone output does not include public/; copy it so served assets
// (e.g. the Geist Pixel wordmark font) exist in the packaged app.
const publicSrc = path.join(repoRoot, "public");
if (fs.existsSync(publicSrc)) {
  fs.cpSync(publicSrc, path.join(standaloneDir, "public"), { recursive: true });
}

// Slim the tarball. The standalone runtime only loads server.js + .next +
// node_modules; the traced copy also drags in the project's TypeScript source
// and build cruft that is never imported at runtime. Pruning it keeps the npm
// package (and any brew tarball that downloads it) small. node_modules is left
// intact — only project-level source/config/cache is removed.
for (const rel of [
  "src",                    // .ts/.tsx source — compiled output lives in .next
  "scripts",                // build/audit tooling
  "TOKEN-AUDIT.md",
  "README.md",
  "tsconfig.json",
  "tsconfig.tsbuildinfo",
  "next-env.d.ts",
]) {
  fs.rmSync(path.join(standaloneDir, rel), { recursive: true, force: true });
}
// Any stray TypeScript build cache anywhere in the tree (never needed at runtime).
walk(standaloneDir, (entryPath, stat) => {
  if (stat.isFile() && entryPath.endsWith(".tsbuildinfo")) {
    fs.rmSync(entryPath, { force: true });
  }
});

const nodeModulesDir = path.join(standaloneDir, "node_modules");
const pnpmDir = path.join(nodeModulesDir, ".pnpm");

function realDirectory(candidate) {
  try {
    const stat = fs.lstatSync(candidate);
    return stat.isDirectory() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
}

function packageVersion(packageDir) {
  try {
    const packageJson = JSON.parse(
      fs.readFileSync(path.join(packageDir, "package.json"), "utf8")
    );
    return packageJson.version ?? "unknown";
  } catch {
    return "unknown";
  }
}

// Compare two dotted numeric versions (major.minor.patch); prerelease tags are
// ignored. Good enough for picking which traced copy of a dev-tooling dep to
// keep when the flatten step sees a conflict.
function compareVersions(a, b) {
  const pa = String(a).split(".").map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d;
  }
  return 0;
}

if (realDirectory(pnpmDir)) {
  const packages = new Map();

  function registerPackage(name, source, pkgid) {
    const version = packageVersion(source);
    const existing = packages.get(name);
    if (existing && existing.version !== version) {
      // A transitive dev-tooling dep (e.g. cli-spinners via ora via
      // node-llama-cpp) can get traced in at two versions. The standalone
      // server never imports these by name, so flatten to the highest version
      // rather than failing the build.
      const keepNew = compareVersions(version, existing.version) > 0;
      console.warn(
        `Flatten conflict for ${name}: ${existing.version} (${existing.pkgid}) ` +
          `vs ${version} (${pkgid}); keeping ${keepNew ? version : existing.version}.`
      );
      if (keepNew) packages.set(name, { source, pkgid, version });
      return;
    }
    if (!existing) packages.set(name, { source, pkgid, version });
  }

  for (const pkgid of fs.readdirSync(pnpmDir)) {
    if (pkgid === "node_modules") continue;

    const packageNodeModules = path.join(pnpmDir, pkgid, "node_modules");
    if (!realDirectory(packageNodeModules)) continue;

    for (const entry of fs.readdirSync(packageNodeModules)) {
      const entryPath = path.join(packageNodeModules, entry);
      if (entry.startsWith("@") && realDirectory(entryPath)) {
        for (const scopedName of fs.readdirSync(entryPath)) {
          const scopedPath = path.join(entryPath, scopedName);
          if (realDirectory(scopedPath)) {
            registerPackage(`${entry}/${scopedName}`, scopedPath, pkgid);
          }
        }
      } else if (realDirectory(entryPath)) {
        registerPackage(entry, entryPath, pkgid);
      }
    }
  }

  for (const [name, { source }] of packages) {
    const destination = path.join(nodeModulesDir, ...name.split("/"));
    fs.rmSync(destination, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.cpSync(source, destination, { recursive: true });
  }

  fs.rmSync(pnpmDir, { recursive: true, force: true });
}

// The standalone runtime reads this file at request time; keep it but scrub
// the build machine's absolute repo path from it.
const requiredServerFiles = path.join(
  standaloneDir,
  ".next",
  "required-server-files.json"
);
fs.writeFileSync(
  requiredServerFiles,
  fs
    .readFileSync(path.join(repoRoot, ".next", "required-server-files.json"), "utf8")
    .split(JSON.stringify(repoRoot).slice(1, -1))
    .join(".")
);

// Tracing excludes can leave dangling symlinks — e.g. typescript under
// node_modules, or the @tobilu/qmd external-package stub Turbopack drops under
// .next/node_modules pointing at the pruned .pnpm store. Remove any symlink
// that no longer resolves, anywhere in the tree; the final check below still
// rejects the tarball if a *resolving* symlink remains.
walk(standaloneDir, (entryPath, stat) => {
  if (stat.isSymbolicLink() && !fs.existsSync(entryPath)) {
    fs.unlinkSync(entryPath);
  }
});

function walk(root, visit, { skipNodeModules = false } = {}) {
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const entryPath = path.join(root, entry.name);
    const stat = fs.lstatSync(entryPath);
    visit(entryPath, stat);
    if (
      stat.isDirectory() &&
      !stat.isSymbolicLink() &&
      !(skipNodeModules && entry.name === "node_modules")
    ) {
      walk(entryPath, visit, { skipNodeModules });
    }
  }
}

const symlinks = [];
walk(standaloneDir, (entryPath, stat) => {
  if (stat.isSymbolicLink()) symlinks.push(path.relative(standaloneDir, entryPath));
});
if (symlinks.length > 0) {
  console.error(`Symlinks remain in .next/standalone:\n${symlinks.join("\n")}`);
  process.exit(1);
}

try {
  createRequire(path.join(standaloneDir, "noop.js")).resolve("next");
} catch {
  console.error("Flattened standalone runtime cannot resolve 'next'.");
  process.exit(1);
}

const homePrefix = Buffer.from(os.homedir());
const homePathLeaks = [];
walk(
  standaloneDir,
  (entryPath, stat) => {
    if (stat.isFile() && fs.readFileSync(entryPath).includes(homePrefix)) {
      homePathLeaks.push(path.relative(standaloneDir, entryPath));
    }
  },
  { skipNodeModules: true }
);
if (homePathLeaks.length > 0) {
  console.warn(
    `Warning: build-machine home path found in:\n${homePathLeaks.join("\n")}`
  );
}

console.log("Prepared .next/standalone with static assets and flat dependencies.");
