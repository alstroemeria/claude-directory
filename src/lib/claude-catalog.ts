/**
 * Vendored, plain-data copy of the curated `.claude` directory model that powers
 * the interactive `ClaudeExplorer` on the official docs page
 * (https://code.claude.com/docs/en/claude-directory). We deliberately adopt the
 * docs' color palette, icon kinds, and copy so Explain mode reads like the docs.
 *
 * JSX from the source was converted to markdown strings: `<C>x</C>` → `` `x` ``,
 * `<A href="/en/foo">bar</A>` → `[bar](https://code.claude.com/docs/en/foo)`.
 * Content drift from the live docs is acceptable — every panel links to the
 * node's `docsLink` so the reader can always reach the current source of truth.
 */

const DOCS = "https://code.claude.com/docs";
const APP_DATA = `${DOCS}/en/claude-directory#application-data`;

export type CatalogIconKind = "md" | "json" | "folder";
export type CatalogBadge = "committed" | "gitignored" | "local";
export type CatalogBadgeKey = CatalogBadge | "autogen";

export type CatalogNode = {
  id: string;
  /** Display label, e.g. "CLAUDE.md" or "rules/". */
  label: string;
  /** Filesystem name matched against a real dir entry, e.g. "rules". */
  name: string;
  type: "file" | "folder";
  icon: CatalogIconKind;
  /** Concrete hex color adopted from the docs palette. */
  color: string;
  badge?: CatalogBadge;
  /** Claude Code writes/maintains this path itself. */
  autogen?: boolean;
  oneLiner?: string;
  /** Markdown. When the file loads / is read. */
  when?: string;
  /** Markdown (paragraphs joined by blank lines). */
  description?: string;
  /** Markdown bullets: common keys / notable contents. */
  contains?: string[];
  /** Markdown bullets. */
  tips?: string[];
  /** Markdown, shown above the example. */
  exampleIntro?: string;
  /** Raw example file contents, shown verbatim with a copy button. */
  example?: string;
  /** Absolute docs URL. */
  docsLink?: string;
  children?: CatalogNode[];
};

/**
 * Badge palette from the docs (`--ce-badge-*`), with light/dark hexes. The
 * matching CSS variables are declared in globals.css so the tree/panel can read
 * the theme-correct color without any client-side theme probing.
 */
export const BADGE_STYLES: Record<
  CatalogBadgeKey,
  { label: string; light: string; dark: string; cssVar: string }
> = {
  committed: { label: "committed", light: "#3d6b2e", dark: "#6fa85c", cssVar: "--cat-badge-committed" },
  gitignored: { label: "gitignored", light: "#b85c3a", dark: "#e08a60", cssVar: "--cat-badge-gitignored" },
  local: { label: "local only", light: "#5e5d59", dark: "#9c9a92", cssVar: "--cat-badge-local" },
  autogen: { label: "Claude writes", light: "#b07520", dark: "#e8a45c", cssVar: "--cat-badge-autogen" },
};

/** Neutral gray standing in for the docs' `var(--ce-text-3)`; the accent for `var(--ce-accent)`. */
const NEUTRAL = "#83817A";
const ACCENT = "#D97757";

/** The effective badge dot for a node: "Claude writes" wins over commit status. */
export function badgeKeyFor(node: CatalogNode): CatalogBadgeKey | null {
  if (node.autogen) return "autogen";
  return node.badge ?? null;
}

// ---------------------------------------------------------------------------
// Project scope — files under a repository root and its `.claude/` directory.
// ---------------------------------------------------------------------------

