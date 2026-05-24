# SIGame Engine Architecture & Features

This document details the architectural design and implementation patterns for the major feature releases of the open-source web quiz engine.

---

## Part 1: Mobile Remote Control (v2.1.0)

### Overview
The Mobile Remote Control feature lets the Game Master control the game from a smartphone via WebRTC (PeerJS). No native app is required — the controller opens as a self-contained `mobile.html` page in the phone's browser.

### Architecture

#### 1. GameController (`src/services/GameController.ts`)
Central command dispatcher using the Command Pattern.
- Receives strongly-typed `GameAction` discriminated union commands.
- Uniform handling regardless of source: desktop click, mobile phone, or future hardware button.
- Also handles chunked `.siq` pack uploads from mobile (with per-upload TTL cleanup).

#### 2. Synchronization Layer (`src/services/SyncService.ts`)
Manages a list of `ISyncProvider` implementations:

| Provider | File | When Active |
|---|---|---|
| `BroadcastChannelProvider` | `sync/BroadcastChannelProvider.ts` | Always (Admin ↔ TV in same browser) |
| `PeerSyncProvider` | `sync/PeerSyncProvider.ts` | On demand — when "Remote Control" is clicked |

`SyncService.initPeerSync()` is idempotent — calling it multiple times reuses the existing provider.

#### 3. Mobile Client

| | |
|---|---|
| **Entry point** | `src/mobile.ts` |
| **Template** | `src/mobile.template.html` (dev) → inlined at build time |
| **Connection** | Scans QR code on desktop → extracts `?host=PEER_ID` → connects via PeerJS |
| **Sends** | `GAME_ACTION` messages (`GameAction` discriminated union) |

---

## Part 2: Bidirectional Package Converter (SIQ ↔ Folder) (v2.2.0)

### Overview
The Bidirectional Package Converter lets hosts and GMs easily extract binary `.siq` archives into human-readable directory structures, make adjustments (editing text or swapping media files directly), and repack them losslessly back into a fully compatible `.siq` archive.

This is supported both **in-browser** (via Admin sidebar panel) and **offline in Node CLI**.

### Architecture & Components

```mermaid
graph TD
    A[Original .siq Archive] -->|SiqService Parser| B(In-Memory Game Model & fileStorage)
    B -->|Export to Folder Zip| C[Uncompressed Folder Structure]
    C -->|FileService Loader / scripts/siq-converter.ts| D(In-Memory Game Model & fileStorage)
    D -->|SiqService Compiler| E[New .siq Archive]
```

#### 1. Browser Directory Importing (`src/services/FileService.ts`)
Allows loading a folder structure directly in the browser using the HTML5 directory upload API:
- Traverses the directory structure recursively to reconstruct the rounds list.
- Translates folder names to round objects and folder files (`audio.*`, `questionImage.*`) to media associations.
- Populates `fileStorage` containing files associated with question IDs.

#### 2. Package Manifest Compiler (`src/services/SiqService.ts`)
Compiles the loaded game configuration (rounds, questions, answers) and its corresponding `fileStorage` back into a valid ZIP archive matching the original `.siq` format:
- **XML Generation**: Builds the `content.xml` manifest containing package parameters, scenario streams, and answer options.
- **Collision-Proof Name Mapping**: During compilation, files inside `fileStorage` are written using a unique naming pattern:
  `[questionId]_[mediaType].[extension]` (e.g. `cli_Round1_Theme1_100_audio.mp3`).
  This completely prevents JSZip filename collisions where generic names (like `audio.mp3` or `questionImage.jpg`) would otherwise overwrite each other, resulting in an empty archive.
- **Dynamic File Extensions**: Preserves and propagates the exact original file extensions (e.g., `.jpe`, `.webp`, `.png`, `.mp4`) through the ZIP structure and `content.xml`.

#### 3. Node CLI Companion (`scripts/siq-converter.ts`)
A console tool for offline packing and unpacking directly on a local filesystem:
- **To Folder (`--to-folder`)**: Reads `.siq` ZIP archive, extracts `content.xml`, structures questions into nested directories (`[Round Name]/[Theme Name] - [Price]`), and saves associated media files cleanly.
- **To SIQ (`--to-siq`)**: Traverses an extracted quiz folder, parses local text files, registers question images and audio files (including `'image'` type question files), and packages them back into a valid `.siq` archive.
- **NPM Scripts**:
  - `npm run siq:to-folder <input.siq> <output_dir>`
  - `npm run siq:to-siq <input_dir> <output.siq>`

---

## Part 3: Build, Distribution & Type Safety

### Self-Contained Output
- **Dev/Prod Compiler**: Webpack packages all CSS stylesheets and compiled JavaScript code directly inline into `SIGame.html` and `mobile.html`.
- **GameAction Command System**: Built around strict discriminated unions in TypeScript, ensuring compile-time safety and automatic narrowing of payloads across all client-server communications.
