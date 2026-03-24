/**
 * Minimal HTTP wrappers for the WeChat ilink Bot API.
 * Mirrors the logic in package/src/api/api.ts, without openclaw/plugin-sdk deps.
 */
import crypto from "node:crypto";
import { randomUUID } from "node:crypto";

import type { GetUpdatesResp, WeixinMessage } from "./types.js";
import { MessageType, MessageState, MessageItemType } from "./types.js";

export const DEFAULT_BASE_URL = "https://ilinkai.weixin.qq.com";
export const DEFAULT_BOT_TYPE = "3";

const CHANNEL_VERSION = "1.0.2";

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function ensureSlash(url: string): string {
  return url.endsWith("/") ? url : url + "/";
}

/** X-WECHAT-UIN header: random uint32 → decimal string → base64 */
function randomWechatUin(): string {
  const uint32 = crypto.randomBytes(4).readUInt32BE(0);
  return Buffer.from(String(uint32), "utf-8").toString("base64");
}

function buildHeaders(token?: string, bodyStr?: string): Record<string, string> {
  const hdrs: Record<string, string> = {
    "Content-Type":      "application/json",
    "AuthorizationType": "ilink_bot_token",
    "X-WECHAT-UIN":      randomWechatUin(),
  };
  if (bodyStr !== undefined) {
    hdrs["Content-Length"] = String(Buffer.byteLength(bodyStr, "utf-8"));
  }
  if (token?.trim()) {
    hdrs["Authorization"] = `Bearer ${token.trim()}`;
  }
  return hdrs;
}

async function apiPost<T>(
  baseUrl: string,
  endpoint: string,
  body: object,
  token?: string,
  timeoutMs = 15_000,
): Promise<T> {
  const bodyStr = JSON.stringify(body);
  const url = new URL(endpoint, ensureSlash(baseUrl)).toString();
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: buildHeaders(token, bodyStr),
      body: bodyStr,
      signal: ctrl.signal,
    });
    clearTimeout(t);
    const text = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${text}`);
    return JSON.parse(text) as T;
  } catch (err) {
    clearTimeout(t);
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Login — GET endpoints (no auth token needed)
// ---------------------------------------------------------------------------

export interface QRCodeResponse {
  qrcode:            string;  // opaque token for status polling
  qrcode_img_content: string; // URL to display / embed in QR code
}

export interface QRStatusResponse {
  status:        "wait" | "scaned" | "confirmed" | "expired";
  bot_token?:    string;
  ilink_bot_id?: string;
  baseurl?:      string;
  ilink_user_id?: string;
}

/** Fetch a new login QR code from the ilink API. */
export async function fetchQRCode(
  baseUrl = DEFAULT_BASE_URL,
  botType = DEFAULT_BOT_TYPE,
): Promise<QRCodeResponse> {
  const url = new URL(
    `ilink/bot/get_bot_qrcode?bot_type=${encodeURIComponent(botType)}`,
    ensureSlash(baseUrl),
  ).toString();

  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15_000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    clearTimeout(t);
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`HTTP ${res.status}: ${body}`);
    }
    return await res.json() as QRCodeResponse;
  } catch (err) {
    clearTimeout(t);
    throw err;
  }
}

/**
 * Long-poll QR code status.
 * Returns `{status: "wait"}` on client-side timeout (normal, just retry).
 */
export async function pollQRStatus(
  baseUrl: string,
  qrcode: string,
): Promise<QRStatusResponse> {
  const url = new URL(
    `ilink/bot/get_qrcode_status?qrcode=${encodeURIComponent(qrcode)}`,
    ensureSlash(baseUrl),
  ).toString();

  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 38_000);
  try {
    const res = await fetch(url, {
      headers: { "iLink-App-ClientVersion": "1" },
      signal: ctrl.signal,
    });
    clearTimeout(t);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json() as QRStatusResponse;
  } catch (err) {
    clearTimeout(t);
    if (err instanceof Error && err.name === "AbortError") {
      return { status: "wait" };
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

/**
 * Long-poll for new inbound messages.
 * Returns an empty response on client-side timeout — caller should retry.
 */
export async function getUpdates(
  baseUrl: string,
  token: string,
  buf: string,
  timeoutMs = 38_000,
): Promise<GetUpdatesResp> {
  try {
    return await apiPost<GetUpdatesResp>(
      baseUrl,
      "ilink/bot/getupdates",
      { get_updates_buf: buf, base_info: { channel_version: CHANNEL_VERSION } },
      token,
      timeoutMs,
    );
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      return { ret: 0, msgs: [], get_updates_buf: buf };
    }
    throw err;
  }
}

/** Send a plain-text message to a user (requires contextToken from their last inbound message). */
export async function sendTextMessage(
  baseUrl: string,
  token: string,
  toUserId: string,
  text: string,
  contextToken: string,
): Promise<void> {
  const msg: WeixinMessage = {
    from_user_id:  "",
    to_user_id:    toUserId,
    client_id:     randomUUID(),
    message_type:  MessageType.BOT,
    message_state: MessageState.FINISH,
    item_list:     [{ type: MessageItemType.TEXT, text_item: { text } }],
    context_token: contextToken,
  };
  await apiPost(
    baseUrl,
    "ilink/bot/sendmessage",
    { msg, base_info: { channel_version: CHANNEL_VERSION } },
    token,
    15_000,
  );
}
