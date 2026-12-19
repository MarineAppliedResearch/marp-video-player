/**
 * On a phone the player plays through the browser's own video element (#40).
 *
 * The WebCodecs engine keeps whole decoded units in memory -- about 3 GB on
 * an original 1080p file, whatever budget it is given -- which a phone tab
 * cannot hold. These tests run the light engine in a real browser emulating
 * a phone, so real decoding, a real <video> element and a real canvas:
 *
 *   - it is the engine chosen on a phone, and not on a desktop;
 *   - the picture on the canvas is exactly the frame the engine reports,
 *     read back from the pixels, after seeks and one-frame steps (R3, R4);
 *   - it plays forward and refuses reverse (R5);
 *   - it creates no VideoFrames of its own (R6).
 *
 * The clip has its frame number painted into every frame as ten black or
 * white blocks, one per bit, so the frame on the canvas can be read back
 * exactly. It is made with ffmpeg on first run, so ffmpeg must be on PATH;
 * the run fails rather than skips without it.
 *
 * Jellyfin is faked on the page's own origin: the two requests the light
 * engine makes -- PlaybackInfo, and the original file by its static stream
 * -- are answered from the clip. No server is touched.
 *
 * @fileoverview Browser tests for the phone engine.
 */

import { existsSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, devices } from '@playwright/test';

/** This file's directory. ESM has no __dirname. */
const HERE = dirname(fileURLToPath(import.meta.url));

/** Made by ensureClip(); 40 s at 25 fps, a keyframe every 10 s (like the original dives). */
const CLIP_NAME = 'frame-number-360p25.mp4';
const CLIP = join(HERE, '..', '..', '.test-media', CLIP_NAME);
const FPS = 25;
const FRAMES = 1000;

/** Where the fake Jellyfin lives: under the test server's own origin, so no CORS. */
const FAKE_SERVER_PATH = '/fake-jellyfin';
const ITEM_ID = 'frame-number-item';

/** Paints the frame number as ten 64-px blocks, bit i in block i: white is 1. */
function ensureClip() {
    if (existsSync(CLIP)) {
        return;
    }
    mkdirSync(dirname(CLIP), { recursive: true });
    try {
        execFileSync('ffmpeg', [
            '-v', 'error', '-y',
            '-f', 'lavfi', '-i', `color=c=black:s=640x360:r=${FPS}:d=${FRAMES / FPS}`,
            '-vf', "geq=lum='16+219*mod(floor(N/pow(2,floor(X/64))),2)':cb=128:cr=128,format=yuv420p",
            '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18',
            '-g', '250', '-keyint_min', '250', '-sc_threshold', '0',
            '-movflags', '+faststart', CLIP,
        ]);
    } catch (err) {
        throw new Error(`Could not make ${CLIP_NAME} with ffmpeg (is it on PATH?): ${err.message}`);
    }
}

/**
 * Answers the light engine's two Jellyfin requests from the clip.
 *
 * @param {Object} page - Playwright page.
 */
async function fakeJellyfin(page) {
    await page.route(`**${FAKE_SERVER_PATH}/Items/*/PlaybackInfo*`, (route) =>
        route.fulfill({
            contentType: 'application/json',
            body: JSON.stringify({
                PlaySessionId: 'play-session',
                MediaSources: [{
                    Id: 'media-source',
                    Bitrate: 200_000,
                    SupportsTranscoding: true,
                    MediaStreams: [{ Type: 'Video', Width: 640, Height: 360, RealFrameRate: FPS, AverageFrameRate: FPS }],
                }],
            }),
        }));
    // The original file, by range, from the test server itself.
    await page.route(`**${FAKE_SERVER_PATH}/Videos/*/stream*`, (route) =>
        route.continue({ url: new URL(`/.test-media/${CLIP_NAME}`, route.request().url()).href }));
}

/**
 * Builds the player on a bare page the way a site embeds it: the bundle and
 * one call, signed in to the fake server, loading the clip's item.
 *
 * @param {Object} page - Playwright page.
 */
async function openPlayer(page) {
    // Counts VideoFrames anything on the page creates: the light engine must make none.
    await page.addInitScript(() => {
        window.__videoFramesMade = 0;
        if (window.VideoFrame) {
            const Native = window.VideoFrame;
            window.VideoFrame = class extends Native {
                constructor(...args) {
                    super(...args);
                    window.__videoFramesMade += 1;
                }
            };
        }
    });
    await fakeJellyfin(page);
    await page.goto('webview2-check.html');
    const origin = new URL(page.url()).origin;
    await page.setContent(`<!DOCTYPE html>
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <div id="mount" style="width:100vw;height:56vw"></div>
        <script src="${origin}/app/dist/marp-video-player.standalone.js"></script>
        <script>
            window.player = MarpVideoEngine.createMarpVideoPlayer(document.getElementById('mount'), {
                aspectRatio: null,
                maxWidth: null,
                muted: true,
                exposeGlobals: true,
                jellyfin: { serverUrl: '${origin}${FAKE_SERVER_PATH}', accessToken: 'token', userId: 'user' },
            });
            window.loaded = window.player.loadItem('${ITEM_ID}', null);
        </script>`);
    await page.evaluate(() => window.loaded);
    await expect.poll(() => page.evaluate(() => Boolean(window.marpVideo)), { timeout: 60_000 }).toBe(true);
}

/**
 * Seeks (or steps) and returns, once the new frame is painted, the frame
 * the engine reports and the frame read back from the canvas pixels.
 *
 * @param {Object} page - Playwright page.
 * @param {string} action - 'seek' with a frame number, or 'step' with +1/-1.
 * @param {number} value - Frame number, or step direction.
 * @returns {Promise<{reported: number, painted: number}>}
 */
