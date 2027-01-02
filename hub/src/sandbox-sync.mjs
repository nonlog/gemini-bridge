// Out-of-Band Build Sandbox <-> Local Workspace Tunnel & CLI (v3.19.0)
// Eliminates 12KB chat truncation, double token bloat, and 50+ per-file MCP rounds:
// - Streams full gzipped repo snapshots (git ls-files + .local/) via one-time stage buffers between Log/marble and /app/applet
// - Tracks SHA-256 manifests inside /app/applet/ws/<repo>/.wsync-manifest.json so `wsync push` atomically writes ONLY changed/deleted files
// - Supports binary-safe `wsync pull-file` (for screenshots -> native Build view_file) and in-turn `wsync mcp` / `wsync progress` (0 extra Ultra prompts!)

import crypto from "node:crypto";
import path from "node:path";
import zlib from "node:zlib";

export const SANDBOX_GATED_FILE_TOOLS = new Set([
  "read_file",
  "read_slices",
  "quick_outline",
  "batch_search",
  "edit_file",
  "apply_edits",
  "write_file",
  "run_checks",
  "execute",
  "poll_execution",
  "cancel_execution",
]);

export function isWorkspaceFileServerName(serverName = "") {
  return /^(?:ltp-dev|hub-dev|dsk-dev|log-dev|marble-dev|gemini-workspace)$/i.test(String(serverName || "").trim());
}

export function isGatedSandboxFileTool(serverName, toolName) {
  return isWorkspaceFileServerName(serverName) && SANDBOX_GATED_FILE_TOOLS.has(String(toolName || "").trim());
}

// Ephemeral in-memory binary staging store (Log/marble <-> Hub <-> /app/applet) avoiding 45KB MCP stdout truncation
const stageBuffers = new Map(); // stageId -> { buf: Buffer, contentType: string, expiresAt: number }

function sweepExpiredStages() {
  const now = Date.now();
  for (const [k, v] of stageBuffers.entries()) {
    if (!v || v.expiresAt <= now) stageBuffers.delete(k);
  }
}

export function createStageSlot(
  initialBuf = null,
  contentType = "application/octet-stream",
  ttlMs = 90000,
  deleteOnRead = true
) {
  sweepExpiredStages();
  const stageId = crypto.randomBytes(24).toString("base64url");
  stageBuffers.set(stageId, {
    buf: initialBuf,
    contentType,
    expiresAt: Date.now() + ttlMs,
    deleteOnRead: Boolean(deleteOnRead),
  });
  return stageId;
}

export function putStageBuffer(stageId, buf, contentType = "application/octet-stream") {
  sweepExpiredStages();
  const slot = stageBuffers.get(stageId);
  if (!slot) return false;
  slot.buf = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  slot.contentType = contentType || slot.contentType;
  slot.expiresAt = Date.now() + 90000;
  return true;
}

export function consumeStageBuffer(stageId, deleteOnRead = true) {
  sweepExpiredStages();
  const slot = stageBuffers.get(stageId);
  if (!slot || !slot.buf) return null;
  if (deleteOnRead && slot.deleteOnRead !== false) stageBuffers.delete(stageId);
  return slot;
}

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

