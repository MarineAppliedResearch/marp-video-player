/**
 * Zooming in on the picture (#44), on a desktop and on a phone.
 *
 * In a real browser, on the frame-numbered clip:
 *
 *   - desktop: the wheel zooms about the pointer, a drag moves the zoomed
 *     picture without pausing it, a click still pauses, and
 *     the chip shows the zoom and puts the whole picture back;
 *   - phone: a pinch zooms, one finger moves the zoomed picture, a tap still
 *     pauses;
 *   - a host hears every change as a `marpzoom` event.
 *
 * The zoom is read back from where the canvas really is on screen, not from
 * the player's own figures, so a transform that was set and not shown fails.
 *
 * @fileoverview Browser tests for zooming the picture.
 */

import { test, expect, devices } from '@playwright/test';
import { CLIP_NAME, ensureClip } from './frame-number-clip.mjs';

/**
 * Opens the clip in the player page and waits for its first picture, paused.
 *
 * @param {Object} page - Playwright page.
 */
async function openClip(page) {
    await page.goto(`player.html?src=/.test-media/${CLIP_NAME}&muted=1`);
    await expect.poll(() => page.evaluate(() => Boolean(window.marpVideo && window.marpVideo.duration > 0)), { timeout: 60_000 }).toBe(true);
    await page.evaluate(() => {
        window.__zoomEvents = [];
        document.querySelector('.marp-player').parentElement.addEventListener('marpzoom', (event) => window.__zoomEvents.push(event.detail));
    });
}

/**
 * The zoom as the screen shows it: how much bigger the canvas is than its
 * area, and where its corner sits, as fractions of the area.
 *
 * @param {Object} page - Playwright page.
 * @returns {Promise<{scale: number, x: number, y: number, area: Object}>}
 */
function shownZoom(page) {
    return page.evaluate(() => {
        const area = document.querySelector('.marp-viewport').getBoundingClientRect();
        const canvas = document.querySelector('.marp-canvas').getBoundingClientRect();
        return {
            scale: canvas.width / area.width,
            x: (canvas.left - area.left) / area.width,
            y: (canvas.top - area.top) / area.height,
            area: { left: area.left, top: area.top, width: area.width, height: area.height },
        };
    });
}

/** Which canvas point, 0..1, is on screen at (clientX, clientY). */
function canvasPointAt(page, clientX, clientY) {
    return page.evaluate(({ x, y }) => {
        const canvas = document.querySelector('.marp-canvas').getBoundingClientRect();
        return { u: (x - canvas.left) / canvas.width, v: (y - canvas.top) / canvas.height };
    }, { x: clientX, y: clientY });
}

const paused = (page) => page.evaluate(() => window.marpVideo.paused);

