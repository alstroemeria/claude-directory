#!/bin/sh
# Run the real `claude` CLI against this repo's fake Claude home, so the
# fixture fills up with authentic data (sessions, todos, history, …) instead
# of hand-written JSON. View it with `pnpm dev:fake`.
#
#   ./scripts/claude-fake.sh            # interactive claude, fake home
#   ./scripts/claude-fake.sh -p "hi"    # args pass through
#
# Handy alias:  alias claude-fake='<repo>/scripts/claude-fake.sh'
set -eu
REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
FAKE_HOME="$REPO_ROOT/.fixtures/claude-fake"
mkdir -p "$FAKE_HOME"
echo "CLAUDE_CONFIG_DIR=$FAKE_HOME" >&2
exec env CLAUDE_CONFIG_DIR="$FAKE_HOME" claude "$@"
