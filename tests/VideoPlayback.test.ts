import { TVVideoPlayer } from '../src/media/TVVideoPlayer';
import { VideoController } from '../src/media/VideoController';
import { VideoStatus } from '../src/types';

function fakeVideo() {
    const video = document.createElement('video');
    video.play = jest.fn().mockResolvedValue(undefined);
    video.pause = jest.fn();
    video.load = jest.fn();
    Object.defineProperties(video, {
        paused: { value: false },
        readyState: { value: 4, configurable: true },
        seeking: { value: false, configurable: true },
    });
    return video;
}

describe('TV video playback', () => {
    beforeEach(() => { jest.useFakeTimers(); });
    afterEach(() => {
        jest.clearAllTimers();
        jest.useRealTimers();
        document.body.classList.remove('tv-playing');
    });

    it('tries a stalled local clip once and does not restart on unrelated renders', () => {
        const video = fakeVideo();
        const send = jest.fn();
        const seek = jest.spyOn(video, 'currentTime', 'set');
        const tv = new TVVideoPlayer(video, send);
        tv.render('blob:clip', 1, false, true);
        tv.render('blob:clip', 1, false, true);
        expect(video.play).toHaveBeenCalledTimes(1);
        jest.advanceTimersByTime(16000);
        const statuses = send.mock.calls.map(([report]) => report.status);
        expect(seek).toHaveBeenCalledTimes(1);
        expect(statuses).toContain('recovering');
        expect(statuses).toContain('stalled');
        tv.stop();
        expect(video.hasAttribute('src')).toBe(false);
    });

    it('does not seek while buffering or during a manual seek', () => {
        const video = fakeVideo();
        const send = jest.fn();
        const tv = new TVVideoPlayer(video, send);
        tv.render('blob:clip', 1, false, true);
        Object.defineProperty(video, 'readyState', { value: 2 });
        jest.advanceTimersByTime(8000);
        Object.defineProperty(video, 'readyState', { value: 4 });
        Object.defineProperty(video, 'seeking', { value: true });
        jest.advanceTimersByTime(8000);
        expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ status: 'recovering' }));
    });

    it('limits hard corrections to the muted preview and tracks the TV clock in eco mode', () => {
        const video = fakeVideo();
        const controller = new VideoController(video);
        controller.setSource('blob:clip');
        controller.toggle();
        const report: VideoStatus = {
            type: 'VIDEO_STATUS', playbackId: 1, answer: false, duration: 60, currentTime: 0.7,
            paused: false, ended: false, status: 'ready', frames: 20, dropped: 0, seeks: 0,
        };
        controller.followTV(report);
        expect(video.playbackRate).toBeCloseTo(1.04);
        expect(video.currentTime).toBe(0);
        controller.followTV({ ...report, currentTime: 5 });
        controller.followTV({ ...report, currentTime: 9 });
        expect(video.currentTime).toBe(5);
        controller.setEconomy(true);
        controller.followTV({ ...report, currentTime: 15 });
        expect(video.hasAttribute('src')).toBe(false);
        expect(controller.getCurrentTime()).toBe(15);
        controller.setEconomy(false);
        expect(video.currentTime).toBe(15);
        expect(controller.isPlaying()).toBe(true);
    });
});
