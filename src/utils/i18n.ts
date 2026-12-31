/**
 * Internationalization (i18n) Service
 * Handles language switching and translations
 */

export type Language = 'ru' | 'en';

interface Translations {
  [key: string]: {
    ru: string;
    en: string;
  };
}

const translations: Translations = {
  // Common
  current_package: { ru: 'Текущий пакет:', en: 'Current Package:' },
  show_results: { ru: '🏆 Показать итоги', en: '🏆 Show Results' },
  results_on_screen: { ru: '🏆 Итоги на экране', en: '🏆 Results on Screen' },
  click_round_to_return: { ru: 'Нажмите на раунд слева, чтобы вернуться к игре.', en: 'Click a round on the left to return to the game.' },
  back_to_game: { ru: '🔙 Вернуться к вопросам', en: '🔙 Back to Questions' },
  winners_title: { ru: 'ПОБЕДИТЕЛИ', en: 'WINNERS' },
  github: { ru: 'GitHub', en: 'GitHub' },
  lang_switch_to_en: { ru: '🌐 Switch to English', en: '🌐 Switch to English' },
  lang_switch_to_ru: { ru: '🌐 Switch to Russian', en: '🌐 Переключить на русский' },

  // Admin Panel
  gm_panel: { ru: '🎮 Панель GM', en: '🎮 GM Panel' },
  add_player: { ru: '+ Добавить игрока', en: '+ Add Player' },
  open_tv: { ru: '📺 Открыть TV экран', en: '📺 Open TV Screen' },
  save: { ru: '💾 Сохранить', en: '💾 Save' },
  load: { ru: '📂 Загрузить', en: '📂 Load' },
  snow: { ru: '❄️ Снег: ВКЛ', en: '❄️ Snow: ON' },
  snow_off: { ru: '❄️ Снег: ВЫКЛ', en: '❄️ Snow: OFF' },
  reset_game: { ru: '🛑 Сброс игры', en: '🛑 Reset Game' },
  load_folder: { ru: 'Загрузите папку с игрой', en: 'Load game folder' },
  no_players: { ru: 'Нет игроков', en: 'No players' },
  player_name: { ru: 'Имя игрока', en: 'Player name' },
  select_player: { ru: '-- Игрок --', en: '-- Player --' },

  // Round Management
  round_management: { ru: '🎯 Управление раундами', en: '🎯 Round Management' },

  // Question Types
  question_type_label: { ru: 'Тип вопроса:', en: 'Question Type:' },
  question_type_mashup: { ru: 'Мешап', en: 'Mashup' },
  question_type_audio: { ru: 'Аудио', en: 'Audio' },
  question_type_video: { ru: 'Видео', en: 'Video' },
  question_type_text: { ru: 'Текст', en: 'Text' },
  question_type_select: { ru: 'Выбор', en: 'Selection' },
  question_type_image: { ru: 'Изображение', en: 'Image' },
  question_mashup: { ru: 'Мешап двух песен:', en: 'Mashup of two songs:' },
  question_audio: { ru: 'Аудио вопрос:', en: 'Audio question:' },
  question_video: { ru: 'Видео вопрос:', en: 'Video question:' },
  question_text: { ru: 'Текстовый вопрос:', en: 'Text question:' },
  question_image: { ru: 'Вопрос с картинкой:', en: 'Image question:' },
  question_select: { ru: 'Выбор варианта:', en: 'Multiple choice:' },
  answer: { ru: 'Ответ:', en: 'Answer:' },
  question_label: { ru: 'Вопрос:', en: 'Question:' },
  question_not_specified: { ru: 'Вопрос не указан', en: 'Question not specified' },
  answer_not_specified: { ru: 'Ответ не указан', en: 'Answer not specified' },
  audio_file: { ru: 'Аудио файл:', en: 'Audio file:' },
  video_eco: { ru: 'Экономичный режим (видео только на ТВ)', en: 'Eco mode (video on TV only)' },
  video_stats: { ru: 'Диагностика', en: 'Diagnostics' },
  video_no_tv: { ru: 'Нет данных от ТВ. Проверьте, открыт ли экран игроков.', en: 'No TV updates. Check that the player screen is open.' },
  video_blocked: { ru: 'Нажмите на экран игроков и снова запустите видео.', en: 'Click the player screen and try playing again.' },
  video_error: { ru: 'Не удалось воспроизвести видео на ТВ.', en: 'TV playback failed.' },
  video_stalled: { ru: 'Видео на ТВ зависло. Попробуйте экономичный режим или перемотку.', en: 'TV playback stalled. Try eco mode or seeking.' },
  video_recovering: { ru: 'Восстанавливаем воспроизведение на ТВ…', en: 'Resuming TV playback…' },
  video_file: { ru: 'Видео файл:', en: 'Video file:' },
  audio_label: { ru: 'Аудио:', en: 'Audio:' },
  not_specified: { ru: 'Не указано', en: 'Not specified' },

  // Reset confirmation
  reset_confirm: { ru: 'СБРОС? Все данные будут удалены, страница перезагрузится.', en: 'RESET? All data will be deleted, page will reload.' },

  // Load confirmation
  load_confirm: { ru: 'Загрузить сохранение от', en: 'Load save from' },

  // TV Screen
  no_players_tv: { ru: 'Нет игроков', en: 'No players' },

  // Warnings
  state_restore_warning_title: { ru: 'Важно!', en: 'Important!' },
  state_restore_warning_text: { ru: 'Состояние игры восстановлено, но для полной работы необходимо загрузить папку с вопросами.', en: 'Game state restored, but you need to load the question folder for full functionality.' },
  understand: { ru: 'Понятно', en: 'Got it' },
  remove_player: { ru: 'Удалить игрока', en: 'Remove player' },

  // TV Modal
  open_tv_modal_title: { ru: '📺 Открыть игровой экран', en: '📺 Open Game Screen' },
  open_tv_modal_desc: { ru: 'Выберите режим открытия игрового экрана (TV):', en: 'Choose how to open the game screen (TV):' },
  new_tab: { ru: '🆕 Новая вкладка', en: '🆕 New Tab' },
  new_tab_desc: { ru: 'Откроет игровой экран в новой вкладке браузера', en: 'Opens game screen in a new browser tab' },
  popup: { ru: '🪟 Всплывающее окно', en: '🪟 Popup Window' },
  popup_desc: { ru: 'Откроет игровой экран в отдельном всплывающем окне', en: 'Opens game screen in a separate popup window' },
  switch_view: { ru: '🔄 Переключить вид', en: '🔄 Switch View' },
  switch_view_desc: { ru: 'Переключит текущую вкладку в режим TV', en: 'Switches current tab to TV mode' },
  modal_title_tv: { ru: '📺 Открыть игровой экран', en: '📺 Open Game Screen' },
  modal_desc_tv: { ru: 'Выберите режим открытия игрового экрана (TV):', en: 'Choose Game Screen (TV) mode:' },
  cancel: { ru: 'Отмена', en: 'Cancel' },

  // Round control
  back_to_grid: { ru: '⬅️ Назад к сетке', en: '⬅️ Back to Grid' },
  show_question: { ru: 'Показать вопрос', en: 'Show Question' },
  show_answer: { ru: 'Показать ответ', en: 'Show Answer' },
  reveal_music: { ru: '🎵 Показать Музыку', en: '🎵 Reveal Music' },
  reveal_text: { ru: '📝 Показать Текст', en: '📝 Reveal Text' },
  reveal_both: { ru: 'Показать оба', en: 'Reveal Both' },
  question_played: { ru: '✅ Вопрос сыгран', en: '✅ Question Played' },

  // Score controls
  points_label: { ru: 'Баллы', en: 'Points' },
  award_full: { ru: '+ Полный', en: '+ Full' },
  award_half: { ru: '+ Половина', en: '+ Half' },
  award_minus: { ru: '- Штраф', en: '- Penalty' },
  award_points: { ru: 'Начислить баллы', en: 'Award Points' },
  subtract_points: { ru: 'Снять баллы', en: 'Subtract Points' },
  points: { ru: 'баллов', en: 'points' },

  // Empty states
  load_folder_prompt: { ru: '📂 Загрузите папку с игрой', en: '📂 Load game folder' },
  folder_structure: { ru: 'Структура папок:', en: 'Folder structure:' },
  question_folder_structure: { ru: 'Структура папки вопроса:', en: 'Question folder structure:' },
  folder_structure_title: { ru: '📂 Структура папки', en: '📂 Folder Structure' },
  folder_structure_desc: { ru: 'Пример структуры:', en: 'Example structure:' },
  folder_example_theme: { ru: 'Тема', en: 'Theme' },
  folder_example_cat: { ru: 'Кот в мешке', en: 'Cat in a Bag' },

  // File input
  file_not_selected: { ru: 'Файл не выбран', en: 'File not selected' },
  choose_files: { ru: 'Выбрать файлы', en: 'Choose files' },
  files_loaded: { ru: 'Пак загружен', en: 'Pack loaded' },
  files_loading: { ru: 'Загрузка...', en: 'Loading...' },
  loading: { ru: 'Загрузка...', en: 'Loading...' },
  rounds_count: { ru: 'Раундов', en: 'Rounds' },
  questions_count: { ru: 'Вопросов', en: 'Questions' },
  import_siq: { ru: 'Импорт .siq', en: 'Import .siq' },
  export_folder: { ru: '📥 Выгрузить папку (ZIP)', en: '📥 Export as folder (ZIP)' },
  export_siq: { ru: '📦 Экспорт в .siq', en: '📦 Export to .siq' },
  exporting: { ru: 'Экспорт...', en: 'Exporting...' },
  export_success: { ru: 'Экспорт завершен!', en: 'Export successful!' },

  // Confetti
  trigger_confetti: { ru: '🎉 Запустить конфетти', en: '🎉 Launch Confetti' },

  // Special question types
  special_type_cat: { ru: 'Кот в мешке', en: 'Cat in a Bag' },
  special_type_bet: { ru: 'Раунд со ставкой', en: 'Bet Round' },
  special_type_auction: { ru: 'Аукцион', en: 'Auction' },
  special_type_special: { ru: 'Специальный раунд', en: 'Special Round' },

  // Remote Control Modal
  remote_control: { ru: '🎮 Удалённое управление', en: '🎮 Remote Control' },
  remote_control_title: { ru: '📱 Дистанционное управление', en: '📱 Remote Control' },
  remote_control_desc: { ru: 'Сканируйте QR-код телефоном для управления игрой', en: 'Scan the QR code with your phone to control the game' },
  close: { ru: 'Закрыть', en: 'Close' },

  // Holiday
  new_year_greeting: { ru: '🎄 С Новым Годом! 🎅', en: '🎄 Happy New Year! 🎅' },

  // Category
  no_category: { ru: 'Без категории', en: 'No category' },
  error: { ru: 'Ошибка', en: 'Error' },

  // AI Creator Studio — Header & Common
  studio_lang_btn_to_en: { ru: '🌐 EN', en: '🌐 EN' },
  studio_lang_btn_to_ru: { ru: '🌐 RU', en: '🌐 RU' },
  studio_lang_btn_title: { ru: 'Переключить язык интерфейса', en: 'Switch interface language' },
  studio_pack_title_label: { ru: 'Название пака', en: 'Pack title' },
  studio_pack_lang_label: { ru: 'Язык пака:', en: 'Pack language:' },
  studio_toggle_generator: { ru: 'Генератор', en: 'Generator' },
  studio_new: { ru: 'Новый', en: 'New' },
  studio_open_siq: { ru: 'Открыть .siq', en: 'Open .siq' },
  studio_review_report_btn: { ru: '🔍 Отчёт ревью', en: '🔍 Review report' },
  studio_play: { ru: '🚀 Запустить игру', en: '🚀 Play game' },
  studio_download_siq: { ru: '📦 Скачать .siq', en: '📦 Download .siq' },
  studio_close: { ru: 'Закрыть ✖', en: 'Close ✖' },
  studio_saving: { ru: 'Сохранение…', en: 'Saving…' },
  studio_draft_saved: { ru: 'Черновик сохранён', en: 'Draft saved' },
  studio_draft_save_failed: { ru: 'Не удалось сохранить. Скачайте .siq', en: 'Failed to save. Download .siq' },
  studio_replace_draft_confirm: {
    ru: 'Заменить текущий черновик? Чтобы оставить копию, сначала скачайте .siq.',
    en: 'Replace the current draft? Download a .siq copy first if you want to keep it.',
  },
  studio_restore_draft_error: {
    ru: 'Не удалось восстановить черновик. Скачивайте копии пака в формате .siq.',
    en: 'Could not restore the draft. Save backups as .siq.',
  },
  studio_importing_siq: { ru: 'Импортируем существующий .siq пакет...', en: 'Importing existing .siq pack...' },
  studio_empty_pack_error: { ru: 'В паке нет вопросов.', en: 'This pack has no questions.' },
  studio_import_error: { ru: 'Не удалось импортировать пакет: ', en: 'Failed to import pack: ' },
  studio_new_pack_name: { ru: 'Новый пак вопросов', en: 'New Question Pack' },
  studio_default_pack_name: { ru: 'Новый пак', en: 'New Pack' },
  studio_round_prefix: { ru: 'Раунд', en: 'Round' },
  studio_theme_prefix: { ru: 'Тема', en: 'Theme' },

  // AI Creator Studio — Sidebar Provider
  studio_mode_title: { ru: 'Режим работы', en: 'Mode' },
  studio_provider_mock: { ru: 'Демо без ключа', en: 'Offline demo (no key)' },
  studio_provider_custom: { ru: 'Custom API / Local LLM (Ollama / LM Studio)', en: 'Custom API / Local LLM (Ollama / LM Studio)' },
  studio_model_name_label: { ru: 'Название ИИ-модели:', en: 'AI model name:' },
  studio_model_name_placeholder: { ru: 'Название модели', en: 'Model name' },
  studio_base_url_label: { ru: 'Base URL сервера', en: 'Server Base URL' },
  studio_api_key_label: { ru: 'API Ключ провайдера:', en: 'Provider API key:' },
  studio_get_key_default: { ru: 'Где взять ключ? ↗', en: 'Get an API key ↗' },
  studio_get_key_openrouter: { ru: 'Получить ключ OpenRouter ↗', en: 'Get OpenRouter key ↗' },
  studio_get_key_gemini: { ru: 'Бесплатный ключ Google AI Studio ↗', en: 'Free Google AI Studio key ↗' },
  studio_get_key_openai: { ru: 'Получить ключ OpenAI ↗', en: 'Get OpenAI key ↗' },
  studio_get_key_anthropic: { ru: 'Получить ключ Anthropic ↗', en: 'Get Anthropic key ↗' },
  studio_api_key_placeholder: { ru: 'Вставьте API-ключ...', en: 'Paste API key...' },
  studio_toggle_key_title: { ru: 'Показать/скрыть ключ', en: 'Show/hide key' },
  studio_clear_keys: { ru: 'Очистить все ключи', en: 'Clear all keys' },
  studio_key_note: {
    ru: 'Ключ хранится до закрытия вкладки. Запросы к модели и поиск могут быть платными. Интеграции с API экспериментальные.',
    en: 'Keys stay only until the tab closes. Model and search calls may incur charges. API integrations are experimental.',
  },
  studio_key_hint_openrouter: {
    ru: 'Единый ключ ко всем моделям (Gemini, Claude, GPT) через OpenRouter.',
    en: 'One key for multiple models (Gemini, Claude, GPT) via OpenRouter.',
  },
  studio_key_hint_gemini: {
    ru: 'Официальный ключ Google Gemini API (есть бесплатный тариф в AI Studio).',
    en: 'Official Google Gemini API key (free tier available in AI Studio).',
  },
  studio_key_hint_openai: {
    ru: 'Официальный ключ платформы OpenAI (требуется пополненный баланс).',
    en: 'Official OpenAI platform key (paid balance required).',
  },
  studio_key_hint_anthropic: {
    ru: 'Ключ из консоли разработчика Anthropic Claude.',
    en: 'Key from the Anthropic Claude developer console.',
  },
  studio_key_hint_custom: {
    ru: 'Для локальных моделей (Ollama / LM Studio) ключ обычно не обязателен.',
    en: 'Local models (Ollama / LM Studio) usually do not require a key.',
  },

  // AI Creator Studio — Prompt & Structure Card
  studio_task_title: { ru: '✨ Задание для генератора', en: '✨ Generator prompt' },
  studio_prompt_label: { ru: 'Тема пака или подробный запрос:', en: 'Pack topic or detailed prompt:' },
  studio_prompt_placeholder: {
    ru: 'Например, кино 2000-х для компании друзей. Начните с лёгких вопросов и добавьте музыкальную тему.',
    en: 'e.g. 2000s movies for a game night. Start easy and include a music theme.',
  },
  studio_rounds_label: { ru: 'Раундов:', en: 'Rounds:' },
  studio_themes_label: { ru: 'Тем в раунде:', en: 'Themes/round:' },
  studio_questions_label: { ru: 'Вопросов:', en: 'Questions:' },
  studio_final_toggle_title: {
    ru: 'Добавляет в конец пака специальный Финальный раунд с отбрасыванием тем (в каждой финальной теме — ровно 1 вопрос со ставкой)',
    en: 'Adds a Final round at the end where players ban themes (1 wager question per final theme)',
  },
  studio_final_toggle_label: { ru: '🏆 + Финальный раунд', en: '🏆 + Final round' },
  studio_final_toggle_hint: { ru: 'отбрасывание тем (по 1 вопр.)', en: 'theme banning (1 Q each)' },
  studio_generate_demo: { ru: 'Собрать демопак', en: 'Build demo pack' },
  studio_generate_pack: { ru: '✨ Сгенерировать пак', en: '✨ Generate pack' },
  studio_demo_summary: {
    ru: 'Демо использует готовые вопросы. Темы могут повторяться. Для авторского пака выберите модель выше.',
    en: 'Demo uses built-in sample questions. Themes may repeat. Choose a model above for a custom pack.',
  },
  studio_pipeline_research_llm_only: { ru: 'только LLM', en: 'LLM only' },
  studio_pipeline_research: { ru: '🔍 Ресерч', en: '🔍 Research' },
  studio_pipeline_no_research: { ru: '⏭️ Без ресерча', en: '⏭️ No research' },
  studio_pipeline_themes_tools: { ru: '🎯 По темам (+поиск/медиа)', en: '🎯 By theme (+search/media)' },
  studio_pipeline_themes: { ru: '🎯 По темам', en: '🎯 By theme' },
  studio_pipeline_oneshot: { ru: '⚡ Черновик за один запрос', en: '⚡ Single-request draft' },
  studio_pipeline_images: { ru: 'Картинки', en: 'Images' },
  studio_pipeline_audio: { ru: 'Аудио', en: 'Audio' },
  studio_pipeline_video: { ru: 'Видео', en: 'Video' },
  studio_pipeline_review_facts: { ru: 'Ревью и фактчек', en: 'Review & fact-check' },
  studio_pipeline_review: { ru: 'Ревью', en: 'Review' },

  // AI Creator Studio — Advanced Settings
  studio_advanced_summary: { ru: 'Расширенные настройки', en: 'Advanced settings' },
  studio_advanced_note: {
    ru: 'Ключи хранятся до закрытия вкладки. В быстром режиме провайдер может получить имена выбранных файлов и до 10 изображений.',
    en: 'Keys stay only until the tab closes. In One shot mode the provider may receive selected file names and up to 10 images.',
  },
  studio_stages_title: { ru: '🔧 Этапы и Инструменты ИИ', en: '🔧 AI stages & tools' },
  studio_stages_desc: {
    ru: 'Настройте, какие инструменты подключаются на каждом этапе создания пака.',
    en: 'Choose which tools run at each stage of pack generation.',
  },
  studio_stage1_label: { ru: 'Этап 1. Сбор и проверка фактов', en: 'Stage 1. Research & fact gathering' },
  studio_stage1_desc: {
    ru: 'Перед генерацией вопросов агент собирает базу фактов и открывает экран предпросмотра, где вы можете её отредактировать.',
    en: 'Before writing questions, the agent gathers facts and shows a review screen where you can edit them.',
  },
  studio_sources_grid_label: { ru: 'Подключенные источники (компактная сетка):', en: 'Connected sources:' },
  studio_tool_wiki_title: {
    ru: 'Официальный поиск по Википедии (RU/EN) + Фэндомы (*.fandom.com, Цикловикия, Неолурк) без ключей.',
    en: 'Wikipedia (RU/EN) and Fandom/MediaWiki search without API keys.',
  },
  studio_tool_wiki_label: { ru: '📖 Вики + Фэндом', en: '📖 Wiki + Fandom' },
  studio_tool_pplx_title: {
    ru: 'Глубокий ИИ-поиск Perplexity Sonar с проверкой фактов и ссылками. Работает АВТОМАТИЧЕСКИ через ваш ключ OpenRouter (или прямой ключ Perplexity).',
    en: 'Perplexity Sonar search with citations. Works automatically via OpenRouter key (or a direct Perplexity key).',
  },
  studio_tool_search_title: {
    ru: 'Поиск в интернете (DuckDuckGo / Bing / Brave): свежие статьи, стримеры, мемы, треки.',
    en: 'Web search (DuckDuckGo / Bing / Brave) for recent articles, memes, tracks, and pop culture.',
  },
  studio_tool_search_label: { ru: '🌐 Веб-поиск', en: '🌐 Web search' },
  studio_tool_search_sub: { ru: 'Интернет', en: 'Internet' },
  studio_tool_url_title: {
    ru: 'Открывает найденные в поиске ссылки и читает полный текст статей и списков.',
    en: 'Opens found URLs and extracts full article text.',
  },
  studio_tool_url_label: { ru: '📄 Чтение URL', en: '📄 URL reader' },
  studio_tool_url_sub: { ru: 'Полный текст', en: 'Full text' },
  studio_badge_off: { ru: 'Откл.', en: 'Off' },
  studio_badge_need_key: { ru: 'Нужен OR/Ключ', en: 'Needs OR/Key' },
  studio_badge_parser: { ru: 'Парсер', en: 'Parser' },
  studio_search_settings_summary: { ru: '⚙️ Настройки поиска и ключи (необязательно)', en: '⚙️ Search settings & keys (optional)' },
  studio_pplx_key_note_or: { ru: '(Не нужен для OpenRouter)', en: '(Not needed with OpenRouter)' },
  studio_pplx_key_desc: {
    ru: 'Если ваш основной провайдер — OpenRouter, Perplexity Sonar работает автоматически по основному ключу. Отдельный ключ pplx-... нужен только если вы используете Gemini/OpenAI напрямую.',
    en: 'When using OpenRouter, Perplexity Sonar works automatically with your main key. A separate pplx-... key is only needed with direct Gemini/OpenAI.',
  },
  studio_pplx_key_placeholder: { ru: 'pplx-... (оставьте пустым при работе через OpenRouter)', en: 'pplx-... (leave blank with OpenRouter)' },
  studio_get_key_short: { ru: 'Получить ключ ↗', en: 'Get key ↗' },
  studio_brave_key_desc: {
    ru: 'Переключает «Веб-поиск» с бесплатного DuckDuckGo на официальный API Brave (точнее и без капчи при частых запросах). Бесплатный тариф — 2000 запросов/мес.',
    en: 'Switches web search from DuckDuckGo to the Brave API (higher accuracy, fewer rate limits; free tier: 2,000 req/month).',
  },
  studio_brave_key_placeholder: { ru: 'BSA... (без ключа работает бесплатный DuckDuckGo)', en: 'BSA... (free DuckDuckGo used without a key)' },
  studio_recommended: { ru: '(Рекомендуется!)', en: '(Recommended)' },
  studio_jina_key_link: { ru: 'Бесплатный ключ (без карты) ↗', en: 'Free key (no card) ↗' },
  studio_jina_key_desc: {
    ru: 'Улучшает «Чтение URL»: помогает обходить защиту Cloudflare/антибот и читать статьи целиком.',
    en: 'Improves URL reader to bypass anti-bot protections and extract full article content.',
  },
  studio_jina_key_placeholder: { ru: 'jina_... (бесплатный ключ с jina.ai/reader)', en: 'jina_... (free key from jina.ai/reader)' },
  studio_research_limit_title: {
    ru: 'Сколько максимум шагов (поисковых запросов и чтений страниц) агент может сделать перед составлением базы фактов.',
    en: 'Maximum search and page-read steps before compiling the fact sheet.',
  },
  studio_research_limit_label: { ru: '⏱️ Макс. шагов агента-исследователя:', en: '⏱️ Max research agent steps:' },

  studio_stage2_label: { ru: 'Этап 2. Генерация вопросов', en: 'Stage 2. Question generation' },
  studio_gen_mode_label: { ru: 'Алгоритм генерации:', en: 'Generation mode:' },
  studio_gen_mode_plan: { ru: '🎯 Пошаговый: План → По каждой теме → Сборка', en: '🎯 Plan and execute: Plan → Each theme → Assemble' },
  studio_gen_mode_oneshot: { ru: '⚡ One shot (один запрос на черновик)', en: '⚡ One shot (single request draft)' },
  studio_theme_tools_label: { ru: '🔧 Разрешить допоиск внутри тем', en: '🔧 Allow search inside themes' },
  studio_theme_tools_hint: {
    ru: 'Агент сможет сам искать тексты песен/детали для узких тем',
    en: 'Agent can look up lyrics or extra details for niche topics',
  },

  studio_stage3_label: { ru: 'Этап 3. Мультимедиа и Мемы', en: 'Stage 3. Media & Memes' },
  studio_images_label: { ru: '🖼️ Иллюстрации к вопросам и ответам:', en: '🖼️ Illustrations for questions & answers:' },
  studio_img_none: { ru: 'Без картинок (Только текст — быстрее всего)', en: 'No images (Text only — fastest)' },
  studio_img_search: { ru: '🔍 Авто-поиск (Wikipedia / Wikimedia / DDG — бесплатно)', en: '🔍 Auto search (Wikipedia / Wikimedia / DDG — free)' },
  studio_img_openrouter: { ru: '🎨 ИИ-генерация: OpenRouter (Flux, Recraft...)', en: '🎨 AI generation: OpenRouter (Flux, Recraft...)' },
  studio_img_openai: { ru: '🎨 ИИ-генерация: GPT Image (OpenAI)', en: '🎨 AI generation: GPT Image (OpenAI)' },
  studio_img_gemini: { ru: '🎨 ИИ-генерация: Gemini Flash Image (Google)', en: '🎨 AI generation: Gemini Flash Image (Google)' },
  studio_openrouter_img_model_label: { ru: 'Модель картинок OpenRouter:', en: 'OpenRouter image model:' },
  studio_use_main_key_images: { ru: 'Использовать основной ключ ИИ', en: 'Use main AI API key' },
  studio_img_key_unsplash: {
    ru: 'Unsplash Access Key (необязательно — без него работают Wiki/Wikimedia/DDG):',
    en: 'Unsplash Access Key (optional — Wiki/Wikimedia/DDG work without it):',
  },
  studio_img_key_separate: {
    ru: 'Отдельный API-ключ для генерации картинок:',
    en: 'Separate API key for image generation:',
  },
  studio_img_key_placeholder: { ru: 'Оставьте пустым для бесплатного поиска Wiki/DDG', en: 'Leave blank for free Wiki/DDG search' },
  studio_audio_label: { ru: '🎵 Аудио', en: '🎵 Audio' },
  studio_audio_search: { ru: '🔍 iTunes Музыка (30с) + YouTube', en: '🔍 iTunes preview (30s) + YouTube' },
  studio_audio_openrouter: { ru: '🎙️ OpenRouter Audio (TTS)', en: '🎙️ OpenRouter Audio (TTS)' },
  studio_video_label: { ru: '🎬 Видео', en: '🎬 Video' },
  studio_video_search: { ru: '🔍 YouTube Поиск (Бесплатно)', en: '🔍 YouTube Search (Free)' },
  studio_video_openrouter: { ru: '🎥 OpenRouter Video (Luma/Kling)', en: '🎥 OpenRouter Video (Luma/Kling)' },
  studio_attach_folder: { ru: '📁 Прикрепить свою папку мемов / медиа', en: '📁 Attach local memes / media folder' },
  studio_files_none: { ru: 'Локальные файлы не выбраны', en: 'No local files selected' },
  studio_files_loaded_prefix: { ru: 'Загружено файлов:', en: 'Files loaded:' },

  studio_stage4_label: { ru: 'Этап 4. Проверка и Ревью пака', en: 'Stage 4. Review & validation' },
  studio_stage4_desc: {
    ru: 'Удаляет дубликаты, догенерирует пропуски и выстраивает вопросы по росту сложности (100 → 500).',
    en: 'Removes duplicates, fills gaps, and orders questions by rising difficulty (100 → 500).',
  },
  studio_factcheck_label: { ru: '🔬 Фактчекинг ответов', en: '🔬 Fact-check answers' },
  studio_factcheck_hint: { ru: '(через Wiki / Поиск)', en: '(via Wiki / Search)' },
  studio_autonomous_review: { ru: '🤖 Авто-исправление бракованных вопросов', en: '🤖 Auto-fix flagged questions' },
  studio_reviewer_media: { ru: '🎬 ИИ-проверка YouTube-ссылок', en: '🎬 AI-check YouTube links' },
  studio_reviewer_media_hint: { ru: '(медленнее)', en: '(slower)' },

  // AI Creator Studio — Welcome Screen
  studio_welcome_title: { ru: 'Создайте первый пак', en: 'Create your first pack' },
  studio_welcome_desc: {
    ru: 'Начните с готового примера, создайте вопросы вручную или откройте свой .siq. Для генерации по теме выберите модель слева.',
    en: 'Start from a ready demo, build questions manually, or open an existing .siq pack. Select a model on the left to generate by topic.',
  },
  studio_welcome_manual: { ru: '🛠 Создать вручную', en: '🛠 Create manually' },
  studio_welcome_demo: { ru: 'Открыть демопак', en: 'Open demo pack' },
  studio_popular_topics: { ru: 'Популярные темы для старта', en: 'Popular starter topics' },
  studio_chip_memes: { ru: '🐱 Интернет мемы', en: '🐱 Internet memes' },
  studio_chip_memes_prompt: { ru: 'Мемы и интернет-культура 2024-2026', en: 'Internet memes and culture 2024-2026' },
  studio_chip_hp: { ru: '⚡ Гарри Поттер', en: '⚡ Harry Potter' },
  studio_chip_hp_prompt: {
    ru: 'Гарри Поттер: заклинания, существа и секреты (тяжелая сложность)',
    en: 'Harry Potter: spells, creatures, and secrets (hard difficulty)',
  },
  studio_chip_music: { ru: '🎸 Музыкальный квиз', en: '🎸 Music quiz' },
  studio_chip_music_prompt: { ru: 'История рок-музыки и поп-хитов 90-х', en: 'History of rock music and 90s pop hits' },
  studio_chip_movies: { ru: '🎬 Шедевры кино', en: '🎬 Movie classics' },
  studio_chip_movies_prompt: {
    ru: 'Кинематограф: Угадай фильм по кадру или саундтреку',
    en: 'Cinema: guess the movie from a still or soundtrack',
  },

  // AI Creator Studio — Loader, Review Report, Research Review
  studio_loader_start: { ru: 'Запуск генерации...', en: 'Starting generation...' },
  studio_loader_placeholder: { ru: '// Лог генерации появится здесь...', en: '// Generation log will appear here...' },
  studio_report_title: { ru: '🔍 Отчёт Reviewer Agent', en: '🔍 Reviewer Agent Report' },
  studio_report_subtitle: { ru: 'Результаты автоматической проверки качества пака', en: 'Automated pack quality review results' },
  studio_report_retry: { ru: '🔄 Запустить ревью повторно', en: '🔄 Re-run review' },
  studio_report_continue: { ru: '✅ Перейти к редактору →', en: '✅ Go to editor →' },
  studio_report_details_label: { ru: 'Детали проверки', en: 'Review details' },
  studio_research_title: { ru: '🔍 Ревью базы фактов и плана пака', en: '🔍 Review facts & pack plan' },
  studio_research_desc: {
    ru: 'Проверьте собранные факты и структуру будущих раундов/тем перед генерацией вопросов. Вы можете переименовать темы, сменить их формат (визуальный, музыкальный, котировки) или уточнить факты.',
    en: 'Check gathered facts and the round/theme structure before generating questions. You can rename themes, switch formats, or refine facts.',
  },
  studio_research_confirm: { ru: '✅ Подтвердить и генерировать вопросы', en: '✅ Confirm & generate questions' },
  studio_research_log_summary: {
    ru: '📜 Лог работы ИИ-агента (поисковые запросы, источники и построение плана)',
    en: '📜 AI agent log (search queries, sources, and plan building)',
  },
  studio_research_log_expand: { ru: 'нажмите, чтобы развернуть ▾', en: 'click to expand ▾' },
  studio_plan_title: { ru: 'План раундов и тем (Интерактивный чекпоинт)', en: 'Rounds & themes plan (interactive checkpoint)' },
  studio_plan_status: {
    ru: 'Структура тем, архетипы вопросов и предварительное распределение ответов без пересечений',
    en: 'Theme structure, question archetypes, and pre-allocated non-overlapping answers',
  },
  studio_plan_rebuild: { ru: '🔄 Пересобрать план по фактам', en: '🔄 Rebuild plan from facts' },
  studio_facts_label: { ru: '📄 Собранные верифицированные факты (с источниками)', en: '📄 Collected verified facts (with sources)' },
  studio_refine_title: { ru: '🤖 Доработка фактов через ИИ', en: '🤖 Refine facts with AI' },
  studio_refine_desc: {
    ru: 'Напишите что добавить, убрать или исправить в базе фактов, либо вставьте ссылки на статьи/фэндомы. После уточнения фактов можно нажать «Пересобрать план».',
    en: 'Describe what to add, remove, or fix in the fact sheet, or paste links to articles. Then click "Rebuild plan from facts".',
  },
  studio_refine_label: { ru: 'Ваши правки / ссылки на источники:', en: 'Your edits / source links:' },
  studio_refine_placeholder: {
    ru: 'Например: Убери детали про детство. Добавь про последние альбомы.\nhttps://ru.wikipedia.org/wiki/...',
    en: 'e.g. Skip childhood details. Add recent albums.\nhttps://en.wikipedia.org/wiki/...',
  },
  studio_refine_btn: { ru: '🔄 Уточнить факты через AI', en: '🔄 Refine facts via AI' },

  // AI Creator Studio — Card Edit Modal
  studio_card_modal_title: { ru: '📝 Редактировать вопрос', en: '📝 Edit question' },
  studio_card_type_label: { ru: 'Тип вопроса:', en: 'Question type:' },
  studio_card_type_text: { ru: 'Текст (Обычный)', en: 'Text (Standard)' },
  studio_card_type_image: { ru: 'Изображение / Картина', en: 'Image / Picture' },
  studio_card_type_audio: { ru: 'Аудио / Песня', en: 'Audio / Song' },
  studio_card_type_video: { ru: 'Видео / Фильм', en: 'Video / Clip' },
  studio_card_type_select: { ru: 'Тест (Выбор вариантов)', en: 'Multiple choice' },
  studio_card_type_mashup: { ru: 'Мэшап (Аудио + 2 обложки)', en: 'Mashup (Audio + 2 covers)' },
  studio_card_mashup_placeholder: {
    ru: 'Для мэшапа текст необязателен — используются аудио и обложки из исходного пака',
    en: 'Optional for mashup — uses audio and cover images from the source pack',
  },
  studio_card_special_label: { ru: 'Спец. тип (Вопросы-сюрпризы):', en: 'Special type:' },
  studio_card_special_none: { ru: 'Обычный вопрос', en: 'Regular question' },
  studio_card_special_cat: { ru: 'Кот в мешке 🐱', en: 'Cat in a Bag 🐱' },
  studio_card_special_auction: { ru: 'Своя игра (Аукцион) 🔨', en: 'Auction 🔨' },
  studio_card_special_secret: { ru: 'Секретный вопрос 🎁', en: 'Secret question 🎁' },
  studio_card_special_bet: { ru: 'Вопрос со ставкой 💰', en: 'Wager question 💰' },
  studio_card_score_label: { ru: 'Стоимость (Баллы):', en: 'Score (Points):' },
  studio_card_question_label: { ru: 'Вопрос:', en: 'Question:' },
  studio_card_answer_label: { ru: 'Ответ:', en: 'Answer:' },
  studio_card_options_label: {
    ru: 'Варианты ответа (Один в строке, пример: a: Вариант):',
    en: 'Answer options (one per line, e.g. a: Option):',
  },
  studio_card_options_placeholder: { ru: 'a: Вариант A\nb: Вариант B\nc: Вариант C', en: 'a: Option A\nb: Option B\nc: Option C' },
  studio_card_options_default: { ru: 'Вариант A\nВариант B\nВариант C', en: 'Option A\nOption B\nOption C' },
  studio_card_q_media_title: { ru: '🎬 Медиа вопроса', en: '🎬 Question media' },
  studio_card_q_url_label: { ru: 'URL (YouTube / изображение / прямая ссылка):', en: 'URL (YouTube / image / direct link):' },
  studio_card_q_url_placeholder: { ru: 'https://youtube.com/... или image.jpg', en: 'https://youtube.com/... or image.jpg' },
  studio_card_attach_q_file: { ru: '📁 Прикрепить файл', en: '📁 Attach file' },
  studio_card_pick_from_folder: { ru: 'Или выбрать из загруженной папки:', en: 'Or pick from attached folder:' },
  studio_card_folder_none: { ru: '— не выбрано —', en: '— none selected —' },
  studio_card_a_media_title: { ru: '🎯 Медиа ответа', en: '🎯 Answer media' },
  studio_card_a_media_hint: { ru: '(картинка-отгадка, аудио, видео)', en: '(reveal image, audio, video)' },
  studio_card_a_url_label: { ru: 'URL (прямая ссылка на медиафайл ответа):', en: 'URL (direct link to answer media):' },
  studio_card_a_url_placeholder: { ru: 'https://... или answer_image.png', en: 'https://... or answer_image.png' },
  studio_card_attach_a_file: { ru: '📁 Прикрепить файл ответа', en: '📁 Attach answer file' },
  studio_card_preview_title: { ru: '🖼 Предпросмотр Медиа', en: '🖼 Media preview' },
  studio_card_preview_q: { ru: 'Медиа вопроса:', en: 'Question media:' },
  studio_card_preview_a: { ru: 'Медиа ответа:', en: 'Answer media:' },
  studio_card_factcheck: { ru: '🔎 Фактчек', en: '🔎 Fact-check' },
  studio_card_factcheck_disabled_title: { ru: 'Для проверки выберите модель', en: 'Select a model to run fact-check' },
  studio_card_save: { ru: 'Сохранить', en: 'Save' },
  studio_card_copilot_regen: { ru: '🤖 AI Copilot (Перегенерировать)', en: '🤖 AI Copilot (Regenerate)' },
  studio_factcheck_searching: { ru: '🔍 Ищу факты...', en: '🔍 Checking facts...' },
  studio_factcheck_unverified: {
    ru: 'Не проверено. Недостаточно данных. Проверьте источники и подключение к сети.',
    en: 'Unverified. Insufficient evidence. Check sources and network connection.',
  },
  studio_factcheck_confirmed: { ru: '✅ Подтверждено по источнику', en: '✅ Confirmed by source' },
  studio_factcheck_conflict: { ru: '⚠️ Есть противоречие с источником.', en: '⚠️ Conflicts with source.' },
  studio_factcheck_quote: { ru: 'Цитата:', en: 'Quote:' },
  studio_factcheck_suggested: { ru: 'Предлагаемый ответ:', en: 'Suggested answer:' },
  studio_factcheck_apply: { ru: '✅ Применить исправление', en: '✅ Apply fix' },
  studio_factcheck_applied: { ru: '✅ Исправление применено.', en: '✅ Fix applied.' },
  studio_factcheck_error: { ru: '❌ Ошибка проверки:', en: '❌ Fact-check error:' },
  studio_unknown_error: { ru: 'Неизвестная ошибка', en: 'Unknown error' },
  studio_remove: { ru: 'Убрать', en: 'Remove' },
  studio_delete: { ru: 'Удалить', en: 'Delete' },
};