const projectDotClaudeChildren: CatalogNode[] = [
  {
    id: "settings-json",
    label: "settings.json",
    name: "settings.json",
    type: "file",
    icon: "json",
    color: NEUTRAL,
    badge: "committed",
    oneLiner: "Permissions, hooks, and configuration",
    when: "Overrides global `~/.claude/settings.json`. Local settings, CLI flags, and managed settings override this.",
    description:
      "Settings that Claude Code applies directly. Permissions control which commands and tools Claude can use; hooks run your scripts at specific points in a session. Unlike CLAUDE.md, which Claude reads as guidance, these are enforced whether Claude follows them or not.",
    contains: [
      `[permissions](${DOCS}/en/permissions): allow, deny, or prompt before Claude uses specific tools or commands`,
      `[hooks](${DOCS}/en/hooks): run your own scripts on events like before a tool call or after a file edit`,
      `[statusLine](${DOCS}/en/statusline): customize the line shown at the bottom while Claude works`,
      `[model](${DOCS}/en/settings#available-settings): pick a default model for this project`,
      `[env](${DOCS}/en/settings#environment-variables): environment variables set in every session`,
      `[outputStyle](${DOCS}/en/output-styles): select a custom system-prompt style from output-styles/`,
    ],
    tips: [
      "Bash permission patterns support wildcards: `Bash(npm test *)` matches any command starting with `npm test`",
      "Array settings like `permissions.allow` combine across all scopes; scalar settings like `model` use the most specific value",
    ],
    exampleIntro:
      "This example allows `npm test` and `npm run` commands without prompting, blocks `rm -rf`, and runs Prettier on files after Claude edits or writes them.",
    example: `{
  "permissions": {
    "allow": [
      "Bash(npm test *)",
      "Bash(npm run *)"
    ],
    "deny": [
      "Bash(rm -rf *)"
    ]
  },
  "hooks": {
    "PostToolUse": [{
      "matcher": "Edit|Write",
      "hooks": [{
        "type": "command",
        "command": "jq -r '.tool_input.file_path' | xargs npx prettier --write"
      }]
    }]
  }
}`,
    docsLink: `${DOCS}/en/settings`,
  },
  {
    id: "settings-local-json",
    label: "settings.local.json",
    name: "settings.local.json",
    type: "file",
    icon: "json",
    color: NEUTRAL,
    badge: "gitignored",
    oneLiner: "Your personal settings overrides for this project",
    when: "Highest of the user-editable settings files; CLI flags and managed settings still take precedence.",
    description:
      "Personal settings that take precedence over the project defaults. Same JSON format as settings.json, but not committed. Use this when you need different permissions or defaults than the team config.",
    tips: [
      "Same schema as settings.json. Array settings like `permissions.allow` combine across scopes; scalar settings like `model` use the local value",
      "Claude Code adds this file to `~/.config/git/ignore` the first time it writes one. To share the ignore rule with your team, also add it to the project `.gitignore`",
    ],
    exampleIntro: "This example adds Docker permissions on top of whatever the team settings.json allows.",
    example: `{
  "permissions": {
    "allow": [
      "Bash(docker *)"
    ]
  }
}`,
    docsLink: `${DOCS}/en/settings`,
  },
  {
    id: "rules",
    label: "rules/",
    name: "rules",
    type: "folder",
    icon: "folder",
    color: "#9B7BC4",
    oneLiner: "Topic-scoped instructions, optionally gated by file paths",
    when: "Rules without `paths:` load at session start. Rules with `paths:` load when a matching file enters context.",
    description:
      "Project instructions split into topic files that can load conditionally based on file paths. A rule without `paths:` frontmatter loads at session start like CLAUDE.md; a rule with `paths:` loads only when Claude reads a matching file.\n\nLike CLAUDE.md, rules are guidance Claude reads, not configuration Claude Code enforces. For guaranteed behavior use [hooks](" +
      DOCS +
      "/en/hooks) or [permissions](" +
      DOCS +
      "/en/permissions).",
    tips: [
      "Use `paths:` frontmatter with globs to scope rules to directories or file types",
      "Subdirectories work: `.claude/rules/frontend/react.md` is discovered automatically",
      "When CLAUDE.md approaches 200 lines, start splitting into rules",
    ],
    exampleIntro:
      "An example rule scoped to test files. The `paths:` globs in the frontmatter define which files trigger it; for other files, this rule is never loaded.",
    example: `---
paths:
  - "**/*.test.ts"
  - "**/*.test.tsx"
---

# Testing Rules

- Use descriptive test names: "should [expected] when [condition]"
- Mock external dependencies, not internal modules
- Clean up side effects in afterEach`,
    docsLink: `${DOCS}/en/memory#organize-rules-with-claude/rules/`,
  },
  {
    id: "skills",
    label: "skills/",
    name: "skills",
    type: "folder",
    icon: "folder",
    color: "#D4A843",
    oneLiner: "Reusable prompts you or Claude invoke by name",
    when: "Invoked with `/skill-name` or when Claude matches the task to a skill.",
    description:
      "Each skill is a folder with a SKILL.md file plus any supporting files it needs. By default, both you and Claude can invoke a skill. Use frontmatter to control that: `disable-model-invocation: true` for user-only workflows like `/deploy`, or `user-invocable: false` to hide from the `/` menu while Claude can still invoke it.",
    tips: [
      "Skills accept arguments: `/deploy staging` passes \"staging\" as `$ARGUMENTS`. Use `$0`, `$1`, and so on for positional access",
      "The `description` frontmatter determines when Claude auto-invokes the skill",
      "Bundle reference docs alongside SKILL.md. Claude knows the skill directory path and can read supporting files when you mention them",
    ],
    exampleIntro:
      "A skill is a folder with a SKILL.md entrypoint (`skills/security-review/SKILL.md` → `/security-review`). This one is user-invocable only. The `!` + backtick line runs a shell command and injects its output; `$ARGUMENTS` substitutes what you typed after the name.",
    example: `---
description: Reviews code changes for security vulnerabilities, authentication gaps, and injection risks
disable-model-invocation: true
argument-hint: <branch-or-path>
---

## Diff to review

!\`git diff $ARGUMENTS\`

Audit the changes above for:

1. Injection vulnerabilities (SQL, XSS, command)
2. Authentication and authorization gaps
3. Hardcoded secrets or credentials

Use checklist.md in this skill directory for the full review checklist.

Report findings with severity ratings and remediation steps.`,
    docsLink: `${DOCS}/en/skills`,
  },
  {
    id: "commands",
    label: "commands/",
    name: "commands",
    type: "folder",
    icon: "folder",
    color: "#788C5D",
    oneLiner: "Single-file prompts invoked with `/name`",
    when: "User types `/command-name`.",
    description:
      "A file at `commands/deploy.md` creates `/deploy` the same way a skill at `skills/deploy/SKILL.md` does, and both can be auto-invoked by Claude. Skills use a directory with SKILL.md, letting you bundle reference docs, templates, or scripts alongside the prompt.\n\nCommands and skills are now the same mechanism. For new workflows, use [skills/](" +
      DOCS +
      "/en/skills) instead: same `/name` invocation, plus you can bundle supporting files.",
    tips: [
      "Use `$ARGUMENTS` in the file to accept parameters: `/fix-issue 123`",
      "If a skill and command share a name, the skill takes precedence",
      "New commands should usually be skills instead; commands remain supported",
    ],
    exampleIntro:
      "An example command for fixing a GitHub issue. Type `/fix-issue 123` and the `!` + backtick line runs `gh issue view 123`, injecting the output before Claude sees it.",
    example: `---
argument-hint: <issue-number>
---

!\`gh issue view $ARGUMENTS\`

Investigate and fix the issue above.

1. Trace the bug to its root cause
2. Implement the fix
3. Write or update tests
4. Summarize what you changed and why`,
    docsLink: `${DOCS}/en/skills`,
  },
  {
    id: "output-styles",
    label: "output-styles/",
    name: "output-styles",
    type: "folder",
    icon: "folder",
    color: "#5AA7A7",
    oneLiner: "Project-scoped output styles, if your team shares any",
    when: "Applied at session start when selected via the outputStyle setting.",
    description:
      "Output styles are usually personal, so most live in `~/.claude/output-styles/`. Put one here if your team shares a style, like a review mode everyone uses. See the Global scope for the full explanation and example.",
    docsLink: `${DOCS}/en/output-styles`,
  },
  {
    id: "agents",
    label: "agents/",
    name: "agents",
    type: "folder",
    icon: "folder",
    color: "#C46686",
    oneLiner: "Specialized subagents with their own context window",
    when: "Runs in its own context window when you or Claude invoke it.",
    description:
      "Each markdown file defines a subagent with its own system prompt, tool access, and optionally its own model. Subagents run in a fresh context window, keeping the main conversation clean. Useful for parallel work or isolated tasks.",
    tips: [
      "Each agent gets a fresh context window, separate from your main session",
      "Restrict tool access per agent with the `tools:` frontmatter field",
      "Type @ and pick an agent from the autocomplete to delegate directly",
    ],
    exampleIntro:
      "An example subagent restricted to read-only tools. The `description` frontmatter tells Claude when to delegate to it; `tools:` limits it to Read, Grep, and Glob. The body becomes the subagent's system prompt.",
    example: `---
name: code-reviewer
description: Reviews code for correctness, security, and maintainability
tools: Read, Grep, Glob
---

You are a senior code reviewer. Review for:

1. Correctness: logic errors, edge cases, null handling
2. Security: injection, auth bypass, data exposure
3. Maintainability: naming, complexity, duplication

Every finding must include a concrete fix.`,
    docsLink: `${DOCS}/en/sub-agents`,
  },
  {
    id: "workflows",
    label: "workflows/",
    name: "workflows",
    type: "folder",
    icon: "folder",
    color: "#C46686",
    oneLiner: "Dynamic workflow scripts that orchestrate many subagents",
    when: "Loaded at startup; each file becomes a /<name> command.",
    description:
      "Each `.js` file is a [dynamic workflow](" +
      DOCS +
      "/en/workflows): a script the runtime executes to spawn and coordinate many subagents. Workflows are written by Claude and saved here from `/workflows` rather than authored from scratch.",
    tips: [
      "Save a run from `/workflows` with `s` to create one of these",
      "A project workflow takes precedence over a personal one in `~/.claude/workflows/` with the same name",
    ],
    docsLink: `${DOCS}/en/workflows`,
  },
  {
    id: "agent-memory",
    label: "agent-memory/",
    name: "agent-memory",
    type: "folder",
    icon: "folder",
    color: "#C46686",
    badge: "committed",
    autogen: true,
    oneLiner: "Subagent persistent memory, separate from your main session auto memory",
    when: "First 200 lines (capped at 25KB) of MEMORY.md loaded into the subagent system prompt when it runs.",
    description:
      "Subagents with `memory: project` in their frontmatter get a dedicated memory directory here. This is distinct from your main session auto memory at `~/.claude/projects/`: each subagent reads and writes its own MEMORY.md, not yours.",
    tips: [
      "Only created for subagents that set the `memory:` frontmatter field",
      "Meant to be shared with your team. For memory out of version control use `memory: local`; for cross-project memory use `memory: user`, which writes to `~/.claude/agent-memory/`",
    ],
    exampleIntro:
      "The subagent writes and maintains its own MEMORY.md; you don't edit it. It reads it at the start of each task and writes back what it learns.",
    example: `# code-reviewer memory

## Patterns seen
- Project uses custom Result<T, E> type, not exceptions
- Auth middleware expects Bearer token in Authorization header
- Tests use factory functions in test/factories/

## Recurring issues
- Missing null checks on API responses (src/api/*)
- Unhandled promise rejections in background jobs`,
    docsLink: `${DOCS}/en/sub-agents#enable-persistent-memory`,
  },
];

