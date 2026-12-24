# SIGame Roadmap & Ideas

This document tracks potential directions for the project, from infrastructure improvements to AI experiments.

## 1. Controls & Interactions

- **✅ Mobile Remote Control** — shipped in v2.1.0  
  Control the game from your phone via QR code (PeerJS/WebRTC). See [ARCHITECTURE.md](./ARCHITECTURE.md) for details.

- **Physical Buzzer Support**:
  - *USB HID*: Off-the-shelf buzzer systems emulate a keyboard → plain `keydown` listeners in JS.
  - *Web Serial API*: Arduino / DIY buttons — direct COM port reading.
  - *ESP32 + Wi-Fi*: Wireless buttons join the same Peer network over Wi-Fi.

## 2. Tooling & Formats

- **✅ SIQ ↔ Folder Converter ("Unpacker")** — shipped in v2.2.0  
  CLI utility and built-in Admin UI function: unpack `.siq` → `json + media` folder structure → edit/swap files directly → repack back to a fully compatible `.siq` package losslessly. See [ARCHITECTURE.md](./ARCHITECTURE.md) for details.

- **Visual Theme Editor (Skin Editor)**:
  - *Idea*: UI builder for custom themes (colors, fonts, backgrounds) with CSS/JSON export.

## 3. AI Integration

- **✅ AI Creator Studio** — shipped in v2.2.0
  Multi-agent quiz generation system: ResearchAgent → PromptBuilder → LLM → ReviewerAgent → MediaService.
  See [ARCHITECTURE.md](./ARCHITECTURE.md) Part 3 for full architecture.

- **TTS Announcer**:
  - *Idea*: Automatically read questions aloud via Web Speech API or external TTS — reduces load on the live host.

- **AI Arbiter**:
  - *Idea*: Validate player answers. "Answer: Pushkin" — player says "Alexander Pushkin" → AI marks it correct.

### 3.1 AI Agent Tool-Use Architecture (implemented)

> **Историческая проблема:** ранняя версия pipeline была жёстко захардкожена:
> `Research → Generate → Review`. LLM **не может сама вызвать инструмент** —
> например, посреди генерации вопроса решить «мне нужно уточнить дату,
> давай поищу в Wikipedia». Это разница между «скрипт с LLM внутри» и
> «полноценный агент с tool-use».

#### Текущее состояние

Pipeline использует планирование, изолированную генерацию тем и tool-use:
1. `ResearchAgent.researchTopic()` — собирает факты (Wikipedia, DDG, Gemini Search)
2. `PromptBuilder` + LLM `generateRaw()` — генерирует пак
3. `PlanAgent` + `ThemeGenerator` — строят план и генерируют темы по отдельности
4. `AgentOrchestrator` — выполняет разрешённые tool calls
5. `ReviewerAgent.reviewPack()` — проверяет полный пак (7 слоёв)
4. `MediaService` — резолвит картинки/видео/аудио

LLM получает факты как готовый текст и, в режиме исследования темы, может
дополнительно вызвать разрешённые инструменты через `AgentOrchestrator`.
Медиа-поиск остаётся отдельной детерминированной стадией `MediaService`, чтобы
результат можно было повторно проверить и экспортировать в `.siq`.

#### Целевая архитектура: Tool-Use / Function Calling

```mermaid
graph TD
    Orchestrator["Agent Orchestrator"] -->|tool_call: search| WebSearch["Web Search Tool"]
    Orchestrator -->|tool_call: wiki| WikiTool["Wikipedia Tool"]
    Orchestrator -->|tool_call: read_url| URLReader["URL Reader Tool"]
    Orchestrator -->|tool_call: find_image| ImageTool["Image Search Tool"]
    Orchestrator -->|tool_call: youtube| YouTubeTool["YouTube Tool"]
    Orchestrator -->|tool_call: wikidata| Wikidata["Wikidata SPARQL Tool"]

    WebSearch -->|results| Orchestrator
    WikiTool -->|article text| Orchestrator
    URLReader -->|page content| Orchestrator
    ImageTool -->|image URL| Orchestrator
    YouTubeTool -->|video URL| Orchestrator
    Wikidata -->|structured facts| Orchestrator
```

Каждый «инструмент» описывается как JSON Schema (OpenAI function calling / Gemini tool declarations / Anthropic tool_use). LLM сама решает когда и какой тул вызвать, получает результат, и продолжает генерацию.

**Реализовано в текущем worktree:**
- Provider abstraction (`ILlmProvider`) поддерживает tool-use / function calling для OpenAI-compatible, Gemini и Anthropic API.
- `ToolRegistry` регистрирует и диспетчеризирует разрешённые инструменты.
- `AgentOrchestrator` выполняет bounded loop с параллельными независимыми tool calls и возвращает итоговый текст.
- Следующий этап — расширение набора инструментов, а не создание базовой инфраструктуры.

### 3.2 Возможные следующие инструменты ResearchAgent

#### 🔴 Критические

| # | Инструмент | Проблема сейчас | Решение | Effort |
|---|---|---|---|---|
| 1 | **Надёжный URL Reader** | Требуется дальнейшее улучшение обработки SPA и proxy downtime | **Jina Reader** (`r.jina.ai/URL`) с timeout и fallback | Мал |
| 2 | **Полноценный Web Search** | DDG/Jina fallback ограничен для нишевых и трендовых запросов | Улучшить серверный proxy или подключить search API с CORS-safe backend | Средний |

#### 🟡 Важные

| # | Инструмент | Что даёт | Effort |
|---|---|---|---|
| 3 | **Result Cache** | Реализован базовый in-memory cache; нужен TTL и ограничение размера | Мал |
| 4 | **Wikidata SPARQL** | Структурированные факты (даты, координаты, население). Для quiz-вопросов "В каком году основан X?" — данные уже готовы, не надо парсить текст | Средний |
| 5 | **Multi-language cross-search** | Если `isRu=true` и RU-Wikipedia тонкая → сейчас пробует **одну** EN-статью. Для нишевых тем (аниме, инди-игры) EN-контент в 10x больше | Средний |

#### 🟢 Nice-to-have

| # | Инструмент | Что даёт | Effort |
|---|---|---|---|
| 6 | **YouTube Transcript API** | Для вопросов по видео — тянуть субтитры. Piped уже поддерживает `/api/v1/captions/` | Мал |
| 7 | **Arxiv / PubMed / Scholar** | Для научных тем (физика, медицина) Wikipedia недостаточна | Средний |

### 3.3 Приоритет реализации

1. **Web Search backend** — CORS-safe proxy or server-side search integration
2. **Result Cache** — TTL, size bounds, and persistent session scope
3. **Structured fact sources** — Wikidata and domain-specific sources
4. **YouTube Transcript API** — captions for video-specific questions

## 4. Streaming & Social

- **Twitch / YouTube Integration**:
  - Chat votes on answer options or picks the next round theme.
  - OBS overlay: transparent window with current score and question for stream viewers.

- **Spectator Web Mode**:
  - Viewers join from their phones (Jackbox-style) — watch game status or participate in a side bet.

## 5. Technical Debt & Improvements

- **Lazy loading / code splitting**: Reduce `bundle.js` size (currently ~390 KB) via dynamic `import()`.
- **DI container (tsyringe / Inversify)**: Improve modularity and testability — current DI is manual constructor injection.
- **E2E tests**: Playwright tests for key game flows (question selection, scoring, final round).
- **PWA**: Full offline support and installable app experience.
