import { VideoStatus } from '../types';

/** The TV owns playback and sound. State changes and explicit seeks are the only commands. */
export class TVVideoPlayer {
  private playbackId = 0;
  private answer = false;
  private seeks = 0;
  private lastTime = 0;
  private lastFrames = 0;
  private idleSeconds = 0;
  private retried = false;
  private requested = false;
  private status: VideoStatus['status'] = 'ready';

  constructor(private video: HTMLVideoElement, private send: (status: VideoStatus) => void) {
    video.addEventListener('seeking', () => { this.seeks++; });
    video.addEventListener('waiting', () => { this.status = 'waiting'; });
    video.addEventListener('loadedmetadata', () => {
      if (this.status === 'waiting' && video.paused) this.status = 'ready';
    });
    video.addEventListener('playing', () => { this.status = 'ready'; });
    video.addEventListener('error', () => {
      if (video.error) this.report('error');
    });
    for (const event of ['loadedmetadata', 'timeupdate', 'seeked', 'playing', 'pause', 'ended']) {
      video.addEventListener(event, () => {
        if (video.readyState > 0) this.report();
      });
    }
    setInterval(() => this.checkProgress(), 1000);
  }

  render(src: string, id: number, answer: boolean, playing: boolean, resumeAt = 0): void {
    const v = this.video;
    if (this.playbackId !== id || v.getAttribute('src') !== src || this.answer !== answer) {
      this.playbackId = id;
      this.answer = answer;
      this.seeks = this.idleSeconds = this.lastTime = this.lastFrames = 0;
      this.requested = this.retried = false;
      this.status = 'waiting';
      v.src = src;
      if (resumeAt > 0) v.currentTime = resumeAt;
    }
    if (playing === this.requested) return;
    this.requested = playing;
    this.idleSeconds = 0;
    if (!playing) {
      v.pause();
      this.report();
      return;
    }
    this.status = 'waiting';
    if (v.ended) v.currentTime = 0;
    v.play().catch(error => {
      if (error.name === 'AbortError' || !this.requested || id !== this.playbackId || answer !== this.answer) return;
      this.report(error.name === 'NotAllowedError' ? 'blocked' : 'error');
    });
  }

  stop(): void {
    if (!this.playbackId) return;
    this.playbackId = 0;
    this.requested = false;
    this.video.pause();
    this.video.removeAttribute('src');
    this.video.load();
    document.body.classList.remove('tv-playing');
  }

  private report(status = this.status): void {
    if (!this.playbackId) return;
    this.status = status;
    const v = this.video;
    document.body.classList.toggle('tv-playing', !v.paused && !v.ended && !v.error);
    const quality = v.getVideoPlaybackQuality?.();
    this.send({
      type: 'VIDEO_STATUS', playbackId: this.playbackId, answer: this.answer,
      currentTime: v.currentTime, duration: Number.isFinite(v.duration) ? v.duration : 0,
      paused: v.paused, ended: v.ended, status,
      frames: quality?.totalVideoFrames ?? 0, dropped: quality?.droppedVideoFrames ?? 0,
      seeks: this.seeks,
    });
  }

  private checkProgress(): void {
    const v = this.video;
    if (!this.playbackId || !this.requested || v.paused || v.ended || v.error) return;
    const quality = v.getVideoPlaybackQuality?.();
    const frames = quality ? quality.totalVideoFrames - quality.droppedVideoFrames : 0;
    const stuck = v.currentTime === this.lastTime || (frames > 0 && frames === this.lastFrames);
    this.lastTime = v.currentTime;
    this.lastFrames = frames;
    this.idleSeconds = stuck && !document.hidden ? this.idleSeconds + 1 : 0;
    if (this.idleSeconds >= 5) {
      // Attempt one seek to the current position per clip. Never interrupt buffering or a user seek.
      if (!this.retried && !v.seeking && v.readyState >= 3 && v.src.startsWith('blob:')) {
        this.retried = true;
        this.idleSeconds = 0;
        v.currentTime = this.lastTime;
        this.report('recovering');
      } else {
        this.report('stalled');
      }
    } else if (!stuck && !v.seeking && v.readyState >= 3) {
      this.report('ready');
    } else {
      this.report();
    }
  }
}
