# SIGame MCP Server — Agent Setup

Quick guide for an AI agent to build and connect `@sigame/mcp-server`:

1. Verify `node -v` is **>= 20** (no FFmpeg/`ffprobe` needed).
2. From the `SIGame` repo root run:
   ```bash
   npm install
   npm run mcp:build
   ```
3. Confirm `packages/mcp-server/dist/index.js` exists and `node packages/mcp-server/dist/index.js --version` prints `sigame-mcp 0.1.0`.
4. Ask the user for the directory containing their `.siq` packs (used for `--allowed-roots`).
5. Register `node <ABS_PATH>/packages/mcp-server/dist/index.js --allowed-roots <PACKS_DIR>` (optionally add `--offline` to disable `media.embed` / `checkExternal`) in your MCP client config (full snippets in `docs/MCP_SETUP.md`).
6. Smoke-test with `pack({ action: "create", preset: "warmup_demo", language: "ru" })` -> `read_pack` -> `pack({ action: "close" })`.
