import { promises as fs } from "fs";
import path from "path";
import { claudeDir } from "./claude-paths";

const pluginsDir = path.join(claudeDir, "plugins");

export type PluginInstall = {
  scope: string;
  installPath: string;
  version: string;
  installedAt: string;
  lastUpdated: string;
};

export type PluginEntry = {
  /** Full key, e.g. "code-simplifier@claude-plugins-official". */
  key: string;
  name: string;
  marketplace: string;
  installs: PluginInstall[];
};

export type MarketplaceEntry = {
  name: string;
  sourceKind: string;
  sourceRepo: string;
  installLocation: string;
  lastUpdated: string;
};

export type PluginsData = {
  plugins: PluginEntry[];
  marketplaces: MarketplaceEntry[];
};

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

export async function readPlugins(): Promise<PluginsData> {
  const plugins: PluginEntry[] = [];
  const marketplaces: MarketplaceEntry[] = [];

  try {
    const raw = await fs.readFile(path.join(pluginsDir, "installed_plugins.json"), "utf8");
    const parsed = JSON.parse(raw) as { plugins?: Record<string, unknown> };
    for (const [key, value] of Object.entries(parsed.plugins ?? {})) {
      const at = key.lastIndexOf("@");
      const name = at === -1 ? key : key.slice(0, at);
      const marketplace = at === -1 ? "" : key.slice(at + 1);
      const installs = (Array.isArray(value) ? value : [])
        .filter((v): v is Record<string, unknown> => v !== null && typeof v === "object")
        .map((v) => ({
          scope: str(v.scope),
          installPath: str(v.installPath),
          version: str(v.version),
          installedAt: str(v.installedAt),
          lastUpdated: str(v.lastUpdated),
        }));
      plugins.push({ key, name, marketplace, installs });
    }
    plugins.sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    // no installed plugins file
  }

  try {
    const raw = await fs.readFile(path.join(pluginsDir, "known_marketplaces.json"), "utf8");
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    for (const [name, value] of Object.entries(parsed)) {
      if (value === null || typeof value !== "object") continue;
      const v = value as Record<string, unknown>;
      const source = (v.source ?? {}) as Record<string, unknown>;
      marketplaces.push({
        name,
        sourceKind: str(source.source),
        sourceRepo: str(source.repo) || str(source.url) || str(source.path),
        installLocation: str(v.installLocation),
        lastUpdated: str(v.lastUpdated),
      });
    }
    marketplaces.sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    // no marketplaces file
  }

  return { plugins, marketplaces };
}
