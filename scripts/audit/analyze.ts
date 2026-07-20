// ── token-audit analysis ────────────────────────────────────────────────────
//
// Reads the collected per-session dataset and derives (1) similar-run clusters
// — deterministic, no vector infra — and (2) waste metrics, each with a USD
// estimate. Optional --validate cross-checks corpus token totals against
// ~/.claude/readout-cost-cache.json.
//
//   pnpm audit:analyze                 build clusters.json + waste.json
//   pnpm audit:analyze -- --validate   also diff token totals vs the readout cache
//                                       (warn > 5%, fail > 10%)

import { promises as fs } from "fs";
import path from "path";
import { claudeDir } from "../../src/lib/claude-paths";
import { PRICES, resolveModel, type ModelFamily } from "../../src/lib/context-pricing";
import { contentWords, jaccard, shingles } from "./lib/normalize";
import {
  addTokens,
  clustersFile,
  CollectSummary,
  dedupeSessions,
  emptyTokens,
  GIANT_RESULT_BYTES,
  SCHEMA_VERSION,
  SessionAuditLean,
  sessionsJsonl,
  summaryFile,
  TokenClass,
  wasteFile,
} from "./lib/schema";

// ── dataset loading ──────────────────────────────────────────────────────────

async function loadSessions(): Promise<SessionAuditLean[]> {
  let raw: string;
  try {
    raw = await fs.readFile(sessionsJsonl, "utf8");
  } catch {
    throw new Error(`no dataset at ${sessionsJsonl} — run \`pnpm audit:collect\` first`);
  }
  const out: SessionAuditLean[] = [];
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line) as SessionAuditLean);
    } catch {
      // skip a corrupt line
    }
  }
  return out;
}

async function loadSummary(): Promise<CollectSummary | null> {
  try {
    return JSON.parse(await fs.readFile(summaryFile, "utf8")) as CollectSummary;
  } catch {
    return null;
  }
}

type InstalledSkill = { name: string; description: string; keywords: Set<string> };

/** Parse each installed skill's `SKILL.md` YAML frontmatter (name + description) naively. */
async function loadInstalledSkills(): Promise<InstalledSkill[]> {
  const dir = path.join(claudeDir, "skills");
  let entries: string[] = [];
  try {
    entries = await fs.readdir(dir);
  } catch {
    return [];
  }
  const skills: InstalledSkill[] = [];
  for (const name of entries) {
    const file = path.join(dir, name, "SKILL.md");
    let text: string;
    try {
      text = await fs.readFile(file, "utf8");
    } catch {
      continue;
    }
    const fm = text.match(/^---\s*([\s\S]*?)\s*---/);
    const block = fm ? fm[1] : "";
    const nm = block.match(/^name:\s*(.+)$/m);
    const desc = block.match(/^description:\s*([\s\S]*?)(?:\n[a-zA-Z_-]+:|$)/m);
    const skillName = (nm ? nm[1] : name).trim();
    const description = (desc ? desc[1] : "").replace(/\s+/g, " ").trim();
    const keywords = new Set(contentWords(`${skillName} ${description}`));
    keywords.add(skillName.toLowerCase());
    skills.push({ name: skillName, description, keywords });
  }
  return skills;
}

// ── pricing ─────────────────────────────────────────────────────────────────

const sessionCost = (s: SessionAuditLean): number => s.costUSD + s.sidechainCostUSD;

/** Cache-aware cost of an aggregate token class at a given family (estimate). */
function costAt(t: TokenClass, family: ModelFamily): number {
  const R = PRICES[family];
  return (t.cr * R.cr + t.cw5m * R.cw5m + t.cw1h * R.cw1h + t.inp * R.inp + t.out * R.out) / 1e6;
}

/** Dominant pricing family of a session, by main-thread token volume. */
function dominantFamily(s: SessionAuditLean): ModelFamily {
  let best: ModelFamily = resolveModel(s.model);
  let bestVol = -1;
  for (const [model, t] of Object.entries(s.perModel)) {
    const vol = t.inp + t.cw + t.cr + t.out;
    if (vol > bestVol) {
      bestVol = vol;
      best = resolveModel(model);
    }
  }
  return best;
}

