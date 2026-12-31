/**
 * Video Controller
 * Single Responsibility: Managing video playback and synchronization (supports both HTML5 video and YouTube URLs)
 */

import { formatTime } from '@utils/helpers';
import { VideoStatus, VideoSyncState } from '../types/index';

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
  private source = '';
  private economy = false;
  private tvDuration = 0;
  private lastReport = -Infinity;
  private lastCorrection = -Infinity;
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
    this.video.ontimeupdate = this.video.onloadedmetadata = () => {
      if (this.isYouTube || this.economy || this.hasTV() || !this.video.duration) return;
      this.syncState.admin.currentTime = this.video.currentTime;
      this.onTimeUpdate?.(this.video.currentTime, this.video.duration);
    };

    this.video.onended = () => {
      if (!this.isYouTube && !this.economy && !this.hasTV() && this.video.ended) {
        this.syncState.admin.isPlaying = false;
        this.onEnded?.();
      }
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
    this.source = src;
    this.lastReport = this.lastCorrection = -Infinity;
    this.tvDuration = 0;
    this.video.pause();
    this.video.playbackRate = 1;
    this.ytPlaying = false;
    this.ytCurrentTime = 0;
    this.ytDuration = 0;
    this.syncState.admin.isPlaying = false;
    this.syncState.admin.currentTime = 0;
    const ytId = this.extractYouTubeId(src);
    this.isYouTube = !!ytId;
    this.onTimeUpdate?.(0, 0);
    if (ytId) {
      this.video.removeAttribute('src');
      this.video.load();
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
      if (this.ytIframe) {
        this.ytIframe.style.display = 'none';
        this.ytIframe.src = '';
      }
      this.updatePreview();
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

    if (this.getDuration() && this.getCurrentTime() >= this.getDuration()) this.seek(0);
    this.syncState.admin.isPlaying = true;
    if (this.economy || !this.source) return;
    try {
      await this.video.play();
    } catch (error) {
      if ((error as Error).name !== 'AbortError') console.warn('Video preview:', error);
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

    this.syncState.admin.isPlaying = false;
    this.video.pause();
    this.video.playbackRate = 1;
  }

  /**
   * Toggle play/pause
   */
  toggle(): boolean {
    if (this.isPlaying()) this.pause();
    else void this.play();
    return this.isPlaying();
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

    const position = Math.min(Math.max(0, time), this.getDuration() || Infinity);
    this.syncState.admin.currentTime = position;
    this.lastCorrection = performance.now();
    if (!this.economy) this.video.currentTime = position;
    this.onTimeUpdate?.(position, this.getDuration());
  }

  /**
   * Seek relative to current time
   */
  seekRelative(seconds: number): void {
    this.seek(this.getCurrentTime() + seconds);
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
    return this.isYouTube ? this.ytCurrentTime : this.syncState.admin.currentTime;
  }

  /**
   * Get duration
   */
  getDuration(): number {
    return this.isYouTube ? this.ytDuration : (this.tvDuration || this.video.duration || 0);
  }

  /**
   * Check if playing
   */
  isPlaying(): boolean {
    return this.isYouTube ? this.ytPlaying : this.syncState.admin.isPlaying;
  }

  /**
   * Get sync state
   */
  getSyncState(): VideoSyncState {
    return { ...this.syncState };
  }

  usesYouTube(): boolean {
    return this.isYouTube;
  }

  hasTV(): boolean {
    return performance.now() - this.lastReport < 3500;
  }

  setEconomy(enabled: boolean): void {
    if (this.economy === enabled) return;
    this.economy = enabled;
    if (!this.isYouTube) this.updatePreview();
  }

  private updatePreview(): void {
    this.video.style.display = this.economy ? 'none' : '';
    if (this.economy || !this.source) {
      this.video.pause();
      this.video.removeAttribute('src');
      this.video.load();
      return;
    }

    this.video.src = this.source;
    if (this.getCurrentTime() > 0) this.video.currentTime = this.getCurrentTime();
    if (this.isPlaying()) void this.play();
  }

  // Only the silent preview follows the TV clock. Never seek the audible player for drift.
  followTV(report: VideoStatus): void {
    if (this.isYouTube) return;
    const now = performance.now();
    this.lastReport = now;
    this.tvDuration = report.duration;
    this.syncState.tv = { currentTime: report.currentTime, isPlaying: !report.paused, playbackRate: 1 };
    this.syncState.admin.currentTime = report.currentTime;
    this.onTimeUpdate?.(report.currentTime, report.duration);

    if (report.ended || report.status === 'error' || report.status === 'blocked') {
      this.pause();
      this.onEnded?.();
      return;
    }
    if (this.economy || this.video.seeking || this.video.readyState < 2) return;
    const drift = report.currentTime - this.video.currentTime;
    const distance = Math.abs(drift);
    const playing = this.isPlaying() && !report.paused;
    if (playing && this.video.paused && !this.video.ended) void this.play();
    if (report.status !== 'ready') {
      this.video.playbackRate = 1;
      return;
    }
    if (!playing || distance > 1.5) {
      this.video.playbackRate = 1;
      if (distance > 0.1 && (!playing || now - this.lastCorrection >= 3000)) {
        this.video.currentTime = report.currentTime;
        this.lastCorrection = now;
      }
    } else {
      this.video.playbackRate = distance > 0.3 ? 1 + Math.sign(drift) * 0.04 : 1;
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
