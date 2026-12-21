/**
 * Unit tests for the light engine (#40): the <video>-backed engine a phone
 * plays through, and the player's choice of it.
 *
 * Runs against a fake <video> element. What the browser really draws, and
 * whether it holds no decoded frames, is the browser tier's job
 * (test/e2e/phone-engine.spec.js); this tier checks the surface the pages
 * rely on and the rules the engine adds on top of the element.
 *
 * @fileoverview Unit tests for NativeVideoEngine and engine selection.
 * @module video-engine/test/unit/native-video-engine.test
 */

const { NativeVideoEngine, chooseFrameRate, isTouchFirstDevice } = require('../../src/native-video-engine.js');
const { MarpVideoPlayer } = require('../../src/ui/player-ui.js');

/** A <video> stand-in carrying what the engine touches. */
function fakeVideo() {
    const listeners = new Map();
    const video = {
        style: {},
        attributes: {},
        currentTime: 0,
        duration: 100,
        paused: true,
        seeking: false,
        playbackRate: 1,
        volume: 1,
        muted: false,
        videoWidth: 1920,
        videoHeight: 1080,
        error: null,
        buffered: { length: 1, start: () => 0, end: () => 25 },
        frameCallback: null,
        playResults: [],
        removed: false,
        setAttribute(name, value) {
            video.attributes[name] = value;
        },
        removeAttribute(name) {
            delete video.attributes[name];
            if (name === 'src') video.src = '';
        },
        addEventListener(type, callback) {
            if (!listeners.has(type)) listeners.set(type, new Set());
            listeners.get(type).add(callback);
        },
        removeEventListener(type, callback) {
            if (listeners.has(type)) listeners.get(type).delete(callback);
        },
        fire(type) {
            for (const callback of [...(listeners.get(type) || [])]) callback({ type });
        },
        requestVideoFrameCallback(callback) {
            video.frameCallback = callback;
        },
        // Presents a frame, the way the browser would after a seek or during playback.
        present(mediaTime) {
            const callback = video.frameCallback;
            video.frameCallback = null;
            callback(0, { mediaTime });
        },
        play() {
            const next = video.playResults.shift();
            if (next) return Promise.reject(next);
            video.paused = false;
            return Promise.resolve();
        },
        pause() {
            video.paused = true;
        },
        load() {},
        remove() {
            video.removed = true;
        },
    };
    return video;
}

/** Builds an engine on a fake element and canvas. */
function build({ fps = 25, hasAudio = true } = {}) {
    const video = fakeVideo();
    const drawn = [];
    const canvas = { width: 960, height: 540, getContext: () => ({ drawImage: (...args) => drawn.push(args) }) };
    const host = { children: [], appendChild: (child) => host.children.push(child) };
    const doc = { createElement: () => video };
    const engine = new NativeVideoEngine({ canvas, host, url: 'http://jf/stream', fps, hasAudio, document: doc });
    return { engine, video, canvas, host, drawn };
}

/** Loads an engine at `startTime`, presenting the first frame the way the browser would. */
async function loaded(startTime = 0, frameTime = startTime) {
    const built = build();
    const loading = built.engine.load(startTime);
    built.video.fire('loadedmetadata');
    await Promise.resolve();
    built.video.present(frameTime);
    await loading;
    return built;
}

describe('chooseFrameRate', () => {
    test('believes a sensible real frame rate', () => {
        expect(chooseFrameRate(25, 25)).toBe(25);
    });

    test('takes the average when the real rate is a placeholder', () => {
        expect(chooseFrameRate(10000, 29.83888)).toBe(29.83888);
    });

    test('takes the average when the real rate is far above it', () => {
        expect(chooseFrameRate(60, 29.97)).toBe(29.97);
    });

    test('falls back to the average when there is no real rate', () => {
        expect(chooseFrameRate(0, 30)).toBe(30);
    });

    test('is NaN when neither is usable', () => {
        expect(chooseFrameRate(0, 0)).toBeNaN();
    });
});

