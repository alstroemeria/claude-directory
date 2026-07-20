// Pure pricing model for the context/cost meter. No `fs` — safe to import on the client.
//
// USD-per-million-token base rates per model family, from Anthropic's published pricing.
// Cache writes bill at two TTL tiers: 5-minute at 1.25× base input, 1-hour at 2× base input.
// Cache reads (hits/refreshes) bill at 0.1× base input. Current models serve their full
// context window at flat rates; the legacy 2×-input / 1.5×-output long-context premium above
// 200k only ever applied to the Sonnet 4 / 4.5 [1m] beta.

export const MAX = 1_000_000; // absolute context-window ceiling / fallback window
export const THR = 200_000; // legacy long-context premium threshold (Sonnet 4 / 4.5 [1m])

export type ModelFamily = "fable" | "opus" | "sonnet" | "haiku";

export type Rates = { inp: number; out: number; cw5m: number; cw1h: number; cr: number };

// per-million-token rates: fresh input, output, 5m cache write, 1h cache write, cache read
export const PRICES: Record<ModelFamily, Rates> = {
  fable: { inp: 10, out: 50, cw5m: 12.5, cw1h: 20, cr: 1 },
  opus: { inp: 5, out: 25, cw5m: 6.25, cw1h: 10, cr: 0.5 },
  sonnet: { inp: 3, out: 15, cw5m: 3.75, cw1h: 6, cr: 0.3 },
  haiku: { inp: 1, out: 5, cw5m: 1.25, cw1h: 2, cr: 0.1 },
};

export const MODEL_LABEL: Record<ModelFamily, string> = {
  fable: "Fable",
  opus: "Opus",
  sonnet: "Sonnet",
  haiku: "Haiku",
};

/** Map a raw model id (e.g. "claude-opus-4-8", "claude-fable-5") to a pricing family. */
export function resolveModel(id: string | undefined | null): ModelFamily {
  const s = (id ?? "").toLowerCase();
  if (s.includes("fable")) return "fable";
  if (s.includes("haiku")) return "haiku";
  if (s.includes("sonnet")) return "sonnet";
  return "opus";
}

/** Usable context window for a model id, in tokens. Case-insensitive like resolveModel. */
export function contextWindow(modelId: string | undefined | null): number {
  const s = (modelId ?? "").toLowerCase();
  if (s.includes("haiku")) return 200_000; // Haiku 4.5 tops out at 200K, no 1M variant
  if (s.includes("[1m]")) return MAX; // explicit 1M-variant suffix carried in the raw id
  if (s.includes("sonnet-5")) return MAX; // Sonnet 5 serves 1M with no variant suffix
  if (s.includes("fable")) return MAX; // Fable 5's window is 1M by default
  if (s.includes("opus-4-7") || s.includes("opus-4-8")) return MAX; // Opus 4.7/4.8 serve 1M
  return 200_000; // older models default to the 200K window
}

/** Whether the legacy 200k long-context premium applies — Sonnet 4 / 4.5 [1m] beta only. */
export function hasLongContextPremium(modelId: string | undefined | null): boolean {
  const s = (modelId ?? "").toLowerCase();
  // Sonnet 4.6, Sonnet 5, Opus 4.7/4.8, and Fable 5 all serve their full window at flat rates.
  return s.includes("sonnet-4") && !s.includes("sonnet-4-6");
}

/** Tokens billed per turn — `ctx`, `cr`, `cw5m`, `cw1h`, `inp`, `out`. */
export type CostInput = {
  ctx: number;
  cr: number;
  cw5m: number;
  cw1h: number;
  inp: number;
  out: number;
};

// 2× input / 1.5× output above THR, but only for the legacy Sonnet 4 / 4.5 [1m] beta.
function premiumFor(ctx: number, modelId: string): { input: number; output: number } {
  return ctx > THR && hasLongContextPremium(modelId)
    ? { input: 2, output: 1.5 }
    : { input: 1, output: 1 };
}

/** Actual (cache-aware) cost of a single turn, in USD. Resolves the family from `modelId`. */
export function turnCost(t: CostInput, modelId: string): number {
  const R = PRICES[resolveModel(modelId)];
  const p = premiumFor(t.ctx, modelId);
  const inSide = t.cr * R.cr + t.cw5m * R.cw5m + t.cw1h * R.cw1h + t.inp * R.inp;
  return (inSide * p.input + t.out * R.out * p.output) / 1e6;
}

/** Hypothetical cost if the whole context were re-billed at the full input rate every turn. */
export function turnCostNoCache(t: CostInput, modelId: string): number {
  const R = PRICES[resolveModel(modelId)];
  const p = premiumFor(t.ctx, modelId);
  return (t.ctx * R.inp * p.input + t.out * R.out * p.output) / 1e6;
}
