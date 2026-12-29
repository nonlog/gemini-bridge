// Voice-to-Text (Speech-to-Text) Pipeline for Gemini Bridge Composer (v3.20.0)
// - Normalizes browser MediaRecorder audio (audio/webm;codecs=opus, audio/mp4, audio/ogg) to 16kHz mono PCM WAV via ffmpeg
// - Detects near-silent clips via PCM RMS energy to eliminate Whisper silence hallucinations ("嗯。", "字幕...")
// - Calls NEWAPI_BASE_URL /audio/transcriptions (model: NEWAPI_STT_MODEL || "transcribe") with automatic multimodal fallback

import { spawn } from "node:child_process";

function isRiffWav(buf) {
  return (
    Buffer.isBuffer(buf) &&
    buf.length >= 44 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WAVE"
  );
}

export function transcodeTo16kMonoWav(inputBuf, timeoutMs = 12000) {
  return new Promise((resolve) => {
    if (!Buffer.isBuffer(inputBuf) || inputBuf.length === 0) {
      resolve({ wavBuf: inputBuf, converted: false });
      return;
    }
    const ffmpegBin = process.env.FFMPEG_PATH || "ffmpeg";
    let settled = false;
    const finish = (val) => {
      if (!settled) {
        settled = true;
        resolve(val);
      }
    };

    let proc;
    try {
      proc = spawn(
        ffmpegBin,
        ["-nostdin", "-hide_banner", "-loglevel", "error", "-i", "pipe:0", "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", "-f", "wav", "pipe:1"],
        { stdio: ["pipe", "pipe", "pipe"] }
      );
    } catch (_) {
      finish({ wavBuf: inputBuf, converted: false });
      return;
    }

    const outChunks = [];
    const timer = setTimeout(() => {
      try {
        proc.kill("SIGKILL");
      } catch (_) {}
      finish({ wavBuf: inputBuf, converted: false });
    }, timeoutMs);

    proc.stdout.on("data", (c) => outChunks.push(c));
    proc.on("error", () => {
      clearTimeout(timer);
      finish({ wavBuf: inputBuf, converted: false });
    });
    proc.on("close", (code) => {
      clearTimeout(timer);
      const out = Buffer.concat(outChunks);
      if (code === 0 && isRiffWav(out)) {
        finish({ wavBuf: out, converted: true });
      } else {
        finish({ wavBuf: inputBuf, converted: false });
      }
    });

    try {
      proc.stdin.on("error", () => {});
      proc.stdin.end(inputBuf);
    } catch (_) {
      clearTimeout(timer);
      finish({ wavBuf: inputBuf, converted: false });
    }
  });
}

export function computeWavPcmRms(wavBuf) {
  if (!isRiffWav(wavBuf)) return null;
  // Locate "data" chunk in RIFF WAVE
  let offset = 12;
  let dataStart = 44;
  let dataLen = wavBuf.length - 44;
  while (offset + 8 <= wavBuf.length) {
    const chunkId = wavBuf.subarray(offset, offset + 4).toString("ascii");
    const chunkSize = wavBuf.readUInt32LE(offset + 4);
    if (chunkId === "data") {
      dataStart = offset + 8;
      dataLen = Math.min(chunkSize, wavBuf.length - dataStart);
      break;
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }
  if (dataLen < 32) return 0;
  const sampleCount = Math.floor(dataLen / 2);
  let sumSq = 0;
  let peak = 0;
  for (let i = 0; i < sampleCount; i++) {
    const s = wavBuf.readInt16LE(dataStart + i * 2);
    const abs = Math.abs(s);
    if (abs > peak) peak = abs;
    sumSq += s * s;
  }
  return {
    rms: Math.sqrt(sumSq / sampleCount),
    peak,
    durationSec: sampleCount / 16000,
  };
}

const SILENCE_HALLUCINATION_RE =
  /^(?:嗯+。?|啊+。?|哦+。?|呃+。?|Thank you(?:\s+for\s+watching)?\.?|Thanks for watching\.?|Subtitles by .*|字幕由.*|请不吝点赞.*|\.|\s)*$/i;

export async function transcribeVoiceBuffer({ audioBuffer, mimeType = "audio/webm", promptHint = "" }) {
  if (!Buffer.isBuffer(audioBuffer) || audioBuffer.length < 120) {
    return { ok: true, text: "", silent: true };
  }

  const baseUrl = String(process.env.NEWAPI_BASE_URL || "").trim().replace(/\/+$/, "");
  const apiKey = String(process.env.NEWAPI_API_KEY || "").trim();
  const sttModel = String(process.env.NEWAPI_STT_MODEL || "transcribe").trim();
  if (!baseUrl || !apiKey) {
    throw new Error("Voice transcription is not configured on Hub (missing NEWAPI_BASE_URL / NEWAPI_API_KEY).");
  }

  const { wavBuf, converted } = await transcodeTo16kMonoWav(audioBuffer);
  const stats = computeWavPcmRms(wavBuf);
  if (stats && (stats.durationSec < 0.18 || (stats.rms < 48 && stats.peak < 420))) {
    return { ok: true, text: "", silent: true, durationSec: stats.durationSec };
  }

  const sendBuf = converted || isRiffWav(wavBuf) ? wavBuf : audioBuffer;
  const filename = converted || isRiffWav(sendBuf) ? "voice.wav" : mimeType.includes("mp4") ? "voice.m4a" : "voice.webm";
  const contentType = converted || isRiffWav(sendBuf) ? "audio/wav" : mimeType || "application/octet-stream";

  const form = new FormData();
  form.append("model", sttModel);
  form.append("file", new Blob([sendBuf], { type: contentType }), filename);
  if (promptHint) {
    form.append("prompt", String(promptHint).slice(0, 240));
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25000);
  try {
    const res = await fetch(`${baseUrl}/audio/transcriptions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "User-Agent": "Mozilla/5.0 (compatible; GeminiBridgeHub/3.20)",
      },
      body: form,
      signal: controller.signal,
    });
    const rawBody = await res.text();
    if (!res.ok) {
      throw new Error(`STT HTTP ${res.status}: ${rawBody.slice(0, 220)}`);
    }
    let parsed = {};
    try {
      parsed = JSON.parse(rawBody);
    } catch (_) {
      parsed = { text: rawBody };
    }
    let text = String(parsed.text || "").trim();
    if (stats && stats.rms < 110 && SILENCE_HALLUCINATION_RE.test(text)) {
      text = "";
    }
    return {
      ok: true,
      text,
      language: parsed.language || "",
      durationSec: stats?.durationSec || parsed.usage?.seconds || 0,
    };
  } finally {
    clearTimeout(timeout);
  }
}