test.describe('on a desktop', () => {
    test.use({ viewport: { width: 1280, height: 800 } });
    test.beforeAll(() => ensureClip());

    test('the wheel zooms about the pointer, a drag moves it, a click still pauses, the chip resets', async ({ page }) => {
        await openClip(page);
        const { area } = await shownZoom(page);
        const pointer = { x: area.left + area.width * 0.3, y: area.top + area.height * 0.35 };
        const under = await canvasPointAt(page, pointer.x, pointer.y);

        // Wheel in.
        await page.mouse.move(pointer.x, pointer.y);
        for (let notch = 0; notch < 4; notch++) await page.mouse.wheel(0, -120);
        const zoomed = await shownZoom(page);
        expect(zoomed.scale, 'four notches zoom in').toBeGreaterThan(2);
        const stillUnder = await canvasPointAt(page, pointer.x, pointer.y);
        expect(stillUnder.u, 'the point under the pointer stays under it').toBeCloseTo(under.u, 2);
        expect(stillUnder.v).toBeCloseTo(under.v, 2);
        await expect(page.locator('.marp-zoom-chip')).toBeVisible();
        await expect(page.locator('.marp-zoom-chip')).toContainText('×');

        // While it plays: a drag moves the zoomed picture and does not pause it.
        // (Paused, the dimmed play overlay covers the picture and only its button
        // plays -- unchanged by zoom.)
        await page.evaluate(() => window.marpVideo.play());
        await expect.poll(() => paused(page)).toBe(false);
        const before = await shownZoom(page);
        await page.mouse.move(pointer.x, pointer.y);
        await page.mouse.down();
        await page.mouse.move(pointer.x + 120, pointer.y + 60, { steps: 6 });
        await page.mouse.up();
        const dragged = await shownZoom(page);
        expect((dragged.x - before.x) * area.width, 'moved right with the mouse').toBeCloseTo(120, 0);
        expect((dragged.y - before.y) * area.height, 'and down').toBeCloseTo(60, 0);
        expect(await paused(page), 'a drag is not a click: still playing').toBe(false);

        // A click without moving still pauses.
        await page.mouse.click(pointer.x + 120, pointer.y + 60);
        await expect.poll(() => paused(page), { message: 'a click pauses' }).toBe(true);

        // The chip puts the whole picture back.
        await page.locator('.marp-zoom-chip').click();
        const whole = await shownZoom(page);
        expect(whole.scale).toBeCloseTo(1, 3);
        expect(whole.x).toBeCloseTo(0, 3);
        await expect(page.locator('.marp-zoom-chip')).toBeHidden();
        expect(await paused(page), 'the chip is not a click on the picture: still paused').toBe(true);

        // A host heard each change, ending at the whole picture.
        const events = await page.evaluate(() => window.__zoomEvents);
        expect(events.length).toBeGreaterThan(4);
        expect(events.at(-1)).toEqual({ scale: 1, x: 0, y: 0 });
    });

    test('on a page that claims plain drags, the middle and right buttons still move the zoomed picture', async ({ page }) => {
        await openClip(page);
        // A page like MARP_API's video page, where a plain drag draws a new box: it claims
        // the moves of a left-button drag, ahead of the player.
        await page.evaluate(() => {
            const stage = document.querySelector('.marp-player').parentElement;
            let claimed = null;
            stage.addEventListener('pointerdown', (event) => { claimed = event.button === 0 ? event.pointerId : null; }, true);
            stage.addEventListener('pointermove', (event) => { if (event.pointerId === claimed) event.stopPropagation(); }, true);
            stage.addEventListener('pointerup', () => { claimed = null; }, true);
        });
        const { area } = await shownZoom(page);
        const at = { x: area.left + area.width / 2, y: area.top + area.height / 2 };
        await page.mouse.move(at.x, at.y);
        for (let notch = 0; notch < 4; notch++) await page.mouse.wheel(0, -120);
        const zoomed = await shownZoom(page);

        // The plain drag is the page's: the picture stays.
        await page.mouse.down();
        await page.mouse.move(at.x + 100, at.y, { steps: 6 });
        await page.mouse.up();
        expect((await shownZoom(page)).x, 'a claimed plain drag does not move the picture').toBeCloseTo(zoomed.x, 4);

        // The middle button moves it.
        await page.mouse.move(at.x, at.y);
        await page.mouse.down({ button: 'middle' });
        await page.mouse.move(at.x + 100, at.y + 40, { steps: 6 });
        await page.mouse.up({ button: 'middle' });
        const middle = await shownZoom(page);
        expect((middle.x - zoomed.x) * area.width, 'the middle button moves it right').toBeCloseTo(100, 0);
        expect((middle.y - zoomed.y) * area.height, 'and down').toBeCloseTo(40, 0);

        // So does the right button, without opening the browser's menu.
        await page.evaluate(() => { window.__menus = 0; document.addEventListener('contextmenu', (e) => { if (!e.defaultPrevented) window.__menus += 1; }); });
        await page.mouse.move(at.x, at.y);
        await page.mouse.down({ button: 'right' });
        await page.mouse.move(at.x - 80, at.y, { steps: 6 });
        await page.mouse.up({ button: 'right' });
        const right = await shownZoom(page);
        expect((right.x - middle.x) * area.width, 'the right button moves it left').toBeCloseTo(-80, 0);
        expect(await page.evaluate(() => window.__menus), 'no menu after a right-button drag').toBe(0);
    });

    test('the whole picture does not move when dragged', async ({ page }) => {
        await openClip(page);
        const { area } = await shownZoom(page);
        await page.mouse.move(area.left + 200, area.top + 200);
        await page.mouse.down();
        await page.mouse.move(area.left + 320, area.top + 260, { steps: 6 });
        await page.mouse.up();
        const after = await shownZoom(page);
        expect(after.scale).toBeCloseTo(1, 3);
        expect(after.x).toBeCloseTo(0, 3);
    });
});