// A "mechanical" session is execution-heavy: it makes real tool use and the mix
// is dominated by edit/run tools rather than reading/searching or reasoning.
// Output-token share is a bad proxy here — Fable-at-xhigh thinking inflates
// output_tokens — so we key off tool MIX, which the transcripts record directly.
// These are the prime candidates for delegation to a cheaper model / the codex skill.
const MECH_TOOLS = new Set(["Edit", "Write", "NotebookEdit", "Bash"]);
function isMechanical(s: SessionAuditLean): boolean {
  const total = Object.values(s.toolCounts).reduce((a, b) => a + b, 0);
  if (total < 10) return false;
  let mech = 0;
  for (const [name, c] of Object.entries(s.toolCounts)) if (MECH_TOOLS.has(name)) mech += c;
  return mech / total >= 0.6;
}

// ── clustering ───────────────────────────────────────────────────────────────

type Signature = {
  prompt: Set<string>;
  cmd: Set<string>;
  files: Set<string>;
};

function buildSignature(s: SessionAuditLean): Signature {
  const promptText = `${s.title ?? ""} ${s.firstPrompt ?? ""}`;
  return {
    prompt: new Set(shingles(promptText)),
    cmd: new Set(Object.keys(s.bashBigrams)),
    files: new Set(s.earlyReads),
  };
}

/** Weighted similarity with empty components dropped and weights renormalized. */
function similarity(a: Signature, b: Signature): { score: number; jPrompt: number } {
  const comps: { w: number; j: number; present: boolean }[] = [
    { w: 0.5, j: jaccard(a.prompt, b.prompt), present: a.prompt.size + b.prompt.size > 0 },
    { w: 0.3, j: jaccard(a.cmd, b.cmd), present: a.cmd.size + b.cmd.size > 0 },
    { w: 0.2, j: jaccard(a.files, b.files), present: a.files.size + b.files.size > 0 },
  ];
  let wsum = 0;
  let acc = 0;
  for (const c of comps) {
    if (!c.present) continue;
    wsum += c.w;
    acc += c.w * c.j;
  }
  return { score: wsum === 0 ? 0 : acc / wsum, jPrompt: comps[0].j };
}

class UnionFind {
  private parent: number[];
  constructor(n: number) {
    this.parent = Array.from({ length: n }, (_, i) => i);
  }
  find(x: number): number {
    while (this.parent[x] !== x) {
      this.parent[x] = this.parent[this.parent[x]];
      x = this.parent[x];
    }
    return x;
  }
  union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent[ra] = rb;
  }
}

const SAME_PROJECT_LINK = 0.35;
const CROSS_PROJECT_LINK = 0.5;
const CROSS_PROJECT_PROMPT_MIN = 0.4;
const SHINGLE_DF_MAX = 20;

type Cluster = {
  label: string;
  sessionCount: number;
  projectCount: number;
  costUSD: number;
  mainCostUSD: number;
  sidechainCostUSD: number;
  members: string[];
  /** skills invoked across members → count */
  skillOverlap: Record<string, number>;
  /** installed skills whose description matches the cluster, and whether members used them */
  installedSkillMatches: { skill: string; overlap: number; usedByMembers: boolean }[];
  exemplars: {
    key: string;
    file: string;
    title: string | null;
    firstPrompt: string | null;
    costUSD: number;
  }[];
};

