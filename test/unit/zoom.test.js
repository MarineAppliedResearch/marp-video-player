/**
 * Unit tests for the zoom arithmetic (#44).
 *
 * What a person sees -- the picture scaled, a drag moving it, a pinch on a
 * phone -- is the browser tier's (test/e2e/zoom.spec.js). This tier holds
 * the rules: the limits, the point under the pointer staying put, and where
 * a box lands on a zoomed picture.
 *
 * @fileoverview Unit tests for ui/zoom.js.
 * @module video-engine/test/unit/zoom.test
 */

const { MAX_ZOOM, NO_ZOOM, clampZoom, zoomAt, panBy, pinchTo, zoomRect, zoomTransform } = require('../../src/ui/zoom.js');

/** Where canvas point u (0..1) lands on screen under a zoom. */
const onScreen = (zoom, u, v) => ({ x: zoom.x + zoom.scale * u, y: zoom.y + zoom.scale * v });

describe('clampZoom', () => {
    test('never zooms out past the whole picture, nor in past MAX_ZOOM', () => {
        expect(clampZoom({ scale: 0.5, x: 0.2, y: 0.2 })).toEqual(NO_ZOOM);
        expect(clampZoom({ scale: 50, x: 0, y: 0 }).scale).toBe(MAX_ZOOM);
    });

    test('never pulls an empty edge into view', () => {
        // At 2x the canvas is twice the area, so it may move left by at most one area.
        expect(clampZoom({ scale: 2, x: 0.3, y: -1.7 })).toEqual({ scale: 2, x: 0, y: -1 });
    });

    test('a broken value is the whole picture, not NaN on screen', () => {
        expect(clampZoom({ scale: NaN, x: NaN, y: 1 })).toEqual(NO_ZOOM);
    });
});

describe('zoomAt', () => {
    test('whatever is under the pointer stays under it', () => {
        const zoom = zoomAt(NO_ZOOM, 3, 0.25, 0.75);
        expect(zoom.scale).toBe(3);
        const landed = onScreen(zoom, 0.25, 0.75);
        expect(landed.x).toBeCloseTo(0.25, 10);
        expect(landed.y).toBeCloseTo(0.75, 10);
    });

    test('zooming in and back out again returns to the whole picture', () => {
        const zoom = zoomAt(zoomAt(NO_ZOOM, 4, 0.9, 0.1), 0.25, 0.4, 0.6);
        expect(zoom).toEqual(NO_ZOOM);
    });

    test('stops at MAX_ZOOM however far the wheel turns', () => {
        let zoom = NO_ZOOM;
        for (let notch = 0; notch < 100; notch++) zoom = zoomAt(zoom, 1.2, 0.5, 0.5);
        expect(zoom.scale).toBe(MAX_ZOOM);
    });
});

describe('panBy', () => {
    test('moves a zoomed picture, and stops at its edge', () => {
        const zoom = { scale: 2, x: -0.5, y: -0.5 };
        expect(panBy(zoom, 0.2, -0.1)).toEqual({ scale: 2, x: -0.3, y: -0.6 });
        expect(panBy(zoom, 5, 5)).toEqual({ scale: 2, x: 0, y: 0 });
    });

    test('the whole picture does not move', () => {
        expect(panBy(NO_ZOOM, 0.3, 0.3)).toEqual(NO_ZOOM);
    });
});

describe('pinchTo', () => {
    test('spreading the fingers to twice as far apart zooms twice as far, about them', () => {
        const zoom = pinchTo(NO_ZOOM, { x: 0.6, y: 0.4 }, 100, { x: 0.6, y: 0.4 }, 200);
        expect(zoom.scale).toBe(2);
        const landed = onScreen(zoom, 0.6, 0.4);
        expect(landed.x).toBeCloseTo(0.6, 10);
        expect(landed.y).toBeCloseTo(0.4, 10);
    });

    test('the picture follows the fingers as they move together', () => {
        const start = { scale: 3, x: -1, y: -1 };
        const before = { x: 0.5, y: 0.5 };
        const zoom = pinchTo(start, before, 80, { x: 0.4, y: 0.45 }, 80);
        expect(zoom.scale).toBe(3);
        expect(zoom.x).toBeCloseTo(-1.1, 10);
        expect(zoom.y).toBeCloseTo(-1.05, 10);
    });
});

describe('zoomRect', () => {
    test('a box lands where the zoomed picture puts it, scaled with it', () => {
        // A 100x50 box at (200, 100) on a 1000x500 area, zoomed 2x about the centre.
        const zoom = zoomAt(NO_ZOOM, 2, 0.5, 0.5);
        expect(zoomRect(zoom, { x: 200, y: 100, width: 100, height: 50 }, 1000, 500))
            .toEqual({ x: -100, y: -50, width: 200, height: 100 });
    });

    test('unzoomed, a box is where it was', () => {
        expect(zoomRect(NO_ZOOM, { x: 3, y: 4, width: 5, height: 6 }, 10, 10)).toEqual({ x: 3, y: 4, width: 5, height: 6 });
    });
});

describe('zoomTransform', () => {
    test('is empty for the whole picture, so nothing is transformed at all', () => {
        expect(zoomTransform(NO_ZOOM)).toBe('');
    });

    test('moves by fractions of the canvas and scales from its corner', () => {
        expect(zoomTransform({ scale: 2, x: -0.25, y: -0.5 })).toBe('translate(-25%, -50%) scale(2)');
    });
});
