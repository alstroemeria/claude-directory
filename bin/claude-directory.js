#!/usr/bin/env node

const [nodeMajor, nodeMinor] = process.versions.node.split(".").map(Number);
if (nodeMajor < 20 || (nodeMajor === 20 && nodeMinor < 9)) {
  console.error(
    `claude-directory requires Node >= 20.9 (you have ${process.version})`
  );
  process.exit(1);
}

const { spawn } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const os = require("os");

const PKG_ROOT = path.resolve(__dirname, "..");
const STATE_DIR = path.join(os.homedir(), ".claude-directory");

// Each distinct CLAUDE_CONFIG_DIR gets its own dashboard state (pid/port/log) and a
// deterministic default port, so one dashboard per Claude home can run side by side.
const CONFIG_DIR = process.env.CLAUDE_CONFIG_DIR
  ? path.resolve(process.env.CLAUDE_CONFIG_DIR)
  : null;
const CONFIG_HASH = CONFIG_DIR
  ? crypto.createHash("sha256").update(CONFIG_DIR).digest("hex")
  : null;
const STATE_SUFFIX = CONFIG_HASH ? `-${CONFIG_HASH.slice(0, 8)}` : "";
const PID_FILE = path.join(STATE_DIR, `dashboard${STATE_SUFFIX}.pid`);
const PORT_FILE = path.join(STATE_DIR, `dashboard${STATE_SUFFIX}.port`);
const LOG_FILE = path.join(STATE_DIR, `dashboard${STATE_SUFFIX}.log`);
const DEFAULT_PORT = CONFIG_HASH
  ? 4850 + (parseInt(CONFIG_HASH.slice(0, 6), 16) % 100)
  : 4849;

// The search engine (llama.cpp + sqlite native deps) is heavy and can't be
// bundled cross-platform, so it's installed on demand into a user-writable
// sidecar rather than shipped in the package. Its presence lights up search.
const ENGINE_DIR = path.join(STATE_DIR, "engine");
const ENGINE_MODULES = path.join(ENGINE_DIR, "node_modules");
const ENGINE_PKG = path.join(ENGINE_MODULES, "@tobilu", "qmd", "package.json");
// When running from source, the engine is a devDependency in the repo's own
// node_modules — so search already works without a sidecar install.
const REPO_ENGINE_PKG = path.join(
  PKG_ROOT, "node_modules", "@tobilu", "qmd", "package.json"
);
const SEARCH_CONFIG = path.join(STATE_DIR, "search.json");
const MODELS_DIR = path.join(os.homedir(), ".cache", "qmd", "models");
const INDEX_DB = path.join(
  os.homedir(), ".cache", "claude-directory", `search${STATE_SUFFIX}`, "index.sqlite"
);

function ensureStateDir() {
  fs.mkdirSync(STATE_DIR, { recursive: true });
}

function readPid() {
  try {
    const pid = parseInt(fs.readFileSync(PID_FILE, "utf8").trim(), 10);
    return Number.isNaN(pid) ? null : pid;
  } catch {
    return null;
  }
}

function readPort() {
  try {
    return parseInt(fs.readFileSync(PORT_FILE, "utf8").trim(), 10);
  } catch {
    return DEFAULT_PORT;
  }
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function clearPidFiles() {
  try { fs.unlinkSync(PID_FILE); } catch {}
  try { fs.unlinkSync(PORT_FILE); } catch {}
}

function parsePort(args) {
  const i = args.indexOf("--port");
  if (i >= 0 && args[i + 1]) {
    const n = parseInt(args[i + 1], 10);
    if (!Number.isNaN(n)) return n;
  }
  return DEFAULT_PORT;
}

function parseMode(args) {
  if (args.includes("--prod")) return "prod";
  return "dev";
}

// Bind host. Default is loopback (localhost only). `--lan` binds all interfaces
// so other devices on the network can reach it; `--host X` sets it explicitly.
function parseHost(args) {
  if (args.includes("--lan")) return "0.0.0.0";
  const i = args.indexOf("--host");
  if (i >= 0 && args[i + 1]) return args[i + 1];
  return "127.0.0.1";
}

// First non-internal IPv4 — the address other devices use to reach this Mac.
function lanIp() {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === "IPv4" && !net.internal) return net.address;
    }
  }
  return null;
}

function printConfigDir() {
  if (process.env.CLAUDE_CONFIG_DIR) {
    console.log(
      `Claude config: ${path.resolve(process.env.CLAUDE_CONFIG_DIR)}`
    );
  }
}

