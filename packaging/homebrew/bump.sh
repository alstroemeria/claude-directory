#!/usr/bin/env bash
# Update this formula's url + sha256 to a published npm version.
#
#   ./bump.sh            # uses the version from ../../package.json
#   ./bump.sh 0.2.0      # pin an explicit version
#
# The formula must already be published to npm at that version (the script
# downloads the tarball to compute its sha256). Copy the result into the tap
# repo's Formula/claude-directory.rb, or let CI do it (see release.yml).
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
formula="$here/claude-directory.rb"

version="${1:-}"
if [ -z "$version" ]; then
  version="$(node -p "require('$here/../../package.json').version")"
fi

url="https://registry.npmjs.org/@alstroemeria/claude-directory/-/claude-directory-${version}.tgz"
echo "Fetching $url" >&2

tmp="$(mktemp)"
trap 'rm -f "$tmp"' EXIT
if ! curl -fsSL "$url" -o "$tmp"; then
  echo "error: could not download $url — is $version published to npm yet?" >&2
  exit 1
fi

if command -v sha256sum >/dev/null 2>&1; then
  sha="$(sha256sum "$tmp" | awk '{print $1}')"
else
  sha="$(shasum -a 256 "$tmp" | awk '{print $1}')"
fi

# Portable in-place edit (BSD/macOS + GNU sed).
sed -i.bak -E "s|^(  url )\".*\"|\1\"${url}\"|" "$formula"
sed -i.bak -E "s|^(  sha256 )\".*\"|\1\"${sha}\"|" "$formula"
rm -f "$formula.bak"

echo "Updated $formula" >&2
echo "  url    \"$url\""
echo "  sha256 \"$sha\""
