/**
 * vxbot_cli — interact with WeChat ilink Bot from the terminal.
 *
 * Commands:
 *   npm run login   QR-code login, saves token to ~/.vxbot_cli/creds.json
 *   npm run chat    Interactive receive/send loop
 */
import readline from "node:readline";
import qrcode from "qrcode-terminal";

import {
  DEFAULT_BASE_URL,
  fetchQRCode,
  pollQRStatus,
  getUpdates,
  sendTextMessage,
} from "./api.js";
import { saveCreds, loadCreds, saveSyncBuf, loadSyncBuf } from "./creds.js";
import { MessageItemType } from "./types.js";
import type { WeixinMessage } from "./types.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function fmtTime(ms?: number): string {
  return (ms ? new Date(ms) : new Date()).toLocaleTimeString("zh-CN", { hour12: false });
}

/** Extract human-readable text from an inbound message. */
function msgSummary(msg: WeixinMessage): string {
  if (!msg.item_list?.length) return "(空消息)";
  return msg.item_list.map((item) => {
    switch (item.type) {
      case MessageItemType.TEXT:
        return item.text_item?.text ?? "(空文本)";
      case MessageItemType.VOICE:
        return item.voice_item?.text
          ? `[语音: ${item.voice_item.text}]`
          : "[语音]";
      case MessageItemType.IMAGE:
        return "[图片]";
      case MessageItemType.FILE:
        return item.file_item?.file_name
          ? `[文件: ${item.file_item.file_name}]`
          : "[文件]";
      case MessageItemType.VIDEO:
        return "[视频]";
      default:
        return `[类型 ${item.type}]`;
    }
  }).join(" ");
}

// ---------------------------------------------------------------------------
// login command
// ---------------------------------------------------------------------------

async function cmdLogin(): Promise<void> {
  console.log("[登录] 正在向 ilink 服务器请求二维码...\n");

  let qrResp;
  try {
    qrResp = await fetchQRCode(DEFAULT_BASE_URL);
  } catch (err) {
    console.error(`❌ 获取二维码失败: ${String(err)}`);
    process.exit(1);
  }

  // Display QR code in terminal
  await new Promise<void>((resolve) => {
    qrcode.generate(qrResp.qrcode_img_content, { small: true }, (rendered) => {
      console.log(rendered);
      resolve();
    });
  });
  console.log(`🔗 备用链接: ${qrResp.qrcode_img_content}\n`);
  process.stdout.write("⏳ 等待扫码");

  let currentQrcode = qrResp.qrcode;
  let scannedShown = false;
  let refreshCount = 0;
  const deadline = Date.now() + 8 * 60_000; // 8-minute overall timeout

  while (Date.now() < deadline) {
    const status = await pollQRStatus(DEFAULT_BASE_URL, currentQrcode);

    if (status.status === "wait") {
      process.stdout.write(".");
      continue;
    }

    if (status.status === "scaned") {
      if (!scannedShown) {
        process.stdout.write("\n👀 已扫码，请在手机上确认授权...\n");
        scannedShown = true;
      }
      continue;
    }

    if (status.status === "confirmed") {
      process.stdout.write("\n");
      const { bot_token: token, ilink_bot_id: botId, baseurl } = status;
      if (!token) {
        console.error("❌ 服务器返回了 confirmed 状态，但没有 bot_token");
        process.exit(1);
      }
      const baseUrl = baseurl?.trim() || DEFAULT_BASE_URL;
      saveCreds({ token, baseUrl, botId, savedAt: new Date().toISOString() });
      console.log(`\n✅ 登录成功！Bot ID: ${botId ?? "(未知)"}`);
      console.log(`   服务器: ${baseUrl}`);
      console.log(`\n现在可以运行: npm run chat`);
      return;
    }

    if (status.status === "expired") {
      refreshCount++;
      if (refreshCount >= 3) {
        process.stdout.write("\n");
        console.error("❌ 二维码已多次过期，请重新运行 npm run login");
        process.exit(1);
      }
      process.stdout.write("\n[二维码已过期] 正在刷新...\n");
      scannedShown = false;
      try {
        const newQr = await fetchQRCode(DEFAULT_BASE_URL);
        currentQrcode = newQr.qrcode;
        await new Promise<void>((resolve) => {
          qrcode.generate(newQr.qrcode_img_content, { small: true }, (rendered) => {
            console.log(rendered);
            resolve();
          });
        });
        console.log(`🔗 备用链接: ${newQr.qrcode_img_content}\n`);
        process.stdout.write("⏳ 等待扫码");
      } catch (err) {
        console.error(`❌ 刷新二维码失败: ${String(err)}`);
        process.exit(1);
      }
    }
  }

  process.stdout.write("\n");
  console.error("❌ 登录超时（8 分钟），请重试");
  process.exit(1);
}

// ---------------------------------------------------------------------------
// chat command
// ---------------------------------------------------------------------------

/** Per-contact state: last received context_token (required for replies) + timestamp */
interface ContactInfo {
  contextToken: string;
  lastSeenMs:   number;
}

