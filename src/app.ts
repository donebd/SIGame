/**
 * Main Application Entry Point
 * Orchestrates all components and services
 */

import './styles.css';
import './results.css';
import QRCode from 'qrcode';
import { GameStateManager } from './state/GameState';
import { StorageService } from './services/StorageService';
import { SyncService } from './services/SyncService';
import { FileService } from './services/FileService';
import { SiqService } from './services/SiqService';
import { AudioController } from './media/AudioController';
import { VideoController } from './media/VideoController';
import { GameController } from './services/GameController';
import { AdminUI } from './ui/AdminUI';
import { FinalRoundView } from './ui/FinalRoundView';
import { TVScreen } from './ui/TVScreen';
import { GameState, Question, FileStorage, RoundData, SerializedGameState, BroadcastMessage, GameAction } from './types/index';
import { fileToBase64, getSpecialTypeName } from './utils/helpers';
import { setLanguage, getLanguage, t, updateAllTranslations } from './utils/i18n';
import { loadDraft, saveDraft } from './services/CreatorDraftStore';
import { demoPack } from './services/ai/DemoPack';
import { validatePack } from './services/ai/PackValidation';
import { AiGeneratorService } from './services/AiGeneratorService';
import type { GeneratedPack, DraftRound, DraftTheme, DraftQuestion, ReviewReport } from './services/ai/types';
import { FactVerifier } from './services/ai/FactVerifier';
import { ResultCache } from './services/ai/tools/ResultCache';
import { WikipediaTool } from './services/ai/tools/WikipediaTool';
import { applyDraftQuestionMedia, getGeneratedRoundType } from './services/CreatorPackCompiler';
import { escapeHtml } from './utils/html';
import { WebSearchTool } from './services/ai/tools/WebSearchTool';
import { createProvider } from './services/ai/providers';

const aiGeneratorService = new AiGeneratorService();

// AI Creator Studio state
let creatorPack: GeneratedPack | null = null;
const modalObjectUrls = new Set<string>();
let lastReviewReport: ReviewReport | null = null;
let creatorFiles: File[] = [];
let _pendingGenConfig: any = null;
let activeRoundIndex = 0;
let editingQuestion: DraftQuestion | undefined;
let loadingDraft = false;
let editingRoundIndex = -1;
let editingThemeIndex = -1;
let editingQuestionIndex = -1;
let isStudioListenersSetup = false;

// Initialize services
const stateManager = new GameStateManager();
const storageService = new StorageService();
const syncService = new SyncService();
const fileService = new FileService();
const siqService = new SiqService();
// Initialize GameController early
const gameController = new GameController(
  stateManager,
  syncService,
  storageService,
  fileService,
  siqService,
  null,
  null
);

// Flag to prevent double processing of folder load
let isFolderLoading = false;

// Check if this is TV screen
const params = new URLSearchParams(window.location.search);
const isGameScreen = params.get('screen') === 'game';

// Initialize UI
let adminUI: AdminUI | null = null;
let finalRoundView: FinalRoundView | null = null;
let tvScreen: TVScreen | null = null;
let audioController: AudioController | null = null;
let videoController: VideoController | null = null;
// fileStorage moved to FileService

// Active round data cache for syncing with newly opened/reloaded TV screens
let currentActiveRoundData: RoundData | null = null;

// Initialize based on screen type
if (isGameScreen) {
  initTVScreen();
} else {
  initAdminScreen();
}

/**
 * Initialize Admin Screen
 */
function initAdminScreen(): void {
  // Init controllers first
  const audioElement = document.getElementById('master-audio') as HTMLAudioElement;
  const videoElement = document.getElementById('master-video') as HTMLVideoElement;
  const videoDisplay = document.getElementById('master-video-display') as HTMLVideoElement;

  if (audioElement) {
    audioController = new AudioController(audioElement);
    gameController.setAudioController(audioController);
  }

  if (videoDisplay) {
    videoController = new VideoController(videoDisplay);
    gameController.setVideoController(videoController);
    gameController.registerSelectQuestionCallback(selectQuestion);
    gameController.registerOpenSpecialCallback(openSpecialQuestion);
  }

  adminUI = new AdminUI('admin-ui', gameController);
  adminUI.show();

  // Subscribe to state changes to update UI
  stateManager.subscribe(() => {
    renderAdminUI();
  });

  // Init Final Round View
  const gridView = document.getElementById('grid-view');
  if (gridView && gridView.parentNode) {
    const finalContainer = document.createElement('div');
    finalContainer.id = 'final-round-container';
    finalContainer.classList.add('hidden');
    gridView.parentNode.insertBefore(finalContainer, gridView.nextSibling);

    finalRoundView = new FinalRoundView(
      finalContainer,
      handleBanTheme,
      handlePlayFinalQuestion
    );
  }

  // Controllers initialized above

  // Load saved state
  const savedPlayers = storageService.loadPlayers();
  if (savedPlayers.length > 0) {
    stateManager.setPlayers(savedPlayers);
  } else {
    stateManager.addPlayer('Игрок 1');
  }

  // Setup event listeners
  setupAdminEventListeners();

  // Setup sync service
  syncService.onMessage((message) => {
    if (message && message.type === 'REQUEST_SYNC') {
      syncService.syncState(stateManager.getState());
      if (currentActiveRoundData) {
        syncService.sendRoundData(currentActiveRoundData);
      }
    }

    // Handle remote control actions
    if (message && message.type === 'GAME_ACTION' && message.action) {
      gameController.dispatch(message.action as GameAction);
    }

    if (message && message.type === 'TOGGLE_FULLSCREEN') {
      syncService.sendToggleFullscreen();
    }
  });

  // Auto-save interval
  setInterval(() => {
    const state = stateManager.getState();
    if (Object.keys(state.rounds).length > 0) {
      storageService.saveGameState(state);
    }
  }, 30000);

  // Initialize i18n
  updateAllTranslations();

  // Load saved game state
  const savedState = storageService.loadGameState();
  if (savedState) {
    const loadText = getLanguage() === 'ru'
      ? `Загрузить сохранение от ${new Date(savedState.serializedAt).toLocaleString()}?`
      : `Load save from ${new Date(savedState.serializedAt).toLocaleString()}?`;
    if (confirm(loadText)) {
      loadGameState(savedState);
    }
  }

  // Setup global handlers for inline event handlers in AdminUI
  (window as any).adminUIHandlers = {
    onNameChange: (id: number, name: string) => {
      stateManager.updatePlayerName(id, name);
      renderAdminUI();
      syncService.syncState(stateManager.getState());
    },
    onScoreChange: (id: number, score: number) => {
      stateManager.updatePlayerScore(id, score);
      syncService.syncState(stateManager.getState());
    },
    onRemove: (id: number) => {
      if (stateManager.removePlayer(id)) {
        renderAdminUI();
        syncService.syncState(stateManager.getState());
      }
    },
    onQuestionClick: (id: string) => {
      selectQuestion(id);
    },
    onRoundChange: (roundName: string) => {
      stateManager.setCurrentRoundName(roundName);
      stateManager.setMode('GRID');
      const gridView = document.getElementById('grid-view');
      const roundControl = document.getElementById('round-control');
      if (gridView) gridView.classList.remove('hidden');
      if (roundControl) roundControl.classList.add('hidden');
      renderAdminUI();
      syncService.syncState(stateManager.getState());
    },
  };

  renderAdminUI();
}

/**
 * Initialize TV Screen
 */
function initTVScreen(): void {
  tvScreen = new TVScreen();
  tvScreen.show();

  const adminUIElement = document.getElementById('admin-ui');
  if (adminUIElement) {
    adminUIElement.style.display = 'none';
  }

  // Initialize TV video
  const tvVideo = document.getElementById('tv-video-player') as HTMLVideoElement;
  if (tvVideo) {
    tvVideo.ontimeupdate = () => {
      updateTVVideoProgressUI(tvVideo.currentTime, tvVideo.duration || 0);
    };

    window.addEventListener('message', (event) => {
      const ytIframe = document.getElementById('tv-youtube-iframe') as HTMLIFrameElement | null;
      if (!ytIframe || ytIframe.classList.contains('hidden') || event.source !== ytIframe.contentWindow) return;
      if (typeof event.data !== 'string') return;
      try {
        const data = JSON.parse(event.data);
        if (data.event === 'infoDelivery' && data.info) {
          if (typeof data.info.duration === 'number' && data.info.duration > 0) {
            tvYtDuration = data.info.duration;
          }
          if (typeof data.info.currentTime === 'number') {
            tvYtCurrentTime = data.info.currentTime;
            updateTVVideoProgressUI(tvYtCurrentTime, tvYtDuration);
          }
        }
      } catch {
        // Ignore non-JSON messages
      }
    });

    // Setup fullscreen button
    const fsBtn = document.getElementById('tv-video-fullscreen');
    if (fsBtn) {
      fsBtn.onclick = () => {
        const videoContainer = document.querySelector('#tv-video-content .video-player') as HTMLElement;
        if (!videoContainer) return;

        // Toggle CSS pseudo-fullscreen on body
        document.body.classList.toggle('tv-is-fullscreen');

        const isFullscreen = document.body.classList.contains('tv-is-fullscreen');
        fsBtn.textContent = isFullscreen ? '✖' : '⛶';
        fsBtn.title = isFullscreen ? 'Выйти из полноэкранного режима' : 'На весь экран';

        if (isFullscreen) {
          tvVideo.style.maxHeight = '100%';
        } else {
          tvVideo.style.maxHeight = '60vh';
        }
      };
    }
  }

  // Setup sync service for TV
  syncService.onMessage((message) => {
    // Handle TV screen messages
    handleTVMessage(message);
  });

  // Initialize animations
  initTVAnimations();

  // Store state in window for reference
  (window as Window & { currentGameState?: GameState; roundData?: Record<string, unknown> }).currentGameState = undefined;
  (window as Window & { currentGameState?: GameState; roundData?: Record<string, unknown> }).roundData = undefined;

  // Request initial sync after a short delay to ensure admin screen is ready
  setTimeout(() => {
    // Request initial state sync
    syncService.requestSync();
  }, 500);
}

/**
 * Setup admin event listeners
 */
