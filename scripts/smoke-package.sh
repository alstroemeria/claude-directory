#!/bin/sh
# Boots an INSTALLED claude-directory package and asserts it actually serves the
# dashboard. This is the single definition of "the release works" — the same
# script runs in three places, so a green PR means the same thing as a green
# post-publish check and as a green local `pnpm verify:release`:
#
#   scripts/smoke-package.sh ./alstroemeria-claude-directory-0.1.2.tgz   # CI, local pack
#   scripts/smoke-package.sh @alstroemeria/claude-directory@0.1.2        # after publish
#   scripts/smoke-package.sh                                            # → @latest
#
# Why install instead of running ./bin/claude-directory.js from the repo: run
# from a checkout and bin/claude-directory.js resolves `next` and @tobilu/qmd out
# of the repo's node_modules (see REPO_ENGINE_PKG), so a package that ships no
# runtime at all still looks healthy. Installing a tarball into a throwaway
# prefix and running it from outside the repo is the only faithful test.
#
# Everything it touches lives inside one mktemp dir, including $HOME — so the
# real ~/.claude-directory state, the real search index, and a dashboard you
# already have running are never disturbed. Safe to run mid-development.
#
# Env:
#   SMOKE_EXPECT_VERSION   assert `--version` reports this (post-publish check)
#   SMOKE_CONFIG_DIR       CLAUDE_CONFIG_DIR to serve (default: empty fixture)
#   SMOKE_INSTALL_RETRIES  retry install N times, 15s apart (npm propagation)
#   SMOKE_BOOT_TIMEOUT     seconds to wait for the first 200 (default 90)
set -eu

SPEC="${1:-@alstroemeria/claude-directory@latest}"
INSTALL_RETRIES="${SMOKE_INSTALL_RETRIES:-1}"
BOOT_TIMEOUT="${SMOKE_BOOT_TIMEOUT:-90}"
PKG_NAME="@alstroemeria/claude-directory"

BOLD='' RED='' GREEN='' DIM='' RESET=''
if [ -t 1 ]; then
  BOLD="$(printf '\033[1m')"; RED="$(printf '\033[31m')"
  GREEN="$(printf '\033[32m')"; DIM="$(printf '\033[2m')"; RESET="$(printf '\033[0m')"
fi
step() { printf '%s→%s %s\n' "$DIM" "$RESET" "$*"; }
ok()   { printf '%s✓%s %s\n' "$GREEN" "$RESET" "$*"; }
die()  { printf '%sFAIL:%s %s\n' "$RED" "$RESET" "$*" >&2; dump_log; exit 1; }

