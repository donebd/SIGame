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
- **To SIQ (`--to-siq`)**: Traverses an extracted quiz folder, parses local text files, registers question images and audio files (including `'image'` type question files), and packages them back into a valid `.siq` archive. Each exported round carries an explicit `.round-type.txt` metadata file so a final round is preserved independently of its display name; old folders retain the name-based fallback.
- **NPM Scripts**:
  - `npm run siq:to-folder <input.siq> <output_dir>`
  - `npm run siq:to-siq <input_dir> <output.siq>`

---

## Part 3: AI Creator Studio Architecture (v2.2.0)

### Overview
The editor supports manual drafts and imported `.siq` packs. `CreatorDraftStore` saves one draft in IndexedDB using structured cloning to retain File objects. Legacy JSON drafts are marked for reattachment when file contents are missing. Provider keys live in sessionStorage.

`AiGeneratorService` routes requests to an offline sample generator or an API provider. API integrations are experimental.

### Architecture & Components

```mermaid
graph TD
    Facade[AiGeneratorService Facade] -->|Delegates Pack Gen| Mock[MockGeneratorService]
    Facade -->|Delegates Prompting| Prompt[PromptBuilder]
    Facade -->|Gathers Real Facts| Research[ResearchAgent]
    Facade -->|Resolves API Client| Factory[createProvider Factory]
    Facade -->|Resolves Media URLs| Media[MediaService]
    Facade -->|Reviews Pack Quality| Reviewer[ReviewerAgent]

    Research -->|Web Search / API| Factory
    Media -->|Paid Generation| Factory
    Media -->|Free Image Cascade| ImageSearch[ImageSearchService]
    Media -->|YouTube Search| YouTube[YouTubeService]
    Reviewer -->|Exact Dedup| DupDetector[DuplicateDetector]
    Reviewer -->|LLM Review Prompts| ReviewerPrompt[ReviewerPromptBuilder]
    Reviewer -->|LLM Calls| Factory
```

#### 1. Lean Facade (`src/services/AiGeneratorService.ts`)
Thin orchestration layer. Remains 100% backwards-compatible — callers trigger pack generation or question regeneration via the same public API. Types are defined in `src/services/ai/types.ts` and imported directly by consumers.

#### 2. Specialized Sub-Services (`src/services/ai/`)
- **`PromptBuilder`**: Consolidates all system/user prompt templates for pack generation. Enforces DRY with shared helpers like `buildResearchBlock()`.
- **`ReviewerPromptBuilder`**: Dedicated prompts for the multi-layer review pipeline (coherence, deduplication, quality checks, difficulty ranking, spoiler detection).
- **`ResearchAgent`**: Gathers verified context before question generation. Runs multi-stage query extraction, scrapes Wikipedia paragraphs, queries DuckDuckGo, or triggers Gemini Google Search Grounding. Also supports user-provided URL processing for interactive research review.
- **`ReviewerAgent`** removes duplicates, requests missing content and checks question quality. Autonomous correction is optional.
- **`FactVerifier`** compares the answer with research notes and enabled sources. A positive or negative verdict must include an exact excerpt. Missing evidence and provider errors produce an unverified result.
- **`PackValidation`** checks counts, final round metadata, names, prices, options and missing content. Both generation modes check structure after media matching even when model review is disabled. The editor checks the current draft before export and play.
- **`DuplicateDetector`**: Static utility class for deterministic answer deduplication. O(n) exact matching (intra-theme + cross-theme) and O(n²) near-exact substring containment (e.g. "Филч" ⊂ "Аргус Филч"). Zero LLM calls.
- **`MediaService`** (~570 lines): Orchestrates media resolution. Delegates to sub-services:
  - **Paid generation**: GPT Image, Gemini Flash Image, OpenRouter (images, audio, video TTS)
  - **Free image cascade**: via `ImageSearchService`
  - **YouTube search**: via `YouTubeService`
  - **File matching**: links draft items to physical local files uploaded in the UI
- **`ImageSearchService`**: Free image search cascade (no API keys for most tiers):
  Unsplash → Wikipedia infobox → Wikimedia Commons → Openverse → DuckDuckGo
- **`YouTubeService`**: YouTube video search via public proxy APIs (no YouTube API key):
  Piped instances → Dynamic Invidious (from official tracker) → Static fallback Invidious nodes
- **`MockGeneratorService`**: High-speed, local offline database for creative trivia packages with no API keys or internet.

#### 3. Provider Abstraction Layer (`src/services/ai/providers/`)
Standardizes LLM communication with a common interface contract (`ILlmProvider`):
- **`BaseProvider`**: Shared utilities (endpoint resolution, auth headers) + standalone JSON parsing functions: `extractFirstJSON` (objects) and `extractFirstArrayJSON` (arrays with wrapper-object fallback).
- **`GeminiProvider`**: Handles generative requests utilizing JSON Mode and Search Grounding tools.
- **`OpenAiProvider`**: Interfaces with OpenAI models and handles standard custom endpoints (e.g., local Ollama instance).
- **`AnthropicProvider`**: Native client for Anthropic's Claude models.
- **`OpenRouterProvider`**: Unified API proxy connecting to OpenRouter endpoints.
- **Factory (`providers/index.ts`)**: The `createProvider()` dispatch router instantiating the correct driver dynamically based on the active UI generator configuration.

### Current generation contract

The default `plan-and-execute` mode uses one pack-level review pass:

1. `ResearchAgent` optionally gathers shared facts.
2. `PlanAgent` creates the round/theme plan.
3. `ThemeGenerator` generates each theme in an isolated context. If search is enabled, `AgentOrchestrator` may call only the tools enabled in the UI.
4. `PackOrchestrator` assembles the complete pack.
5. `ReviewerAgent.reviewPack()` performs deterministic cleanup, structural repair, quality reporting, and fact verification against the complete pack. It does not silently rewrite questions unless `autonomousReview` is enabled.
6. `MediaService` resolves media after review, followed by an optional media validation pass.

Round names are presentation text. A final round is represented by explicit metadata (`type="final"` in `.siq`; `isFinal` in an AI draft), never inferred from its position or name.


---

## Part 4: Build, Distribution & Type Safety

### Self-Contained Output
- **Dev/Prod Compiler**: Webpack packages all CSS stylesheets and compiled JavaScript code directly inline into `SIGame.html` and `mobile.html`.
- **GameAction Command System**: Built around strict discriminated unions in TypeScript, ensuring compile-time safety and automatic narrowing of payloads across all client-server communications.