function resolveRuntime(port, mode, host) {
  const standaloneDir = path.join(PKG_ROOT, ".next", "standalone");
  const serverJs = path.join(standaloneDir, "server.js");

  if (fs.existsSync(serverJs)) {
    return {
      command: process.execPath,
      args: [serverJs],
      cwd: standaloneDir,
      mode: "prod",
      env: {
        ...process.env,
        ...searchEnv(),
        PORT: String(port),
        HOSTNAME: host,
        NEXT_TELEMETRY_DISABLED: "1",
      },
    };
  }

  try {
    const nextBin = require.resolve("next/dist/bin/next", { paths: [PKG_ROOT] });
    return {
      command: process.execPath,
      args: [
        nextBin,
        mode === "prod" ? "start" : "dev",
        "-p",
        String(port),
        "-H",
        host,
      ],
      cwd: PKG_ROOT,
      mode,
      env: {
        ...process.env,
        ...searchEnv(),
        PORT: String(port),
        NEXT_TELEMETRY_DISABLED: "1",
      },
    };
  } catch {
    return null;
  }
}

function start(args) {
  ensureStateDir();
  const existing = readPid();
  if (existing && isAlive(existing)) {
    console.log(
      `Dashboard already running (pid ${existing}) at http://localhost:${readPort()}`
    );
    printConfigDir();
    return;
  }
  if (existing) clearPidFiles();

  const port = parsePort(args);
  const host = parseHost(args);
  const requestedMode = parseMode(args);
  const runtime = resolveRuntime(port, requestedMode, host);
  if (!runtime) {
    console.error(
      "claude-directory runtime not found. npm users should reinstall with 'npm i -g @alstroemeria/claude-directory'; contributors should run 'pnpm install'."
    );
    process.exit(1);
  }

  const log = fs.openSync(LOG_FILE, "a");
  const child = spawn(runtime.command, runtime.args, {
    cwd: runtime.cwd,
    detached: true,
    windowsHide: true,
    stdio: ["ignore", log, log],
    env: runtime.env,
  });
  child.unref();

  fs.writeFileSync(PID_FILE, String(child.pid));
  fs.writeFileSync(PORT_FILE, String(port));

  console.log(`Dashboard started (pid ${child.pid}) at http://localhost:${port}`);
  if (host !== "127.0.0.1" && host !== "localhost") {
    const ip = lanIp();
    if (ip) console.log(`LAN:   http://${ip}:${port}  (stable — port is deterministic)`);
    console.warn(
      "⚠ Bound to all interfaces: anyone on your network can read your ~/.claude\n" +
      "  (sessions, transcripts, settings). Use only on trusted networks; omit --lan to keep it local."
    );
  }
  console.log(`Mode: ${runtime.mode}`);
  console.log(`Logs: ${LOG_FILE}`);
  printConfigDir();
}

function stop() {
  const pid = readPid();
  if (!pid || !isAlive(pid)) {
    console.log("Dashboard is not running");
    clearPidFiles();
    return;
  }
  try {
    process.kill(pid, "SIGTERM");
    console.log(`Stopped dashboard (pid ${pid})`);
  } catch (err) {
    console.error(`Failed to stop pid ${pid}: ${err.message}`);
  }
  clearPidFiles();
}

function status() {
  const pid = readPid();
  if (!pid) {
    console.log("Dashboard is not running");
    printConfigDir();
    return;
  }
  if (!isAlive(pid)) {
    console.log(`Dashboard pid ${pid} not alive (stale PID file)`);
    clearPidFiles();
    printConfigDir();
    return;
  }
  console.log(`Dashboard running (pid ${pid}) at http://localhost:${readPort()}`);
  printConfigDir();
}

function restart(args) {
  stop();
  start(args);
}

// ── search engine (opt-in advanced search) ──────────────────────────────────

function readSearchConfig() {
  try {
    return JSON.parse(fs.readFileSync(SEARCH_CONFIG, "utf8"));
  } catch {
    return {};
  }
}

function writeSearchConfig(cfg) {
  ensureStateDir();
  fs.writeFileSync(SEARCH_CONFIG, JSON.stringify(cfg, null, 2));
}

// Path to the engine's package.json wherever it resolves from (installed
// sidecar first, then the repo's own node_modules for source checkouts), or
// null when the engine isn't available at all.
function enginePkgJsonPath() {
  if (fs.existsSync(ENGINE_PKG)) return ENGINE_PKG;
  if (fs.existsSync(REPO_ENGINE_PKG)) return REPO_ENGINE_PKG;
  return null;
}

