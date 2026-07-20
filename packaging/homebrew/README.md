# Homebrew distribution

`claude-directory` is a Node package, so its Homebrew formula installs the
published npm tarball and depends on `node`. It ships as a **custom tap** (not
homebrew-core, which discourages thin npm wrappers).

End users install with:

```bash
brew install alstroemeria/tap/claude-directory
```

## One-time: create the tap

A tap is just a GitHub repo named `homebrew-<name>`. Using `tap`:

1. Create a public repo `alstroemeria/homebrew-tap`.
2. Add the formula at `Formula/claude-directory.rb` — copy
   [`claude-directory.rb`](./claude-directory.rb) from here.
3. Make sure `@alstroemeria/claude-directory` is published to npm, then set the
   formula's `url` + `sha256` for the current version (see below).
4. `git push`. `brew install alstroemeria/tap/claude-directory` now works
   (`alstroemeria/tap` is shorthand for `alstroemeria/homebrew-tap`).

## Bumping the formula on each release

**Manually**, from this directory:

```bash
./bump.sh            # uses the version in ../../package.json
./bump.sh 0.2.0      # or pin a version
```

That rewrites `url` + `sha256` in the local `claude-directory.rb`. Copy the
result into the tap repo's `Formula/claude-directory.rb` and push.

**Automatically**, via `.github/workflows/release.yml`. After a successful npm
publish, the `update-homebrew` job downloads the new tarball, computes its
sha256, and pushes an updated formula to the tap — if you configure:

- Repo **variable** `HOMEBREW_TAP_REPO` = `alstroemeria/homebrew-tap`
- Repo **secret** `HOMEBREW_TAP_TOKEN` = a PAT with `contents:write` on the tap repo

Leave `HOMEBREW_TAP_REPO` unset to skip the job entirely.

## How the formula works

The published tarball contains only `bin/` and `.next/standalone/` (a
self-contained Next.js server with its runtime `node_modules` already bundled).
`dependencies` in `package.json` is empty, so `npm install` pulls nothing extra
— the formula just relocates the prebuilt package into `libexec` and symlinks
the `claude-directory` CLI into `bin`. `node` is the only runtime requirement.

## Testing the formula locally

```bash
brew install --build-from-source ./claude-directory.rb
brew test claude-directory
brew audit --strict --new claude-directory   # before first submission
```