function setupAdminEventListeners(): void {
  // Open Creator Studio Sidebar trigger
  document.getElementById('open-creator-btn')?.addEventListener('click', openCreatorStudio);

  // Handle .siq input
  document.getElementById('siq-input')?.addEventListener('change', handleSiqLoad);

  // File input
  const folderInput = document.getElementById('folder-input') as HTMLInputElement;
  const folderLabel = document.querySelector('label[for="folder-input"]');
  if (folderInput) {
    // Remove any existing listeners to prevent duplicates
    const newInput = folderInput.cloneNode(true) as HTMLInputElement;
    folderInput.parentNode?.replaceChild(newInput, folderInput);

    // Add event listener to the new input (only once)
    newInput.addEventListener('change', handleFolderLoad, { once: false });

    // Update label click to trigger file input
    if (folderLabel) {
      // Remove existing listeners
      const newLabel = folderLabel.cloneNode(true) as HTMLLabelElement;
      folderLabel.parentNode?.replaceChild(newLabel, folderLabel);

      newLabel.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        newInput.click();
      });
    }
  }

  // Buttons
  document.getElementById('add-player-btn')?.addEventListener('click', () => {
    stateManager.addPlayer();
    renderAdminUI();
    syncService.syncState(stateManager.getState());
  });

  document.getElementById('save-btn')?.addEventListener('click', () => {
    storageService.saveGameState(stateManager.getState());
  });

  // Show results button
  document.getElementById('open-results-btn')?.addEventListener('click', () => {
    stateManager.setMode('RESULTS');

    // Switch UI
    const gridView = document.getElementById('grid-view');
    const roundControl = document.getElementById('round-control');
    const finalContainer = document.getElementById('final-round-container');
    const resultsView = document.getElementById('admin-results-view');

    if (gridView) gridView.classList.add('hidden');
    if (roundControl) roundControl.classList.add('hidden');
    if (finalContainer) finalContainer?.classList.add('hidden');
    if (resultsView) resultsView.classList.remove('hidden');

    syncService.syncState(stateManager.getState());
    storageService.saveGameState(stateManager.getState());
  });

  // Back to game button (from results)
  document.getElementById('back-to-game-btn')?.addEventListener('click', () => {
    stateManager.setMode('GRID');
    renderAdminUI();
    syncService.syncState(stateManager.getState());
    storageService.saveGameState(stateManager.getState());
  });

  document.getElementById('load-btn')?.addEventListener('click', () => {
    const saved = storageService.loadGameState();
    if (saved) {
      loadGameState(saved).catch((error) => {
        console.error('Ошибка загрузки состояния:', error);
      });
    }
  });

  // Export Folder (ZIP) button
  document.getElementById('export-folder-btn')?.addEventListener('click', async () => {
    const exportStatus = document.getElementById('export-status');
    const state = stateManager.getState();
    
    // Flatten all questions across all rounds
    const questionsList: Question[] = [];
    Object.values(state.rounds).forEach(list => questionsList.push(...list));
    
    if (questionsList.length === 0) return;
    
    try {
      if (exportStatus) {
        exportStatus.textContent = t('exporting');
        exportStatus.style.color = '#03dac6';
      }
      
      const fileStorage = fileService.getFileStorage();
      const packageName = state.packageName || state.loadedFolder || 'SIGame Package';
      const zipBlob = await siqService.exportToFolderZip(questionsList, fileStorage, packageName, state.roundTypes);
      
      // Trigger download
      const url = URL.createObjectURL(zipBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${packageName.replace(/[\\/:*?"<>|]/g, '_')}_folder.zip`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      
      if (exportStatus) {
        exportStatus.textContent = t('export_success');
        exportStatus.style.color = '#03dac6';
        setTimeout(() => { exportStatus.textContent = ''; }, 3000);
      }
    } catch (err) {
      console.error('Failed to export folder ZIP:', err);
      if (exportStatus) {
        exportStatus.textContent = t('error');
        exportStatus.style.color = 'var(--error)';
      }
    }
  });

  // Export .siq package button
  document.getElementById('export-siq-btn')?.addEventListener('click', async () => {
    const exportStatus = document.getElementById('export-status');
    const state = stateManager.getState();
    
    const questionsList: Question[] = [];
    Object.values(state.rounds).forEach(list => questionsList.push(...list));
    
    if (questionsList.length === 0) return;
    
    try {
      if (exportStatus) {
        exportStatus.textContent = t('exporting');
        exportStatus.style.color = '#03dac6';
      }
      
      const fileStorage = fileService.getFileStorage();
      const packageName = state.packageName || state.loadedFolder || 'SIGame Package';
      const roundTypes = state.roundTypes || {};
      const siqBlob = await siqService.buildSiq(questionsList, fileStorage, packageName, roundTypes);
      
      // Trigger download
      const url = URL.createObjectURL(siqBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${packageName.replace(/[\\/:*?"<>|]/g, '_')}.siq`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      
      if (exportStatus) {
        exportStatus.textContent = t('export_success');
        exportStatus.style.color = '#03dac6';
        setTimeout(() => { exportStatus.textContent = ''; }, 3000);
      }
    } catch (err) {
      console.error('Failed to export .siq:', err);
      if (exportStatus) {
        exportStatus.textContent = t('error');
        exportStatus.style.color = 'var(--error)';
      }
    }
  });

  // Remote Control
  document.getElementById('remote-control-btn')?.addEventListener('click', async () => {
    const modal = document.getElementById('remote-modal');
    const canvas = document.getElementById('qrcode-canvas') as HTMLCanvasElement;
    const peerIdDisplay = document.getElementById('peer-id-display');

    if (modal && canvas) {
      modal.classList.remove('hidden');

      try {
        const peerId = await syncService.initPeerSync();

        if (peerIdDisplay) {
          peerIdDisplay.textContent = `ID: ${peerId}`;
        }

        // Generate URL for mobile client (automatically replace localhost with real LAN IP if available)
        let origin = window.location.origin;
        if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
          try {
            const ipRes = await fetch('/api/local-ip');
            if (ipRes.ok) {
              const ipData = await ipRes.json();
              if (ipData?.ip && ipData.ip !== 'localhost') {
                origin = `${window.location.protocol}//${ipData.ip}:${window.location.port}`;
              }
            }
          } catch { /* ignore */ }
        }
        const url = `${origin}/mobile.html?host=${peerId}`;

        await QRCode.toCanvas(canvas, url, { width: 256, margin: 2 });
      } catch (error) {
        console.error('Error initializing remote control:', error);
        alert(t('error') + ': ' + error);
      }
    }
  });

  document.getElementById('close-remote-modal')?.addEventListener('click', () => {
    document.getElementById('remote-modal')?.classList.add('hidden');
  });

  // Language toggle
  const updateLangButton = () => {
    const currentLang = getLanguage();
    const langToggle = document.getElementById('lang-toggle');
    if (langToggle) {
      const span = langToggle.querySelector('span');
      if (span) {
        // Show the language we can switch TO, not the current one
        span.textContent = currentLang === 'ru' ? t('lang_switch_to_en') : t('lang_switch_to_ru');
      }
    }
    const studioLangBtn = document.getElementById('studio-ui-lang-btn');
    if (studioLangBtn) {
      studioLangBtn.textContent = currentLang === 'ru' ? t('studio_lang_btn_to_en') : t('studio_lang_btn_to_ru');
    }
  };

  const toggleAppLanguage = () => {
    const newLang = getLanguage() === 'ru' ? 'en' : 'ru';
    setLanguage(newLang);
    updateAllTranslations();
    updateLangButton();

    // Update snow toggle button text manually (it's dynamic based on state)
    const snowToggle = document.getElementById('snow-toggle');
    if (snowToggle) {
      const isSnowEnabled = localStorage.getItem('lotto_snow_enabled') === 'true';
      const span = snowToggle.querySelector('span');
      if (span) {
        span.textContent = isSnowEnabled ? t('snow') : t('snow_off');
      } else {
        snowToggle.textContent = isSnowEnabled ? t('snow') : t('snow_off');
      }
    }

    renderAdminUI();
    refreshStudioTranslations();
  };

  document.getElementById('lang-toggle')?.addEventListener('click', toggleAppLanguage);
  document.getElementById('studio-ui-lang-btn')?.addEventListener('click', toggleAppLanguage);

  // Initialize lang button text after DOM is ready
  setTimeout(() => {
    updateLangButton();
  }, 100);

  document.getElementById('reset-btn')?.addEventListener('click', () => {
    if (confirm(t('reset_confirm'))) {
      storageService.clearAll();
      location.reload();
    }
  });

  // TV modal buttons
  document.getElementById('open-tv-btn')?.addEventListener('click', () => {
    const modal = document.getElementById('tv-modal');
    if (modal) {
      modal.classList.remove('hidden');
    }
  });

  document.getElementById('close-tv-modal')?.addEventListener('click', () => {
    const modal = document.getElementById('tv-modal');
    if (modal) {
      modal.classList.add('hidden');
    }
  });

  document.getElementById('open-new-tab')?.addEventListener('click', () => {
    window.open(`${window.location.pathname}?screen=game`, '_blank');
    const modal = document.getElementById('tv-modal');
    if (modal) {
      modal.classList.add('hidden');
    }
  });

  document.getElementById('open-popup')?.addEventListener('click', () => {
    const width = 1920;
    const height = 1080;
    const left = (screen.width - width) / 2;
    const top = (screen.height - height) / 2;
    window.open(
      `${window.location.pathname}?screen=game`,
      'TVScreen',
      `width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=no`
    );
    const modal = document.getElementById('tv-modal');
    if (modal) {
      modal.classList.add('hidden');
    }
  });

  document.getElementById('open-same')?.addEventListener('click', () => {
    window.location.href = `${window.location.pathname}?screen=game`;
  });

  // Snow toggle
  let snowEnabled = storageService.loadSnowEnabled();
  const snowToggle = document.getElementById('snow-toggle');
  if (snowToggle) {
    const updateSnowText = () => {
      const span = snowToggle.querySelector('span');
      if (span) {
        span.textContent = snowEnabled ? t('snow') : t('snow_off');
      } else {
        snowToggle.textContent = snowEnabled ? t('snow') : t('snow_off');
      }
    };
    updateSnowText();
    snowToggle.addEventListener('click', () => {
      snowEnabled = !snowEnabled;
      storageService.saveSnowEnabled(snowEnabled);
      updateSnowText();
      syncService.toggleSnow(snowEnabled);
    });
  }

  // Back to grid
  document.getElementById('back-to-grid-btn')?.addEventListener('click', () => {
    // Stop audio and video
    if (audioController) {
      audioController.pause();
    }
    if (videoController) {
      videoController.pause();
    }

    // Reset state
    stateManager.setPlaying(false);
    stateManager.setVideoPlaying(false);
    stateManager.setMode('GRID');
    stateManager.setCurrentQuestion(null);
    stateManager.setVisibility({ music: false, text: false, question: false, answer: false });
    currentActiveRoundData = null;

    // Update UI
    const gridView = document.getElementById('grid-view');
    const roundControl = document.getElementById('round-control');
    if (gridView) gridView.classList.remove('hidden');
    if (roundControl) roundControl.classList.add('hidden');

    renderAdminUI();
    syncService.syncState(stateManager.getState());
    storageService.saveGameState(stateManager.getState());
  });

  // Played status checkbox
  const playedCheckbox = document.getElementById('played-status-checkbox') as HTMLInputElement;
  if (playedCheckbox) {
    playedCheckbox.addEventListener('change', (e) => {
      const questionId = stateManager.getState().currentQuestionId;
      if (questionId) {
        stateManager.markQuestionPlayed(questionId, (e.target as HTMLInputElement).checked);
        syncService.syncState(stateManager.getState());
        storageService.saveGameState(stateManager.getState());
      }
    });
  }

  // Audio controls
  setupAudioControls();

  // Video controls
  setupVideoControls();

  // Question controls
  setupQuestionControls();

  // Award buttons
  setupAwardButtons();
}

/**
 * Setup audio controls
 */
function setupAudioControls(): void {
  const playBtn = document.getElementById('play-btn');
  if (playBtn && audioController) {
    playBtn.addEventListener('click', () => {
      gameController.dispatch({ type: 'TOGGLE_AUDIO' });
      updatePlayButtonText();
    });
  }

  const seekBar = document.getElementById('seek-bar') as HTMLInputElement;
  if (seekBar && audioController) {
    seekBar.addEventListener('input', (e) => {
      audioController!.seek(parseFloat((e.target as HTMLInputElement).value));
    });

    // Update seek bar on time update
    if (audioController) {
      audioController.setOnTimeUpdate((currentTime, duration) => {
        seekBar.max = duration.toString();
        seekBar.value = currentTime.toString();
        const currentEl = document.getElementById('time-current');
        const totalEl = document.getElementById('time-total');
        if (currentEl) currentEl.textContent = audioController!.getFormattedCurrentTime();
        if (totalEl) totalEl.textContent = audioController!.getFormattedDuration();
      });
    }
  }

  const volumeSlider = document.getElementById('volume-slider') as HTMLInputElement;
  if (volumeSlider && audioController) {
    volumeSlider.addEventListener('input', (e) => {
      audioController!.setVolume(parseFloat((e.target as HTMLInputElement).value));
    });
  }
}

/**
 * Setup video controls
 */
function setupVideoControls(): void {
  const videoPlayBtn = document.getElementById('video-play-btn-small');
  if (videoPlayBtn && videoController) {
    videoPlayBtn.addEventListener('click', () => {
      gameController.dispatch({ type: 'TOGGLE_VIDEO' });
      updateVideoPlayButtonText();
    });
  }

  const videoSeekBar = document.getElementById('video-seek-bar') as HTMLInputElement;
  if (videoSeekBar && videoController) {
    videoSeekBar.addEventListener('input', (e) => {
      videoController!.seek(parseFloat((e.target as HTMLInputElement).value));
      syncService.syncVideo({
        event: 'seek',
        currentTime: videoController!.getCurrentTime(),
        isPlaying: videoController!.isPlaying(),
        playbackRate: 1,
        volume: videoController!.getVolume(),
        duration: videoController!.getDuration(),
      });
    });

    if (videoController) {
      videoController.setOnTimeUpdate((currentTime, duration) => {
        videoSeekBar.max = (duration || 100).toString();
        videoSeekBar.value = currentTime.toString();
        const currentEl = document.getElementById('video-time-current');
        const totalEl = document.getElementById('video-time-total');
        if (currentEl) currentEl.textContent = videoController!.getFormattedCurrentTime();
        if (totalEl) totalEl.textContent = videoController!.getFormattedDuration();
        syncService.syncVideo({
          event: 'timeupdate',
          currentTime,
          duration,
          isPlaying: videoController!.isPlaying(),
          playbackRate: 1,
          volume: videoController!.getVolume(),
        });
      });

      videoController.setOnPlay(() => {
        if (!stateManager.getState().isVideoPlaying) {
          stateManager.setVideoPlaying(true);
          syncService.sendMediaAction('play');
          syncService.syncState(stateManager.getState());
        }
        syncService.syncVideo({
          event: 'play',
          currentTime: videoController!.getCurrentTime(),
          duration: videoController!.getDuration(),
          isPlaying: true,
          playbackRate: 1,
          volume: videoController!.getVolume(),
        });
        updateVideoPlayButtonText();
      });

      videoController.setOnPause(() => {
        if (stateManager.getState().isVideoPlaying) {
          stateManager.setVideoPlaying(false);
          syncService.sendMediaAction('pause');
          syncService.syncState(stateManager.getState());
        }
        syncService.syncVideo({
          event: 'pause',
          currentTime: videoController!.getCurrentTime(),
          duration: videoController!.getDuration(),
          isPlaying: false,
          playbackRate: 1,
          volume: videoController!.getVolume(),
        });
        updateVideoPlayButtonText();
      });

      videoController.setOnSeek((currentTime, isPlaying) => {
        syncService.syncVideo({
          event: 'seek',
          currentTime,
          duration: videoController!.getDuration(),
          isPlaying,
          playbackRate: 1,
          volume: videoController!.getVolume(),
        });
      });
    }
  }

  // Video seek buttons
  document.getElementById('video-seek-back-30')?.addEventListener('click', () => {
    if (videoController) {
      videoController.seekRelative(-30);
      syncService.syncVideo({
        event: 'seek',
        currentTime: videoController.getCurrentTime(),
        isPlaying: videoController.isPlaying(),
        playbackRate: 1,
        volume: videoController.getVolume(),
        duration: videoController.getDuration(),
      });
    }
  });

  document.getElementById('video-seek-back-10')?.addEventListener('click', () => {
    if (videoController) {
      videoController.seekRelative(-10);
      syncService.syncVideo({
        event: 'seek',
        currentTime: videoController.getCurrentTime(),
        isPlaying: videoController.isPlaying(),
        playbackRate: 1,
        volume: videoController.getVolume(),
        duration: videoController.getDuration(),
      });
    }
  });

  // Fullscreen toggle via SyncService
  document.getElementById('admin-video-fullscreen-btn')?.addEventListener('click', () => {
    syncService.sendToggleFullscreen();
  });

  document.getElementById('video-seek-forward-10')?.addEventListener('click', () => {
    if (videoController) {
      videoController.seekRelative(10);
      syncService.syncVideo({
        event: 'seek',
        currentTime: videoController.getCurrentTime(),
        isPlaying: videoController.isPlaying(),
        playbackRate: 1,
        volume: videoController.getVolume(),
        duration: videoController.getDuration(),
      });
    }
  });

  document.getElementById('video-seek-forward-30')?.addEventListener('click', () => {
    if (videoController) {
      videoController.seekRelative(30);
      syncService.syncVideo({
        event: 'seek',
        currentTime: videoController.getCurrentTime(),
        isPlaying: videoController.isPlaying(),
        playbackRate: 1,
        volume: videoController.getVolume(),
        duration: videoController.getDuration(),
      });
    }
  });
}

/**
 * Setup question controls
 */
function setupQuestionControls(): void {
  // Reveal music button
  document.getElementById('reveal-music-btn')?.addEventListener('click', () => {
    const question = stateManager.getCurrentQuestion();
    if (!question || question.type !== 'mashup') return;

    if (!stateManager.getState().visible.music) {
      gameController.dispatch({ type: 'REVEAL_MEDIA', payload: 'music' });
    }

    // Show image in admin panel
    if (question.previewMusic) {
      const img = document.getElementById('admin-img-music') as HTMLImageElement;
      if (img) {
        img.src = question.previewMusic;
        img.style.display = 'block';
      }
    }
  });

  // Reveal text button
  document.getElementById('reveal-text-btn')?.addEventListener('click', () => {
    const question = stateManager.getCurrentQuestion();
    if (!question || question.type !== 'mashup') return;

    if (!stateManager.getState().visible.text) {
      gameController.dispatch({ type: 'REVEAL_MEDIA', payload: 'text' });
    }

    // Show image in admin panel
    if (question.previewText) {
      const img = document.getElementById('admin-img-text') as HTMLImageElement;
      if (img) {
        img.src = question.previewText;
        img.style.display = 'block';
      }
    }
  });

  // Show question button
  document.getElementById('show-question-btn')?.addEventListener('click', () => {
    const question = stateManager.getCurrentQuestion();
    if (!question || question.type === 'mashup') return;

    // Switch to question view (hide answer)
    gameController.dispatch({ type: 'REVEAL_MEDIA', payload: 'question' });
  });

  // Show answer button
  document.getElementById('show-answer-btn')?.addEventListener('click', () => {
    const question = stateManager.getCurrentQuestion();

    // Switch to answer view (hide question)
    gameController.dispatch({ type: 'SHOW_ANSWER' });

    // Refresh admin panel with answerVisible=true so video-controls appear if answerVideo exists
    if (question && adminUI) {
      adminUI.updateQuestionPanel(question, true);
    }
  });

  // Confetti button
  document.getElementById('confetti-btn')?.addEventListener('click', () => {
    gameController.dispatch({ type: 'TRIGGER_CONFETTI' });
  });
}

/**
 * Setup award buttons
 */
function setupAwardButtons(): void {
  document.getElementById('award-full-btn')?.addEventListener('click', () => {
    awardPoints('full');
  });

  document.getElementById('award-half-btn')?.addEventListener('click', () => {
    awardPoints('half');
  });

  document.getElementById('award-minus-btn')?.addEventListener('click', () => {
    awardPoints('minus');
  });
}

/**
 * Award points to selected player
 */
function awardPoints(multiplier: 'full' | 'half' | 'minus'): void {
  const winnerSelect = document.getElementById('winner-select') as HTMLSelectElement;
  const questionId = stateManager.getState().currentQuestionId;

  if (!winnerSelect || !questionId) {
    alert('Нет активного вопроса!');
    return;
  }

  const playerIdStr = winnerSelect.value;
  if (!playerIdStr) {
    alert('Выберите игрока!');
    return;
  }

  const playerId = parseFloat(playerIdStr); // Use parseFloat to handle decimal IDs
  if (isNaN(playerId)) {
    alert('Ошибка: неверный ID игрока');
    return;
  }

  const question = stateManager.findQuestion(questionId);
  if (!question) {
    alert('Вопрос не найден!');
    return;
  }

  if (stateManager.awardPoints(playerId, questionId, multiplier)) {
    renderAdminUI();
    syncService.syncState(stateManager.getState());
    storageService.saveGameState(stateManager.getState());
  } else {
    alert(t('award_error'));
  }
}

/**
 * Update play button text
 */
function updatePlayButtonText(): void {
  const playBtn = document.getElementById('play-btn');
  if (playBtn && audioController) {
    playBtn.textContent = audioController.isPlaying() ? '⏸️' : '▶️';
  }
}

/**
 * Update video play button text
 */
function updateVideoPlayButtonText(): void {
  const playBtn = document.getElementById('video-play-btn-small');
  if (playBtn && videoController) {
    playBtn.textContent = videoController.isPlaying() ? '⏸️' : '▶️';
  }
}

/**
 * Handle .siq load
 */
async function handleSiqLoad(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  if (!input.files || input.files.length === 0) return;

  // Prevent double processing
  if (isFolderLoading) {
    input.value = '';
    return;
  }

  isFolderLoading = true;

  // Update status
  const loadStatus = document.getElementById('siq-load-status');

  try {
    if (loadStatus) {
      loadStatus.textContent = t('loading'); // "Загрузка..."
      loadStatus.style.color = '#03dac6';
    }

    const file = input.files[0];
    input.value = ''; // Clear input

    await gameController.loadPack(file);

    // UI Updates are handled by state subscription, except for status text
    renderAdminUI();

    if (loadStatus) {
      const state = gameController['stateManager'].getState(); // accessing private property for quick fix, or use public getter if available. 
      // Actually GameController doesn't expose stateManager.
      // I should use gameController to get info if possible.
      // Or just say "Pack loaded successfully".
      loadStatus.textContent = t('ready');
    }

  } catch (error) {
    console.error('Error loading .siq:', error);
    if (loadStatus) {
      loadStatus.textContent = t('error') + ': ' + (error as Error).message;
      loadStatus.style.color = 'var(--error)';
    }
  } finally {
    isFolderLoading = false;
  }
}

/**
 * Handle folder load
 */
async function handleFolderLoad(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  if (!input.files || input.files.length === 0) return;

  // Prevent double processing
  if (isFolderLoading) {
    input.value = ''; // Clear input but don't process
    return;
  }

  isFolderLoading = true;

  // Update status to loading
  const loadStatus = document.getElementById('load-status');
  if (loadStatus) {
    loadStatus.textContent = t('files_loading');
    loadStatus.style.color = '#03dac6';
  }

  try {
    // Store files before clearing input (to prevent double processing)
    const files = Array.from(input.files);
    // Clear input value immediately to prevent browser from asking again
    // This allows selecting the same folder again without double confirmation
    input.value = '';

    // Save current state before loading folder (players, played questions, etc.)
    const currentState = stateManager.getState();
    const savedPlayers = [...currentState.players];
    const savedRoundsState: { [roundName: string]: { [key: string]: boolean } } = {};

    // Save played status for each question
    for (const roundName in currentState.rounds) {
      savedRoundsState[roundName] = {};
      currentState.rounds[roundName].forEach((q) => {
        // Use category+score+type as key to match questions
        const key = `${q.category}_${q.score}_${q.type}_${q.specialType || ''}`;
        savedRoundsState[roundName][key] = q.played || false;
      });
    }

    const structure = fileService.parseFileStructure(files);
    const { questions, fileStorage: storage, roundTypes } = await fileService.processFiles(structure);

    fileService.setFileStorage(storage);

    // Convert to rounds format
    const rounds: { [key: string]: Question[] } = {};
    const roundNames: string[] = [];

    questions.forEach((q) => {
      if (!rounds[q.round]) {
        rounds[q.round] = [];
        roundNames.push(q.round);
      }
      rounds[q.round].push(q);
    });

    // Restore played status from saved state
    for (const roundName in savedRoundsState) {
      if (rounds[roundName]) {
        const savedRoundState = savedRoundsState[roundName];
        rounds[roundName].forEach((q) => {
          const key = `${q.category}_${q.score}_${q.type}_${q.specialType || ''}`;
          if (savedRoundState[key] !== undefined) {
            q.played = savedRoundState[key];
          }
        });
      }
    }

    // Set package name and root folder name in state manager
    const rootFolderName = files[0]?.webkitRelativePath?.split('/')?.[0] || 'SIGame Package';
    stateManager.setPackageName(rootFolderName);
    stateManager.setLoadedFolder(rootFolderName);

    // Set rounds (this will update state)
    stateManager.setRounds(rounds, roundNames);

    roundNames.forEach(name => stateManager.setRoundType(name, roundTypes[name]));

    // Restore players if they exist
    if (savedPlayers.length > 0) {
      stateManager.setPlayers(savedPlayers);
    }

    // Restore current round if it exists
    if (currentState.currentRoundName && roundNames.includes(currentState.currentRoundName)) {
      stateManager.setCurrentRoundName(currentState.currentRoundName);
    }

    renderAdminUI();
    syncService.syncState(stateManager.getState());
    storageService.saveGameState(stateManager.getState());

    // Update load status with success message
    const loadStatus = document.getElementById('load-status');
    if (loadStatus) {
      const totalQuestions = Object.values(rounds).reduce((sum, round) => sum + round.length, 0);
      const roundsCount = roundNames.length;
      loadStatus.textContent = `${t('files_loaded')}: ${roundsCount} ${t('rounds_count')}, ${totalQuestions} ${t('questions_count')}`;
      loadStatus.style.color = '#03dac6';
      loadStatus.removeAttribute('data-i18n'); // Remove i18n attribute since we set custom text
    }
  } catch (error) {
    // Update status on error
    const loadStatus = document.getElementById('load-status');
    if (loadStatus) {
      loadStatus.textContent = t('file_not_selected');
      loadStatus.style.color = '#888';
      loadStatus.setAttribute('data-i18n', 'file_not_selected');
    }
    console.error('Error loading folder:', error);
  } finally {
    // Reset flag after processing is complete
    isFolderLoading = false;
  }
}

/**
 * Load game state
 */
async function loadGameState(savedState: SerializedGameState): Promise<void> {
  stateManager.updateState({
    rounds: savedState.rounds || {},
    players: savedState.players || [],
    roundNames: savedState.roundNames || Object.keys(savedState.rounds || {}),
    currentRoundName: savedState.currentRoundName || savedState.roundNames?.[0] || 'round1',
    currentRoundId: savedState.currentRoundId || null,
    currentQuestionId: savedState.currentQuestionId || null,
    mode: savedState.mode || 'GRID',
    visible: savedState.visible,
    roundTypes: savedState.roundTypes || {},
    bannedThemes: savedState.bannedThemes || [],
    specialMode: savedState.specialMode || null,
    packageName: savedState.packageName,
    loadedFolder: savedState.loadedFolder || null,
  });
  renderAdminUI();
  syncService.syncState(stateManager.getState());

  // Show warning about needing to load folder
  showStateRestoreWarning();
}

/**
 * Animate round switch with fade out/in and sequential category appearance
 */
function animateRoundSwitch(callback: () => void): void {
  const gridView = document.getElementById('grid-view');
  if (!gridView) {
    callback();
    return;
  }

  // Fade out
  gridView.style.transition = 'opacity 0.3s ease-out';
  gridView.style.opacity = '0';

  setTimeout(() => {
    callback();

    // After callback, fade in and animate categories
    requestAnimationFrame(() => {
      gridView.style.opacity = '1';

      // Animate categories appearing one by one
      const categoryBlocks = gridView.querySelectorAll('.category-block');
      categoryBlocks.forEach((block, index) => {
        const categoryElement = block as HTMLElement;
        categoryElement.style.opacity = '0';
        categoryElement.style.transform = 'translateY(20px)';
        categoryElement.style.transition = 'opacity 0.4s ease-out, transform 0.4s ease-out';

        setTimeout(() => {
          categoryElement.style.opacity = '1';
          categoryElement.style.transform = 'translateY(0)';
        }, index * 100 + 100);
      });
    });
  }, 300);
}

/**
 * Show warning about needing to load folder after state restore
 */
function showStateRestoreWarning(): void {
  const warningDiv = document.createElement('div');
  warningDiv.id = 'state-restore-warning';
  warningDiv.style.cssText = `
    position: fixed;
    top: 20px;
    right: 20px;
    background: linear-gradient(135deg, #ff6b6b 0%, #ee5a6f 100%);
    color: white;
    padding: 20px 25px;
    border-radius: 10px;
    box-shadow: 0 4px 20px rgba(0, 0, 0, 0.3);
    z-index: 10000;
    max-width: 400px;
    animation: slideInRight 0.3s ease-out;
  `;
  warningDiv.innerHTML = `
    <div style="display: flex; align-items: flex-start; gap: 15px;">
      <div style="font-size: 2em; line-height: 1;">⚠️</div>
      <div style="flex: 1;">
        <h3 style="margin: 0 0 10px 0; font-size: 1.1em;">${t('state_restore_warning_title')}</h3>
        <p style="margin: 0 0 15px 0; line-height: 1.5; font-size: 0.95em;">
          ${t('state_restore_warning_text')}
        </p>
        <button class="btn btn-main" style="width: 100%; padding: 8px;" onclick="this.closest('#state-restore-warning')?.remove()">
          ${t('understand')}
        </button>
      </div>
    </div>
  `;

  document.body.appendChild(warningDiv);

  // Auto-remove after 10 seconds
  setTimeout(() => {
    if (warningDiv.parentNode) {
      warningDiv.style.animation = 'slideOutRight 0.3s ease-out';
      setTimeout(() => warningDiv.remove(), 300);
    }
  }, 10000);
}

/**
 * Handle banning a theme in Final Round
 */
function handleBanTheme(theme: string): void {
  const state = stateManager.getState();
  stateManager.banTheme(theme);

  // Update view
  if (finalRoundView) {
    const currentQuestions = stateManager.getCurrentRoundQuestions();
    finalRoundView.render(currentQuestions, stateManager.getState().bannedThemes);
  }

  syncService.syncState(stateManager.getState());
}

/**
 * Handle playing the final question
 */
function handlePlayFinalQuestion(question: Question): void {
  selectQuestion(question.id);
}

/**
 * Render admin UI
 */
function renderAdminUI(): void {
  if (!adminUI) return;

  const state = stateManager.getState();
  const currentRoundQuestions = stateManager.getCurrentRoundQuestions();

  // Update current package name and panel visibility
  const packageNameEl = document.getElementById('game-package-name');
  if (packageNameEl) {
    packageNameEl.textContent = state.packageName || state.loadedFolder || 'SIGame Package';
  }
  const gameInfoPanel = document.getElementById('game-info-panel');
  if (gameInfoPanel) {
    if (Object.keys(state.rounds).length > 0) {
      gameInfoPanel.classList.remove('hidden');
    } else {
      gameInfoPanel.classList.add('hidden');
    }
  }
  const exportPanel = document.getElementById('export-panel');
  if (exportPanel) {
    if (Object.keys(state.rounds).length > 0) {
      exportPanel.classList.remove('hidden');
    } else {
      exportPanel.classList.add('hidden');
    }
  }

  adminUI.renderPlayers(
    state.players,
    (id: number, name: string) => {
      stateManager.updatePlayerName(id, name);
      renderAdminUI();
      syncService.syncState(stateManager.getState());
    },
    (id: number, score: number) => {
      stateManager.updatePlayerScore(id, score);
      syncService.syncState(stateManager.getState());
    },
    (id: number) => {
      if (stateManager.removePlayer(id)) {
        renderAdminUI();
        syncService.syncState(stateManager.getState());
      }
    }
  );

  const isFinalRound = state.roundTypes?.[state.currentRoundName] === 'final';
  const gridView = document.getElementById('grid-view');
  const finalContainer = document.getElementById('final-round-container');
  const roundControl = document.getElementById('round-control');
  const resultsView = document.getElementById('admin-results-view');

  if (isFinalRound && finalRoundView && state.mode === 'GRID') {
    // Hide Grid AND Round Control, Show Final Round View
    if (gridView) {
      if (!finalContainer) {
        const newFinalContainer = document.createElement('div');
        newFinalContainer.id = 'final-round-container';
        newFinalContainer.style.height = '100%';
        gridView.parentNode?.insertBefore(newFinalContainer, gridView.nextSibling);
      }

      gridView.classList.add('hidden');
      if (roundControl) roundControl.classList.add('hidden');
      if (resultsView) resultsView.classList.add('hidden');

      const activeFinalContainer = document.getElementById('final-round-container');
      if (activeFinalContainer) {
        activeFinalContainer.classList.remove('hidden');
        finalRoundView.render(currentRoundQuestions, state.bannedThemes);
      }
    }
  } else {
    // Hide final round view if not active
    const activeFinalContainer = document.getElementById('final-round-container');
    if (activeFinalContainer) activeFinalContainer.classList.add('hidden');

    if (state.mode === 'QUESTION') {
      if (gridView) gridView.classList.add('hidden');
      if (finalContainer) finalContainer.classList.add('hidden');
      if (roundControl) roundControl.classList.remove('hidden');
      if (resultsView) resultsView.classList.add('hidden');
    } else if (state.mode === 'RESULTS') {
      if (gridView) gridView.classList.add('hidden');
      if (finalContainer) finalContainer.classList.add('hidden');
      if (roundControl) roundControl.classList.add('hidden');
      if (resultsView) resultsView.classList.remove('hidden');
    } else {
      // If we are in GRID mode, show grid, hide round control/final
      if (gridView) gridView.classList.remove('hidden');
      if (roundControl) roundControl.classList.add('hidden');
      if (finalContainer) finalContainer.classList.add('hidden');
      if (resultsView) resultsView.classList.add('hidden');
    }

    // Only render grid if not in a final round themes view
    adminUI.renderGrid(currentRoundQuestions, (id: string) => {
      selectQuestion(id);
    });
  }

  adminUI.renderRoundSelector(
    state.roundNames,
    state.currentRoundName,
    (roundName) => {
      // Check if target round is final
      const isNextFinal = state.roundTypes?.[roundName] === 'final';

      const switchAction = () => {
        stateManager.setCurrentRoundName(roundName);
        stateManager.setMode('GRID');

        // Reset opacity if we came from animation
        const gridView = document.getElementById('grid-view');
        if (gridView) gridView.style.opacity = '1';

        renderAdminUI();
        syncService.syncState(stateManager.getState());
      };

      if (isNextFinal) {
        // No animation for final round, just switch
        switchAction();
      } else {
        // Animate grid switch
        animateRoundSwitch(switchAction);
      }
    }
  );

  adminUI.renderGameInfo(state);
}





/**
 * Select question
 */
async function selectQuestion(questionId: string): Promise<void> {
  const question = stateManager.findQuestion(questionId);
  if (!question) return;

  // Reset visibility when selecting new question
  // Auto-show question for audio and text types
  const shouldShowQuestion = question.type === 'audio' || question.type === 'text' || question.type === 'video' || question.type === 'select' || question.type === 'image';
  stateManager.setVisibility({
    music: false,
    text: false,
    question: shouldShowQuestion,
    answer: false
  });

  stateManager.setCurrentQuestion(questionId);
  stateManager.setMode('QUESTION');
  stateManager.markQuestionPlayed(questionId, true);

  // Show round control panel (only on admin screen, not TV)
  const gridView = document.getElementById('grid-view');
  const roundControl = document.getElementById('round-control');
  if (gridView) gridView.classList.add('hidden');
  if (roundControl) roundControl.classList.remove('hidden');

  // Handle special types
  if (question.specialType) {
    stateManager.setSpecialMode(question.specialType);

    const specialTypeName = question.specialType ? getSpecialTypeName(question.specialType) : '';
    let specialIcon = '';
    if (question.specialType) {
      const iconMap: Record<string, string> = {
        cat: '🐱',
        bet: '💰',
        auction: '🔨',
        special: '🎁',
      };
      specialIcon = iconMap[question.specialType] || '❓';
    }

    let previewHTML = `
      <div style="text-align:center; padding:40px;">
        <div style="font-size:4em; margin-bottom:20px;">${specialIcon}</div>
        <h2 style="color:var(--accent); margin-bottom:20px;">${specialTypeName}</h2>`;

    if (question.specialDescription && question.specialDescription.trim()) {
      previewHTML += `
        <div style="background:#2a2a2a; padding:20px; border-radius:10px; margin:20px 0;">
          <h3>Правила:</h3>
          <p style="white-space: pre-wrap;">${escapeHtml(question.specialDescription)}</p>
        </div>`;
    } else {
      previewHTML += `
        <div style="background:#2a2a2a; padding:20px; border-radius:10px; margin:20px 0;">
          <h3>Правила:</h3>
          <p>ГМ объясняет правила устно</p>
        </div>`;
    }

    previewHTML += `
      <div style="font-size:1.2em; color:var(--secondary); margin:20px 0;">
        ${t('points_label')}: <strong>${question.score} ${t('points')}</strong>
      </div>
      <button class="btn btn-main btn-lg" id="open-special-question-btn" 
              style="padding:15px 30px; font-size:1.2em;">
        ▶️ Открыть вопрос
      </button>
    </div>`;

    const questionContent = document.getElementById('admin-question-content');
    if (questionContent) {
      questionContent.innerHTML = previewHTML;
    }

    // Hide all other panels
    document.getElementById('mashup-preview')?.classList.add('hidden');
    document.getElementById('audio-controls')?.classList.add('hidden');
    document.getElementById('video-controls')?.classList.add('hidden');
    document.getElementById('question-controls')?.classList.add('hidden');
    document.getElementById('admin-answer-content')?.classList.add('hidden');

    // Setup button handler
    setTimeout(() => {
      document.getElementById('open-special-question-btn')?.addEventListener('click', () => {
        openSpecialQuestion(questionId);
      });
    }, 100);

    // Send to TV
    syncService.sendSpecialPreview({
      specialType: question.specialType,
      specialTypeName: specialTypeName,
      specialIcon: specialIcon,
      specialDescription: question.specialDescription || '',
      score: question.score,
    });

    syncService.syncState(stateManager.getState());
    storageService.saveGameState(stateManager.getState());
    return;
  }

  // Normal question handling
  stateManager.setSpecialMode(null);

  // Update played checkbox
  const playedCheckbox = document.getElementById('played-status-checkbox') as HTMLInputElement;
  if (playedCheckbox) {
    playedCheckbox.checked = question.played;
  }

  // Update round info
  const roundInfo = document.getElementById('current-round-info');
  if (roundInfo) {
    const isFinalRound = stateManager.getState().roundTypes?.[question.round] === 'final';
    if (isFinalRound) {
      roundInfo.textContent = question.category;
    } else {
      roundInfo.textContent = `${question.category} — ${question.score} ${t('points')}`;
    }
  }

  // Load media
  if (question.type === 'mashup' || question.type === 'audio') {
    if (audioController && question.audioUrl) {
      audioController.setSource(question.audioUrl);
      const trackName = document.getElementById('player-track-name');
      if (trackName) {
        trackName.textContent = question.audioFileName || 'Аудио';
      }
    }
  } else if (question.type === 'video' && question.videoUrl && videoController) {
    videoController.setSource(question.videoUrl);
  }

  // Update mashup preview images - always show in admin
  if (question.type === 'mashup') {
    const musicImg = document.getElementById('admin-img-music') as HTMLImageElement;
    const textImg = document.getElementById('admin-img-text') as HTMLImageElement;
    if (musicImg && question.previewMusic) {
      musicImg.src = question.previewMusic;
      musicImg.style.display = 'block';
    }
    if (textImg && question.previewText) {
      textImg.src = question.previewText;
      textImg.style.display = 'block';
    }
  }

  // Update UI
  if (adminUI) {
    adminUI.updateQuestionPanel(question, stateManager.getState().visible?.answer ?? false);
  }

  // Send to TV
  const roundData: RoundData = {
    type: question.type,
    category: question.category,
    score: question.score,
    question: question.question,
    answer: question.answer,
    answerOptions: question.answerOptions,
  };

  // URL fallback properties for AI questions without physical zip assets
  if (question.questionImageUrl) roundData.questionImage = question.questionImageUrl;
  if (question.questionVideoUrl) roundData.questionVideo = question.questionVideoUrl;
  if (question.questionAudioUrl) roundData.questionAudio = question.questionAudioUrl;
  if (question.answerImageUrl) roundData.answerImage = question.answerImageUrl;
  if (question.answerVideoUrl) roundData.answerVideo = question.answerVideoUrl;
  if (question.answerAudioUrl) roundData.answerAudio = question.answerAudioUrl;
  if (question.audioUrl) roundData.audio = question.audioUrl;
  if (question.videoUrl) roundData.video = question.videoUrl;

  const files = fileService.getFiles(questionId);
  if (files) {
    // Mashup media
    if (question.type === 'mashup') {
      if (files.music && files.text) {
        roundData.music = await fileToBase64(files.music);
        roundData.text = await fileToBase64(files.text);
      }
      if (files.audio) {
        roundData.audio = await fileToBase64(files.audio);
      }
    }

    // Original question media
    if (question.type === 'audio' && files.audio) {
      roundData.audio = await fileToBase64(files.audio);
    }
    if (question.type === 'video' && files.video) {
      roundData.video = await fileToBase64(files.video);
    }

    // Question media (for all types)
    if (files.questionImage) {
      roundData.questionImage = await fileToBase64(files.questionImage);
    }
    if (files.questionVideo) {
      roundData.questionVideo = await fileToBase64(files.questionVideo);
    }
    if (files.questionAudio) {
      roundData.questionAudio = await fileToBase64(files.questionAudio);
    }

    // Answer media (for all types)
    if (files.answerImage) {
      roundData.answerImage = await fileToBase64(files.answerImage);
    }
    if (files.answerVideo) {
      roundData.answerVideo = await fileToBase64(files.answerVideo);
    }
    if (files.answerAudio) {
      roundData.answerAudio = await fileToBase64(files.answerAudio);
    }
  }

  currentActiveRoundData = roundData;
  syncService.sendRoundData(roundData);
  syncService.syncState(stateManager.getState());
  storageService.saveGameState(stateManager.getState());
  renderAdminUI();
}

/**
 * Open special question (after preview)
 */
async function openSpecialQuestion(questionId: string): Promise<void> {
  const question = stateManager.findQuestion(questionId);
  if (!question) return;

  stateManager.setSpecialMode(null);

  // Auto-show question for audio and text types
  const shouldShowQuestion = question.type === 'audio' || question.type === 'text' || question.type === 'video' || question.type === 'select' || question.type === 'image';
  stateManager.setVisibility({
    music: false,
    text: false,
    question: shouldShowQuestion,
    answer: false
  });
  stateManager.markQuestionPlayed(questionId, true);

  // Update round info
  const roundInfo = document.getElementById('current-round-info');
  if (roundInfo) {
    const isFinalRound = stateManager.getState().roundTypes?.[question.round] === 'final';
    if (isFinalRound) {
      roundInfo.textContent = question.category;
    } else {
      roundInfo.textContent = `${question.category} — ${question.score} ${t('points')}`;
    }
  }

  // Load media
  if (question.type === 'mashup' || question.type === 'audio') {
    if (audioController && question.audioUrl) {
      audioController.setSource(question.audioUrl);
      const trackName = document.getElementById('player-track-name');
      if (trackName) {
        trackName.textContent = question.audioFileName || 'Аудио';
      }
    }
  } else if (question.type === 'video' && question.videoUrl && videoController) {
    videoController.setSource(question.videoUrl);
  }

  // Update mashup preview images - always show in admin
  if (question.type === 'mashup') {
    const musicImg = document.getElementById('admin-img-music') as HTMLImageElement;
    const textImg = document.getElementById('admin-img-text') as HTMLImageElement;
    if (musicImg && question.previewMusic) {
      musicImg.src = question.previewMusic;
      musicImg.style.display = 'block';
    }
    if (textImg && question.previewText) {
      textImg.src = question.previewText;
      textImg.style.display = 'block';
    }
  }

  // Update UI
  if (adminUI) {
    adminUI.updateQuestionPanel(question, stateManager.getState().visible?.answer ?? false);
  }

  // Send to TV
  const roundData: RoundData = {
    type: question.type,
    category: question.category,
    score: question.score,
    question: question.question,
    answer: question.answer,
    answerOptions: question.answerOptions,
  };

  // Preserve URL-backed media for special-question TV sync and reload.
  if (question.questionImageUrl) roundData.questionImage = question.questionImageUrl;
  if (question.questionVideoUrl) roundData.questionVideo = question.questionVideoUrl;
  if (question.questionAudioUrl) roundData.questionAudio = question.questionAudioUrl;
  if (question.answerImageUrl) roundData.answerImage = question.answerImageUrl;
  if (question.answerVideoUrl) roundData.answerVideo = question.answerVideoUrl;
  if (question.answerAudioUrl) roundData.answerAudio = question.answerAudioUrl;
  if (question.audioUrl) roundData.audio = question.audioUrl;
  if (question.videoUrl) roundData.video = question.videoUrl;

  const files = fileService.getFiles(questionId);
  if (files) {
    // Mashup media
    if (question.type === 'mashup') {
      if (files.music && files.text) {
        roundData.music = await fileToBase64(files.music);
        roundData.text = await fileToBase64(files.text);
      }
      if (files.audio) {
        roundData.audio = await fileToBase64(files.audio);
      }
    }

    // Original question media
    if (question.type === 'audio' && files.audio) {
      roundData.audio = await fileToBase64(files.audio);
    }
    if (question.type === 'video' && files.video) {
      roundData.video = await fileToBase64(files.video);
    }

    // Question media (for all types)
    if (files.questionImage) {
      roundData.questionImage = await fileToBase64(files.questionImage);
    }
    if (files.questionVideo) {
      roundData.questionVideo = await fileToBase64(files.questionVideo);
    }
    if (files.questionAudio) {
      roundData.questionAudio = await fileToBase64(files.questionAudio);
    }

    // Answer media (for all types)
    if (files.answerImage) {
      roundData.answerImage = await fileToBase64(files.answerImage);
    }
    if (files.answerVideo) {
      roundData.answerVideo = await fileToBase64(files.answerVideo);
    }
    if (files.answerAudio) {
      roundData.answerAudio = await fileToBase64(files.answerAudio);
    }
  }

  currentActiveRoundData = roundData;
  syncService.sendRoundData(roundData);
  syncService.syncState(stateManager.getState());
  storageService.saveGameState(stateManager.getState());
  renderAdminUI();
}

/**
 * Handle TV messages
 */
function handleTVMessage(message: BroadcastMessage): void {
  if (!tvScreen) {
    console.warn('TV Screen: tvScreen not initialized');
    return;
  }

  // Process TV screen message

  switch (message.type) {
    case 'STATE':
      // Render game state on TV screen
      if (message.state && typeof message.state === 'object') {
        const gameState = message.state as GameState;
        (window as Window & { currentGameState?: GameState }).currentGameState = gameState;
        tvScreen.render(gameState);
      }
      break;

    case 'LOAD_ROUND_DATA':
      // Store round data in window for TV screen access
      if (message.data && typeof message.data === 'object') {
        const roundData = message.data as unknown as Record<string, unknown>;
        (window as Window & { roundData?: Record<string, unknown> }).roundData = roundData;
        tvScreen.setRoundData(roundData);

        // Initialize video if needed
        if (roundData.type === 'video' && roundData.video && typeof roundData.video === 'string') {
          setTimeout(() => {
            const tvVideo = document.getElementById('tv-video-player') as HTMLVideoElement;
            if (tvVideo) {
              // Convert base64 to blob URL if needed
              let videoSrc = roundData.video as string;
              if (videoSrc.startsWith('data:video')) {
                // Already a data URL, use directly
                tvVideo.src = videoSrc;
              } else if (videoSrc.startsWith('data:')) {
                tvVideo.src = videoSrc;
              } else {
                // Assume it's a blob URL or regular URL
                tvVideo.src = videoSrc;
              }

              tvVideo.ontimeupdate = () => {
                const current = document.getElementById('tv-video-current');
                const total = document.getElementById('tv-video-total');
                const seekBar = document.getElementById('tv-video-seek-bar') as HTMLInputElement;
                if (current) current.textContent = formatTime(tvVideo.currentTime);
                if (total) total.textContent = formatTime(tvVideo.duration || 0);
                if (seekBar && tvVideo.duration) {
                  seekBar.max = tvVideo.duration.toString();
                  seekBar.value = tvVideo.currentTime.toString();
                }
              };

              tvVideo.onloadedmetadata = () => {
                const total = document.getElementById('tv-video-total');
                const seekBar = document.getElementById('tv-video-seek-bar') as HTMLInputElement;
                if (total) total.textContent = formatTime(tvVideo.duration || 0);
                if (seekBar && tvVideo.duration) {
                  seekBar.max = tvVideo.duration.toString();
                }
              };
            }
          }, 100);
        }
        // Re-render if we have state
        const currentState = (window as Window & { currentGameState?: GameState }).currentGameState;
        if (currentState) {
          tvScreen.render(currentState);
        }
      }
      break;

    case 'SPECIAL_PREVIEW':
      const specialData = (message as any).data;
      tvScreen.renderSpecialPreview(specialData);
      break;

    case 'MEDIA_ACTION':
      const mediaAction = (message as any).action;
      if (mediaAction === 'play') {
        tvScreen.playVideo();
      } else {
        tvScreen.pauseVideo();
      }
      break;

    case 'TOGGLE_FULLSCREEN':
      const videoContainer = document.querySelector('#tv-video-content .video-player') as HTMLElement;
      if (videoContainer) {
        document.body.classList.toggle('tv-is-fullscreen');

        const isFullscreen = document.body.classList.contains('tv-is-fullscreen');
        // Also update local button
        const fsBtn = document.getElementById('tv-video-fullscreen');
        if (fsBtn) {
          fsBtn.textContent = isFullscreen ? '✖' : '⛶';
          fsBtn.title = isFullscreen ? 'Выйти из полноэкранного режима' : 'На весь экран';
        }

        const tvVideo = document.getElementById('tv-video-player') as HTMLVideoElement;
        if (tvVideo) {
          if (isFullscreen) {
            tvVideo.style.maxHeight = '100%';
          } else {
            tvVideo.style.maxHeight = '60vh';
          }
        }
      }
      break;

    case 'ANIMATE':
      if (message.card === 'music') {
        const currentState = (window as any).currentGameState;
        // Update image if we have roundData
        const roundData = (window as any).roundData;
        if (roundData && roundData.music && tvScreen) {
          tvScreen.updateTVImage('tv-box-music', true, roundData.music);
          // Re-render to update state
          if (currentState) {
            tvScreen.render(currentState);
          }
        } else {
          // Just animate the box
          const box = document.getElementById('tv-box-music');
          if (box) {
            box.classList.remove('revealed', 'fully-revealed');
            box.classList.add('revealing');
            setTimeout(() => {
              box.classList.remove('revealing');
              box.classList.add('fully-revealed');
            }, 800);
          }
        }
      }
      if (message.card === 'text') {
        const currentState = (window as any).currentGameState;
        if (currentState && currentState.visible) {
          currentState.visible.text = true;
        }
        // Update image if we have roundData
        const roundData = (window as any).roundData;
        if (roundData && roundData.text && tvScreen) {
          tvScreen.updateTVImage('tv-box-text', true, roundData.text);
          // Re-render to update state
          if (currentState) {
            tvScreen.render(currentState);
          }
        } else {
          // Just animate the box
          const box = document.getElementById('tv-box-text');
          if (box) {
            box.classList.remove('revealed', 'fully-revealed');
            box.classList.add('revealing');
            setTimeout(() => {
              box.classList.remove('revealing');
              box.classList.add('fully-revealed');
            }, 800);
          }
        }
      }
      if (message.card === 'question') {
        const questionEl = document.querySelector('.tv-question-text') as HTMLElement;
        if (questionEl) {
          questionEl.classList.remove('animated');
          void questionEl.offsetWidth;
          questionEl.classList.add('animated');
        }
      }
      if (message.card === 'answer') {
        const answerEl = document.querySelector('.tv-answer-text') as HTMLElement;
        if (answerEl) {
          answerEl.classList.remove('hidden', 'animated');
          void answerEl.offsetWidth;
          answerEl.classList.add('animated');
        }
      }
      break;

    case 'ANIMATE_TITLE':
      const title = document.getElementById('tv-song-title');
      if (title) {
        title.classList.remove('animated');
        void title.offsetWidth;
        title.classList.add('animated');
        setTimeout(() => title.classList.remove('animated'), 800);
      }
      break;

    case 'CONFETTI':
      tvScreen.triggerConfetti();
      break;

    case 'SPECIAL_PREVIEW':
      if (message.data && typeof message.data === 'object') {
        const previewData = message.data as {
          specialType: string;
          specialTypeName: string;
          specialIcon: string;
          specialDescription: string;
          score: number;
        };
        tvScreen.renderSpecialPreview(previewData);
      }
      break;

    case 'VIDEO_SYNC':
      handleVideoSyncOnTV(message as BroadcastMessage & { currentTime?: number; paused?: boolean; playbackRate?: number });
      break;

    case 'TOGGLE_SNOW':
      if (typeof message.enabled === 'boolean') {
        toggleSnowOnTV(message.enabled);
      }
      break;
  }
}

let tvYtCurrentTime = 0;
let tvYtDuration = 0;

function updateTVVideoProgressUI(currentTime: number, duration: number): void {
  const current = document.getElementById('tv-video-current');
  const total = document.getElementById('tv-video-total');
  const seekBar = document.getElementById('tv-video-seek-bar') as HTMLInputElement | null;
  if (current) current.textContent = formatTime(currentTime || 0);
  if (total && duration >= 0) total.textContent = formatTime(duration || 0);
  if (seekBar) {
    if (duration > 0) seekBar.max = duration.toString();
    seekBar.value = (currentTime || 0).toString();
  }
}

/**
 * Handle video sync on TV
 */
function handleVideoSyncOnTV(data: any): void {
  if (typeof data.duration === 'number' && data.duration > 0) {
    tvYtDuration = data.duration;
  }
  if (typeof data.currentTime === 'number') {
    updateTVVideoProgressUI(data.currentTime, data.duration || tvYtDuration);
  }

  const ytIframe = document.getElementById('tv-youtube-iframe') as HTMLIFrameElement | null;
  if (ytIframe && !ytIframe.classList.contains('hidden')) {
    const sendYt = (func: string, args: any[] = []) => {
      ytIframe.contentWindow?.postMessage('{"event":"listening","id":1,"channel":"widget"}', '*');
      ytIframe.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args }), '*');
    };
    switch (data.event) {
      case 'play':
        ytIframe.dataset.shouldPlay = 'true';
        if (typeof data.currentTime === 'number' && Math.abs(tvYtCurrentTime - data.currentTime) > 1.2) {
          tvYtCurrentTime = data.currentTime;
          sendYt('seekTo', [data.currentTime, true]);
        }
        sendYt('playVideo');
        break;
      case 'pause':
        ytIframe.dataset.shouldPlay = 'false';
        if (typeof data.currentTime === 'number' && Math.abs(tvYtCurrentTime - data.currentTime) > 1.2) {
          tvYtCurrentTime = data.currentTime;
          sendYt('seekTo', [data.currentTime, true]);
        }
        sendYt('pauseVideo');
        break;
      case 'timeupdate':
        if (typeof data.currentTime === 'number' && Math.abs(tvYtCurrentTime - data.currentTime) > 1.5) {
          tvYtCurrentTime = data.currentTime;
          sendYt('seekTo', [data.currentTime, true]);
        }
        break;
      case 'seek':
        tvYtCurrentTime = data.currentTime || 0;
        sendYt('seekTo', [tvYtCurrentTime, true]);
        if (data.isPlaying) {
          ytIframe.dataset.shouldPlay = 'true';
          sendYt('playVideo');
        } else {
          ytIframe.dataset.shouldPlay = 'false';
          sendYt('pauseVideo');
        }
        break;
      case 'ended':
        ytIframe.dataset.shouldPlay = 'false';
        tvYtCurrentTime = 0;
        sendYt('pauseVideo');
        sendYt('seekTo', [0, true]);
        break;
    }
    return;
  }

  const tvVideo = document.getElementById('tv-video-player') as HTMLVideoElement;
  if (!tvVideo) return;

  tvVideo.muted = false;
  tvVideo.volume = data.volume || 1;

  switch (data.event) {
    case 'play':
      tvVideo.currentTime = data.currentTime || 0;
      tvVideo
        .play()
        .then(() => {
          if (data.playbackRate) tvVideo.playbackRate = data.playbackRate;
        })
        .catch((error) => {
          console.error('TV: Ошибка воспроизведения видео:', error);
        });
      break;

    case 'pause':
      tvVideo.currentTime = data.currentTime || tvVideo.currentTime;
      tvVideo.pause();
      break;

    case 'timeupdate':
      if (Math.abs(tvVideo.currentTime - data.currentTime) > 0.5) {
        tvVideo.currentTime = data.currentTime;
      }
      break;

    case 'seek':
      tvVideo.currentTime = data.currentTime;
      if (data.isPlaying) tvVideo.play();
      else tvVideo.pause();
      break;

    case 'loaded':
      if (data.currentTime) tvVideo.currentTime = data.currentTime;
      break;

    case 'ratechange':
      tvVideo.playbackRate = data.playbackRate || 1;
      break;

    case 'volume':
      tvVideo.volume = data.volume;
      break;

    case 'ended':
      tvVideo.pause();
      tvVideo.currentTime = 0;
      break;
  }
}

/**
 * Initialize TV animations
 */
function initTVAnimations(): void {
  // Check if holiday period
  const now = new Date();
  const month = now.getMonth() + 1;
  const day = now.getDate();
  const isHoliday = (month === 12 && day >= 15) || (month === 1 && day <= 15);

  if (isHoliday) {
    createHolidayLights();
    const banner = document.getElementById('holiday-banner');
    if (banner) banner.style.display = 'block';
  }

  // Load snow state
  const snowEnabled = storageService.loadSnowEnabled();
  if (snowEnabled) {
    createSnowflakes();
    setInterval(() => {
      if (snowEnabled) {
        createSnowflakes();
      }
    }, 2000);
  }
}

/**
 * Create holiday lights
 */
function createHolidayLights(): void {
  const container = document.getElementById('holiday-lights');
  if (!container) return;

  container.innerHTML = '';
  const colors = ['#ff0000', '#00ff00', '#0000ff', '#ffff00', '#ff00ff', '#00ffff'];
  const lightCount = Math.floor(window.innerWidth / 30);

  for (let i = 0; i < lightCount; i++) {
    const light = document.createElement('div');
    light.className = 'light';
    light.style.background = colors[Math.floor(Math.random() * colors.length)];
    light.style.animationDelay = `${Math.random() * 2}s`;
    container.appendChild(light);
  }
}

/**
 * Create snowflakes
 */
function createSnowflakes(): void {
  const container = document.getElementById('snow-overlay');
  if (!container) return;

  const existingCount = container.children.length;
  const targetCount = Math.min(100, Math.floor((window.innerWidth * window.innerHeight) / 5000));
  const addCount = Math.max(0, targetCount - existingCount);

  if (addCount > 0) {
    for (let i = 0; i < addCount; i++) {
      createSingleSnowflake(container);
    }
  }

  // Update existing snowflakes
  Array.from(container.children).forEach((snowflake) => {
    const style = window.getComputedStyle(snowflake as HTMLElement);
    const opacity = parseFloat(style.opacity);
    if (opacity < 0.1 || style.animationName === 'none') {
      updateSnowflake(snowflake as HTMLElement);
    }
  });
}

/**
 * Create single snowflake
 */
function createSingleSnowflake(container: HTMLElement): void {
  const snowflake = document.createElement('div');
  snowflake.className = 'snowflake';
  snowflake.innerHTML = ['❄', '❅', '❆', '•'][Math.floor(Math.random() * 4)];

  const left = Math.random() * 100;
  const size = 0.5 + Math.random() * 1.5;
  const duration = 8 + Math.random() * 15;
  const delay = Math.random() * 5;
  const opacity = 0.3 + Math.random() * 0.7;
  const drift = Math.random() * 80 - 40;

  snowflake.style.cssText = `
    left: ${left}vw;
    font-size: ${size}em;
    opacity: ${opacity};
    animation: snowFall ${duration}s linear ${delay}s infinite;
    --snow-drift: ${drift}px;
    animation-fill-mode: both;
  `;

  container.appendChild(snowflake);
}

/**
 * Update snowflake
 */
function updateSnowflake(snowflake: HTMLElement): void {
  const left = Math.random() * 100;
  const size = 0.5 + Math.random() * 1.5;
  const duration = 8 + Math.random() * 15;
  const delay = Math.random() * 5;
  const opacity = 0.3 + Math.random() * 0.7;
  const drift = Math.random() * 80 - 40;

  if (Math.random() < 0.3) {
    snowflake.innerHTML = ['❄', '❅', '❆', '•'][Math.floor(Math.random() * 4)];
  }

  snowflake.style.animation = 'none';
  void snowflake.offsetWidth;

  snowflake.style.cssText = `
    left: ${left}vw;
    font-size: ${size}em;
    opacity: ${opacity};
    animation: snowFall ${duration}s linear ${delay}s infinite;
    --snow-drift: ${drift}px;
    animation-fill-mode: both;
    position: fixed;
    top: -10px;
    color: white;
    text-shadow: 0 0 5px rgba(255, 255, 255, 0.5);
    user-select: none;
    pointer-events: none;
    z-index: 9999;
  `;
}

/**
 * Toggle snow on TV
 */
function toggleSnowOnTV(enabled: boolean): void {
  const container = document.getElementById('snow-overlay');
  if (!container) return;

  if (enabled) {
    container.innerHTML = '';
    createSnowflakes();
  } else {
    container.innerHTML = '';
  }
}

/**
 * Format time helper
 */
function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const sec = Math.floor(seconds % 60);
  return `${m}:${sec < 10 ? '0' + sec : sec}`;
}

// Export for global access if needed
(window as any).app = {
  stateManager,
  syncService,
  storageService,
};

/* ==========================================================================
   AI CREATOR STUDIO & standalone PACK EDITOR CONTROLLERS
   ========================================================================== */

function setStudioBusy(busy: boolean): void {
  for (const id of ['creator-generate-btn', 'studio-new', 'studio-open', 'creator-show-report-btn',
    'studio-pack-title', 'creator-play-btn', 'creator-export-btn', 'studio-toggle-generator']) {
    const control = document.getElementById(id) as HTMLButtonElement | HTMLInputElement;
    control.disabled = busy || (!creatorPack && ['creator-play-btn', 'creator-export-btn'].includes(id));
  }
  document.getElementById('studio-generator')!.inert = busy;
}

let lastStudioDraftState: 'idle' | 'saving' | 'saved' | 'error' = 'idle';

function updateStudioDraftStatus(): void {
  const status = document.getElementById('studio-pack-status');
  if (!status) return;
  if (lastStudioDraftState === 'saving') status.textContent = t('studio_saving');
  else if (lastStudioDraftState === 'saved') status.textContent = t('studio_draft_saved');
  else if (lastStudioDraftState === 'error') status.textContent = t('studio_draft_save_failed');
  else status.textContent = '';
}

function updateProviderKeyHelp(): void {
  const provider = (document.getElementById('provider-text') as HTMLSelectElement)?.value || 'mock';
  const helpLink = document.getElementById('provider-key-help-link') as HTMLAnchorElement | null;
  const keyHint = document.getElementById('provider-key-hint');
  if (!helpLink || !keyHint) return;
  if (provider === 'openrouter') {
    helpLink.href = 'https://openrouter.ai/keys';
    helpLink.textContent = t('studio_get_key_openrouter');
    helpLink.style.display = 'inline';
    keyHint.textContent = t('studio_key_hint_openrouter');
  } else if (provider === 'gemini') {
    helpLink.href = 'https://aistudio.google.com/app/apikey';
    helpLink.textContent = t('studio_get_key_gemini');
    helpLink.style.display = 'inline';
    keyHint.textContent = t('studio_key_hint_gemini');
  } else if (provider === 'openai') {
    helpLink.href = 'https://platform.openai.com/api-keys';
    helpLink.textContent = t('studio_get_key_openai');
    helpLink.style.display = 'inline';
    keyHint.textContent = t('studio_key_hint_openai');
  } else if (provider === 'anthropic') {
    helpLink.href = 'https://console.anthropic.com/settings/keys';
    helpLink.textContent = t('studio_get_key_anthropic');
    helpLink.style.display = 'inline';
    keyHint.textContent = t('studio_key_hint_anthropic');
  } else {
    helpLink.style.display = 'none';
    keyHint.textContent = t('studio_key_hint_custom');
  }
}

function updateImageProviderKeyLabel(): void {
  const val = (document.getElementById('provider-images') as HTMLSelectElement)?.value || 'none';
  const keyLabel = document.getElementById('image-api-key-label');
  if (!keyLabel) return;
  if (val === 'unsplash') keyLabel.textContent = t('studio_img_key_unsplash');
  else if (val !== 'none') keyLabel.textContent = t('studio_img_key_separate');
}

function refreshStudioTranslations(): void {
  const modal = document.getElementById('creator-studio-modal');
  if (!modal) return;
  if (!creatorPack) {
    const packLangSelect = document.getElementById('creator-lang-select') as HTMLSelectElement | null;
    if (packLangSelect) packLangSelect.value = getLanguage();
  }
  updateProviderKeyHelp();
  updateImageProviderKeyLabel();
  if (document.getElementById('studio-generator')) updatePipelineUiState();
  updateStudioDraftStatus();
  const filesStatus = document.getElementById('creator-files-status');
  if (filesStatus) {
    filesStatus.textContent = creatorFiles.length > 0
      ? `${t('studio_files_loaded_prefix')} ${creatorFiles.length}`
      : t('studio_files_none');
  }
  const editorVisible = !document.getElementById('studio-editor')?.classList.contains('hidden');
  if (creatorPack && editorVisible) renderStudioEditor();
  const reportVisible = !document.getElementById('studio-review-report')?.classList.contains('hidden');
  if (lastReviewReport && reportVisible) showReviewReport(lastReviewReport);
  if (_pendingDraftPlan && !document.getElementById('studio-research-review')?.classList.contains('hidden')) {
    renderInteractivePlanCheckpoint(_pendingDraftPlan, getLanguage() === 'ru');
  }
}

function saveStudioDraft(): void {
  if (!creatorPack) return;
  lastStudioDraftState = 'saving';
  updateStudioDraftStatus();
  saveDraft(creatorPack).then(() => {
    lastStudioDraftState = 'saved';
    updateStudioDraftStatus();
  }).catch(() => {
    lastStudioDraftState = 'error';
    updateStudioDraftStatus();
  });
}

function resetStudioReport(): void {
  lastReviewReport = null;
  (window as any)._lastGenerationConfig = undefined;
  (window as any)._lastGenerationLogHTML = undefined;
  document.getElementById('creator-show-report-btn')?.classList.add('hidden');
  document.getElementById('studio-review-report')?.classList.add('hidden');
}

function canReplaceDraft(): boolean {
  return !creatorPack || confirm(t('studio_replace_draft_confirm'));
}

async function openCreatorStudio(): Promise<void> {
  const modal = document.getElementById('creator-studio-modal');
  if (!modal) return;

  if (loadingDraft) return;
  if (!isStudioListenersSetup) {
    setupStudioEventListeners();
    isStudioListenersSetup = true;
    loadingDraft = true;
    try {
      creatorPack = await loadDraft() ?? null;
    } catch {
      alert(t('studio_restore_draft_error'));
    } finally {
      loadingDraft = false;
    }
  }
  if (!creatorPack) {
    const packLangSelect = document.getElementById('creator-lang-select') as HTMLSelectElement | null;
    if (packLangSelect) packLangSelect.value = getLanguage();
  }
  updateAllTranslations();
  const studioLangBtn = document.getElementById('studio-ui-lang-btn');
  if (studioLangBtn) {
    studioLangBtn.textContent = getLanguage() === 'ru' ? t('studio_lang_btn_to_en') : t('studio_lang_btn_to_ru');
  }
  refreshStudioTranslations();
  modal.classList.remove('hidden');

  if ((document.getElementById('creator-generate-btn') as HTMLButtonElement).disabled) return;
  // Show welcome panel initially if no pack is active
  const welcome = document.getElementById('studio-welcome');
  const editor = document.getElementById('studio-editor');
  if (creatorPack) {
    welcome?.classList.add('hidden');
    editor?.classList.remove('hidden');
    renderStudioEditor();
  } else {
    welcome?.classList.remove('hidden');
    editor?.classList.add('hidden');
  }

}

/**
 * Import an existing .siq file, convert it to Draft format and render in the Studio grid
 */
function importExistingSiq(file: File): void {
  setStudioBusy(true);
  document.getElementById('studio-editor')?.classList.add('hidden');
  const loader = document.getElementById('studio-loader');
  const loaderStatus = document.getElementById('studio-loader-status');
  if (loader) loader.classList.remove('hidden');
  if (loaderStatus) {
    loaderStatus.textContent = t('studio_importing_siq');
  }

  // Hide welcome panel initially
  document.getElementById('studio-welcome')?.classList.add('hidden');

  siqService.parseSiq(file).then(({ questions, fileStorage, roundTypes, packageName }) => {
    if (!questions.length) throw new Error(t('studio_empty_pack_error'));
    const roundsMap = new Map<string, Map<string, DraftQuestion[]>>();
    const roundsOrder: string[] = [];

    questions.forEach(q => {
      if (!roundsMap.has(q.round)) {
        roundsMap.set(q.round, new Map<string, DraftQuestion[]>());
        roundsOrder.push(q.round);
      }
      const themeMap = roundsMap.get(q.round)!;
      if (!themeMap.has(q.category)) {
        themeMap.set(q.category, []);
      }
      
      const files = fileStorage[q.id] || {};
      const localFile = files.questionImage || files.questionAudio || files.questionVideo || files.audio || files.video;
      const localAnswerFile = files.answerImage || files.answerAudio || files.answerVideo;

      let specType: 'none' | 'cat' | 'sponsored' | 'secret' | 'auction' = 'none';
      if (q.specialType === 'cat') specType = 'cat';
      else if (q.specialType === 'bet') specType = 'sponsored';
      else if (q.specialType === 'auction') specType = 'auction';
      else if (q.specialType === 'special') specType = 'secret';

      themeMap.get(q.category)!.push({
        id: q.id,
        score: q.score,
        type: q.type || 'text',
        question: q.question || '',
        answer: q.answer || '',
        choices: q.answerOptions || [],
        specialType: specType,
        specialDescription: q.specialDescription,
        catTheme: q.catTheme,
        catCost: q.catCost,
        selectionMode: q.selectionMode,
        specialRawTypeName: q.specialRawTypeName,
        alternateAnswers: q.alternateAnswers ? [...q.alternateAnswers] : undefined,
        comments: q.comments,
        sources: q.sources ? [...q.sources] : undefined,
        factCheck: q.factCheck ? { ...q.factCheck } : undefined,
        localFile: localFile,
        localAnswerFile: localAnswerFile,
        mediaUrl: !localFile ? (q.questionImageUrl || q.questionAudioUrl || q.questionVideoUrl || q.audioUrl || q.videoUrl) : undefined,
        answerMediaUrl: !localAnswerFile ? (q.answerImageUrl || q.answerAudioUrl || q.answerVideoUrl) : undefined,
        attachedFileName: localFile ? localFile.name : undefined,
        attachedAnswerFileName: localAnswerFile ? localAnswerFile.name : undefined,
        originalFiles: files
      });
    });

    const rounds: DraftRound[] = roundsOrder.map(rName => {
      const themeMap = roundsMap.get(rName)!;
      const themes: DraftTheme[] = Array.from(themeMap.entries()).map(([tName, questions]) => {
        return { themeName: tName, questions };
      });
      return { roundName: rName, isFinal: roundTypes?.[rName] === 'final', themes };
    });

    resetStudioReport();
    creatorPack = {
      packageName: packageName || file.name.replace(/\.siq$/i, ''),
      rounds: rounds
    };
    activeRoundIndex = 0;

    // Show studio-editor
    document.getElementById('studio-editor')?.classList.remove('hidden');
    renderStudioEditor();

  }).catch(err => {
    console.error(err);
    alert(t('studio_import_error') + err.message);
    if (creatorPack) { renderStudioEditor(); return; }
    document.getElementById('studio-welcome')?.classList.remove('hidden');
    document.getElementById('studio-editor')?.classList.add('hidden');
  }).finally(() => {
    setStudioBusy(false);
    if (loader) loader.classList.add('hidden');
  });
}

/**
 * Close the Creator Studio fullscreen modal
 */
function closeCreatorStudio(): void {
  document.getElementById('creator-studio-modal')?.classList.add('hidden');
}

/**
 * Bind DOM listeners within the Creator Studio sidebar and modals
 */
function setupStudioEventListeners(): void {
  // Top-bar Close Button
  document.getElementById('creator-close-btn')?.addEventListener('click', closeCreatorStudio);

  // Play button
  document.getElementById('creator-play-btn')?.addEventListener('click', () => {
    compileAndLaunchPack(true);
  });

  // Export button
  document.getElementById('creator-export-btn')?.addEventListener('click', () => {
    compileAndLaunchPack(false);
  });

  document.getElementById('studio-new')?.addEventListener('click', () => document.getElementById('welcome-manual-btn')?.click());
  document.getElementById('studio-open')?.addEventListener('click', () => document.getElementById('welcome-import-file-input')?.click());

  // Import existing SIQ pack
  document.getElementById('welcome-import-file-input')?.addEventListener('change', (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    (e.target as HTMLInputElement).value = '';
    if (file && canReplaceDraft()) {
      importExistingSiq(file);
    }
  });

  const toggleGenerator = document.getElementById('studio-toggle-generator')!;
  toggleGenerator.onclick = () => {
    toggleGenerator.setAttribute('aria-expanded', String(toggleGenerator.getAttribute('aria-expanded') !== 'true'));
  };

  document.getElementById('clear-studio-keys')!.onclick = () => {
    for (const id of ['creator-api-key', 'image-api-key', 'creator-perplexity-api-key', 'creator-search-api-key', 'creator-jina-api-key']) {
      (document.getElementById(id) as HTMLInputElement).value = '';
    }
    saveCreatorConfigs();
    updatePipelineUiState();
  };

  // Toggle Key Visibility
  document.getElementById('toggle-key-visibility')?.addEventListener('click', () => {
    const keyInput = document.getElementById('creator-api-key') as HTMLInputElement;
    if (keyInput) {
      keyInput.type = keyInput.type === 'password' ? 'text' : 'password';
    }
  });

  // Manual Creation Button inside Welcome page
  document.getElementById('welcome-manual-btn')?.addEventListener('click', () => {
    if (!canReplaceDraft()) return;
    resetStudioReport();
    activeRoundIndex = 0;
    creatorPack = {
      packageName: t('studio_new_pack_name'),
      rounds: [{
        roundName: `${t('studio_round_prefix')} 1`,
        themes: [{
          themeName: `${t('studio_theme_prefix')} 1`,
          questions: [{ id: 'q-1', score: 100, type: 'text', question: '', answer: '' }]
        }]
      }]
    };
    renderStudioEditor();
  });

  document.getElementById('welcome-prompt-btn')?.addEventListener('click', () => {
    if (!canReplaceDraft()) return;
    resetStudioReport();
    creatorPack = demoPack(getCurrentGenerationConfig().language);
    activeRoundIndex = 0;
    renderStudioEditor();
  });

  document.querySelectorAll<HTMLElement>('.template-chip[data-prompt-key]').forEach((chip) => {
    chip.addEventListener('click', () => {
      const key = chip.getAttribute('data-prompt-key');
      const promptInput = document.getElementById('creator-prompt-input') as HTMLTextAreaElement | null;
      if (key && promptInput) promptInput.value = t(key);
    });
  });

  // Local Folder meme uploader inside Sidebar
  const creatorFolderInput = document.getElementById('creator-folder-input') as HTMLInputElement;
  const creatorFolderLabel = document.querySelector('label[for="creator-folder-input"]');
  
  if (creatorFolderInput) {
    creatorFolderInput.addEventListener('change', (e) => {
      const files = (e.target as HTMLInputElement).files;
      if (files && files.length > 0) {
        creatorFiles = Array.from(files);
        const status = document.getElementById('creator-files-status');
        if (status) {
          status.textContent = `${t('studio_files_loaded_prefix')} ${creatorFiles.length}`;
          status.style.color = '#00ffd5';
        }
      }
    });

    if (creatorFolderLabel) {
      creatorFolderLabel.addEventListener('click', (e) => {
        e.preventDefault();
        creatorFolderInput.click();
      });
    }
  }

  // Text provider change
  const providerText = document.getElementById('provider-text') as HTMLSelectElement;
  providerText?.addEventListener('change', () => {
    const provider = providerText.value;
    if (!loadingCreatorConfig) {
      (document.getElementById('creator-api-key') as HTMLInputElement).value = '';
      (document.getElementById('custom-endpoint') as HTMLInputElement).value = '';
    }
    const modelInput = document.getElementById('model-name') as HTMLInputElement;
    const keyContainer = document.getElementById('apikey-wrapper');
    const customEndpointWrapper = document.getElementById('custom-endpoint-wrapper');
    
    keyContainer?.classList.toggle('hidden', provider === 'mock');
    customEndpointWrapper?.classList.remove('hidden');
    if (customEndpointWrapper) {
      customEndpointWrapper.style.display = ['custom', 'openai', 'openrouter'].includes(provider) ? 'block' : 'none';
    }

    if (modelInput) {
      if (provider === 'gemini') modelInput.value = 'gemini-3.5-flash-lite';
      else if (provider === 'openai') modelInput.value = 'gpt-4o-mini';
      else if (provider === 'anthropic') modelInput.value = 'claude-sonnet-5-6';
      else if (provider === 'openrouter') modelInput.value = 'google/gemini-3.5-flash-lite';
      else if (provider === 'custom') modelInput.value = 'local-model';
    }

    updateProviderKeyHelp();

    saveCreatorConfigs();
    updatePipelineUiState();
  });

  // Image provider change
  const providerImages = document.getElementById('provider-images') as HTMLSelectElement;
  providerImages?.addEventListener('change', () => {
    const val = providerImages.value;
    if (!loadingCreatorConfig) (document.getElementById('image-api-key') as HTMLInputElement).value = '';
    const imgKeyWrapper = document.getElementById('image-apikey-wrapper');
    const openrouterModelWrapper = document.getElementById('openrouter-image-model-wrapper');
    const useMainKeyRow = document.getElementById('use-main-key-row');
    const customKeyContainer = document.getElementById('image-api-key-container');
    const useMainKeyCheckbox = document.getElementById('use-main-key-for-images') as HTMLInputElement;

    if (val === 'none') {
      if (imgKeyWrapper) imgKeyWrapper.style.display = 'none';
      if (openrouterModelWrapper) openrouterModelWrapper.style.display = 'none';
    } else if (val === 'unsplash') {
      if (imgKeyWrapper) imgKeyWrapper.style.display = 'block';
      if (openrouterModelWrapper) openrouterModelWrapper.style.display = 'none';
      if (useMainKeyRow) useMainKeyRow.style.display = 'none';
      if (customKeyContainer) customKeyContainer.style.display = 'block';
    } else {
      if (imgKeyWrapper) imgKeyWrapper.style.display = 'block';
      if (useMainKeyRow) useMainKeyRow.style.display = 'flex';
      if (customKeyContainer) customKeyContainer.style.display = useMainKeyCheckbox?.checked ? 'none' : 'block';
      if (openrouterModelWrapper) {
        openrouterModelWrapper.style.display = val === 'openrouter-images' ? 'block' : 'none';
      }
    }
    updateImageProviderKeyLabel();
    saveCreatorConfigs();
    updatePipelineUiState();
  });

  // Use main key for images checkbox
  const useMainKeyCheckbox = document.getElementById('use-main-key-for-images') as HTMLInputElement;
  useMainKeyCheckbox?.addEventListener('change', () => {
    const customKeyContainer = document.getElementById('image-api-key-container');
    const providerImagesVal = (document.getElementById('provider-images') as HTMLSelectElement)?.value;
    if (providerImagesVal === 'unsplash') {
      if (customKeyContainer) customKeyContainer.style.display = 'block';
    } else if (useMainKeyCheckbox.checked) {
      if (customKeyContainer) customKeyContainer.style.display = 'none';
    } else {
      if (customKeyContainer) customKeyContainer.style.display = 'block';
    }
    saveCreatorConfigs();
  });

  // Audio provider change
  const providerAudio = document.getElementById('provider-audio') as HTMLSelectElement;
  providerAudio?.addEventListener('change', () => {
    const val = providerAudio.value;
    const audioWrapper = document.getElementById('openrouter-audio-model-wrapper');
    if (audioWrapper) {
      audioWrapper.style.display = val === 'openrouter-audio' ? 'block' : 'none';
    }
    saveCreatorConfigs();
    updatePipelineUiState();
  });

  // Video provider change
  const providerVideo = document.getElementById('provider-video') as HTMLSelectElement;
  providerVideo?.addEventListener('change', () => {
    const val = providerVideo.value;
    const videoWrapper = document.getElementById('openrouter-video-model-wrapper');
    if (videoWrapper) {
      videoWrapper.style.display = val === 'openrouter-video' ? 'block' : 'none';
    }
    saveCreatorConfigs();
    updatePipelineUiState();
  });

  // Track inputs to save configs & update pipeline indicators
  const onConfigChange = () => {
    saveCreatorConfigs();
    updatePipelineUiState();
  };

  document.getElementById('model-name')?.addEventListener('input', saveCreatorConfigs);
  document.getElementById('custom-endpoint')?.addEventListener('input', saveCreatorConfigs);
  document.getElementById('creator-api-key')?.addEventListener('input', onConfigChange);
  document.getElementById('openrouter-image-model')?.addEventListener('input', saveCreatorConfigs);
  document.getElementById('openrouter-audio-model')?.addEventListener('input', saveCreatorConfigs);
  document.getElementById('openrouter-video-model')?.addEventListener('input', saveCreatorConfigs);
  document.getElementById('image-api-key')?.addEventListener('input', saveCreatorConfigs);
  document.getElementById('creator-rounds-count')?.addEventListener('input', saveCreatorConfigs);
  document.getElementById('creator-themes-count')?.addEventListener('input', saveCreatorConfigs);
  document.getElementById('creator-questions-count')?.addEventListener('input', saveCreatorConfigs);
  document.getElementById('creator-include-final-round')?.addEventListener('change', onConfigChange);
  document.getElementById('creator-research-limit')?.addEventListener('input', saveCreatorConfigs);

  document.getElementById('creator-use-research')?.addEventListener('change', onConfigChange);
  document.getElementById('creator-use-search')?.addEventListener('change', onConfigChange);
  document.getElementById('creator-use-wikipedia')?.addEventListener('change', onConfigChange);
  document.getElementById('creator-use-perplexity')?.addEventListener('change', onConfigChange);
  document.getElementById('creator-use-url-reader')?.addEventListener('change', onConfigChange);
  document.getElementById('creator-perplexity-api-key')?.addEventListener('input', onConfigChange);
  document.getElementById('creator-search-api-key')?.addEventListener('input', onConfigChange);
  document.getElementById('creator-jina-api-key')?.addEventListener('input', onConfigChange);
  document.getElementById('creator-generation-mode')?.addEventListener('change', onConfigChange);
  document.getElementById('creator-use-theme-tools')?.addEventListener('change', onConfigChange);
  document.getElementById('creator-enable-audio')?.addEventListener('change', onConfigChange);
  document.getElementById('creator-enable-video')?.addEventListener('change', onConfigChange);
  document.getElementById('creator-use-reviewer')?.addEventListener('change', onConfigChange);
  document.getElementById('creator-use-factcheck')?.addEventListener('change', onConfigChange);
  document.getElementById('creator-autonomous-review')?.addEventListener('change', onConfigChange);
  document.getElementById('creator-reviewer-llm-media')?.addEventListener('change', onConfigChange);
  document.getElementById('creator-max-review-iterations')?.addEventListener('input', saveCreatorConfigs);

  // Main Pack Generation Trigger
  document.getElementById('creator-generate-btn')?.addEventListener('click', triggerPackGeneration);

  // Review Report — show report from header button
  document.getElementById('creator-show-report-btn')?.addEventListener('click', () => {
    if (lastReviewReport) {
      showReviewReport(lastReviewReport);
    }
  });

  // Review Report — continue to editor
  document.getElementById('review-report-continue-btn')?.addEventListener('click', () => {
    const reportPanel = document.getElementById('studio-review-report');
    if (reportPanel) reportPanel.classList.add('hidden');
    renderStudioEditor();
  });

  // Review Report — manual re-review/retry
  document.getElementById('review-report-retry-btn')?.addEventListener('click', triggerManualReReview);

  // Play and Export Buttons
  document.getElementById('studio-load-play-btn')?.addEventListener('click', () => compileAndLaunchPack(true));
  document.getElementById('studio-export-siq-btn')?.addEventListener('click', () => compileAndLaunchPack(false));

  // Edit Modal Buttons
  document.getElementById('modal-card-cancel')?.addEventListener('click', () => {
    document.getElementById('card-edit-modal')?.classList.add('hidden');
    if ((window as any).openedFromReport) {
      document.getElementById('studio-review-report')?.classList.remove('hidden');
      (window as any).openedFromReport = false;
    }
  });

  document.getElementById('modal-card-save')?.addEventListener('click', saveQuestionEdits);
  document.getElementById('modal-card-copilot')?.addEventListener('click', triggerCardCopilotRegen);
  document.getElementById('modal-card-factcheck')?.addEventListener('click', triggerCardFactCheck);

  // Load saved config values
  loadCreatorConfigs();
}

/**
 * Updates visual badges, collapsible containers, and the active pipeline summary bar in the Creator Studio sidebar.
 */
function updatePipelineUiState(): void {
  const providerText = (document.getElementById('provider-text') as HTMLSelectElement)?.value || 'mock';
  const mainApiKey = (document.getElementById('creator-api-key') as HTMLInputElement)?.value.trim() || '';
  const useResearch = (document.getElementById('creator-use-research') as HTMLInputElement)?.checked ?? true;
  const useWiki = (document.getElementById('creator-use-wikipedia') as HTMLInputElement)?.checked ?? true;
  const usePerplexity = (document.getElementById('creator-use-perplexity') as HTMLInputElement)?.checked ?? true;
  const useSearch = (document.getElementById('creator-use-search') as HTMLInputElement)?.checked ?? true;
  const useUrlReader = (document.getElementById('creator-use-url-reader') as HTMLInputElement)?.checked ?? true;
  const pplxKey = (document.getElementById('creator-perplexity-api-key') as HTMLInputElement)?.value.trim() || '';
  const braveKey = (document.getElementById('creator-search-api-key') as HTMLInputElement)?.value.trim() || '';
  const jinaKey = (document.getElementById('creator-jina-api-key') as HTMLInputElement)?.value.trim() || '';
  const genMode = (document.getElementById('creator-generation-mode') as HTMLSelectElement)?.value || 'plan-and-execute';
  const useThemeTools = (document.getElementById('creator-use-theme-tools') as HTMLInputElement)?.checked ?? true;
  const imgProvider = (document.getElementById('provider-images') as HTMLSelectElement)?.value || 'none';
  const enableAudio = (document.getElementById('creator-enable-audio') as HTMLInputElement)?.checked ?? true;
  const enableVideo = (document.getElementById('creator-enable-video') as HTMLInputElement)?.checked ?? true;
  const useReviewer = (document.getElementById('creator-use-reviewer') as HTMLInputElement)?.checked ?? true;
  const useFactCheck = (document.getElementById('creator-use-factcheck') as HTMLInputElement)?.checked ?? true;

  // 1. Toggle Research tools container visibility/opacity
  const researchToolsContainer = document.getElementById('research-tools-container');
  if (researchToolsContainer) {
    researchToolsContainer.style.display = useResearch ? 'flex' : 'none';
  }

  // 1b. Update Perplexity badge
  const pplxBadge = document.getElementById('perplexity-engine-badge');
  const canUsePplxAuto = providerText === 'openrouter' || mainApiKey.startsWith('sk-or-');
  if (pplxBadge) {
    if (!usePerplexity) {
      pplxBadge.textContent = t('studio_badge_off');
      pplxBadge.style.color = '#777';
      pplxBadge.style.background = 'rgba(255,255,255,0.06)';
    } else if (pplxKey) {
      pplxBadge.textContent = 'API Key ✓';
      pplxBadge.style.color = '#fbbf24';
      pplxBadge.style.background = 'rgba(251,191,36,0.18)';
    } else if (canUsePplxAuto) {
      pplxBadge.textContent = 'Auto (OR) ✓';
      pplxBadge.style.color = '#4ade80';
      pplxBadge.style.background = 'rgba(74,222,128,0.14)';
    } else {
      pplxBadge.textContent = t('studio_badge_need_key');
      pplxBadge.style.color = '#999';
      pplxBadge.style.background = 'rgba(255,255,255,0.06)';
    }
  }

  // 2. Update Web Search badge (Brave vs DuckDuckGo/Bing)
  const webBadge = document.getElementById('web-search-engine-badge');
  if (webBadge) {
    if (!useSearch) {
      webBadge.textContent = t('studio_badge_off');
      webBadge.style.color = '#777';
      webBadge.style.background = 'rgba(255,255,255,0.06)';
    } else if (braveKey) {
      webBadge.textContent = 'Brave ✓';
      webBadge.style.color = '#fbbf24';
      webBadge.style.background = 'rgba(251,191,36,0.15)';
    } else {
      webBadge.textContent = 'DDG / Bing';
      webBadge.style.color = '#00ffd5';
      webBadge.style.background = 'rgba(0,255,213,0.12)';
    }
  }

  // 3. Update URL Reader badge
  const readerBadge = document.getElementById('url-reader-engine-badge');
  if (readerBadge) {
    if (!useUrlReader) {
      readerBadge.textContent = t('studio_badge_off');
      readerBadge.style.color = '#777';
      readerBadge.style.background = 'rgba(255,255,255,0.06)';
    } else if (jinaKey) {
      readerBadge.textContent = 'Jina AI ✓';
      readerBadge.style.color = '#a06fff';
      readerBadge.style.background = 'rgba(160,111,255,0.18)';
    } else {
      readerBadge.textContent = t('studio_badge_parser');
      readerBadge.style.color = '#cbb3ff';
      readerBadge.style.background = 'rgba(160,111,255,0.12)';
    }
  }

  // 4. Show/hide per-theme tool toggle (only applicable in plan-and-execute mode)
  const themeToolsWrapper = document.getElementById('theme-tools-toggle-wrapper');
  if (themeToolsWrapper) {
    themeToolsWrapper.style.display = genMode === 'plan-and-execute' ? 'flex' : 'none';
  }

  // 5. Audio / Video select enable state
  const providerAudioEl = document.getElementById('provider-audio') as HTMLSelectElement | null;
  if (providerAudioEl) {
    providerAudioEl.disabled = !enableAudio;
    providerAudioEl.style.opacity = enableAudio ? '1' : '0.45';
  }
  const providerVideoEl = document.getElementById('provider-video') as HTMLSelectElement | null;
  if (providerVideoEl) {
    providerVideoEl.disabled = !enableVideo;
    providerVideoEl.style.opacity = enableVideo ? '1' : '0.45';
  }

  // 6. Reviewer sub-options visibility
  const reviewerSubWrapper = document.getElementById('reviewer-llm-media-wrapper');
  if (reviewerSubWrapper) {
    reviewerSubWrapper.style.display = useReviewer ? 'flex' : 'none';
  }

  const demo = providerText === 'mock';
  const imageProvider = (document.getElementById('provider-images') as HTMLSelectElement).value;
  const shareKey = document.getElementById('use-main-key-for-images') as HTMLInputElement;
  shareKey.disabled = !canShareImageKey(providerText, imageProvider);
  if (shareKey.disabled && !['none', 'unsplash'].includes(imageProvider)) {
    shareKey.checked = false;
    document.getElementById('image-api-key-container')!.style.display = 'block';
  }
  document.querySelector('.studio-sidebar')?.classList.toggle('demo-mode', demo);
  document.getElementById('model-name')?.parentElement?.classList.toggle('hidden', demo);
  document.getElementById('studio-advanced')?.classList.toggle('hidden', demo);
  const generate = document.getElementById('creator-generate-btn');
  if (generate) generate.textContent = demo ? t('studio_generate_demo') : t('studio_generate_pack');
  const cardCheck = document.getElementById('modal-card-factcheck') as HTMLButtonElement;
  cardCheck.disabled = demo;
  cardCheck.title = demo ? t('studio_card_factcheck_disabled_title') : '';

  // 7. Update active pipeline summary bar
  const summaryEl = document.getElementById('pipeline-active-summary');
  if (summaryEl) {
    if (demo) {
      summaryEl.textContent = t('studio_demo_summary');
      return;
    }
    const stages: string[] = [];
    if (useResearch) {
      const tools: string[] = [];
      if (useWiki) tools.push('Wiki/Fandom');
      if (usePerplexity && (pplxKey || canUsePplxAuto)) tools.push('Perplexity');
      if (useSearch) tools.push(braveKey ? 'Brave' : 'DDG');
      if (useUrlReader) tools.push('URL');
      stages.push(`${t('studio_pipeline_research')} (${tools.length > 0 ? tools.join('+') : t('studio_pipeline_research_llm_only')})`);
    } else {
      stages.push(t('studio_pipeline_no_research'));
    }

    if (genMode === 'plan-and-execute') {
      stages.push(useResearch && useThemeTools && (useWiki || useSearch || usePerplexity) ? t('studio_pipeline_themes_tools') : t('studio_pipeline_themes'));
    } else {
      stages.push(t('studio_pipeline_oneshot'));
    }

    const mediaParts: string[] = [];
    if (imgProvider !== 'none') mediaParts.push(t('studio_pipeline_images'));
    if (enableAudio) mediaParts.push(t('studio_pipeline_audio'));
    if (enableVideo) mediaParts.push(t('studio_pipeline_video'));
    if (useReviewer) {
      stages.push(useFactCheck && useResearch && (useWiki || useSearch || usePerplexity) ? t('studio_pipeline_review_facts') : t('studio_pipeline_review'));
    }
    if (mediaParts.length > 0) stages.push(mediaParts.join('/'));

    summaryEl.textContent = stages.join(' → ');
  }
}

/**
 * Save current studio configurations to localStorage
 */
let loadingCreatorConfig = false;
function saveCreatorConfigs(): void {
  if (loadingCreatorConfig) return;
  localStorage.setItem('sigame_creator_provider_text', (document.getElementById('provider-text') as HTMLSelectElement)?.value || 'mock');
  localStorage.setItem('sigame_creator_model_name', (document.getElementById('model-name') as HTMLInputElement)?.value || '');
  localStorage.setItem('sigame_creator_custom_endpoint', (document.getElementById('custom-endpoint') as HTMLInputElement)?.value || '');
  sessionStorage.setItem('sigame_creator_api_key', (document.getElementById('creator-api-key') as HTMLInputElement)?.value || '');
  localStorage.setItem('sigame_creator_provider_images', (document.getElementById('provider-images') as HTMLSelectElement)?.value || 'none');
  localStorage.setItem('sigame_creator_openrouter_image_model', (document.getElementById('openrouter-image-model') as HTMLInputElement)?.value || 'black-forest-labs/flux-schnell');
  localStorage.setItem('sigame_creator_provider_audio', (document.getElementById('provider-audio') as HTMLSelectElement)?.value || 'search');
  localStorage.setItem('sigame_creator_openrouter_audio_model', (document.getElementById('openrouter-audio-model') as HTMLInputElement)?.value || 'elevenlabs/text-to-speech');
  localStorage.setItem('sigame_creator_provider_video', (document.getElementById('provider-video') as HTMLSelectElement)?.value || 'search');
  localStorage.setItem('sigame_creator_openrouter_video_model', (document.getElementById('openrouter-video-model') as HTMLInputElement)?.value || 'luma/ray-v2');
  sessionStorage.setItem('sigame_creator_image_api_key', (document.getElementById('image-api-key') as HTMLInputElement)?.value || '');
  localStorage.setItem('sigame_creator_use_main_key', (document.getElementById('use-main-key-for-images') as HTMLInputElement)?.checked ? 'true' : 'false');
  localStorage.setItem('sigame_creator_use_research', (document.getElementById('creator-use-research') as HTMLInputElement)?.checked ? 'true' : 'false');
  localStorage.setItem('sigame_creator_use_search', (document.getElementById('creator-use-search') as HTMLInputElement)?.checked ? 'true' : 'false');
  localStorage.setItem('sigame_creator_use_wikipedia', (document.getElementById('creator-use-wikipedia') as HTMLInputElement)?.checked ? 'true' : 'false');
  localStorage.setItem('sigame_creator_use_perplexity', (document.getElementById('creator-use-perplexity') as HTMLInputElement)?.checked ? 'true' : 'false');
  localStorage.setItem('sigame_creator_use_url_reader', (document.getElementById('creator-use-url-reader') as HTMLInputElement)?.checked ? 'true' : 'false');
  localStorage.setItem('sigame_creator_use_theme_tools', (document.getElementById('creator-use-theme-tools') as HTMLInputElement)?.checked ? 'true' : 'false');
  localStorage.setItem('sigame_creator_enable_audio', (document.getElementById('creator-enable-audio') as HTMLInputElement)?.checked ? 'true' : 'false');
  localStorage.setItem('sigame_creator_enable_video', (document.getElementById('creator-enable-video') as HTMLInputElement)?.checked ? 'true' : 'false');
  localStorage.setItem('sigame_creator_use_reviewer', (document.getElementById('creator-use-reviewer') as HTMLInputElement)?.checked ? 'true' : 'false');
  localStorage.setItem('sigame_creator_use_factcheck', (document.getElementById('creator-use-factcheck') as HTMLInputElement)?.checked ? 'true' : 'false');
  localStorage.setItem('sigame_creator_autonomous_review', (document.getElementById('creator-autonomous-review') as HTMLInputElement)?.checked ? 'true' : 'false');
  localStorage.setItem('sigame_creator_reviewer_llm_media', (document.getElementById('creator-reviewer-llm-media') as HTMLInputElement)?.checked ? 'true' : 'false');
  localStorage.setItem('sigame_creator_max_review_iterations', (document.getElementById('creator-max-review-iterations') as HTMLInputElement)?.value || '3');
  localStorage.setItem('sigame_creator_research_limit', (document.getElementById('creator-research-limit') as HTMLInputElement)?.value || '20');
  localStorage.setItem('sigame_creator_generation_mode', (document.getElementById('creator-generation-mode') as HTMLSelectElement)?.value || 'plan-and-execute');
  localStorage.setItem('sigame_creator_rounds_count', (document.getElementById('creator-rounds-count') as HTMLInputElement)?.value || '3');
  localStorage.setItem('sigame_creator_themes_count', (document.getElementById('creator-themes-count') as HTMLInputElement)?.value || '4');
  localStorage.setItem('sigame_creator_questions_count', (document.getElementById('creator-questions-count') as HTMLInputElement)?.value || '5');
  localStorage.setItem('sigame_creator_include_final_round', (document.getElementById('creator-include-final-round') as HTMLInputElement)?.checked ? 'true' : 'false');
  sessionStorage.setItem('sigame_creator_perplexity_api_key', (document.getElementById('creator-perplexity-api-key') as HTMLInputElement)?.value || '');
  sessionStorage.setItem('sigame_creator_search_api_key', (document.getElementById('creator-search-api-key') as HTMLInputElement)?.value || '');
  sessionStorage.setItem('sigame_creator_jina_api_key', (document.getElementById('creator-jina-api-key') as HTMLInputElement)?.value || '');
}

/**
 * Load configurations from localStorage
 */
function loadCreatorConfigs(): void {
  loadingCreatorConfig = true;
  for (const key of ['api_key', 'image_api_key', 'perplexity_api_key', 'search_api_key', 'jina_api_key']) {
    localStorage.removeItem('sigame_creator_' + key);
  }
  const provider = localStorage.getItem('sigame_creator_provider_text') || 'mock';
  const model = localStorage.getItem('sigame_creator_model_name');
  const endpoint = localStorage.getItem('sigame_creator_custom_endpoint');
  const key = sessionStorage.getItem('sigame_creator_api_key');
  const imgProvider = localStorage.getItem('sigame_creator_provider_images') || 'none';
  const openrouterImageModel = localStorage.getItem('sigame_creator_openrouter_image_model') || 'black-forest-labs/flux-schnell';
  const audioProvider = localStorage.getItem('sigame_creator_provider_audio') || 'search';
  const openrouterAudioModel = localStorage.getItem('sigame_creator_openrouter_audio_model') || 'elevenlabs/text-to-speech';
  const videoProvider = localStorage.getItem('sigame_creator_provider_video') || 'search';
  const openrouterVideoModel = localStorage.getItem('sigame_creator_openrouter_video_model') || 'luma/ray-v2';
  const imgKey = sessionStorage.getItem('sigame_creator_image_api_key');
  const useMainKey = localStorage.getItem('sigame_creator_use_main_key') !== 'false';
  const useResearch = localStorage.getItem('sigame_creator_use_research') !== 'false';
  const useSearch = localStorage.getItem('sigame_creator_use_search') !== 'false';
  const useWikipedia = localStorage.getItem('sigame_creator_use_wikipedia') !== 'false';
  const usePerplexity = localStorage.getItem('sigame_creator_use_perplexity') !== 'false';
  const useUrlReader = localStorage.getItem('sigame_creator_use_url_reader') !== 'false';
  const useThemeTools = localStorage.getItem('sigame_creator_use_theme_tools') !== 'false';
  const enableAudio = localStorage.getItem('sigame_creator_enable_audio') !== 'false';
  const enableVideo = localStorage.getItem('sigame_creator_enable_video') !== 'false';
  const useReviewer = localStorage.getItem('sigame_creator_use_reviewer') !== 'false';
  const useFactCheck = localStorage.getItem('sigame_creator_use_factcheck') !== 'false';
  const autonomousReview = localStorage.getItem('sigame_creator_autonomous_review') === 'true';
  const useLlmMediaAnalysis = localStorage.getItem('sigame_creator_reviewer_llm_media') === 'true';
  const researchLimit = localStorage.getItem('sigame_creator_research_limit') || '20';
  const roundsCount = localStorage.getItem('sigame_creator_rounds_count') || '3';
  const themesCount = localStorage.getItem('sigame_creator_themes_count') || '4';
  const questionsCount = localStorage.getItem('sigame_creator_questions_count') || '5';

  const providerTextEl = document.getElementById('provider-text') as HTMLSelectElement;
  if (providerTextEl) {
    providerTextEl.value = provider;
    providerTextEl.dispatchEvent(new Event('change'));
  }

  if (model && !['gemini-1.5-flash', 'gemini-2.0-flash', 'claude-3-5-sonnet-20241022', 'google/gemini-2.5-flash'].includes(model)) (document.getElementById('model-name') as HTMLInputElement).value = model;
  if (endpoint) (document.getElementById('custom-endpoint') as HTMLInputElement).value = endpoint;
  if (key) (document.getElementById('creator-api-key') as HTMLInputElement).value = key;

  const useMainKeyEl = document.getElementById('use-main-key-for-images') as HTMLInputElement;
  if (useMainKeyEl) {
    useMainKeyEl.checked = useMainKey;
  }

  const providerImagesEl = document.getElementById('provider-images') as HTMLSelectElement;
  if (providerImagesEl) {
    providerImagesEl.value = imgProvider;
    providerImagesEl.dispatchEvent(new Event('change'));
  }

  if (openrouterImageModel) {
    const el = document.getElementById('openrouter-image-model') as HTMLInputElement;
    if (el) el.value = openrouterImageModel;
  }

  const providerAudioEl = document.getElementById('provider-audio') as HTMLSelectElement;
  if (providerAudioEl) {
    providerAudioEl.value = audioProvider;
    providerAudioEl.dispatchEvent(new Event('change'));
  }

  if (openrouterAudioModel) {
    const el = document.getElementById('openrouter-audio-model') as HTMLInputElement;
    if (el) el.value = openrouterAudioModel;
  }

  const providerVideoEl = document.getElementById('provider-video') as HTMLSelectElement;
  if (providerVideoEl) {
    providerVideoEl.value = videoProvider;
    providerVideoEl.dispatchEvent(new Event('change'));
  }

  if (openrouterVideoModel) {
    const el = document.getElementById('openrouter-video-model') as HTMLInputElement;
    if (el) el.value = openrouterVideoModel;
  }

  const useResearchEl = document.getElementById('creator-use-research') as HTMLInputElement;
  if (useResearchEl) useResearchEl.checked = useResearch;

  const useSearchEl = document.getElementById('creator-use-search') as HTMLInputElement;
  if (useSearchEl) useSearchEl.checked = useSearch;

  const useWikipediaEl = document.getElementById('creator-use-wikipedia') as HTMLInputElement;
  if (useWikipediaEl) useWikipediaEl.checked = useWikipedia;

  const usePerplexityEl = document.getElementById('creator-use-perplexity') as HTMLInputElement;
  if (usePerplexityEl) usePerplexityEl.checked = usePerplexity;

  const useUrlReaderEl = document.getElementById('creator-use-url-reader') as HTMLInputElement;
  if (useUrlReaderEl) useUrlReaderEl.checked = useUrlReader;

  const useThemeToolsEl = document.getElementById('creator-use-theme-tools') as HTMLInputElement;
  if (useThemeToolsEl) useThemeToolsEl.checked = useThemeTools;

  const enableAudioEl = document.getElementById('creator-enable-audio') as HTMLInputElement;
  if (enableAudioEl) enableAudioEl.checked = enableAudio;

  const enableVideoEl = document.getElementById('creator-enable-video') as HTMLInputElement;
  if (enableVideoEl) enableVideoEl.checked = enableVideo;

  const useReviewerEl = document.getElementById('creator-use-reviewer') as HTMLInputElement;
  if (useReviewerEl) useReviewerEl.checked = useReviewer;

  const useFactCheckEl = document.getElementById('creator-use-factcheck') as HTMLInputElement;
  if (useFactCheckEl) useFactCheckEl.checked = useFactCheck;

  const autonomousReviewEl = document.getElementById('creator-autonomous-review') as HTMLInputElement;
  if (autonomousReviewEl) autonomousReviewEl.checked = autonomousReview;

  const useLlmMediaEl = document.getElementById('creator-reviewer-llm-media') as HTMLInputElement;
  if (useLlmMediaEl) useLlmMediaEl.checked = useLlmMediaAnalysis;

  const researchLimitEl = document.getElementById('creator-research-limit') as HTMLInputElement;
  if (researchLimitEl) researchLimitEl.value = researchLimit;

  const maxReviewIterations = localStorage.getItem('sigame_creator_max_review_iterations') || '3';
  const maxReviewIterationsEl = document.getElementById('creator-max-review-iterations') as HTMLInputElement;
  if (maxReviewIterationsEl) maxReviewIterationsEl.value = maxReviewIterations;

  const generationMode = localStorage.getItem('sigame_creator_generation_mode') || 'plan-and-execute';
  const generationModeEl = document.getElementById('creator-generation-mode') as HTMLSelectElement;
  if (generationModeEl) generationModeEl.value = generationMode;

  const rCountEl = document.getElementById('creator-rounds-count') as HTMLInputElement;
  if (rCountEl) rCountEl.value = roundsCount;

  const tCountEl = document.getElementById('creator-themes-count') as HTMLInputElement;
  if (tCountEl) tCountEl.value = themesCount;

  const qCountEl = document.getElementById('creator-questions-count') as HTMLInputElement;
  if (qCountEl) qCountEl.value = questionsCount;

  const includeFinalRound = localStorage.getItem('sigame_creator_include_final_round') !== 'false';
  const includeFinalEl = document.getElementById('creator-include-final-round') as HTMLInputElement;
  if (includeFinalEl) includeFinalEl.checked = includeFinalRound;

  if (imgKey) (document.getElementById('image-api-key') as HTMLInputElement).value = imgKey;

  const perplexityApiKey = sessionStorage.getItem('sigame_creator_perplexity_api_key') || '';
  const perplexityApiKeyEl = document.getElementById('creator-perplexity-api-key') as HTMLInputElement;
  if (perplexityApiKeyEl) perplexityApiKeyEl.value = perplexityApiKey;

  const searchApiKey = sessionStorage.getItem('sigame_creator_search_api_key') || '';
  const searchApiKeyEl = document.getElementById('creator-search-api-key') as HTMLInputElement;
  if (searchApiKeyEl) searchApiKeyEl.value = searchApiKey;

  const jinaApiKey = sessionStorage.getItem('sigame_creator_jina_api_key') || '';
  const jinaApiKeyEl = document.getElementById('creator-jina-api-key') as HTMLInputElement;
  if (jinaApiKeyEl) jinaApiKeyEl.value = jinaApiKey;
  loadingCreatorConfig = false;

  updatePipelineUiState();
}

/**
 * Append a timestamped line to the generation log panel.
 */
function appendGenerationLog(emoji: string, message: string): void {
  const log = document.getElementById('generation-log');
  if (!log) return;

  // Remove placeholder on first real entry
  const placeholder = log.querySelector('div[data-placeholder]');
  if (placeholder) placeholder.remove();

  const now = new Date();
  const ts = `${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}:${String(now.getSeconds()).padStart(2,'0')}`;

  const line = document.createElement('div');
  line.style.cssText = 'display:flex;gap:8px;align-items:flex-start;animation:fadeInUp 0.25s ease;opacity:0;';
  line.innerHTML = `
    <span style="color:#555;flex-shrink:0;">[${ts}]</span>
    <span style="flex-shrink:0;">${emoji}</span>
    <span style="color:#d4d4d4;line-height:1.4;">${escapeHtml(message)}</span>
  `;
  log.appendChild(line);

  // Animate in
  requestAnimationFrame(() => { line.style.opacity = '1'; });

  // Auto-scroll to bottom
  log.scrollTop = log.scrollHeight;

  // Also update header status
  const status = document.getElementById('studio-loader-status');
  if (status) status.textContent = `${emoji} ${message}`;
}

function canShareImageKey(text: string, images: string): boolean {
  return (text === 'gemini' && images === 'gemini-imagen')
    || (text === 'openai' && images === 'openai-dalle')
    || (text === 'openrouter' && images === 'openrouter-images');
}

export function getCurrentGenerationConfig() {
  const provider = (document.getElementById('provider-text') as HTMLSelectElement)?.value as any;
  const modelName = (document.getElementById('model-name') as HTMLInputElement)?.value.trim();
  const apiKey = (document.getElementById('creator-api-key') as HTMLInputElement)?.value.trim();
  const customEndpoint = ['custom', 'openai', 'openrouter'].includes(provider)
    ? (document.getElementById('custom-endpoint') as HTMLInputElement)?.value.trim() : undefined;
  const roundsCount = parseInt((document.getElementById('creator-rounds-count') as HTMLInputElement)?.value) || 2;
  const themesCount = parseInt((document.getElementById('creator-themes-count') as HTMLInputElement)?.value) || 4;
  const questionsCount = parseInt((document.getElementById('creator-questions-count') as HTMLInputElement)?.value) || 5;
  const includeFinalRound = (document.getElementById('creator-include-final-round') as HTMLInputElement)?.checked ?? true;
  const language = (document.getElementById('creator-lang-select') as HTMLSelectElement)?.value as any;
  const useResearch = (document.getElementById('creator-use-research') as HTMLInputElement)?.checked ?? true;
  const useSearch = useResearch && ((document.getElementById('creator-use-search') as HTMLInputElement)?.checked || false);
  const useWikipedia = useResearch && ((document.getElementById('creator-use-wikipedia') as HTMLInputElement)?.checked || false);
  const usePerplexity = useResearch && ((document.getElementById('creator-use-perplexity') as HTMLInputElement)?.checked ?? true);
  const useUrlReader = useResearch && ((document.getElementById('creator-use-url-reader') as HTMLInputElement)?.checked ?? true);
  const useToolsInThemeGen = (document.getElementById('creator-use-theme-tools') as HTMLInputElement)?.checked ?? true;
  const enableAudio = (document.getElementById('creator-enable-audio') as HTMLInputElement)?.checked ?? true;
  const enableVideo = (document.getElementById('creator-enable-video') as HTMLInputElement)?.checked ?? true;
  const useReviewer = (document.getElementById('creator-use-reviewer') as HTMLInputElement)?.checked ?? true;
  const useFactCheck = useReviewer && ((document.getElementById('creator-use-factcheck') as HTMLInputElement)?.checked ?? true);
  const useLlmMediaAnalysis = useReviewer && ((document.getElementById('creator-reviewer-llm-media') as HTMLInputElement)?.checked || false);
  const autonomousReview = useReviewer && !!(document.getElementById('creator-autonomous-review') as HTMLInputElement)?.checked;
  const maxResearchSteps = parseInt((document.getElementById('creator-research-limit') as HTMLInputElement)?.value) || 20;

  const providerImagesEl = document.getElementById('provider-images') as HTMLSelectElement;
  const providerImages = providerImagesEl ? providerImagesEl.value as any : 'none';

  const useMainKeyForImagesEl = document.getElementById('use-main-key-for-images') as HTMLInputElement;
  const useMainKey = useMainKeyForImagesEl ? useMainKeyForImagesEl.checked : true;
  const rawImageApiKey = (document.getElementById('image-api-key') as HTMLInputElement)?.value.trim() || '';
  // For 'unsplash' (free search cascade), only use rawImageApiKey if provided (never pass the LLM API key to Unsplash)
  const imageApiKey = useMainKey && canShareImageKey(provider, providerImages) ? apiKey : rawImageApiKey;

  const openrouterImageModelEl = document.getElementById('openrouter-image-model') as HTMLInputElement;
  const openrouterImageModel = openrouterImageModelEl ? openrouterImageModelEl.value.trim() : 'black-forest-labs/flux-schnell';

  const providerAudioEl = document.getElementById('provider-audio') as HTMLSelectElement;
  const providerAudio = providerAudioEl ? providerAudioEl.value as any : 'search';

  const openrouterAudioModelEl = document.getElementById('openrouter-audio-model') as HTMLInputElement;
  const openrouterAudioModel = openrouterAudioModelEl ? openrouterAudioModelEl.value.trim() : 'elevenlabs/text-to-speech';

  const providerVideoEl = document.getElementById('provider-video') as HTMLSelectElement;
  const providerVideo = providerVideoEl ? providerVideoEl.value as any : 'search';

  const openrouterVideoModelEl = document.getElementById('openrouter-video-model') as HTMLInputElement;
  const openrouterVideoModel = openrouterVideoModelEl ? openrouterVideoModelEl.value.trim() : 'luma/ray-v2';

  const generationMode = (document.getElementById('creator-generation-mode') as HTMLSelectElement)?.value as any || 'plan-and-execute';
  const maxReviewIterations = parseInt((document.getElementById('creator-max-review-iterations') as HTMLInputElement)?.value) || 3;

  return {
    providerText: provider,
    modelName,
    apiKey,
    customEndpoint,
    providerImages,
    openrouterImageModel,
    providerAudio,
    openrouterAudioModel,
    providerVideo,
    openrouterVideoModel,
    imageApiKey,
    roundsCount,
    themesCount,
    questionsCount,
    includeFinalRound,
    language,
    useResearch,
    useSearch,
    useWikipedia,
    usePerplexity,
    useUrlReader,
    useToolsInThemeGen,
    useFactCheck,
    useReviewer,
    useLlmMediaAnalysis,
    autonomousReview,
    maxResearchSteps,
    maxReviewIterations,
    generationMode,
    disableAudio: !enableAudio,
    disableVideo: !enableVideo,
    perplexityApiKey: (document.getElementById('creator-perplexity-api-key') as HTMLInputElement)?.value.trim() || undefined,
    searchApiKey: (document.getElementById('creator-search-api-key') as HTMLInputElement)?.value.trim() || undefined,
    jinaApiKey: (document.getElementById('creator-jina-api-key') as HTMLInputElement)?.value.trim() || undefined,
  };
}

/**
 * Handle Pack Generation by calling AI Service
 */
async function triggerPackGeneration(): Promise<void> {
  const prompt = (document.getElementById('creator-prompt-input') as HTMLTextAreaElement)?.value.trim();
  const config = getCurrentGenerationConfig();
  
  const uiRu = getLanguage() === 'ru';
  if (config.providerText === 'custom' && !config.customEndpoint) {
    alert(uiRu ? 'Укажите Base URL локального сервера.' : 'Enter the local server Base URL.');
    return;
  }
  if (!['mock', 'custom'].includes(config.providerText) && !config.apiKey) {
    alert(uiRu ? 'Пожалуйста, введите API Ключ!' : 'Please enter your API Key!');
    return;
  }

  if (!prompt && config.providerText !== 'mock') {
    alert(uiRu ? 'Введите промпт или тему!' : 'Please enter a prompt or topic!');
    return;
  }

  const invalid = document.querySelector<HTMLInputElement>('.studio-sidebar input[type=number]:invalid');
  if (invalid) { invalid.reportValidity(); return; }
  if (!canReplaceDraft()) return;
  if (config.providerText !== 'mock') {
    if (['openai-dalle', 'gemini-imagen', 'openrouter-images'].includes(config.providerImages) && !config.imageApiKey) {
      alert(uiRu
        ? 'В расширенных настройках укажите ключ для генерации изображений или отключите её.'
        : 'Enter an image generation API key in Advanced settings or disable image generation.');
      return;
    }
    if (config.providerText !== 'openrouter' && (config.providerAudio === 'openrouter-audio' || config.providerVideo === 'openrouter-video')) {
      alert(uiRu
        ? 'Для генерации звука и видео через OpenRouter выберите OpenRouter как провайдера или включите поиск медиа.'
        : 'Select OpenRouter as the main provider for OpenRouter audio/video generation, or switch to media search.');
      return;
    }
    if (creatorFiles.length && config.generationMode === 'one-shot') {
      const images = creatorFiles.filter(file => file.type.startsWith('image/')).slice(0, 10);
      const note = uiRu
        ? `Провайдер ${config.providerText} может получить имена, размеры и типы файлов (${creatorFiles.length}), а также изображения (${images.length}).`
        : `Provider ${config.providerText} may receive file names, sizes, and types (${creatorFiles.length}), plus up to ${images.length} images.`;
      if (!confirm([note, ...images.map(file => file.name), uiRu ? 'Продолжить?' : 'Continue?'].join('\n'))) return;
    }
  }
  const finalConfig = { ...config, prompt: prompt || (uiRu ? 'Демо' : 'Demo') };
  document.getElementById('studio-editor')?.classList.add('hidden');
  document.getElementById('studio-review-report')?.classList.add('hidden');
  document.getElementById('studio-welcome')?.classList.add('hidden');
  document.getElementById('studio-loader')?.classList.remove('hidden');
  document.getElementById('generation-log')?.replaceChildren();
  setStudioBusy(true);

  // Skip Stage 1 (Research & Fact Review) only when:
  // 1. Mock provider is selected, OR
  // 2. Stage 1 ("Этап 1. Сбор и проверка фактов") is explicitly unchecked by the user
  if (config.providerText === 'mock' || !config.useResearch) {
    await generatePackWithFacts('', finalConfig);
    return;
  }

  // Phase 1: Research only
  const loader = document.getElementById('studio-loader');
  const logPanel = document.getElementById('generation-log');
  const welcome = document.getElementById('studio-welcome');
  if (loader) loader.classList.remove('hidden');
  if (welcome) welcome.classList.add('hidden');
  if (logPanel) logPanel.innerHTML = `<div style="color:#555;font-style:italic;" data-placeholder>${uiRu ? '// Инициализация исследования темы...' : '// Initializing topic research...'}</div>`;

  const status = document.getElementById('studio-loader-status');
  if (status) {
    status.textContent = uiRu ? '🔍 Исследование темы...' : '🔍 Researching topic...';
  }

  try {
    const researchFacts = await aiGeneratorService.researchTopic(
      finalConfig,
      (emoji, msg) => appendGenerationLog(emoji, msg)
    );

    if (!researchFacts || !researchFacts.trim()) {
      appendGenerationLog('⚠️', uiRu ? 'Факты не найдены, перехожу к генерации...' : 'No facts found, proceeding to generation...');
      // Skip review panel since facts are empty
      await generatePackWithFacts('', finalConfig);
    } else {
      showResearchReview(researchFacts, finalConfig);
    }
  } catch (err: any) {
    setStudioBusy(false);
    console.error('Error in research phase:', err);
    appendGenerationLog('❌', err.message || (uiRu ? 'Ошибка сбора фактов' : 'Research failed'));
    appendGenerationLog('💡', uiRu
      ? 'Исследование остановлено: подтверждённых источников нет. Проверьте VPN/поиск или отключите Research Agent.'
      : 'Research stopped: no verified sources were available. Check network/search access or disable Research Agent.');
    if (loader) loader.classList.add('hidden');
    if (welcome) {
      welcome.classList.remove('hidden');
      let errorCard = document.getElementById('studio-research-error');
      if (!errorCard) {
        errorCard = document.createElement('div');
        errorCard.id = 'studio-research-error';
        errorCard.style.cssText = 'max-width:680px;margin:24px auto 0;padding:16px 20px;border:1px solid rgba(255,90,120,0.55);border-radius:10px;background:rgba(120,20,45,0.18);color:#ffb8c5;text-align:left;';
        welcome.appendChild(errorCard);
      }
      errorCard.replaceChildren();
      const errorText = document.createElement('div');
      errorText.textContent = (uiRu ? '❌ Исследование не завершено: ' : '❌ Research did not complete: ') + (err.message || t('studio_unknown_error'));
      errorCard.appendChild(errorText);

      const errorHint = document.createElement('div');
      errorHint.style.cssText = 'margin-top:8px;color:#e7b8c2;font-size:0.9em;';
      errorHint.textContent = uiRu
        ? 'Проверьте VPN/поиск или выберите один из вариантов продолжения.'
        : 'Check VPN/search access or choose one of the recovery options.';
      errorCard.appendChild(errorHint);

      const errorActions = document.createElement('div');
      errorActions.style.cssText = 'display:flex;gap:10px;flex-wrap:wrap;margin-top:14px;';
      const retryButton = document.createElement('button');
      retryButton.className = 'btn btn-sec';
      retryButton.textContent = uiRu ? '🔁 Повторить исследование' : '🔁 Retry research';
      retryButton.onclick = () => { errorCard?.remove(); triggerPackGeneration(); };
      errorActions.appendChild(retryButton);

      const fallbackButton = document.createElement('button');
      fallbackButton.className = 'btn btn-ghost';
      fallbackButton.textContent = uiRu ? '⚠️ Продолжить без внешней проверки' : '⚠️ Continue without external research';
      fallbackButton.title = uiRu
        ? 'Модель сможет использовать только свои знания; факты не будут подтверждены источниками.'
        : 'The model will use its own knowledge; facts will not be source-verified.';
      fallbackButton.onclick = () => {
        const researchEl = document.getElementById('creator-use-research') as HTMLInputElement | null;
        if (researchEl) researchEl.checked = false;
        saveCreatorConfigs();
        updatePipelineUiState();
        errorCard?.remove();
        triggerPackGeneration();
      };
      errorActions.appendChild(fallbackButton);
      errorCard.appendChild(errorActions);
    }
    const statusEl = document.getElementById('studio-loader-status');
    if (statusEl) statusEl.textContent = uiRu ? '❌ Исследование не завершено' : '❌ Research did not complete';
  }
}

let _pendingDraftPlan: import('./services/ai/PlanTypes').GenerationPlan | null = null;

function syncReviewLogMirror(): void {
  const mainLog = document.getElementById('generation-log');
  const mirrorLog = document.getElementById('review-agent-log-mirror');
  const badge = document.getElementById('review-agent-log-badge');
  if (mainLog && mirrorLog) {
    mirrorLog.innerHTML = mainLog.innerHTML;
    mirrorLog.scrollTop = mirrorLog.scrollHeight;
    if (badge) {
      const count = mainLog.children.length;
      badge.textContent = getLanguage() === 'ru'
        ? `${count} шагов — нажмите, чтобы развернуть ▾`
        : `${count} steps — click to expand ▾`;
    }
  }
}

/**
 * Display the review panel with research facts and interactive plan checkpoint for human verification and edits.
 */
function showResearchReview(facts: string, config: any): void {
  const loader = document.getElementById('studio-loader');
  const reviewPanel = document.getElementById('studio-research-review');
  
  if (loader) loader.classList.add('hidden');
  if (reviewPanel) reviewPanel.classList.remove('hidden');

  syncReviewLogMirror();

  const factsTextarea = document.getElementById('review-facts-content') as HTMLTextAreaElement;
  const commentInput = document.getElementById('review-comment-input') as HTMLTextAreaElement;
  const statusDiv = document.getElementById('review-refine-status');

  if (factsTextarea) factsTextarea.value = facts;
  if (commentInput) commentInput.value = '';
  if (statusDiv) statusDiv.innerHTML = '';

  _pendingGenConfig = config;
  _pendingDraftPlan = null;

  const refineBtn = document.getElementById('review-refine-btn');
  const confirmBtn = document.getElementById('review-confirm-btn');
  const cancelBtn = document.getElementById('review-cancel-btn');
  const rebuildPlanBtn = document.getElementById('review-rebuild-plan-btn');

  if (refineBtn) {
    refineBtn.onclick = () => { triggerFactRefinement(); };
  }
  if (confirmBtn) {
    confirmBtn.onclick = () => { confirmResearchAndGenerate(); };
  }
  if (cancelBtn) {
    cancelBtn.onclick = () => { cancelResearchReview(); };
  }
  if (rebuildPlanBtn) {
    rebuildPlanBtn.onclick = () => {
      const currentFacts = (document.getElementById('review-facts-content') as HTMLTextAreaElement)?.value || facts;
      buildAndRenderPlanForReview(currentFacts, _pendingGenConfig);
    };
  }

  const planSection = document.getElementById('review-plan-section');
  if (config.generationMode === 'one-shot') {
    if (planSection) planSection.style.display = 'none';
  } else {
    if (planSection) planSection.style.display = 'flex';
    buildAndRenderPlanForReview(facts, config);
  }
}

/**
 * Builds a draft GenerationPlan from the current facts and renders an interactive editor in #review-plan-container.
 */
async function buildAndRenderPlanForReview(facts: string, config: any): Promise<void> {
  const container = document.getElementById('review-plan-container');
  const statusEl = document.getElementById('review-plan-status');
  const rebuildBtn = document.getElementById('review-rebuild-plan-btn') as HTMLButtonElement | null;
  const confirmBtn = document.getElementById('review-confirm-btn') as HTMLButtonElement | null;
  if (!container || !config) return;

  const isRu = getLanguage() === 'ru';
  const spinnerHtml = `<span class="loader-spinner" style="display:inline-block;width:12px;height:12px;border:2px solid rgba(160,111,255,0.25);border-top:2px solid #a06fff;border-radius:50%;animation:spin 0.8s linear infinite;margin-right:7px;vertical-align:middle;"></span>`;

  if (rebuildBtn) {
    rebuildBtn.disabled = true;
    rebuildBtn.style.opacity = '0.6';
    rebuildBtn.innerHTML = isRu ? '⏳ Генерация плана...' : '⏳ Building plan...';
  }
  if (confirmBtn) {
    confirmBtn.disabled = true;
    confirmBtn.style.opacity = '0.65';
    confirmBtn.innerHTML = isRu ? '⏳ Подождите, строим план тем...' : '⏳ Building theme plan...';
  }
  if (statusEl) {
    statusEl.innerHTML = `${spinnerHtml}<span style="color:#d8c7ff;">${isRu ? 'Агент анализирует факты, придумывает темы раундов и распределяет ответы...' : 'Agent is building round/theme plan & allocating answers...'}</span>`;
  }

  // Prominent visual loader card inside #review-plan-container so the user clearly sees work in progress
  container.innerHTML = `
    <div id="plan-loading-card" style="background:rgba(160,111,255,0.06);border:1px dashed rgba(160,111,255,0.35);border-radius:8px;padding:24px 20px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;text-align:center;">
      <div class="loader-spinner" style="width:28px;height:28px;border:3px solid rgba(160,111,255,0.2);border-top:3px solid #a06fff;border-radius:50%;animation:spin 0.8s linear infinite;"></div>
      <div id="plan-loading-step-text" style="font-size:0.92em;font-weight:600;color:#d8c7ff;">
        ${isRu ? '📋 Этап 2: ИИ-агент проектирует структуру раундов и тем по собранным фактам...' : '📋 Stage 2: AI Agent is designing rounds and themes from collected facts...'}
      </div>
      <div style="font-size:0.78em;color:#888;max-width:520px;">
        ${isRu ? 'Назначаем архетипы тем (текст, музыка, визуал, цитаты) и предварительно распределяем ответы без дубликатов' : 'Assigning theme archetypes and pre-allocating unique answers'}
      </div>
    </div>
  `;

  try {
    const plan = await aiGeneratorService.buildPlan(
      facts,
      config,
      (emoji, msg) => {
        appendGenerationLog(emoji, msg);
        syncReviewLogMirror();
        if (statusEl) {
          statusEl.innerHTML = `${spinnerHtml}<span style="color:#d8c7ff;">${emoji} ${escapeHtml(msg)}</span>`;
        }
        const stepTextEl = document.getElementById('plan-loading-step-text');
        if (stepTextEl) {
          stepTextEl.textContent = `${emoji} ${msg}`;
        }
      }
    );
    _pendingDraftPlan = plan;
    renderInteractivePlanCheckpoint(plan, isRu);
    if (statusEl) {
      statusEl.innerHTML = `<span style="color:#4ade80;font-weight:600;">${isRu
        ? `✅ План построен автоматически: ${plan.rounds.length} раунда(ов), ${plan.totalThemes} тем. Проверьте или отредактируйте темы ниже и нажмите «Подтвердить»!`
        : `✅ Plan built automatically: ${plan.rounds.length} rounds, ${plan.totalThemes} themes. Review or edit below and click Confirm!`}</span>`;
    }
  } catch (e: any) {
    console.warn('Failed to build interactive plan preview:', e);
    container.innerHTML = '';
    if (statusEl) {
      statusEl.textContent = isRu
        ? `⚠️ Не удалось построить предпросмотр плана (${e.message || 'ошибка'}). План будет создан автоматически при запуске.`
        : `⚠️ Plan preview failed (${e.message || 'error'}). It will be built automatically on start.`;
    }
  } finally {
    if (rebuildBtn) {
      rebuildBtn.disabled = false;
      rebuildBtn.style.opacity = '1';
      rebuildBtn.innerHTML = isRu ? '🔄 Пересобрать план по фактам' : '🔄 Rebuild plan from facts';
    }
    if (confirmBtn) {
      confirmBtn.disabled = false;
      confirmBtn.style.opacity = '1';
      confirmBtn.innerHTML = isRu ? '✅ Подтвердить и генерировать вопросы' : '✅ Confirm & Generate Questions';
    }
  }
}

/**
 * Renders the interactive round/theme/archetype editor inside #review-plan-container.
 */
function renderInteractivePlanCheckpoint(plan: import('./services/ai/PlanTypes').GenerationPlan, isRu: boolean): void {
  const container = document.getElementById('review-plan-container');
  if (!container) return;
  container.innerHTML = '';

  const archetypeOptions: Array<{ value: import('./services/ai/PlanTypes').ThemeArchetype; label: string }> = [
    { value: 'standard', label: isRu ? '📝 Стандарт (текст + своя игра)' : '📝 Standard' },
    { value: 'visual',   label: isRu ? '🖼️ Визуал (по кадру/фото)' : '🖼️ Visual (Image)' },
    { value: 'audio',    label: isRu ? '🎵 Музыка (аудио-трек 30с)' : '🎵 Audio (iTunes/Track)' },
    { value: 'video',    label: isRu ? '🎬 Видео (клип/отрывок)' : '🎬 Video (YouTube)' },
    { value: 'quotes',   label: isRu ? '💬 Цитаты / Тексты' : '💬 Quotes / Lyrics' },
    { value: 'select',   label: isRu ? '🔢 Тест (с вариантами)' : '🔢 Multiple Choice' },
  ];

  plan.rounds.forEach((round, rIdx) => {
    const isFinal = Boolean(round.isFinal);
    const roundCard = document.createElement('div');
    roundCard.style.cssText = isFinal
      ? 'background:rgba(251,191,36,0.05);border:1px solid rgba(251,191,36,0.32);border-radius:8px;padding:12px;display:flex;flex-direction:column;gap:8px;'
      : 'background:rgba(0,0,0,0.28);border:1px solid rgba(255,255,255,0.08);border-radius:8px;padding:12px;display:flex;flex-direction:column;gap:8px;';

    // Round Header
    const roundHeader = document.createElement('div');
    roundHeader.style.cssText = 'display:flex;align-items:center;gap:8px;justify-content:space-between;flex-wrap:wrap;';

    const roundTitleWrap = document.createElement('div');
    roundTitleWrap.style.cssText = 'display:flex;align-items:center;gap:8px;flex:1;';
    const badge = document.createElement('span');
    badge.style.cssText = isFinal
      ? 'font-size:0.75em;font-weight:700;color:#fbbf24;background:rgba(251,191,36,0.18);padding:3px 8px;border-radius:5px;white-space:nowrap;'
      : 'font-size:0.75em;font-weight:700;color:#a06fff;background:rgba(160,111,255,0.15);padding:3px 8px;border-radius:5px;white-space:nowrap;';
    badge.textContent = isFinal
      ? (isRu ? `🏆 ФИНАЛ (по 1 вопр. в теме)` : `🏆 FINAL (1 Q/theme)`)
      : (isRu ? `Раунд ${rIdx + 1}` : `Round ${rIdx + 1}`);

    const roundNameInput = document.createElement('input');
    roundNameInput.type = 'text';
    roundNameInput.value = round.roundName;
    roundNameInput.style.cssText = 'flex:1;background:#12131c;color:#fff;border:1px solid rgba(160,111,255,0.25);padding:5px 9px;border-radius:5px;font-size:0.86em;font-weight:600;outline:none;';
    roundNameInput.oninput = () => { round.roundName = roundNameInput.value; };

    roundTitleWrap.appendChild(badge);
    roundTitleWrap.appendChild(roundNameInput);

    const actionsWrap = document.createElement('div');
    actionsWrap.style.cssText = 'display:flex;align-items:center;gap:6px;';

    const toggleFinalBtn = document.createElement('button');
    toggleFinalBtn.className = 'btn';
    toggleFinalBtn.style.cssText = isFinal
      ? 'background:rgba(251,191,36,0.2);border:1px solid rgba(251,191,36,0.5);color:#fde68a;padding:4px 9px;border-radius:5px;font-size:0.73em;cursor:pointer;white-space:nowrap;'
      : 'background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.12);color:#9ca3af;padding:4px 9px;border-radius:5px;font-size:0.73em;cursor:pointer;white-space:nowrap;';
    toggleFinalBtn.textContent = isFinal
      ? (isRu ? '🏆 Финал ✓' : '🏆 Final ✓')
      : (isRu ? 'Сделать финалом' : 'Make Final');
    toggleFinalBtn.title = isRu
      ? 'В финальном раунде игроки по очереди отбрасывают темы, и в каждой теме генерируется ровно 1 финальный вопрос со ставкой'
      : 'In the Final Round players ban themes until 1 remains (1 question per theme)';
    toggleFinalBtn.onclick = () => {
      round.isFinal = !round.isFinal;
      round.themes.forEach(t => { t.isFinalQuestion = Boolean(round.isFinal); });
      renderInteractivePlanCheckpoint(plan, isRu);
    };

    const addThemeBtn = document.createElement('button');
    addThemeBtn.className = 'btn';
    addThemeBtn.style.cssText = 'background:rgba(0,255,213,0.1);border:1px solid rgba(0,255,213,0.3);color:#00ffd5;padding:4px 10px;border-radius:5px;font-size:0.75em;cursor:pointer;white-space:nowrap;';
    addThemeBtn.textContent = isRu ? '+ Тема' : '+ Theme';
    addThemeBtn.onclick = () => {
      round.themes.push({
        roundIndex: rIdx,
        themeIndex: round.themes.length,
        themeName: isRu ? `Новая тема ${round.themes.length + 1}` : `New Theme ${round.themes.length + 1}`,
        concept: isRu ? 'Интересные факты по теме' : 'Interesting facts on the topic',
        archetype: 'standard',
        candidateAnswers: [],
        isFinalQuestion: Boolean(round.isFinal),
        status: 'pending',
        reviewIterations: 0,
      });
      renderInteractivePlanCheckpoint(plan, isRu);
    };

    actionsWrap.appendChild(toggleFinalBtn);
    actionsWrap.appendChild(addThemeBtn);
    roundHeader.appendChild(roundTitleWrap);
    roundHeader.appendChild(actionsWrap);
    roundCard.appendChild(roundHeader);

    // Themes Grid
    const themesList = document.createElement('div');
    themesList.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fill, minmax(290px, 1fr));gap:8px;';

    round.themes.forEach((theme, tIdx) => {
      const themeBox = document.createElement('div');
      themeBox.style.cssText = 'background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.07);border-radius:6px;padding:8px;display:flex;flex-direction:column;gap:5px;';

      // Top row: Theme Name + Archetype + Delete
      const topRow = document.createElement('div');
      topRow.style.cssText = 'display:flex;align-items:center;gap:5px;';

      const tNameInput = document.createElement('input');
      tNameInput.type = 'text';
      tNameInput.value = theme.themeName;
      tNameInput.placeholder = isRu ? 'Название темы' : 'Theme name';
      tNameInput.style.cssText = 'flex:1;min-width:0;background:#0d0e17;color:#e5e7eb;border:1px solid rgba(255,255,255,0.12);padding:4px 7px;border-radius:4px;font-size:0.8em;font-weight:600;outline:none;';
      tNameInput.oninput = () => { theme.themeName = tNameInput.value; };

      const archSelect = document.createElement('select');
      archSelect.style.cssText = 'background:#0d0e17;color:#cbb3ff;border:1px solid rgba(160,111,255,0.28);padding:3px 5px;border-radius:4px;font-size:0.72em;outline:none;max-width:130px;cursor:pointer;';
      for (const opt of archetypeOptions) {
        const o = document.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        if ((theme.archetype || 'standard') === opt.value) o.selected = true;
        archSelect.appendChild(o);
      }
      archSelect.onchange = () => { theme.archetype = archSelect.value as any; };

      const delBtn = document.createElement('button');
      delBtn.textContent = '✕';
      delBtn.title = isRu ? 'Удалить тему' : 'Remove theme';
      delBtn.style.cssText = 'background:transparent;border:none;color:#ef4444;cursor:pointer;font-size:0.82em;padding:2px 5px;opacity:0.75;';
      delBtn.onclick = () => {
        if (round.themes.length <= 1) return;
        round.themes.splice(tIdx, 1);
        renderInteractivePlanCheckpoint(plan, isRu);
      };

      topRow.appendChild(tNameInput);
      topRow.appendChild(archSelect);
      topRow.appendChild(delBtn);

      // Concept row
      const conceptInput = document.createElement('input');
      conceptInput.type = 'text';
      conceptInput.value = theme.concept || '';
      conceptInput.placeholder = isRu ? 'О чём вопросы в этой теме (концепт)...' : 'Theme concept...';
      conceptInput.style.cssText = 'width:100%;box-sizing:border-box;background:transparent;color:#9ca3af;border:none;border-bottom:1px dashed rgba(255,255,255,0.1);padding:2px 4px;font-size:0.73em;outline:none;';
      conceptInput.oninput = () => { theme.concept = conceptInput.value; };

      // Pre-allocated candidate answers row
      const answersInput = document.createElement('input');
      answersInput.type = 'text';
      answersInput.value = (theme.candidateAnswers || []).join(', ');
      answersInput.placeholder = isRu ? 'Целевые ответы через запятую (необязательно)...' : 'Candidate answers (comma-separated)...';
      answersInput.title = isRu
        ? 'Предварительно распределённые ответы для этой темы (чтобы темы гарантированно не повторяли друг друга)'
        : 'Pre-allocated candidate answers for this theme to prevent cross-theme duplicates';
      answersInput.style.cssText = 'width:100%;box-sizing:border-box;background:rgba(0,255,213,0.03);color:#6faea5;border:1px solid rgba(0,255,213,0.1);border-radius:3px;padding:3px 6px;font-size:0.69em;outline:none;';
      answersInput.oninput = () => {
        theme.candidateAnswers = answersInput.value
          .split(',')
          .map(s => s.trim())
          .filter(Boolean);
      };

      themeBox.appendChild(topRow);
      themeBox.appendChild(conceptInput);
      themeBox.appendChild(answersInput);
      themesList.appendChild(themeBox);
    });

    roundCard.appendChild(themesList);
    container.appendChild(roundCard);
  });
}

/**
 * Trigger AI fact refinement based on current facts and user instructions.
 */
async function triggerFactRefinement(): Promise<void> {
  const factsTextarea = document.getElementById('review-facts-content') as HTMLTextAreaElement;
  const commentInput = document.getElementById('review-comment-input') as HTMLTextAreaElement;
  const statusDiv = document.getElementById('review-refine-status');
  const refineBtn = document.getElementById('review-refine-btn') as HTMLButtonElement;

  if (!factsTextarea || !_pendingGenConfig) return;

  const currentFacts = factsTextarea.value;
  const comment = commentInput ? commentInput.value.trim() : '';

  const isRu = getLanguage() === 'ru';

  if (refineBtn) {
    refineBtn.disabled = true;
    refineBtn.style.opacity = '0.6';
    refineBtn.innerHTML = isRu ? '🔄 Обработка...' : '🔄 Processing...';
  }

  if (statusDiv) {
    statusDiv.style.color = '#a06fff';
    statusDiv.innerHTML = `<span class="loader-spinner" style="display:inline-block;width:10px;height:10px;border:2px solid rgba(160,111,255,0.2);border-top:2px solid #a06fff;border-radius:50%;animation:spin 0.8s linear infinite;margin-right:6px;vertical-align:middle;"></span>` + 
      (isRu ? 'ИИ дорабатывает факты...' : 'AI is refining facts...');
  }

  try {
    const refinedFacts = await aiGeneratorService.refineFacts(
      currentFacts,
      comment,
      _pendingGenConfig,
      (emoji, msg) => {
        if (statusDiv) {
          statusDiv.innerHTML = `${emoji} ${msg}`;
        }
      }
    );

    factsTextarea.value = refinedFacts;
    if (commentInput) commentInput.value = '';
    
    if (statusDiv) {
      statusDiv.style.color = '#10b981';
      statusDiv.textContent = isRu ? '✅ Готово!' : '✅ Done!';
    }
  } catch (err: any) {
    console.error('Fact refinement error:', err);
    if (statusDiv) {
      statusDiv.style.color = '#ef4444';
      statusDiv.textContent = (isRu ? 'Ошибка: ' : 'Error: ') + (err.message || 'Unknown error');
    }
  } finally {
    if (refineBtn) {
      refineBtn.disabled = false;
      refineBtn.style.opacity = '1';
      refineBtn.innerHTML = isRu ? '🔄 Уточнить факты через AI' : '🔄 Refine facts via AI';
    }
  }
}

/**
 * Explicitly approve facts and initiate question/round generation.
 */
async function confirmResearchAndGenerate(): Promise<void> {
  const factsTextarea = document.getElementById('review-facts-content') as HTMLTextAreaElement;
  const reviewPanel = document.getElementById('studio-research-review');
  const loader = document.getElementById('studio-loader');

  if (!factsTextarea || !_pendingGenConfig) return;

  const approvedFacts = factsTextarea.value;

  if (reviewPanel) reviewPanel.classList.add('hidden');
  if (loader) loader.classList.remove('hidden');

  const uiRu = getLanguage() === 'ru';
  const logPanel = document.getElementById('generation-log');
  if (logPanel) {
    // Preserve research phase logs — add a separator
    logPanel.innerHTML += `<div style="color:#a06fff;font-weight:bold;margin-top:12px;border-top:1px dashed rgba(160,111,255,0.3);padding-top:10px;">${uiRu ? '🚀 Генерация вопросов на основе подтверждённых фактов...' : '🚀 Generating questions from verified facts...'}</div>`;
  }

  const status = document.getElementById('studio-loader-status');
  if (status) {
    status.textContent = uiRu ? '🚀 Генерация пака вопросов...' : '🚀 Generating questions...';
  }

  if (_pendingDraftPlan && _pendingDraftPlan.rounds && _pendingDraftPlan.rounds.length > 0) {
    _pendingGenConfig.presetPlan = _pendingDraftPlan;
  }

  const approvedConfig = _pendingGenConfig;
  _pendingGenConfig = null;
  await generatePackWithFacts(approvedFacts, approvedConfig);
}

/**
 * Handle review cancellation.
 */
function cancelResearchReview(): void {
  _pendingGenConfig = null;
  setStudioBusy(false);
  const reviewPanel = document.getElementById('studio-research-review');
  const welcome = document.getElementById('studio-welcome');
  const editor = document.getElementById('studio-editor');

  if (reviewPanel) reviewPanel.classList.add('hidden');

  if (creatorPack) {
    if (editor) editor.classList.remove('hidden');
    renderStudioEditor();
  } else {
    if (welcome) welcome.classList.remove('hidden');
  }
}

/**
 * Run final full question/round generation using pre-approved facts.
 */
async function generatePackWithFacts(presetFacts: string, config: any): Promise<void> {
  const loader = document.getElementById('studio-loader');
  const welcome = document.getElementById('studio-welcome');

  try {
    const finalConfig = { ...config, presetFacts };

    const { pack, reviewReport } = await aiGeneratorService.generatePack(
      finalConfig,
      creatorFiles,
      (emoji, msg) => appendGenerationLog(emoji, msg)
    );

    if (!pack.rounds.some(r => r.themes.some(t => t.questions.length))) {
      throw new Error(getLanguage() === 'ru'
        ? 'Модель не вернула ни одного вопроса. Попробуйте другую модель или уменьшите размер пака.'
        : 'The model returned no questions. Try another model or reduce the pack size.');
    }
    creatorPack = pack;
    saveStudioDraft();
    activeRoundIndex = 0;

    // Keep the generation config for "Add round" button
    const { prompt, presetFacts: facts, presetPlan, sessionId } = finalConfig;
    (window as any)._lastGenerationConfig = { prompt, presetFacts: facts, presetPlan, sessionId };
    (window as any)._lastResearchFacts = presetFacts;

    // Save the log HTML so it can be reopened
    const logPanel = document.getElementById('generation-log');
    if (logPanel) (window as any)._lastGenerationLogHTML = logPanel.innerHTML;

    // Show Review Report if available, otherwise go straight to editor
    if (reviewReport) {
      lastReviewReport = reviewReport;
      const showReportBtn = document.getElementById('creator-show-report-btn');
      const badge = document.getElementById('creator-report-badge');
      if (showReportBtn) showReportBtn.classList.remove('hidden');
      if (badge) badge.textContent = String(reviewReport.totalRemaining);

      if (reviewReport.issues.length > 0) {
        showReviewReport(reviewReport);
      } else {
        renderStudioEditor();
      }
    } else {
      lastReviewReport = null;
      const showReportBtn = document.getElementById('creator-show-report-btn');
      if (showReportBtn) showReportBtn.classList.add('hidden');
      renderStudioEditor();
    }
  } catch (err: any) {
    const uiRu = getLanguage() === 'ru';
    console.error('Error generating pack:', err);
    appendGenerationLog('❌', err.message || (uiRu ? 'Ошибка генерации' : 'Generation failed'));
    appendGenerationLog('💡', uiRu
      ? 'Проверьте консоль для деталей. Можно закрыть окно и попробовать снова.'
      : 'Check the console for details. You can close this view and try again.');

    // Remove spinner, keep log visible
    const spinnerEl = loader?.querySelector('.loader-spinner') as HTMLElement;
    if (spinnerEl) spinnerEl.style.display = 'none';
    const statusEl = document.getElementById('studio-loader-status');
    if (statusEl) statusEl.textContent = uiRu ? 'Генерация завершилась с ошибкой' : 'Generation failed';
    alert(err.message || (uiRu ? 'Ошибка генерации' : 'Generation failed'));
    loader?.classList.add('hidden');
    if (spinnerEl) spinnerEl.style.display = '';
    if (creatorPack) renderStudioEditor();
    else welcome?.classList.remove('hidden');
  } finally {
    setStudioBusy(false);
  }
}

/**
 * Toggle overlay showing the last generation log
 */
function toggleLastLog(): void {
  const savedHTML = (window as any)._lastGenerationLogHTML;
  if (!savedHTML) return;

  const existing = document.getElementById('log-overlay');
  if (existing) { existing.remove(); return; }

  const overlay = document.createElement('div');
  overlay.id = 'log-overlay';
  overlay.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.75);z-index:9000;display:flex;align-items:center;justify-content:center;animation:fadeIn 0.2s ease;';
  overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };

  const panel = document.createElement('div');
  panel.style.cssText = 'background:#0d0e17;border:1px solid rgba(255,255,255,0.1);border-radius:12px;width:700px;max-width:90vw;max-height:80vh;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 20px 60px rgba(0,0,0,0.5);';

  const header = document.createElement('div');
  header.style.cssText = 'display:flex;align-items:center;justify-content:space-between;padding:14px 18px;border-bottom:1px solid rgba(255,255,255,0.08);';
  const uiRu = getLanguage() === 'ru';
  header.innerHTML = `
    <div style="display:flex;align-items:center;gap:10px;">
      <span style="font-size:1.1em;">📋</span>
      <strong style="color:#ccc;font-size:0.95em;">${uiRu ? 'Лог последней генерации' : 'Last generation log'}</strong>
    </div>
    <button onclick="document.getElementById('log-overlay').remove()" style="background:transparent;border:none;color:#666;font-size:1.2em;cursor:pointer;padding:2px 6px;">✕</button>
  `;

  // Assemble panel in correct order
  panel.appendChild(header);

  // Sources section
  const sources: string[] = (window as any)._lastResearchSources || [];
  if (sources.length > 0) {
    const sourcesDiv = document.createElement('div');
    sourcesDiv.style.cssText = 'padding:10px 16px;border-bottom:1px solid rgba(255,255,255,0.06);background:rgba(0,255,213,0.03);';
    sourcesDiv.innerHTML = `
      <div style="font-size:0.78em;color:#888;margin-bottom:6px;text-transform:uppercase;letter-spacing:0.5px;">${uiRu ? `🌐 Источники Research Agent (${sources.length})` : `🌐 Research Agent sources (${sources.length})`}</div>
      ${sources.map((s: string) => {
        try {
          const u = new URL(s);
          return `<a href="${s}" target="_blank" style="display:block;font-size:0.78em;color:#00ffd5;text-decoration:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding:2px 0;" title="${s}">${u.hostname}${u.pathname.slice(0,60)}</a>`;
        } catch { return ''; }
      }).join('')}
    `;
    panel.appendChild(sourcesDiv);
  }

  // Facts preview section (collapsible)
  const researchFacts: string = (window as any)._lastResearchFacts || '';
  if (researchFacts) {
    const factsSection = document.createElement('div');
    factsSection.style.cssText = 'border-bottom:1px solid rgba(255,255,255,0.06);';

    const factsToggle = document.createElement('div');
    factsToggle.style.cssText = 'padding:8px 16px;cursor:pointer;display:flex;align-items:center;gap:8px;background:rgba(100,200,100,0.04);user-select:none;';
    factsToggle.innerHTML = `<span style="font-size:0.82em;color:#888;">${uiRu ? `📄 Найденные факты (${researchFacts.length} симв.) — нажми для просмотра` : `📄 Collected facts (${researchFacts.length} chars) — click to view`}</span><span class="facts-arrow" style="color:#666;margin-left:auto;">▼</span>`;

    const factsBody = document.createElement('pre');
    factsBody.style.cssText = 'display:none;padding:10px 16px;font-family:inherit;font-size:0.78em;color:#9ca;white-space:pre-wrap;word-break:break-word;max-height:200px;overflow-y:auto;background:rgba(0,0,0,0.2);margin:0;';
    factsBody.textContent = researchFacts.substring(0, 3000) + (researchFacts.length > 3000 ? (uiRu ? '\n...(обрезано)' : '\n...(truncated)') : '');

    factsToggle.onclick = () => {
      const visible = factsBody.style.display !== 'none';
      factsBody.style.display = visible ? 'none' : 'block';
      const arrow = factsToggle.querySelector('.facts-arrow');
      if (arrow) arrow.textContent = visible ? '▼' : '▲';
    };

    factsSection.appendChild(factsToggle);
    factsSection.appendChild(factsBody);
    panel.appendChild(factsSection);
  }

  // Log section
  const logDiv = document.createElement('div');
  logDiv.style.cssText = 'flex:1;overflow-y:auto;padding:14px 16px;font-family:"JetBrains Mono","Fira Code",monospace;font-size:0.82em;display:flex;flex-direction:column;gap:5px;';
  logDiv.innerHTML = savedHTML;
  panel.appendChild(logDiv);

  overlay.appendChild(panel);
  document.body.appendChild(overlay);
}

