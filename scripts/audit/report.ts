// ── token-audit report skeleton ─────────────────────────────────────────────
//
// Renders TOKEN-AUDIT.md at the repo root (gitignored) with every figure from
// the collected dataset + the two lifetime caches filled in. Prose sections
// (1, 3, 5, 6) carry `<!-- NARRATIVE: … -->` placeholders for a human/agent to
// write into after reading the exemplar transcripts the tables point at.
//
//   pnpm audit:report

import { promises as fs } from "fs";
import path from "path";
import { claudeDir } from "../../src/lib/claude-paths";
import { resolveModel, type ModelFamily } from "../../src/lib/context-pricing";
import {
  clustersFile,
  CollectSummary,
  dedupeSessions,
  reportFile,
  SessionAuditLean,
  sessionsJsonl,
  summaryFile,
  wasteFile,
} from "./lib/schema";

const usd = (n: number): string => `$${(Math.round(n * 100) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const num = (n: number): string => Math.round(n).toLocaleString("en-US");
const pct = (n: number): string => `${(Math.round(n * 10) / 10).toFixed(1)}%`;

async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await fs.readFile(file, "utf8")) as T;
  } catch {
    return null;
  }
}

async function loadSessions(): Promise<SessionAuditLean[]> {
  const raw = await fs.readFile(sessionsJsonl, "utf8").catch(() => "");
  const out: SessionAuditLean[] = [];
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line) as SessionAuditLean);
    } catch {
      /* skip */
    }
  }
  return out;
}

const sessionCost = (s: SessionAuditLean): number => s.costUSD + s.sidechainCostUSD;

function dominantFamily(s: SessionAuditLean): ModelFamily {
  let best: ModelFamily = resolveModel(s.model);
  let vol = -1;
  for (const [m, t] of Object.entries(s.perModel)) {
    const v = t.inp + t.cw + t.cr + t.out;
    if (v > vol) {
      vol = v;
      best = resolveModel(m);
    }
  }
  return best;
}

function mdTable(headers: string[], rows: (string | number)[][]): string {
  const head = `| ${headers.join(" | ")} |`;
  const sep = `| ${headers.map(() => "---").join(" | ")} |`;
  const body = rows.map((r) => `| ${r.join(" | ")} |`).join("\n");
  return `${head}\n${sep}\n${body}`;
}

async function main(): Promise<void> {
  if (process.argv.includes("--help") || process.argv.includes("-h")) {
    process.stdout.write("token-audit report — render TOKEN-AUDIT.md from the collected dataset\n");
    return;
  }

  const rawSessions = await loadSessions();
  // collapse cross-project duplicate sessions (renamed project dirs) — must match analyze.ts
  const dedup = dedupeSessions(rawSessions);
  const sessions = dedup.kept;
  const summary = await readJson<CollectSummary>(summaryFile);
  const clustersDoc = await readJson<{
    clusters: {
      label: string;
      sessionCount: number;
      projectCount: number;
      costUSD: number;
      skillOverlap: Record<string, number>;
      installedSkillMatches: { skill: string; overlap: number; usedByMembers: boolean }[];
      exemplars: { key: string; file: string; title: string | null; costUSD: number }[];
    }[];
    bonusGroupings: {
      costBySlashCommand: { name: string; costUSD: number; sessions: number }[];
      costBySkill: { name: string; costUSD: number; sessions: number }[];
      reExploration: { projectPath: string; sessions: string[]; sharedFiles: string[]; costUSD: number }[];
    };
  }>(clustersFile);
  const waste = await readJson<Record<string, unknown>>(wasteFile);
  const stats = await readJson<{
    firstSessionDate?: string;
    lastComputedDate?: string;
    totalSessions?: number;
    totalMessages?: number;
    modelUsage?: Record<string, { inputTokens?: number; outputTokens?: number; cacheReadInputTokens?: number; cacheCreationInputTokens?: number }>;
  }>(path.join(claudeDir, "stats-cache.json"));

  if (sessions.length === 0 || !summary) {
    throw new Error("no dataset — run `pnpm audit:collect` and `pnpm audit:analyze` first");
  }

  // ── aggregates (deduped) ──────────────────────────────────────────────────
  // Recompute headline totals from the deduped set so they match the tables and
  // drop the cross-project double-count; summary.totals is the raw collect figure.
  const mainCost = sessions.reduce((a, s) => a + s.costUSD, 0);
  const sideCost = sessions.reduce((a, s) => a + s.sidechainCostUSD, 0);
  const noCacheCost = sessions.reduce((a, s) => a + s.costNoCacheUSD, 0);
  const cacheBanked = noCacheCost - mainCost;
  const totalCost = mainCost + sideCost;

  const byProject = new Map<string, { path: string; cost: number; sessions: number }>();
  const byFamily = new Map<ModelFamily, { cost: number; sessions: number }>();
  const byWeek = new Map<string, { cost: number; sessions: number }>();
  for (const s of sessions) {
    const c = sessionCost(s);
    const p = byProject.get(s.project) ?? { path: s.projectPath, cost: 0, sessions: 0 };
    p.cost += c;
    p.sessions += 1;
    byProject.set(s.project, p);

    const fam = dominantFamily(s);
    const f = byFamily.get(fam) ?? { cost: 0, sessions: 0 };
    f.cost += c;
    f.sessions += 1;
    byFamily.set(fam, f);

    if (s.week) {
      const w = byWeek.get(s.week) ?? { cost: 0, sessions: 0 };
      w.cost += c;
      w.sessions += 1;
      byWeek.set(s.week, w);
    }
  }

  const topProjects = [...byProject.values()].sort((a, b) => b.cost - a.cost).slice(0, 15);
  const familyRows = [...byFamily.entries()]
    .sort((a, b) => b[1].cost - a[1].cost)
    .map(([fam, v]) => [fam, num(v.sessions), usd(v.cost), pct((v.cost / totalCost) * 100)]);
  const weekRows = [...byWeek.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([w, v]) => [w, num(v.sessions), usd(v.cost)]);
  const topSessions = [...sessions].sort((a, b) => sessionCost(b) - sessionCost(a)).slice(0, 20);

  // ── document ─────────────────────────────────────────────────────────────
  const L: string[] = [];
  const p = (s = "") => L.push(s);

  p("# Token-Usage Audit");
  p("");
  const dedupTurns = sessions.reduce((a, s) => a + s.turns, 0);
  p(`_Generated ${summary.generatedAt} · window ${summary.window.firstDay} → ${summary.window.lastDay} · ${num(sessions.length)} sessions · ${num(dedupTurns)} turns (after excluding ${num(dedup.excludedCount)} cross-project duplicate sessions)_`);
  p("");
  p("> **All dollar figures are ESTIMATES** derived from the illustrative per-million-token");
  p("> rates in `src/lib/context-pricing.ts`. Rankings and relative shares are the robust");
  p("> claims; absolute dollars are directional. See the appendix for the pricing table.");
  p("");
  p(`**Headline (window):** ${usd(totalCost)} estimated total — ${usd(mainCost)} main thread + ${usd(sideCost)} sub-agents. Cache banked ${usd(cacheBanked)} vs a no-cache baseline of ${usd(noCacheCost)}.`);
  p("");

  // 1 ─────────────────────────────────────────────────────────────────────
  p("## 1. What's going surprisingly well");
  p("");
  p("<!-- NARRATIVE: lead with the wins the data volunteers — cache economics banked,");
  p("     skills that pay their rent (see cost-by-skill below), cheap-model sub-agent");
  p("     leverage (sidechain share by family), and the lifetime arc from stats-cache. -->");
  p("");
  p(`- **Cache economics banked:** ${usd(cacheBanked)} saved vs re-billing the full context uncached every turn (${pct((cacheBanked / Math.max(1, noCacheCost)) * 100)} of the no-cache baseline).`);
  if (stats) {
    p(`- **Lifetime arc (stats-cache):** first session ${stats.firstSessionDate?.slice(0, 10) ?? "?"}, ${num(stats.totalSessions ?? 0)} sessions / ${num(stats.totalMessages ?? 0)} messages lifetime (through ${stats.lastComputedDate ?? "?"}).`);
  }
  const skillRent = clustersDoc?.bonusGroupings.costBySkill?.slice(0, 8) ?? [];
  if (skillRent.length) {
    p("");
    p("**Skills carrying spend (attributed session cost):**");
    p("");
    p(mdTable(["Skill", "Sessions", "Est. $ (attributed)"], skillRent.map((s) => [s.name, num(s.sessions), usd(s.costUSD)])));
  }
  const sideShare = (waste?.sidechainShareByAgentType ?? {}) as Record<string, { costUSD: number; turns: number; byFamily: Record<string, number> }>;
  const sideRows = Object.entries(sideShare)
    .sort((a, b) => b[1].costUSD - a[1].costUSD)
    .slice(0, 10)
    .map(([t, v]) => [t, num(v.turns), usd(v.costUSD), Object.entries(v.byFamily).map(([f, c]) => `${f} ${usd(c)}`).join(", ")]);
  if (sideRows.length) {
    p("");
    p("**Sub-agent spend by agent type + family:**");
    p("");
    p(mdTable(["Agent type", "Turns", "Est. $", "By family"], sideRows));
  }
  p("");

  // 2 ─────────────────────────────────────────────────────────────────────
  p("## 2. Where the money goes");
  p("");
  p("**By project (top 15, dominant-family attribution):**");
  p("");
  p(mdTable(["Project", "Sessions", "Est. $", "% of total"], topProjects.map((x) => [x.path, num(x.sessions), usd(x.cost), pct((x.cost / totalCost) * 100)])));
  p("");
  p("**By model family (session cost attributed to the dominant family):**");
  p("");
  p(mdTable(["Family", "Sessions", "Est. $", "% of total"], familyRows));
  p("");
  p("**By ISO week:**");
  p("");
  p(mdTable(["Week", "Sessions", "Est. $"], weekRows));
  p("");
  p("**Top 20 sessions by estimated cost:**");
  p("");
  p(mdTable(
    ["#", "Est. $", "Turns", "Model", "Project", "Title / first prompt"],
    topSessions.map((s, i) => [
      i + 1,
      usd(sessionCost(s)),
      num(s.turns),
      resolveModel(s.model),
      s.projectPath.split("/").slice(-2).join("/"),
      (s.title ?? s.firstPrompt ?? "").replace(/\|/g, "\\|").slice(0, 60),
    ]),
  ));
  p("");
  p("_Exemplar transcript paths for the top sessions (open to inspect):_");
  p("");
  for (const s of topSessions.slice(0, 10)) p(`- ${usd(sessionCost(s))} — \`${s.file}\``);
  p("");

  // 3 ─────────────────────────────────────────────────────────────────────
  p("## 3. Repeated work → skill candidates");
  p("");
  p("<!-- NARRATIVE: rank the clusters below by $ and decide, for each, whether it's a");
  p("     new-skill / extend-existing-skill / CLAUDE.md-note opportunity. Open the exemplar");
  p("     transcripts to confirm the members are genuinely 'the same thing'. -->");
  p("");
  const clusters = clustersDoc?.clusters ?? [];
  p(`Found **${clusters.length}** ranked clusters (≥3 sessions or ≥$25).`);
  p("");
  if (clusters.length) {
    p(mdTable(
      ["#", "Label", "Sessions", "Projects", "Est. $", "Skills used (in-cluster)", "Installed-skill matches (used?)"],
      clusters.slice(0, 25).map((c, i) => [
        i + 1,
        c.label,
        c.sessionCount,
        c.projectCount,
        usd(c.costUSD),
        Object.keys(c.skillOverlap).join(", ") || "—",
        c.installedSkillMatches.map((m) => `${m.skill}${m.usedByMembers ? "✓" : "✗"}`).join(", ") || "—",
      ]),
    ));
    p("");
    p("**Cluster exemplars (open these to validate + write the narrative):**");
    p("");
    for (const [i, c] of clusters.slice(0, 15).entries()) {
      p(`${i + 1}. **${c.label}** — ${usd(c.costUSD)}, ${c.sessionCount} sessions`);
      for (const e of c.exemplars) p(`   - ${usd(e.costUSD)} — ${(e.title ?? "").slice(0, 70)} — \`${e.file}\``);
    }
  }
  p("");
  const reExp = clustersDoc?.bonusGroupings.reExploration ?? [];
  if (reExp.length) {
    p("**Re-exploration groups (same project, ≥0.6 earlyReads overlap → CLAUDE.md candidates):**");
    p("");
    p(mdTable(
      ["Project", "Sessions", "Est. $", "Shared files (first few)"],
      reExp.slice(0, 15).map((g) => [g.projectPath.split("/").slice(-2).join("/"), g.sessions.length, usd(g.costUSD), g.sharedFiles.slice(0, 3).join(", ") || "—"]),
    ));
    p("");
  }
  const cmdRows = clustersDoc?.bonusGroupings.costBySlashCommand?.slice(0, 15) ?? [];
  if (cmdRows.length) {
    p("**Cost by slash command (non-builtin, attributed session cost):**");
    p("");
    p(mdTable(["Command", "Sessions", "Est. $"], cmdRows.map((c) => [c.name, num(c.sessions), usd(c.costUSD)])));
    p("");
  }

  // 4 ─────────────────────────────────────────────────────────────────────
  p("## 4. Waste findings");
  p("");
  p("_Each figure is an estimate; the ranking is the robust claim._");
  p("");
  if (waste) {
    const w = waste as Record<string, Record<string, number>>;
    const rows: (string | number)[][] = [];
    const add = (name: string, dollars: number, detail: string) => rows.push([name, usd(dollars), detail]);
    add("Long-context (>200k) premium", Number(waste.longContextPremiumUSD ?? 0), "surcharge paid for turns over the 200k tier");
    add("Cache-write churn (cw>cr)", w.cacheWriteChurn?.costUSD ?? 0, `${num(w.cacheWriteChurn?.sessions ?? 0)} sessions where cache writes exceeded reads`);
    add("Giant tool results (>40 KB)", w.giantToolResults?.carriedCostUSD ?? 0, `${num(w.giantToolResults?.results ?? 0)} results, ${num((w.giantToolResults?.bytes ?? 0) / 1024)} KB carried context`);
    add("Retry loops (≥3× same cmd)", w.retryLoops?.costUSD ?? 0, `${num(w.retryLoops?.sessions ?? 0)} sessions, ${num(w.retryLoops?.loops ?? 0)} loops`);
    add("Fable on mechanical sessions", w.modelMix?.delegableUSD ?? 0, `${num(w.modelMix?.mechanicalFableSessions ?? 0)} sessions; ~${usd(w.modelMix?.ifSonnetUSD ?? 0)} if run on Sonnet, ~${usd(w.modelMix?.ifHaikuUSD ?? 0)} if Haiku`);
    add("Codex skill-miss", w.codexSkillMiss?.mechanicalOver5NoSkillCostUSD ?? 0, `${num(w.codexSkillMiss?.mechanicalOver5NoSkill ?? 0)} mechanical >$5 sessions with zero Skill use`);
    add("Interruption rework", w.interruptionRework?.reworkUSD ?? 0, `${num(w.interruptionRework?.count ?? 0)} interruptions across ${num(w.interruptionRework?.sessions ?? 0)} sessions`);
    add("Output-heavy trivial sessions", w.outputHeaviness?.costUSD ?? 0, `${num(w.outputHeaviness?.trivialHeavySessions ?? 0)} short-prompt / high-output sessions (xhigh proxy)`);
    rows.sort((a, b) => Number(String(b[1]).replace(/[$,]/g, "")) - Number(String(a[1]).replace(/[$,]/g, "")));
    p(mdTable(["Finding", "Est. $", "Detail"], rows));
    p("");
    p(`Compaction correlation: ${num(w.compactionCorrelation?.sessions ?? 0)} sessions had ${num(w.compactionCorrelation?.compactions ?? 0)} compactions, carrying ${usd(w.compactionCorrelation?.premiumUSDOnCompacted ?? 0)} of long-context premium.`);
  }
  p("");

  // 5 ─────────────────────────────────────────────────────────────────────
  p("## 5. The codex question");
  p("");
  p("<!-- NARRATIVE: codex is unmetered delegation. Compare measured codex invocations to");
  p("     the delegable-$ pool of mechanical sessions that never used a Skill. -->");
  p("");
  if (waste) {
    const c = (waste.codexSkillMiss ?? {}) as Record<string, number>;
    p(`- Codex actually invoked in **${num(c.codexInvokedSessions ?? 0)}** sessions (${usd(c.codexInvokedCostUSD ?? 0)} of Claude spend in those sessions).`);
    p(`- **${num(c.mechanicalOver5NoSkill ?? 0)}** mechanical sessions over $5 used **zero** Skill tool_use — a delegable pool worth **${usd(c.mechanicalOver5NoSkillCostUSD ?? 0)}**.`);
    const mech = waste.mechanicalWork as { definition?: string; byFamily?: Record<string, { sessions: number; costUSD: number }> } | undefined;
    if (mech?.byFamily && Object.keys(mech.byFamily).length) {
      p("");
      p(`Mechanical work (${mech.definition}) by pricing family — sizes the honest delegable pool:`);
      p("");
      p(mdTable(
        ["Family", "Mechanical sessions", "Est. $"],
        Object.entries(mech.byFamily)
          .sort((a, b) => b[1].costUSD - a[1].costUSD)
          .map(([fam, v]) => [fam, num(v.sessions), usd(v.costUSD)]),
      ));
    }
  }
  p("");

  // 6 ─────────────────────────────────────────────────────────────────────
  p("## 6. How to halve the bill");
  p("");
  p("<!-- NARRATIVE: rank concrete actions with $ each, cumulative toward ~50% of the");
  p("     window total. Draw from sections 3–5: model-mix routing, top skill candidates,");
  p("     the codex delegable pool, cache-write churn, giant-result trimming. -->");
  p("");
  p(`_Window total to halve: **${usd(totalCost)}** → target **${usd(totalCost / 2)}**._`);
  p("");

  // 7 ─────────────────────────────────────────────────────────────────────
  p("## 7. Appendix");
  p("");
  p("### Methodology");
  p("");
  p("- Every top-level `~/.claude/projects/<project>/<id>.jsonl` streamed line-by-line; sub-agent");
  p("  transcripts (`<id>/subagents/agent-*.jsonl`) priced by their own model and attributed by agent type.");
  p("- One API response spans several JSONL lines sharing `message.id`; usage is deduped last-line-wins,");
  p("  so a turn = one unique `message.id`. Costs match the dashboard's per-session meter (`--verify`).");
  p("- Clustering is deterministic: 3-word stopworded prompt shingles + coarse bash bigrams + earlyReads,");
  p("  scored 0.5·J(prompt)+0.3·J(cmd)+0.2·J(files), union-find linked.");
  p("");
  if (summary.verify) {
    p(`- **Verify gate:** sampled ${summary.verify.sampled} sessions, aggregate cost drift ${pct(summary.verify.aggregateDriftPct)} vs \`readSessionUsage()\` (threshold ${summary.verify.threshold}%) → ${summary.verify.passed ? "PASS" : "FAIL"}.`);
  }
  const col = summary.collisions;
  p(`- **Cross-file message.id collisions:** ${num(col.count)} of ${num(col.totalTurnRefs)} turns (${pct((col.count / Math.max(1, col.totalTurnRefs)) * 100)}) share a \`message.id\` across sessions (resume/fork turn-level double-count), ${num(col.tokens)} tokens. Not globally deduped.`);
  p(`- **Cross-project duplicate sessions:** ${num(dedup.excludedCount)} whole-session copies excluded (project dirs get renamed, leaving the same \`.jsonl\` under both names), removing ${usd(dedup.excludedCostUSD)} of double-counted spend from every total, cluster, grouping, and waste metric above. The surviving copy is the one under the project dir with the newest aggregate mtime.`);
  if (dedup.groups.length) {
    p("");
    p(mdTable(
      ["sessionId (head)", "kept project", "excluded project(s)", "Est. $ removed"],
      dedup.groups.slice(0, 12).map((g) => [
        g.sessionId.slice(0, 8),
        g.keptProject.split("-").slice(-1)[0] || g.keptProject,
        g.excludedProjects.map((x) => x.split("-").slice(-1)[0] || x).join(", "),
        usd(g.costUSD),
      ]),
    ));
  }
  p("");
  if (stats?.modelUsage) {
    p("### Lifetime model usage (stats-cache, all-time)");
    p("");
    p(mdTable(
      ["Model", "Input", "Output", "Cache read", "Cache write"],
      Object.entries(stats.modelUsage)
        .sort((a, b) => (b[1].cacheReadInputTokens ?? 0) - (a[1].cacheReadInputTokens ?? 0))
        .map(([m, u]) => [m, num(u.inputTokens ?? 0), num(u.outputTokens ?? 0), num(u.cacheReadInputTokens ?? 0), num(u.cacheCreationInputTokens ?? 0)]),
    ));
    p("");
  }
  p("### Pricing table (illustrative, per-million tokens)");
  p("");
  p("| Family | Input | Output | Cache write | Cache read |");
  p("| --- | --- | --- | --- | --- |");
  p("| Fable | $30 | $150 | $37.50 | $3 |");
  p("| Opus | $15 | $75 | $18.75 | $1.50 |");
  p("| Sonnet | $3 | $15 | $3.75 | $0.30 |");
  p("| Haiku | $1 | $5 | $1.25 | $0.10 |");
  p("");
  p("Long-context (>200k tokens): 2× input-side rates, 1.5× output.");
  p("");
  p("### Re-run");
  p("");
  p("```sh");
  p("pnpm audit:collect -- --verify   # stream corpus, verify cost vs meter");
  p("pnpm audit:analyze -- --validate # cluster + waste, validate vs readout cache");
  p("pnpm audit:report                # regenerate this file");
  p("pnpm token-audit                 # all three in sequence");
  p("```");
  p("");

  await fs.writeFile(reportFile, L.join("\n"), "utf8");
  process.stdout.write(JSON.stringify({ ok: true, reportFile, bytes: L.join("\n").length, clusters: clusters.length }) + "\n");
}

main().catch((err) => {
  process.stderr.write(`report failed: ${err instanceof Error ? err.stack : String(err)}\n`);
  process.exit(1);
});
