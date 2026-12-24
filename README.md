<div align="right">
  <p>
    <strong>English</strong> | <a href="README.ru.md">Русский</a>
  </p>
</div>

# Web selfhosted SIGame Engine for offline parties

**Full-featured multi-format game engine** for hosting local quiz games in the "SIGame" format. 

### 🚀 What's New in v2.3.0: MCP Server, Shared Pack Core & Lossless SIQ Round-Trips!
SIGame now ships with **`@sigame/pack-core`** and a local stdio **MCP server (`@sigame/mcp-server`)** so AI agents (Codex, Claude Code, Cursor, Antigravity) can create, inspect, edit, validate, and convert `.siq` packs directly using 5 tools (`pack`, `read_pack`, `edit_pack`, `changes`, `media`). This release also brings lossless SIQ v4 round-trip fixes (markers, `auction`, `.avif`/`.opus`, `select` choices) and Creator Studio `mashup` / metadata preservation fixes. See [`docs/MCP_SETUP.md`](docs/MCP_SETUP.md) for quick setup.

**Full vibe-coded project** for hosting local quiz games in the "SIGame" format (similar to "What? Where? When?").

Project is a complete **game engine** for hosting your own game in offline mode, where participants interact with the host directly, without using mobile devices or apps. Participants only need to be present in the room, and the host needs two screens: one with the admin panel for managing the game, and the second for displaying questions and information to players.

## How to Play

### Quick Start

