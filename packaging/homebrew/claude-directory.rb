require "language/node"

# Homebrew formula for claude-directory.
#
# This is the source-of-truth copy. The live formula must live in a Homebrew
# *tap* repo named `homebrew-tap` (so `brew install <user>/tap/claude-directory`
# works) at `Formula/claude-directory.rb`. See packaging/homebrew/README.md.
#
# `url` + `sha256` point at the published npm tarball and are bumped on each
# release (manually via ./bump.sh, or automatically by .github/workflows/release.yml
# when HOMEBREW_TAP_REPO is configured).
class ClaudeDirectory < Formula
  desc "Read-only local dashboard for exploring your Claude Code ~/.claude home"
  homepage "https://github.com/alstroemeria/claude-directory"
  url "https://registry.npmjs.org/@alstroemeria/claude-directory/-/claude-directory-0.1.0.tgz"
  sha256 "0000000000000000000000000000000000000000000000000000000000000000"
  license "MIT"

  depends_on "node"

  def install
    system "npm", "install", *std_npm_args
    bin.install_symlink Dir["#{libexec}/bin/*"]
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/claude-directory --version")
  end
end
