/**
 * The light engine: plays through the browser's own <video> element and
 * paints each frame it presents onto the player's canvas.
 *
 * Built for phones (#40). The WebCodecs engine keeps whole decoded units
 * in memory so it can step and reverse instantly -- measured at about
 * 300 MB on a 720p transcode and about 3 GB on an original 1080p file,
 * whatever budget it is given -- and copies every frame out of the
 * hardware decoder. A phone tab cannot hold that. The browser's own
 * element decodes in hardware and keeps a handful of frames.
 *
 * It answers the same surface as {@link module:video-engine/marp-video-shim.MarpVideoShim},
 * so the player's controls and every page built on `window.marpVideo`
 * work unchanged. What it gives up is reverse playback: a negative rate
 * is refused, and stepping back is a one-frame seek.
 *
 * The picture still goes to the player's canvas rather than the <video>
 * being shown, because pages size and place their overlays from that
 * canvas (MARP_API's video page draws its boxes over it). Drawing a
 * hardware-decoded video into a 2D canvas stays on the GPU.
 *
 * @fileoverview <video>-backed engine with the marpVideo surface, for phones.
 * @module video-engine/native-video-engine
 */

/** Width of a scrub-bar shading block, in seconds. There are no real units here, only what the browser has buffered. */
const SHADING_BLOCK_SECONDS = 10;

/**
 * Added to every seek target, in seconds.
 *
 * A seek to a frame's exact start time can land on the frame before it
 * when the time does not survive floating point -- and stepping one frame
 * is exactly that seek. A millisecond is far inside any frame (one lasts
 * 33-40 ms here), so the frame that starts at the target always wins.
 */
const SEEK_NUDGE_SECONDS = 0.001;

/**
 * How long after a seek lands to wait for the browser's frame callback before painting
 * anyway, in ms.
 *
 * Chrome does not always call requestVideoFrameCallback for a seek that lands on a frame
 * it showed a moment earlier. Seen on MARP_API's video page, which opens on a moment,
 * seeks a frame short and seeks back from the callback for that frame: the element was on
 * the right frame and nothing repainted the canvas, so the picture stayed a frame short.
 */
const SEEK_PAINT_GRACE_MS = 120;

/** How long the first picture may take to appear before the load is called failed, in ms. */
const FIRST_FRAME_TIMEOUT_MS = 60_000;

/**
 * Picks the frame rate to step by from what Jellyfin reports.
 *
 * Some cameras' files report a placeholder real frame rate (10000 fps on
 * the Deep Trekker footage) while the average is right; a nominal rate far
 * from the average is not believed. Same rule as MARP_API's
 * getVideoFrameRate.
 *
 * @param {number} realFrameRate - Jellyfin's RealFrameRate.
 * @param {number} averageFrameRate - Jellyfin's AverageFrameRate.
 * @returns {number} Frames per second, or NaN when neither is usable.
 */
export function chooseFrameRate(realFrameRate, averageFrameRate) {
    const real = Number(realFrameRate);
    const average = Number(averageFrameRate);
    const realOk = Number.isFinite(real) && real > 0;
    const averageOk = Number.isFinite(average) && average > 0;

    if (realOk && averageOk && (real > 240 || real > average * 1.5)) {
        return average;
    }
    if (realOk && real <= 240) {
        return real;
    }
    return averageOk ? average : NaN;
}

/**
 * @class NativeVideoEngine
 */
