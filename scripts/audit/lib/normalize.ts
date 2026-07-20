// ── text & command normalization ────────────────────────────────────────────
//
// Deterministic normalizers used to collapse near-identical work into comparable
// signatures: a bash template normalizer (for retry-loop and coarse-command
// detection), a stopworded 3-word prompt shingler (for clustering), and a
// tool-name collapser (mcp__server__tool → tool).

/** Placeholder tokens the bash normalizer substitutes for volatile literals. */
const RE_CD_PREFIX = /^\s*cd\s+[^\s&|;]+\s*&&\s*/;
const RE_DQUOTE = /"[^"]*"/g;
const RE_SQUOTE = /'[^']*'/g;
const RE_UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const RE_PATH = /(?:~|\.{0,2})?\/[^\s'"`|;&()]+/g;
const RE_HEX = /\b[0-9a-f]{7,}\b/gi;
const RE_FLAG_VAL = /(--[\w-]+=)\S+/g;
const RE_INT = /\b\d+\b/g;

/**
 * Normalize a shell command into a stable template: strip a leading `cd X &&`,
 * then replace volatile literals (quoted strings, uuids, paths, hex, numeric
 * flag values, bare integers) with placeholders. Repeated identical templates
 * within a session flag retry loops.
 */
export function normalizeBash(cmd: string): string {
  let s = cmd.trim();
  // peel any number of leading `cd … &&` segments
  let prev: string;
  do {
    prev = s;
    s = s.replace(RE_CD_PREFIX, "");
  } while (s !== prev);
  s = s
    .replace(RE_DQUOTE, "§STR")
    .replace(RE_SQUOTE, "§STR")
    .replace(RE_UUID, "§UUID")
    .replace(RE_PATH, "§PATH")
    .replace(RE_HEX, "§HEX")
    .replace(RE_FLAG_VAL, "$1§V")
    .replace(RE_INT, "§N")
    .replace(/\s+/g, " ")
    .trim();
  return s;
}

/**
 * Coarse command key: the first two non-flag tokens of the normalized template
 * (e.g. "git status", "pnpm build"). Doubles as the bash bigram key and as a
 * component of the clustering signature.
 */
export function coarseBashKey(cmd: string): string {
  const norm = normalizeBash(cmd);
  const toks = norm.split(" ").filter((t) => t && !t.startsWith("-"));
  return toks.slice(0, 2).join(" ");
}

/** Collapse an mcp tool name to its leaf: `mcp__server__tool` → `tool`, dropping a `_mcp` suffix. */
export function collapseToolName(name: string): string {
  const short = name.includes("__") ? (name.split("__").pop() ?? name) : name;
  return short.replace(/_mcp$/, "");
}

// A compact, opinionated stopword list — English function words plus a handful
// of ubiquitous instruction verbs that carry no clustering signal.
const STOPWORDS = new Set<string>([
  "the", "a", "an", "and", "or", "but", "if", "then", "else", "of", "to", "in",
  "on", "at", "by", "for", "with", "as", "is", "are", "was", "were", "be", "been",
  "being", "it", "its", "this", "that", "these", "those", "i", "you", "we", "he",
  "she", "they", "them", "my", "your", "our", "me", "us", "do", "does", "did",
  "can", "could", "should", "would", "will", "shall", "may", "might", "must",
  "please", "let", "lets", "so", "not", "no", "yes", "from", "into", "out", "up",
  "down", "over", "under", "again", "here", "there", "what", "which", "who",
  "when", "where", "why", "how", "all", "any", "some", "just", "now", "get",
  "got", "want", "need", "like", "use", "using", "make", "made", "also", "than",
  // local-command / caveat wrapper noise that leaks into firstPrompt titles
  "caveat", "local", "command", "messages", "stdout",
]);

/**
 * Stopworded, lowercased 3-word shingles of a text blob. Empty array for text
 * with fewer than three content words.
 */
export function shingles(text: string): string[] {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((w) => w.length > 1 && !STOPWORDS.has(w));
  const out: string[] = [];
  for (let i = 0; i + 2 < words.length + 1 && i + 3 <= words.length; i++) {
    out.push(`${words[i]} ${words[i + 1]} ${words[i + 2]}`);
  }
  // Fall back to single words when the text is too short for trigrams — keeps
  // terse titles ("fix build") comparable.
  if (out.length === 0) return words;
  return out;
}

/** Content words (stopworded, lowercased) — used for TF-IDF cluster labels. */
export function contentWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((w) => w.length > 2 && !STOPWORDS.has(w));
}

/** Jaccard similarity of two sets; 0 when both are empty. */
export function jaccard<T>(a: Set<T>, b: Set<T>): number {
  if (a.size === 0 && b.size === 0) return 0;
  let inter = 0;
  const [small, large] = a.size < b.size ? [a, b] : [b, a];
  for (const x of small) if (large.has(x)) inter++;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}