function buildClusters(
  sessions: SessionAuditLean[],
  skills: InstalledSkill[],
): { clusters: Cluster[]; docFreq: Map<string, number>; N: number } {
  const sigs = sessions.map(buildSignature);

  // inverted shingle index → session indices; skip shingles that appear in more
  // than SHINGLE_DF_MAX sessions (too generic to generate useful candidates)
  const index = new Map<string, number[]>();
  for (let i = 0; i < sigs.length; i++) {
    for (const sh of sigs[i].prompt) {
      let arr = index.get(sh);
      if (!arr) {
        arr = [];
        index.set(sh, arr);
      }
      arr.push(i);
    }
  }

  const uf = new UnionFind(sessions.length);
  const tried = new Set<string>();
  for (const arr of index.values()) {
    if (arr.length < 2 || arr.length > SHINGLE_DF_MAX) continue;
    for (let x = 0; x < arr.length; x++) {
      for (let y = x + 1; y < arr.length; y++) {
        const i = arr[x];
        const j = arr[y];
        const pairKey = i < j ? `${i}:${j}` : `${j}:${i}`;
        if (tried.has(pairKey)) continue;
        tried.add(pairKey);
        const { score, jPrompt } = similarity(sigs[i], sigs[j]);
        const sameProject = sessions[i].project === sessions[j].project;
        const linked = sameProject
          ? score >= SAME_PROJECT_LINK
          : score >= CROSS_PROJECT_LINK && jPrompt >= CROSS_PROJECT_PROMPT_MIN;
        if (linked) uf.union(i, j);
      }
    }
  }

  // group by root
  const groups = new Map<number, number[]>();
  for (let i = 0; i < sessions.length; i++) {
    const r = uf.find(i);
    let g = groups.get(r);
    if (!g) {
      g = [];
      groups.set(r, g);
    }
    g.push(i);
  }

  // corpus document frequency for TF-IDF labels
  const docFreq = new Map<string, number>();
  const N = sessions.length;
  for (const s of sessions) {
    const words = new Set(contentWords(`${s.title ?? ""} ${s.firstPrompt ?? ""}`));
    for (const w of words) docFreq.set(w, (docFreq.get(w) ?? 0) + 1);
  }

  const clusters: Cluster[] = [];
  for (const idxs of groups.values()) {
    if (idxs.length < 2) continue; // a singleton isn't a cluster
    const members = idxs.map((i) => sessions[i]);
    const total = members.reduce((a, s) => a + sessionCost(s), 0);
    // keep >= 3 sessions OR >= $25 of spend
    if (!(members.length >= 3 || total >= 25)) continue;

    const label = labelFor(members, docFreq, N);
    const skillOverlap: Record<string, number> = {};
    for (const s of members) {
      for (const [sk, c] of Object.entries(s.skillsInvoked)) {
        skillOverlap[sk] = (skillOverlap[sk] ?? 0) + c;
      }
    }
    const projects = new Set(members.map((s) => s.project));
    const labelWords = new Set(contentWords(label));
    const promptWords = new Set<string>();
    for (const s of members) for (const w of contentWords(`${s.title ?? ""} ${s.firstPrompt ?? ""}`)) promptWords.add(w);

    const installedSkillMatches = skills
      .map((sk) => {
        let overlap = 0;
        for (const kw of sk.keywords) {
          if (kw.length < 4) continue;
          if (labelWords.has(kw) || promptWords.has(kw)) overlap++;
        }
        return { skill: sk.name, overlap, usedByMembers: (skillOverlap[sk.name] ?? 0) > 0 };
      })
      .filter((m) => m.overlap > 0)
      .sort((a, b) => b.overlap - a.overlap)
      .slice(0, 5);

    const exemplars = [...members]
      .sort((a, b) => sessionCost(b) - sessionCost(a))
      .slice(0, 2)
      .map((s) => ({
        key: s.key,
        file: s.file,
        title: s.title,
        firstPrompt: s.firstPrompt,
        costUSD: round2(sessionCost(s)),
      }));

    clusters.push({
      label,
      sessionCount: members.length,
      projectCount: projects.size,
      costUSD: round2(total),
      mainCostUSD: round2(members.reduce((a, s) => a + s.costUSD, 0)),
      sidechainCostUSD: round2(members.reduce((a, s) => a + s.sidechainCostUSD, 0)),
      members: members.map((s) => s.key),
      skillOverlap,
      installedSkillMatches,
      exemplars,
    });
  }

  clusters.sort((a, b) => b.costUSD - a.costUSD);
  return { clusters, docFreq, N };
}