/**
 * Show a prompt modal for generating an extra round via AI
 */
async function generateExtraRound(): Promise<void> {
  const uiRu = getLanguage() === 'ru';
  const baseCfg = { ...(window as any)._lastGenerationConfig, ...getCurrentGenerationConfig() };
  if (!baseCfg || !creatorPack) {
    alert(uiRu ? 'Сначала сгенерируйте пак через AI или импортируйте существующий!' : 'Generate or import a pack first!');
    return;
  }
  
  if (baseCfg.providerText === 'custom' && !baseCfg.customEndpoint) {
    alert(uiRu ? 'Укажите Base URL локального сервера в панели генератора.' : 'Enter the local server Base URL in the generator sidebar.');
    return;
  }
  if (!['mock', 'custom'].includes(baseCfg.providerText) && !baseCfg.apiKey) {
    alert(uiRu ? 'Пожалуйста, введите API Ключ в левой панели!' : 'Please enter your API Key in the left panel!');
    return;
  }

  // Show prompt modal with ignore context checkbox
  const result = await showAiPromptModal(
    uiRu ? '🤖 Генерация нового раунда' : '🤖 Generate new round',
    uiRu ? 'О чём будет этот раунд?' : 'What should this round be about?',
    baseCfg.prompt || '',
    uiRu ? 'Например: Музыкальные хиты 90-х, или оставь пустым для той же тематики' : 'e.g. 90s music hits, or leave empty for the same topic',
    true // show Ignore Context checkbox
  );
  if (result === null) return; // user cancelled

  const topicText = result.text.trim();
  const ignoreContext = result.ignoreContext;

  const logPanel = document.getElementById('generation-log');
  if (logPanel) logPanel.innerHTML = `<div style="color:#555;font-style:italic;" data-placeholder>${uiRu ? '// Генерация дополнительного раунда в фоне...' : '// Generating extra round in the background...'}</div>`;

  const roundConfig = { ...baseCfg, ...getCurrentGenerationConfig(), prompt: topicText || baseCfg.prompt || creatorPack.packageName, presetPlan: undefined, includeFinalRound: false };
  if (ignoreContext) {
    roundConfig.presetFacts = "";
    // Keep sessionId to append to the same memory stream, but it won't be constrained by previous facts.
  }

  const targetPack = creatorPack;
  const tempRoundIndex = regularRoundInsertionIndex(targetPack);

  // Show a global floating indicator
  const globalIndicator = document.createElement('div');
  globalIndicator.id = `bg-gen-round-${tempRoundIndex}`;
  globalIndicator.style.cssText = 'position:fixed;bottom:20px;right:20px;background:rgba(160,111,255,0.15);border:1px solid rgba(160,111,255,0.4);border-radius:8px;padding:12px 20px;display:flex;align-items:center;gap:12px;color:#cbb3ff;z-index:9000;box-shadow:0 10px 30px rgba(0,0,0,0.5);backdrop-filter:blur(10px);cursor:pointer;';
  globalIndicator.innerHTML = `
    <div class="loader-spinner" style="width:16px;height:16px;border:2px solid rgba(160,111,255,0.2);border-top:2px solid #a06fff;border-radius:50%;animation:spin 0.8s linear infinite;"></div>
    <span style="font-size:0.9em;font-weight:bold;">${uiRu ? 'Генерация раунда...' : 'Generating round...'}</span>
  `;
  globalIndicator.title = uiRu ? 'Нажмите, чтобы открыть лог генерации' : 'Click to open generation log';
  globalIndicator.onclick = () => {
    const loader = document.getElementById('studio-loader');
    const editor = document.getElementById('studio-editor');
    if (loader && editor) {
      loader.classList.remove('hidden');
      editor.classList.add('hidden');
    }
  };
  document.body.appendChild(globalIndicator);

  // Provide a "Close" button in the loader overlay so they can hide it again
  const loader = document.getElementById('studio-loader');
  if (loader && !loader.querySelector('#bg-hide-loader-btn')) {
    const hideBtn = document.createElement('button');
    hideBtn.id = 'bg-hide-loader-btn';
    hideBtn.className = 'btn btn-ghost';
    hideBtn.style.cssText = 'position:absolute;top:20px;right:20px;z-index:10;';
    hideBtn.textContent = uiRu ? '🔽 Свернуть лог' : '🔽 Hide log';
    hideBtn.onclick = () => {
      const editor = document.getElementById('studio-editor');
      loader.classList.add('hidden');
      if (editor) editor.classList.remove('hidden');
    };
    loader.appendChild(hideBtn);
    loader.style.position = 'relative'; // ensure absolute positioning works
  }

  try {
    const newRound = await aiGeneratorService.generateAdditionalRound(
      roundConfig,
      tempRoundIndex,
      creatorPack, // Pass full context to avoid duplicates
      (emoji, msg) => appendGenerationLog(emoji, msg)
    );
    
    if (logPanel) (window as any)._lastGenerationLogHTML = logPanel.innerHTML;
    
    if (creatorPack !== targetPack) return;
    activeRoundIndex = regularRoundInsertionIndex(targetPack);
    targetPack.rounds.splice(activeRoundIndex, 0, newRound);

    // Auto-match uploaded media
    const folderInput = document.getElementById('creator-folder-input') as HTMLInputElement;
    if (folderInput && folderInput.files && folderInput.files.length > 0) {
      newRound.themes.forEach(theme => {
        aiGeneratorService.enrichFilesInTheme(theme, Array.from(folderInput.files!));
      });
    }

    renderStudioEditor();
  } catch (err: any) {
    appendGenerationLog('❌', err.message || (uiRu ? 'Ошибка генерации раунда' : 'Round generation failed'));
    if (creatorPack === targetPack) {
      renderStudioEditor();
      alert(err.message || (uiRu ? 'Не удалось добавить раунд.' : 'Failed to add round.'));
    }
  } finally {
    globalIndicator.remove();
  }
}