export class NativeVideoEngine {
    /**
     * @param {Object} params
     * @param {HTMLCanvasElement} params.canvas - The player's canvas; each presented frame is drawn here.
     * @param {HTMLElement} params.host - Element the <video> is placed in, behind the canvas.
     * @param {string} params.url - Media URL the browser can play by itself (Jellyfin's static stream).
     * @param {number} params.fps - Frame rate to step by. The element does not report one.
     * @param {boolean} [params.hasAudio] - Whether the media has a sound track.
     * @param {Document} [params.document] - Document to build the <video> in. Default the global one.
     */
    constructor({ canvas, host, url, fps, hasAudio = true, document: doc = globalThis.document }) {
        this.canvas = canvas;
        this.fps = fps;
        this.videoWidth = 0;
        this.videoHeight = 0;
        this.readyState = 0;
        this.engineKind = 'native';

        this._hasAudio = Boolean(hasAudio);
        this._listeners = new Map();
        this._frameCallbacks = [];
        this._presentedFrames = 0;
        this._shownTime = NaN;
        this._audioBlocked = false;
        this._closed = false;

        const video = doc.createElement('video');
        video.className = 'marp-native-video';
        // Inline on iOS, never its own fullscreen player; no controls of its own.
        video.setAttribute('playsinline', '');
        video.playsInline = true;
        video.preload = 'auto';
        video.crossOrigin = 'anonymous';
        video.controls = false;
        // Under the canvas and the same size: kept in the layout and on
        // screen, because a mobile browser may stop presenting frames of a
        // video it considers hidden. z-index -1 puts it beneath the canvas
        // without lifting it over the player's overlays and spinner.
        video.setAttribute('aria-hidden', 'true');
        video.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;z-index:-1;object-fit:contain;pointer-events:none;';
        host.appendChild(video);
        this._video = video;
        this._context = canvas.getContext('2d');

        this._wireVideoEvents();
        this._paintAfterSeekIfNeeded();
        video.src = url;
    }

