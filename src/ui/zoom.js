/**
 * The zoom on the picture (#44), as pure arithmetic.
 *
 * A zoom is `{scale, x, y}`: the canvas is scaled by `scale` from its top
 * left corner and then moved by `x` and `y`, which are fractions of its own
 * width and height. Fractions rather than pixels, so a zoom survives the
 * player being resized or going fullscreen -- CSS percentages in a
 * translate are of the element's own size, which is exactly this.
 *
 * Every point here is in the same fractions: 0..1 across the player's
 * picture area, unzoomed. A point `u` on the canvas lands on screen at
 * `x + scale * u`.
 *
 * @fileoverview Zoom and pan arithmetic for the player's picture.
 * @module video-engine/ui/zoom
 */

/** How far in the picture may be zoomed. */
export const MAX_ZOOM = 8;

/** The whole picture. */
export const NO_ZOOM = Object.freeze({ scale: 1, x: 0, y: 0 });

/**
 * Keeps a zoom inside its limits: between 1x and MAX_ZOOM, and moved no
 * further than keeps the picture covering the whole area -- zoomed in, no
 * empty edge is ever pulled into view.
 *
 * @param {{scale: number, x: number, y: number}} zoom - A zoom, possibly out of bounds.
 * @returns {{scale: number, x: number, y: number}} The nearest zoom in bounds.
 */
export function clampZoom({ scale, x, y }) {
    const s = Math.max(1, Math.min(MAX_ZOOM, Number.isFinite(scale) ? scale : 1));
    const lowest = 1 - s;
    const fit = (value) => Math.max(lowest, Math.min(0, Number.isFinite(value) ? value : 0));
    // Exactly 1x is exactly unmoved, so "zoomed out" is never a rounding error away.
    if (s === 1) {
        return { scale: 1, x: 0, y: 0 };
    }
    return { scale: s, x: fit(x), y: fit(y) };
}

/**
 * Zooms by `factor` about a point on screen, so whatever is under that point
 * stays under it -- the wheel's zoom about the pointer.
 *
 * @param {{scale: number, x: number, y: number}} zoom - The zoom now.
 * @param {number} factor - Multiplies the scale; above 1 zooms in.
 * @param {number} px - The point across, 0..1 of the picture area.
 * @param {number} py - The point down, 0..1 of the picture area.
 * @returns {{scale: number, x: number, y: number}} The new zoom.
 */
export function zoomAt(zoom, factor, px, py) {
    // The canvas point under (px, py), which must stay there.
    const u = (px - zoom.x) / zoom.scale;
    const v = (py - zoom.y) / zoom.scale;
    const scale = Math.max(1, Math.min(MAX_ZOOM, zoom.scale * factor));
    return clampZoom({ scale, x: px - scale * u, y: py - scale * v });
}

/**
 * Moves the zoomed view by a drag of (dx, dy), as fractions of the area.
 *
 * @param {{scale: number, x: number, y: number}} zoom - The zoom now.
 * @param {number} dx - Across, 0..1 of the picture area.
 * @param {number} dy - Down, 0..1 of the picture area.
 * @returns {{scale: number, x: number, y: number}} The new zoom.
 */
export function panBy(zoom, dx, dy) {
    return clampZoom({ scale: zoom.scale, x: zoom.x + dx, y: zoom.y + dy });
}

/**
 * The zoom a pinch has reached: the fingers began `startSpread` apart about
 * `startMid` on a picture zoomed to `start`, and are now `spread` apart
 * about `mid`. The canvas point first between the fingers follows them, so
 * a pinch both zooms and moves, as on any phone.
 *
 * @param {{scale: number, x: number, y: number}} start - The zoom when the second finger landed.
 * @param {{x: number, y: number}} startMid - Midpoint between the fingers then, 0..1 of the area.
 * @param {number} startSpread - Distance between them then, in any unit.
 * @param {{x: number, y: number}} mid - Midpoint now, 0..1 of the area.
 * @param {number} spread - Distance now, in the same unit.
 * @returns {{scale: number, x: number, y: number}} The new zoom.
 */
export function pinchTo(start, startMid, startSpread, mid, spread) {
    const u = (startMid.x - start.x) / start.scale;
    const v = (startMid.y - start.y) / start.scale;
    const ratio = startSpread > 0 ? spread / startSpread : 1;
    const scale = Math.max(1, Math.min(MAX_ZOOM, start.scale * ratio));
    return clampZoom({ scale, x: mid.x - scale * u, y: mid.y - scale * v });
}

/**
 * Where a rectangle on the unzoomed canvas lands on screen.
 *
 * For a host drawing over the picture -- boxes, say -- in the same
 * coordinates it already uses, so its lines and labels can stay their usual
 * size while their positions follow the zoom.
 *
 * @param {{scale: number, x: number, y: number}} zoom - The zoom.
 * @param {{x: number, y: number, width: number, height: number}} rect - In pixels of an area `areaWidth` by `areaHeight`.
 * @param {number} areaWidth - The picture area's width, in the same pixels.
 * @param {number} areaHeight - The picture area's height, in the same pixels.
 * @returns {{x: number, y: number, width: number, height: number}} The same rectangle on screen.
 */
export function zoomRect(zoom, rect, areaWidth, areaHeight) {
    return {
        x: zoom.x * areaWidth + zoom.scale * rect.x,
        y: zoom.y * areaHeight + zoom.scale * rect.y,
        width: zoom.scale * rect.width,
        height: zoom.scale * rect.height,
    };
}

/**
 * The CSS transform that shows a zoom, with `transform-origin: 0 0`.
 *
 * @param {{scale: number, x: number, y: number}} zoom - The zoom.
 * @returns {string} A value for `style.transform`; empty at 1x.
 */
export function zoomTransform(zoom) {
    if (zoom.scale === 1) {
        return '';
    }
    return `translate(${zoom.x * 100}%, ${zoom.y * 100}%) scale(${zoom.scale})`;
}
