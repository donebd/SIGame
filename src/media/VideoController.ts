/**
 * Video Controller
 * Single Responsibility: Managing video playback and synchronization (supports both HTML5 video and YouTube URLs)
 */

import { formatTime } from '@utils/helpers';
import { VideoSyncState } from '../types/index';

export class VideoController {
  private video: HTMLVideoElement;
  private ytIframe: HTMLIFrameElement | null = null;
  private isYouTube = false;
  private ytPlaying = false;
  private ytCurrentTime = 0;
  private ytDuration = 0;
  private ytTimer: ReturnType<typeof setInterval> | null = null;
  private lastSeekTimestamp = 0;
  private volume: number = 1;
  private syncState: VideoSyncState;
  private onTimeUpdate?: (currentTime: number, duration: number) => void;
  private onPlay?: () => void;
  private onPause?: () => void;
  private onEnded?: () => void;
  private onSeek?: (currentTime: number, isPlaying: boolean) => void;

  constructor(videoElement: HTMLVideoElement) {
    this.video = videoElement;
    this.syncState = {
      admin: { currentTime: 0, isPlaying: false, playbackRate: 1 },
      tv: { currentTime: 0, isPlaying: false, playbackRate: 1 },
    };
    this.setupEventListeners();
  }

  private extractYouTubeId(url: string): string | null {
    if (!url) return null;
    const regExp = /^.*(youtu\.be\/|v\/|u\/\w\/|embed\/|watch\?v=|&v=)([^#&?]*).*/;
    const match = url.match(regExp);
    return match && match[2].length === 11 ? match[2] : null;
  }

  private sendYtCommand(func: string, args: unknown[] = []): void {
    if (!this.ytIframe?.contentWindow) return;
    this.ytIframe.contentWindow.postMessage(
      '{"event":"listening","id":1,"channel":"widget"}',
      '*',
    );
    this.ytIframe.contentWindow.postMessage(
      JSON.stringify({ event: 'command', func, args }),
      '*',
    );
  }

  private startYtTimer(): void {
    this.stopYtTimer();
    this.ytTimer = setInterval(() => {
      // Keep YouTube widget listener active so infoDelivery messages arrive continuously
      if (this.isYouTube && this.ytIframe?.contentWindow) {
        this.ytIframe.contentWindow.postMessage(
          '{"event":"listening","id":1,"channel":"widget"}',
          '*',
        );
      }
    }, 1000);
  }

  private stopYtTimer(): void {
    if (this.ytTimer) {
      clearInterval(this.ytTimer);
      this.ytTimer = null;
    }
  }

  /**
   * Setup event listeners
   */
  private setupEventListeners(): void {
    this.video.ontimeupdate = () => {
      if (this.isYouTube) return;
      if (this.onTimeUpdate && this.video.duration) {
        this.onTimeUpdate(this.video.currentTime, this.video.duration);
      }
      this.syncState.admin.currentTime = this.video.currentTime;
    };

    this.video.onplay = () => {
      if (this.isYouTube) return;
      this.syncState.admin.isPlaying = true;
      if (this.onPlay) this.onPlay();
    };

    this.video.onpause = () => {
      if (this.isYouTube) return;
      this.syncState.admin.isPlaying = false;
      if (this.onPause) this.onPause();
    };

    this.video.onended = () => {
      if (this.isYouTube) return;
      this.syncState.admin.isPlaying = false;
      if (this.onEnded) this.onEnded();
    };

    this.video.onratechange = () => {
      if (this.isYouTube) return;
      this.syncState.admin.playbackRate = this.video.playbackRate;
    };

    window.addEventListener('message', (event) => {
      if (!this.isYouTube || !this.ytIframe || event.source !== this.ytIframe.contentWindow) return;
      if (typeof event.data !== 'string') return;
      try {
        const data = JSON.parse(event.data);
        if (data.event === 'infoDelivery' && data.info) {
          const info = data.info;
          if (typeof info.duration === 'number' && info.duration > 0) {
            this.ytDuration = info.duration;
          }
          if (typeof info.playerState === 'number') {
            if (info.playerState === 1 && !this.ytPlaying) {
              this.ytPlaying = true;
              this.syncState.admin.isPlaying = true;
              if (this.onPlay) this.onPlay();
            } else if (info.playerState === 2 && this.ytPlaying) {
              this.ytPlaying = false;
              this.syncState.admin.isPlaying = false;
              if (this.onPause) this.onPause();
            } else if (info.playerState === 0 && this.ytPlaying) {
              this.ytPlaying = false;
              this.syncState.admin.isPlaying = false;
              if (this.onEnded) this.onEnded();
            }
          }
          if (typeof info.currentTime === 'number') {
            const prevTime = this.ytCurrentTime;
            this.ytCurrentTime = info.currentTime;
            this.syncState.admin.currentTime = this.ytCurrentTime;
            if (this.onTimeUpdate) {
              this.onTimeUpdate(this.ytCurrentTime, this.ytDuration);
            }
            // Detect direct scrubbing inside the Admin YouTube iframe
            if (Date.now() - this.lastSeekTimestamp > 800 && Math.abs(info.currentTime - prevTime) > 1.8) {
              this.lastSeekTimestamp = Date.now();
              if (this.onSeek) {
                this.onSeek(this.ytCurrentTime, this.ytPlaying);
              }
            }
          }
        }
      } catch {
        // Ignore non-JSON messages
      }
    });
  }

  /**
   * Set video source (supports HTML5 video URLs/blobs and YouTube links)
   */
  setSource(src: string): void {
    this.stopYtTimer();
    this.ytPlaying = false;
    this.ytCurrentTime = 0;
    this.ytDuration = 0;
    this.syncState.admin.isPlaying = false;
    this.syncState.admin.currentTime = 0;
    if (this.onTimeUpdate) {
      this.onTimeUpdate(0, 0);
    }

    const ytId = this.extractYouTubeId(src);
    if (ytId) {
      this.isYouTube = true;
      this.video.pause();
      this.video.removeAttribute('src');
      this.video.style.display = 'none';

      // Parse optional start time from URL
      try {
        const parsed = new URL(src, window.location.origin);
        const startParam = parsed.searchParams.get('start') || parsed.searchParams.get('t');
        if (startParam) {
          const s = parseInt(startParam.replace(/s$/i, ''), 10);
          if (!isNaN(s) && s > 0) this.ytCurrentTime = s;
        }
      } catch { /* ignore */ }

      if (!this.ytIframe) {
        this.ytIframe = document.createElement('iframe');
        this.ytIframe.id = 'admin-youtube-iframe';
        this.ytIframe.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
        this.ytIframe.style.width = '100%';
        this.ytIframe.style.height = '220px';
        this.ytIframe.style.border = 'none';
        this.ytIframe.style.borderRadius = '8px';
        this.video.parentElement?.insertBefore(this.ytIframe, this.video);
      }

      const params = new URLSearchParams({
        enablejsapi: '1',
        controls: '1',
        rel: '0',
        modestbranding: '1',
        mute: '1', // Muted in admin preview so TV screen is the primary audio source
        origin: window.location.origin,
      });
      if (this.ytCurrentTime > 0) {
        params.set('start', String(Math.floor(this.ytCurrentTime)));
      }

      const embedUrl = `https://www.youtube.com/embed/${ytId}?${params.toString()}`;
      this.ytIframe.onload = () => {
        this.ytIframe?.contentWindow?.postMessage(
          '{"event":"listening","id":1,"channel":"widget"}',
          '*',
        );
        if (this.ytPlaying) {
          this.sendYtCommand('playVideo');
        }
      };
      this.ytIframe.src = embedUrl;
      this.ytIframe.style.display = 'block';
      this.startYtTimer();
    } else {
      this.isYouTube = false;
      if (this.ytIframe) {
        this.ytIframe.style.display = 'none';
        this.ytIframe.src = '';
      }
      this.video.style.display = '';
      this.video.src = src;
    }
  }

  /**
   * Play video
   */
  async play(): Promise<void> {
    if (this.isYouTube) {
      this.ytPlaying = true;
      this.syncState.admin.isPlaying = true;
      this.sendYtCommand('playVideo');
      this.startYtTimer();
      if (this.onPlay) this.onPlay();
      return;
    }

    try {
      await this.video.play();
    } catch (error) {
      console.error('Ошибка воспроизведения видео:', error);
    }
  }

  /**
   * Pause video
   */
  pause(): void {
    if (this.isYouTube) {
      this.ytPlaying = false;
      this.syncState.admin.isPlaying = false;
      this.sendYtCommand('pauseVideo');
      if (this.onPause) this.onPause();
      return;
    }

    this.video.pause();
  }

  /**
   * Toggle play/pause
   */
  toggle(): boolean {
    if (this.isYouTube) {
      if (!this.ytPlaying) {
        this.play();
        return true;
      } else {
        this.pause();
        return false;
      }
    }

    if (this.video.paused) {
      this.play();
      return true;
    } else {
      this.pause();
      return false;
    }
  }

  /**
   * Seek to time
   */
  seek(time: number): void {
    if (this.isYouTube) {
      this.lastSeekTimestamp = Date.now();
      this.ytCurrentTime = Math.max(0, time);
      this.syncState.admin.currentTime = this.ytCurrentTime;
      this.sendYtCommand('seekTo', [this.ytCurrentTime, true]);
      if (this.onTimeUpdate) {
        this.onTimeUpdate(this.ytCurrentTime, this.ytDuration);
      }
      return;
    }

    this.video.currentTime = time;
  }

  /**
   * Seek relative to current time
   */
  seekRelative(seconds: number): void {
    if (this.isYouTube) {
      this.seek(this.ytCurrentTime + seconds);
      return;
    }

    this.video.currentTime += seconds;
  }

  /**
   * Set volume
   */
  setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    this.video.volume = this.volume;
    if (this.isYouTube) {
      this.sendYtCommand('setVolume', [Math.round(this.volume * 100)]);
    }
  }

  /**
   * Get volume
   */
  getVolume(): number {
    return this.volume;
  }

  /**
   * Set muted
   */
  setMuted(muted: boolean): void {
    this.video.muted = muted;
    if (this.isYouTube) {
      this.sendYtCommand(muted ? 'mute' : 'unMute');
    }
  }

  /**
   * Get current time
   */
  getCurrentTime(): number {
    return this.isYouTube ? this.ytCurrentTime : this.video.currentTime;
  }

  /**
   * Get duration
   */
  getDuration(): number {
    return this.isYouTube ? this.ytDuration : (this.video.duration || 0);
  }

  /**
   * Check if playing
   */
  isPlaying(): boolean {
    return this.isYouTube ? this.ytPlaying : !this.video.paused;
  }

  /**
   * Get sync state
   */
  getSyncState(): VideoSyncState {
    return { ...this.syncState };
  }

  /**
   * Sync from TV (for TV screen)
   */
  syncFromAdmin(data: {
    event: string;
    currentTime: number;
    isPlaying: boolean;
    playbackRate: number;
    volume: number;
  }): void {
    this.video.muted = false;
    this.video.volume = data.volume || 1;

    switch (data.event) {
      case 'play':
        this.video.currentTime = data.currentTime || 0;
        this.play().then(() => {
          if (data.playbackRate) this.video.playbackRate = data.playbackRate;
        });
        break;

      case 'pause':
        this.video.currentTime = data.currentTime || this.video.currentTime;
        this.pause();
        break;

      case 'timeupdate':
        if (Math.abs(this.video.currentTime - data.currentTime) > 0.5) {
          this.video.currentTime = data.currentTime;
        }
        break;

      case 'seek':
        this.video.currentTime = data.currentTime;
        if (data.isPlaying) this.play();
        else this.pause();
        break;

      case 'loaded':
        if (data.currentTime) this.video.currentTime = data.currentTime;
        break;

      case 'ratechange':
        this.video.playbackRate = data.playbackRate || 1;
        break;

      case 'volume':
        this.video.volume = data.volume;
        break;

      case 'ended':
        this.pause();
        this.video.currentTime = 0;
        break;
    }
  }

  /**
   * Set time update callback
   */
  setOnTimeUpdate(callback: (currentTime: number, duration: number) => void): void {
    this.onTimeUpdate = callback;
  }

  /**
   * Set play callback
   */
  setOnPlay(callback: () => void): void {
    this.onPlay = callback;
  }

  /**
   * Set pause callback
   */
  setOnPause(callback: () => void): void {
    this.onPause = callback;
  }

  /**
   * Set ended callback
   */
  setOnEnded(callback: () => void): void {
    this.onEnded = callback;
  }

  /**
   * Set seek callback (triggered when user scrubs directly inside YouTube preview)
   */
  setOnSeek(callback: (currentTime: number, isPlaying: boolean) => void): void {
    this.onSeek = callback;
  }

  /**
   * Format current time
   */
  getFormattedCurrentTime(): string {
    return formatTime(this.getCurrentTime());
  }

  /**
   * Format duration
   */
  getFormattedDuration(): string {
    return formatTime(this.getDuration());
  }
}
