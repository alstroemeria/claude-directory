#!/bin/sh
# claude-directory installer (npm-independent).
#
#   curl -fsSL https://raw.githubusercontent.com/alstroemeria/claude-directory/main/install.sh | sh
#   curl -fsSL https://raw.githubusercontent.com/alstroemeria/claude-directory/main/install.sh | sh -s -- 0.2.0
#
# Downloads the published npm tarball (a self-contained Next.js standalone
# server), verifies it against the registry checksum, installs it under
# ~/.local/share/claude-directory, and drops a `claude-directory` launcher in
# ~/.local/bin. No npm required.
#
# Node.js >= 20.9 IS required at runtime — claude-directory is a Node app, not a
# native binary. The installer checks for it and stops with guidance if missing.
#
# Uninstall:  rm -rf ~/.local/share/claude-directory ~/.local/bin/claude-directory
set -eu

PKG="@alstroemeria/claude-directory"
UNSCOPED="claude-directory"
REGISTRY="${CLAUDE_DIRECTORY_REGISTRY:-https://registry.npmjs.org}"
BIN_NAME="claude-directory"
DATA_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/claude-directory"
BIN_DIR="$HOME/.local/bin"

BOLD='' RED='' GREEN='' DIM='' RESET=''
if [ -t 1 ]; then
  BOLD="$(printf '\033[1m')"; RED="$(printf '\033[31m')"
  GREEN="$(printf '\033[32m')"; DIM="$(printf '\033[2m')"; RESET="$(printf '\033[0m')"
fi

info() { printf '%s\n' "$*"; }
step() { printf '%s→%s %s\n' "$DIM" "$RESET" "$*"; }
err()  { printf '%serror:%s %s\n' "$RED" "$RESET" "$*" >&2; exit 1; }

# --- downloader -------------------------------------------------------------
if command -v curl >/dev/null 2>&1; then
  dl_stdout() { curl -fsSL "$1"; }
  dl_file()   { curl -fsSL -o "$2" "$1"; }
elif command -v wget >/dev/null 2>&1; then
  dl_stdout() { wget -qO- "$1"; }
  dl_file()   { wget -qO "$2" "$1"; }
else
  err "curl or wget is required but neither is installed."
fi

# --- runtime prerequisite: Node >= 20.9 -------------------------------------
if ! command -v node >/dev/null 2>&1; then
  err "Node.js >= 20.9 is required but was not found.
       Install it from https://nodejs.org, via nvm (https://github.com/nvm-sh/nvm),
       or your package manager, then re-run this installer."
fi
if ! node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit((a>20||(a===20&&b>=9))?0:1)'; then
  err "Node $(node -p 'process.versions.node') found, but claude-directory needs >= 20.9."
fi

# JSON parsing leans on Node (already required), which is more robust than
# hand-rolled sh/jq parsing of the registry manifest.
json_field() { node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{const j=JSON.parse(d);const v=process.argv[1].split(".").reduce((o,k)=>(o==null?o:o[k]),j);process.stdout.write(v==null?"":String(v))})' "$1"; }

# --- resolve version, tarball, checksum -------------------------------------
TAG="${1:-latest}"
step "Resolving $PKG@$TAG…"
META="$(dl_stdout "$REGISTRY/$PKG/$TAG")" || err "Could not reach the npm registry at $REGISTRY."

VERSION="$(printf '%s' "$META" | json_field version)"
TARBALL="$(printf '%s' "$META" | json_field dist.tarball)"
INTEGRITY="$(printf '%s' "$META" | json_field dist.integrity)"
SHASUM="$(printf '%s' "$META" | json_field dist.shasum)"
[ -n "$VERSION" ] && [ -n "$TARBALL" ] || err "'$TAG' did not resolve to a published version (is $PKG published yet?)."
info "  version $VERSION"

# --- download + verify ------------------------------------------------------
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT INT TERM
TGZ="$TMP/pkg.tgz"
step "Downloading tarball…"
dl_file "$TARBALL" "$TGZ" || err "Download failed: $TARBALL"

verify_ok=0
case "$INTEGRITY" in
  sha512-*)
    if command -v openssl >/dev/null 2>&1; then
      expected="${INTEGRITY#sha512-}"
      actual="$(openssl dgst -sha512 -binary "$TGZ" | openssl base64 -A)"
      [ "$actual" = "$expected" ] || err "Checksum verification failed (sha512 mismatch)."
      verify_ok=1
    fi
    ;;
esac
if [ "$verify_ok" -eq 0 ] && [ -n "$SHASUM" ]; then
  if command -v shasum >/dev/null 2>&1; then actual="$(shasum -a 1 "$TGZ" | cut -d' ' -f1)"
  elif command -v sha1sum >/dev/null 2>&1; then actual="$(sha1sum "$TGZ" | cut -d' ' -f1)"
  else actual=""; fi
  if [ -n "$actual" ]; then
    [ "$actual" = "$SHASUM" ] || err "Checksum verification failed (sha1 mismatch)."
    verify_ok=1
  fi
fi
[ "$verify_ok" -eq 1 ] || info "  ${DIM}(skipped checksum: no openssl/shasum available)${RESET}"

# --- install ----------------------------------------------------------------
step "Installing to $DATA_DIR…"
DEST="$DATA_DIR/versions/$VERSION"
mkdir -p "$DATA_DIR/versions" "$BIN_DIR"
tar -xzf "$TGZ" -C "$TMP"                 # npm tarballs extract to $TMP/package
[ -d "$TMP/package" ] || err "Unexpected tarball layout (no package/ directory)."
rm -rf "$DEST"; mkdir -p "$DEST"
cp -R "$TMP/package/." "$DEST/"
ln -sfn "$DEST" "$DATA_DIR/current"

LAUNCHER="$BIN_DIR/$BIN_NAME"
cat > "$LAUNCHER" <<EOF
#!/bin/sh
exec node "$DATA_DIR/current/bin/claude-directory.js" "\$@"
EOF
chmod +x "$LAUNCHER"

# --- PATH -------------------------------------------------------------------
added_rc=""
case ":$PATH:" in
  *":$BIN_DIR:"*) : ;;
  *)
    shell_name="$(basename "${SHELL:-sh}")"
    case "$shell_name" in
      zsh)  rc="$HOME/.zshrc" ;;
      bash) [ "$(uname -s)" = "Darwin" ] && rc="$HOME/.bash_profile" || rc="$HOME/.bashrc" ;;
      *)    rc="$HOME/.profile" ;;
    esac
    if ! { [ -f "$rc" ] && grep -q '\.local/bin' "$rc"; }; then
      printf '\n# Added by claude-directory installer\nexport PATH="$HOME/.local/bin:$PATH"\n' >> "$rc"
      added_rc="$rc"
    fi
    ;;
esac

# --- done -------------------------------------------------------------------
info ""
info "${GREEN}✓${RESET} ${BOLD}claude-directory $VERSION installed${RESET}"
info ""
if [ -n "$added_rc" ]; then
  info "Added ~/.local/bin to your PATH in $added_rc."
  info "Restart your shell (or: ${BOLD}source $added_rc${RESET}) then run:"
else
  info "Run:"
fi
info "  ${BOLD}claude-directory start${RESET}     # dashboard at http://localhost:4849"
info ""
info "${DIM}Uninstall: rm -rf \"$DATA_DIR\" \"$LAUNCHER\"${RESET}"