/**
 * Show modal to generate a single AI theme into the given round
 */
async function showGenerateThemeModal(roundIndex: number): Promise<void> {
  const uiRu = getLanguage() === 'ru';
  const baseCfg = { ...(window as any)._lastGenerationConfig, ...getCurrentGenerationConfig() };
  if (!baseCfg || !creatorPack) {
    alert(uiRu ? 'Сначала сгенерируйте пак через AI или импортируйте существующий!' : 'Generate or import a pack first!');
    return;
  }

  if (baseCfg.providerText === 'custom' && !baseCfg.customEndpoint) {
    alert(uiRu ? 'Укажите Base URL локального сервера в панели генератора.' : 'Enter the local server Base URL in the generator sidebar.');
    return;
  }
  if (!['mock', 'custom'].includes(baseCfg.providerText) && !baseCfg.apiKey) {
    alert(uiRu ? 'Пожалуйста, введите API Ключ в левой панели!' : 'Please enter your API Key in the left panel!');
    return;
  }

  const result = await showAiPromptModal(
    uiRu ? '🎯 Генерация новой темы' : '🎯 Generate new theme',
    uiRu ? 'О чём будет эта тема?' : 'What should this theme be about?',
    baseCfg.prompt || '',
    uiRu ? 'Например: Дискография Серёги Пирата' : 'e.g. Oscar-winning sci-fi films',
    true // show Ignore Context checkbox
  );
  if (result === null || !result.text.trim()) return;

  const topicText = result.text.trim();
  const ignoreContext = result.ignoreContext;

  const logPanel = document.getElementById('generation-log');
  if (logPanel) logPanel.innerHTML = `<div style="color:#555;font-style:italic;" data-placeholder>${uiRu ? '// Генерация темы в фоне...' : '// Generating theme in the background...'}</div>`;

  const themeConfig = { ...baseCfg, ...getCurrentGenerationConfig(), presetPlan: undefined };
  if (ignoreContext) {
    themeConfig.presetFacts = "";
  }

  const targetRound = creatorPack.rounds[roundIndex];
  const tempThemeIndex = targetRound.themes.length;
  if (targetRound.isFinal) themeConfig.questionsCount = 1;

  // Show a global floating indicator
  const globalIndicator = document.createElement('div');
  globalIndicator.id = `bg-gen-theme-${roundIndex}-${tempThemeIndex}`;
  globalIndicator.style.cssText = 'position:fixed;bottom:20px;right:20px;background:rgba(0,255,213,0.15);border:1px solid rgba(0,255,213,0.4);border-radius:8px;padding:12px 20px;display:flex;align-items:center;gap:12px;color:#a1fff0;z-index:9000;box-shadow:0 10px 30px rgba(0,0,0,0.5);backdrop-filter:blur(10px);cursor:pointer;';
  globalIndicator.innerHTML = `
    <div class="loader-spinner" style="width:16px;height:16px;border:2px solid rgba(0,255,213,0.2);border-top:2px solid #00ffd5;border-radius:50%;animation:spin 0.8s linear infinite;"></div>
    <span style="font-size:0.9em;font-weight:bold;">${uiRu ? 'Генерация темы...' : 'Generating theme...'}</span>
  `;
  globalIndicator.title = uiRu ? 'Нажмите, чтобы открыть лог генерации' : 'Click to open generation log';
  globalIndicator.onclick = () => {
    const loader = document.getElementById('studio-loader');
    const editor = document.getElementById('studio-editor');
    if (loader && editor) {
      loader.classList.remove('hidden');
      editor.classList.add('hidden');
    }
  };
  document.body.appendChild(globalIndicator);

  // Provide a "Close" button in the loader overlay so they can hide it again
  const loader = document.getElementById('studio-loader');
  if (loader && !loader.querySelector('#bg-hide-loader-btn')) {
    const hideBtn = document.createElement('button');
    hideBtn.id = 'bg-hide-loader-btn';
    hideBtn.className = 'btn btn-ghost';
    hideBtn.style.cssText = 'position:absolute;top:20px;right:20px;z-index:10;';
    hideBtn.textContent = uiRu ? '🔽 Свернуть лог' : '🔽 Hide log';
    hideBtn.onclick = () => {
      const editor = document.getElementById('studio-editor');
      loader.classList.add('hidden');
      if (editor) editor.classList.remove('hidden');
    };
    loader.appendChild(hideBtn);
    loader.style.position = 'relative'; // ensure absolute positioning works
  }

  try {
    const newTheme = await aiGeneratorService.generateAdditionalTheme(
      themeConfig,
      topicText,
      creatorPack!,
      (emoji, msg) => appendGenerationLog(emoji, msg)
    );
    if (logPanel) (window as any)._lastGenerationLogHTML = logPanel.innerHTML;
    
    if (!creatorPack?.rounds.includes(targetRound)) return;
    if (targetRound.isFinal && newTheme.questions.length) {
      newTheme.questions = newTheme.questions.slice(0, 1);
      newTheme.questions[0].score = 1000;
    }
    targetRound.themes.push(newTheme);
    
    // Auto-match any uploaded sidebar files to the new theme's questions
    if (creatorFiles.length > 0) {
      aiGeneratorService.enrichFilesInTheme(newTheme, creatorFiles);
    }
    
    renderStudioEditor();
  } catch (err: any) {
    appendGenerationLog('❌', err.message || (uiRu ? 'Ошибка генерации темы' : 'Theme generation failed'));
    if (creatorPack?.rounds.includes(targetRound)) {
      renderStudioEditor();
      alert(err.message || (uiRu ? 'Не удалось добавить тему.' : 'Failed to add theme.'));
    }
  } finally {
    globalIndicator.remove();
  }
}

