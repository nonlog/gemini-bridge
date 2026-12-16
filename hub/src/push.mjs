import fs from "node:fs";
import path from "node:path";
import * as webpushMod from "web-push";
const webpush = webpushMod.default || webpushMod;

const DEFAULT_SUBJECT = "mailto:bridge@gemini.local";

export class PushNotificationManager {
  constructor(dataDir) {
    this.storePath = path.join(dataDir, "push-config.json");
    this.vapidKeys = null;
    this.subscriptions = [];
    this._loadOrInit();
  }

  _loadOrInit() {
    let parsed = null;
    try {
      if (fs.existsSync(this.storePath)) {
        parsed = JSON.parse(fs.readFileSync(this.storePath, "utf8"));
      }
    } catch (_) {}

    if (
      parsed &&
      parsed.vapidKeys &&
      typeof parsed.vapidKeys.publicKey === "string" &&
      typeof parsed.vapidKeys.privateKey === "string"
    ) {
      this.vapidKeys = parsed.vapidKeys;
    } else {
      this.vapidKeys = webpush.generateVAPIDKeys();
    }

    this.subscriptions = Array.isArray(parsed?.subscriptions)
      ? parsed.subscriptions.filter((s) => s && typeof s.endpoint === "string" && s.keys?.p256dh && s.keys?.auth)
      : [];

    webpush.setVapidDetails(DEFAULT_SUBJECT, this.vapidKeys.publicKey, this.vapidKeys.privateKey);
    this._save();
  }

  _save() {
    try {
      fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
      const tmp = `${this.storePath}.tmp`;
      fs.writeFileSync(
        tmp,
        JSON.stringify(
          {
            vapidKeys: this.vapidKeys,
            subscriptions: this.subscriptions,
          },
          null,
          2
        ),
        { mode: 0o600 }
      );
      fs.renameSync(tmp, this.storePath);
    } catch (_) {}
  }

  getPublicKey() {
    return this.vapidKeys.publicKey;
  }

  getSubscriptionCount() {
    return this.subscriptions.length;
  }

  subscribe(subscription, userAgent = "") {
    if (
      !subscription ||
      typeof subscription.endpoint !== "string" ||
      !subscription.endpoint.startsWith("https://") ||
      !subscription.keys?.p256dh ||
      !subscription.keys?.auth
    ) {
      throw new Error("Invalid PushSubscription payload.");
    }
    const endpoint = subscription.endpoint.trim();
    const record = {
      endpoint,
      expirationTime: subscription.expirationTime ?? null,
      keys: {
        p256dh: String(subscription.keys.p256dh),
        auth: String(subscription.keys.auth),
      },
      userAgent: String(userAgent || "").slice(0, 180),
      updatedAt: Date.now(),
    };
    const idx = this.subscriptions.findIndex((s) => s.endpoint === endpoint);
    if (idx >= 0) {
      this.subscriptions[idx] = record;
    } else {
      this.subscriptions.push(record);
    }
    this._save();
    return { ok: true, subscriptionCount: this.subscriptions.length };
  }

  unsubscribe(endpoint) {
    const target = String(endpoint || "").trim();
    if (!target) return { ok: true, removed: false, subscriptionCount: this.subscriptions.length };
    const before = this.subscriptions.length;
    this.subscriptions = this.subscriptions.filter((s) => s.endpoint !== target);
    const removed = this.subscriptions.length !== before;
    if (removed) this._save();
    return { ok: true, removed, subscriptionCount: this.subscriptions.length };
  }

  async sendToAll(notification) {
    if (!this.subscriptions.length) {
      return { sent: 0, failed: 0, pruned: 0 };
    }
    const payload = JSON.stringify({
      title: String(notification?.title || "Gemini Bridge").slice(0, 120),
      body: String(notification?.body || "").slice(0, 260),
      tag: String(notification?.tag || "gemini-bridge-run"),
      url: String(notification?.url || "/"),
      conversationId: notification?.conversationId || null,
      timestamp: Date.now(),
    });

    let sent = 0;
    let failed = 0;
    const staleEndpoints = new Set();

    await Promise.all(
      this.subscriptions.map(async (sub) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              expirationTime: sub.expirationTime ?? null,
              keys: sub.keys,
            },
            payload,
            { TTL: 3600, urgency: "high" }
          );
          sent += 1;
        } catch (err) {
          failed += 1;
          const status = err?.statusCode;
          if (status === 404 || status === 410) {
            staleEndpoints.add(sub.endpoint);
          }
        }
      })
    );

    if (staleEndpoints.size > 0) {
      this.subscriptions = this.subscriptions.filter((s) => !staleEndpoints.has(s.endpoint));
      this._save();
    }

    return { sent, failed, pruned: staleEndpoints.size };
  }

  notifyRunFinished(info = {}) {
    if (!this.subscriptions.length) return;
    const ok = info.ok !== false;
    const convTitle = String(info.title || "Gemini Bridge").trim() || "Gemini Bridge";
    const durSec = typeof info.durationMs === "number" && info.durationMs > 0
      ? Math.max(1, Math.round(info.durationMs / 1000))
      : 0;
    const steps = Number(info.steps || 0);
    const metaParts = [];
    if (durSec > 0) metaParts.push(`${durSec}s`);
    if (steps > 0) metaParts.push(`${steps} ${steps === 1 ? "tool" : "tools"}`);
    const metaSuffix = metaParts.length ? ` (${metaParts.join(" · ")})` : "";

    const title = ok ? `${convTitle}${metaSuffix}` : `⚠️ Interrupted · ${convTitle}`;
    const preview = String(info.preview || info.error || "").replace(/\s+/g, " ").trim();
    const body = preview || (ok ? "Response completed." : "Run interrupted.");
    const conversationId = info.conversationId || null;
    const url = conversationId ? `/?conv=${encodeURIComponent(conversationId)}` : "/";

    this.sendToAll({
      title,
      body,
      tag: conversationId ? `gb-run-${conversationId}` : "gb-run",
      url,
      conversationId,
    }).catch(() => {});
  }
}