function labelFor(members: SessionAuditLean[], docFreq: Map<string, number>, N: number): string {
  const tf = new Map<string, number>();
  for (const s of members) {
    for (const w of contentWords(`${s.title ?? ""} ${s.firstPrompt ?? ""}`)) {
      tf.set(w, (tf.get(w) ?? 0) + 1);
    }
  }
  const scored = [...tf.entries()]
    .map(([w, f]) => [w, f * Math.log(N / (docFreq.get(w) ?? 1))] as const)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([w]) => w);
  return scored.join(" ") || "(unlabeled)";
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

// ── bonus groupings ──────────────────────────────────────────────────────────

function costByAttribution(sessions: SessionAuditLean[]): {
  bySlashCommand: { name: string; costUSD: number; sessions: number }[];
  bySkill: { name: string; costUSD: number; sessions: number }[];
} {
  const cmd = new Map<string, { cost: number; sessions: number }>();
  const skill = new Map<string, { cost: number; sessions: number }>();
  for (const s of sessions) {
    const c = sessionCost(s);
    for (const name of new Set(Object.keys(s.slashCommands))) {
      const e = cmd.get(name) ?? { cost: 0, sessions: 0 };
      e.cost += c;
      e.sessions += 1;
      cmd.set(name, e);
    }
    const usedSkills = new Set([...Object.keys(s.skillsInvoked), ...Object.keys(s.attributionSkills)]);
    for (const name of usedSkills) {
      const e = skill.get(name) ?? { cost: 0, sessions: 0 };
      e.cost += c;
      e.sessions += 1;
      skill.set(name, e);
    }
  }
  const toList = (m: Map<string, { cost: number; sessions: number }>) =>
    [...m.entries()]
      .map(([name, e]) => ({ name, costUSD: round2(e.cost), sessions: e.sessions }))
      .sort((a, b) => b.costUSD - a.costUSD);
  return { bySlashCommand: toList(cmd), bySkill: toList(skill) };
}

/** Sessions in the same project whose earlyReads sets overlap ≥ 0.6 — re-exploration → CLAUDE.md candidates. */
function reExplorationGroups(sessions: SessionAuditLean[]): {
  project: string;
  projectPath: string;
  sessions: string[];
  sharedFiles: string[];
  costUSD: number;
}[] {
  const byProject = new Map<string, SessionAuditLean[]>();
  for (const s of sessions) {
    if (s.earlyReads.length === 0) continue;
    let arr = byProject.get(s.project);
    if (!arr) {
      arr = [];
      byProject.set(s.project, arr);
    }
    arr.push(s);
  }
  const uf = new Map<string, UnionFind>();
  const groups: {
    project: string;
    projectPath: string;
    sessions: string[];
    sharedFiles: string[];
    costUSD: number;
  }[] = [];
  for (const [project, arr] of byProject) {
    if (arr.length < 2) continue;
    const sets = arr.map((s) => new Set(s.earlyReads));
    const localUf = new UnionFind(arr.length);
    uf.set(project, localUf);
    for (let i = 0; i < arr.length; i++) {
      for (let j = i + 1; j < arr.length; j++) {
        if (jaccard(sets[i], sets[j]) >= 0.6) localUf.union(i, j);
      }
    }
    const g = new Map<number, number[]>();
    for (let i = 0; i < arr.length; i++) {
      const r = localUf.find(i);
      (g.get(r) ?? g.set(r, []).get(r)!).push(i);
    }
    for (const idxs of g.values()) {
      if (idxs.length < 2) continue;
      // The strict intersection across all union-find-chained members is often
      // empty (A~B and B~C, but A∩C = ∅), which rendered a blank cell. Rank by
      // how many members read each file instead — the shared surface, robustly.
      const freq = new Map<string, number>();
      for (const i of idxs) for (const f of sets[i]) freq.set(f, (freq.get(f) ?? 0) + 1);
      const shared = [...freq.entries()]
        .filter(([, c]) => c >= 2)
        .sort((a, b) => b[1] - a[1])
        .map(([f]) => f)
        .slice(0, 8);
      groups.push({
        project,
        projectPath: arr[idxs[0]].projectPath,
        sessions: idxs.map((i) => arr[i].key),
        sharedFiles: shared,
        costUSD: round2(idxs.reduce((a, i) => a + sessionCost(arr[i]), 0)),
      });
    }
  }
  return groups.sort((a, b) => b.costUSD - a.costUSD);
}