/**
 * Reusable AI prompt modal — returns user input string or null if cancelled
 */
function showAiPromptModal(
  title: string,
  label: string,
  defaultValue: string,
  placeholder: string,
  showIgnoreContext?: boolean
): Promise<{ text: string, ignoreContext: boolean } | null> {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.7);z-index:9500;display:flex;align-items:center;justify-content:center;animation:fadeIn 0.15s ease;';

    const panel = document.createElement('div');
    panel.style.cssText = 'background:#13141f;border:1px solid rgba(160,111,255,0.3);border-radius:14px;width:520px;max-width:92vw;padding:28px;box-shadow:0 20px 60px rgba(0,0,0,0.6);display:flex;flex-direction:column;gap:16px;';

    const uiRu = getLanguage() === 'ru';
    const checkboxHtml = showIgnoreContext ? `
      <div style="display:flex;align-items:center;gap:8px;margin-top:4px;">
        <input type="checkbox" id="ai-modal-ignore-context" style="cursor:pointer;">
        <label for="ai-modal-ignore-context" style="font-size:0.85em;color:#aaa;cursor:pointer;">
          ${uiRu ? '🔄 Игнорировать предыдущий контекст пака' : '🔄 Ignore previous pack context'}
        </label>
      </div>
    ` : '';

    panel.innerHTML = `
      <div style="display:flex;align-items:center;gap:10px;">
        <h3 style="margin:0;font-size:1.15em;color:#cbb3ff;font-weight:700;">${title}</h3>
      </div>
      <label style="font-size:0.85em;color:#aaa;">${label}</label>
      <textarea id="ai-modal-input"
        placeholder="${placeholder}"
        style="width:100%;height:90px;background:#0d0e17;color:white;border:1px solid rgba(160,111,255,0.3);padding:10px 12px;border-radius:8px;outline:none;resize:none;font-family:inherit;font-size:0.92em;box-sizing:border-box;line-height:1.5;"
      >${defaultValue}</textarea>
      ${checkboxHtml}
      <div style="display:flex;gap:10px;justify-content:flex-end;">
        <button id="ai-modal-cancel" style="padding:9px 20px;border-radius:7px;background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.1);color:#aaa;cursor:pointer;font-size:0.9em;">${t('cancel')}</button>
        <button id="ai-modal-ok" style="padding:9px 22px;border-radius:7px;background:linear-gradient(135deg,#a06fff,#ff7096);border:none;color:white;font-weight:bold;cursor:pointer;font-size:0.9em;">${uiRu ? '✨ Сгенерировать' : '✨ Generate'}</button>
      </div>
    `;

    overlay.appendChild(panel);
    document.body.appendChild(overlay);

    const textarea = panel.querySelector('#ai-modal-input') as HTMLTextAreaElement;
    textarea?.focus();
    textarea?.select();

    const cleanup = (result: string | null) => {
      let ignoreContext = false;
      if (result !== null && showIgnoreContext) {
        const cb = panel.querySelector('#ai-modal-ignore-context') as HTMLInputElement;
        ignoreContext = cb?.checked || false;
      }
      overlay.remove();
      resolve(result !== null ? { text: result, ignoreContext } : null);
    };

    panel.querySelector('#ai-modal-cancel')?.addEventListener('click', () => cleanup(null));
    panel.querySelector('#ai-modal-ok')?.addEventListener('click', () => cleanup(textarea?.value ?? ''));
    overlay.addEventListener('click', (e) => { if (e.target === overlay) cleanup(null); });
    textarea?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) cleanup(textarea.value);
      if (e.key === 'Escape') cleanup(null);
    });
  });
}

