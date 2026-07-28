#!/bin/sh
# Keeps version bumps separate from code changes.
#
#   pnpm check:release-pr              # against origin/main
#   pnpm check:release-pr origin/main  # explicit base
#
# Merging to main auto-publishes whenever package.json's version isn't on npm
# yet (release.yml), so `version` is the publish button. A PR that bumps it while
# also changing code publishes as a side effect of review — which is how you end
# up shipping something nobody meant to ship, on a number you can never reuse.
#
# So: either a PR changes code and leaves `version` alone, or it only bumps the
# version. This fails the second kind when it carries anything else, and while
# it's at it, checks the new version is a forward bump that npm doesn't already
# have — a bump to an existing version publishes nothing and silently no-ops.
#
# Runs on every PR (ci.yml) and locally against your working tree, uncommitted
# changes included.
set -eu

BASE_REF="${1:-origin/main}"
ALLOWED='^(package\.json|pnpm-lock\.yaml|CHANGELOG\.md)$'

BOLD='' RED='' GREEN='' DIM='' RESET=''
if [ -t 1 ]; then
  BOLD="$(printf '\033[1m')"; RED="$(printf '\033[31m')"
  GREEN="$(printf '\033[32m')"; DIM="$(printf '\033[2m')"; RESET="$(printf '\033[0m')"
fi
ok()   { printf '%s✓%s %s\n' "$GREEN" "$RESET" "$*"; }
die()  { printf '\n%sFAIL:%s %s\n' "$RED" "$RESET" "$*" >&2; exit 1; }

json_version() {
  node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>process.stdout.write(String(JSON.parse(d).version)))'
}

BASE_SHA="$(git merge-base "$BASE_REF" HEAD)"

# Working tree vs the merge base, so this reports the same set locally (with
# uncommitted edits) as in CI (where the tree is already the PR head).
CHANGED="$(
  { git diff --name-only "$BASE_SHA"; git ls-files -o --exclude-standard; } | sort -u
)"

OLD_VERSION="$(git show "$BASE_SHA:package.json" | json_version)"
NEW_VERSION="$(json_version <package.json)"

if [ "$OLD_VERSION" = "$NEW_VERSION" ]; then
  ok "version unchanged ($NEW_VERSION) — merging this will not publish"
  exit 0
fi

printf '%sRelease PR:%s %s → %s\n' "$BOLD" "$RESET" "$OLD_VERSION" "$NEW_VERSION"

# --- the bump travels alone -------------------------------------------------
OFFENDERS="$(printf '%s\n' "$CHANGED" | grep -vE "$ALLOWED" || true)"
if [ -n "$OFFENDERS" ]; then
  printf '\n%sAlso changed:%s\n' "$DIM" "$RESET" >&2
  printf '%s\n' "$OFFENDERS" | sed 's/^/  /' >&2
  die "this PR bumps version to $NEW_VERSION and changes code.

       Merging it would publish $NEW_VERSION as a side effect of shipping those
       changes, and npm versions can never be reused. Split it:

         1. this PR   — revert the version bump, keep the code
         2. follow-up — bump version only, merge when you want it released

       A release PR may touch: package.json, pnpm-lock.yaml, CHANGELOG.md."
fi
ok "bump travels alone"

# --- forward, and not already taken ----------------------------------------
node -e '
const cmp = (a, b) => {
  const p = s => s.split("-")[0].split(".").map(n => Number(n) || 0);
  const [x, y] = [p(a), p(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i] ? 1 : -1;
  return 0;
};
const [old, next] = process.argv.slice(1);
if (cmp(next, old) <= 0) {
  console.error(`version goes backwards or sideways: ${old} → ${next}`);
  process.exit(1);
}
' "$OLD_VERSION" "$NEW_VERSION" || die "$OLD_VERSION → $NEW_VERSION is not a forward bump"
ok "forward bump"

PKG="$(node -p "require('./package.json').name")"
if [ "${CHECK_RELEASE_PR_OFFLINE:-}" = "1" ]; then
  printf '%s  skipped the npm existence check (CHECK_RELEASE_PR_OFFLINE=1)%s\n' \
    "$DIM" "$RESET"
elif npm view "$PKG@$NEW_VERSION" version >/dev/null 2>&1; then
  die "npm already has $PKG@$NEW_VERSION.

       Merging would publish nothing (release.yml skips versions that exist) and
       the release would silently not happen. Pick a higher version."
else
  ok "npm does not have $NEW_VERSION yet"
fi

printf '\n%s✓ clean release PR.%s Merging to main publishes %s via OIDC.\n' \
  "$GREEN$BOLD" "$RESET" "$NEW_VERSION"
printf '%sBe around for ~5 min after: verify-published gates the GitHub release.%s\n' \
  "$DIM" "$RESET"