async function moveAndRead(page, action, value) {
    return page.evaluate(({ action: kind, value: amount, fps }) => new Promise((resolve, reject) => {
        const engine = window.marpVideo;
        const timer = setTimeout(() => reject(new Error(`no frame painted after ${kind} ${amount}`)), 20_000);
        engine.requestVideoFrameCallback((now, metadata) => {
            clearTimeout(timer);
            const canvas = document.querySelector('.marp-canvas');
            const context = canvas.getContext('2d');
            const blockWidth = canvas.width / 10;
            let painted = 0;
            for (let bit = 0; bit < 10; bit++) {
                const [red] = context.getImageData(Math.floor(blockWidth * (bit + 0.5)), Math.floor(canvas.height / 2), 1, 1).data;
                if (red > 128) painted += 2 ** bit;
            }
            resolve({ reported: Math.round(metadata.rawFrameTime * fps), painted });
        });
        if (kind === 'seek') {
            engine.currentTime = amount / fps;
        } else {
            window.player.stepFrame(amount);
        }
    }), { action, value, fps: FPS });
}

test.describe('on a phone', () => {
    // The device's screen, touch and user agent; not its browser type, which
    // would force a worker of its own.
    const { defaultBrowserType, ...phone } = devices['Pixel 7'];
    test.use(phone);

    test.beforeAll(() => ensureClip());

    test('plays through the browser\'s own element, frame-exact, holding no frames of its own', async ({ page }) => {
        await openPlayer(page);

        expect(await page.evaluate(() => MarpVideoEngine.isTouchFirstDevice(window)), 'the emulated phone reads as touch-first').toBe(true);
        expect(await page.evaluate(() => window.marpVideo.engineKind), 'R1: the light engine is chosen').toBe('native');
        expect(await page.evaluate(() => window.marpVideo.fps)).toBe(FPS);

        // R3: the canvas shows exactly the frame reported, after seeks
        // anywhere -- including the frames either side of a keyframe.
        for (const frame of [100, 249, 250, 251, 749, 990]) {
            const { reported, painted } = await moveAndRead(page, 'seek', frame);
            expect({ frame, reported, painted }, `seek to frame ${frame}`).toEqual({ frame, reported: frame, painted: frame });
        }

        // R4: one-frame steps, forward and back, across a keyframe at 500.
        await moveAndRead(page, 'seek', 499);
        expect(await moveAndRead(page, 'step', 1), 'step forward onto the keyframe').toEqual({ reported: 500, painted: 500 });
        expect(await moveAndRead(page, 'step', 1), 'step forward past it').toEqual({ reported: 501, painted: 501 });
        expect(await moveAndRead(page, 'step', -1), 'step back').toEqual({ reported: 500, painted: 500 });
        expect(await moveAndRead(page, 'step', -1), 'step back across the keyframe').toEqual({ reported: 499, painted: 499 });

        // R5: reverse is refused, and does not start forward playback instead.
        await page.evaluate(() => window.player.setPlaybackRate(-1));
        expect(await page.evaluate(() => window.marpVideo.playbackRate)).toBeGreaterThan(0);
        expect(await page.evaluate(() => window.marpVideo.paused)).toBe(true);

        // Plays forward: the painted frame number climbs.
        const before = await moveAndRead(page, 'seek', 100);
        await page.evaluate(() => window.marpVideo.play());
        await page.waitForTimeout(2000);
        await page.evaluate(() => window.marpVideo.pause());
        const after = await moveAndRead(page, 'step', 1);
        expect(after.painted, 'two seconds of play moved the picture on').toBeGreaterThan(before.painted + 25);
        expect(after.painted).toBe(after.reported);

        // A seek made from inside a frame callback still paints. MARP_API's video page
        // lands on a moment this way -- a frame short first, then onto it from the
        // callback for that frame -- and the browser sends no frame callback for the
        // second seek when it lands on a frame it showed a moment before.
        // The page's own order: open the video at the frame, then at once a frame
        // short, and back onto it from the callback for that frame.
        const landed = await page.evaluate(async ({ fps, item }) => {
            const engine = await window.player.loadItem(item, null, { startTime: 300 / fps });
            return new Promise((resolve) => {
                const seen = [];
                const timer = setTimeout(() => resolve(seen), 5_000);
                const onFrame = (now, metadata) => {
                    seen.push(Math.round(metadata.rawFrameTime * fps));
                    if (seen.length === 1) engine.currentTime = 300 / fps;
                    if (seen.length === 2) {
                        clearTimeout(timer);
                        resolve(seen);
                        return;
                    }
                    engine.requestVideoFrameCallback(onFrame);
                };
                engine.requestVideoFrameCallback(onFrame);
                engine.currentTime = 299 / fps;
            });
        }, { fps: FPS, item: ITEM_ID });
        expect(landed, 'a frame short, then back onto the opening frame from the callback').toEqual([299, 300]);
        const settled = await page.evaluate(() => window.marpVideo.currentTime);
        expect(Math.round(settled * FPS)).toBe(300);

        // R6: nothing on the page created a VideoFrame.
        expect(await page.evaluate(() => window.__videoFramesMade), 'R6: no decoded frames held by the player').toBe(0);
    });
});

test.describe('on a desktop', () => {
    test.use({ viewport: { width: 1280, height: 800 } });

    test.beforeAll(() => ensureClip());

    test('keeps the WebCodecs engine', async ({ page }) => {
        await openPlayer(page);
        expect(await page.evaluate(() => window.marpVideo.engineKind ?? 'webcodecs')).toBe('webcodecs');
    });
});