describe('NativeVideoEngine', () => {
    test('load resolves with the first picture on the canvas, at the video size', async () => {
        const { engine, canvas, drawn, host, video } = await loaded(12, 12);

        expect(host.children).toEqual([video]);
        expect(canvas.width).toBe(1920);
        expect(canvas.height).toBe(1080);
        expect(drawn).toHaveLength(1);
        expect(engine.readyState).toBe(4);
        expect(engine.currentTime).toBe(12);
    });

    test('opens at the start time, nudged inside the frame that starts there', async () => {
        const { video } = await loaded(12);
        expect(video.currentTime).toBeCloseTo(12.001, 6);
    });

    test('plays the element inline, never in its own fullscreen player', () => {
        const { video } = build();
        expect(video.attributes.playsinline).toBe('');
        expect(video.playsInline).toBe(true);
    });

    test('currentTime is the time of the frame on the canvas, not the seek target', async () => {
        const { engine, video } = await loaded(0);

        engine.currentTime = 40;
        expect(engine.currentTime).toBe(0);

        video.present(40);
        expect(engine.currentTime).toBe(40);
    });

    test('a seek lands a millisecond inside the target frame, and is clamped to the video', async () => {
        const { engine, video } = await loaded(0);

        engine.currentTime = 4.04;
        expect(video.currentTime).toBeCloseTo(4.041, 6);

        engine.currentTime = 500;
        expect(video.currentTime).toBe(100);

        engine.currentTime = -3;
        expect(video.currentTime).toBeCloseTo(0, 6);
    });

    test('a frame callback reports the frame painted, with its own time as rawFrameTime', async () => {
        const { engine, video } = await loaded(0);
        const seen = [];
        engine.requestVideoFrameCallback((now, metadata) => seen.push(metadata));

        video.present(8.4);

        expect(seen).toHaveLength(1);
        expect(seen[0].mediaTime).toBe(8.4);
        expect(seen[0].rawFrameTime).toBe(8.4);
        expect(seen[0].frameIndex).toBe(210);
        expect(seen[0].width).toBe(1920);
    });

    test('a seek the browser sends no frame callback for is still painted, at its frame', async () => {
        jest.useFakeTimers();
        try {
            const { engine, video, drawn } = await loaded(94.44);
            const seen = [];
            engine.requestVideoFrameCallback((now, metadata) => seen.push(metadata.rawFrameTime));

            engine.currentTime = 94.4;
            video.fire('seeking');
            video.present(94.4);
            video.fire('seeked');
            jest.runAllTimers();
            expect(seen).toEqual([94.4]);

            // Back onto the opening frame: the element lands, and no callback comes.
            engine.requestVideoFrameCallback((now, metadata) => seen.push(metadata.rawFrameTime));
            engine.currentTime = 94.44;
            video.currentTime = 94.441;
            video.fire('seeking');
            video.fire('seeked');
            jest.runAllTimers();

            expect(seen).toEqual([94.4, 94.44]);
            expect(engine.currentTime).toBe(94.44);
            expect(drawn).toHaveLength(3);
        } finally {
            jest.useRealTimers();
        }
    });

    test('a late frame callback from before a seek is not reported as the seek\'s frame', async () => {
        const { engine, video } = await loaded(29.96);
        const seen = [];
        engine.requestVideoFrameCallback((now, metadata) => seen.push(metadata.rawFrameTime));

        engine.currentTime = 39.6;
        video.seeking = true;
        video.present(29.96);
        expect(seen).toEqual([]);

        video.seeking = false;
        video.present(39.6);
        expect(seen).toEqual([39.6]);
    });

    test('a seek the browser does call back for is painted once, not twice', async () => {
        jest.useFakeTimers();
        try {
            const { engine, video, drawn } = await loaded(0);
            engine.currentTime = 4;
            video.fire('seeking');
            video.present(4);
            video.fire('seeked');
            jest.runAllTimers();
            expect(drawn).toHaveLength(2);
        } finally {
            jest.useRealTimers();
        }
    });

    test('frame callbacks are one-shot, and can be cancelled', async () => {
        const { engine, video } = await loaded(0);
        const kept = jest.fn();
        const cancelled = jest.fn();
        engine.requestVideoFrameCallback(kept);
        engine.cancelVideoFrameCallback(engine.requestVideoFrameCallback(cancelled));

        video.present(1);
        video.present(2);

        expect(kept).toHaveBeenCalledTimes(1);
        expect(cancelled).not.toHaveBeenCalled();
    });

    test('refuses a reverse or zero rate and keeps playing forward at the old one', async () => {
        const { engine, video } = await loaded(0);
        const debug = jest.fn();
        engine.addEventListener('debug', debug);

        engine.playbackRate = 2;
        engine.playbackRate = -1;
        engine.playbackRate = 0;

        expect(video.playbackRate).toBe(2);
        expect(engine.playbackRate).toBe(2);
        expect(debug).toHaveBeenCalledTimes(2);
    });

    test('when the browser blocks sound, plays muted and says so; resumeAudio gives the sound back', async () => {
        const { engine, video } = await loaded(0);
        const blocked = Object.assign(new Error('no gesture'), { name: 'NotAllowedError' });
        video.playResults.push(blocked);

        engine.play();
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(video.paused).toBe(false);
        expect(video.muted).toBe(true);
        expect(engine.audioBlocked).toBe(true);
        // What the person asked for, not the browser's mute.
        expect(engine.muted).toBe(false);

        await engine.resumeAudio();
        expect(engine.audioBlocked).toBe(false);
        expect(video.muted).toBe(false);
    });

    test('forwards the element events under the shim names once loaded', async () => {
        const { engine, video } = await loaded(0);
        const seen = [];
        for (const type of ['playing', 'pause', 'seeking', 'seeked', 'waiting']) {
            engine.addEventListener(type, (event) => seen.push(event));
        }

        for (const type of ['playing', 'pause', 'seeking', 'seeked', 'waiting']) video.fire(type);

        expect(seen.map((event) => event.type)).toEqual(['playing', 'pause', 'seeking', 'seeked', 'waiting']);
        expect(seen[4].reason).toBe('fetching');
        expect(seen[0].target).toBe(engine);
    });

    test('shades the scrub bar from what the browser has buffered', async () => {
        const { engine } = await loaded(0);
        const states = engine.getSegmentStates();

        expect(states).toHaveLength(10);
        expect(states.filter((state) => state.fetched).map((state) => state.index)).toEqual([0, 1]);
    });

    test('holds no caches of its own', async () => {
        const { engine } = await loaded(0);
        expect(engine.getCacheConfig().decoded.cacheBudgetBytes).toBe(0);
        expect(engine.setDecodedCacheBudgetBytes(5 * 1024 ** 3).cacheBudgetBytes).toBe(0);
    });

    test('close lets the browser drop the stream and takes the element away', async () => {
        const { engine, video } = await loaded(0);
        const late = jest.fn();
        engine.requestVideoFrameCallback(late);

        engine.close();

        expect(video.paused).toBe(true);
        expect(video.attributes.src).toBeUndefined();
        expect(video.removed).toBe(true);
        expect(late).not.toHaveBeenCalled();
    });

    test('a load the browser cannot open rejects', async () => {
        const { engine, video } = build();
        const loading = engine.load(0);
        video.error = { code: 4 };
        video.fire('error');

        await expect(loading).rejects.toThrow(/could not open/);
    });
});

