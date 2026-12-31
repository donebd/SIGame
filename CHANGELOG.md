# Changelog

All notable changes to this project will be documented in this file.

## [2.3.1] - 2026-12-31

### Fixed
- Saving a `.siq` pack now preserves audio, images, and videos attached to mashup answers, including after copying a round with MCP.
- Switching the host preview on or off keeps the TV playback position. The video controls and scoreboard stay below the video.
- Long category names wrap on the TV grid, and mashup covers take up less space on small screens.

### Added
- Hosts can play video on the TV only and check dropped frames, seeks, and preview timing in **Diagnostics**.

## [2.3.0] - 2026-12-24

### Added
- **Shared Pack Core (`@sigame/pack-core`)**: Zero-DOM TypeScript library (npm workspace) for lossless `.siq` ↔ folder conversion (`pack.meta.json`), deterministic entity IDs, validation, playtime stats, and transactional pack editing with locks, checkpoints, undo/redo, and staged changesets.
  - Rewired browser `SiqService` and CLI `scripts/siq-converter.ts` onto `@sigame/pack-core`, eliminating duplicated XML serialization logic.
- **Local MCP Server (`@sigame/mcp-server`, `sigame-mcp`)**: Manage `.siq` and folder quiz packs from external AI coding agents (Codex, Claude Code, Cursor, Antigravity) over stdio using **5 unified tools**: `pack`, `read_pack`, `edit_pack`, `changes`, and `media`.
  - Pure-JS media inspection via `music-metadata` and image header parsing (no FFmpeg/`ffprobe` required).
  - Sandboxed `--allowed-roots` file access with atomic writes and `.bak` backups on overwrite.
  - SSRF-guarded external URL checks and media embedding enabled by default (`--offline` flag to opt out).
  - Includes self-contained agent setup guide at `docs/MCP_SETUP.md`, MCP resources (`sigame://packs`, `sigame://pack/{packId}/outline`, `sigame://pack/{packId}/report`, `sigame://schema/pack`, `sigame://examples/demo`), and prompts.
- **Creator Studio Extra Media Chips**: Edit modal now displays read-only chips for additional preserved `originalFiles` (such as `answerAudio` alongside `answerImage`, and `mashup` cover assets).

### Fixed
- **Real-world `.siq` Round-Trip Fidelity**:
  - Splits SIQ v4 `<scenario>` items at `<atom type="marker"/>` into question vs answer media (eliminating false orphan audio files).
  - Recognizes `<type name="auction"/>` as an alias for `stake`, preserves `<wrong><answer>` host hints via `extraChildrenXml`, and preserves primary media ordering (`image` + `audio`).
  - Fixes magic-byte detection for `.avif` (`ftypavif`/`mif1`) and `.opus` (`OggS`), and trims/deduplicates legacy `"Label: Label"` `select` choices.
  - Adds pure-JS UTF-8 codec fallback for environments without global `TextEncoder`.
- **Creator Studio**:
  - Adds missing `mashup` option to `#modal-card-type` (previously opening and saving a `mashup` card overwrote `q.type` with `""`) and updates the question placeholder for `mashup` cards.
  - Preserves extended metadata across `.siq` import, editing, launch, and export (`cat` `theme`/`cost`, `secret` `selectionMode`, `specialDescription`, `alternateAnswers`, `comments`, `sources`, `factCheck`).
  - Uses XML `<package name="...">` instead of the filename on `.siq` import.
- **TV Screen Layout**: Fixes flexbox top-overflow in `.tv-round-container` so `#tv-round-info` no longer clips behind the holiday lights garland on tall `mashup` cards.
- **MCP Server & Validator Polish**:
  - Auto-probes durations for small embedded audio blobs (`<= 2 MB`) on `pack(open)` and `media(attach)` so playtime estimates are immediately accurate.
  - Mirrors failed external URL checks (`EXTERNAL_MEDIA_BLOCKED`, `EXTERNAL_MEDIA_UNREACHABLE`) into `issues[]` and `counts`.
  - Rejects archive extensions (`.siq`/`.zip`) when `pack(convert)` targets a folder (and `.siq` for `folder_zip`).
  - Returns simulated `issues[]` with `issuesAreSimulated: true` on `edit_pack(mode: "stage")`, aborts staging when zero operations are valid (preserving mixed batches for partial apply), supports `/pattern/flags` regex literals and substring round/theme fallback in `read_pack`, deduplicates mirrored `questionAudio`/`questionVideo` aliases in `media(inspect)`, and keeps `issuesDelta` clean on round/theme renames.

## [2.2.0] - 2026-12-24

### Added
- **AI Creator Studio (Pack Generator & Editor)**:
  - Manual editing, `.siq` pack import, theme-by-theme (`Plan and execute`) or single-request (`One shot`) AI draft generation, and launching a game straight from the editor.
  - Offline demo pack with six questions and three final themes. The browser saves the current draft and its attachments in IndexedDB (`CreatorDraftStore`).
  - Experimental API integrations (OpenAI, Gemini, Anthropic, OpenRouter, and OpenAI-compatible Custom API / local LLM endpoints) for research, review, and media. Fact checks distinguish missing evidence from conflicting evidence.
  - Structure validation (`PackValidation`) after generation and before play or export.