function engineInstalled() {
  return enginePkgJsonPath() !== null;
}

// The engine version this build was tested against, pinned so an upgrade
// can't silently break the app's expectations of the search API.
function engineSpec() {
  try {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(PKG_ROOT, "package.json"), "utf8")
    );
    const v = pkg.devDependencies && pkg.devDependencies["@tobilu/qmd"];
    return v ? `@tobilu/qmd@${v}` : "@tobilu/qmd@latest";
  } catch {
    return "@tobilu/qmd@latest";
  }
}

// Extra env a launched dashboard needs to discover a locally-installed engine
// (NODE_PATH) and/or a configured remote index. Merged into the server env.
function searchEnv() {
  const env = {};
  // Only the installed sidecar needs NODE_PATH; a repo/bundled copy resolves
  // natively without it.
  if (fs.existsSync(ENGINE_PKG)) {
    env.NODE_PATH = [ENGINE_MODULES, process.env.NODE_PATH]
      .filter(Boolean)
      .join(path.delimiter);
  }
  const cfg = readSearchConfig();
  if (cfg.remoteUrl) env.CLAUDE_DIRECTORY_SEARCH_URL = cfg.remoteUrl;
  return env;
}

function fmtBytes(n) {
  const units = ["B", "KB", "MB", "GB"];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n.toFixed(i ? 1 : 0)} ${units[i]}`;
}

function cachedModels() {
  try {
    return fs
      .readdirSync(MODELS_DIR)
      .filter((f) => f.endsWith(".gguf"))
      .map((f) => fs.statSync(path.join(MODELS_DIR, f)).size);
  } catch {
    return [];
  }
}

// Restart a running dashboard so it picks up the new engine/remote config.
// If nothing is running, just tell the user how to start it.
function restartIfRunning() {
  const pid = readPid();
  if (pid && isAlive(pid)) {
    console.log("Restarting dashboard to apply…");
    restart(["--port", String(readPort())]);
  } else {
    console.log("Start the dashboard when ready:  claude-directory start");
  }
}

function searchStatus() {
  const cfg = readSearchConfig();
  console.log("Search:");
  if (cfg.remoteUrl) {
    console.log(`  Mode:    remote index (${cfg.remoteUrl})`);
  } else if (engineInstalled()) {
    const pkgPath = enginePkgJsonPath();
    let v = "unknown";
    try {
      v = JSON.parse(fs.readFileSync(pkgPath, "utf8")).version;
    } catch {}
    const fromRepo = pkgPath === REPO_ENGINE_PKG;
    console.log(`  Mode:    local (engine v${v}${fromRepo ? ", from source" : ""})`);
  } else {
    console.log("  Mode:    not set up  →  claude-directory search enable");
  }

  const models = cachedModels();
  if (models.length) {
    const total = models.reduce((a, b) => a + b, 0);
    console.log(`  Models:  ${models.length} cached (${fmtBytes(total)})`);
  } else {
    console.log("  Models:  none yet (download on first semantic search)");
  }

  try {
    console.log(`  Index:   ${fmtBytes(fs.statSync(INDEX_DB).size)}`);
  } catch {
    console.log("  Index:   not built yet");
  }
  printConfigDir();
}

function searchEnable(args) {
  ensureStateDir();

  const ri = args.indexOf("--remote");
  if (ri >= 0) {
    const url = args[ri + 1];
    if (!url || url.startsWith("-")) {
      console.error("Usage: claude-directory search enable --remote <url>");
      process.exit(1);
    }
    const cfg = readSearchConfig();
    cfg.remoteUrl = url.replace(/\/$/, "");
    cfg.enabled = true;
    writeSearchConfig(cfg);
    console.log(`Remote search index set: ${cfg.remoteUrl}`);
    restartIfRunning();
    return;
  }

  if (engineInstalled()) {
    // Engine present but semantic search is opt-in — flip the flag on so the
    // dashboard actually loads it (default is off).
    const cfg = readSearchConfig();
    cfg.enabled = true;
    writeSearchConfig(cfg);
    console.log("Local search enabled.");
    restartIfRunning();
    return;
  }

  const spec = engineSpec();
  fs.mkdirSync(ENGINE_DIR, { recursive: true });
  const pkgFile = path.join(ENGINE_DIR, "package.json");
  if (!fs.existsSync(pkgFile)) {
    fs.writeFileSync(
      pkgFile,
      JSON.stringify({ name: "claude-directory-engine", private: true }, null, 2)
    );
  }

  console.log(`Installing local search engine (${spec})…`);
  console.log("One-time native dependency download; models come later on first search.\n");

  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  const child = spawn(
    npm,
    ["install", spec, "--prefix", ENGINE_DIR, "--no-audit", "--no-fund", "--loglevel", "error"],
    { stdio: "inherit" }
  );

  child.on("error", (err) => {
    if (err.code === "ENOENT") {
      console.error(
        "\nCould not run npm (not on PATH). Local search needs npm to install its\n" +
        "engine. Install Node's npm, or use a remote index instead:\n" +
        "  claude-directory search enable --remote <url>"
      );
    } else {
      console.error(`\nInstall failed: ${err.message}`);
    }
    process.exit(1);
  });

  child.on("exit", (code) => {
    if (code !== 0) {
      console.error(`\nInstall failed (npm exited ${code}).`);
      console.error(
        "If your platform lacks prebuilt binaries you may need build tools,\n" +
        "or use:  claude-directory search enable --remote <url>"
      );
      process.exit(1);
    }
    const cfg = readSearchConfig();
    if (cfg.remoteUrl) delete cfg.remoteUrl;
    cfg.enabled = true;
    writeSearchConfig(cfg);
    console.log("\n✓ Local search enabled.");
    console.log("  Models (~300 MB+) download automatically on your first semantic search.");
    restartIfRunning();
  });
}

function searchDisable(args) {
  const purge = args.includes("--purge");
  let changed = false;

  const cfg = readSearchConfig();
  if (cfg.remoteUrl || cfg.enabled) {
    if (cfg.remoteUrl) {
      delete cfg.remoteUrl;
      console.log("Cleared remote index.");
    }
    cfg.enabled = false;
    writeSearchConfig(cfg);
    changed = true;
  }
  if (fs.existsSync(ENGINE_DIR)) {
    fs.rmSync(ENGINE_DIR, { recursive: true, force: true });
    console.log("Removed local search engine.");
    changed = true;
  }
  if (purge) {
    fs.rmSync(MODELS_DIR, { recursive: true, force: true });
    console.log("Purged cached models.");
  }
  if (!changed && !purge) {
    console.log("Search was not set up; nothing to disable.");
    return;
  }
  restartIfRunning();
}

function search(args) {
  const sub = args.shift() || "status";
  switch (sub) {
    case "enable": searchEnable(args); break;
    case "disable": searchDisable(args); break;
    case "status": searchStatus(); break;
    default:
      console.error(`Unknown search command: ${sub}`);
      printUsage(process.stderr);
      process.exit(1);
  }
}

function printUsage(stream = process.stdout) {
  stream.write(
    "Usage: claude-directory [start|stop|status|restart] [--port N] [--prod] [--lan | --host ADDR]\n" +
    "       claude-directory dashboard <start|stop|status|restart> [--port N] [--prod] [--lan | --host ADDR]\n" +
    "       claude-directory search <enable|disable|status> [--remote <url>] [--purge]\n" +
    "       claude-directory --help | --version\n" +
    "\n" +
    "  --lan          bind all interfaces so other devices on your network can reach it\n" +
    "                 (exposes ~/.claude with no auth — trusted networks only)\n" +
    "  --host ADDR    bind a specific address (default 127.0.0.1, localhost only)\n" +
    "  search enable  turn on transcript search (one-time engine + model download)\n" +
    "         --remote <url>   use a remote search index instead of a local engine\n" +
    "  search disable [--purge]   turn it off (--purge also deletes cached models)\n"
  );
}

function printVersion() {
  const packageJson = JSON.parse(
    fs.readFileSync(path.join(PKG_ROOT, "package.json"), "utf8")
  );
  console.log(packageJson.version);
}

const args = process.argv.slice(2);

if (args[0] === "--version" || args[0] === "-v") {
  printVersion();
  process.exit(0);
}

if (args[0] === "--help" || args[0] === "-h") {
  printUsage();
  process.exit(0);
}

let command;
if (args[0] === "dashboard") {
  args.shift();
  command = args.shift();
} else if (args.length === 0 || args[0].startsWith("-")) {
  command = "start";
} else {
  command = args.shift();
}

switch (command) {
  case "start": start(args); break;
  case "stop": stop(); break;
  case "status": status(); break;
  case "restart": restart(args); break;
  case "search": search(args); break;
  default:
    printUsage(process.stderr);
    process.exit(1);
}