# A tarball path has to survive the `cd` out of the repo below.
case "$SPEC" in
  ./*|../*|/*|*.tgz)
    [ -f "$SPEC" ] || die "tarball not found: $SPEC"
    SPEC="$(cd "$(dirname "$SPEC")" && pwd)/$(basename "$SPEC")"
    ;;
esac

WORK="$(mktemp -d)"
FAKE_HOME="$WORK/home"
PREFIX="$WORK/prefix"
FIXTURE="$WORK/claude-home"
mkdir -p "$FAKE_HOME" "$FIXTURE"
CONFIG_DIR="${SMOKE_CONFIG_DIR:-$FIXTURE}"
BIN="$PREFIX/bin/claude-directory"
LOG=""

# `dashboard start` detaches, so a failure between start and stop would leak a
# server. Kill by pid file, then take the whole temp tree (state dir included)
# down with it.
cleanup() {
  if [ -n "${BIN:-}" ] && [ -x "$BIN" ]; then
    env HOME="$FAKE_HOME" CLAUDE_CONFIG_DIR="$CONFIG_DIR" "$BIN" dashboard stop \
      >/dev/null 2>&1 || true
  fi
  rm -rf "$WORK"
}
trap cleanup EXIT INT TERM

dump_log() {
  [ -n "$LOG" ] && [ -f "$LOG" ] || return 0
  printf '\n%s--- server log ---%s\n' "$DIM" "$RESET" >&2
  tail -40 "$LOG" >&2
}

printf '%ssmoke:%s %s\n' "$BOLD" "$RESET" "$SPEC"

# --- install into a throwaway prefix with a cold cache ----------------------
# Cold cache so a stale local build can't stand in for the published artifact,
# and --prefix so nothing lands in the real global bin. Never `npm link`: that
# points the global bin back at the dev tree and defeats the whole exercise.
step "Installing into $PREFIX (cold npm cache)…"
attempt=1
while :; do
  if npm_config_cache="$WORK/npm-cache" npm install -g --prefix "$PREFIX" "$SPEC" \
       >"$WORK/install.log" 2>&1; then
    break
  fi
  if [ "$attempt" -ge "$INSTALL_RETRIES" ]; then
    tail -30 "$WORK/install.log" >&2
    die "install failed: $SPEC"
  fi
  step "Install attempt $attempt failed (npm may still be propagating), retrying in 15s…"
  attempt=$((attempt + 1))
  sleep 15
done
[ -x "$BIN" ] || die "package installed but no executable at bin/claude-directory"
ok "installed"

# --- the runtime is actually in the tarball ---------------------------------
# The #1 packaging failure: `npm pack` skips prepublishOnly, so a tarball packed
# without a build ships bin/ and no .next/standalone — installs fine, then dies
# at first run. Assert the server is on disk before trying to boot it.
SERVER_JS="$PREFIX/lib/node_modules/$PKG_NAME/.next/standalone/server.js"
[ -f "$SERVER_JS" ] || die "package ships no .next/standalone/server.js
       The tarball was packed without its build. Pack via 'npm pack' (prepack
       builds it) — never 'npm pack --ignore-scripts' on a clean tree."
ok "standalone runtime present"

if [ -n "${SMOKE_EXPECT_VERSION:-}" ]; then
  REPORTED="$(env HOME="$FAKE_HOME" "$BIN" --version 2>&1 || true)"
  case "$REPORTED" in
    *"$SMOKE_EXPECT_VERSION"*) ok "version $SMOKE_EXPECT_VERSION" ;;
    *) die "expected version $SMOKE_EXPECT_VERSION, got: $REPORTED" ;;
  esac
fi

# --- boot from outside the repo ---------------------------------------------
# cd out of the checkout: inside it, module resolution and the search engine
# both find repo node_modules and mask real packaging gaps.
cd "$WORK"
step "Starting dashboard (CLAUDE_CONFIG_DIR=$CONFIG_DIR)…"
START_OUT="$(env HOME="$FAKE_HOME" CLAUDE_CONFIG_DIR="$CONFIG_DIR" "$BIN" dashboard start 2>&1)" \
  || { printf '%s\n' "$START_OUT" >&2; die "dashboard start exited non-zero"; }
printf '%s\n' "$START_OUT" | sed "s/^/  $DIM|$RESET /"

# CLAUDE_CONFIG_DIR is hashed into the state filenames, so glob rather than
# recompute the hash here.
PORT_FILE="$(ls "$FAKE_HOME"/.claude-directory/dashboard*.port 2>/dev/null | head -1 || true)"
[ -n "$PORT_FILE" ] || die "no port file written under $FAKE_HOME/.claude-directory"
PORT="$(cat "$PORT_FILE")"
LOG="$(ls "$FAKE_HOME"/.claude-directory/dashboard*.log 2>/dev/null | head -1 || true)"

# A missing standalone build silently falls back to `next dev`, which needs a
# source tree — from an installed package that mode can only fail. Assert prod.
case "$START_OUT" in
  *"Mode: prod"*) ok "prod runtime (standalone server, not next dev)" ;;
  *) die "expected 'Mode: prod' from an installed package, got:
$START_OUT" ;;
esac

step "Waiting for http://127.0.0.1:$PORT …"
waited=0
# -fs, not -fsS: the first attempts are expected to fail while the server binds,
# and curl's connection-refused noise on stderr reads like a real failure.
until curl -fs -o /dev/null "http://127.0.0.1:$PORT/"; do
  waited=$((waited + 1))
  [ "$waited" -lt "$BOOT_TIMEOUT" ] || die "no response after ${BOOT_TIMEOUT}s"
  sleep 1
done
ok "served first response in ${waited}s"

# --- routes -----------------------------------------------------------------
# One page, one deep link (the catch-all route), and the param-free API
# handlers. Enough to catch a broken standalone, missing static assets, or a
# server-component crash — which is what packaging breaks.
check_status() {
  code="$(curl -s -o "$WORK/body" -w '%{http_code}' "http://127.0.0.1:$PORT$1")"
  [ "$code" = "200" ] || die "GET $1 → HTTP $code"
  ok "GET $1 → 200"
}
for route in "/" "/agents" "/api/editors" "/api/tree" "/api/history?limit=5"; do
  check_status "$route"
done

# 200 isn't proof the app rendered — an error boundary returns 200 with no shell.
curl -fsS "http://127.0.0.1:$PORT/" | grep -q "Claude Directory" \
  || die "page returned 200 but the dashboard shell did not render"
ok "dashboard shell rendered"

# Static assets are copied by prepare-standalone.mjs, not by next build — the
# easiest thing to get wrong in packaging, and invisible from HTML alone.
ASSET="$(curl -fsS "http://127.0.0.1:$PORT/" \
  | grep -o '/_next/static/[^"]*\.js' | head -1 || true)"
if [ -n "$ASSET" ]; then
  curl -fsS -o /dev/null "http://127.0.0.1:$PORT$ASSET" \
    || die "static asset 404: $ASSET (prepare-standalone.mjs did not copy assets)"
  ok "static assets served"
fi

# --- the server said nothing alarming --------------------------------------
if [ -n "$LOG" ] && [ -f "$LOG" ]; then
  if grep -qE "Cannot find module|MODULE_NOT_FOUND|ERR_MODULE_NOT_FOUND" "$LOG"; then
    die "server log has module resolution errors (flattened deps are incomplete)"
  fi
  ok "server log clean"
fi

# --- stop cleanly -----------------------------------------------------------
env HOME="$FAKE_HOME" CLAUDE_CONFIG_DIR="$CONFIG_DIR" "$BIN" dashboard stop >/dev/null 2>&1 \
  || die "dashboard stop exited non-zero"
if [ -f "$PORT_FILE" ]; then die "dashboard stop left its port file behind"; fi
ok "stopped and cleaned up its state"

printf '\n%s✓ package verified%s  %s\n' "$GREEN$BOLD" "$RESET" "$SPEC"
