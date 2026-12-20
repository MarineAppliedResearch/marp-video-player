/**
 * The frame-numbered test clip the browser specs share (#40, #44): 40 s at
 * 25 fps, a keyframe every 10 s like the original dives, with each frame's
 * number painted in as ten black or white blocks, one per bit. Made with
 * ffmpeg on first use, so ffmpeg must be on PATH; a missing one fails the
 * run rather than skipping it.
 *
 * @fileoverview Makes the frame-numbered clip.
 */

import { existsSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/** This file's directory. ESM has no __dirname. */
const HERE = dirname(fileURLToPath(import.meta.url));

export const CLIP_NAME = 'frame-number-360p25.mp4';
export const CLIP = join(HERE, '..', '..', '.test-media', CLIP_NAME);
export const FPS = 25;
export const FRAMES = 1000;

/** Paints the frame number as ten 64-px blocks, bit i in block i: white is 1. */
export function ensureClip() {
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

