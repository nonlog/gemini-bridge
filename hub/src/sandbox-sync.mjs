// Built-in 1-call Workspace <-> Build Sandbox sync helpers (v3.16.0)
// Allows AI Studio Build (/app/applet) and Playground to pull multi-file local repo snapshots
// and push multi-file edits / unified diffs + run verification in a single external MCP round.

import path from "node:path";

function extractMcpText(rawRes) {
  if (rawRes == null) return "";
  if (typeof rawRes === "string") return rawRes;
  if (Array.isArray(rawRes.content)) {
    return rawRes.content
      .map((c) => (c && typeof c.text === "string" ? c.text : JSON.stringify(c)))
      .join("\n");
  }
  if (typeof rawRes.result === "string") return rawRes.result;
  if (typeof rawRes.output === "string") return rawRes.output;
  return JSON.stringify(rawRes);
}

function isWindowsWorkdir(workdir) {
  return /^[A-Za-z]:[\\/]/.test(String(workdir || "").trim()) || String(workdir || "").startsWith("\\\\");
}

function resolveSafeChildPath(workdir, relFile) {
  const cleanWorkdir = String(workdir || "").trim();
  const rawRel = String(relFile || "").trim();
  if (!rawRel) throw new Error("Empty file path in workspace sync.");
  const pathMod = isWindowsWorkdir(cleanWorkdir) ? path.win32 : path.posix;
  const base = pathMod.resolve(cleanWorkdir);
  const normalizedInput = isWindowsWorkdir(cleanWorkdir)
    ? rawRel.replace(/\//g, "\\")
    : rawRel.replace(/\\/g, "/");
  const full = pathMod.resolve(base, normalizedInput);
  const relCheck = pathMod.relative(base, full);
  if (!relCheck || relCheck.startsWith("..") || pathMod.isAbsolute(relCheck)) {
    throw new Error(`Path "${rawRel}" escapes workdir "${cleanWorkdir}".`);
  }
  return { full, relPosix: relCheck.replace(/\\/g, "/") };
}

export function resolveWorkspaceMcpServer(mcpPool, hubSettings, workdir, explicitHost = "", forceEnabledServers = null) {
  const allServers = mcpPool?.getAllToolsByServer?.() || [];
  const forced = forceEnabledServers instanceof Set ? forceEnabledServers : null;
  const disabledServers = new Set(hubSettings?.disabledMcpServers || []);

  const candidates = allServers.filter((srv) => {
    if (!srv || !Array.isArray(srv.tools) || srv.tools.length === 0) return false;
    if (!(forced && forced.has(srv.name)) && disabledServers.has(srv.name)) return false;
    const names = new Set(srv.tools.map((t) => t.name));
    return names.has("run_command") && names.has("write_file");
  });

  if (candidates.length === 0) {
    throw new Error(
      'No connected workspace MCP server with run_command + write_file (e.g. "log-dev" or "marble-dev") is enabled.'
    );
  }

  const hostHint = String(explicitHost || "").trim().toLowerCase();
  if (hostHint) {
    const exact = candidates.find((s) => s.name.toLowerCase() === hostHint);
    if (exact) return exact.name;
    const partial = candidates.find((s) => s.name.toLowerCase().includes(hostHint));
    if (partial) return partial.name;
  }

  const winPath = isWindowsWorkdir(workdir);
  if (winPath) {
    const logSrv = candidates.find((s) => /log/i.test(s.name));
    if (logSrv) return logSrv.name;
  } else if (String(workdir || "").trim().startsWith("/")) {
    const marbleSrv = candidates.find((s) => /marble/i.test(s.name));
    if (marbleSrv) return marbleSrv.name;
  }

  const logDefault = candidates.find((s) => /log/i.test(s.name));
  return (logDefault || candidates[0]).name;
}

const REMOTE_PULL_NODE_SCRIPT = `
const fs = require("fs");
const path = require("path");
const cp = require("child_process");

const cfg = JSON.parse(Buffer.from(process.argv[1], "base64").toString("utf8"));
const root = path.resolve(cfg.workdir);
if (!fs.existsSync(root)) {
  console.error("ERROR: workdir does not exist: " + root);
  process.exit(2);
}

const SKIP_DIRS = new Set([
  ".git", "node_modules", "target", "dist", "build", ".gradle", ".idea",
  ".next", "out", ".turbo", ".cache", "__pycache__", ".venv", "venv", "coverage", ".kotlin"
]);
const BINARY_EXTS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".bmp", ".pdf", ".zip", ".tar",
  ".gz", ".7z", ".rar", ".exe", ".dll", ".so", ".dylib", ".apk", ".aab", ".dex",
  ".jar", ".class", ".o", ".obj", ".pdb", ".lib", ".a", ".wasm", ".sqlite", ".sqlite3",
  ".db", ".woff", ".woff2", ".ttf", ".otf", ".mp3", ".mp4", ".wav", ".webm", ".pyc"
]);

let gitHeader = "";
try {
  const branch = cp.execSync("git rev-parse --abbrev-ref HEAD", { cwd: root, timeout: 3000, stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  const head = cp.execSync("git rev-parse --short HEAD", { cwd: root, timeout: 3000, stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  const status = cp.execSync("git status -s", { cwd: root, timeout: 3000, stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  gitHeader = "Git: " + branch + " @ " + head + (status ? "\\nDirty:\\n" + status.split("\\n").slice(0, 25).join("\\n") : " (clean)");
} catch (_) {}

const foundFiles = [];
const seen = new Set();

function addCandidate(absPath) {
  const rel = path.relative(root, absPath);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return;
  const relPosix = rel.replace(/\\\\/g, "/");
  if (seen.has(relPosix)) return;
  const ext = path.extname(relPosix).toLowerCase();
  if (BINARY_EXTS.has(ext)) return;
  let st;
  try { st = fs.statSync(absPath); } catch (_) { return; }
  if (!st.isFile()) return;
  seen.add(relPosix);
  foundFiles.push({ absPath, relPosix, size: st.size });
}

function walk(dir, depth) {
  if (depth > 8 || foundFiles.length >= 600) return;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const ent of entries) {
    if (ent.name.startsWith(".tmp_")) continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (SKIP_DIRS.has(ent.name)) continue;
      walk(full, depth + 1);
    } else if (ent.isFile()) {
      addCandidate(full);
    }
  }
}

const reqPaths = Array.isArray(cfg.paths) && cfg.paths.length > 0 ? cfg.paths : ["."];
for (const p of reqPaths) {
  const full = path.resolve(root, String(p || "."));
  let st;
  try { st = fs.statSync(full); } catch (_) { continue; }
  if (st.isFile()) addCandidate(full);
  else if (st.isDirectory()) walk(full, 0);
}

const out = [];
out.push("=== WORKSPACE SNAPSHOT: " + root + " ===");
if (gitHeader) out.push(gitHeader);
out.push("Matched text/source candidates: " + foundFiles.length);

let included = 0;
let usedBytes = 0;
const omitted = [];

for (const f of foundFiles) {
  if (included >= cfg.maxFiles || f.size > cfg.maxSingleFileBytes || usedBytes + f.size > cfg.maxTotalBytes) {
    omitted.push(f.relPosix + " (" + f.size + "B)");
    continue;
  }
  let buf;
  try { buf = fs.readFileSync(f.absPath); } catch (_) { continue; }
  if (buf.includes(0)) {
    omitted.push(f.relPosix + " (binary)");
    continue;
  }
  const text = buf.toString("utf8");
  const lines = text.split(/\\r?\\n/).length;
  included += 1;
  usedBytes += buf.length;
  out.push("\\n=== FILE: " + f.relPosix + " (" + lines + "L, " + buf.length + "B) ===");
  out.push(text);
}

if (omitted.length > 0) {
  out.push("\\n=== OMITTED FILES (" + omitted.length + ") ===");
  out.push(omitted.slice(0, 80).join(", ") + (omitted.length > 80 ? " ..." : ""));
  out.push("Tip: Call bridge.pull_workspace with specific paths:[...] to fetch any omitted files.");
}
process.stdout.write(out.join("\\n"));
`.trim();

export async function pullWorkspaceSnapshot({ mcpPool, hubSettings, turnForcedServers, args = {} }) {
  const workdir = String(args.workdir || args.cwd || args.repo || "").trim();
  if (!workdir) {
    return {
      ok: false,
      text: 'bridge.pull_workspace requires "workdir" (e.g. "D:\\\\Workspace\\\\my-repo" or "/root/Workspace/my-repo").',
    };
  }
  const serverName = resolveWorkspaceMcpServer(mcpPool, hubSettings, workdir, args.host || args.server, turnForcedServers);
  const maxFiles = Math.max(1, Math.min(80, Number(args.maxFiles) || 35));
  const maxTotalBytes = Math.max(8000, Math.min(300000, Number(args.maxTotalBytes || args.maxBytes) || 180000));
  const maxSingleFileBytes = Math.min(maxTotalBytes, 90000);
  const paths = Array.isArray(args.paths)
    ? args.paths.map(String).filter(Boolean)
    : typeof args.path === "string" && args.path.trim()
    ? [args.path.trim()]
    : ["."];

  const cfgB64 = Buffer.from(
    JSON.stringify({ workdir, paths, maxFiles, maxTotalBytes, maxSingleFileBytes }),
    "utf8"
  ).toString("base64");
  const scriptB64 = Buffer.from(REMOTE_PULL_NODE_SCRIPT, "utf8").toString("base64");
  const cmd = `node -e "eval(Buffer.from('${scriptB64}','base64').toString('utf8'))" ${cfgB64}`;

  const rawRes = await mcpPool.callTool(serverName, "run_command", {
    CommandLine: cmd,
    WaitMsBeforeAsync: 10000,
    toolSummary: "Pull workspace snapshot for sandbox",
  });
  const isErr = Boolean(rawRes && typeof rawRes === "object" && rawRes.isError === true);
  const text = extractMcpText(rawRes);
  return {
    ok: !isErr && !/ERROR: workdir does not exist/i.test(text),
    server: serverName,
    text: `[Synced via ${serverName}]\n${text}`,
  };
}

const REMOTE_FINALIZE_PUSH_SCRIPT = `
const fs = require("fs");
const path = require("path");
const cp = require("child_process");

const cfg = JSON.parse(Buffer.from(process.argv[1], "base64").toString("utf8"));
const root = path.resolve(cfg.workdir);
const summary = [];

if (cfg.patchFile) {
  const patchAbs = path.resolve(root, cfg.patchFile);
  try {
    cp.execFileSync("git", ["apply", "--whitespace=nowarn", patchAbs], { cwd: root, timeout: 10000, stdio: ["ignore", "pipe", "pipe"] });
    summary.push("Applied unified git patch cleanly.");
  } catch (err) {
    const stderr = err.stderr ? err.stderr.toString() : err.message;
    try { fs.unlinkSync(patchAbs); } catch (_) {}
    console.error("GIT_APPLY_FAILED: " + stderr);
    process.exit(3);
  }
  try { fs.unlinkSync(patchAbs); } catch (_) {}
}

if (Array.isArray(cfg.deletePaths)) {
  for (const rel of cfg.deletePaths) {
    const target = path.resolve(root, rel);
    const relCheck = path.relative(root, target);
    if (!relCheck || relCheck.startsWith("..") || path.isAbsolute(relCheck)) continue;
    if (fs.existsSync(target)) {
      fs.rmSync(target, { force: true });
      summary.push("Deleted " + rel);
    }
  }
}

if (cfg.verifyCommand) {
  try {
    const out = cp.execSync(cfg.verifyCommand, { cwd: root, timeout: 20000, stdio: ["ignore", "pipe", "pipe"] }).toString();
    summary.push("--- verifyCommand output ---\\n" + out.trim());
  } catch (err) {
    const stdout = err.stdout ? err.stdout.toString() : "";
    const stderr = err.stderr ? err.stderr.toString() : err.message;
    summary.push("--- verifyCommand FAILED ---\\n" + (stdout + "\\n" + stderr).trim());
    process.stdout.write(summary.join("\\n"));
    process.exit(4);
  }
}

process.stdout.write(summary.join("\\n"));
`.trim();

export async function pushWorkspaceChanges({ mcpPool, hubSettings, turnForcedServers, args = {} }) {
  const workdir = String(args.workdir || args.cwd || args.repo || "").trim();
  if (!workdir) {
    return {
      ok: false,
      text: 'bridge.push_workspace requires "workdir" (e.g. "D:\\\\Workspace\\\\my-repo" or "/root/Workspace/my-repo").',
    };
  }

  const rawFiles = Array.isArray(args.files) ? args.files : [];
  const rawDeletes = Array.isArray(args.deletePaths) ? [...args.deletePaths] : [];
  const patchText = typeof args.patch === "string" && args.patch.trim() ? args.patch : "";
  const verifyCommand = typeof args.verifyCommand === "string" && args.verifyCommand.trim() ? args.verifyCommand.trim() : "";

  if (rawFiles.length === 0 && rawDeletes.length === 0 && !patchText && !verifyCommand) {
    return {
      ok: false,
      text: 'bridge.push_workspace requires at least one of "files" ([{path, content}]), "patch" (unified diff), "deletePaths", or "verifyCommand".',
    };
  }

  const serverName = resolveWorkspaceMcpServer(mcpPool, hubSettings, workdir, args.host || args.server, turnForcedServers);

  const writes = [];
  const deletes = [];
  for (const item of rawFiles) {
    if (!item || typeof item !== "object") continue;
    const relInput = item.path || item.file || item.relativePath;
    const { full, relPosix } = resolveSafeChildPath(workdir, relInput);
    if (item.delete === true) {
      deletes.push(relPosix);
    } else {
      writes.push({ full, relPosix, content: String(item.content ?? "") });
    }
  }
  for (const d of rawDeletes) {
    const { relPosix } = resolveSafeChildPath(workdir, d);
    if (!deletes.includes(relPosix)) deletes.push(relPosix);
  }

  // Write files in parallel batches of 6 using native MCP write_file (zero shell escaping risk)
  const writtenPaths = [];
  const BATCH_SIZE = 6;
  for (let i = 0; i < writes.length; i += BATCH_SIZE) {
    const slice = writes.slice(i, i + BATCH_SIZE);
    await Promise.all(
      slice.map(async (w) => {
        const res = await mcpPool.callTool(serverName, "write_file", {
          Path: w.full,
          Content: w.content,
          Overwrite: true,
        });
        if (res && typeof res === "object" && res.isError === true) {
          throw new Error(`Failed writing ${w.relPosix}: ${extractMcpText(res)}`);
        }
        writtenPaths.push(w.relPosix);
      })
    );
  }

  let patchRelName = "";
  if (patchText) {
    patchRelName = `.bridge_sync_${Date.now()}.patch`;
    const { full: patchFull } = resolveSafeChildPath(workdir, patchRelName);
    const normalizedPatch = patchText.endsWith("\n") ? patchText : `${patchText}\n`;
    const pRes = await mcpPool.callTool(serverName, "write_file", {
      Path: patchFull,
      Content: normalizedPatch,
      Overwrite: true,
    });
    if (pRes && typeof pRes === "object" && pRes.isError === true) {
      throw new Error(`Failed staging patch file: ${extractMcpText(pRes)}`);
    }
  }

  const lines = [`[Pushed to ${workdir} via ${serverName}]`];
  if (writtenPaths.length > 0) {
    lines.push(`Wrote ${writtenPaths.length} file(s): ${writtenPaths.join(", ")}`);
  }

  if (patchRelName || deletes.length > 0 || verifyCommand) {
    const cfgB64 = Buffer.from(
      JSON.stringify({
        workdir,
        patchFile: patchRelName || "",
        deletePaths: deletes,
        verifyCommand,
      }),
      "utf8"
    ).toString("base64");
    const scriptB64 = Buffer.from(REMOTE_FINALIZE_PUSH_SCRIPT, "utf8").toString("base64");
    const cmd = `node -e "eval(Buffer.from('${scriptB64}','base64').toString('utf8'))" ${cfgB64}`;
    const finRes = await mcpPool.callTool(serverName, "run_command", {
      CommandLine: cmd,
      WaitMsBeforeAsync: 10000,
      toolSummary: "Apply workspace sync patch/deletes and verify",
    });
    const finErr = Boolean(finRes && typeof finRes === "object" && finRes.isError === true);
    const finText = extractMcpText(finRes).trim();
    if (finText) lines.push(finText);
    if (finErr || /GIT_APPLY_FAILED:|verifyCommand FAILED|Command exited with code [1-9]/i.test(finText)) {
      return { ok: false, server: serverName, text: lines.join("\n") };
    }
  }

  return { ok: true, server: serverName, text: lines.join("\n") };
}
