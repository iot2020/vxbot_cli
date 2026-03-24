# vxbot_cli

A standalone terminal client for interacting with a WeChat ilink Bot.  
It supports QR-code login and an interactive receive/send chat loop — no plugin SDK required.

## Requirements

- Node.js ≥ 22

## Installation

```bash
npm install
```

## Usage

### 1. Login

Authenticate by scanning a WeChat QR code. Credentials are saved to `~/.vxbot_cli/creds.json`.

```bash
npm run login
```

The QR code is rendered directly in the terminal. Scan it with WeChat within 8 minutes.  
If the code expires it will be refreshed automatically (up to 3 times).

### 2. Chat

Start the interactive receive/send loop:

```bash
npm run chat
```

**Input formats inside the chat loop:**

| Input               | Action                                           |
| ------------------- | ------------------------------------------------ |
| `<message>`         | Reply to the most recently active contact        |
| `@userId <message>` | Reply to a specific contact by user ID           |
| `/list`             | Show all known contacts and their last-seen time |
| `/quit` or Ctrl+C   | Exit                                             |

Incoming messages are displayed in real time. Supported message types: text, voice (with transcript), image, file, and video.

## Credentials file

`~/.vxbot_cli/creds.json` stores:

| Field     | Description                                                  |
| --------- | ------------------------------------------------------------ |
| `token`   | ilink bot token                                              |
| `baseUrl` | API server URL (defaults to `https://ilinkai.weixin.qq.com`) |
| `botId`   | Bot identifier                                               |
| `savedAt` | ISO timestamp of last login                                  |

Delete this file to force a fresh login.

## Project structure

```
vxbot_cli/
├── src/
│   ├── index.ts   — CLI entry point (login / chat commands)
│   ├── api.ts     — HTTP wrappers for the ilink Bot API
│   ├── creds.ts   — Credential & sync-buffer persistence
│   └── types.ts   — Shared TypeScript types
└── package.json
```
