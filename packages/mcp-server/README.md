# @sigame/mcp-server

Local `stdio` MCP server for creating, inspecting, editing, validating, and converting SIGame (`.siq` and folder) quiz packs.

- **5 tools:** `pack`, `read_pack`, `edit_pack`, `changes`, `media`
- **Lossless round-trips:** preserves alternate answers, sources, comments, `cat`/`secret` params, authors, difficulty, tags, `factCheck`, `locked`, and unknown XML fragments via `pack.meta.json`, `round.meta.json`, and `meta.json`.
- **SSRF-safe external media helpers:** `media.embed` and `media.check(checkExternal=true)` work out of the box (pass `--offline` to disable outbound requests).
- **Node.js 20+ only:** no `ffprobe` / FFmpeg required.

See [AGENT_SETUP.md](./AGENT_SETUP.md) (or `docs/MCP_SETUP.md` in the repo root) for step-by-step agent auto-setup instructions.