/**
 * Triggers manual re-review of the current pack from the review report panel.
 */
async function triggerManualReReview(): Promise<void> {
  const isRu = getLanguage() === 'ru';
  if (!creatorPack || !confirm(isRu
    ? 'Повторное ревью может удалить дубли, изменить цены и число вопросов. Продолжить?'
    : 'Re-running review may remove duplicates and change prices or question counts. Continue?')) return;
  setStudioBusy(true);
  const reportPanel = document.getElementById('studio-review-report');
  const loader = document.getElementById('studio-loader');
  const logPanel = document.getElementById('generation-log');

  if (reportPanel) reportPanel.classList.add('hidden');
  if (loader) loader.classList.remove('hidden');

  const status = document.getElementById('studio-loader-status');
  if (status) {
    status.textContent = isRu ? '🔄 Запуск повторного ревью...' : '🔄 Launching re-review...';
  }

  if (logPanel) {
    const savedHTML = (window as any)._lastGenerationLogHTML || logPanel.innerHTML;
    logPanel.innerHTML = savedHTML + `<div style="color:#ffa050;font-weight:bold;margin-top:15px;border-top:1px dashed rgba(255,160,80,0.3);padding-top:10px;">🔄 ${isRu ? 'Запуск повторного ревью...' : 'Manual Re-review Started...'}</div>`;
  }

  const config = {
    ...getCurrentGenerationConfig(),
    presetPlan: (window as any)._lastGenerationConfig?.presetPlan,
    prompt: (window as any)._lastGenerationConfig?.prompt || creatorPack.packageName,
  };

  try {
    const report = await aiGeneratorService.reviewPack(
      structuredClone(creatorPack),
      config,
      (emoji, msg) => appendGenerationLog(emoji, msg)
    );

    const reviewed = report.pack ?? creatorPack;

    // Generate/enrich media assets and match with local uploaded files for new/updated questions
    await aiGeneratorService.generateMediaForPack(
      reviewed,
      config,
      creatorFiles,
      (emoji, msg) => appendGenerationLog(emoji, msg)
    );

    creatorPack = reviewed;
    lastReviewReport = report;
    const showReportBtn = document.getElementById('creator-show-report-btn');
    const badge = document.getElementById('creator-report-badge');
    if (showReportBtn) showReportBtn.classList.remove('hidden');
    if (badge) badge.textContent = String(report.totalRemaining);

    // Save the log HTML so the appended logs are also saved
    if (logPanel) (window as any)._lastGenerationLogHTML = logPanel.innerHTML;

    // Render updated editor so the changes are visible
    renderStudioEditor();

    showReviewReport(report);
  } catch (err: any) {
    console.error('Manual re-review failed:', err);
    appendGenerationLog('❌', err.message || (isRu ? 'Ошибка ревью' : 'Review failed'));
    if (logPanel) (window as any)._lastGenerationLogHTML = logPanel.innerHTML;
    if (loader) loader.classList.add('hidden');
    if (reportPanel) reportPanel.classList.remove('hidden');
    alert(err.message || (isRu ? 'Ошибка ревью' : 'Review failed'));
  } finally {
    setStudioBusy(false);
  }
}

/**
 * Triggers an AI fix for a single issue in the review report.
 */