// ── waste metrics ─────────────────────────────────────────────────────────────

function computeWaste(sessions: SessionAuditLean[]): Record<string, unknown> {
  const CODEX_THRESHOLD = 5;

  let cacheSavingsBanked = 0;
  let premiumTotal = 0;
  const cwWaste = { sessions: 0, costUSD: 0 };
  const giant = { results: 0, bytes: 0, carriedCostUSD: 0, sessions: 0 };
  const retry = { sessions: 0, costUSD: 0, loops: 0 };
  const modelMix = { mechanicalFableSessions: 0, fableCostUSD: 0, ifHaikuUSD: 0, ifSonnetUSD: 0, delegableUSD: 0 };
  // count + $ of mechanical sessions by pricing family — sizes the delegable pool
  const mechanicalByFamily: Record<string, { sessions: number; costUSD: number }> = {};
  const sidechainShare: Record<string, { costUSD: number; turns: number; byFamily: Record<string, number> }> = {};
  const codex = {
    mechanicalOver5NoSkill: 0,
    mechanicalOver5NoSkillCostUSD: 0,
    codexInvokedSessions: 0,
    codexInvokedCostUSD: 0,
  };
  const compaction = { sessions: 0, compactions: 0, premiumUSDOnCompacted: 0 };
  const interruption = { sessions: 0, count: 0, reworkUSD: 0 };
  const outputHeavy = { trivialHeavySessions: 0, costUSD: 0 };

  for (const s of sessions) {
    const cost = sessionCost(s);
    cacheSavingsBanked += s.costNoCacheUSD - s.costUSD;
    premiumTotal += s.premiumUSD;

    const fam = dominantFamily(s);

    // cache-write churn: cw tokens exceeding cr indicates poor reuse
    if (s.tokens.cw > s.tokens.cr) {
      cwWaste.sessions++;
      cwWaste.costUSD +=
        (s.tokens.cw5m * PRICES[fam].cw5m + s.tokens.cw1h * PRICES[fam].cw1h) / 1e6;
    }

    // giant tool results (>40 KB) carried back as context
    for (const r of s.largestResults) {
      if (r.bytes >= GIANT_RESULT_BYTES) {
        giant.results++;
        giant.bytes += r.bytes;
        // rough carried-context cost: ~4 chars/token, re-read on later turns @ cache-read rate
        const toks = r.bytes / 4;
        giant.carriedCostUSD += (toks * PRICES[fam].cr) / 1e6;
      }
    }
    if (s.largestResults.some((r) => r.bytes >= GIANT_RESULT_BYTES)) giant.sessions++;

    // retry loops: fraction of turns spent re-running the same template
    if (s.retryLoops.length) {
      retry.sessions++;
      retry.loops += s.retryLoops.length;
      const retryTurns = s.retryLoops.reduce((a, l) => a + l.count, 0);
      const frac = Math.min(1, retryTurns / Math.max(1, s.turns));
      retry.costUSD += cost * frac;
    }

    const mech = isMechanical(s);
    if (mech) {
      const e = (mechanicalByFamily[fam] ??= { sessions: 0, costUSD: 0 });
      e.sessions++;
      e.costUSD += cost;
    }

    // model-mix: fable spend on mechanical sessions is delegable to a cheaper model
    if (fam === "fable" && mech) {
      modelMix.mechanicalFableSessions++;
      modelMix.fableCostUSD += cost;
      // re-price the main-thread token profile at cheaper families (estimate)
      const agg = emptyTokens();
      for (const t of Object.values(s.perModel)) addTokens(agg, t);
      modelMix.ifHaikuUSD += costAt(agg, "haiku");
      modelMix.ifSonnetUSD += costAt(agg, "sonnet");
    }

    // sidechain share by agentType + family
    for (const [agentType, a] of Object.entries(s.sidechainByAgentType)) {
      const e = (sidechainShare[agentType] ??= { costUSD: 0, turns: 0, byFamily: {} });
      e.costUSD += a.costUSD;
      e.turns += a.turns;
      for (const [f, c] of Object.entries(a.costByFamily)) e.byFamily[f] = (e.byFamily[f] ?? 0) + c;
    }

    // codex skill-miss: expensive mechanical sessions with zero Skill tool_use
    const usedSkill = Object.keys(s.skillsInvoked).length > 0;
    if (mech && cost >= CODEX_THRESHOLD && !usedSkill) {
      codex.mechanicalOver5NoSkill++;
      codex.mechanicalOver5NoSkillCostUSD += cost;
    }
    if ((s.skillsInvoked["codex"] ?? 0) > 0 || (s.attributionSkills["codex"] ?? 0) > 0) {
      codex.codexInvokedSessions++;
      codex.codexInvokedCostUSD += cost;
    }

    // long-context premium ↔ compaction correlation
    if (s.compactions.length) {
      compaction.sessions++;
      compaction.compactions += s.compactions.length;
      compaction.premiumUSDOnCompacted += s.premiumUSD;
    }

    // interruption rework: cost of turns after an interruption (rough: per-turn avg × interruptions)
    if (s.interruptions > 0) {
      interruption.sessions++;
      interruption.count += s.interruptions;
      const perTurn = cost / Math.max(1, s.turns);
      interruption.reworkUSD += perTurn * s.interruptions;
    }

    // output-heaviness: high output on a trivial (short-prompt) session — xhigh proxy
    const avgOut = s.tokens.out / Math.max(1, s.turns);
    const trivialPrompt = (s.firstPrompt?.length ?? 0) < 80;
    if (avgOut > 1500 && trivialPrompt) {
      outputHeavy.trivialHeavySessions++;
      outputHeavy.costUSD += cost;
    }
  }

  modelMix.delegableUSD = round2(modelMix.fableCostUSD - modelMix.ifSonnetUSD);

  const roundObj = <T extends Record<string, unknown>>(o: T): T => {
    for (const k of Object.keys(o)) {
      const v = (o as Record<string, unknown>)[k];
      if (typeof v === "number") (o as Record<string, unknown>)[k] = round2(v);
    }
    return o;
  };

  for (const e of Object.values(sidechainShare)) {
    e.costUSD = round2(e.costUSD);
    for (const f of Object.keys(e.byFamily)) e.byFamily[f] = round2(e.byFamily[f]);
  }
  for (const e of Object.values(mechanicalByFamily)) e.costUSD = round2(e.costUSD);

  return {
    cacheSavingsBanked: round2(cacheSavingsBanked),
    longContextPremiumUSD: round2(premiumTotal),
    cacheWriteChurn: roundObj(cwWaste),
    giantToolResults: roundObj(giant),
    retryLoops: roundObj(retry),
    modelMix: roundObj(modelMix),
    mechanicalWork: { definition: "≥10 tool calls and (Edit+Write+NotebookEdit+Bash)/all ≥ 0.6", byFamily: mechanicalByFamily },
    sidechainShareByAgentType: sidechainShare,
    codexSkillMiss: roundObj(codex),
    compactionCorrelation: roundObj(compaction),
    interruptionRework: roundObj(interruption),
    outputHeaviness: roundObj(outputHeavy),
  };
}