export const projectCatalog: CatalogNode[] = [
  {
    id: "claude-md",
    label: "CLAUDE.md",
    name: "CLAUDE.md",
    type: "file",
    icon: "md",
    color: "#6A9BCC",
    badge: "committed",
    oneLiner: "Project instructions Claude reads every session",
    when: "Loaded into context at the start of every session.",
    description:
      "Project-specific instructions that shape how Claude works in this repository. Put your conventions, common commands, and architectural context here so Claude operates with the same assumptions your team does.",
    tips: [
      "Target under 200 lines. Longer files still load in full but may reduce adherence",
      "If something only matters for specific tasks, move it to a [skill](" +
        DOCS +
        "/en/skills) or a path-scoped [rule](" +
        DOCS +
        "/en/memory#organize-rules-with-claude/rules/) so it loads only when needed",
      "List the commands you run most, like build, test, and format, so Claude knows them without you spelling them out each time",
      "Run `/memory` to open and edit CLAUDE.md from within a session",
      "Also works at `.claude/CLAUDE.md` if you prefer to keep the project root clean",
    ],
    exampleIntro:
      "This example is for a TypeScript and React project. It lists the build and test commands, the framework conventions Claude should follow, and project-specific rules.",
    example: `# Project conventions

## Commands
- Build: \`npm run build\`
- Test: \`npm test\`
- Lint: \`npm run lint\`

## Stack
- TypeScript with strict mode
- React 19, functional components only

## Rules
- Named exports, never default exports
- Tests live next to source: \`foo.ts\` -> \`foo.test.ts\`
- All API routes return \`{ data, error }\` shape`,
    docsLink: `${DOCS}/en/memory`,
  },
  {
    id: "claude-local-md",
    label: "CLAUDE.local.md",
    name: "CLAUDE.local.md",
    type: "file",
    icon: "md",
    color: "#6A9BCC",
    badge: "gitignored",
    oneLiner: "Your private, uncommitted project instructions",
    when: "Loaded alongside CLAUDE.md at the start of every session in this project.",
    description:
      "Personal instructions for this project that you don't want to commit. Loaded alongside `CLAUDE.md`. Create it manually and add it to `.gitignore`.",
    example: `# Private notes for this project

- Staging DB creds are in ~/.secrets/this-project.env
- Skip the flaky integration suite locally: \`npm test -- --ignore=integration\``,
    docsLink: `${DOCS}/en/memory`,
  },
  {
    id: "mcp-json",
    label: ".mcp.json",
    name: ".mcp.json",
    type: "file",
    icon: "json",
    color: "#9B7BC4",
    badge: "committed",
    oneLiner: "Project-scoped MCP servers, shared with your team",
    when: "Servers connect when the session begins. Tool schemas are deferred by default and load on demand via [tool search](" +
      DOCS +
      "/en/mcp#scale-with-mcp-tool-search).",
    description:
      "Configures Model Context Protocol (MCP) servers that give Claude access to external tools: databases, APIs, browsers, and more. This file holds the project-scoped servers your whole team uses. Personal servers you want to keep to yourself go in `~/.claude.json` instead.",
    tips: [
      "Use environment variable references for secrets: `${GITHUB_TOKEN}`",
      "Lives at the project root, not inside `.claude/`",
      "For servers only you need, run `claude mcp add --scope user`. This writes to `~/.claude.json` instead of `.mcp.json`",
    ],
    exampleIntro:
      "This example configures the GitHub MCP server. The `${GITHUB_TOKEN}` reference is read from your shell environment when Claude Code starts the server, so the token never lands in the file.",
    example: `{
  "mcpServers": {
    "github": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-github"],
      "env": {
        "GITHUB_TOKEN": "\${GITHUB_TOKEN}"
      }
    }
  }
}`,
    docsLink: `${DOCS}/en/mcp`,
  },
  {
    id: "worktreeinclude",
    label: ".worktreeinclude",
    name: ".worktreeinclude",
    type: "file",
    icon: "md",
    color: "#8FA876",
    badge: "committed",
    oneLiner: "Gitignored files to copy into new worktrees",
    when: "Read when Claude creates a git worktree via `--worktree`, the `EnterWorktree` tool, or subagent `isolation: worktree`.",
    description:
      "Lists gitignored files to copy from your main repository into each new worktree. Worktrees are fresh checkouts, so untracked files like `.env` are missing by default. Patterns here use `.gitignore` syntax. Only files that match a pattern and are also gitignored get copied, so tracked files are never duplicated.",
    tips: [
      "Lives at the project root, not inside `.claude/`",
      "Git-only: if you configure a [WorktreeCreate hook](" +
        DOCS +
        "/en/hooks#worktreecreate) for a different VCS, this file is not read",
      "Also applies to parallel sessions in the [desktop app](" +
        DOCS +
        "/en/desktop#work-in-parallel-with-sessions)",
    ],
    exampleIntro:
      "This example copies your local environment files and a secrets config into every worktree Claude creates. Comments start with # and blank lines are ignored, same as .gitignore.",
    example: `# Local environment
.env
.env.local

# API credentials
config/secrets.json`,
    docsLink: `${DOCS}/en/worktrees#copy-gitignored-files-into-worktrees`,
  },
  {
    id: "dot-claude",
    label: ".claude/",
    name: ".claude",
    type: "folder",
    icon: "folder",
    color: ACCENT,
    oneLiner: "Project-level configuration, rules, and extensions",
    description:
      "Everything Claude Code reads that is specific to this project. If you use git, commit most files here so your team shares them; a few, like settings.local.json, are automatically gitignored. Each file's badge shows which.",
    docsLink: `${DOCS}/en/claude-directory`,
    children: projectDotClaudeChildren,
  },
];

