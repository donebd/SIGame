# SIGame — Project Overview

## Purpose
Web-based self-hosted game engine for offline quiz parties in the "SIGame" format (similar to "What? Where? When?"). Supports folder-based and .siq package formats.

## Tech Stack
- **Language**: TypeScript (strict)
- **Bundler**: Webpack 5 + ts-loader
- **Testing**: Jest (unit) + Playwright (e2e)
- **Real-time sync**: BroadcastChannel API (local) + PeerJS/WebRTC (remote)
- **QR codes**: `qrcode` npm package
- **SIQ parsing**: JSZip + fast-xml-parser
- **Styles**: Vanilla CSS (no frameworks)
- **No frontend framework** (pure TS/DOM manipulation)

## Key Architecture
- `src/app.ts` — main entry point
- `src/mobile.ts` — mobile remote control entry point
- `src/services/GameController.ts` — central command dispatcher (Command Pattern)
- `src/services/SyncService.ts` — sync manager (multi-provider: BroadcastChannel + PeerJS)
- `src/services/sync/ISyncProvider.ts` — provider interface
- `src/services/sync/BroadcastChannelProvider.ts` — default (same browser)
- `src/services/sync/PeerSyncProvider.ts` — WebRTC P2P (cross-device)
- `src/state/GameState.ts` — state manager
- `src/ui/AdminUI.ts`, `TVScreen.ts`, `FinalRoundView.ts`

## Build Output
- `dist/SIGame.html` — **single self-contained HTML** (JS+CSS inlined via custom Webpack plugin)
- `dist/mobile.html` — lightweight mobile remote control (NOT inlined; separate JS file)

## AI Generator Subsystem (`src/services/ai/`)
Modular multi-agent quiz generator with agentic tool-use:
- `AiGeneratorService.ts` — thin facade (orchestrator)
- `AgentOrchestrator.ts` — generic agentic loop (LLM calls tools, gets results, repeats)
- `PromptBuilder.ts` — system/user prompt templates
- `ReviewerPromptBuilder.ts` — review-specific prompts
- `ResearchAgent.ts` — fact gathering via agentic tool-use loop (uses AgentOrchestrator)
- `ReviewerAgent.ts` — 7-layer quality review (guard → dedup → quality → correction)
- `DuplicateDetector.ts` — deterministic answer dedup (static, pure, no LLM)
- `MediaService.ts` — media orchestrator (paid gen + delegates to sub-services)
- `ImageSearchService.ts` — free image cascade (Wikipedia → Wikimedia → Openverse → DDG)
- `YouTubeService.ts` — YouTube search via Piped/Invidious proxies
- `MockGeneratorService.ts` — offline mock quiz generator
- `tools/` — agent tool implementations (WikipediaTool, UrlReaderTool, WebSearchTool, etc.)
- `tools/ToolRegistry.ts` — registry + execute dispatcher for tools
- `tools/ResultCache.ts` — in-memory TTL cache for tool results
- `providers/` — LLM abstraction (Gemini, OpenAI, Anthropic, OpenRouter)
- `providers/ILlmProvider.ts` — interface with generatePack(), generateRaw(), generateWithTools()
- `providers/BaseProvider.ts` — shared utilities + `extractFirstJSON` / `extractFirstArrayJSON`
- `types.ts` — all shared types (GeneratedPack, ReviewReport, etc.)

## Version
Current: **2.2.0** (2026-12)