describe('choosing the engine', () => {
    /** A window whose pointer queries answer as given. */
    const windowWith = ({ coarse, fine }) => ({
        matchMedia: (query) => ({ matches: query === '(pointer: coarse)' ? coarse : query === '(pointer: fine)' ? fine : false }),
    });

    test('a finger as the only pointer is touch-first', () => {
        expect(isTouchFirstDevice(windowWith({ coarse: true, fine: false }))).toBe(true);
    });

    test('a mouse, even beside a touch screen, is not', () => {
        expect(isTouchFirstDevice(windowWith({ coarse: false, fine: true }))).toBe(false);
        expect(isTouchFirstDevice(windowWith({ coarse: true, fine: true }))).toBe(false);
    });

    /** Asks the player's choice with the given options, on a phone. */
    function choose(options) {
        const saved = global.window;
        global.window = windowWith({ coarse: true, fine: false });
        try {
            return MarpVideoPlayer.prototype._usesNativeEngine.call({ options });
        } finally {
            global.window = saved;
        }
    }

    test('auto picks the light engine on a phone', () => {
        expect(choose({})).toBe(true);
        expect(choose({ engine: 'auto' })).toBe(true);
    });

    test('a WebView2 host always keeps the WebCodecs engine', () => {
        expect(choose({ webview2Bridge: true })).toBe(false);
    });

    test('a host can force either engine', () => {
        expect(choose({ engine: 'webcodecs' })).toBe(false);
        expect(choose({ engine: 'native', webview2Bridge: true })).toBe(true);
    });
});

describe('the speed shuttle on an engine that refuses reverse', () => {
    test('stepping into reverse does not start forward playback instead', () => {
        const calls = [];
        const context = {
            engine: {
                paused: true,
                playbackRate: 1,
                play: () => calls.push('play'),
                pause: () => calls.push('pause'),
            },
            // The light engine's rule: a reverse rate does not take.
            setPlaybackRate(rate) {
                if (rate > 0) context.engine.playbackRate = rate;
            },
            log() {},
        };

        MarpVideoPlayer.prototype.stepPlaybackRate.call(context, -1);

        expect(calls).toEqual([]);
        expect(context.engine.playbackRate).toBe(1);
    });
});