test.describe('on a phone', () => {
    // The device's screen, touch and user agent; not its browser type, which
    // would force a worker of its own.
    const { defaultBrowserType, ...phone } = devices['Pixel 7'];
    test.use(phone);
    test.beforeAll(() => ensureClip());

    /** Touches through the browser's own touch pipeline, as a finger would. One session: touch state lives in it. */
    async function toucher(page) {
        const cdp = await page.context().newCDPSession(page);
        return (type, points) => cdp.send('Input.dispatchTouchEvent', {
            type,
            touchPoints: points.map(([x, y], id) => ({ x, y, id })),
        });
    }

    test('a pinch zooms even when both fingers land on something the page claims', async ({ page }) => {
        await openClip(page);
        // Like a box on MARP_API's video page: it takes every press on it, ahead of the player.
        await page.evaluate(() => {
            const stage = document.querySelector('.marp-player').parentElement;
            stage.addEventListener('pointerdown', (event) => event.stopPropagation(), true);
            stage.addEventListener('pointermove', (event) => event.stopPropagation(), true);
        });
        const touch = await toucher(page);
        const { area } = await shownZoom(page);
        const cx = area.left + area.width / 2;
        const cy = area.top + area.height / 2;
        await touch('touchStart', [[cx - 15, cy], [cx + 15, cy]]);
        for (let step = 1; step <= 6; step++) await touch('touchMove', [[cx - 15 - step * 7.5, cy], [cx + 15 + step * 7.5, cy]]);
        await touch('touchEnd', []);
        expect((await shownZoom(page)).scale, 'four times further apart is four times the zoom').toBeCloseTo(4, 1);
    });

    test('a pinch zooms, one finger moves it, a tap still pauses', async ({ page }) => {
        await openClip(page);
        const touch = await toucher(page);
        const { area } = await shownZoom(page);
        const cx = area.left + area.width / 2;
        const cy = area.top + area.height / 2;
        await page.evaluate(() => window.marpVideo.play());
        await expect.poll(() => paused(page)).toBe(false);

        // Pinch out, from 40 px apart to 160 px apart.
        await touch('touchStart', [[cx - 20, cy], [cx + 20, cy]]);
        for (let step = 1; step <= 6; step++) {
            const half = 20 + step * 10;
            await touch('touchMove', [[cx - half, cy], [cx + half, cy]]);
        }
        await touch('touchEnd', []);
        const pinched = await shownZoom(page);
        expect(pinched.scale, 'four times further apart is four times the zoom').toBeCloseTo(4, 1);
        await expect(page.locator('.marp-zoom-chip')).toBeVisible();
        expect(await paused(page), 'a pinch is not a tap').toBe(false);

        // One finger moves the zoomed picture.
        await touch('touchStart', [[cx, cy]]);
        for (let step = 1; step <= 5; step++) await touch('touchMove', [[cx - step * 10, cy - step * 6]]);
        // Held still before lifting, as a pan ends. Lifted mid-flick, the
        // browser takes the next tap as stopping a fling and sends no click --
        // at 1x too, with the player doing nothing; that is the browser's.
        for (let rest = 0; rest < 5; rest++) {
            await page.waitForTimeout(60);
            await touch('touchMove', [[cx - 50, cy - 30]]);
        }
        await touch('touchEnd', []);
        const moved = await shownZoom(page);
        expect((moved.x - pinched.x) * area.width, 'moved left with the finger').toBeCloseTo(-50, 0);
        expect((moved.y - pinched.y) * area.height, 'and up').toBeCloseTo(-30, 0);
        expect(await paused(page), 'a drag is not a tap').toBe(false);

        // A tap still pauses.
        await page.touchscreen.tap(cx, cy);
        await expect.poll(() => paused(page), { message: 'a tap pauses' }).toBe(true);
    });
});