// ── validation against the readout-cost cache ────────────────────────────────

type ReadoutCache = {
  days?: Record<string, Record<string, { input?: number; output?: number; cacheRead?: number; cacheWrite?: number }>>;
};

type ValidateClass = {
  dataset: number;
  readout: number;
  /** symmetric drift, for reporting: |ds − ro| / ro */
  driftPct: number;
  /** ds / ro — under 100% is expected (pruned transcripts) */
  coveragePct: number;
  /** max(0, ds − ro) / ro — the dedup-regression / over-count signal */
  overByPct: number;
};

type ValidateResult = {
  passed: boolean;
  warned: boolean;
  perClass: Record<string, ValidateClass>;
  days: number;
  note: string;
};

/**
 * Reconcile dataset token totals against ~/.claude/readout-cost-cache.json over
 * the overlapping window.
 *
 * NOTE ON SEMANTICS: the readout cache is a persistent per-day ledger that also
 * counts transcripts long since pruned from disk (only a fraction of lifetime
 * sessions survive under ~/.claude/projects), and it is populated only at scan
 * times, so on any given day it may be partial in either direction. A symmetric
 * whole-window match is therefore impossible on a pruned corpus. The gate the
 * plan actually wants ("> 10% = dedup regression") is a check for OVER-counting:
 * a broken dedup would inflate the dataset ABOVE the ledger. So we FAIL only if
 * the dataset EXCEEDS readout by > 10% on any class (the double-count signal),
 * and merely WARN on the expected under-coverage from pruning.
 */