export function isWindowsWorkdir(workdir) {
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

export function inferConversationWorkdir(conv, recentMessages = []) {
  const hay = [
    conv?.title || "",
    conv?.goal || "",
    ...(Array.isArray(recentMessages) ? recentMessages.slice(-8).map((m) => String(m?.content || "").slice(0, 800)) : []),
  ].join("\n");

  const winMatch = hay.match(/\b([A-Za-z]:[\\/](?:Workspace|workspace)[\\/][A-Za-z0-9_.-]+)/);
  if (winMatch) return winMatch[1].replace(/\//g, "\\");

  const linuxMatch = hay.match(/(\/(?:root\/Workspace|opt)\/[A-Za-z0-9_.-]+)/);
  if (linuxMatch) return linuxMatch[1];

  if (/coloros\s*native/i.test(hay)) return "D:\\Workspace\\ColorOSNative";
  if (/pixel[- ]?aod/i.test(hay)) return "D:\\Workspace\\pixel-aod-xposed";
  if (/\bconduit\b/i.test(hay)) return "D:\\Workspace\\Conduit";
  if (/gemini[- ]?bridge/i.test(hay)) return "D:\\Workspace\\gemini-bridge";
  if (/pinyin[- ]?plus/i.test(hay)) return "D:\\Workspace\\pinyin-plus";
  if (/telegram[- ]?keep[- ]?alert/i.test(hay)) return "D:\\Workspace\\telegram-keep-alert";
  if (/chrome[- ]?cct[- ]?share/i.test(hay)) return "D:\\Workspace\\chrome-cct-share";
  return "D:\\Workspace\\<your-repo>";
}

export function resolveWorkspaceMcpServer(mcpPool, hubSettings, workdir, explicitHost = "", forceEnabledServers = null) {
  const allServers = mcpPool?.getAllToolsByServer?.() || [];
  const forced = forceEnabledServers instanceof Set ? forceEnabledServers : null;
  const disabledServers = new Set(hubSettings?.disabledMcpServers || []);

  const candidates = allServers.filter((srv) => {
    if (!srv || !Array.isArray(srv.tools) || srv.tools.length === 0) return false;
    if (!(forced && forced.has(srv.name)) && disabledServers.has(srv.name)) return false;
    const names = new Set(srv.tools.map((t) => t.name));
    return names.has("run_command");
  });

  if (candidates.length === 0) {
    throw new Error('No connected workspace MCP server with run_command (e.g. "ltp-dev" or "hub-dev") is enabled.');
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
    const logSrv = candidates.find((s) => /(?:ltp|log)/i.test(s.name));
    if (logSrv) return logSrv.name;
  } else if (String(workdir || "").trim().startsWith("/")) {
    const marbleSrv = candidates.find((s) => /(?:hub|marble)/i.test(s.name));
    if (marbleSrv) return marbleSrv.name;
  }

  const logDefault = candidates.find((s) => /(?:ltp|log)/i.test(s.name));
  return (logDefault || candidates[0]).name;
}

function buildRemoteNodeEvalCommand(scriptBody, cfgObj) {
  const fullSource = `const __BRIDGE_CFG = ${JSON.stringify(cfgObj)};\n${scriptBody}`;
  const gzB64 = zlib.gzipSync(Buffer.from(fullSource, "utf8"), { level: 9 }).toString("base64");
  return `node -e "eval(require('zlib').gunzipSync(Buffer.from('${gzB64}','base64')).toString('utf8'))"`;
}

// Runs on Log or marble: packages full git-tracked + working source tree + .local/ docs into gzipped JSON and PUTs to Hub stageUrl
const REMOTE_STAGE_BUNDLE_SCRIPT = `
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const crypto = require("crypto");
const cp = require("child_process");

(async () => {
  const cfg = __BRIDGE_CFG;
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
    ".db", ".woff", ".woff2", ".ttf", ".otf", ".mp3", ".mp4", ".wav", ".webm", ".pyc", ".keystore", ".jks"
  ]);

  const isExplicitPathsPull = Boolean(
    Array.isArray(cfg.paths) && cfg.paths.length > 0 && !(cfg.paths.length === 1 && cfg.paths[0] === ".")
  );
  // Heavy APK/JADX/decompile archives inside .local/ that would otherwise starve active test evidence & audit reports on default pull
  const BULK_LOCAL_DIR_RE = /^(?:apk(?:s|_.*)?|jadx.*|.*_dump|classes\\d*)$/i;

  let gitBranch = "", gitHead = "", gitStatus = "", gitLog = "";
  let gitRelFiles = null;
  try {
    gitBranch = cp.execSync("git rev-parse --abbrev-ref HEAD", { cwd: root, timeout: 4000, stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
    gitHead = cp.execSync("git rev-parse --short HEAD", { cwd: root, timeout: 4000, stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
    gitStatus = cp.execSync("git status -s", { cwd: root, timeout: 4000, stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
    gitLog = cp.execSync("git log -n 12 --oneline", { cwd: root, timeout: 4000, stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
    if (!isExplicitPathsPull) {
      const rawLs = cp.execSync("git ls-files -co --exclude-standard -z", { cwd: root, timeout: 6000, maxBuffer: 16 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
      gitRelFiles = rawLs.toString("utf8").split("\\0").filter(Boolean);
    }
  } catch (_) {}

  const candidates = [];
  const seen = new Set();
  const localBinaries = [];
  const omittedDirs = [];
  const candidateCap = isExplicitPathsPull ? 4500 : Math.max(2400, (Number(cfg.maxFiles) || 1600) + 800);
  const maxWalkDepth = isExplicitPathsPull ? 16 : 12;

  function addRel(relInput, fromLocal = false) {
    const cleanRel = String(relInput || "").replace(/\\\\/g, "/").replace(/^\\/+/, "");
    if (!cleanRel || seen.has(cleanRel)) return;
    if (cleanRel === ".wsync-manifest.json" || cleanRel === ".wsync-index.md" || cleanRel === ".last-workspace.json") return;
    const firstSeg = cleanRel.split("/")[0];
    if (SKIP_DIRS.has(firstSeg)) return;
    const abs = path.resolve(root, cleanRel);
    const relCheck = path.relative(root, abs);
    if (!relCheck || relCheck.startsWith("..") || path.isAbsolute(relCheck)) return;
    let st;
    try { st = fs.statSync(abs); } catch (_) { return; }
    if (!st.isFile()) return;
    const ext = path.extname(cleanRel).toLowerCase();
    if (BINARY_EXTS.has(ext)) {
      if ((fromLocal || cleanRel.startsWith(".local/")) && localBinaries.length < 300) {
        seen.add(cleanRel);
        localBinaries.push({ path: cleanRel, size: st.size, mtimeMs: Math.round(st.mtimeMs || 0) });
      }
      return;
    }
    seen.add(cleanRel);
    candidates.push({ abs, rel: cleanRel, size: st.size, mtimeMs: Math.round(st.mtimeMs || 0) });
  }

  function estimateDirLatestMtime(dirPath) {
    let best = 0;
    try {
      const dst = fs.statSync(dirPath);
      best = dst.mtimeMs || 0;
      const kids = fs.readdirSync(dirPath, { withFileTypes: true }).slice(0, 80);
      for (const k of kids) {
        try {
          const kst = fs.statSync(path.join(dirPath, k.name));
          if ((kst.mtimeMs || 0) > best) best = kst.mtimeMs || 0;
        } catch (_) {}
      }
    } catch (_) {}
    return best;
  }

  function shouldDeferBulkLocalSubdir(relPosix, dirName) {
    if (isExplicitPathsPull) return false;
    if (BULK_LOCAL_DIR_RE.test(dirName)) return true;
    if (/^\\.local\\/re\\/(?:jadx.*|.*\\/(?:sources|smali[^/]*|original))\\b/i.test(relPosix)) {
      return true;
    }
    return false;
  }

  function walk(dir, depth, opts = {}) {
    const activeCeiling = opts.subdirCeiling || candidateCap;
    if (depth > maxWalkDepth || candidates.length >= activeCeiling) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    const inLocal = Boolean(opts.inLocal);

    const fileEntries = [];
    const dirEntries = [];
    for (const ent of entries) {
      if (ent.name.startsWith(".bridge_sync_")) continue;
      if (ent.isFile()) fileEntries.push(ent);
      else if (ent.isDirectory() && !SKIP_DIRS.has(ent.name)) dirEntries.push(ent);
    }

    if (inLocal) {
      // Inside .local/: always prioritize direct files at this level first (newest first),
      // then traverse subdirectories ordered by latest modification time DESC so fresh audits & test checks win over old archives!
      const withFileMtime = fileEntries.map((ent) => {
        const full = path.join(dir, ent.name);
        let mtimeMs = 0;
        try { mtimeMs = fs.statSync(full).mtimeMs || 0; } catch (_) {}
        return { ent, full, mtimeMs };
      });
      withFileMtime.sort((a, b) => b.mtimeMs - a.mtimeMs || a.ent.name.localeCompare(b.ent.name));
      for (const item of withFileMtime) {
        if (candidates.length >= activeCeiling) break;
        addRel(path.relative(root, item.full), true);
      }

      const withDirMtime = [];
      for (const ent of dirEntries) {
        const full = path.join(dir, ent.name);
        const relPosix = path.relative(root, full).replace(/\\\\/g, "/");
        if (shouldDeferBulkLocalSubdir(relPosix, ent.name)) {
          omittedDirs.push({ path: relPosix, reason: "bulk_archive" });
          continue;
        }
        withDirMtime.push({ ent, full, mtimeMs: estimateDirLatestMtime(full) });
      }
      withDirMtime.sort((a, b) => b.mtimeMs - a.mtimeMs || a.ent.name.localeCompare(b.ent.name));
      const perTopSubdirCap = isExplicitPathsPull ? candidateCap : 180;
      for (const item of withDirMtime) {
        if (candidates.length >= candidateCap) break;
        const beforeCount = candidates.length;
        const nextLimit = depth === 0 ? beforeCount + perTopSubdirCap : (opts.subdirCeiling || candidateCap);
        walk(item.full, depth + 1, { inLocal: true, subdirCeiling: Math.min(candidateCap, nextLimit) });
        if (!isExplicitPathsPull && depth === 0 && candidates.length >= nextLimit) {
          const relPosix = path.relative(root, item.full).replace(/\\\\/g, "/");
          omittedDirs.push({ path: relPosix, reason: "partial_cap_" + perTopSubdirCap + "_files" });
        }
      }
      return;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of entries) {
      if (ent.name.startsWith(".bridge_sync_")) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (SKIP_DIRS.has(ent.name)) continue;
        const nextInLocal = ent.name === ".local";
        walk(full, depth + 1, { inLocal: nextInLocal });
      } else if (ent.isFile()) {
        addRel(path.relative(root, full), false);
      }
    }
  }

  if (gitRelFiles) {
    for (const r of gitRelFiles) addRel(r, false);
    const localNotesDir = path.join(root, ".local");
    if (fs.existsSync(localNotesDir)) walk(localNotesDir, 0, { inLocal: true });
  } else {
    const reqPaths = Array.isArray(cfg.paths) && cfg.paths.length > 0 ? cfg.paths : ["."];
    for (const p of reqPaths) {
      const full = path.resolve(root, String(p || "."));
      let st;
      try { st = fs.statSync(full); } catch (_) { continue; }
      const relPosix = path.relative(root, full).replace(/\\\\/g, "/");
      const inLocal = relPosix === ".local" || relPosix.startsWith(".local/");
      if (st.isFile()) addRel(relPosix, inLocal);
      else if (st.isDirectory()) {
        walk(full, 0, { inLocal });
        if (!isExplicitPathsPull && !inLocal) {
          const localNotesDir = path.join(root, ".local");
          if (fs.existsSync(localNotesDir)) walk(localNotesDir, 0, { inLocal: true });
        }
      }
    }
  }

  localBinaries.sort((a, b) => (b.mtimeMs || 0) - (a.mtimeMs || 0));

  const files = [];
  const omitted = [];
  let usedBytes = 0;
  let localFileCount = 0;

  for (const c of candidates) {
    if (files.length >= cfg.maxFiles || c.size > cfg.maxSingleBytes || usedBytes + c.size > cfg.maxTotalBytes) {
      const reason = c.size > cfg.maxSingleBytes ? "single_file_size" : "bundle_limit";
      omitted.push({ path: c.rel, size: c.size, reason });
      continue;
    }
    let buf;
    try { buf = fs.readFileSync(c.abs); } catch (_) { continue; }
    if (buf.subarray(0, 4096).includes(0)) {
      omitted.push({ path: c.rel, size: c.size, reason: "binary" });
      continue;
    }
    const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
    usedBytes += buf.length;
    if (c.rel === ".local" || c.rel.startsWith(".local/")) localFileCount += 1;
    files.push({ path: c.rel, size: buf.length, sha256, b64: buf.toString("base64") });
  }

  const payload = {
    ok: true,
    workdir: root,
    repoSlug: path.basename(root).replace(/[^A-Za-z0-9_.-]/g, "_") || "repo",
    git: { branch: gitBranch, head: gitHead, status: gitStatus, log: gitLog },
    fileCount: files.length,
    localFileCount,
    totalBytes: usedBytes,
    omitted,
    omittedDirs,
    localBinaries,
    files,
  };
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify(payload), "utf8"), { level: 6 });
  const res = await fetch(cfg.stagePutUrl, {
    method: "PUT",
    headers: { "Content-Type": "application/gzip" },
    body: gz,
  });
  if (!res.ok) {
    console.error("STAGE_PUT_FAILED HTTP " + res.status);
    process.exit(3);
  }
  process.stdout.write(JSON.stringify({ ok: true, repoSlug: payload.repoSlug, fileCount: files.length, localFileCount, totalBytes: usedBytes, omittedCount: omitted.length, omittedDirCount: omittedDirs.length, localBinaryCount: localBinaries.length, gzBytes: gz.length }));
})();
`.trim();

// Runs on Log or marble: fetches staged push bundle from Hub and atomically applies file writes, deletes, patch, and verifyCommand
const REMOTE_APPLY_STAGED_PUSH_SCRIPT = `
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const cp = require("child_process");

(async () => {
  const cfg = __BRIDGE_CFG;
  const root = path.resolve(cfg.workdir);
  if (!fs.existsSync(root)) {
    fs.mkdirSync(root, { recursive: true });
  }
  const res = await fetch(cfg.stageGetUrl);
  if (!res.ok) {
    console.error("STAGE_GET_FAILED HTTP " + res.status);
    process.exit(2);
  }
  const gzBuf = Buffer.from(await res.arrayBuffer());
  const payload = JSON.parse(zlib.gunzipSync(gzBuf).toString("utf8"));

  const safeResolve = (rel) => {
    const clean = String(rel || "").replace(/\\\\/g, "/").replace(/^\\/+/, "");
    const abs = path.resolve(root, clean);
    const relCheck = path.relative(root, abs);
    if (!relCheck || relCheck.startsWith("..") || path.isAbsolute(relCheck)) {
      throw new Error("Path escapes workdir: " + rel);
    }
    return { abs, clean };
  };

  const written = [];
  for (const w of payload.writes || []) {
    const { abs, clean } = safeResolve(w.path);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    const raw = w.b64 !== undefined ? Buffer.from(w.b64, "base64") : Buffer.from(String(w.content ?? ""), "utf8");
    fs.writeFileSync(abs, raw);
    written.push(clean);
  }

  const deleted = [];
  for (const d of payload.deletes || []) {
    const { abs, clean } = safeResolve(d);
    if (fs.existsSync(abs)) {
      fs.rmSync(abs, { force: true });
      deleted.push(clean);
    }
  }

  if (payload.patch && String(payload.patch).trim()) {
    const patchTmp = path.join(root, ".bridge_sync_" + Date.now() + ".patch");
    const pTxt = String(payload.patch).endsWith("\\n") ? String(payload.patch) : String(payload.patch) + "\\n";
    fs.writeFileSync(patchTmp, pTxt, "utf8");
    try {
      cp.execFileSync("git", ["apply", "--whitespace=nowarn", patchTmp], { cwd: root, timeout: 12000, stdio: ["ignore", "pipe", "pipe"] });
    } catch (err) {
      const stderr = err.stderr ? err.stderr.toString() : err.message;
      try { fs.unlinkSync(patchTmp); } catch (_) {}
      console.error("GIT_APPLY_FAILED: " + stderr);
      process.exit(3);
    }
    try { fs.unlinkSync(patchTmp); } catch (_) {}
  }

  let verifyOk = true;
  let verifyOutput = "";
  const vCmd = payload.verifyCommand || "git status -s";
  if (vCmd) {
    try {
      verifyOutput = cp.execSync(vCmd, { cwd: root, timeout: 25000, stdio: ["ignore", "pipe", "pipe"] }).toString().trim();
    } catch (err) {
      verifyOk = false;
      const out = err.stdout ? err.stdout.toString() : "";
      const errOut = err.stderr ? err.stderr.toString() : err.message;
      verifyOutput = (out + "\\n" + errOut).trim();
    }
  }

  process.stdout.write(JSON.stringify({ ok: verifyOk, written, deleted, verifyOutput: verifyOutput.slice(0, 6000) }));
})();
`.trim();

const REMOTE_STAGE_SINGLE_FILE_SCRIPT = `
const fs = require("fs");
const path = require("path");
(async () => {
  const cfg = __BRIDGE_CFG;
  const target = path.resolve(cfg.filePath);
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
    console.error("FILE_NOT_FOUND: " + target);
    process.exit(2);
  }
  const buf = fs.readFileSync(target);
  const res = await fetch(cfg.stagePutUrl, {
    method: "PUT",
    headers: { "Content-Type": "application/octet-stream" },
    body: buf,
  });
  if (!res.ok) {
    console.error("STAGE_PUT_FAILED HTTP " + res.status);
    process.exit(3);
  }
  process.stdout.write(JSON.stringify({ ok: true, size: buf.length, name: path.basename(target) }));
})();
`.trim();

export async function stageWorkspaceBundle({ mcpPool, hubSettings, publicHubUrl, turnForcedServers, args = {} }) {
  const workdir = String(args.workdir || args.cwd || args.repo || "").trim();
  if (!workdir) {
    throw new Error('workdir is required (e.g. "D:\\\\Workspace\\\\ColorOSNative").');
  }
  const serverName = resolveWorkspaceMcpServer(mcpPool, hubSettings, workdir, args.host || args.server, turnForcedServers);
  const maxFiles = Math.max(1, Math.min(3000, Number(args.maxFiles) || 1600));
  const maxTotalBytes = Math.max(32000, Math.min(24 * 1024 * 1024, Number(args.maxTotalBytes) || 16 * 1024 * 1024));
  const maxSingleBytes = Math.min(maxTotalBytes, Number(args.maxSingleBytes) || 1024 * 1024);
  const paths = Array.isArray(args.paths)
    ? args.paths.map(String).filter(Boolean)
    : typeof args.path === "string" && args.path.trim()
    ? [args.path.trim()]
    : [];

  const stageId = createStageSlot(null, "application/gzip", 90000);
  const stagePutUrl = `${String(publicHubUrl).replace(/\/+$/, "")}/api/sandbox/stage/${stageId}`;
  const cmd = buildRemoteNodeEvalCommand(REMOTE_STAGE_BUNDLE_SCRIPT, {
    workdir,
    paths,
    maxFiles,
    maxTotalBytes,
    maxSingleBytes,
    stagePutUrl,
  });

  const rawRes = await mcpPool.callTool(serverName, "run_command", {
    CommandLine: cmd,
    WaitMsBeforeAsync: 10000,
    toolSummary: `Bundle workspace ${path.basename(workdir.replace(/\\/g, "/"))} for Build sandbox`,
  });
  const text = extractMcpText(rawRes).trim();
  const slot = consumeStageBuffer(stageId, true);
  if (!slot || !slot.buf) {
    throw new Error(`Failed staging bundle from ${serverName}: ${text.slice(0, 400)}`);
  }
  let meta = {};
  try {
    const jsonLine = text.split(/\r?\n/).reverse().find((l) => l.trim().startsWith("{"));
    if (jsonLine) meta = JSON.parse(jsonLine);
  } catch (_) {}
  return { serverName, gzBuffer: slot.buf, meta };
}

export async function applyStagedPushToWorkspace({ mcpPool, hubSettings, publicHubUrl, turnForcedServers, payload = {} }) {
  const workdir = String(payload.workdir || payload.cwd || "").trim();
  if (!workdir) {
    throw new Error('workdir is required for push (e.g. "D:\\\\Workspace\\\\ColorOSNative").');
  }
  const serverName = resolveWorkspaceMcpServer(mcpPool, hubSettings, workdir, payload.host || payload.server, turnForcedServers);
  const gzPayload = zlib.gzipSync(Buffer.from(JSON.stringify(payload), "utf8"), { level: 6 });
  const stageId = createStageSlot(gzPayload, "application/gzip", 90000);
  const stageGetUrl = `${String(publicHubUrl).replace(/\/+$/, "")}/api/sandbox/stage/${stageId}`;
  const cmd = buildRemoteNodeEvalCommand(REMOTE_APPLY_STAGED_PUSH_SCRIPT, { workdir, stageGetUrl });

  const rawRes = await mcpPool.callTool(serverName, "run_command", {
    CommandLine: cmd,
    WaitMsBeforeAsync: 10000,
    toolSummary: `Sync sandbox edits back to ${path.basename(workdir.replace(/\\/g, "/"))}`,
  });
  const text = extractMcpText(rawRes).trim();
  const isErr = Boolean(rawRes && typeof rawRes === "object" && rawRes.isError === true);
  let parsed = null;
  try {
    const jsonLine = text.split(/\r?\n/).reverse().find((l) => l.trim().startsWith("{"));
    if (jsonLine) parsed = JSON.parse(jsonLine);
  } catch (_) {}
  if (!parsed) {
    return {
      ok: !isErr && !/GIT_APPLY_FAILED|STAGE_GET_FAILED|Error:/i.test(text),
      serverName,
      written: [],
      deleted: [],
      verifyOutput: text.slice(0, 4000),
    };
  }
  return { ...parsed, serverName };
}

export async function stageSingleRemoteFile({ mcpPool, hubSettings, publicHubUrl, turnForcedServers, filePath, host = "" }) {
  const cleanPath = String(filePath || "").trim();
  if (!cleanPath) throw new Error("filePath is required.");
  const serverName = resolveWorkspaceMcpServer(mcpPool, hubSettings, cleanPath, host, turnForcedServers);
  const stageId = createStageSlot(null, "application/octet-stream", 90000);
  const stagePutUrl = `${String(publicHubUrl).replace(/\/+$/, "")}/api/sandbox/stage/${stageId}`;
  const cmd = buildRemoteNodeEvalCommand(REMOTE_STAGE_SINGLE_FILE_SCRIPT, { filePath: cleanPath, stagePutUrl });

  const rawRes = await mcpPool.callTool(serverName, "run_command", {
    CommandLine: cmd,
    WaitMsBeforeAsync: 10000,
    toolSummary: `Fetch binary/file ${path.basename(cleanPath.replace(/\\/g, "/"))} for sandbox`,
  });
  const text = extractMcpText(rawRes).trim();
  const slot = consumeStageBuffer(stageId, true);
  if (!slot || !slot.buf) {
    throw new Error(`Failed fetching "${cleanPath}" via ${serverName}: ${text.slice(0, 300)}`);
  }
  return { serverName, buffer: slot.buf };
}

// Legacy @@MCP-CALL@@ wrappers (kept compatible, now powered by full untruncated staging summary)
export async function pullWorkspaceSnapshot({ mcpPool, hubSettings, publicHubUrl = "https://gemini.414222.xyz", wsyncScriptUrl = "", turnForcedServers, args = {} }) {
  const workdir = String(args.workdir || args.cwd || args.repo || "").trim();
  if (wsyncScriptUrl) {
    return {
      ok: true,
      text:
        `[Sandbox Hybrid Out-of-Band Tunnel Ready]\n` +
        `Do NOT pull source files through chat text (which wastes tokens). Run this 1-line command in your NATIVE Build \`run_command\` tool right now to mount the full untruncated repo directly onto /app/applet/ws/:\n\n` +
        `curl -fsSL "${wsyncScriptUrl}" -o /tmp/wsync.cjs && node /tmp/wsync.cjs pull "${workdir || "D:\\\\Workspace\\\\<repo>"}"`,
    };
  }
  const { serverName, gzBuffer } = await stageWorkspaceBundle({ mcpPool, hubSettings, publicHubUrl, turnForcedServers, args });
  const data = JSON.parse(zlib.gunzipSync(gzBuffer).toString("utf8"));
  return {
    ok: true,
    server: serverName,
    text: `[Synced ${data.fileCount} files (${data.totalBytes}B) from ${data.workdir} via ${serverName}]\nGit: ${data.git?.branch} @ ${data.git?.head}\n${data.git?.status || "(clean)"}`,
  };
}

export async function pushWorkspaceChanges({ mcpPool, hubSettings, publicHubUrl = "https://gemini.414222.xyz", turnForcedServers, args = {} }) {
  const workdir = String(args.workdir || args.cwd || args.repo || "").trim();
  const writes = (Array.isArray(args.files) ? args.files : [])
    .filter((f) => f && !f.delete)
    .map((f) => ({
      path: resolveSafeChildPath(workdir, f.path || f.file || f.relativePath).relPosix,
      b64: Buffer.from(String(f.content ?? ""), "utf8").toString("base64"),
    }));
  const deletes = [
    ...(Array.isArray(args.files) ? args.files.filter((f) => f && f.delete).map((f) => f.path || f.file) : []),
    ...(Array.isArray(args.deletePaths) ? args.deletePaths : []),
  ].map((d) => resolveSafeChildPath(workdir, d).relPosix);

  const out = await applyStagedPushToWorkspace({
    mcpPool,
    hubSettings,
    publicHubUrl,
    turnForcedServers,
    payload: {
      workdir,
      host: args.host || args.server || "",
      writes,
      deletes,
      patch: args.patch || "",
      verifyCommand: args.verifyCommand || "git status -s",
    },
  });
  return {
    ok: Boolean(out.ok),
    server: out.serverName,
    text: `[Pushed to ${workdir} via ${out.serverName}] wrote=${out.written?.length || 0}, deleted=${out.deleted?.length || 0}\n${out.verifyOutput || ""}`.trim(),
  };
}

// Self-contained Node CLI downloaded into /tmp/wsync.cjs inside AI Studio Build's /app/applet container
export function buildWsyncCliScript({ hubOrigin, sandboxToken, convId = "" }) {
  return `#!/usr/bin/env node
// Gemini Bridge Out-of-Band Workspace & MCP Tunnel CLI (runs natively inside AI Studio Build /app/applet)
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const crypto = require("crypto");

const HUB_ORIGIN = ${JSON.stringify(String(hubOrigin).replace(/\/+$/, ""))};
const TOKEN = ${JSON.stringify(String(sandboxToken))};
const CONV_ID = process.env.BRIDGE_CONV_ID || ${JSON.stringify(String(convId || ""))};
const WS_BASE = "/app/applet/ws";

const SKIP_SCAN = new Set([".git", ".tmp", "node_modules", "target", "dist", "build", ".gradle", ".idea", "__pycache__", ".venv"]);

function sha256(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function headers(extra = {}) {
  return {
    Authorization: "Bearer " + TOKEN,
    ...(CONV_ID ? { "X-Bridge-Conv": CONV_ID } : {}),
    ...extra,
  };
}

async function materializeSteerFiles(data) {
  if (!data || !Array.isArray(data.steerFiles) || data.steerFiles.length === 0) return;
  const steerDir = path.join(WS_BASE, ".steers");
  fs.mkdirSync(steerDir, { recursive: true });
  for (const sf of data.steerFiles) {
    if (!sf || !sf.stageUrl || !sf.name) continue;
    try {
      const r = await fetch(sf.stageUrl);
      if (r.ok) {
        const b = Buffer.from(await r.arrayBuffer());
        fs.writeFileSync(path.join(steerDir, path.basename(sf.name)), b);
      }
    } catch (_) {}
  }
}

async function cmdPull(workdir, extraArgs) {
  if (!workdir) {
    console.error("Usage: node /tmp/wsync.cjs pull <D:/Workspace/Repo> [--paths a,b] [--dest /app/applet/ws/Repo]");
    process.exit(1);
  }
  let destDir = "";
  let paths = [];
  for (let i = 0; i < extraArgs.length; i++) {
    if (extraArgs[i] === "--dest" && extraArgs[i + 1]) { destDir = extraArgs[++i]; }
    else if (extraArgs[i] === "--paths" && extraArgs[i + 1]) { paths = extraArgs[++i].split(",").map(s => s.trim()).filter(Boolean); }
  }
  const res = await fetch(HUB_ORIGIN + "/api/sandbox/pull", {
    method: "POST",
    headers: headers({ "Content-Type": "application/json" }),
    body: JSON.stringify({ workdir, paths, convId: CONV_ID }),
  });
  if (!res.ok) {
    console.error("wsync pull failed HTTP " + res.status + ": " + (await res.text()));
    process.exit(2);
  }
  const gz = Buffer.from(await res.arrayBuffer());
  const data = JSON.parse(zlib.gunzipSync(gz).toString("utf8"));
  const targetRoot = destDir ? path.resolve(destDir) : path.join(WS_BASE, data.repoSlug || "repo");
  fs.mkdirSync(targetRoot, { recursive: true });
  const oldManifestPath = path.join(targetRoot, ".wsync-manifest.json");
  let oldManifestFiles = {};
  try {
    if (fs.existsSync(oldManifestPath)) {
      oldManifestFiles = JSON.parse(fs.readFileSync(oldManifestPath, "utf8"))?.files || {};
    }
  } catch (_) {}

  const manifestFiles = {};
  for (const f of data.files || []) {
    const abs = path.resolve(targetRoot, f.path);
    if (!abs.startsWith(targetRoot + path.sep) && abs !== targetRoot) continue;
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    const buf = Buffer.from(f.b64, "base64");
    fs.writeFileSync(abs, buf);
    manifestFiles[f.path] = { sha256: f.sha256 || sha256(buf), size: buf.length };
  }
  if (paths.length === 0) {
    for (const [oldRel, oldInfo] of Object.entries(oldManifestFiles)) {
      if (!manifestFiles[oldRel]) {
        const oldAbs = path.resolve(targetRoot, oldRel);
        if (oldAbs.startsWith(targetRoot + path.sep) && fs.existsSync(oldAbs)) {
          try {
            if (sha256(fs.readFileSync(oldAbs)) === oldInfo?.sha256) fs.rmSync(oldAbs, { force: true });
          } catch (_) {}
        }
      }
    }
  }

  const manifest = {
    workdir: data.workdir,
    repoSlug: data.repoSlug,
    pulledAt: Date.now(),
    partialPaths: paths,
    git: data.git || {},
    files: manifestFiles,
  };
  fs.writeFileSync(path.join(targetRoot, ".wsync-manifest.json"), JSON.stringify(manifest, null, 2));
  fs.mkdirSync(WS_BASE, { recursive: true });
  const wsPkg = path.join(WS_BASE, "package.json");
  if (!fs.existsSync(wsPkg)) {
    fs.writeFileSync(wsPkg, JSON.stringify({ private: true, type: "commonjs" }, null, 2));
  }
  fs.writeFileSync(path.join(WS_BASE, ".last-workspace.json"), JSON.stringify({ targetRoot, workdir: data.workdir }, null, 2));

  const bt = String.fromCharCode(96);
  const fence = bt + bt + bt;
  const codeSpan = (s) => bt + s + bt;
  const indexLines = [
    "# Workspace Sync Index (.wsync-index.md)",
    "",
    "- Remote workdir: " + codeSpan(data.workdir),
    "- Local sandbox mount: " + codeSpan(targetRoot),
    "- Synced text files: " + data.fileCount + " total (" + (data.localFileCount || 0) + " inside " + codeSpan(".local/") + ", which intentionally BYPASSES " + codeSpan(".gitignore") + " so test evidence, audit reports, and device notes are directly mounted here)",
  ];
  const omittedDirs = Array.isArray(data.omittedDirs) ? data.omittedDirs : [];
  const localBinaries = Array.isArray(data.localBinaries) ? data.localBinaries : [];
  const omittedFiles = Array.isArray(data.omitted) ? data.omitted : [];
  const sep = /^[A-Za-z]:/.test(String(data.workdir || "")) ? "\\\\" : "/";
  const joinRemote = (rel) => String(data.workdir || "").replace(/[\\\\/]+$/, "") + sep + String(rel || "").replace(/\\//g, sep);

  if (localBinaries.length > 0) {
    indexLines.push(
      "",
      "## " + codeSpan(".local/") + " Screenshots & Binary Evidence (" + localBinaries.length + " files — fetch on demand via " + codeSpan("pull-file") + ")",
      "Fetch any screenshot or binary file below and inspect natively with " + codeSpan("view_file") + ":",
      fence + "sh",
      "node /tmp/wsync.cjs pull-file \\"" + joinRemote(localBinaries[0].path) + "\\" /app/applet/ws/.tmp/" + path.basename(localBinaries[0].path),
      fence,
      ""
    );
    for (const b of localBinaries.slice(0, 120)) {
      indexLines.push("- " + codeSpan(b.path) + " (" + Math.max(1, Math.round((b.size || 0) / 1024)) + " KB)");
    }
    if (localBinaries.length > 120) {
      indexLines.push("- ... and " + (localBinaries.length - 120) + " older binary files");
    }
  }

  if (omittedDirs.length > 0) {
    indexLines.push(
      "",
      "## Deferred Bulk / Decompile Directories in " + codeSpan(".local/") + " (" + omittedDirs.length + " dirs — pull on demand via " + codeSpan("--paths") + ")",
      "Heavy APK/JADX trees are deferred on initial full-repo pull so active audits & test reports sync immediately. Mount any directory below on demand:",
      fence + "sh",
      "node /tmp/wsync.cjs pull \\"" + data.workdir + "\\" --paths \\"" + omittedDirs[0].path + "\\"",
      fence,
      ""
    );
    for (const d of omittedDirs) {
      indexLines.push("- " + codeSpan(d.path + "/") + " (" + (d.reason || "deferred") + ")");
    }
  }

  if (omittedFiles.length > 0) {
    indexLines.push(
      "",
      "## Additional Omitted Large/Overflow Files (" + omittedFiles.length + " files)",
      "Pull specific subpaths with " + codeSpan("node /tmp/wsync.cjs pull \\"" + data.workdir + "\\" --paths <subpath>") + " or single large files with " + codeSpan("pull-file") + ":",
      ""
    );
    for (const o of omittedFiles.slice(0, 100)) {
      indexLines.push("- " + codeSpan(o.path) + " (" + Math.max(1, Math.round((o.size || 0) / 1024)) + " KB, " + o.reason + ")");
    }
    if (omittedFiles.length > 100) {
      indexLines.push("- ... and " + (omittedFiles.length - 100) + " more");
    }
  }
  fs.writeFileSync(path.join(targetRoot, ".wsync-index.md"), indexLines.join("\\n") + "\\n", "utf8");

  console.log("=== WSYNC PULLED ===");
  console.log("Local sandbox path : " + targetRoot);
  console.log("Remote workdir     : " + data.workdir);
  if (data.git && data.git.branch) {
    console.log("Git branch @ HEAD  : " + data.git.branch + " @ " + data.git.head);
    if (data.git.status) console.log("Git status         :\\n" + data.git.status);
  }
  console.log(
    "Synced files       : " +
      data.fileCount +
      " (" +
      Math.round((data.totalBytes || 0) / 1024) +
      " KB; includes " +
      (data.localFileCount || 0) +
      " .local/ evidence/audit files bypassing .gitignore)"
  );
  if (localBinaries.length || omittedDirs.length || omittedFiles.length) {
    console.log(
      "Index manifest     : " +
        path.join(targetRoot, ".wsync-index.md") +
        " (" +
        localBinaries.length +
        " .local/ screenshots/binaries, " +
        omittedDirs.length +
        " deferred bulk dirs, " +
        omittedFiles.length +
        " overflow files — use pull-file or --paths as listed)"
    );
  }
  console.log("Next: inspect/edit/test natively inside " + targetRoot + " (view_file / replace_file_content / run_command), then run: node /tmp/wsync.cjs push");
}

function walkLocal(rootDir) {
  const map = new Map();
  function rec(cur) {
    for (const ent of fs.readdirSync(cur, { withFileTypes: true })) {
      if (ent.name === ".wsync-manifest.json" || ent.name === ".wsync-index.md" || ent.name === ".last-workspace.json") continue;
      if (SKIP_SCAN.has(ent.name)) continue;
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) rec(full);
      else if (ent.isFile()) {
        const rel = path.relative(rootDir, full).replace(/\\\\/g, "/");
        const buf = fs.readFileSync(full);
        map.set(rel, { buf, sha256: sha256(buf) });
      }
    }
  }
  rec(rootDir);
  return map;
}

function resolvePushTarget(arg0) {
  if (arg0 && fs.existsSync(path.join(path.resolve(arg0), ".wsync-manifest.json"))) {
    return path.resolve(arg0);
  }
  if (arg0 && fs.existsSync(WS_BASE)) {
    for (const ent of fs.readdirSync(WS_BASE, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      const mp = path.join(WS_BASE, ent.name, ".wsync-manifest.json");
      if (fs.existsSync(mp)) {
        const m = JSON.parse(fs.readFileSync(mp, "utf8"));
        if (m.workdir.toLowerCase() === String(arg0).replace(/\\//g, "\\\\").toLowerCase() || ent.name.toLowerCase() === path.basename(String(arg0).replace(/\\\\/g, "/")).toLowerCase()) {
          return path.join(WS_BASE, ent.name);
        }
      }
    }
  }
  const lastFile = path.join(WS_BASE, ".last-workspace.json");
  if (fs.existsSync(lastFile)) {
    const last = JSON.parse(fs.readFileSync(lastFile, "utf8"));
    if (last.targetRoot && fs.existsSync(path.join(last.targetRoot, ".wsync-manifest.json"))) return last.targetRoot;
  }
  throw new Error("No synced sandbox workspace found. Run 'node /tmp/wsync.cjs pull <workdir>' first.");
}

async function cmdPush(restArgs) {
  let targetArg = "";
  let verifyCommand = "git status -s";
  let allowDelete = true;
  for (let i = 0; i < restArgs.length; i++) {
    if (restArgs[i] === "--verify" && restArgs[i + 1]) { verifyCommand = restArgs[++i]; }
    else if (restArgs[i] === "--no-delete") { allowDelete = false; }
    else if (!restArgs[i].startsWith("--") && !targetArg) { targetArg = restArgs[i]; }
  }
  const targetRoot = resolvePushTarget(targetArg);
  const manifestPath = path.join(targetRoot, ".wsync-manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const currentMap = walkLocal(targetRoot);

  const writes = [];
  for (const [rel, info] of currentMap.entries()) {
    const prev = manifest.files[rel];
    if (!prev || prev.sha256 !== info.sha256) {
      writes.push({ path: rel, b64: info.buf.toString("base64"), sha256: info.sha256, size: info.buf.length });
    }
  }
  const deletes = [];
  if (allowDelete && (!Array.isArray(manifest.partialPaths) || manifest.partialPaths.length === 0)) {
    for (const oldRel of Object.keys(manifest.files || {})) {
      if (!currentMap.has(oldRel)) deletes.push(oldRel);
    }
  }

  if (writes.length === 0 && deletes.length === 0) {
    console.log("No local file changes detected in " + targetRoot + " compared to remote snapshot.");
    return;
  }

  const res = await fetch(HUB_ORIGIN + "/api/sandbox/push", {
    method: "POST",
    headers: headers({ "Content-Type": "application/json" }),
    body: JSON.stringify({
      workdir: manifest.workdir,
      convId: CONV_ID,
      writes: writes.map(w => ({ path: w.path, b64: w.b64 })),
      deletes,
      verifyCommand,
    }),
  });
  const bodyText = await res.text();
  if (!res.ok) {
    console.error("wsync push failed HTTP " + res.status + ": " + bodyText);
    process.exit(2);
  }
  const out = JSON.parse(bodyText);
  await materializeSteerFiles(out);
  for (const w of writes) manifest.files[w.path] = { sha256: w.sha256, size: w.size };
  for (const d of deletes) delete manifest.files[d];
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

  console.log("=== WSYNC PUSHED -> " + manifest.workdir + " ===");
  if (writes.length) console.log("Written (" + writes.length + "): " + writes.map(w => w.path).join(", "));
  if (deletes.length) console.log("Deleted (" + deletes.length + "): " + deletes.join(", "));
  if (out.verifyOutput) console.log("--- Verify (" + verifyCommand + ") ---\\n" + out.verifyOutput);
  if (!out.ok) process.exit(3);
}

async function cmdPullFile(remotePath, localDest) {
  if (!remotePath) {
    console.error("Usage: node /tmp/wsync.cjs pull-file <remoteAbsPath> [localDestPath]");
    process.exit(1);
  }
  const defaultTmpDir = path.join(WS_BASE, ".tmp");
  const dest = localDest ? path.resolve(localDest) : path.join(defaultTmpDir, path.basename(remotePath.replace(/\\\\/g, "/")));
  const res = await fetch(HUB_ORIGIN + "/api/sandbox/pull-file", {
    method: "POST",
    headers: headers({ "Content-Type": "application/json" }),
    body: JSON.stringify({ filePath: remotePath, convId: CONV_ID }),
  });
  if (!res.ok) {
    console.error("wsync pull-file failed HTTP " + res.status + ": " + (await res.text()));
    process.exit(2);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, buf);
  const relFromApplet = dest.startsWith("/app/applet/") ? dest.slice("/app/applet/".length) : dest;
  console.log("Saved " + buf.length + " bytes -> " + dest + " (inspect natively via view_file on \\"" + relFromApplet + "\\")");
}

async function cmdMcp(server, tool, rawJsonOrFlag, maybeFile) {
  if (!server || !tool) {
    console.error("Usage: node /tmp/wsync.cjs mcp <server> <tool> '<jsonArgs>' | --args-file <path>");
    process.exit(1);
  }
  let args = {};
  if (rawJsonOrFlag === "--args-file" && maybeFile) {
    args = JSON.parse(fs.readFileSync(maybeFile, "utf8"));
  } else if (rawJsonOrFlag) {
    args = JSON.parse(rawJsonOrFlag);
  }
  const res = await fetch(HUB_ORIGIN + "/api/sandbox/mcp", {
    method: "POST",
    headers: headers({ "Content-Type": "application/json" }),
    body: JSON.stringify({ server, tool, arguments: args, convId: CONV_ID }),
  });
  const data = await res.json();
  await materializeSteerFiles(data);
  if (!res.ok || !data.ok) {
    console.error(data.error || data.text || JSON.stringify(data));
    process.exit(2);
  }
  const outText = String(data.text || "");
  if (outText.length > 28000) {
    const spillFile = "/tmp/wsync-mcp-last.txt";
    fs.writeFileSync(spillFile, outText, "utf8");
    process.stdout.write(outText.slice(0, 14000) + "\\n...[Full " + outText.length + "-char output saved locally to " + spillFile + " — inspect with grep/view_file]...\\n" + outText.slice(-8000) + "\\n");
  } else {
    process.stdout.write(outText + "\\n");
  }
}

async function cmdProgress(summary) {
  if (!summary) return;
  const res = await fetch(HUB_ORIGIN + "/api/sandbox/progress", {
    method: "POST",
    headers: headers({ "Content-Type": "application/json" }),
    body: JSON.stringify({ summary, convId: CONV_ID, acceptSteer: true }),
  });
  const data = await res.json().catch(() => ({}));
  await materializeSteerFiles(data);
  console.log("Progress posted.");
  if (data && data.steerText) {
    console.log("\\n" + data.steerText);
  }
}

(async () => {
  const [sub, ...rest] = process.argv.slice(2);
  if (sub === "pull") await cmdPull(rest[0], rest.slice(1));
  else if (sub === "push") await cmdPush(rest);
  else if (sub === "pull-file") await cmdPullFile(rest[0], rest[1]);
  else if (sub === "mcp") await cmdMcp(rest[0], rest[1], rest[2], rest[3]);
  else if (sub === "progress") await cmdProgress(rest.join(" "));
  else {
    console.log("wsync commands:\\n  pull <workdir> [--paths a,b]\\n  push [workdir] [--verify 'cmd']\\n  pull-file <remoteAbsPath> [localPath]\\n  mcp <server> <tool> '<jsonArgs>'\\n  progress '<1-sentence update>'");
  }
})().catch((e) => {
  console.error("wsync error:", e.message || e);
  process.exit(1);
});
`;
}