// ---------------------------------------------------------------------------
// Global scope — files directly under ~/.claude/.
// ---------------------------------------------------------------------------

export const globalCatalog: CatalogNode[] = [
  {
    id: "global-claude-md",
    label: "CLAUDE.md",
    name: "CLAUDE.md",
    type: "file",
    icon: "md",
    color: "#6A9BCC",
    badge: "local",
    oneLiner: "Personal preferences across every project",
    when: "Loaded at the start of every session, in every project.",
    description:
      "Your global instruction file. Loaded alongside the project CLAUDE.md at session start, so both are in context together. When instructions conflict, project-level instructions take priority. Keep this to preferences that apply everywhere: response style, commit format, personal conventions.",
    tips: [
      "Keep it short since it loads into context for every project, alongside that project's own CLAUDE.md",
      "Good for response style, commit format, and personal conventions",
    ],
    example: `# Global preferences

- Keep explanations concise
- Use conventional commit format
- Show the terminal command to verify changes
- Prefer composition over inheritance`,
    docsLink: `${DOCS}/en/memory`,
  },
  {
    id: "global-settings",
    label: "settings.json",
    name: "settings.json",
    type: "file",
    icon: "json",
    color: NEUTRAL,
    badge: "local",
    oneLiner: "Default settings for all projects",
    when: "Your defaults. Project and local settings.json override any keys you also set there.",
    description:
      "Same keys as project `settings.json`: permissions, hooks, model, environment variables, and the rest. Put settings here that you want in every project, like permissions you always allow, a preferred model, or a notification hook.\n\nSettings follow a precedence order: project `settings.json` overrides any matching keys you set here. This differs from CLAUDE.md, where global and project files are both loaded into context rather than merged key by key.",
    example: `{
  "permissions": {
    "allow": [
      "Bash(git log *)",
      "Bash(git diff *)"
    ]
  }
}`,
    docsLink: `${DOCS}/en/settings`,
  },
  {
    id: "keybindings",
    label: "keybindings.json",
    name: "keybindings.json",
    type: "file",
    icon: "json",
    color: NEUTRAL,
    badge: "local",
    oneLiner: "Custom keyboard shortcuts",
    when: "Read at session start and hot-reloaded when you edit the file.",
    description:
      "Rebind keyboard shortcuts in the interactive CLI. Run `/keybindings` to create or open this file with a schema reference. Ctrl+C, Ctrl+D, Ctrl+M, and Caps Lock are reserved and cannot be rebound.",
    exampleIntro:
      "This example binds `Ctrl+E` to open your external editor and unbinds `Ctrl+U` by setting it to `null`. The `context` field scopes bindings to a specific part of the CLI.",
    example: `{
  "$schema": "https://www.schemastore.org/claude-code-keybindings.json",
  "$docs": "https://code.claude.com/docs/en/keybindings",
  "bindings": [
    {
      "context": "Chat",
      "bindings": {
        "ctrl+e": "chat:externalEditor",
        "ctrl+u": null
      }
    }
  ]
}`,
    docsLink: `${DOCS}/en/keybindings`,
  },
  {
    id: "themes",
    label: "themes/",
    name: "themes",
    type: "folder",
    icon: "folder",
    color: "#5AA7A7",
    oneLiner: "Custom color themes",
    when: "Read at session start and hot-reloaded when files change. Listed in `/theme`.",
    description:
      "Each `.json` file defines a custom color theme: a built-in `base` preset plus an `overrides` map of color tokens. Create one interactively with `/theme` or write the JSON by hand. Selecting a custom theme stores `custom:<slug>` as your theme preference.",
    example: `{
  "name": "Dracula",
  "base": "dark",
  "overrides": {
    "claude": "#bd93f9",
    "error": "#ff5555",
    "success": "#50fa7b"
  }
}`,
    docsLink: `${DOCS}/en/terminal-config#create-a-custom-theme`,
  },
  {
    id: "global-rules",
    label: "rules/",
    name: "rules",
    type: "folder",
    icon: "folder",
    color: "#9B7BC4",
    oneLiner: "User-level rules that apply to every project",
    when: "Rules without `paths:` load at session start. Rules with `paths:` load when a matching file enters context.",
    description:
      "Same as project `.claude/rules/` but applies everywhere. Use this for conventions you want across all your work, like personal code style or commit message format.",
    exampleIntro:
      "A rule with `paths:` frontmatter loads only when Claude reads a matching file. Without `paths:`, it loads every session like CLAUDE.md.",
    example: `---
paths:
  - "**/*.test.ts"
---

# Testing Rules

- Use descriptive test names: "should [expected] when [condition]"
- Mock external dependencies, not internal modules`,
    docsLink: `${DOCS}/en/memory#organize-rules-with-claude/rules/`,
  },
  {
    id: "global-skills",
    label: "skills/",
    name: "skills",
    type: "folder",
    icon: "folder",
    color: "#D4A843",
    oneLiner: "Personal skills available in every project",
    when: "Invoked with `/skill-name` in any project.",
    description:
      "Skills you built for yourself that work everywhere. Same structure as project skills: each is a folder with SKILL.md, scoped to your user account instead of a single project.",
    exampleIntro: "Each skill is a folder with a SKILL.md entrypoint. This one is user-invocable only.",
    example: `---
description: Reviews code changes for security vulnerabilities and injection risks
disable-model-invocation: true
argument-hint: <branch-or-path>
---

## Diff to review

!\`git diff $ARGUMENTS\`

Audit the changes above for injection, auth gaps, and hardcoded secrets.
Report findings with severity ratings and remediation steps.`,
    docsLink: `${DOCS}/en/skills`,
  },
  {
    id: "global-commands",
    label: "commands/",
    name: "commands",
    type: "folder",
    icon: "folder",
    color: "#788C5D",
    oneLiner: "Personal single-file commands available in every project",
    when: "User types `/command-name` in any project.",
    description:
      "Same as project commands/ but scoped to your user account. Each markdown file becomes a command available everywhere.\n\nCommands and skills are now the same mechanism. For new workflows, use [skills/](" +
      DOCS +
      "/en/skills) instead: same `/name` invocation, plus you can bundle supporting files.",
    docsLink: `${DOCS}/en/skills`,
  },
  {
    id: "global-output-styles",
    label: "output-styles/",
    name: "output-styles",
    type: "folder",
    icon: "folder",
    color: "#5AA7A7",
    oneLiner: "Custom system-prompt sections that adjust how Claude works",
    when: "Applied at session start when selected via the outputStyle setting.",
    description:
      "Each markdown file defines an output style: a section appended to the system prompt that, by default, also drops the built-in software-engineering task instructions. Use this to adapt Claude Code for uses beyond coding, or to add teaching or review modes.\n\nSelect a built-in or custom style with `/config` or the `outputStyle` key in settings. Project-level styles with the same name take precedence.",
    tips: [
      "Built-in styles Explanatory and Learning are included with Claude Code; custom styles go here",
      "Set `keep-coding-instructions: true` in frontmatter to keep the default task instructions alongside your additions",
      "Changes take effect on the next session since the system prompt is fixed at startup for caching",
    ],
    exampleIntro:
      "This style appends instructions to the system prompt and leaves small changes for you. Select it by setting `outputStyle` to the filename without .md.",
    example: `---
description: Explains reasoning and asks you to implement small pieces
keep-coding-instructions: true
---

After completing each task, add a brief "Why this approach" note
explaining the key design decision.

When a change is under 10 lines, ask the user to implement it
themselves by leaving a TODO(human) marker instead of writing it.`,
    docsLink: `${DOCS}/en/output-styles`,
  },
  {
    id: "global-agents",
    label: "agents/",
    name: "agents",
    type: "folder",
    icon: "folder",
    color: "#C46686",
    oneLiner: "Personal subagents available in every project",
    when: "Claude delegates or you @-mention in any project.",
    description: "Subagents defined here are available across all your projects. Same format as project agents.",
    exampleIntro: "Each markdown file defines a subagent with its own prompt and tool access.",
    example: `---
name: code-reviewer
description: Reviews code for correctness, security, and maintainability
tools: Read, Grep, Glob
---

You are a senior code reviewer. Every finding must include a concrete fix.`,
    docsLink: `${DOCS}/en/sub-agents`,
  },
  {
    id: "global-workflows",
    label: "workflows/",
    name: "workflows",
    type: "folder",
    icon: "folder",
    color: "#C46686",
    oneLiner: "Personal dynamic workflows available in every project",
    when: "Loaded at startup; each file becomes a /<name> command.",
    description:
      "Workflow scripts saved here are available across all your projects. A project workflow with the same name in `.claude/workflows/` takes precedence.",
    docsLink: `${DOCS}/en/workflows`,
  },
  {
    id: "global-agent-memory",
    label: "agent-memory/",
    name: "agent-memory",
    type: "folder",
    icon: "folder",
    color: "#C46686",
    autogen: true,
    oneLiner: "Persistent memory for subagents with `memory: user`",
    when: "Loaded into the subagent system prompt when the subagent starts.",
    description:
      "Subagents with `memory: user` in their frontmatter store knowledge here that persists across all projects. For project-scoped subagent memory, see `.claude/agent-memory/` instead.",
    docsLink: `${DOCS}/en/sub-agents#enable-persistent-memory`,
  },
  {
    id: "global-projects",
    label: "projects/",
    name: "projects",
    type: "folder",
    icon: "folder",
    color: "#E8A45C",
    autogen: true,
    oneLiner: "Auto memory and session transcripts, per project",
    when: "MEMORY.md loaded at session start; topic files read on demand.",
    description:
      "Auto memory lets Claude accumulate knowledge across sessions without you writing anything. Claude saves notes as it works: build commands, debugging insights, architecture notes. Each project gets its own memory directory keyed by the repository path.\n\nThis directory also holds the full conversation transcripts Claude Code writes as you work — `projects/<project>/<session>.jsonl` — plus subagent transcripts and spilled tool results. Transcripts are plaintext and auto-cleaned after `cleanupPeriodDays` (default 30); auto memory under `memory/` is kept until you delete it.",
    tips: [
      "Auto memory is on by default. Toggle with `/memory` or `autoMemoryEnabled` in settings",
      "MEMORY.md is the index loaded each session. The first 200 lines, or 25KB, whichever comes first, are read",
      "Transcripts are plaintext: anything a tool reads (a `.env`, a printed credential) is written here in the clear",
    ],
    exampleIntro:
      "Claude writes and maintains a MEMORY.md index in each project's `memory/` directory — you don't edit it yourself.",
    example: `# Memory Index

## Project
- [build-and-test.md](build-and-test.md): npm run build (~45s), Vitest, dev server on 3001
- [architecture.md](architecture.md): API client singleton, refresh-token auth

## Reference
- [debugging.md](debugging.md): auth token rotation and DB connection troubleshooting`,
    docsLink: `${DOCS}/en/memory#auto-memory`,
  },
  {
    id: "app-history",
    label: "history.jsonl",
    name: "history.jsonl",
    type: "file",
    icon: "json",
    color: NEUTRAL,
    autogen: true,
    oneLiner: "Every prompt you've typed, for up-arrow recall",
    when: "Appended on each prompt; read for up-arrow history in the CLI.",
    description:
      "A running log of every prompt you've submitted, with a timestamp and the project path. Claude Code writes this as you work and reads it for up-arrow recall. Kept indefinitely — it is not covered by automatic cleanup. Plaintext: anything you typed is stored here in the clear.",
    docsLink: APP_DATA,
  },
  {
    id: "app-stats-cache",
    label: "stats-cache.json",
    name: "stats-cache.json",
    type: "file",
    icon: "json",
    color: NEUTRAL,
    autogen: true,
    oneLiner: "Aggregated token and cost counts for `/usage`",
    when: "Updated as you work; read by `/usage`.",
    description:
      "A cache of aggregated token and cost counts — the numbers shown by `/usage`. Claude Code maintains it automatically. Kept until you delete it; removing it only loses historical totals.",
    docsLink: APP_DATA,
  },
  {
    id: "app-plans",
    label: "plans/",
    name: "plans",
    type: "folder",
    icon: "folder",
    color: NEUTRAL,
    autogen: true,
    oneLiner: "Plan files written during plan mode",
    when: "Written when you use plan mode; read when you resume a plan.",
    description:
      "Markdown plans Claude writes while in [plan mode](" +
      DOCS +
      "/en/permission-modes). Auto-cleaned on startup once older than `cleanupPeriodDays` (default 30).",
    docsLink: APP_DATA,
  },
  {
    id: "app-tasks",
    label: "tasks/",
    name: "tasks",
    type: "folder",
    icon: "folder",
    color: NEUTRAL,
    autogen: true,
    oneLiner: "Per-session task lists written by the task tools",
    when: "Written as Claude tracks tasks in a session.",
    description:
      "Per-session task lists Claude Code writes via the task tools. Auto-cleaned on startup once older than `cleanupPeriodDays` (default 30).",
    docsLink: APP_DATA,
  },
  {
    id: "app-file-history",
    label: "file-history/",
    name: "file-history",
    type: "folder",
    icon: "folder",
    color: NEUTRAL,
    autogen: true,
    oneLiner: "Pre-edit file snapshots for checkpoint restore",
    when: "Written before Claude edits a file; read on checkpoint restore.",
    description:
      "Pre-edit snapshots of files Claude changed, used for [checkpoint restore](" +
      DOCS +
      "/en/checkpointing). Holds snapshots for the 100 most recent checkpoints. Auto-cleaned on startup once older than `cleanupPeriodDays`.",
    docsLink: APP_DATA,
  },
  {
    id: "app-shell-snapshots",
    label: "shell-snapshots/",
    name: "shell-snapshots",
    type: "folder",
    icon: "folder",
    color: NEUTRAL,
    autogen: true,
    oneLiner: "Shell aliases and functions captured at startup",
    when: "Captured at startup; applied by the Bash tool to each command.",
    description:
      "Aliases, functions, and shell options captured at startup and applied by the [Bash tool](" +
      DOCS +
      "/en/tools-reference#bash-tool-behavior) to each command. Removed on clean exit; the startup sweep clears any left after a crash.",
    docsLink: APP_DATA,
  },
  {
    id: "app-todos",
    label: "todos/",
    name: "todos",
    type: "folder",
    icon: "folder",
    color: NEUTRAL,
    autogen: true,
    oneLiner: "Legacy per-session todo lists (no longer written)",
    when: "Not written by current versions.",
    description:
      "A legacy directory from older versions of Claude Code. Current versions no longer write it; the startup sweep removes its contents and then the empty directory. Newer builds track task lists under `tasks/` instead.",
    docsLink: APP_DATA,
  },
  {
    id: "app-plugins",
    label: "plugins/",
    name: "plugins",
    type: "folder",
    icon: "folder",
    color: NEUTRAL,
    autogen: true,
    oneLiner: "Installed plugins and cloned marketplaces",
    when: "Managed by `claude plugin` commands; plugin code loaded at startup.",
    description:
      "Cloned marketplaces, installed plugin versions, and per-plugin data, managed by the `claude plugin` commands. Orphaned versions are deleted 7 days after a plugin update or uninstall. Don't delete this by hand — it holds your installed plugins.",
    docsLink: `${DOCS}/en/plugins-reference#plugin-caching-and-file-resolution`,
  },
];

// ---------------------------------------------------------------------------
// Lookups.
// ---------------------------------------------------------------------------

export type CatalogScope = "global" | "project";

export function catalogForScope(scope: CatalogScope): CatalogNode[] {
  return scope === "project" ? projectCatalog : globalCatalog;
}

/** Flatten a node list (depth-first) into a flat array, including children. */
export function flattenCatalog(nodes: CatalogNode[]): CatalogNode[] {
  const out: CatalogNode[] = [];
  const walk = (list: CatalogNode[]) => {
    for (const n of list) {
      out.push(n);
      if (n.children) walk(n.children);
    }
  };
  walk(nodes);
  return out;
}

/** Look up a node by id across both scopes (used to resolve ghost deep-links). */
export function findCatalogNode(scope: CatalogScope, id: string): CatalogNode | null {
  return flattenCatalog(catalogForScope(scope)).find((n) => n.id === id) ?? null;
}