1. **Download the game:**
   - Go to [Releases](https://github.com/donebd/SIGame/releases) and download the latest `SIGame-vX.X.X.zip`
   - The ZIP contains two self-contained HTML files — no installation needed

2. **Open the game:**
   - Double-click `SIGame.html` to open it in your browser — this is the **admin panel** (host)

3. **Open the TV screen for players:**
   - Click the **"Open TV Screen"** button in the admin panel
   - Or open `SIGame.html?screen=game` in a new browser window/tab
   - Display this window on a second screen/projector so players can see questions

4. **Set up the game:**
   - Load a question pack (`.siq` package or a folder with questions)
   - Add players/teams through the admin panel
   - Start the game by selecting questions from the grid

### Recommended Setup

- **Screen 1 (Admin Panel):** Host's laptop — here the host manages the game
- **Screen 2 (TV Screen):** Projector/large monitor — players see questions and scores

---

## 🎮 Remote Control (Mobile Controller)

Lets the game host sit with the players at the table and control the game from their smartphone — no need to be at the PC. The game itself (admin panel + TV screen) still runs entirely on the host's computer. No app install required on the phone.

### Requirements

- All devices on the **same Wi-Fi network**
- [Node.js](https://nodejs.org) installed on the host machine (one-time install)
- PeerJS signaling server — use the included scripts (see Setup below) or run manually:
  ```bash
  npm install -g peer
  peerjs --port 9001
  ```

### Setup

1. **Start the PeerJS server** — the release ZIP includes ready-to-use scripts:
   - **Windows**: double-click `start-peer-server.bat`
   - **macOS / Linux**: run `bash start-peer-server.sh` in a terminal  
   *(Both scripts auto-install `peer` via npm on first run)*
2. Open `SIGame.html` → click **🎮 Remote Control** in the admin panel
3. A **QR code** appears — scan it with your phone (or copy the URL)
4. `mobile.html` opens in your phone's browser — you're connected!

> **Keep the server script running** while you play. Close it when done.

### What you can control from your phone

| Action | Available |
|--------|-----------|
| Browse and select questions | ✅ |
| Show question / reveal answer | ✅ |
| Award points (full / half / −full) | ✅ |
| Switch rounds, ban Final themes | ✅ |
| Add / remove / rename players | ✅ |
| Edit scores manually | ✅ |
| Upload `.siq` pack from phone | ✅ |



## 🔄 Bidirectional Package Converter (SIQ ↔ Folder)

Allows you to seamlessly convert between standard binary `.siq` question packs and human-friendly folder structures. This is extremely useful for manually editing, correcting, or building packs using simple folder structures on your PC.

### Method 1: Web Interface (Admin Panel)

Once a package or folder is loaded into the **Admin Panel**, a new glassmorphic **Export Panel** appears in the sidebar:
* **Export Folder ZIP**: Automatically packages the loaded game into a human-friendly zip archive containing nested directories for each round, theme, and question with all visual and audio media correctly named.
* **Export .siq Package**: Compiles the current game state and all media assets back into a standard-compliant, binary `.siq` file ready for sharing.

<p align="center">
  <img src="media/en/converter_adminView.png" width="75%" alt="Admin Panel with AI Creator Studio and SIQ Converter Export Buttons">
</p>

### Method 2: Standalone Command Line CLI

You can perform bidirectional conversions locally on your PC via the command line.

#### Unpack `.siq` to Folder Structure
```bash
npm run siq:to-folder -- <input.siq> <output_directory>
```

#### Pack Folder Structure to `.siq` Package
```bash
npm run siq:to-siq -- <input_directory> <output.siq>
```

Keep `.round-type.txt` and `answerOptions.json` when editing converted folders. They store final round metadata and answer choices. Keep the original `.siq` as a backup because folders represent only fields supported by this engine.

## 🤖 AI Creator Studio

Open **AI Creator Studio** in the admin panel and choose **Open demo pack** to try six questions and three final themes offline. Use the language toggle (**🌐 EN** / **🌐 RU**) in the admin panel or Studio header to switch the interface between English and Russian; the **Pack language** selector sets the language of the generated questions.

<p align="center">
  <img src="media/en/creatorStudio_start.png" width="48%" alt="AI Creator Studio Welcome Screen">
  <img src="media/en/creatorStudio_editor.png" width="48%" alt="AI Creator Studio Pack Editor">
</p>

1. Open a card, edit the text or attach a file. Choose **Save** to apply changes or **Cancel** to discard them.
2. Check the answers, then choose **Download .siq** to save a copy or **Play game** to play.
3. Choose **New** to start a new pack or **Open .siq** to edit an existing one. The browser keeps one draft with attachments in IndexedDB. Moving the HTML file, changing browsers or clearing site data can make the draft unavailable. Reattach missing files from older drafts.

<p align="center">
  <img src="media/en/creatorStudio_generator.png" width="48%" alt="AI Creator Studio Custom API and Local LLM Generator">
  <img src="media/en/creatorStudio_cardEditor.png" width="48%" alt="AI Creator Studio Question Card Editor">
</p>

### Generating a pack

Click **Generator** in the editor. Choose a provider, model, topic and pack size. The final round option adds one round with a single question per theme. For a local model, choose **Custom API**, enter an OpenAI-compatible base URL such as `http://localhost:11434/v1` and supply the installed model name. The server must accept browser requests.

Open **Advanced settings** to select a mode. **Plan and execute** generates each theme separately. With research enabled, you can review the collected material and edit the plan first. **One shot** requests a complete draft in one call. Research, review and media may require additional calls in either mode.

API integrations are experimental and providers may charge for requests. Research and review start enabled. Check the selected sources before generating a pack. One shot can send file names, sizes, types and up to ten images from the selected folder to the provider. Keys stay in the tab session. Use **Clear all keys** to clear them.

An unverified answer needs a manual check. External media links may require internet access during play.

---

## Screenshots

### Game Grid View
**Left:** Players View | **Right:** Admin View

<p align="center">
  <img src="media/gameBoard_playersView.jpg" width="45%" alt="Game Board - Players View">
  <img src="media/gameBoard_adminView.jpg" width="45%" alt="Game Board - Admin View">
</p>

### Question View & Controls
**Left:** Players View | **Right:** Admin View

<p align="center">
  <img src="media/questionHandling_playersView.jpg" width="45%" alt="Question Handling - Players View">
  <img src="media/questionHandling_adminView.jpg" width="45%" alt="Question Handling - Admin View">
</p>

## How It Works

**The Host** manages the game through the admin panel:
- Loads question packs
- Adds players/teams
- Selects questions from the grid
- Controls content display (shows questions, answers, media)
- Awards/deducts points
- Controls audio and video playback

**Players** see on the large screen (TV screen):
- Question grid
- Current question with media content
- Player/team scores
- Animations and visual effects

All synchronization between the admin panel and player screen happens automatically via BroadcastChannel API in real-time.

## Features

- 🎮 Admin panel for game management
- 📺 Player screen with real-time synchronization
### 🎵 Supported formats
- **Text**: Classic text questions.
- **Image**: Visual questions.
- **Audio**: Music and sound questions (mp3, wav).
- **Video**: Video clips (mp4, webm).
- **Mashup**: Questions with hidden music/text revealed on click.
- **Select**: Multiple-choice questions with answer options.
- 🔄 Synchronization between admin panel and player screen
- ❄️ Holiday effects (snow, garlands)
- 🎉 Animated Results Screen
- 🎉 Confetti animations
- 🎯 Special cards (cat in a bag, bet, auction)

## Project Structure

```
src/
├── types/           # TypeScript types and interfaces
├── state/           # State management (GameStateManager)
├── config.ts        # Shared config (PeerJS port/host)
├── services/        # Business logic services
│   ├── GameController.ts  # Central command dispatcher (Command Pattern)
│   ├── SyncService.ts     # Sync manager (multi-provider)
│   ├── sync/
│   │   ├── ISyncProvider.ts          # Provider interface
│   │   ├── BroadcastChannelProvider.ts  # Default (same browser)
│   │   └── PeerSyncProvider.ts       # WebRTC P2P (cross-device)
│   ├── StorageService.ts
│   ├── FileService.ts
│   ├── SiqService.ts
│   ├── CreatorDraftStore.ts   # IndexedDB draft persistence
│   ├── CreatorPackCompiler.ts # Compiles Studio drafts into packs
│   ├── AiGeneratorService.ts  # Facade for AI pack generation
│   └── ai/                    # Multi-agent generator (providers, tools, review, media)
├── ui/              # UI components
│   ├── BaseUI.ts
│   ├── AdminUI.ts
│   ├── TVScreen.ts
│   └── FinalRoundView.ts
├── media/           # Media controllers
│   ├── AudioController.ts
│   └── VideoController.ts
├── utils/           # Utility functions
│   ├── helpers.ts
│   └── i18n.ts
├── app.ts           # Main entry point (Admin + TV screen)
├── mobile.ts        # Mobile remote control entry point
└── styles.css       # Application styles
```

## Installation

```bash
npm install
```

## Development

```bash
# Development mode with hot reload
npm run dev

# Build for production
npm run build

# Type checking
npm run type-check

# Serve built files
npm run serve
```

## Building

The project uses Webpack to bundle everything into a single HTML file:

```bash
npm run build
```

Open `dist/SIGame.html` in a browser. To verify a release on Windows, run `npm run package` followed by `npm run test:release`. The test extracts the ZIP, opens the studio and TV screen offline, and checks synchronization over HTTP. Use Playwright Chromium or set `$env:PLAYWRIGHT_CHANNEL='chrome'` in PowerShell to use an installed Chrome.

## Creating Question Packs

### Folder Structure

```
root/
├── round1/
│   ├── Topic1 - 100/
│   │   ├── audio.mp3
│   │   ├── image1.jpg
│   │   └── image2.jpg
│   ├── Cat in a Bag - 200/
│   │   ├── special.txt
│   │   ├── audio.mp3
│   │   ├── question.txt
│   │   └── answer.txt
│   └── ...
└── round2/
    └── ...
```

**Important:** 
- Question folder name must contain the score in points (e.g., `Topic1 - 100`, `Cat in a Bag - 200`)
- Round name is the first-level folder name
- Category name is extracted from the question folder name (part before `-`)

### Question Types

#### 1. Mashup
**Definition:** Audio file + 2+ images, without `question.txt`

**File structure:**
```
Topic - 100/
├── audio.mp3 (or .wav, .ogg, .m4a)
├── image1.jpg (first image - music part of mashup)
└── image2.jpg (second image - text part of mashup)
```

**Features:**
- Players must guess two parts of the track
- Images gradually open (parts of the track)
- Answer (mashup name) is shown at the end

**Answer:** Specified in `answer.txt` or taken from audio file name

---

#### 2. Audio Question
**Definition:** Audio file + `question.txt` + `answer.txt`

**File structure:**
```
Topic - 100/
├── audio.mp3 (or .wav, .ogg, .m4a)
├── question.txt (question text)
└── answer.txt (answer text)
```

**Additional media (exact file names):**

**For questions:**
- `questionImage.jpg` (or `.png`, `.jpeg`, `.webp`) - image for question
- `questionVideo.mp4` (or `.webm`, `.avi`, `.mov`) - video for question
- `questionAudio.mp3` (or `.wav`, `.ogg`, `.m4a`) - additional audio for question

**For answers (hidden until "Show Answer" is pressed):**
- `answerImage.jpg` (or `.png`, `.jpeg`, `.webp`) - image for answer
- `answerVideo.mp4` (or `.webm`, `.avi`, `.mov`) - video for answer
- `answerAudio.mp3` (or `.wav`, `.ogg`, `.m4a`) - audio for answer

**⚠️ Important:** File names must be exactly as specified above (case matters). Extensions can differ within the specified formats.

**Example with media:**
```
Topic - 100/
├── audio.mp3
├── question.txt
├── questionImage.jpg (image for question)
├── answer.txt
└── answerVideo.mp4 (video with answer)
```

---

#### 3. Video Question
**Definition:** Video file + `question.txt` + `answer.txt`

**File structure:**
```
Topic - 100/
├── video.mp4 (or .webm, .avi, .mov)
├── question.txt (question text)
└── answer.txt (answer text)
```

**Additional media (exact file names):**

**For questions:**
- `questionImage.jpg` (or `.png`, `.jpeg`, `.webp`) - image for question
- `questionVideo.mp4` (or `.webm`, `.avi`, `.mov`) - additional video for question
- `questionAudio.mp3` (or `.wav`, `.ogg`, `.m4a`) - audio for question

**For answers:**
- `answerImage.jpg` (or `.png`, `.jpeg`, `.webp`) - image for answer
- `answerVideo.mp4` (or `.webm`, `.avi`, `.mov`) - video for answer
- `answerAudio.mp3` (or `.wav`, `.ogg`, `.m4a`) - audio for answer

**⚠️ Important:** File names must be exactly as specified above (case matters). Extensions can differ within the specified formats.

**Example with media:**
```
Topic - 100/
├── video.mp4
├── question.txt
├── answer.txt
└── answerImage.jpg (image with answer)
```

---

#### 4. Text Question
**Definition:** `question.txt` + `answer.txt`, without audio/video files

**File structure:**
```
Topic - 100/
├── question.txt (question text)
└── answer.txt (answer text)
```

**Additional media (exact file names):**

**For questions:**
- `questionImage.jpg` (or `.png`, `.jpeg`, `.webp`) - image for question (recommended!)
- `questionVideo.mp4` (or `.webm`, `.avi`, `.mov`) - video for question
- `questionAudio.mp3` (or `.wav`, `.ogg`, `.m4a`) - audio for question

**For answers:**
- `answerImage.jpg` (or `.png`, `.jpeg`, `.webp`) - image for answer
- `answerVideo.mp4` (or `.webm`, `.avi`, `.mov`) - video for answer
- `answerAudio.mp3` (or `.wav`, `.ogg`, `.m4a`) - audio for answer

**⚠️ Important:** File names must be exactly as specified above (case matters). Extensions can differ within the specified formats.

**Example with media:**
```
Topic - 100/
├── question.txt
├── questionImage.jpg (image for question)
├── answer.txt
└── answerImage.jpg (image with answer)
```

---

### Special Cards

Create a `special.txt` file in the question folder to create a special card.

**`special.txt` format:**
```
cat
Special card description
Can be multiple lines
```

**Special card types:**
- `cat` - Cat in a Bag
- `bet` - Bet
- `auction` - Auction
- `special` - Special

**Example:**
```
Cat in a Bag - 300/
├── special.txt
├── audio.mp3
├── question.txt
└── answer.txt
```

**`special.txt` content:**
```
cat
This question can be passed to another team (description of what you want to show players on the cat in a bag screen)
```

---

### Media in Answers

**Important:** For all question types (audio, video, text), you can add media to answers. **Answer media is hidden on the player screen until the "Show Answer" button is pressed in the admin panel.**

**Display priority:** Image > Video > Audio

---

### Complete Example Pack Structure

> 📦 **Example pack:** [Example Question Pack](https://github.com/donebd/SIGame/tree/main/pack-examples/readme-pack-example) - a ready-made example pack structure with various question types and special cards.

```
MyGamePack/
├── Round 1 - Music/
│   ├── Pop - 100/                    # Audio question
│   │   ├── audio.mp3
│   │   ├── question.txt
│   │   ├── questionImage.jpg
│   │   ├── answer.txt
│   │   └── answerImage.jpg          
│   │
│   ├── Pop - 200/                    # Mashup question
│   │   ├── audio.mp3
│   │   ├── image1.jpg                # First image (music)
│   │   ├── image2.jpg                # Second image (text)
│   │   └── answer.txt
│   │
│   ├── Pop - 300/                    # Audio question with video in answer
│   │   ├── audio.mp3
│   │   ├── question.txt
│   │   ├── answer.txt
│   │   └── answerVideo.mp4          
│   │
│   ├── Pop - 400/                    # Audio question with audio in answer
│   │   ├── audio.mp3
│   │   ├── question.txt
│   │   ├── answer.txt
│   │   └── answerAudio.mp3          
│   │
│   ├── Pop - 500/                   
│   ├── Rock - 100/
│   ├── Rock - 200/
│   ├── Rock - 300/                    # Cat in a Bag (special: cat)
│   │   ├── special.txt               # Contains: "cat\nDescription of cat in a bag round"
│   │   ├── audio.mp3
│   │   ├── question.txt
│   │   └── answer.txt
│   ├── Rock - 400/
│   └── Rock - 500/
├── Round 2 - Video/
│   ├── Movies - 100/                 # Simple Video question
│   │   ├── video.mp4
│   │   ├── question.txt
│   │   └── answer.txt
│   │
│   ├── Movies - 200/                 # Video question with media
│   │   ├── video.mp4
│   │   ├── question.txt
│   │   ├── questionImage.jpg
│   │   ├── answer.txt
│   │   └── answerVideo.mp4
│   ├── Movies - 300/                 
│   ├── Movies - 400/
│   ├── Movies - 500/
│   │
│   ├── TV Shows - 100/
│   │
│   ...
│   └── TV Shows - 500/
│
└── Round 3 - Text/
    ├── History - 100/                # Simple Text question
    │   ├── question.txt
    │   └── answer.txt
    │
    ├── History - 200/                # Text question with image
    │   ├── question.txt
    │   ├── questionImage.jpg         # Image in question
    │   ├── answer.txt
    │   └── answerImage.jpg           # Image in answer
    ....
```

**Folder structure:**
   - Round name = first-level folder (`Round 1 - Music`)
   - Category name = part of question folder name before `-` (`Pop`, `Rock`, `History`)
   - Score = number after `-` (`100`, `200`, `300`, `400`, `500`)

---

### Recommendations

**File sizes:**
   - Try to optimize media files for fast loading
   - Recommended image size: up to 2MB
   - Recommended video size: up to 50MB

**Text files:**
   - Use UTF-8 encoding
   - Line breaks are supported
   - HTML tags can be used (carefully!)

## MCP Server (AI Agent Integration)

Manage `.siq` and folder quiz packs from **Codex**, **Claude Code**, **Cursor**, **Antigravity**, or any stdio MCP client:

```bash
npm install
npm run mcp:build
```

The server exposes 5 tools (`pack`, `read_pack`, `edit_pack`, `changes`, `media`), sandboxed via `--allowed-roots`, with pure-JS media inspection (no `ffprobe` required) and SSRF-guarded network access enabled by default (`--offline` to disable). For copy-paste client configs and auto-setup instructions you can hand directly to an AI agent, see [`docs/MCP_SETUP.md`](docs/MCP_SETUP.md).

## License

MIT

Full license text is available in the [LICENSE](https://github.com/donebd/SIGame/blob/main/LICENSE) file.

## Contributing

Contributions are welcome! Please feel free to submit a Pull Request.
