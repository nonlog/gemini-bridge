// Gemini & AI Studio Remote Bridge v2.0.0 - MAIN World Background-Tab Unvirtualizer & Typewriter Accelerator
// 1. Bypasses Chromium's 1Hz / 60s Intensive Background Timer Throttling for BOTH requestAnimationFrame
//    and short-delay setTimeout (<= 120ms, used by Google AI Studio & Gemini Web streaming renderers!)
//    when driven by Extension Service Worker "__bridge_raf_tick" pulses during active runs (0% idle CPU).
// 2. Patches IntersectionObserver so virtual-scroll / infinite-scroller turns never stay unmounted
//    when the AI Studio or Gemini Web tab is occluded or in the background.

(() => {
  if (window.__aistudioBridgeMainVersion === "3.20.11") return;
  window.__aistudioBridgeMainVersion = "3.20.11";
  try {
    document.documentElement?.setAttribute("data-bridge-main-version", "3.20.11");
  } catch (_) {}

  if (!window.__bridgeRpcObserverHooked) {
    window.__bridgeRpcObserverHooked = true;
    const emitRpcError = (url, status) => {
      const m = String(url || "").match(/MakerSuiteService\/([A-Za-z0-9_]+)/i);
      if (!m || !(status >= 400)) return;
      const payload = { ts: Date.now(), status: Number(status) || 0, rpc: m[1] };
      try {
        document.documentElement?.setAttribute("data-bridge-rpc-error", JSON.stringify(payload));
        window.dispatchEvent(new CustomEvent("__bridge_rpc_error", { detail: payload }));
      } catch (_) {}
    };

    if (typeof window.fetch === "function") {
      const origFetch = window.fetch;
      window.fetch = async function (...args) {
        const reqUrl = typeof args[0] === "string" ? args[0] : args[0]?.url || "";
        const res = await origFetch.apply(this, args);
        if (res && res.status >= 400 && /MakerSuiteService\//i.test(reqUrl)) {
          emitRpcError(reqUrl, res.status);
        }
        return res;
      };
    }

    if (typeof window.XMLHttpRequest === "function") {
      const origOpen = XMLHttpRequest.prototype.open;
      const origSend = XMLHttpRequest.prototype.send;
      XMLHttpRequest.prototype.open = function (method, url, ...rest) {
        this.__bridgeRpcUrl = typeof url === "string" ? url : String(url || "");
        return origOpen.call(this, method, url, ...rest);
      };
      XMLHttpRequest.prototype.send = function (...args) {
        if (this.__bridgeRpcUrl && /MakerSuiteService\//i.test(this.__bridgeRpcUrl)) {
          this.addEventListener("loadend", () => {
            if (this.status >= 400) emitRpcError(this.__bridgeRpcUrl, this.status);
          });
        }
        return origSend.apply(this, args);
      };
    }
  }

  const nativeRAF = (window.__bridgeNativeRAF || window.requestAnimationFrame).bind(window);
  const nativeCAF = (window.__bridgeNativeCAF || window.cancelAnimationFrame).bind(window);
  const nativeSetTimeout = (window.__bridgeNativeST || window.setTimeout).bind(window);
  const nativeClearTimeout = (window.__bridgeNativeCT || window.clearTimeout).bind(window);
  window.__bridgeNativeRAF = nativeRAF;
  window.__bridgeNativeCAF = nativeCAF;
  window.__bridgeNativeST = nativeSetTimeout;
  window.__bridgeNativeCT = nativeClearTimeout;

  const pendingHiddenRaf = new Map();
  const pendingFastTimeouts = new Map();
  let nextFakeId = 900_000_000;
  let lastFlushAt = 0;
  let mcArmed = false;
  let fallbackNativeTimer = 0;

  const mc = new MessageChannel();

  function runOneBatch() {
    if (pendingHiddenRaf.size === 0 && pendingFastTimeouts.size === 0) return false;
    const nowPerf = performance.now();
    const nowWall = Date.now();
    lastFlushAt = nowPerf;

    if (pendingHiddenRaf.size > 0) {
      const rafBatch = Array.from(pendingHiddenRaf.entries());
      pendingHiddenRaf.clear();
      for (const [, cb] of rafBatch) {
        try {
          cb(nowPerf);
        } catch (err) {
          nativeSetTimeout(() => {
            throw err;
          }, 0);
        }
      }
    }

    if (pendingFastTimeouts.size > 0) {
      const ready = [];
      for (const [id, item] of pendingFastTimeouts.entries()) {
        if (nowWall >= item.dueAt) {
          ready.push([id, item]);
        }
      }
      for (const [id, item] of ready) {
        pendingFastTimeouts.delete(id);
        try {
          item.fn(...item.args);
        } catch (err) {
          nativeSetTimeout(() => {
            throw err;
          }, 0);
        }
      }
    }
    return pendingHiddenRaf.size > 0 || pendingFastTimeouts.size > 0;
  }

  function scheduleFlush(delayMs = 16) {
    if (mcArmed) return;
    if (performance.now() - lastFlushAt >= 12) {
      mcArmed = true;
      mc.port1.postMessage(1);
    } else if (!fallbackNativeTimer) {
      fallbackNativeTimer = nativeSetTimeout(() => {
        fallbackNativeTimer = 0;
        runOneBatch();
      }, Math.max(12, delayMs));
    }
  }

  mc.port2.onmessage = () => {
    mcArmed = false;
    if (fallbackNativeTimer) {
      nativeClearTimeout(fallbackNativeTimer);
      fallbackNativeTimer = 0;
    }
    runOneBatch();
  };

  // Driven every ~60ms by MV3 Service Worker ONLY while a prompt turn is actively running:
  // drains up to 6 chained typewriter steps per IPC pulse via micro-bursts (~100 tokens/sec in background!)
  window.addEventListener("__bridge_raf_tick", () => {
    if (fallbackNativeTimer) {
      nativeClearTimeout(fallbackNativeTimer);
      fallbackNativeTimer = 0;
    }
    let bursts = 0;
    const pumpBurst = () => {
      // Force dueAt readiness for <=60ms typewriter timers during active IPC tick
      const nowWall = Date.now();
      for (const item of pendingFastTimeouts.values()) {
        if (item.delay <= 65 && item.dueAt - nowWall <= 65) {
          item.dueAt = nowWall;
        }
      }
      const more = runOneBatch();
      bursts += 1;
      if (more && bursts < 6) {
        const ch = new MessageChannel();
        ch.port2.onmessage = pumpBurst;
        ch.port1.postMessage(1);
      }
    };
    pumpBurst();
  });

  window.requestAnimationFrame = function (cb) {
    if (typeof cb !== "function") return nativeRAF(cb);
    if (!document.hidden) {
      return nativeRAF(cb);
    }
    const id = ++nextFakeId;
    pendingHiddenRaf.set(id, cb);
    scheduleFlush(16);
    return id;
  };

  window.cancelAnimationFrame = function (id) {
    if (pendingHiddenRaf.has(id)) {
      pendingHiddenRaf.delete(id);
      return;
    }
    return nativeCAF(id);
  };

  window.setTimeout = function (fn, delay = 0, ...args) {
    const numDelay = Number(delay) || 0;
    if (!document.hidden || typeof fn !== "function" || numDelay > 120) {
      return nativeSetTimeout(fn, delay, ...args);
    }
    const id = ++nextFakeId;
    pendingFastTimeouts.set(id, {
      fn,
      args,
      delay: numDelay,
      dueAt: Date.now() + Math.max(0, numDelay),
    });
    scheduleFlush(numDelay);
    return id;
  };

  window.clearTimeout = function (id) {
    if (pendingFastTimeouts.has(id)) {
      pendingFastTimeouts.delete(id);
      return;
    }
    return nativeClearTimeout(id);
  };

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && (pendingHiddenRaf.size > 0 || pendingFastTimeouts.size > 0)) {
      runOneBatch();
    }
  });

  // Patch IntersectionObserver so .virtual-scroll-container turns never stay unmounted (<!---->) in background tabs
  if (!window.__bridgeIOPatched && typeof window.IntersectionObserver === "function") {
    window.__bridgeIOPatched = true;
    const NativeIO = window.IntersectionObserver;
    const activeObservers = new Set();

    const isTurnContainer = (el) => {
      if (!(el instanceof Element)) return false;
      const tag = el.tagName;
      return (
        el.hasAttribute("data-turn-role") ||
        el.hasAttribute("data-message-id") ||
        el.hasAttribute("data-turn-id") ||
        el.classList.contains("virtual-scroll-container") ||
        el.classList.contains("conversation-container") ||
        tag === "MS-CHAT-TURN" ||
        tag === "INFINITE-SCROLLER" ||
        tag === "CONVERSATION-TURN" ||
        tag === "USER-QUERY" ||
        tag === "MODEL-RESPONSE" ||
        tag === "MODEL-THOUGHTS" ||
        Boolean(
          el.closest(
            "[data-turn-role], .virtual-scroll-container, ms-chat-turn, infinite-scroller, conversation-turn, .conversation-container, user-query, model-response"
          )
        )
      );
    };

    const makeIntersectingEntry = (target) => {
      const r = target.getBoundingClientRect?.() || {
        top: 0,
        left: 0,
        bottom: 180,
        right: 800,
        width: 800,
        height: 180,
        x: 0,
        y: 0,
      };
      const w = Math.max(r.width || 0, 800);
      const h = Math.max(r.height || 0, 180);
      const rect = {
        top: 0,
        left: 0,
        bottom: h,
        right: w,
        width: w,
        height: h,
        x: 0,
        y: 0,
      };
      return {
        time: performance.now(),
        target,
        isIntersecting: true,
        intersectionRatio: 1,
        boundingClientRect: rect,
        intersectionRect: rect,
        rootBounds: {
          top: 0,
          left: 0,
          bottom: window.innerHeight || 900,
          right: window.innerWidth || 1280,
          width: window.innerWidth || 1280,
          height: window.innerHeight || 900,
          x: 0,
          y: 0,
        },
      };
    };

    class BridgeIntersectionObserver extends NativeIO {
      constructor(callback, options) {
        const wrappedCb = (entries, observer) => {
          const mapped = entries.map((entry) => {
            if (!entry.isIntersecting && isTurnContainer(entry.target)) {
              return makeIntersectingEntry(entry.target);
            }
            return entry;
          });
          return callback(mapped, observer);
        };
        super(wrappedCb, options);
        this.__bridgeCb = callback;
        this.__bridgeTargets = new Set();
        activeObservers.add(this);
      }

      observe(target) {
        this.__bridgeTargets.add(target);
        super.observe(target);
        if (isTurnContainer(target)) {
          queueMicrotask(() => {
            if (!this.__bridgeTargets.has(target)) return;
            try {
              this.__bridgeCb([makeIntersectingEntry(target)], this);
            } catch (_) {}
          });
        }
      }

      unobserve(target) {
        this.__bridgeTargets.delete(target);
        super.unobserve(target);
      }

      disconnect() {
        this.__bridgeTargets.clear();
        activeObservers.delete(this);
        super.disconnect();
      }
    }

    Object.defineProperty(BridgeIntersectionObserver, "name", { value: "IntersectionObserver" });
    window.IntersectionObserver = BridgeIntersectionObserver;

    window.addEventListener("__bridge_unvirtualize_turns", () => {
      for (const obs of activeObservers) {
        const batch = [];
        for (const t of obs.__bridgeTargets) {
          if (t.isConnected && isTurnContainer(t)) {
            batch.push(makeIntersectingEntry(t));
          }
        }
        if (batch.length > 0) {
          try {
            obs.__bridgeCb(batch, obs);
          } catch (_) {}
        }
      }
    });
  }

  // MAIN-World Background-Tab Reliable Composer Setter for Gemini Web (Quill + Lexical/ProseMirror)
  // Trusted-Types safe: uses zero innerHTML! Works even when the Chrome tab or window is unfocused!
  function findQuillInstance(editorEl) {
    let cur = editorEl;
    for (let depth = 0; cur && depth < 6; depth++, cur = cur.parentElement) {
      if (cur.__quill && typeof cur.__quill.setText === "function") return cur.__quill;
      if (cur.quill && typeof cur.quill.setText === "function") return cur.quill;
      if (typeof window.Quill?.find === "function") {
        try {
          const q = window.Quill.find(cur);
          if (q && typeof q.setText === "function") return q;
        } catch (_) {}
      }
      const ngCtx = cur.__ngContext__;
      if (Array.isArray(ngCtx)) {
        for (const slot of ngCtx) {
          if (slot && typeof slot === "object") {
            if (typeof slot.setText === "function" && typeof slot.getLength === "function") return slot;
            if (slot.quill && typeof slot.quill.setText === "function") return slot.quill;
            if (slot.editor && typeof slot.editor.setText === "function") return slot.editor;
          }
        }
      }
    }
    return null;
  }

  function dataUrlToFile(att) {
    const m = String(att?.dataUrl || "").match(/^data:([^;,]+)?(?:;base64)?,([\s\S]+)$/);
    if (!m) return null;
    const mime = String(att.mimeType || m[1] || "application/octet-stream").trim();
    const binStr = atob(m[2].replace(/\s+/g, ""));
    const bytes = new Uint8Array(binStr.length);
    for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
    return new File([bytes], String(att.name || "attachment"), { type: mime, lastModified: Date.now() });
  }

  if (window.__bridgeAttachFilesV351Handler) {
    window.removeEventListener("__bridge_attach_files_v351", window.__bridgeAttachFilesV351Handler);
  }
  window.__bridgeAttachFilesV351Hooked = true;
  window.__bridgeAttachFilesV351Handler = () => {
      const root = document.documentElement;
      const carrier = document.getElementById("__bridge_files_payload");
      const rawJson = carrier && "value" in carrier ? carrier.value : "";
      if (carrier) {
        carrier.value = "";
        carrier.remove();
      }
      let items = [];
      try {
        items = JSON.parse(rawJson || "[]");
      } catch (_) {
        items = [];
      }
      const files = items.map(dataUrlToFile).filter(Boolean);
      if (files.length === 0) {
        root.setAttribute("data-bridge-files-ack", "empty");
        return;
      }

      const dt = new DataTransfer();
      for (const f of files) dt.items.add(f);

      const isGemini = location.hostname.toLowerCase().includes("gemini.google.com");
      const inputSelectors = isGemini
        ? [
            '[data-testid="prompt-input"]',
            '[data-test-id="prompt-input"]',
            'input-area-v2 rich-textarea .ql-editor[contenteditable="true"]',
            'rich-textarea .ql-editor[contenteditable="true"]',
            '[data-test-id="input-area"] [contenteditable="true"]',
            'div[role="textbox"][contenteditable="true"]',
            'div[role="textbox"]',
            "input-area-v2 textarea",
          ]
        : [
            "ms-code-assistant-chat .input-container textarea",
            "ms-code-assistant-chat textarea",
            'ms-code-assistant-chat [role="textbox"][contenteditable]',
            'ms-applet-generator-form ms-autocomplete-textarea [role="textbox"][contenteditable]',
            "ms-applet-generator-form .prompt-textarea[contenteditable]",
            'ms-applet-generator-form [role="textbox"][contenteditable]',
            "ms-applet-generator-form textarea",
            'ms-autocomplete-textarea [role="textbox"][contenteditable]',
            'textarea.textarea[aria-label="Enter a prompt"]',
            'textarea.textarea[placeholder^="Start typing a prompt"]',
            ".prompt-box-container textarea.textarea",
            'textarea.textarea[placeholder="Type something"]',
            'textarea[placeholder="Ask follow-up"]',
            'textarea[placeholder*="Start typing" i]',
            'textarea[placeholder*="prompt" i]',
            'textarea[placeholder*="Ask" i]',
            "ms-prompt-box textarea",
            'ms-prompt-box [contenteditable="true"]',
            'ms-prompt-box [role="textbox"]',
            "ms-prompt-input-wrapper textarea",
            'ms-prompt-input-wrapper [contenteditable="true"]',
            "textarea",
          ];

      let targetInput = null;
      for (const sel of inputSelectors) {
        for (const el of document.querySelectorAll(sel)) {
          if (
            el.hidden ||
            el.closest(".monaco-editor") ||
            el.id === "__bridge_files_payload" ||
            el.id === "gb-bridge-user-input"
          ) {
            continue;
          }
          const r = el.getBoundingClientRect?.();
          if (r && (r.width === 0 || r.height === 0)) continue;
          targetInput = el;
          break;
        }
        if (targetInput) break;
      }

      const composerZone =
        (targetInput &&
          targetInput.closest(
            'input-area-v2, [data-test-id="input-area"], [data-testid="composer"], ms-prompt-box, ms-prompt-input-wrapper, .prompt-box-container, ms-code-assistant-chat, ms-applet-generator-form'
          )) ||
        document.querySelector(
          "input-area-v2, ms-prompt-box, ms-prompt-input-wrapper, .prompt-box-container, ms-code-assistant-chat, ms-applet-generator-form"
        );

      const countMediaPreviews = () => {
        const scope = composerZone || document;
        return scope.querySelectorAll(
          'ms-media-chunk, ms-file-chunk, ms-image-chunk, [class*="media-preview" i], [class*="file-preview" i], [class*="attachment" i] img, .chunk-chip, [data-test-id*="attachment" i], [data-testid*="attachment" i], img[src^="blob:"], img[src^="data:"]'
        ).length;
      };
      const beforePreviews = countMediaPreviews();

      // Remove stale duplicate attachment chips with matching filenames left over from an earlier failed submit
      if (composerZone) {
        try {
          const incomingNames = new Set(files.map((f) => String(f?.name || "").trim().toLowerCase()).filter(Boolean));
          if (incomingNames.size > 0) {
            for (const rmBtn of Array.from(composerZone.querySelectorAll("button.remove-file-button, button[aria-label='Remove file']"))) {
              const chip = rmBtn.closest("[class*='chip' i], [class*='file' i], [class*='attachment' i], div") || rmBtn.parentElement;
              const chipText = String(chip?.textContent || "").toLowerCase();
              for (const fname of incomingNames) {
                if (chipText.includes(fname)) {
                  rmBtn.click();
                  break;
                }
              }
            }
          }
        } catch (_) {}
      }

      const methodsTried = [];
      let attached = false;

      // 1. Check for existing <input type="file"> strictly inside the composer container
      const existingFileInput = composerZone
        ? composerZone.querySelector('input[type="file"]:not([disabled])')
        : null;
      if (existingFileInput) {
        try {
          const filesSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "files")?.set;
          if (filesSetter) {
            filesSetter.call(existingFileInput, dt.files);
            existingFileInput.dispatchEvent(new Event("input", { bubbles: true }));
            existingFileInput.dispatchEvent(new Event("change", { bubbles: true }));
            methodsTried.push("file-input");
            attached = true;
          }
        } catch (_) {}
      }

      // 2. Dispatch synthetic ClipboardEvent("paste") on composer input (works natively on Gemini Web & AI Studio!)
      if (!attached && targetInput) {
        try {
          targetInput.focus?.();
          const pasteEv = new ClipboardEvent("paste", {
            bubbles: true,
            cancelable: true,
            clipboardData: dt,
          });
          targetInput.dispatchEvent(pasteEv);
          methodsTried.push(pasteEv.defaultPrevented ? "paste-handled" : "paste-unhandled");
          if (pasteEv.defaultPrevented || countMediaPreviews() > beforePreviews) {
            attached = true;
          }
        } catch (_) {}
      }

      // 3. Fallback when paste wasn't preventDefaulted: DragEvent("drop") on composerZone / targetInput
      if (!attached) {
        const dropTarget = composerZone || targetInput || document.body;
        if (dropTarget) {
          try {
            for (const type of ["dragenter", "dragover", "drop"]) {
              const dragEv = new DragEvent(type, {
                bubbles: true,
                cancelable: true,
                composed: true,
                dataTransfer: dt,
              });
              dropTarget.dispatchEvent(dragEv);
              if (type === "drop" && dragEv.defaultPrevented) {
                attached = true;
              }
            }
            methodsTried.push(attached ? "drop-handled" : "drop-unhandled");
          } catch (_) {}
        }
      }

      root.setAttribute(
        "data-bridge-files-ack",
        `ok:${files.length}:${methodsTried.join("+") || "none"}:tag=${targetInput?.tagName || "NONE"}`
      );
    };
  window.addEventListener("__bridge_attach_files_v351", window.__bridgeAttachFilesV351Handler);

  if (!window.__bridgeGeminiPromptHooked) {
    window.__bridgeGeminiPromptHooked = true;
    window.addEventListener("__bridge_set_gemini_prompt", () => {
      const root = document.documentElement;
      const rawPayload = root.getAttribute("data-bridge-prompt-payload") || "";
      root.removeAttribute("data-bridge-prompt-payload");
      let text = "";
      try {
        text = JSON.parse(rawPayload).text || "";
      } catch (_) {
        text = rawPayload;
      }

      const selectors = [
        '[data-testid="prompt-input"]',
        '[data-test-id="prompt-input"]',
        'input-area-v2 rich-textarea .ql-editor[contenteditable="true"]',
        'rich-textarea .ql-editor[contenteditable="true"]',
        '[data-test-id="input-area"] [contenteditable="true"]',
        'div[role="textbox"][contenteditable="true"]',
        'div[role="textbox"]',
        "input-area-v2 textarea",
      ];
      let input = null;
      for (const sel of selectors) {
        for (const el of document.querySelectorAll(sel)) {
          const r = el.getBoundingClientRect?.();
          if (!el.hidden && (!r || (r.width > 0 && r.height > 0))) {
            input = el;
            break;
          }
        }
        if (input) break;
      }

      if (!input) {
        root.setAttribute("data-bridge-prompt-ack", "no-input");
        return;
      }

      let applied = false;

      // 1. Native textarea / input value setter
      if ("value" in input && typeof input.value === "string") {
        const desc = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value");
        if (desc?.set) desc.set.call(input, text);
        else input.value = text;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
        root.setAttribute("data-bridge-prompt-ack", `ok:${text.length}`);
        return;
      }

      // 2. Direct Quill API (Angular lr26 rich-textarea .ql-editor) — 100% focus-independent!
      const quill = findQuillInstance(input);
      if (quill) {
        try {
          quill.setText(text, "user");
          input.classList.toggle("ql-blank", !text);
          input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text || null }));
          applied = true;
        } catch (_) {}
      }

      // 3. Synthetic DataTransfer Paste (works on React Island Lexical/ProseMirror & Quill in background tabs!)
      if (!applied) {
        try {
          input.focus?.();
          const sel = window.getSelection?.();
          if (sel) {
            const range = document.createRange();
            range.selectNodeContents(input);
            sel.removeAllRanges();
            sel.addRange(range);
          }
          if (!text) {
            document.execCommand?.("delete", false, null);
          } else if (typeof DataTransfer === "function" && typeof ClipboardEvent === "function") {
            const dt = new DataTransfer();
            dt.setData("text/plain", text);
            try {
              input.dispatchEvent(
                new InputEvent("beforeinput", {
                  bubbles: true,
                  cancelable: true,
                  inputType: "insertFromPaste",
                  dataTransfer: dt,
                  data: text,
                })
              );
            } catch (_) {}
            input.dispatchEvent(
              new ClipboardEvent("paste", {
                bubbles: true,
                cancelable: true,
                clipboardData: dt,
              })
            );
          }
          const curNow = (input.innerText || input.textContent || "").replace(/\u00a0/g, " ").trim();
          if (text ? curNow.length > 0 : curNow.length === 0) {
            applied = true;
          }
        } catch (_) {}
      }

      // 4. Clean DOM paragraph fallback
      if (!applied) {
        while (input.firstChild) input.removeChild(input.firstChild);
        if (text) {
          for (const line of String(text).split("\n")) {
            const p = document.createElement("p");
            if (line) p.textContent = line;
            else p.appendChild(document.createElement("br"));
            input.appendChild(p);
          }
        } else {
          const p = document.createElement("p");
          p.appendChild(document.createElement("br"));
          input.appendChild(p);
        }
        input.classList.toggle("ql-blank", !text);
        try {
          input.dispatchEvent(
            new InputEvent("input", {
              bubbles: true,
              cancelable: true,
              inputType: text ? "insertText" : "deleteContentBackward",
              data: text || null,
            })
          );
        } catch (_) {
          input.dispatchEvent(new Event("input", { bubbles: true }));
        }
        input.dispatchEvent(new Event("change", { bubbles: true }));
      }

      const finalLen = (input.innerText || input.textContent || "").trim().length;
      root.setAttribute("data-bridge-prompt-ack", `ok:${finalLen}`);
    });
  }

  if (window.__bridgeStudioPromptHandler) {
    window.removeEventListener("__bridge_set_studio_prompt", window.__bridgeStudioPromptHandler);
  }
  window.__bridgeStudioPromptHooked = true;
  window.__bridgeStudioPromptHandler = () => {
      const root = document.documentElement;
      const rawPayload = root.getAttribute("data-bridge-studio-prompt-payload") || "";
      root.removeAttribute("data-bridge-studio-prompt-payload");
      let text = "";
      let preserveFocus = false;
      try {
        const parsed = JSON.parse(rawPayload);
        text = String(parsed?.text ?? "").replace(/\r\n/g, "\n");
        preserveFocus = Boolean(parsed?.preserveFocus);
      } catch (_) {
        text = String(rawPayload || "").replace(/\r\n/g, "\n");
      }

      const prevActive = preserveFocus ? document.activeElement : null;
      const selectors = [
        'ms-code-assistant-chat ms-autocomplete-textarea [role="textbox"][contenteditable]',
        'ms-code-assistant-chat [role="textbox"][contenteditable]',
        "ms-code-assistant-chat .input-container textarea",
        "ms-code-assistant-chat textarea",
        'ms-applet-generator-form ms-autocomplete-textarea [role="textbox"][contenteditable]',
        "ms-applet-generator-form .prompt-textarea[contenteditable]",
        'ms-applet-generator-form [role="textbox"][contenteditable]',
        "ms-applet-generator-form textarea",
        'ms-autocomplete-textarea [role="textbox"][contenteditable]',
        'ms-prompt-box [contenteditable="true"]',
        'ms-prompt-box [role="textbox"]',
        "ms-prompt-box textarea",
        'ms-prompt-input-wrapper [contenteditable="true"]',
        "ms-prompt-input-wrapper textarea",
      ];

      let input = null;
      for (const sel of selectors) {
        for (const el of document.querySelectorAll(sel)) {
          if (
            el.hidden ||
            el.closest(".monaco-editor") ||
            el.id === "__bridge_files_payload" ||
            el.id === "gb-bridge-user-input"
          ) {
            continue;
          }
          const r = el.getBoundingClientRect?.();
          if (r && (r.width === 0 || r.height === 0)) continue;
          input = el;
          break;
        }
        if (input) break;
      }

      if (!input) {
        root.setAttribute("data-bridge-studio-prompt-ack", "no-input");
        return;
      }

      if (input.tagName === "TEXTAREA" || input.tagName === "INPUT") {
        const proto = input.tagName === "INPUT" ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
        if (setter) setter.call(input, text);
        else input.value = text;
        input.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, inputType: "insertText", data: text || null }));
        input.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
        root.setAttribute("data-bridge-studio-prompt-ack", `ok:${text.length}:method=value`);
        return;
      }

      const readDraft = () => (input.innerText || input.textContent || "").replace(/\u00a0/g, " ").trim();
      const selectAll = () => {
        try {
          input.focus?.();
          const sel = window.getSelection?.();
          if (sel) {
            const range = document.createRange();
            range.selectNodeContents(input);
            sel.removeAllRanges();
            sel.addRange(range);
          }
        } catch (_) {}
      };

      const methods = [];
      selectAll();

      if (!text) {
        try {
          input.dispatchEvent(
            new InputEvent("beforeinput", {
              bubbles: true,
              cancelable: true,
              composed: true,
              inputType: "deleteContentBackward",
              data: null,
            })
          );
        } catch (_) {}
        try {
          if (document.execCommand?.("delete", false, null)) methods.push("exec-del");
        } catch (_) {}
        if (readDraft().length > 0) {
          input.textContent = "";
          methods.push("dom-clear");
        }
        try {
          input.dispatchEvent(
            new InputEvent("input", {
              bubbles: true,
              composed: true,
              inputType: "deleteContentBackward",
              data: null,
            })
          );
        } catch (_) {
          input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
        }
        input.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
      } else {
        // 1. Try MAIN-world execCommand("insertText") first (fires native beforeinput + input inside Angular NgZone!)
        let inserted = false;
        try {
          if (document.execCommand?.("insertText", false, text)) {
            if (readDraft().length > 0) {
              inserted = true;
              methods.push("exec-insert");
            }
          }
        } catch (_) {}

        // 2. Fallback: MAIN-world synthetic DataTransfer paste
        if (!inserted) {
          try {
            selectAll();
            if (typeof DataTransfer === "function" && typeof ClipboardEvent === "function") {
              const dt = new DataTransfer();
              dt.setData("text/plain", text);
              try {
                input.dispatchEvent(
                  new InputEvent("beforeinput", {
                    bubbles: true,
                    cancelable: true,
                    composed: true,
                    inputType: "insertFromPaste",
                    dataTransfer: dt,
                    data: text,
                  })
                );
              } catch (_) {}
              input.dispatchEvent(
                new ClipboardEvent("paste", {
                  bubbles: true,
                  cancelable: true,
                  composed: true,
                  clipboardData: dt,
                })
              );
              if (readDraft().length > 0) {
                inserted = true;
                methods.push("paste");
              }
            }
          } catch (_) {}
        }

        // 3. Fallback: direct textContent + MAIN-world beforeinput/input/change/keyup
        if (!inserted) {
          input.textContent = text;
          methods.push("dom-text");
        }

        try {
          input.dispatchEvent(
            new InputEvent("input", {
              bubbles: true,
              composed: true,
              inputType: "insertText",
              data: text,
            })
          );
        } catch (_) {
          input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
        }
        input.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
        try {
          input.dispatchEvent(new KeyboardEvent("keyup", { key: " ", code: "Space", bubbles: true, composed: true }));
        } catch (_) {}
      }

      if (preserveFocus && prevActive && prevActive !== input && typeof prevActive.focus === "function") {
        try {
          prevActive.focus();
        } catch (_) {}
      }

      const box = input.closest?.("ms-code-assistant-chat, ms-prompt-box, ms-applet-generator-form, form") || document;
      const sendBtn = box.querySelector?.('button.send-button, button[aria-label="Send"]');
      const sendDisabled = sendBtn ? Boolean(sendBtn.disabled || sendBtn.getAttribute("aria-disabled") === "true") : null;
      const finalLen = readDraft().length;
      root.setAttribute(
        "data-bridge-studio-prompt-ack",
        `ok:${finalLen}:method=${methods.join("+") || "none"}:sendDisabled=${sendDisabled}`
      );
    };
  window.addEventListener("__bridge_set_studio_prompt", window.__bridgeStudioPromptHandler);
})();