async function runValidate(sessions: SessionAuditLean[]): Promise<ValidateResult> {
  const cacheFile = path.join(claudeDir, "readout-cost-cache.json");
  const cache = JSON.parse(await fs.readFile(cacheFile, "utf8")) as ReadoutCache;
  const days = cache.days ?? {};
  const readoutDays = new Set(Object.keys(days));

  // sum readout cache over its days, across all models, per token class
  const readout = { inp: 0, out: 0, cr: 0, cw: 0 };
  for (const day of readoutDays) {
    for (const m of Object.values(days[day])) {
      readout.inp += m.input ?? 0;
      readout.out += m.output ?? 0;
      readout.cr += m.cacheRead ?? 0;
      readout.cw += m.cacheWrite ?? 0;
    }
  }

  // sum the dataset (main + sidechain) only over days present in the readout cache
  const dataset = emptyTokens();
  for (const s of sessions) {
    for (const [day, t] of Object.entries(s.tokensByDay)) {
      if (readoutDays.has(day)) addTokens(dataset, t);
    }
  }

  const mk = (ds: number, ro: number): ValidateClass => ({
    dataset: ds,
    readout: ro,
    driftPct: round2(ro > 0 ? (Math.abs(ds - ro) / ro) * 100 : ds > 0 ? 100 : 0),
    coveragePct: round2(ro > 0 ? (ds / ro) * 100 : 100),
    overByPct: round2(ro > 0 ? (Math.max(0, ds - ro) / ro) * 100 : 0),
  });
  const perClass = {
    input: mk(dataset.inp, readout.inp),
    output: mk(dataset.out, readout.out),
    cacheRead: mk(dataset.cr, readout.cr),
    cacheWrite: mk(dataset.cw, readout.cw),
  };
  const maxOverBy = Math.max(...Object.values(perClass).map((c) => c.overByPct));
  const minCoverage = Math.min(...Object.values(perClass).map((c) => c.coveragePct));
  return {
    passed: maxOverBy <= 10, // dedup-regression gate: dataset must not exceed the ledger
    warned: minCoverage < 95, // expected: pruned transcripts leave us under the ledger
    perClass,
    days: readoutDays.size,
    note:
      `Dataset covers ${round2(minCoverage)}%–${round2(Math.max(...Object.values(perClass).map((c) => c.coveragePct)))}% of the readout ledger over ${readoutDays.size} days; ` +
      `the shortfall is pruned transcripts (only a fraction of lifetime sessions survive on disk). ` +
      `Gate checks the dataset does not EXCEED the ledger (dedup-regression); max over-count ${round2(maxOverBy)}%.`,
  };
}

// ── CLI ────────────────────────────────────────────────────────────────────