let currentLanguage: Language = (localStorage.getItem('game_language') as Language) || 'ru';

export function getLanguage(): Language {
  return currentLanguage;
}

export function setLanguage(lang: Language): void {
  currentLanguage = lang;
  localStorage.setItem('game_language', lang);
  // updateAllTranslations() will be called by the caller if needed
  // to avoid double updates
}

export function t(key: string): string {
  const translation = translations[key];
  if (!translation) {
    console.warn(`Translation missing for key: ${key}`);
    return key;
  }
  return translation[currentLanguage] || translation.ru;
}

export function updateAllTranslations(): void {
  document.querySelectorAll('[data-i18n]').forEach((element) => {
    const key = element.getAttribute('data-i18n');
    if (key) {
      const translation = t(key);
      if (element instanceof HTMLInputElement && element.type === 'button') {
        element.value = translation;
      } else {
        element.textContent = translation;
      }
    }
  });

  // Update placeholders (input & textarea)
  document.querySelectorAll('[data-i18n-placeholder]').forEach((element) => {
    const key = element.getAttribute('data-i18n-placeholder');
    if (key && (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)) {
      element.placeholder = t(key);
    }
  });

  // Update titles
  document.querySelectorAll('[data-i18n-title]').forEach((element) => {
    const key = element.getAttribute('data-i18n-title');
    if (key) {
      element.setAttribute('title', t(key));
    }
  });

  // Update aria-labels
  document.querySelectorAll('[data-i18n-aria-label]').forEach((element) => {
    const key = element.getAttribute('data-i18n-aria-label');
    if (key) {
      element.setAttribute('aria-label', t(key));
    }
  });
}

// Initialize on load
if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', () => {
    updateAllTranslations();
  });
}
