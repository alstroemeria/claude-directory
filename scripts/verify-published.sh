#!/bin/sh
# Verifies what npm actually served, not what we think we built:
#
#   pnpm verify:published          # the version in package.json
#   pnpm verify:published latest   # whatever `latest` resolves to
#   pnpm verify:published 0.1.1    # any published version
#
# The release workflow runs this automatically after publishing (and gates the
# GitHub release and Homebrew bump on it), so this is mostly for spot-checking a
# release by hand or confirming an older version still installs.
set -eu

REPO="$(cd "$(dirname "$0")/.." && pwd)"
PKG="$(node -p "require('$REPO/package.json').name")"
TARGET="${1:-$(node -p "require('$REPO/package.json').version")}"

# Freshly published versions take a moment to appear on every registry mirror.
SMOKE_INSTALL_RETRIES="${SMOKE_INSTALL_RETRIES:-8}"
export SMOKE_INSTALL_RETRIES

case "$TARGET" in
  latest|next) ;;
  *) SMOKE_EXPECT_VERSION="$TARGET"; export SMOKE_EXPECT_VERSION ;;
esac

exec "$REPO/scripts/smoke-package.sh" "$PKG@$TARGET"
