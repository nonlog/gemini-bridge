import fs from "node:fs";
import path from "node:path";

function sanitizeSlug(raw) {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

export function parseSkillMarkdown(rawMd, fallbackSlug = "skill") {
  const src = String(rawMd || "").replace(/^\uFEFF/, "");
  let name = fallbackSlug;
  let description = "";
  let sourceUrl = "";
  let enabled = true;
  let body = src.trim();

  const fm = src.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (fm) {
    const yaml = fm[1];
    body = String(fm[2] || "").trim();
    const getField = (k) => {
      const m = yaml.match(new RegExp("^" + k + "\\s*:\\s*(.+)$", "mi"));
      return m ? m[1].trim().replace(/^["']|["']$/g, "") : "";
    };
    name = getField("name") || name;
    description = getField("description") || "";
    sourceUrl = getField("source_url") || getField("source") || "";
    const enStr = getField("enabled");
    if (enStr && /^(false|0|no|off)$/i.test(enStr)) enabled = false;
  } else {
    const h1 = body.match(/^#\s+(.+)$/m);
    if (h1) name = h1[1].trim().slice(0, 64);
  }
  const slug = sanitizeSlug(fallbackSlug || name) || "skill";
  return { slug, name, description, sourceUrl, enabled, body, raw: src };
}

function buildSkillMarkdown({ slug, name, description, sourceUrl, enabled = true, body }) {
  const safeName = String(name || slug).replace(/[\r\n]+/g, " ").trim();
  const safeDesc = String(description || "").replace(/[\r\n]+/g, " ").trim();
  const safeSrc = String(sourceUrl || "").replace(/[\r\n]+/g, " ").trim();
  const lines = [
    "---",
    `name: ${safeName}`,
    `description: ${safeDesc}`,
    `enabled: ${enabled ? "true" : "false"}`,
    ...(safeSrc ? [`source_url: ${safeSrc}`] : []),
    "---",
    "",
    String(body || "").trim(),
    "",
  ];
  return lines.join("\n");
}

export function getSkillsDir(dataDir) {
  const dir = path.join(dataDir, "skills");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function listInstalledSkills(dataDir) {
  const dir = getSkillsDir(dataDir);
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (_) {
    return [];
  }
  const out = [];
  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    const skillFile = path.join(dir, ent.name, "SKILL.md");
    if (!fs.existsSync(skillFile)) continue;
    try {
      const stat = fs.statSync(skillFile);
      const raw = fs.readFileSync(skillFile, "utf8");
      const parsed = parseSkillMarkdown(raw, ent.name);
      out.push({
        slug: ent.name,
        handle: ent.name,
        name: parsed.name || ent.name,
        label: parsed.name || ent.name,
        description: parsed.description || "",
        sourceUrl: parsed.sourceUrl || "",
        enabled: parsed.enabled !== false,
        content: parsed.body,
        instructions: parsed.body.slice(0, 12000),
        updatedAt: Math.round(stat.mtimeMs),
      });
    } catch (_) {}
  }
  return out.sort((a, b) => a.slug.localeCompare(b.slug));
}

export function saveInstalledSkill(dataDir, { slug, name, description, content, sourceUrl = "", enabled = true }) {
  const cleanSlug = sanitizeSlug(slug || name);
  if (!cleanSlug) throw new Error("Skill name/slug is required");
  const rawContent = String(content || "").trim();
  if (!rawContent) throw new Error("Skill content is required");
  const parsed = /^---\r?\n/.test(rawContent)
    ? parseSkillMarkdown(rawContent, cleanSlug)
    : { name: name || cleanSlug, description: description || "", sourceUrl, enabled, body: rawContent };
  const finalMd = buildSkillMarkdown({
    slug: cleanSlug,
    name: name || parsed.name || cleanSlug,
    description: description !== undefined && description !== "" ? description : parsed.description,
    sourceUrl: sourceUrl || parsed.sourceUrl || "",
    enabled: enabled !== undefined ? Boolean(enabled) : parsed.enabled,
    body: parsed.body,
  });
  const targetDir = path.join(getSkillsDir(dataDir), cleanSlug);
  fs.mkdirSync(targetDir, { recursive: true });
  fs.writeFileSync(path.join(targetDir, "SKILL.md"), finalMd, "utf8");
  return listInstalledSkills(dataDir).find((s) => s.slug === cleanSlug);
}

export function updateInstalledSkill(dataDir, slug, patch = {}) {
  const cleanSlug = sanitizeSlug(slug);
  const skillFile = path.join(getSkillsDir(dataDir), cleanSlug, "SKILL.md");
  if (!fs.existsSync(skillFile)) throw new Error(`Skill "${slug}" not found`);
  const cur = parseSkillMarkdown(fs.readFileSync(skillFile, "utf8"), cleanSlug);
  const nextMd = buildSkillMarkdown({
    slug: cleanSlug,
    name: patch.name !== undefined ? String(patch.name) : cur.name,
    description: patch.description !== undefined ? String(patch.description) : cur.description,
    sourceUrl: patch.sourceUrl !== undefined ? String(patch.sourceUrl) : cur.sourceUrl,
    enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : cur.enabled,
    body: patch.content !== undefined ? String(patch.content) : cur.body,
  });
  fs.writeFileSync(skillFile, nextMd, "utf8");
  return listInstalledSkills(dataDir).find((s) => s.slug === cleanSlug);
}

export function deleteInstalledSkill(dataDir, slug) {
  const cleanSlug = sanitizeSlug(slug);
  if (!cleanSlug) return false;
  const targetDir = path.join(getSkillsDir(dataDir), cleanSlug);
  if (!fs.existsSync(targetDir)) return false;
  fs.rmSync(targetDir, { recursive: true, force: true });
  return true;
}

function resolveCandidateSkillUrls(rawInput) {
  const input = String(rawInput || "").trim();
  if (!/^https?:\/\//i.test(input)) {
    throw new Error("Please enter a valid http(s) URL to a SKILL.md or GitHub repository.");
  }
  const u = new URL(input);
  // Direct raw or markdown URL
  if (u.hostname === "raw.githubusercontent.com" || /\.md$/i.test(u.pathname)) {
    if (u.hostname === "github.com" && u.pathname.includes("/blob/")) {
      const raw = input.replace("https://github.com/", "https://raw.githubusercontent.com/").replace("/blob/", "/");
      return [raw];
    }
    return [input];
  }
  // GitHub repo or tree URL: try SKILL.md at path or repo root
  if (u.hostname === "github.com") {
    const parts = u.pathname.replace(/^\/+|\/+$/g, "").split("/");
    if (parts.length >= 2) {
      const owner = parts[0];
      const repo = parts[1].replace(/\.git$/i, "");
      if (parts[2] === "tree" && parts.length >= 4) {
        const branch = parts[3];
        const subpath = parts.slice(4).join("/");
        const base = `https://raw.githubusercontent.com/${owner}/${repo}/${branch}${subpath ? "/" + subpath : ""}`;
        return [`${base}/SKILL.md`, `${base}/skill.md`];
      }
      return [
        `https://raw.githubusercontent.com/${owner}/${repo}/main/SKILL.md`,
        `https://raw.githubusercontent.com/${owner}/${repo}/master/SKILL.md`,
        `https://raw.githubusercontent.com/${owner}/${repo}/main/skills/${repo}/SKILL.md`,
      ];
    }
  }
  return [input];
}

export async function installSkillFromUrl(dataDir, rawUrl, customSlug = "") {
  const candidates = resolveCandidateSkillUrls(rawUrl);
  let fetchedText = "";
  let usedUrl = "";
  let lastStatus = 0;
  for (const cand of candidates) {
    const res = await fetch(cand, {
      headers: { "User-Agent": "Gemini-Bridge-Hub/3.15" },
      signal: AbortSignal.timeout(15000),
    });
    lastStatus = res.status;
    if (res.ok) {
      const txt = await res.text();
      if (txt && txt.trim().length > 10 && !/^\s*<!doctype\s+html/i.test(txt)) {
        fetchedText = txt;
        usedUrl = cand;
        break;
      }
    }
  }
  if (!fetchedText) {
    throw new Error(`Could not fetch SKILL.md from URL (HTTP ${lastStatus || "network error"}). Try passing the direct raw SKILL.md URL.`);
  }
  const urlParts = new URL(usedUrl).pathname.split("/").filter(Boolean);
  const inferredName =
    urlParts.length >= 2 && /^skill\.md$/i.test(urlParts[urlParts.length - 1])
      ? urlParts[urlParts.length - 2]
      : urlParts[urlParts.length - 1].replace(/\.md$/i, "");
  const parsed = parseSkillMarkdown(fetchedText, customSlug || inferredName);
  const slug = sanitizeSlug(customSlug || parsed.name || inferredName) || "custom-skill";
  return saveInstalledSkill(dataDir, {
    slug,
    name: parsed.name || slug,
    description: parsed.description || `Installed from ${new URL(usedUrl).hostname}`,
    content: parsed.body,
    sourceUrl: rawUrl,
    enabled: true,
  });
}