async function triggerAIReviewFix(issueIndex: number, report: import('./services/ai/types').ReviewReport): Promise<void> {
  const issue = report.issues[issueIndex];
  if (!issue || !creatorPack) return;

  const isRu = getLanguage() === 'ru';
  const packLang = ((document.getElementById('creator-lang-select') as HTMLSelectElement)?.value === 'en' ? 'en' : 'ru') as 'ru' | 'en';
  const provider = (document.getElementById('provider-text') as HTMLSelectElement)?.value as any;
  const modelName = (document.getElementById('model-name') as HTMLInputElement)?.value.trim();
  const apiKey = (document.getElementById('creator-api-key') as HTMLInputElement)?.value.trim();
  const { customEndpoint } = getCurrentGenerationConfig();
  
  if (!['mock', 'custom'].includes(provider) && !apiKey) {
    alert(isRu ? 'Пожалуйста, введите API Ключ в боковой панели!' : 'Please enter an API Key in the sidebar!');
    return;
  }

  // Set loading state on button
  const btn = document.querySelector(`.review-report-aifix-btn[data-idx="${issueIndex}"]`);
  if (btn) {
    btn.innerHTML = isRu ? '⏳ Обработка...' : '⏳ Processing...';
    btn.setAttribute('disabled', 'true');
  }

  const config = {
    providerText: provider,
    modelName,
    apiKey,
    customEndpoint,
    language: packLang,
  } as any;

  try {
    const success = await aiGeneratorService.fixSpecificIssue(
      creatorPack,
      issue,
      config,
      () => {}
    );

    if (success) {
      issue.autoFixed = true;
      report.totalRemaining--;
      report.totalFixed++;
      showReviewReport(report);
      // Re-render the editor in background so changes are reflected
      renderStudioEditor();
    } else {
      alert(isRu ? 'Не удалось исправить проблему. Попробуйте еще раз или исправьте вручную.' : 'Failed to fix issue. Please try again or fix manually.');
      if (btn) {
        btn.innerHTML = isRu ? '🤖 ИИ Фикс' : '🤖 AI Fix';
        btn.removeAttribute('disabled');
      }
    }
  } catch (e: any) {
    console.error('AI Fix failed:', e);
    alert((isRu ? 'Ошибка: ' : 'Error: ') + e.message);
    if (btn) {
      btn.innerHTML = isRu ? '🤖 ИИ Фикс' : '🤖 AI Fix';
      btn.removeAttribute('disabled');
    }
  }
}

/**
 * Show the Reviewer Agent report panel between generation log and editor.
 */
function showReviewReport(report: import('./services/ai/types').ReviewReport): void {
  const loader = document.getElementById('studio-loader');
  const reportPanel = document.getElementById('studio-review-report');
  if (!reportPanel) { renderStudioEditor(); return; }

  if (loader) loader.classList.add('hidden');
  reportPanel.classList.remove('hidden');

  // Build summary
  const isRu = getLanguage() === 'ru';
  const unverified = report.issues.filter(i => !i.autoFixed && i.unverified).length;
  const approved = report.issues.every(i => i.autoFixed || (!i.unverified && i.severity !== 'high'));
  const badge = document.getElementById('creator-report-badge');
  if (badge) badge.textContent = String(report.totalRemaining);
  const summaryEl = document.getElementById('review-report-summary');
  const detailsEl = document.getElementById('review-report-details');

  if (summaryEl) {
    const statusColor = approved ? '#10b981' : report.totalRemaining > 0 ? '#f59e0b' : '#10b981';
    const statusIcon = approved ? '✅' : report.totalRemaining > 0 ? '⚠️' : '✅';
    const statusText = approved
      ? (isRu ? 'Проверка завершена' : 'Review complete')
      : (isRu ? `Осталось ${report.totalRemaining} нерешённых проблем` : `${report.totalRemaining} issues remain`);

    summaryEl.innerHTML = `
      <div style="display:flex;align-items:center;gap:12px;margin-bottom:16px;">
        <div style="font-size:2em;">${statusIcon}</div>
        <div>
          <div style="font-size:1.1em;font-weight:bold;color:${statusColor};">${statusText}</div>
          <div style="font-size:0.85em;color:#888;margin-top:3px;">
            ${isRu ? `Итераций ревью: ${report.iterationsUsed} · Исправлено: ${report.totalFixed} · Осталось: ${report.totalRemaining} · Не проверено: ${unverified}` : `Iterations: ${report.iterationsUsed} · Fixed: ${report.totalFixed} · Remaining: ${report.totalRemaining} · Unverified: ${unverified}`}
          </div>
        </div>
      </div>
    `;
  }

  if (detailsEl && report.issues.length > 0) {
    const layerLabels: Record<number, string> = {
      0: isRu ? 'Структура' : 'Structure',
      1: isRu ? 'Пак' : 'Pack',
      2: isRu ? 'Раунд' : 'Round',
      3: isRu ? 'Тема' : 'Theme',
      4: isRu ? 'Исправление' : 'Fix',
      5: isRu ? 'Медиа' : 'Media',
      6: isRu ? 'Качество' : 'Quality',
      7: isRu ? 'Факты' : 'Facts',
    };
    const severityColors: Record<string, string> = { high: '#ef4444', low: '#f59e0b', info: '#6b7280' };
    const severityLabels: Record<string, string> = {
      high: isRu ? 'Критично' : 'High',
      low: isRu ? 'Замечание' : 'Low',
      info: isRu ? 'Инфо' : 'Info',
    };

    const sortedIssues = [...report.issues].sort((a, b) => {
      if (a.autoFixed && !b.autoFixed) return 1;
      if (!a.autoFixed && b.autoFixed) return -1;
      return 0;
    });

    detailsEl.innerHTML = sortedIssues.map((issue) => {
      const originalIdx = report.issues.indexOf(issue);
      const canOpen = issue.roundIndex !== undefined && issue.themeIndex !== undefined && issue.questionIndex !== undefined;
      const openBtn = canOpen && !issue.autoFixed
        ? `<button class="review-report-open-btn" data-r="${issue.roundIndex}" data-t="${issue.themeIndex}" data-q="${issue.questionIndex}" style="margin-top: 6px; background: rgba(0,255,213,0.1); border: 1px solid rgba(0,255,213,0.3); color: #00ffd5; padding: 3px 8px; border-radius: 4px; font-size: 0.9em; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; transition: all 0.2s;">${isRu ? '📝 Открыть вопрос' : '📝 Open question'}</button>` 
        : '';
        
      const solveBtn = issue.layer !== 0 && !issue.autoFixed
        ? `<button class="review-report-solve-btn" data-idx="${originalIdx}" style="margin-top: 6px; margin-left: 6px; background: rgba(16,185,129,0.1); border: 1px solid rgba(16,185,129,0.3); color: #10b981; padding: 3px 8px; border-radius: 4px; font-size: 0.9em; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; transition: all 0.2s;">${isRu ? '✅ Решено' : '✅ Resolved'}</button>`
        : '';
        
      const aiFixBtn = canOpen && issue.layer !== 0 && !issue.unverified && !issue.autoFixed
        ? `<button class="review-report-aifix-btn" data-idx="${originalIdx}" style="margin-top: 6px; margin-left: 6px; background: rgba(160,111,255,0.15); border: 1px solid rgba(160,111,255,0.4); color: #cbb3ff; padding: 3px 8px; border-radius: 4px; font-size: 0.9em; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; transition: all 0.2s;">${isRu ? '🤖 ИИ Фикс' : '🤖 AI Fix'}</button>`
        : '';

      return `
      <div style="display:flex;align-items:flex-start;gap:10px;padding:10px 12px;border-radius:6px;background:rgba(255,255,255,0.02);border:1px solid rgba(255,255,255,0.05);margin-bottom:6px;">
        <span style="flex-shrink:0;font-size:0.75em;padding:2px 7px;border-radius:12px;background:${severityColors[issue.severity]}22;color:${severityColors[issue.severity]};border:1px solid ${severityColors[issue.severity]}44;white-space:nowrap;">
          ${layerLabels[issue.layer] ?? `L${issue.layer}`} · ${severityLabels[issue.severity]}
        </span>
        <span style="font-size:0.85em;color:${issue.autoFixed ? '#6b7280' : '#ccc'};${issue.autoFixed ? 'text-decoration:line-through;' : ''}flex:1;">
          <div>${escapeHtml(issue.description)}</div>
          ${openBtn}
          ${aiFixBtn}
          ${solveBtn}
        </span>
        <span style="flex-shrink:0;font-size:0.8em;">${issue.autoFixed ? '✅' : '❌'}</span>
      </div>
    `}).join('');

    // Attach click listeners to open buttons
    const openBtns = detailsEl.querySelectorAll('.review-report-open-btn');
    openBtns.forEach(btn => {
      btn.addEventListener('click', (e) => {
        const target = e.currentTarget as HTMLElement;
        const r = parseInt(target.getAttribute('data-r') || '0', 10);
        const t = parseInt(target.getAttribute('data-t') || '0', 10);
        const q = parseInt(target.getAttribute('data-q') || '0', 10);
        
        // Hide review report and render editor first
        const reportPanel = document.getElementById('studio-review-report');
        if (reportPanel) reportPanel.classList.add('hidden');
        renderStudioEditor();
        
        (window as any).openedFromReport = true;
        // Open the modal
        openQuestionEditModal(r, t, q);
      });
    });

    // Attach click listeners to solve buttons
    const solveBtns = detailsEl.querySelectorAll('.review-report-solve-btn');
    solveBtns.forEach(btn => {
      btn.addEventListener('click', (e) => {
        const target = e.currentTarget as HTMLElement;
        const idx = parseInt(target.getAttribute('data-idx') || '0', 10);
        
        if (report.issues[idx] && !report.issues[idx].autoFixed) {
          report.issues[idx].autoFixed = true; // Mark as solved (strikethrough)
          report.totalRemaining--; // Decrease remaining count
          report.totalFixed++;     // Increase fixed count
          showReviewReport(report); // Re-render report to re-sort and update UI
        }
      });
    });

    // Attach click listeners to AI fix buttons
    const aiFixBtns = detailsEl.querySelectorAll('.review-report-aifix-btn');
    aiFixBtns.forEach(btn => {
      btn.addEventListener('click', (e) => {
        const target = e.currentTarget as HTMLElement;
        const idx = parseInt(target.getAttribute('data-idx') || '0', 10);
        triggerAIReviewFix(idx, report);
      });
    });
  } else if (detailsEl) {
    detailsEl.innerHTML = `<div style="color:#555;font-style:italic;font-size:0.9em;">${isRu ? 'Нет проблем обнаружено' : 'No issues detected'}</div>`;
  }
}

/**
 * Render the full tree-grid of rounds, themes, and question cards
 */
function regularRoundInsertionIndex(pack: GeneratedPack): number {
  const final = pack.rounds.findIndex(round => round.isFinal);
  return final < 0 ? pack.rounds.length : final;
}

function renderStudioEditor(): void {
  const container = document.getElementById('studio-editor');
  if (!container || !creatorPack) return;
  saveStudioDraft();
  const studioDocument = document.getElementById('studio-document')!;
  if (studioDocument.classList.contains('hidden')) {
    document.getElementById('studio-toggle-generator')!.setAttribute('aria-expanded', 'false');
    studioDocument.classList.remove('hidden');
  }
  document.getElementById('creator-play-btn')?.removeAttribute('disabled');
  document.getElementById('creator-export-btn')?.removeAttribute('disabled');

  container.innerHTML = '';

  // Show editor workspace, hide welcome and loader
  document.getElementById('studio-welcome')?.classList.add('hidden');
  document.getElementById('studio-loader')?.classList.add('hidden');
  container.classList.remove('hidden');
  
  const uiRu = getLanguage() === 'ru';
  // Set package name input
  const packNameInput = document.getElementById('studio-pack-title') as HTMLInputElement;
  if (packNameInput) {
    packNameInput.value = creatorPack.packageName || '✨ AI Generated Pack';
    packNameInput.onchange = () => {
      if (creatorPack !== null) creatorPack.packageName = packNameInput.value.trim() || t('studio_default_pack_name');
      saveStudioDraft();
    };
  }

  if (activeRoundIndex >= creatorPack.rounds.length) {
    activeRoundIndex = Math.max(0, creatorPack.rounds.length - 1);
  }

  // 1. Render Round Tabs at the top
  const tabsContainer = document.createElement('div');
  tabsContainer.style.cssText = 'display: flex; gap: 8px; border-bottom: 2px solid rgba(255,255,255,0.06); padding-bottom: 15px; margin-bottom: 20px; flex-wrap: wrap; align-items: center;';

  creatorPack.rounds.forEach((round, rIdx) => {
    const isActive = rIdx === activeRoundIndex;
    const btn = document.createElement('button');
    btn.id = `studio-round-tab-${rIdx}`;
    btn.className = 'btn';
    btn.textContent = (round.isFinal ? '🏆 ' : '') + (round.roundName || `${t('studio_round_prefix')} ${rIdx + 1}`);
    btn.style.cssText = isActive
      ? 'padding: 8px 16px; border-radius: 4px; cursor: pointer; transition: all 0.2s; font-size: 0.95em; background: linear-gradient(135deg, #a06fff, #ff7096); color: white; border: none; font-weight: bold;'
      : 'padding: 8px 16px; border-radius: 4px; cursor: pointer; transition: all 0.2s; font-size: 0.95em; background: rgba(255,255,255,0.03); color: #ccc; border: 1px solid rgba(255,255,255,0.08);';

    btn.onclick = () => {
      activeRoundIndex = rIdx;
      renderStudioEditor();
    };

    const tabWrap = document.createElement('div');
    tabWrap.style.cssText = 'display: flex; align-items: center; gap: 4px; background: rgba(255,255,255,0.02); padding: 2px 6px 2px 2px; border-radius: 6px; border: 1px solid rgba(255,255,255,0.05);';
    tabWrap.appendChild(btn);

    const delBtn = document.createElement('button');
    delBtn.innerHTML = '✖';
    delBtn.title = uiRu ? 'Удалить раунд' : 'Delete round';
    delBtn.style.cssText = 'background: transparent; color: #ef4444; border: none; font-size: 0.85em; cursor: pointer; padding: 4px 6px; transition: transform 0.2s;';
    delBtn.onmouseover = () => delBtn.style.transform = 'scale(1.2)';
    delBtn.onmouseout = () => delBtn.style.transform = 'scale(1)';
    delBtn.onclick = (e) => {
      e.stopPropagation();
      if (confirm(uiRu ? 'Вы уверены, что хотите удалить этот раунд?' : 'Delete this round?')) {
        creatorPack!.rounds.splice(rIdx, 1);
        if (activeRoundIndex >= creatorPack!.rounds.length) {
          activeRoundIndex = Math.max(0, creatorPack!.rounds.length - 1);
        }
        renderStudioEditor();
      }
    };
    tabWrap.appendChild(delBtn);
    tabsContainer.appendChild(tabWrap);
  });

  // Tab for adding a round
  const addRoundTab = document.createElement('button');
  addRoundTab.className = 'btn';
  addRoundTab.textContent = uiRu ? '+ Добавить раунд' : '+ Add round';
  addRoundTab.style.cssText = 'background: rgba(0, 255, 213, 0.1); border: 1px solid rgba(0, 255, 213, 0.3); color: #00ffd5; padding: 8px 16px; border-radius: 4px; cursor: pointer; font-size: 0.95em; font-weight: bold; margin-left: 5px;';
  addRoundTab.onclick = () => {
    activeRoundIndex = regularRoundInsertionIndex(creatorPack!);
    creatorPack!.rounds.splice(activeRoundIndex, 0, {
      roundName: `${t('studio_round_prefix')} ${activeRoundIndex + 1}`,
      themes: []
    });
    renderStudioEditor();
  };
  tabsContainer.appendChild(addRoundTab);

  // AI Generate Round button
  const aiRoundBtn = document.createElement('button');
  aiRoundBtn.className = 'btn';
  aiRoundBtn.textContent = uiRu ? '🤖 + Генерировать раунд' : '🤖 + Generate round';
  aiRoundBtn.title = uiRu ? 'Сгенерировать дополнительный раунд через AI' : 'Generate an extra round with AI';
  aiRoundBtn.style.cssText = 'background: rgba(160,111,255,0.15); border: 1px solid rgba(160,111,255,0.4); color: #cbb3ff; padding: 8px 14px; border-radius: 4px; cursor: pointer; font-size: 0.9em; font-weight: bold;';
  aiRoundBtn.onclick = () => generateExtraRound();
  tabsContainer.appendChild(aiRoundBtn);

  // View Last Log button (only if log exists)
  if ((window as any)._lastGenerationLogHTML) {
    const logBtn = document.createElement('button');
    logBtn.className = 'btn';
    logBtn.textContent = uiRu ? '📋 Лог' : '📋 Log';
    logBtn.title = uiRu ? 'Посмотреть лог генерации' : 'View generation log';
    logBtn.style.cssText = 'background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.1); color: #888; padding: 8px 12px; border-radius: 4px; cursor: pointer; font-size: 0.85em; margin-left: auto;';
    logBtn.onclick = () => toggleLastLog();
    tabsContainer.appendChild(logBtn);
  }

  container.appendChild(tabsContainer);

  // 2. Render Active Round Content
  const round = creatorPack.rounds[activeRoundIndex];
  if (!round) {
    const emptyState = document.createElement('div');
    emptyState.style.cssText = 'text-align: center; padding: 40px; color: #888;';
    emptyState.textContent = uiRu
      ? 'Нет созданных раундов. Нажмите "+ Добавить Раунд" выше, чтобы начать!'
      : 'No rounds yet. Click "+ Add round" above to get started!';
    container.appendChild(emptyState);
    return;
  }

  const roundDiv = document.createElement('div');
  roundDiv.className = 'studio-round-card mb-6';
  roundDiv.setAttribute('data-round-idx', activeRoundIndex.toString());

  // Round Header
  let roundHeaderHtml = `
    <div class="flex justify-between items-center border-b border-gray-700 pb-3 mb-4">
      <div class="flex items-center gap-3 w-2/3">
        <input type="text" class="bg-transparent border-0 text-xl font-bold glow-text-purple focus:ring-0 flex-1"
               value="${escapeHtml(round.roundName)}" id="round-name-input-${activeRoundIndex}">
        <label style="display:flex;align-items:center;gap:6px;background:${round.isFinal ? 'rgba(251,191,36,0.16)' : 'rgba(255,255,255,0.04)'};border:1px solid ${round.isFinal ? 'rgba(251,191,36,0.45)' : 'rgba(255,255,255,0.1)'};padding:4px 10px;border-radius:6px;cursor:pointer;font-size:0.78em;color:${round.isFinal ? '#fde68a' : '#9ca3af'};white-space:nowrap;" title="${uiRu ? 'В финальном раунде игроки по очереди убирают темы, пока не останется одна' : 'In the Final round players ban themes one by one until one remains'}">
          <input type="checkbox" id="round-isfinal-toggle-${activeRoundIndex}" ${round.isFinal ? 'checked' : ''} style="cursor:pointer;accent-color:#fbbf24;">
          <span>${uiRu ? '🏆 Финальный раунд (отбрасывание тем)' : '🏆 Final round (theme banning)'}</span>
        </label>
      </div>
      <div class="flex gap-2">
        <button class="studio-btn-copilot-small" id="add-theme-${activeRoundIndex}">${uiRu ? '＋ Тему' : '＋ Theme'}</button>
        <button class="studio-btn-copilot-small" id="ai-theme-${activeRoundIndex}" style="background: rgba(160,111,255,0.2); border-color: rgba(160,111,255,0.5); color: #cbb3ff;">${uiRu ? '🤖 AI тему' : '🤖 AI theme'}</button>
      </div>
    </div>
    <div class="studio-themes-container flex flex-col gap-4" id="round-themes-container-${activeRoundIndex}">
  `;
  roundDiv.innerHTML = roundHeaderHtml;
  container.appendChild(roundDiv);

  // Bind round header handlers
  const nameInput = document.getElementById(`round-name-input-${activeRoundIndex}`) as HTMLInputElement;
  if (nameInput) {
    nameInput.onchange = () => {
      round.roundName = nameInput.value.trim();
      document.getElementById(`studio-round-tab-${activeRoundIndex}`)!.textContent =
        (round.isFinal ? '🏆 ' : '') + (round.roundName || `${t('studio_round_prefix')} ${activeRoundIndex + 1}`);
      saveStudioDraft();
    };
  }
  const isFinalToggle = document.getElementById(`round-isfinal-toggle-${activeRoundIndex}`) as HTMLInputElement;
  if (isFinalToggle) {
    isFinalToggle.onchange = () => {
      round.isFinal = isFinalToggle.checked;
      renderStudioEditor();
    };
  }
  document.getElementById(`add-theme-${activeRoundIndex}`)?.addEventListener('click', () => {
    round.themes.push({ themeName: `${t('studio_theme_prefix')} ${round.themes.length + 1}`, questions: [] });
    renderStudioEditor();
  });
  document.getElementById(`ai-theme-${activeRoundIndex}`)?.addEventListener('click', () => {
    showGenerateThemeModal(activeRoundIndex);
  });

  const themesContainer = document.getElementById(`round-themes-container-${activeRoundIndex}`);
  if (!themesContainer) return;

  round.themes.forEach((theme, tIdx) => {
    const themeRow = document.createElement('div');
    themeRow.className = 'studio-theme-row';
    themeRow.setAttribute('data-theme-idx', tIdx.toString());

    themeRow.innerHTML = `
      <div class="flex justify-between items-center border-b border-gray-800 pb-2">
        <input type="text" class="bg-transparent border-0 font-semibold focus:ring-0 text-lg w-1/2" 
               value="${escapeHtml(theme.themeName)}" id="theme-name-input-${activeRoundIndex}-${tIdx}">
        <div class="flex gap-2">
          <button class="studio-btn-copilot-small" id="add-question-${activeRoundIndex}-${tIdx}">${uiRu ? '＋ Вопрос' : '＋ Question'}</button>
          <button class="studio-btn-danger-small" id="delete-theme-${activeRoundIndex}-${tIdx}">✕</button>
        </div>
      </div>
      <div class="studio-questions-grid" id="questions-grid-${activeRoundIndex}-${tIdx}"></div>
    `;
    themesContainer.appendChild(themeRow);

    // Bind theme handlers
    const tNameInput = document.getElementById(`theme-name-input-${activeRoundIndex}-${tIdx}`) as HTMLInputElement;
    if (tNameInput) {
      tNameInput.onchange = () => {
        theme.themeName = tNameInput.value.trim();
        saveStudioDraft();
      };
    }
    document.getElementById(`add-question-${activeRoundIndex}-${tIdx}`)?.addEventListener('click', () => {
      if (round.isFinal && theme.questions.length) {
        alert(uiRu ? 'В финальной теме один вопрос.' : 'A final theme can have only one question.');
        return;
      }
      const nextPrice = round.isFinal ? 1000 : Math.max(0, ...theme.questions.map(q => q.score)) + 100;
      theme.questions.push({
        id: `q-${Math.random().toString(36).substr(2, 9)}`,
        score: nextPrice,
        type: 'text',
        question: '',
        answer: ''
      });
      renderStudioEditor();
    });
    document.getElementById(`delete-theme-${activeRoundIndex}-${tIdx}`)?.addEventListener('click', () => {
      if (!confirm(uiRu ? 'Удалить тему и все её вопросы?' : 'Delete this theme and all its questions?')) return;
      round.themes.splice(tIdx, 1);
      renderStudioEditor();
    });

    const qGrid = document.getElementById(`questions-grid-${activeRoundIndex}-${tIdx}`);
    if (!qGrid) return;

    theme.questions.forEach((q, qIdx) => {
      const qCard = document.createElement('div');
      qCard.className = 'studio-question-card';
      
      const badgeClass = `badge-${q.type}`;
      const mediaIndicator = q.missingAttachment
        ? (uiRu ? 'Прикрепите файл заново' : 'Reattach file')
        : q.localFile || q.mediaUrl ? '🖼️ Media' : '📝 Text';
      const specialIndicator = q.specialType && q.specialType !== 'none' ? '⭐' : '';

      qCard.innerHTML = `
        <div class="flex justify-between items-start">
          <span class="text-sm font-bold text-gray-400">${q.score} ${specialIndicator}</span>
          <span class="studio-q-badge ${escapeHtml(badgeClass)}">${escapeHtml(q.type)}</span>
        </div>
        <p class="text-sm text-gray-300 line-clamp-2 mt-1 mb-2">${escapeHtml(q.question || (uiRu ? 'Введите вопрос' : 'Enter question'))}</p>
        <div class="flex justify-between items-center text-xs text-gray-500">
          <span class="truncate max-w-[120px]">${uiRu ? 'Ответ:' : 'Answer:'} ${escapeHtml(q.answer || (uiRu ? 'не указан' : 'missing'))}</span>
          <span>${mediaIndicator}</span>
        </div>
      `;

      const remove = document.createElement('button');
      remove.className = 'studio-btn-danger-small remove-question';
      remove.textContent = t('studio_delete');
      remove.onclick = event => {
        event.stopPropagation();
        if (!confirm(uiRu ? 'Удалить вопрос?' : 'Delete this question?')) return;
        theme.questions.splice(qIdx, 1);
        renderStudioEditor();
      };
      qCard.appendChild(remove);

      qCard.addEventListener('click', (e) => {
        e.stopPropagation();
        openQuestionEditModal(activeRoundIndex, tIdx, qIdx);
      });

      qGrid.appendChild(qCard);
    });
  });
}

/**
 * Detect file type based on mime type or file extension
 */
function getDraftFileType(file: File): 'image' | 'video' | 'audio' | 'other' {
  const mime = file.type || '';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';

  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  if (['jpg', 'jpeg', 'jpe', 'png', 'gif', 'webp', 'svg', 'bmp'].includes(ext)) return 'image';
  if (['mp4', 'webm', 'avi', 'mov', 'mkv'].includes(ext)) return 'video';
  if (['mp3', 'wav', 'ogg', 'm4a', 'wma', 'flac'].includes(ext)) return 'audio';

  return 'other';
}

/**
 * Update the modal media preview containers in real-time
 */
function updateModalMediaPreviews(q: DraftQuestion): void {
  const container = document.getElementById('modal-media-previews-container');
  const qBox = document.getElementById('modal-question-media-preview-box');
  const qRender = document.getElementById('modal-question-media-render');
  const aBox = document.getElementById('modal-answer-media-preview-box');
  const aRender = document.getElementById('modal-answer-media-render');

  if (!container || !qBox || !qRender || !aBox || !aRender) return;

  for (const objectUrl of modalObjectUrls) URL.revokeObjectURL(objectUrl);
  modalObjectUrls.clear();

  container.classList.add('hidden');
  qBox.classList.add('hidden');
  qRender.innerHTML = '';
  aBox.classList.add('hidden');
  aRender.innerHTML = '';

  let hasQ = false;
  let hasA = false;

  // 1. Question Media Render
  if (q.localFile) {
    hasQ = true;
    qBox.classList.remove('hidden');
    const detected = getDraftFileType(q.localFile);
    const url = URL.createObjectURL(q.localFile);
    modalObjectUrls.add(url);

    if (detected === 'image') {
      qRender.innerHTML = `<img src="${escapeHtml(url)}" style="max-height: 120px; border-radius: 4px; object-fit: contain;">`;
    } else if (detected === 'video') {
      qRender.innerHTML = `<video src="${escapeHtml(url)}" controls style="max-height: 120px; max-width: 100%; border-radius: 4px; outline: none;"></video>`;
    } else if (detected === 'audio') {
      qRender.innerHTML = `<audio src="${escapeHtml(url)}" controls style="width: 100%; outline: none;"></audio>`;
    } else {
      qRender.innerHTML = `<div style="font-size: 0.9em; padding: 10px; color: #888;">📁 ${getLanguage() === 'ru' ? 'Локальный файл:' : 'Local file:'} ${escapeHtml(q.localFile.name)}</div>`;
    }
  } else if (q.mediaUrl) {
    const url = q.mediaUrl.trim();
    if (url) {
      hasQ = true;
      qBox.classList.remove('hidden');
      if (url.includes('youtube.com') || url.includes('youtu.be')) {
        qRender.innerHTML = `<div style="font-size: 0.9em; padding: 10px; color: #00ffd5; text-align: center;">📺 ${getLanguage() === 'ru' ? 'YouTube Видео:' : 'YouTube Video:'}<br><span style="word-break: break-all; font-size: 0.85em; color: #aaa;">${escapeHtml(url)}</span></div>`;
      } else if (url.startsWith('data:image/')) {
        qRender.innerHTML = `<img src="${escapeHtml(url)}" style="max-height: 120px; border-radius: 4px; object-fit: contain;">`;
      } else if (url.startsWith('data:video/')) {
        qRender.innerHTML = `<video src="${escapeHtml(url)}" controls style="max-height: 120px; max-width: 100%; border-radius: 4px; outline: none;"></video>`;
      } else if (url.startsWith('data:audio/')) {
        qRender.innerHTML = `<audio src="${escapeHtml(url)}" controls style="width: 100%; outline: none;"></audio>`;
      } else if (url.match(/\.(jpeg|jpg|gif|png|webp|svg)/i) || url.startsWith('http')) {
        qRender.innerHTML = `<img src="${escapeHtml(url)}" style="max-height: 120px; border-radius: 4px; object-fit: contain;" onerror="this.outerHTML='<div style=\'font-size:0.9em;padding:10px;color:#888;\'>🔗 ${getLanguage() === 'ru' ? 'Ссылка на файл:' : 'File link:'} ${escapeHtml(url)}</div>'">`;
      } else {
        qRender.innerHTML = `<div style="font-size: 0.9em; padding: 10px; color: #888;">🔗 ${getLanguage() === 'ru' ? 'Имя файла / ссылка:' : 'File name / link:'} ${escapeHtml(url)}</div>`;
      }
    }
  }

  // 2. Answer Media Render
  if (q.localAnswerFile) {
    hasA = true;
    aBox.classList.remove('hidden');
    const detected = getDraftFileType(q.localAnswerFile);
    const url = URL.createObjectURL(q.localAnswerFile);
    modalObjectUrls.add(url);

    if (detected === 'image') {
      aRender.innerHTML = `<img src="${escapeHtml(url)}" style="max-height: 120px; border-radius: 4px; object-fit: contain;">`;
    } else if (detected === 'video') {
      aRender.innerHTML = `<video src="${escapeHtml(url)}" controls style="max-height: 120px; max-width: 100%; border-radius: 4px; outline: none;"></video>`;
    } else if (detected === 'audio') {
      aRender.innerHTML = `<audio src="${escapeHtml(url)}" controls style="width: 100%; outline: none;"></audio>`;
    } else {
      aRender.innerHTML = `<div style="font-size: 0.9em; padding: 10px; color: #888;">📁 ${getLanguage() === 'ru' ? 'Файл ответа:' : 'Answer file:'} ${escapeHtml(q.localAnswerFile.name)}</div>`;
    }
  } else if (q.answerMediaUrl) {
    const url = q.answerMediaUrl.trim();
    if (url) {
      hasA = true;
      aBox.classList.remove('hidden');
      if (url.startsWith('data:image/')) {
        aRender.innerHTML = `<img src="${escapeHtml(url)}" style="max-height: 120px; border-radius: 4px; object-fit: contain;">`;
      } else if (url.startsWith('data:video/')) {
        aRender.innerHTML = `<video src="${escapeHtml(url)}" controls style="max-height: 120px; max-width: 100%; border-radius: 4px; outline: none;"></video>`;
      } else if (url.startsWith('data:audio/')) {
        aRender.innerHTML = `<audio src="${escapeHtml(url)}" controls style="width: 100%; outline: none;"></audio>`;
      } else if (url.match(/\.(jpeg|jpg|gif|png|webp|svg)/i) || url.startsWith('http')) {
        aRender.innerHTML = `<img src="${escapeHtml(url)}" style="max-height: 120px; border-radius: 4px; object-fit: contain;" onerror="this.outerHTML='<div style=\'font-size:0.9em;padding:10px;color:#888;\'>🔗 ${getLanguage() === 'ru' ? 'Ссылка ответа:' : 'Answer link:'} ${escapeHtml(url)}</div>'">`;
      } else {
        aRender.innerHTML = `<div style="font-size: 0.9em; padding: 10px; color: #888;">🔗 ${getLanguage() === 'ru' ? 'Ссылка ответа:' : 'Answer link:'} ${escapeHtml(url)}</div>`;
      }
    }
  }

  if (hasQ || hasA) {
    container.classList.remove('hidden');
  }
}

