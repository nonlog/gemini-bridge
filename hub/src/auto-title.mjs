// Lightweight LLM Auto-Title Generator via NewAPI / OpenAI-compatible endpoint (v3.18.0)
// Generates crisp project/task titles (e.g. "ColorOS Native 状态栏修复", "Conduit 配对同步重构")
// using kimi-k3.2-flash / deepseek-v4.1-flash and syncs to both Hub SQLite and AI Studio Build.

const PLACEHOLDER_TITLE_RE =
  /^(?:new\s+chat|新对话|untitled(?:\s+(?:prompt|app|chat))?|generated(?:\s+app)?|gemini(?:\s+chat)?|google\s+(?:ai\s+studio|gemini)|ai\s+studio(?:\s+(?:chat|app))?|build|playground|mcp\s+bridge.*|会话压缩交接.*|上下文压缩.*|context\s+(?:handoff|compact).*)$/i;

export function isCompactionOrTrivialPrompt(text) {
  const t = String(text || "").trim();
  if (!t || t.length < 6) return true;
  if (/We are compacting this conversation so a fresh agent/i.test(t)) return true;
  if (/output ONLY a dense,\s*operational handoff brief/i.test(t)) return true;
  if (/^(?:继续|好|好的|可以|行|没问题|ok|okay|continue|yes|go ahead)[。！!.\s]*$/i.test(t)) return true;
  return false;
}

export function isPlaceholderOrDumpTitle(title) {
  const t = String(title || "").replace(/\s+/g, " ").trim();
  if (!t) return true;
  if (PLACEHOLDER_TITLE_RE.test(t)) return true;
  if (t.endsWith("…") || t.endsWith("...")) return true;
  if (t.length >= 22 && /[，,。！？!?；;:\s]/.test(t)) return true;
  if (/^(?:搜索(?:一下)?|查看(?:一下)?|帮我|请问|请帮我|继续|在吗)/.test(t) && t.length >= 12) return true;
  return false;
}

function cleanInputSnippet(raw, maxLen = 600) {
  return String(raw || "")
    .replace(/\[Session Goal[\s\S]*?\[\/Session Goal\]/gi, " ")
    .replace(/\[System Instructions\][\s\S]*?\[\/System Instructions\]/gi, " ")
    .replace(/\[MCP Bridge[\s\S]*?\[\/MCP Bridge[^\]]*\]/gi, " ")
    .replace(/@@MCP-(?:CALL|RESULT)@@[\s\S]*?(?:@@END-MCP-(?:CALL|RESULT)@@|$)/gi, " ")
    .replace(/```[\s\S]*?```/g, " [code] ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/(?:^|\s)@[A-Za-z0-9_./:-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

function sanitizeGeneratedTitle(raw) {
  let s = String(raw || "")
    .split(/\r?\n/)[0]
    .replace(/^["'“”‘’《》【】`#*-\s]+|["'“”‘’《》【】`#*。！？!?,，；;:\s]+$/g, "")
    .replace(/^标题[:：]\s*/i, "")
    .replace(/^title[:：]\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();
  if (s.length > 32) s = s.slice(0, 32).trim();
  return s;
}

export async function generateSmartTitle({ userText = "", assistantText = "", fallback = "" } = {}) {
  const cleanUser = cleanInputSnippet(userText, 550);
  const cleanAssistant = cleanInputSnippet(assistantText, 350);
  if (!cleanUser && !cleanAssistant) return fallback;

  const baseUrl = String(process.env.NEWAPI_BASE_URL || "https://newapi.414222.xyz/v1").replace(/\/+$/, "");
  const apiKey = String(process.env.NEWAPI_API_KEY || "").trim();
  const primaryModel = String(process.env.NEWAPI_TITLE_MODEL || "kimi-k3.2-flash").trim();
  const modelCandidates = Array.from(
    new Set([primaryModel, "kimi-k3.2-flash", "deepseek-v4.1-flash", "deepseek-flash", "gemini-flash-lite-latest"].filter(Boolean))
  );

  if (apiKey) {
    const snippetBody = cleanAssistant
      ? `User:\n${cleanUser}\n\nAssistant:\n${cleanAssistant}`
      : `User:\n${cleanUser}`;
    const userInstruction =
      `请仅根据下方 <snippet> 中的项目任务描述，提炼一个简短精准的具体项目/功能会话标题（中文 4~14 字，或英文 2~5 词）。\n` +
      `要求：1) 保留项目/仓库/应用专有名词（如 Conduit、ColorOS Native、Pixel AOD、Gemini Bridge、Tern 等）；2) 严禁输出“会话压缩”、“交接简报”、“任务总结”这类元描述，必须提取正文里的具体项目和具体开发任务；3) 去掉“搜索一下/帮我/查看”等口语前缀，不要回答对话内容，只输出纯标题文本（不加引号和句末标点）：\n\n` +
      `<snippet>\n${snippetBody}\n</snippet>`;

    for (const model of modelCandidates.slice(0, 3)) {
      try {
        const res = await fetch(`${baseUrl}/chat/completions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model,
            temperature: 0.2,
            max_tokens: 512,
            reasoning_effort: "low",
            messages: [{ role: "user", content: userInstruction }],
          }),
          signal: AbortSignal.timeout(9500),
        });
        if (!res.ok) continue;
        const data = await res.json();
        const rawContent = data?.choices?.[0]?.message?.content || "";
        const title = sanitizeGeneratedTitle(rawContent);
        if (title && title.length >= 2 && !PLACEHOLDER_TITLE_RE.test(title)) {
          return title;
        }
      } catch (_) {
        // Try next candidate model quietly
      }
    }
  }

  return fallback;
}