    /**
     * Waits for metadata, seeks to the start time, and resolves once the
     * first picture is on the canvas -- the WebCodecs engine also resolves
     * with a frame already displayed.
     *
     * @async
     * @param {number} [startTime] - Seconds to open at. Default 0.
     * @returns {Promise<NativeVideoEngine>} This engine.
     */
    async load(startTime = 0) {
        const video = this._video;
        await this._once(['loadedmetadata'], 'the browser could not open this video');

        this.videoWidth = video.videoWidth;
        this.videoHeight = video.videoHeight;
        this.canvas.width = video.videoWidth;
        this.canvas.height = video.videoHeight;

        const firstFrame = new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('no picture arrived from the video')), FIRST_FRAME_TIMEOUT_MS);
            this._onFirstPaint = () => {
                clearTimeout(timer);
                resolve();
            };
        });

        this._startFrameLoop();
        video.currentTime = Math.max(0, Number(startTime) || 0) + SEEK_NUDGE_SECONDS;
        await firstFrame;

        this.readyState = 4;
        this._dispatch('loadedmetadata');
        this._dispatch('durationchange');
        return this;
    }

    /** @returns {number} Time of the frame on the canvas, in seconds; the element's clock until one is shown. */
    get currentTime() {
        return Number.isFinite(this._shownTime) ? this._shownTime : this._video.currentTime;
    }

    /** @param {number} value - Seek target, in seconds. */
    set currentTime(value) {
        const target = Number(value);
        if (!Number.isFinite(target)) {
            return;
        }
        const end = Number.isFinite(this._video.duration) ? this._video.duration : target;
        this._video.currentTime = Math.max(0, Math.min(end, target + SEEK_NUDGE_SECONDS));
    }

    /** @returns {number} Total duration, in seconds. */
    get duration() {
        return this._video.duration;
    }

    /** @returns {boolean} True when paused. */
    get paused() {
        return this._video.paused;
    }

    /** @returns {boolean} True while a seek is in progress. */
    get seeking() {
        return this._video.seeking;
    }

    /** @returns {number} Current playback rate. */
    get playbackRate() {
        return this._video.playbackRate;
    }

    /**
     * Sets a forward playback rate. A negative or zero rate is refused:
     * the browser's element cannot play backwards.
     *
     * @param {number} rate - New playback rate.
     */
    set playbackRate(rate) {
        const value = Number(rate);
        if (!Number.isFinite(value) || value <= 0) {
            this._dispatch('debug', { message: `playbackRate ${rate} refused: this engine plays forward only` });
            return;
        }
        this._video.playbackRate = value;
    }

    /** @returns {number} Playback volume, 0 to 1. */
    get volume() {
        return this._video.volume;
    }

    /** @param {number} value - New volume, clamped to 0..1. */
    set volume(value) {
        const clamped = Math.max(0, Math.min(1, Number(value)));
        if (Number.isFinite(clamped)) {
            this._video.volume = clamped;
        }
    }

    /** @returns {boolean} Whether sound is muted, as the person asked -- not the mute applied while the browser blocks sound. */
    get muted() {
        return this._audioBlocked ? this._wantedMuted : this._video.muted;
    }

    /** @param {boolean} value - New mute state. */
    set muted(value) {
        if (this._audioBlocked) {
            this._wantedMuted = Boolean(value);
            this._dispatch('volumechange', { volume: this.volume, muted: this.muted });
            return;
        }
        this._video.muted = Boolean(value);
    }

    /** @returns {boolean} Whether the media has a sound track. */
    get hasAudio() {
        return this._hasAudio;
    }

    /** @returns {boolean} True while the browser withholds sound until someone touches the page. */
    get audioBlocked() {
        return this._audioBlocked;
    }

    /**
     * Lifts the browser's sound block. Only works from a gesture handler.
     *
     * @async
     * @returns {Promise<boolean>} True if sound is available afterwards.
     */
    async resumeAudio() {
        if (!this._audioBlocked) {
            return this._hasAudio;
        }
        this._audioBlocked = false;
        this._video.muted = Boolean(this._wantedMuted);
        this._dispatch('volumechange', { volume: this.volume, muted: this.muted });
        return true;
    }

    /**
     * Starts playback. When the browser refuses sound before a gesture,
     * plays muted rather than not at all, and says so through audioBlocked.
     *
     * @returns {void}
     */
    play() {
        const attempt = this._video.play();
        if (!attempt || typeof attempt.catch !== 'function') {
            return;
        }
        attempt.catch((err) => {
            if (err && err.name === 'NotAllowedError' && !this._video.muted) {
                this._wantedMuted = false;
                this._audioBlocked = true;
                this._video.muted = true;
                this._dispatch('volumechange', { volume: this.volume, muted: this.muted });
                this._video.play().catch((again) => this._dispatchError(again));
                return;
            }
            if (err && err.name !== 'AbortError') {
                this._dispatchError(err);
            }
        });
    }

    /** @returns {void} */
    pause() {
        this._video.pause();
    }

    /**
     * One-shot callback for the next frame painted onto the canvas, with
     * the same metadata the WebCodecs engine gives.
     *
     * @param {function(number, Object): void} callback - Invoked with `(now, metadata)`.
     * @returns {symbol} Handle for cancelVideoFrameCallback.
     */
    requestVideoFrameCallback(callback) {
        const handle = Symbol('marpVideoFrameCallback');
        this._frameCallbacks.push({ handle, callback });
        return handle;
    }

    /** @param {symbol} handle - From requestVideoFrameCallback. */
    cancelVideoFrameCallback(handle) {
        this._frameCallbacks = this._frameCallbacks.filter((entry) => entry.handle !== handle);
    }

    /**
     * Scrub-bar shading from what the browser has buffered. There are no
     * decoded units to report, so buffered counts as both.
     *
     * @returns {Array<{index: number, startTime: number, endTime: number, fetched: boolean, decoded: boolean, pinned: boolean}>}
     */
    getSegmentStates() {
        const duration = this._video.duration;
        if (!Number.isFinite(duration) || duration <= 0) {
            return [];
        }
        const ranges = this._video.buffered;
        const states = [];
        for (let index = 0, start = 0; start < duration; index++, start += SHADING_BLOCK_SECONDS) {
            const end = Math.min(duration, start + SHADING_BLOCK_SECONDS);
            let held = false;
            for (let r = 0; r < ranges.length && !held; r++) {
                held = ranges.start(r) <= start + 0.01 && ranges.end(r) >= end - 0.01;
            }
            states.push({ index, startTime: start, endTime: end, fetched: held, decoded: held, pinned: false });
        }
        return states;
    }

    /** The browser manages its own buffer; there is no cache to size. Returns the empty config. */
    setRawSegmentCacheBudgetBytes() {
        return this.getCacheConfig().raw;
    }

    /** Alias kept for the shim's surface. */
    setRawSegmentCacheSize() {
        return this.getCacheConfig().raw;
    }

    /** The browser manages its own buffer; there is no cache to size. Returns the empty config. */
    setDecodedCacheBudgetBytes() {
        return this.getCacheConfig().decoded;
    }

    /** @returns {{raw: Object, decoded: Object}} Zeroes: this engine holds no caches of its own. */
    getCacheConfig() {
        return {
            raw: { maxRawCacheBytes: 0, cachedRawBytes: 0, cachedRawSegments: 0, protectedRawSegments: 0 },
            decoded: { cacheBudgetBytes: 0, maxSegmentsBuffered: 0, cachedDecodedSegments: 0 },
        };
    }

    /** @returns {Object} Playback state, in the WebCodecs engine's field names where they apply. */
    getDebugState() {
        const time = this.currentTime;
        return {
            engine: 'native',
            currentSegmentIndex: Math.floor(time / SHADING_BLOCK_SECONDS),
            currentFrameIdx: Math.round(time * this.fps),
            currentRawFrameTime: Number.isFinite(this._shownTime) ? this._shownTime : null,
            currentTime: time,
            pausedAnchorTime: time,
            playing: !this._video.paused,
            seeking: this._video.seeking,
        };
    }

    /** @param {string} type @param {function(Object): void} callback */
    addEventListener(type, callback) {
        if (!this._listeners.has(type)) {
            this._listeners.set(type, new Set());
        }
        this._listeners.get(type).add(callback);
    }

    /** @param {string} type @param {function(Object): void} callback */
    removeEventListener(type, callback) {
        if (this._listeners.has(type)) {
            this._listeners.get(type).delete(callback);
        }
    }

    /** Stops playback and lets the browser release the stream. */
    close() {
        this._closed = true;
        this._frameCallbacks = [];
        const video = this._video;
        video.pause();
        // Emptying src and reloading is what makes a browser drop the
        // connection and its decoder; pausing alone keeps both.
        video.removeAttribute('src');
        video.load();
        video.remove();
    }

    /**
     * Paints every frame the element presents, then answers waiting frame
     * callbacks with that frame's own time.
     *
     * @private
     */
    _startFrameLoop() {
        const video = this._video;
        this._loopStarted = true;
        const onFrame = (now, metadata) => {
            if (this._closed) {
                return;
            }
            // A frame shown while a seek is under way is from before it: a late
            // callback for the last seek, which the seek fallback may already
            // have painted. Answering with it would report the old frame for the
            // new seek (seen as frame 749 reported for a seek to 990).
            if (!video.seeking) {
                this._paint(metadata.mediaTime);
            }
            video.requestVideoFrameCallback(onFrame);
        };
        video.requestVideoFrameCallback(onFrame);
    }

    /**
     * @private
     * @param {number} mediaTime - Presentation time of the frame the element just showed.
     */
    _paint(mediaTime) {
        this._context.drawImage(this._video, 0, 0, this.canvas.width, this.canvas.height);
        this._shownTime = mediaTime;
        this._presentedFrames += 1;

        if (this._onFirstPaint) {
            const done = this._onFirstPaint;
            this._onFirstPaint = null;
            done();
        }

        if (this._frameCallbacks.length === 0) {
            return;
        }
        const toFire = this._frameCallbacks;
        this._frameCallbacks = [];
        const now = performance.now();
        const metadata = {
            mediaTime,
            presentedFrames: this._presentedFrames,
            expectedDisplayTime: now + 16.6,
            presentationTime: now,
            width: this.canvas.width,
            height: this.canvas.height,
            segmentIndex: Math.floor(mediaTime / SHADING_BLOCK_SECONDS),
            frameIndex: Math.round(mediaTime * this.fps),
            // The frame's own time: what pages read to line boxes up with
            // the picture. On the original file it is the same as mediaTime.
            rawFrameTime: mediaTime,
        };
        for (const { callback } of toFire) {
            try {
                callback(now, metadata);
            } catch (err) {
                console.error('marpVideo frame callback threw', err);
            }
        }
    }

    /**
     * Paints the landed frame when a seek ends and the browser sent no frame callback for
     * it (see SEEK_PAINT_GRACE_MS). The time is the seek's own, snapped to the frame it
     * falls in: the element reports no frame time without a callback.
     *
     * @private
     */
    _paintAfterSeekIfNeeded() {
        const video = this._video;
        let paintsAtSeek = 0;
        video.addEventListener('seeking', () => {
            paintsAtSeek = this._presentedFrames;
        });
        video.addEventListener('seeked', () => {
            setTimeout(() => {
                if (this._closed || video.seeking || this._presentedFrames !== paintsAtSeek || !this._loopStarted) {
                    return;
                }
                const frame = Math.floor(video.currentTime * this.fps + 1e-6);
                this._paint(frame / this.fps);
            }, SEEK_PAINT_GRACE_MS);
        });
    }

    /**
     * Forwards the element's events under the names the shim uses.
     *
     * @private
     */
    _wireVideoEvents() {
        const video = this._video;
        const forward = (type, map = type, detail = () => ({})) =>
            video.addEventListener(type, () => {
                if (!this._closed && this.readyState === 4) {
                    this._dispatch(map, detail());
                }
            });

        forward('playing');
        forward('pause');
        forward('canplay');
        forward('durationchange');
        forward('resize');
        forward('waiting', 'waiting', () => ({ reason: 'fetching' }));
        forward('seeking', 'seeking', () => ({ targetTime: video.currentTime, segmentIndex: Math.floor(video.currentTime / SHADING_BLOCK_SECONDS) }));
        forward('seeked', 'seeked', () => ({ currentTime: video.currentTime, frameIndex: Math.round(video.currentTime * this.fps) }));
        forward('volumechange', 'volumechange', () => ({ volume: this.volume, muted: this.muted }));
        video.addEventListener('error', () => {
            // During load the failure rejects load() instead.
            if (!this._closed && this.readyState === 4) {
                const code = video.error ? video.error.code : 0;
                this._dispatchError(new Error(`the browser could not play this video (media error ${code})`));
            }
        });
    }

    /**
     * Resolves on the first of `types`, rejects on an element error.
     *
     * @private
     */
    _once(types, failure) {
        const video = this._video;
        return new Promise((resolve, reject) => {
            const done = () => {
                for (const type of types) video.removeEventListener(type, done);
                video.removeEventListener('error', fail);
                resolve();
            };
            const fail = () => {
                for (const type of types) video.removeEventListener(type, done);
                const code = video.error ? video.error.code : 0;
                reject(new Error(`${failure} (media error ${code})`));
            };
            for (const type of types) video.addEventListener(type, done);
            video.addEventListener('error', fail);
        });
    }

    /** @private */
    _dispatch(type, detail) {
        const set = this._listeners.get(type);
        if (!set) {
            return;
        }
        for (const callback of set) {
            try {
                callback({ type, target: this, ...detail });
            } catch (err) {
                console.error(`marpVideo listener for "${type}" threw`, err);
            }
        }
    }

    /** @private */
    _dispatchError(err) {
        console.error('NativeVideoEngine error', err);
        this._dispatch('error', { error: err });
    }
}

/**
 * True on a device whose main pointer is a finger: a phone or a tablet.
 * The same test MARP_API's video page already uses to treat a device as
 * not a desktop.
 *
 * @param {Window} [win] - Window to ask. Default the global one.
 * @returns {boolean} True for a touch-first device.
 */
export function isTouchFirstDevice(win = globalThis.window) {
    if (!win || typeof win.matchMedia !== 'function') {
        return false;
    }
    return win.matchMedia('(pointer: coarse)').matches && !win.matchMedia('(pointer: fine)').matches;
}
