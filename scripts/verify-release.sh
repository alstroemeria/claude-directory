#!/bin/sh
# One command to switch from developing to verifying the release, without
# stopping what you're doing:
#
#   pnpm verify:release            # pack committed HEAD — what main would publish
#   pnpm verify:release --dirty    # pack your uncommitted work, dev server untouched
#   pnpm verify:release --in-place # pack the live tree (clobbers its .next)
#
# The build happens in a throwaway git worktree because `next dev` holds an
# exclusive lock on distDir (see next.config.ts) — a release build in the live
# tree would fight your dev server and blow away its .next cache. The worktree
# is reused across runs and shares the pnpm store, so only the first run pays
# for install.
#
# What it packs is exactly what `npm publish` would upload: `npm pack` runs the
# prepack script, which is the same build the publish workflow triggers.
# Verification itself is scripts/smoke-package.sh — the same check CI runs on
# every PR and again after publish.
set -eu

REPO="$(cd "$(dirname "$0")/.." && pwd)"
WORKTREE="${CLAUDE_DIRECTORY_VERIFY_WORKTREE:-$REPO/.verify}"
IN_PLACE=0
DIRTY=0
case "${1:-}" in
  --in-place) IN_PLACE=1 ;;
  --dirty) DIRTY=1 ;;
  "") ;;
  *) echo "usage: verify-release.sh [--dirty | --in-place]" >&2; exit 2 ;;
esac

BOLD='' DIM='' YELLOW='' RESET=''
if [ -t 1 ]; then
  BOLD="$(printf '\033[1m')"; DIM="$(printf '\033[2m')"
  YELLOW="$(printf '\033[33m')"; RESET="$(printf '\033[0m')"
fi
step() { printf '\n%s→%s %s%s%s\n' "$DIM" "$RESET" "$BOLD" "$*" "$RESET"; }
warn() { printf '%swarning:%s %s\n' "$YELLOW" "$RESET" "$*" >&2; }

VERSION="$(node -p "require('$REPO/package.json').version")"

if [ "$IN_PLACE" = "1" ]; then
  BUILD_DIR="$REPO"
  step "Packing the working tree in place (version $VERSION)"
  warn "in-place build overwrites .next — stop 'next dev' first, or drop --in-place."
else
  SHA="$(git -C "$REPO" rev-parse HEAD)"
  step "Packing $(git -C "$REPO" rev-parse --short HEAD) (version $VERSION)"

  # Uncommitted work is invisible to the worktree, so say so loudly rather than
  # quietly verifying different code than the one on screen.
  if [ "$DIRTY" = "0" ] && ! git -C "$REPO" diff --quiet HEAD 2>/dev/null; then
    warn "working tree is dirty — verifying committed HEAD, NOT your local edits:"
    git -C "$REPO" diff --name-only HEAD | sed 's/^/           /' >&2
    warn "use --dirty to verify your local edits instead."
  fi

  if [ -d "$WORKTREE" ]; then
    git -C "$WORKTREE" checkout --quiet --detach "$SHA"
    git -C "$WORKTREE" clean -qfd -e node_modules -e '*.tgz'
  else
    git -C "$REPO" worktree add --quiet --detach "$WORKTREE" "$SHA"
  fi
  BUILD_DIR="$WORKTREE"

  # --dirty overlays the live tree's tracked + untracked-but-not-ignored files on
  # top of HEAD, so you can verify work in progress while `next dev` keeps its
  # own .next lock. Copies rather than deletes, so a file you deleted locally
  # still exists in the worktree — commit the deletion if that matters.
  if [ "$DIRTY" = "1" ]; then
    step "Overlaying uncommitted changes onto the worktree"
    git -C "$REPO" ls-files -co --exclude-standard -z \
      | (cd "$REPO" && tar --null -cf - -T -) \
      | (cd "$WORKTREE" && tar -xf -)
  fi
fi

step "Installing dependencies"
(cd "$BUILD_DIR" && pnpm install --frozen-lockfile --silent)

step "Building and packing (npm pack → prepack → next build + prepare-standalone)"
rm -f "$BUILD_DIR"/*.tgz
# Not `npm pack --silent` + capture: prepack's build writes to stdout too, so the
# captured value would be the whole build log. Glob for the artifact instead.
(cd "$BUILD_DIR" && npm pack)
TARBALL="$(ls "$BUILD_DIR"/*.tgz | head -1)"
[ -f "$TARBALL" ] || { echo "npm pack produced no tarball" >&2; exit 1; }
printf '  %s\n' "$TARBALL"
printf '  %s bytes\n' "$(wc -c <"$TARBALL" | tr -d ' ')"

step "Verifying the packaged artifact"
SMOKE_EXPECT_VERSION="$VERSION" "$REPO/scripts/smoke-package.sh" "$TARBALL"

printf '\n%sReady to release %s.%s Merging to main publishes it via OIDC.\n' \
  "$BOLD" "$VERSION" "$RESET"
printf '%sAfter the publish workflow runs:%s pnpm verify:published\n' "$DIM" "$RESET"