async function cmdChat(): Promise<void> {
  const creds = loadCreds();
  if (!creds) {
    console.error("❌ 未找到登录凭证，请先运行: npm run login");
    process.exit(1);
  }

  console.log(`✅ 已加载凭证  Bot: ${creds.botId ?? "unknown"}`);
  console.log(`📡 服务器: ${creds.baseUrl}`);
  console.log("─".repeat(50));
  console.log("💬 聊天模式 (Ctrl+C 退出)\n");
  console.log("输入格式:");
  console.log("  <消息>          → 回复最近发言的用户");
  console.log("  @用户ID <消息>  → 回复指定用户");
  console.log("  /list           → 显示联系人列表");
  console.log("  /quit           → 退出\n");

  // contacts: userId → ContactInfo
  const contacts = new Map<string, ContactInfo>();
  let lastSender: string | null = null;

  // Readline for interactive input
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  const abortCtrl = new AbortController();

  rl.on("close", () => {
    abortCtrl.abort();
    console.log("\n👋 再见！");
    process.exit(0);
  });

  process.on("SIGINT", () => rl.close());

  /** Print a line above the current input without clobbering it. */
  function print(line: string): void {
    readline.clearLine(process.stdout, 0);
    readline.cursorTo(process.stdout, 0);
    console.log(line);
    rl.prompt(true);
  }

  rl.setPrompt("> ");
  rl.prompt();

  rl.on("line", async (raw) => {
    const line = raw.trim();
    if (!line) { rl.prompt(); return; }

    // Built-in commands
    if (line === "/quit" || line === "/exit") { rl.close(); return; }

    if (line === "/list") {
      if (contacts.size === 0) {
        print("  (暂无联系人，等待对方先发消息)");
      } else {
        print("  联系人列表:");
        for (const [uid, info] of contacts) {
          const marker = uid === lastSender ? "  ← 最近" : "";
          print(`    ${uid}  (最后消息: ${fmtTime(info.lastSeenMs)})${marker}`);
        }
      }
      rl.prompt();
      return;
    }

    // Parse target: "@userId message" or bare message (→ lastSender)
    let targetId: string | null = null;
    let text = line;

    if (line.startsWith("@")) {
      const sp = line.indexOf(" ");
      if (sp > 1) {
        targetId = line.slice(1, sp);
        text = line.slice(sp + 1).trim();
      }
    } else {
      targetId = lastSender;
    }

    if (!targetId) {
      print("⚠️  没有可回复的联系人，请先等待收到消息，或使用 @用户ID 消息 格式");
      rl.prompt();
      return;
    }

    if (!text) { rl.prompt(); return; }

    const contact = contacts.get(targetId);
    if (!contact) {
      print(`⚠️  未知用户 "${targetId}"，需要先收到该用户的消息才能获取 contextToken`);
      rl.prompt();
      return;
    }

    try {
      await sendTextMessage(creds.baseUrl, creds.token, targetId, text, contact.contextToken);
      print(`✉️  [${fmtTime()}] → ${targetId}: ${text}`);
    } catch (err) {
      print(`❌ 发送失败: ${String(err)}`);
    }
    rl.prompt();
  });

  // ---- Long-poll receive loop ----
  let buf = loadSyncBuf();
  if (buf) {
    print(`[已从上次同步点（${buf.length} 字节）恢复]`);
  }

  let pollTimeoutMs = 38_000;
  let consecutiveFails = 0;

  while (!abortCtrl.signal.aborted) {
    try {
      const resp = await getUpdates(creds.baseUrl, creds.token, buf, pollTimeoutMs);

      // Session expired
      if (resp.errcode === -14 || resp.ret === -14) {
        print("❌ 会话已过期（errcode -14），请重新运行 npm run login");
        rl.close();
        break;
      }

      // Other API error
      if ((resp.errcode !== undefined && resp.errcode !== 0) ||
          (resp.ret     !== undefined && resp.ret     !== 0)) {
        print(`⚠️  服务器返回错误 ret=${resp.ret} errcode=${resp.errcode} ${resp.errmsg ?? ""}`);
        consecutiveFails++;
        if (consecutiveFails >= 3) {
          await sleep(30_000);
          consecutiveFails = 0;
        } else {
          await sleep(3_000);
        }
        continue;
      }

      consecutiveFails = 0;

      // Update poll timeout if server suggests one
      if (resp.longpolling_timeout_ms && resp.longpolling_timeout_ms > 0) {
        pollTimeoutMs = resp.longpolling_timeout_ms;
      }

      // Persist sync cursor
      if (resp.get_updates_buf) {
        buf = resp.get_updates_buf;
        saveSyncBuf(buf);
      }

      // Display inbound messages
      for (const msg of resp.msgs ?? []) {
        const from = msg.from_user_id ?? "(未知)";
        const summary = msgSummary(msg);
        const t = fmtTime(msg.create_time_ms);

        // Only store context token for USER-type messages (bot echoes should be ignored)
        if (msg.context_token && msg.from_user_id) {
          contacts.set(msg.from_user_id, {
            contextToken: msg.context_token,
            lastSeenMs:   msg.create_time_ms ?? Date.now(),
          });
          lastSender = msg.from_user_id;
        }

        print(`📨 [${t}] FROM ${from}:\n    ${summary}`);
      }
    } catch (err) {
      if (abortCtrl.signal.aborted) break;
      consecutiveFails++;
      print(`⚠️  连接错误 (${consecutiveFails}): ${String(err)}`);
      const delay = consecutiveFails >= 3 ? 30_000 : 5_000;
      if (consecutiveFails >= 3) consecutiveFails = 0;
      await sleep(delay);
    }
  }
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

const cmd = process.argv[2];

if (cmd === "login") {
  await cmdLogin();
} else if (cmd === "chat") {
  await cmdChat();
} else {
  console.log("用法:");
  console.log("  npm run login   — 扫二维码登录，保存凭证");
  console.log("  npm run chat    — 进入交互式聊天模式");
  process.exit(1);
}