- **Bidirectional Package Converter (SIQ ↔ Folder)**: Complete integration inside the browser Admin UI and as a filesystem CLI companion.
  - **Admin Panel UI Integration**: Adds a glassmorphic sidebar panel with on-the-fly zip packaging/export handlers (`#export-folder-btn` and `#export-siq-btn`).
  - **Bidirectional Support**: Export memory-based parsed game configurations back to standard `.siq` format or to a human-friendly folder layout (`[Round Name]/[Theme Name] - [Price]`).
  - **Extended Custom Tags**: Full support for custom `<type name="mashup" />` tags inside `.siq` files for voice-clip questions with multiple sequential visual covers.
  - **Standalone Node CLI Converter (`scripts/siq-converter.ts`)**: Developer console utility for quick filesystem packing/unpacking directly on local PCs. Runs via new npm scripts `npm run siq:to-folder` and `npm run siq:to-siq` with a dedicated `scripts/tsconfig.json`.
  - **Multi-language Localization**: Russian and English localization support for exporting operations.
  - **Auto-Show Images**: Image-based questions now automatically toggle to show the image by default on GM screen selection, aligning with audio/video/text questions.

### Fixed
- **Offline HTML Build**: Preserves embedded JavaScript containing `$`-replacement patterns during webpack inlining.
- **Folder Conversion Metadata**: Preserves answer choices (`answerOptions.json`) and explicit final round metadata (`.round-type.txt`) across round trips.
- **Dynamic File Extensions**: Dynamically extracts and preserves original media file extensions (e.g. `.jpe`, `.webp`, `.png`) in the zip archive and XML manifest, avoiding format mismatches.
- **Release Verification**: Added `npm run test:release` (`scripts/test-release.cjs`) to validate the built ZIP archive offline and over HTTP with Playwright.

## [2.1.0] - 2026-05-08

### Added
- **Mobile Remote Control**: Control the game from any smartphone via QR code (PeerJS/WebRTC).
  - Release ZIP now includes `start-peer-server.bat` (Windows) and `start-peer-server.sh` (macOS/Linux) — double-click to start the signaling server, auto-installs `peer` on first run.
  - Scan QR code in Admin UI → open `mobile.html` on the phone → full game control.
  - Supports: Next/Show Question, Show Answer, Award Points (full/half/minus), Back to Grid, Switch Round, Ban Theme.
  - **Pack upload from mobile**: Upload `.siq` packs directly from a phone via chunked binary transfer.
- **`src/config.ts`**: Centralised configuration for `PEER_PORT` and `PEER_HOST` (with automatic `localhost` fallback when opened as a local `file://`).

### Fixed
- **`mobile.html` is now fully self-contained** in production builds: `mobile.js` is inlined just like `bundle.js` is inlined into `SIGame.html`. No extra files needed in the release ZIP.
- **PeerJS connection via `file://`**: `PeerSyncProvider` and `mobile.ts` no longer pass an empty hostname to PeerJS when the app is opened as a local HTML file.
- **Duplicate `OPEN_SPECIAL` action handler** removed from `GameController` (dead code, no behaviour change).
- **Double `initPeerSync()` guard**: clicking "Remote Control" multiple times now reuses the existing `PeerSyncProvider` instead of creating a new one.
- **Category order in Admin grid**: categories are now shown in the original question-pack order instead of being sorted alphabetically.
- **XSS risk in Admin player list**: inline `onclick` strings in `innerHTML` replaced with proper `addEventListener` / DOM API calls.

### Changed
- Release now ships as a **ZIP archive** with two self-contained HTML files: `SIGame.html` + `mobile.html`.
- `SyncService` and `PeerSyncProvider` use `PEER_HOST` / `PEER_PORT` from `src/config.ts`.

## [2.0.0] - 2026-02-06

### Added
- **Full .siq support**: Comprehensive parsing of SIGame packages.
  - Automatic media extraction (images, audio, video).
  - Support for multiple content items in questions and answers.
  - Detection of final rounds based on types, names, and position.
- **New 'Select' Question Type**: Support for multiple-choice questions with answer options displayed on the player screen.
- **Enhanced Final Round Logic**: Interactive final round UI where players can ban themes one by one.
- **Responsive TV Screen**: Improved layout for various resolutions and text scaling for long questions.
- **Results Screen Overhaul**: New animated podium with Gold, Silver, and Bronze pedestals.

### Changed
- **Enhanced Admin UI**:
  - Wider GM panel for better control.
  - Improved active question highlighting and round switching animations.

### Fixed
- **Round Ordering**: Fixed an issue where rounds were sorted alphabetically instead of preserving original package order.
- **UI Inconsistencies**: Fixed visibility issues between the main grid and final round containers.

## [1.0.0] - 2026-01-20

### Initial Release
- Basic engine with folder-based question loading.
- Real-time synchronization via BroadcastChannel.
- Admin Panel and TV Screen components.
- Support for Mashup, Audio, Video, and Text question types.
- Special cards (Cat in a Bag, Bet, Auction).
- Holiday effects and animations.
