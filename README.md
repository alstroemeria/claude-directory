# claude-directory

Explore your Claude Code home — a read-only local dashboard for browsing `~/.claude`, with an **explain mode** that mirrors Anthropic's official [.claude directory docs](https://code.claude.com/docs/en/claude-directory).

> Unofficial, community-built. Not affiliated with or endorsed by Anthropic.

## Quick start

Run it with no install:

```bash
npx @alstroemeria/claude-directory
```

This starts the dashboard at [http://localhost:4849](http://localhost:4849) and serves your `~/.claude` read-only.

Verify it's up, then stop it when you're done:

```bash
claude-directory status     # → Dashboard running (pid …) at http://localhost:4849
claude-directory stop
```

## Installation

### Global (npm)

Installs the `claude-directory` CLI, which runs the dashboard as a background process:

```bash
npm i -g @alstroemeria/claude-directory
claude-directory start      # start the dashboard
claude-directory status
claude-directory stop
claude-directory restart
```

Requires Node >= 20.9. Use `--port N` to choose another port, for example `claude-directory start --port 5000`.

### Install script (macOS / Linux)

```bash
curl -fsSL https://raw.githubusercontent.com/alstroemeria/claude-directory/main/install.sh | sh
```

Downloads the published tarball, installs it under `~/.local/share/claude-directory`, and adds a `claude-directory` launcher to `~/.local/bin` — no npm required. Requires Node >= 20.9 at runtime. Pin a version with `… | sh -s -- 0.2.0`; uninstall with `rm -rf ~/.local/share/claude-directory ~/.local/bin/claude-directory`.

### From source

Requires Node >= 20.9 and pnpm.

```bash
git clone https://github.com/alstroemeria/claude-directory
cd claude-directory
pnpm install
pnpm dev                                        # dev server on http://localhost:3000
# or build and run the packaged standalone runtime:
pnpm build && node scripts/prepare-standalone.mjs
pnpm dashboard:start                            # http://localhost:4849
```

## Documentation

Full docs live in [`docs/`](docs/) — a standalone Next.js + MDX site (deployable to Vercel). It covers installation, the CLI reference, explain mode, configuration, and the privacy/security model.

### Access from other devices (LAN)

By default the dashboard binds to `127.0.0.1` (this machine only). To reach it from another
device on your network — your phone, say — start it with `--lan`:

```bash
claude-directory start --lan
```

It prints a `http://<your-ip>:<port>` link. Because the port is deterministic, that link stays
the same across restarts. Use `--host ADDR` to bind a specific address.

> **Heads up:** `--lan` serves your `~/.claude` to everyone on the network with no
> authentication. Use it only on trusted networks.

## What it shows

- Sessions and transcripts, including a per-session context and cost meter
- Agents, skills, hooks, commands, settings, memory, todos, plans, teams, and history
- `CLAUDE.md` files
- **Explain mode** — an educational overlay that annotates every entry in `~/.claude` with what it does and when Claude loads it, aligned with Anthropic's official docs

## Privacy & security

Everything stays on your machine. The dashboard is read-only: its API is GET-only (no side effects — it never writes, opens editors, or runs commands on your behalf), file reads are capped at 2 MB, and path access is sandboxed to `~/.claude`. It makes no outbound network calls and sends no telemetry. By default it binds only to `127.0.0.1`; `--lan` is an explicit opt-in that exposes it to your local network (see [Access from other devices](#access-from-other-devices-lan)).

## Configuration

Set `CLAUDE_CONFIG_DIR` to use a non-default Claude home, with the same semantics as Claude Code itself:

```bash
CLAUDE_CONFIG_DIR=/path/to/claude-home claude-directory start
```

Each distinct `CLAUDE_CONFIG_DIR` gets its own dashboard state (PID, port, log), so you can run
one dashboard per Claude home side by side. Non-default homes get a deterministic default port
in the 4850–4949 range derived from the path; override it with `--port N`.

## Development

```bash
pnpm install
pnpm dev                 # port 3000
pnpm dashboard:start     # port 4849
pnpm build && node scripts/prepare-standalone.mjs
```

The last command builds and prepares the packaged standalone server that ships in the npm tarball. Windows is not yet tested for v0.1.x.

### Testing the new-user / empty state

The dashboard is easy to develop against a fully-populated `~/.claude` and accidentally break for
brand-new users. Three fixture modes run the dev server against a synthetic Claude home under
`.fixtures/` (gitignored) instead of your real one:

```bash
pnpm dev:missing         # CLAUDE_CONFIG_DIR points at a path that doesn't exist (true first launch)
pnpm dev:empty           # an existing but completely empty Claude home (wiped on every run)
pnpm dev:fake            # a persistent fake home you populate with real Claude runs
```

Populate the fake home organically by running the real CLI against it:

```bash
./scripts/claude-fake.sh              # interactive claude, writes into .fixtures/claude-fake
alias claude-fake='<repo>/scripts/claude-fake.sh'
```

Fixture runs are fully isolated: the search index, dashboard state, and default port are all
namespaced by a hash of `CLAUDE_CONFIG_DIR`, so they never mix with your real home's data.

### Verifying a release

One command switches from developing to verifying, and it will not disturb a running dev server or your real `~/.claude` state:

```bash
pnpm verify:release            # pack committed HEAD — what merging to main would publish
pnpm verify:release --dirty    # pack your uncommitted work instead
pnpm verify:published          # install what npm actually served and boot that
```

`verify:release` builds in a throwaway git worktree (`.verify/`, reused across runs) because `next dev` holds an exclusive lock on `distDir`, then hands the tarball to [`scripts/smoke-package.sh`](scripts/smoke-package.sh) — which installs it into a temp prefix with a cold npm cache, boots it from *outside* the checkout, and asserts the standalone runtime shipped, the dashboard renders, static assets resolve, and `dashboard stop` cleans up. Everything it touches lives under one `mktemp` dir, `$HOME` included, so it leaves nothing behind.

Running the CLI from the repo is *not* a substitute: from a checkout, `bin/claude-directory.js` resolves `next` and the search engine out of the repo's `node_modules`, so a package that ships no runtime at all still looks healthy.

That same script is the gate in all three places — [`ci.yml`](.github/workflows/ci.yml) runs it on every PR against a freshly packed tarball (and again on Node 20.9, the `engines` floor), and [`release.yml`](.github/workflows/release.yml) runs it once more against the published version. So a green PR, a green release, and a green local run all mean the same thing.

### Releasing

Because `version` is effectively the publish button, a bump travels alone: feature PRs leave it untouched, and a release PR changes nothing but `package.json` (plus `pnpm-lock.yaml` / `CHANGELOG.md` if relevant). [`scripts/check-release-pr.sh`](scripts/check-release-pr.sh) enforces that on every PR — and also rejects a sideways or backwards bump, or one to a version npm already has, which would silently publish nothing. Run it yourself with `pnpm check:release-pr`.

Bump when a package user would notice — a feature, a fix they'd hit, or a change to `bin/`, `install.sh`, the standalone layout, or the Node floor. Docs, CI, fixtures, and behavior-preserving refactors ride along with the next real release. There is no need to spend a version number on testing the pipeline: `pnpm verify:release` covers the artifact, `pnpm verify:published` covers the registry, and `release.yml` is a safe no-op via **workflow_dispatch** when the version already exists.

Publishing is automated by [`.github/workflows/release.yml`](.github/workflows/release.yml): bump `version` in `package.json`, merge to `main`, and CI publishes it if npm doesn't have that version yet — rebuilding the standalone runtime via `prepack` — then verifies the published package before cutting a matching GitHub release. Because publishing is irreversible, that post-publish check can't block a bad upload; it fails loudly within minutes and withholds the GitHub release and Homebrew bump, so a broken version is never advertised as one. The gates are otherwise independent, so a version published by hand still gets its release.

The build hangs off `prepack`, not `prepublishOnly`, so `npm pack` produces the same artifact `npm publish` uploads (same file list, same runtime; shasums still differ, since the build isn't reproducible). With `prepublishOnly` it did not: `npm pack` skipped it and produced a 9.8 kB tarball containing `bin/` and no runtime — one that installs fine and dies on first run. Published releases were unaffected, but every local pack-based check was worthless.

Auth is npm [trusted publishing](https://docs.npmjs.com/trusted-publishers) (OIDC): the runner exchanges a short-lived GitHub identity token for publish rights, so there is no `NPM_TOKEN` to store or rotate, no 2FA prompt to answer, and provenance is attached automatically. It requires a one-time setup on npmjs.com — package **Settings → Trusted Publisher → GitHub Actions**, with organization `alstroemeria`, repository `claude-directory`, workflow `release.yml`.

To publish by hand instead, run `npm login` then `npm publish`, and let it prompt for the 2FA code rather than passing `--otp` — the `prepack` build runs first, and a pre-typed code expires before the upload.

Optionally set the `HOMEBREW_TAP_REPO` variable and `HOMEBREW_TAP_TOKEN` secret to auto-bump the Homebrew formula — see [`packaging/homebrew/`](packaging/homebrew/).

## Inspiration

This project is inspired by [`agent-browser`](https://www.npmjs.com/package/agent-browser) — the same lightweight, local-first dashboard idea, applied to Claude Code's `~/.claude/` directory instead of browser automation state. The CLI structure follows the `agent-browser` npm package.
