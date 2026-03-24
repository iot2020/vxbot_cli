/**
 * Credential and sync-buf persistence for vxbot_cli.
 * Stored under ~/.vxbot_cli/
 */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

export interface Creds {
  token:    string;
  baseUrl:  string;
  botId?:   string;
  savedAt:  string;
}

function dir(): string {
  return path.join(os.homedir(), ".vxbot_cli");
}

function credsPath(): string {
  return path.join(dir(), "creds.json");
}

function syncBufPath(): string {
  return path.join(dir(), "sync.buf");
}

export function saveCreds(creds: Creds): void {
  fs.mkdirSync(dir(), { recursive: true });
  const p = credsPath();
  fs.writeFileSync(p, JSON.stringify(creds, null, 2), "utf-8");
  try { fs.chmodSync(p, 0o600); } catch { /* best-effort */ }
  console.log(`凭证已保存: ${p}`);
}

export function loadCreds(): Creds | null {
  try {
    const p = credsPath();
    if (!fs.existsSync(p)) return null;
    return JSON.parse(fs.readFileSync(p, "utf-8")) as Creds;
  } catch {
    return null;
  }
}

export function saveSyncBuf(buf: string): void {
  fs.mkdirSync(dir(), { recursive: true });
  fs.writeFileSync(syncBufPath(), buf, "utf-8");
}

export function loadSyncBuf(): string {
  try {
    return fs.readFileSync(syncBufPath(), "utf-8");
  } catch {
    return "";
  }
}