/**
 * Open the question editor modal
 */
function openQuestionEditModal(rIdx: number, tIdx: number, qIdx: number): void {
  if (!creatorPack) return;
  const original = creatorPack.rounds[rIdx]?.themes[tIdx]?.questions[qIdx];
  if (!original) return;
  const q = editingQuestion = { ...original };

  editingRoundIndex = rIdx;
  editingThemeIndex = tIdx;
  editingQuestionIndex = qIdx;

  const modal = document.getElementById('card-edit-modal');
  if (!modal) return;

  const resultContainer = document.getElementById('modal-card-factcheck-result');
  if (resultContainer) {
    resultContainer.classList.add('hidden');
    resultContainer.innerHTML = '';
  }

  // Set standard fields safely
  const scoreInput = document.getElementById('modal-card-score') as HTMLInputElement;
  const typeSelect = document.getElementById('modal-card-type') as HTMLSelectElement;
  const questionTextarea = document.getElementById('modal-card-question') as HTMLTextAreaElement;
  const answerInput = document.getElementById('modal-card-answer') as HTMLInputElement;
  const mediaInput = document.getElementById('modal-card-media-url') as HTMLInputElement;
  const answerMediaInput = document.getElementById('modal-card-answer-media-url') as HTMLInputElement;
  const specialSelect = document.getElementById('modal-card-special') as HTMLSelectElement;

  if (scoreInput) scoreInput.value = q.score.toString();
  if (typeSelect) typeSelect.value = q.type;
  if (questionTextarea) {
    questionTextarea.value = q.question;
    questionTextarea.placeholder = q.type === 'mashup' ? t('studio_card_mashup_placeholder') : '';
  }
  if (answerInput) answerInput.value = q.answer;
  if (mediaInput) mediaInput.value = q.mediaUrl || '';
  if (answerMediaInput) answerMediaInput.value = q.answerMediaUrl || '';
  if (specialSelect) specialSelect.value = q.specialType || 'none';

  // Render previews initially
  updateModalMediaPreviews(q);

  // Wire up dynamic input changes to update preview in real-time
  const onMediaInputChange = () => {
    q.mediaUrl = mediaInput.value.trim() || undefined;
    q.answerMediaUrl = answerMediaInput.value.trim() || undefined;
    updateModalMediaPreviews(q);
  };
  if (mediaInput) mediaInput.oninput = onMediaInputChange;
  if (answerMediaInput) answerMediaInput.oninput = onMediaInputChange;

  // --- File attachment controls (question & answer) ---
  const qFileChip      = document.getElementById('modal-q-file-chip')      as HTMLSpanElement;
  const aFileChip      = document.getElementById('modal-a-file-chip')      as HTMLSpanElement;
  const qFolderWrapper = document.getElementById('modal-q-folder-wrapper') as HTMLDivElement;
  const qFolderSelect  = document.getElementById('modal-q-folder-select')  as HTMLSelectElement;
  const aFolderWrapper = document.getElementById('modal-a-folder-wrapper') as HTMLDivElement;
  const aFolderSelect  = document.getElementById('modal-a-folder-select')  as HTMLSelectElement;

  /** Re-render filename chips and wire their × clear buttons. */
  const refreshFileChips = () => {
    // — Question chip —
    if (qFileChip) {
      qFileChip.innerHTML = '';
      if (q.localFile) {
        qFileChip.style.display = 'inline-flex';
        const nameEl = document.createElement('span');
        nameEl.textContent = '📎 ' + q.localFile.name;
        nameEl.style.cssText = 'overflow:hidden;text-overflow:ellipsis;max-width:155px;white-space:nowrap;';
        const xBtn = document.createElement('button');
        xBtn.type = 'button'; xBtn.textContent = '×'; xBtn.title = t('studio_remove');
        xBtn.style.cssText = 'background:none;border:none;color:#a1fff0;cursor:pointer;font-size:1em;padding:0 0 0 4px;line-height:1;flex-shrink:0;';
        xBtn.onclick = (e) => {
          e.stopPropagation();
          q.localFile = undefined; q.attachedFileName = undefined;
          const inp = document.getElementById('modal-q-file-input') as HTMLInputElement;
          if (inp) inp.value = '';
          if (qFolderSelect) qFolderSelect.value = '';
          refreshFileChips(); updateModalMediaPreviews(q);
        };
        qFileChip.appendChild(nameEl); qFileChip.appendChild(xBtn);
      } else {
        qFileChip.style.display = 'none';
      }
    }
    // — Answer chip —
    if (aFileChip) {
      aFileChip.innerHTML = '';
      if (q.localAnswerFile) {
        aFileChip.style.display = 'inline-flex';
        const nameEl = document.createElement('span');
        nameEl.textContent = '📎 ' + q.localAnswerFile.name;
        nameEl.style.cssText = 'overflow:hidden;text-overflow:ellipsis;max-width:155px;white-space:nowrap;';
        const xBtn = document.createElement('button');
        xBtn.type = 'button'; xBtn.textContent = '×'; xBtn.title = t('studio_remove');
        xBtn.style.cssText = 'background:none;border:none;color:#ffb3c6;cursor:pointer;font-size:1em;padding:0 0 0 4px;line-height:1;flex-shrink:0;';
        xBtn.onclick = (e) => {
          e.stopPropagation();
          q.localAnswerFile = undefined; q.attachedAnswerFileName = undefined;
          const inp = document.getElementById('modal-a-file-input') as HTMLInputElement;
          if (inp) inp.value = '';
          if (aFolderSelect) aFolderSelect.value = '';
          refreshFileChips(); updateModalMediaPreviews(q);
        };
        aFileChip.appendChild(nameEl); aFileChip.appendChild(xBtn);
      } else {
        aFileChip.style.display = 'none';
      }
    }
    // — Extra preserved originalFiles chips (e.g. answerAudio alongside answerImage, mashup covers) —
    const extraFilesContainer = document.getElementById('modal-extra-files-chips') as HTMLDivElement | null;
    if (extraFilesContainer) {
      extraFilesContainer.innerHTML = '';
      const shownFiles = new Set<File>();
      if (q.localFile) shownFiles.add(q.localFile);
      if (q.localAnswerFile) shownFiles.add(q.localAnswerFile);
      const extraEntries: Array<[string, File]> = [];
      if (q.originalFiles) {
        for (const [slot, f] of Object.entries(q.originalFiles)) {
          if (!(f instanceof File) || shownFiles.has(f)) continue;
          shownFiles.add(f);
          extraEntries.push([slot, f]);
        }
      }
      if (extraEntries.length > 0) {
        extraFilesContainer.style.display = 'flex';
        for (const [slot, f] of extraEntries) {
          const chip = document.createElement('span');
          chip.style.cssText = 'display:inline-flex;align-items:center;gap:4px;background:rgba(160,111,255,0.12);border:1px solid rgba(160,111,255,0.3);border-radius:12px;padding:3px 10px;font-size:0.75em;color:#d6bfff;max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
          chip.textContent = `📦 ${slot}: ${f.name}`;
          chip.title = `${slot}: ${f.name}`;
          extraFilesContainer.appendChild(chip);
        }
      } else {
        extraFilesContainer.style.display = 'none';
      }
    }
  };
  refreshFileChips();

  // Wire question file-picker button
  const qFileBtn   = document.getElementById('modal-q-file-btn')   as HTMLButtonElement;
  const qFileInput = document.getElementById('modal-q-file-input') as HTMLInputElement;
  if (qFileBtn && qFileInput) {
    qFileBtn.onclick = () => qFileInput.click();
    qFileInput.onchange = () => {
      const file = qFileInput.files?.[0];
      if (file) {
        q.localFile = file; q.attachedFileName = file.name;
        if (file.type.startsWith('image/'))      q.type = 'image';
        else if (file.type.startsWith('audio/')) q.type = 'audio';
        else if (file.type.startsWith('video/')) q.type = 'video';
        if (typeSelect) typeSelect.value = q.type;
        refreshFileChips(); updateModalMediaPreviews(q);
      }
      qFileInput.value = '';
    };
  }

  // Wire answer file-picker button
  const aFileBtn   = document.getElementById('modal-a-file-btn')   as HTMLButtonElement;
  const aFileInput = document.getElementById('modal-a-file-input') as HTMLInputElement;
  if (aFileBtn && aFileInput) {
    aFileBtn.onclick = () => aFileInput.click();
    aFileInput.onchange = () => {
      const file = aFileInput.files?.[0];
      if (file) {
        q.localAnswerFile = file; q.attachedAnswerFileName = file.name;
        refreshFileChips(); updateModalMediaPreviews(q);
      }
      aFileInput.value = '';
    };
  }

  // Populate folder dropdowns from creatorFiles (the sidebar "Мультимедиа & Мемы" folder)
  const folderOptionsHtml = creatorFiles.length > 0
    ? `<option value="">${escapeHtml(t('studio_card_folder_none'))}</option>` +
      creatorFiles.map((f, i) => `<option value="${i}">${escapeHtml(f.name)}</option>`).join('')
    : '';

  if (creatorFiles.length > 0 && qFolderWrapper && qFolderSelect) {
    qFolderWrapper.style.display = 'block';
    qFolderSelect.innerHTML = folderOptionsHtml;
    if (q.localFile) {
      const idx = creatorFiles.indexOf(q.localFile);
      if (idx >= 0) qFolderSelect.value = String(idx);
    }
    qFolderSelect.onchange = () => {
      const idx = parseInt(qFolderSelect.value);
      if (!isNaN(idx) && creatorFiles[idx]) {
        const file = creatorFiles[idx];
        q.localFile = file; q.attachedFileName = file.name;
        if (file.type.startsWith('image/'))      q.type = 'image';
        else if (file.type.startsWith('audio/')) q.type = 'audio';
        else if (file.type.startsWith('video/')) q.type = 'video';
        if (typeSelect) typeSelect.value = q.type;
      } else {
        q.localFile = undefined; q.attachedFileName = undefined;
      }
      refreshFileChips(); updateModalMediaPreviews(q);
    };
  } else if (qFolderWrapper) {
    qFolderWrapper.style.display = 'none';
  }

  if (creatorFiles.length > 0 && aFolderWrapper && aFolderSelect) {
    aFolderWrapper.style.display = 'block';
    aFolderSelect.innerHTML = folderOptionsHtml;
    if (q.localAnswerFile) {
      const idx = creatorFiles.indexOf(q.localAnswerFile);
      if (idx >= 0) aFolderSelect.value = String(idx);
    }
    aFolderSelect.onchange = () => {
      const idx = parseInt(aFolderSelect.value);
      if (!isNaN(idx) && creatorFiles[idx]) {
        const file = creatorFiles[idx];
        q.localAnswerFile = file; q.attachedAnswerFileName = file.name;
      } else {
        q.localAnswerFile = undefined; q.attachedAnswerFileName = undefined;
      }
      refreshFileChips(); updateModalMediaPreviews(q);
    };
  } else if (aFolderWrapper) {
    aFolderWrapper.style.display = 'none';
  }

  // Toggle choices panel for 'select' question type using textarea
  const optionsTextarea = document.getElementById('modal-card-options') as HTMLTextAreaElement;
  const optionsWrapper = document.getElementById('modal-select-options-wrapper');
  
  if (optionsTextarea) {
    optionsTextarea.value = q.choices ? q.choices.join('\n') : '';
  }

  if (optionsWrapper) {
    if (q.type === 'select') {
      optionsWrapper.classList.remove('hidden');
    } else {
      optionsWrapper.classList.add('hidden');
    }
  }

  // Handle select question type dropdown changes dynamically
  if (typeSelect) {
    typeSelect.onchange = () => {
      if (questionTextarea) {
        questionTextarea.placeholder = typeSelect.value === 'mashup' ? t('studio_card_mashup_placeholder') : '';
      }
      const wrapper = document.getElementById('modal-select-options-wrapper');
      if (typeSelect.value === 'select') {
        wrapper?.classList.remove('hidden');
        if (optionsTextarea && !optionsTextarea.value) {
          optionsTextarea.value = t('studio_card_options_default');
        }
      } else {
        wrapper?.classList.add('hidden');
      }
    };
  }

  modal.classList.remove('hidden');
}

/**
 * Save manual edits on question card
 */
function saveQuestionEdits(): void {
  if (!creatorPack || editingRoundIndex === -1) return;
  const q = editingQuestion;
  if (!q) return;

  const typeSelectEl = document.getElementById('modal-card-type') as HTMLSelectElement;
  q.score = parseInt((document.getElementById('modal-card-score') as HTMLInputElement).value) || 100;
  q.type = (typeSelectEl.value || q.type || 'text') as any;
  q.question = (document.getElementById('modal-card-question') as HTMLTextAreaElement).value.trim();
  q.answer = (document.getElementById('modal-card-answer') as HTMLInputElement).value.trim();
  q.mediaUrl = (document.getElementById('modal-card-media-url') as HTMLInputElement).value.trim() || undefined;
  q.answerMediaUrl = (document.getElementById('modal-card-answer-media-url') as HTMLInputElement).value.trim() || undefined;
  const nextSpecial = (document.getElementById('modal-card-special') as HTMLSelectElement).value as any;
  if (nextSpecial !== q.specialType) {
    q.specialDescription = undefined;
    q.catTheme = undefined;
    q.catCost = undefined;
    q.selectionMode = undefined;
    q.specialRawTypeName = undefined;
  }
  q.specialType = nextSpecial;

  // Read choices
  if (q.type === 'select') {
    const text = (document.getElementById('modal-card-options') as HTMLTextAreaElement).value;
    q.choices = text.split('\n').map(x => x.trim()).filter(x => x.length > 0);
  } else {
    q.choices = undefined;
  }

  if (q.missingAttachment && !q.localFile && !q.localAnswerFile && !confirm(getLanguage() === 'ru' ? 'Сохранить без старых вложений?' : 'Save without the missing attachments?')) return;
  delete q.missingAttachment;
  creatorPack.rounds[editingRoundIndex].themes[editingThemeIndex].questions[editingQuestionIndex] = q;
  document.getElementById('card-edit-modal')?.classList.add('hidden');

  if ((window as any).openedFromReport) {
    document.getElementById('studio-review-report')?.classList.remove('hidden');
    (window as any).openedFromReport = false;
  }
  
  renderStudioEditor();
}

/**
 * Trigger AI Copilot card rewrite using selected providers
 */
async function triggerCardCopilotRegen(): Promise<void> {
  if (!creatorPack || editingRoundIndex === -1) return;
  const q = editingQuestion;
  if (!q) return;

  const uiRu = getLanguage() === 'ru';
  const instruction = prompt(uiRu
    ? 'Введите указание для AI Copilot (например: "сделай вопрос сложнее", "добавь юмора", "переделай в формат теста"): '
    : 'Enter instructions for AI Copilot (e.g. "make the question harder", "add humor", "rewrite as multiple-choice"):');
  
  if (!instruction || !instruction.trim()) return;

  const provider = (document.getElementById('provider-text') as HTMLSelectElement).value as any;
  const apiKey = (document.getElementById('creator-api-key') as HTMLInputElement).value.trim();
  const modelName = (document.getElementById('model-name') as HTMLInputElement).value.trim();

  if (!['mock', 'custom'].includes(provider) && !apiKey) {
    alert(uiRu ? 'Пожалуйста, введите API Ключ в боковой панели!' : 'Please enter an API Key in the sidebar!');
    return;
  }

  const copilotBtn = document.getElementById('modal-card-copilot');
  if (copilotBtn) {
    copilotBtn.textContent = '⚡...';
    copilotBtn.setAttribute('disabled', 'true');
  }

  try {
    const config = { ...getCurrentGenerationConfig(), prompt: creatorPack.packageName };
    const updated = await aiGeneratorService.regenerateQuestion(
      q,
      instruction,
      config,
      creatorPack || undefined,
      { roundIndex: editingRoundIndex, themeIndex: editingThemeIndex, questionIndex: editingQuestionIndex }
    );
    
    // Set fields
    (document.getElementById('modal-card-question') as HTMLTextAreaElement).value = updated.question;
    (document.getElementById('modal-card-answer') as HTMLInputElement).value = updated.answer;
    (document.getElementById('modal-card-type') as HTMLSelectElement).value = updated.type;
    if (updated.mediaUrl) {
      (document.getElementById('modal-card-media-url') as HTMLInputElement).value = updated.mediaUrl;
    }

    // Refresh live media preview so attached files remain visible after regen
    updateModalMediaPreviews(q);

    if (updated.type === 'select') {
      const optionsWrapper = document.getElementById('modal-select-options-wrapper');
      const optionsTextarea = document.getElementById('modal-card-options') as HTMLTextAreaElement;
      optionsWrapper?.classList.remove('hidden');
      if (optionsTextarea) {
        optionsTextarea.value = updated.choices ? updated.choices.join('\n') : '';
      }
    }

  } catch (err) {
    console.error(err);
    alert('Failed to regenerate card.');
  } finally {
    if (copilotBtn) {
      copilotBtn.textContent = t('studio_card_copilot_regen');
      copilotBtn.removeAttribute('disabled');
    }
  }
}

/**
 * Trigger AI Fact Check for the current question
 */
async function triggerCardFactCheck(): Promise<void> {
  const questionInput = document.getElementById('modal-card-question') as HTMLTextAreaElement;
  const answerInput = document.getElementById('modal-card-answer') as HTMLInputElement;
  const factCheckBtn = document.getElementById('modal-card-factcheck') as HTMLButtonElement;
  const resultContainer = document.getElementById('modal-card-factcheck-result') as HTMLDivElement;
  
  if (!questionInput || !answerInput || !factCheckBtn || !resultContainer) return;

  const question = questionInput.value.trim();
  const answer = answerInput.value.trim();
  const uiRu = getLanguage() === 'ru';
  if (!question) {
    alert(uiRu ? 'Пожалуйста, введите вопрос для проверки.' : 'Please enter a question to verify.');
    return;
  }

  const provider = (document.getElementById('provider-text') as HTMLSelectElement).value as any;
  const apiKey = (document.getElementById('creator-api-key') as HTMLInputElement).value.trim();
  const modelName = (document.getElementById('model-name') as HTMLInputElement).value.trim();
  const searchApiKey = (document.getElementById('creator-search-api-key') as HTMLInputElement)?.value.trim() || '';

  if (!['mock', 'custom'].includes(provider) && !apiKey) {
    alert(uiRu ? 'Пожалуйста, введите API Ключ в боковой панели!' : 'Please enter an API Key in the sidebar!');
    return;
  }

  const language = (document.getElementById('creator-lang-select') as HTMLSelectElement)?.value as any || getLanguage();

  factCheckBtn.textContent = t('studio_factcheck_searching');
  factCheckBtn.setAttribute('disabled', 'true');
  resultContainer.innerHTML = '';
  resultContainer.classList.remove('hidden');
  resultContainer.style.display = 'flex'; // Ensure flex layout

  try {
    const config = { ...getCurrentGenerationConfig(), prompt: creatorPack?.packageName || '' };
    const factVerifier = new FactVerifier(new ResultCache(), searchApiKey, config.jinaApiKey);

    const llmProvider = createProvider(config as any);

    const result = await factVerifier.verify(question, answer, language, llmProvider, config as any, (msg) => {
       console.log('[FactCheck]', msg);
    });

    resultContainer.innerHTML = '';
    
    if (result.correct === null) {
      resultContainer.style.background = 'rgba(255,180,40,0.1)';
      resultContainer.style.borderColor = '#f59e0b';
      resultContainer.textContent = t('studio_factcheck_unverified');
    } else if (result.correct) {
      resultContainer.style.background = 'rgba(16, 185, 129, 0.1)';
      resultContainer.style.borderColor = 'rgba(16, 185, 129, 0.3)';
      resultContainer.innerHTML = `
        <div style="color: #10b981; font-weight: bold;">${t('studio_factcheck_confirmed')}</div>
        ${result.evidence ? `<div style="font-size: 0.85em; color: #aaa;">${t('studio_factcheck_quote')} ${escapeHtml(result.evidence)}</div>` : ''}
      `;
    } else {
      resultContainer.style.background = 'rgba(239, 68, 68, 0.1)';
      resultContainer.style.borderColor = 'rgba(239, 68, 68, 0.3)';
      
      const textDiv = document.createElement('div');
      textDiv.innerHTML = `
        <div style="color: #ef4444; font-weight: bold;">${t('studio_factcheck_conflict')}</div>
        ${result.suggestedCorrection ? `<div style="margin-top: 5px;">${t('studio_factcheck_suggested')} <strong style="color: white;">${escapeHtml(result.suggestedCorrection)}</strong></div>` : ''}
        ${result.evidence ? `<div style="font-size: 0.85em; color: #aaa; margin-top: 5px;">${t('studio_factcheck_quote')} ${escapeHtml(result.evidence)}</div>` : ''}
      `;
      resultContainer.appendChild(textDiv);
      
      if (result.suggestedCorrection) {
        const applyBtn = document.createElement('button');
        applyBtn.className = 'btn btn-main';
        applyBtn.style.padding = '5px 10px';
        applyBtn.style.fontSize = '0.9em';
        applyBtn.style.alignSelf = 'flex-start';
        applyBtn.textContent = t('studio_factcheck_apply');
        applyBtn.onclick = () => {
          answerInput.value = result.suggestedCorrection!;
          resultContainer.innerHTML = `<div style="color: #10b981; font-weight: bold;">${t('studio_factcheck_applied')}</div>`;
          resultContainer.style.background = 'rgba(16, 185, 129, 0.1)';
          resultContainer.style.borderColor = 'rgba(16, 185, 129, 0.3)';
        };
        resultContainer.appendChild(applyBtn);
      }
    }

  } catch (err: any) {
    console.error(err);
    resultContainer.innerHTML = `<div style="color: #ef4444;">${t('studio_factcheck_error')} ${escapeHtml(err.message || t('studio_unknown_error'))}</div>`;
  } finally {
    factCheckBtn.textContent = t('studio_card_factcheck');
    factCheckBtn.removeAttribute('disabled');
  }
}

/**
 * Compile Draft Pack and either:
 * - Load directly in active local state (launchPlay = true)
 * - Compile ZIP (.siq) package and export (launchPlay = false)
 */
async function compileAndLaunchPack(launchPlay: boolean): Promise<void> {
  if (!creatorPack) return;
  const issues = validatePack(creatorPack, undefined, getLanguage());
  if (issues.length) {
    alert(issues.slice(0, 6).map(issue => issue.description).join('\n'));
    const { roundIndex, themeIndex, questionIndex } = issues[0];
    if (roundIndex != null) {
      activeRoundIndex = roundIndex;
      renderStudioEditor();
      if (themeIndex != null && questionIndex != null) openQuestionEditModal(roundIndex, themeIndex, questionIndex);
    }
    return;
  }

  const loader = document.getElementById('studio-loader');
  const loaderStatus = document.getElementById('studio-loader-status');
  if (loader) loader.classList.remove('hidden');
  if (loaderStatus) {
    const uiRu = getLanguage() === 'ru';
    loaderStatus.textContent = launchPlay
      ? (uiRu ? 'Интегрируем пак в игровую сессию...' : 'Loading pack into game session...')
      : (uiRu ? 'Компилируем медиа-файлы и собираем .siq архив...' : 'Compiling media files and building .siq archive...');
  }

  try {
    const questions: Question[] = [];
    const fileStorage: FileStorage = {};
    const roundTypes: Record<string, 'regular' | 'final'> = {};

    creatorPack.rounds.forEach((round) => {
      roundTypes[round.roundName] = getGeneratedRoundType(round);

      round.themes.forEach(theme => {
        theme.questions.forEach(q => {
          // Construct Question
          let specType: any = null;
          if (q.specialType === 'cat') specType = 'cat';
          else if (q.specialType === 'auction') specType = 'auction';
          else if (q.specialType === 'sponsored') specType = 'bet';
          else if (q.specialType === 'secret') specType = 'special';

          const standardQ: Question = {
            id: q.id,
            round: round.roundName,
            type: q.type,
            category: theme.themeName,
            score: q.score,
            played: false,
            specialType: specType,
            specialDescription: q.specialDescription,
            catTheme: q.catTheme,
            catCost: q.catCost,
            selectionMode: q.selectionMode,
            specialRawTypeName: q.specialRawTypeName,
            alternateAnswers: q.alternateAnswers ? [...q.alternateAnswers] : undefined,
            comments: q.comments,
            sources: q.sources ? [...q.sources] : undefined,
            factCheck: q.factCheck ? { ...q.factCheck } : undefined,
            question: q.question,
            answer: q.answer,
            answerOptions: q.choices
          };

          // Map URLs
          applyDraftQuestionMedia(standardQ, q);

          if (q.answerMediaUrl) {
            const aUrl = q.answerMediaUrl;
            if (aUrl.startsWith('data:image/') || /\.(jpg|jpeg|png|gif|webp|svg)(\?|$)/i.test(aUrl)) {
              standardQ.answerImageUrl = aUrl;
            } else if (aUrl.startsWith('data:audio/') || /\.(mp3|wav|ogg|m4a)(\?|$)/i.test(aUrl)) {
              standardQ.answerAudioUrl = aUrl;
            } else if (aUrl.startsWith('data:video/') || /\.(mp4|webm|mov|mkv)(\?|$)/i.test(aUrl)) {
              standardQ.answerVideoUrl = aUrl;
            } else {
              // Unknown URL type (e.g. plain http link) — try both
              standardQ.answerVideoUrl = aUrl;
              standardQ.answerImageUrl = aUrl;
            }
          }

          questions.push(standardQ);

          // Map local physical files to storage
          const filesMap: any = q.originalFiles ? { ...q.originalFiles } : {};
          let hasAnyFile = Object.keys(filesMap).length > 0 || !!q.localFile || !!q.localAnswerFile;

          if (hasAnyFile) {
            // Check if user changed or removed the question media
            const isOriginalQFile = q.originalFiles && Object.values(q.originalFiles).includes(q.localFile);
            if (q.localFile) {
              if (!isOriginalQFile) {
                // Clear previous question media slots in filesMap to avoid dual playback on new assignment
                delete filesMap.questionImage;
                delete filesMap.questionAudio;
                delete filesMap.questionVideo;
                delete filesMap.audio;
                delete filesMap.video;

                const detected = getDraftFileType(q.localFile);
                if (detected === 'image') {
                  filesMap.questionImage = q.localFile;
                } else if (detected === 'audio') {
                  if (q.type === 'audio') {
                    filesMap.audio = q.localFile;
                  } else {
                    filesMap.questionAudio = q.localFile;
                  }
                } else if (detected === 'video') {
                  if (q.type === 'video') {
                    filesMap.video = q.localFile;
                  } else {
                    filesMap.questionVideo = q.localFile;
                  }
                }
              }
            } else if (q.originalFiles) {
              // User cleared the question media
              delete filesMap.questionImage;
              delete filesMap.questionAudio;
              delete filesMap.questionVideo;
              delete filesMap.audio;
              delete filesMap.video;
            }

            // Check if user changed or removed the answer media
            const isOriginalAFile = q.originalFiles && Object.values(q.originalFiles).includes(q.localAnswerFile);
            if (q.localAnswerFile) {
              if (!isOriginalAFile) {
                delete filesMap.answerImage;
                delete filesMap.answerAudio;
                delete filesMap.answerVideo;

                const detected = getDraftFileType(q.localAnswerFile);
                if (detected === 'image') {
                  filesMap.answerImage = q.localAnswerFile;
                } else if (detected === 'audio') {
                  filesMap.answerAudio = q.localAnswerFile;
                } else if (detected === 'video') {
                  filesMap.answerVideo = q.localAnswerFile;
                }
              }
            } else if (q.originalFiles) {
              // User cleared the answer media
              delete filesMap.answerImage;
              delete filesMap.answerAudio;
              delete filesMap.answerVideo;
            }

            if (Object.keys(filesMap).length > 0) {
              fileStorage[q.id] = filesMap;
            }
          }
        });
      });
    });

    if (launchPlay) {
      // Direct Play Integration!
      // 1. Sync fileStorage in fileService
      fileService.setFileStorage(fileStorage);

      // 2. Set state parameters
      const packName = creatorPack.packageName || 'AI Generated Pack';
      stateManager.setPackageName(packName);
      
      const roundNames = creatorPack.rounds.map(r => r.roundName);
      Object.entries(roundTypes).forEach(([rn, type]) => {
        stateManager.setRoundType(rn, type);
      });

      // Group questions back by round name for stateManager.setRounds()
      const roundsGroup: Record<string, Question[]> = {};
      roundNames.forEach(rn => {
        roundsGroup[rn] = questions.filter(q => q.round === rn);
      });
      stateManager.setRounds(roundsGroup, roundNames);

      // 3. Reset scores and played cards
      stateManager.setCurrentRoundName(roundNames[0]);
      stateManager.setMode('GRID');
      
      // 4. Update UI & broadcast State
      renderAdminUI();
      syncService.syncState(stateManager.getState());
      storageService.saveGameState(stateManager.getState());

      // 5. Close fullscreen view
      closeCreatorStudio();

    } else {
      // Compile & Export .siq package
      const packageName = creatorPack.packageName || 'AI_Generated_Pack';
      const blob = await siqService.buildSiq(questions, fileStorage, packageName, roundTypes);
      
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = `${packageName.replace(/\s+/g, '_')}.siq`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    }

  } catch (err: any) {
    console.error(err);
    alert('Compilation Failed: ' + err.message);
  } finally {
    if (loader) loader.classList.add('hidden');
  }
}
