# SIGame MCP Server — Setup Guide (for AI Agents & Humans)

This document is self-contained: you can hand it directly to an AI coding agent (**Codex**, **Claude Code**, **Cursor**, **Antigravity**, etc.) and ask it to build, configure, and verify the **SIGame MCP server** (`sigame-mcp`) automatically.

---

## Instructions for the AI Agent

Follow these steps in order. Ask the user only for the directory containing their `.siq` quiz packs (step 3) if it is not already clear.

### 1. Check Prerequisites
- Verify **Node.js ≥ 20** (`node -v`). Do **not** install FFmpeg or `ffprobe` — they are not required (audio tags/duration and image checks work in pure JavaScript).
- Verify you are inside the `SIGame` repository root (contains `package.json` with `"workspaces": ["packages/*"]`).

### 2. Install & Build
Run from the repository root:

```bash
npm install
npm run mcp:build
```

Confirm the compiled executable exists:
- `packages/mcp-server/dist/index.js`

Quick CLI sanity check:
```bash
node packages/mcp-server/dist/index.js --version
```
Expected stderr output: `sigame-mcp 0.1.0`.

### 3. Choose Allowed Directories & Network Mode
- **`--allowed-roots <dir1,dir2>`** (required for safety): list the folder(s) where the user stores `.siq` packs and media (comma-separated or repeated flags). Never use `/` or the entire home directory unless explicitly asked.
- **`--offline`** (optional, OFF by default): add only if you want to disable outbound network actions (`media(action="embed")` and `media(action="check", checkExternal=true)`). By default both are enabled with SSRF protection (and never run automatically on open/save).

### 4. Register `sigame-mcp` in the Current MCP Client
Use the **absolute path** to `packages/mcp-server/dist/index.js` and the chosen `--allowed-roots` folder.

#### Codex CLI / App (`~/.codex/config.toml`)
```toml
[mcp_servers.sigame]
command = "node"
args = [
  "/ABS/PATH/TO/SIGame/packages/mcp-server/dist/index.js",
  "--allowed-roots",
  "/ABS/PATH/TO/PACKS"
]
```
*(Add `"--offline"` to `args` only if the user wants to disable `media.embed` and `checkExternal`.)*

#### Claude Code
```bash
claude mcp add sigame -- node "/ABS/PATH/TO/SIGame/packages/mcp-server/dist/index.js" --allowed-roots "/ABS/PATH/TO/PACKS"
```

#### Claude Desktop (`claude_desktop_config.json`) / Cursor (`mcp.json`) / Generic MCP JSON
```json
{
  "mcpServers": {
    "sigame": {
      "command": "node",
      "args": [
        "/ABS/PATH/TO/SIGame/packages/mcp-server/dist/index.js",
        "--allowed-roots",
        "/ABS/PATH/TO/PACKS"
      ]
    }
  }
}
```
On Windows, use forward slashes (`C:/Users/.../SIGame/packages/mcp-server/dist/index.js`) or escaped backslashes (`C:\\Users\\...`).

### 5. Smoke Test
After registering (and restarting/reloading the MCP client if required), verify:
1. Exactly **5 tools** are listed: `pack`, `read_pack`, `edit_pack`, `changes`, `media`.
2. Call `pack({ action: "create", preset: "warmup_demo", language: "ru" })` → returns `packId`, `revision: 1`, and empty `error` count in `issues`.
3. Call `read_pack({ packId })` → returns the demo pack JSON.
4. Call `pack({ action: "close", packId })` → closes cleanly.

---

## Available Tools Summary

| Tool | Purpose |
|---|---|
| `pack` | `create`, `open`, `list`, `close`, `save` (writes a copy by default), `convert` (`.siq ↔ folder` with lossless `meta.json`) |
| `read_pack` | Full pack JSON by default; auto-switches to `outline` on huge packs (>120 questions / >64 KB). Supports `view: "outline" \| "stats" \| "issues"`, search filters, and `includeImageThumbnail` |
| `edit_pack` | Atomic batch mutations via `ops[]`: `meta`, `round` (with inline themes/questions), `theme` (with inline questions), `question`, `lock`, `copy_from`, `fact_check` (3 states), `auto_fix`. Supports `mode: "apply" \| "stage" \| "dry_run"` |
| `changes` | `preview`, `apply` (supports partial `opIds[]`), `discard`, `list`, `history`, `checkpoint`, `undo`, `redo`, `rollback`, `diff` |
| `media` | `attach`, `remove`, `check` (incl. `checkExternal`), `inspect` (pure-JS ID3/duration/image headers), `embed` (`embed` and `checkExternal` are disabled when `--offline` is passed) |

Diagnostics (`issues[]`) are returned automatically on `pack(open/save)`, `edit_pack`, and `changes(preview/apply/undo/redo)`.

---

## CLI Options Reference

| Flag | Default | Description |
|---|---|---|
| `--allowed-roots <dirs>` | Current working dir | Comma-separated or repeated allowed directories for reads/writes |
| `--offline` | `false` | Disables `media.embed` and `media.check(checkExternal=true)` for strictly local operation |
| `--max-read-questions <n>` | `120` | Auto-outline threshold for `read_pack` |
| `--max-read-bytes <n>` | `65536` | Auto-outline JSON byte threshold for `read_pack` |
| `-v, --version` | — | Print version to stderr and exit |
| `-h, --help` | — | Print help to stderr and exit |

## Publishing Note (Future)
`@sigame/mcp-server` bundles `@sigame/pack-core` directly into `dist/index.js` during `npm run mcp:build`, so once published to npm it can be run without cloning this repo via `npx @sigame/mcp-server --allowed-roots <dir>`.