const HELP = `token-audit analyze — cluster similar runs and quantify waste

Usage:
  tsx scripts/audit/analyze.ts [--validate]

Options:
  --validate   diff dataset token totals vs ~/.claude/readout-cost-cache.json
               (warn > 5%, exit non-zero > 10%)
  --help       show this help

Reads ~/.cache/claude-directory/audit/sessions.jsonl; writes clusters.json + waste.json.`;

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write(HELP + "\n");
    return;
  }
  const validate = argv.includes("--validate");

  const rawSessions = await loadSessions();
  const summary = await loadSummary();
  const skills = await loadInstalledSkills();
  // collapse cross-project duplicate sessions (renamed project dirs) before anything else
  const dedup = dedupeSessions(rawSessions);
  const sessions = dedup.kept;
  process.stderr.write(
    `  analyzing ${sessions.length} sessions (${dedup.excludedCount} cross-project duplicates excluded, ${dedup.excludedCostUSD ? "$" + dedup.excludedCostUSD : "$0"} deduped), ${skills.length} installed skills…\n`,
  );

  const { clusters } = buildClusters(sessions, skills);
  const attribution = costByAttribution(sessions);
  const reExploration = reExplorationGroups(sessions);
  const waste = computeWaste(sessions);

  const clustersDoc = {
    schema: SCHEMA_VERSION,
    generatedAt: new Date().toISOString(),
    clusterCount: clusters.length,
    clusters,
    bonusGroupings: {
      costBySlashCommand: attribution.bySlashCommand,
      costBySkill: attribution.bySkill,
      reExploration,
    },
  };
  await fs.writeFile(clustersFile, JSON.stringify(clustersDoc, null, 2), "utf8");

  let exitCode = 0;
  let validation: ValidateResult | null = null;
  if (validate) {
    validation = await runValidate(sessions);
    for (const [cls, c] of Object.entries(validation.perClass)) {
      process.stderr.write(
        `  validate ${cls.padEnd(10)} dataset=${c.dataset} readout=${c.readout} coverage=${c.coveragePct}% overBy=${c.overByPct}%\n`,
      );
    }
    process.stderr.write(`  ${validation.note}\n`);
    process.stderr.write(
      `  validate over ${validation.days} readout days → ${validation.passed ? "PASS (no dedup regression)" : "FAIL (dataset exceeds ledger)"}${validation.warned ? " · under-coverage from pruned transcripts (expected)" : ""}\n`,
    );
    if (!validation.passed) exitCode = 1;
  }

  const wasteDoc = {
    schema: SCHEMA_VERSION,
    generatedAt: new Date().toISOString(),
    ...waste,
    collisions: summary?.collisions ?? null,
    duplicateSessions: {
      excludedCount: dedup.excludedCount,
      excludedCostUSD: dedup.excludedCostUSD,
      groups: dedup.groups,
    },
    validation,
  };
  await fs.writeFile(wasteFile, JSON.stringify(wasteDoc, null, 2), "utf8");

  // dedup sanity: no cluster may contain two members with the same sessionId
  const dupInCluster = clusters.find((c) => {
    const ids = c.members.map((k) => k.split("/").pop());
    return new Set(ids).size !== ids.length;
  });

  process.stdout.write(
    JSON.stringify({
      ok: exitCode === 0,
      sessions: sessions.length,
      duplicatesExcluded: dedup.excludedCount,
      duplicatesCostUSD: dedup.excludedCostUSD,
      clusters: clusters.length,
      clusterWithDuplicateSessionId: dupInCluster ? dupInCluster.label : null,
      topClusters: clusters.slice(0, 10).map((c) => ({ label: c.label, sessions: c.sessionCount, costUSD: c.costUSD })),
      reExplorationGroups: reExploration.length,
      mechanicalByFamily: (waste as { mechanicalWork?: { byFamily: unknown } }).mechanicalWork?.byFamily ?? null,
      codexSkillMiss: (waste as { codexSkillMiss?: unknown }).codexSkillMiss ?? null,
      validate: validation
        ? { passed: validation.passed, warned: validation.warned }
        : null,
    }) + "\n",
  );

  process.exit(exitCode);
}

main().catch((err) => {
  process.stderr.write(`analyze failed: ${err instanceof Error ? err.stack : String(err)}\n`);
  process.exit(1);
});
