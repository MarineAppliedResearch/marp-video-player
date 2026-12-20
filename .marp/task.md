---
task: MarineAppliedResearch/marp-video-player#40
repos: [marp-video-player]
status: implemented
needs: []
---

## Goal

On a phone the player stops freezing. When it is running on a phone it plays through the
browser's own video element, which decodes in the phone's hardware and keeps only a few
frames in memory, instead of the WebCodecs engine that keeps whole decoded chunks (about
300 MB at 720p, about 3 GB on an original 1080p file, measured on #40). A desktop, and the
WebView2 host, keep the WebCodecs engine exactly as it is. Pages that embed the player do
not change.

## Requirements

- **R1** — On a phone (touch as the main pointer, the same test MARP_API's video page
  already uses) a Jellyfin item plays on the light engine; anywhere else, and always under a
  WebView2 host, it plays on the WebCodecs engine. A host can force either with a new
  `engine` option (`'auto'` default, `'webcodecs'`, `'native'`). A local file or a bare URL
  still plays on the WebCodecs engine: the light engine needs Jellyfin's frame rate to step
  by.
- **R2** — The light engine answers the same `window.marpVideo` surface the pages use:
  `currentTime` (read and seek), `duration`, `paused`, `play()`, `pause()`,
  `playbackRate` (forward rates), `volume`, `muted`, `fps`, `videoWidth`/`videoHeight`,
  `requestVideoFrameCallback`, the events, `getSegmentStates`, the cache setters (inert)
  and `close()`.
- **R3** — `requestVideoFrameCallback` reports the frame actually on screen: `mediaTime`
  and `rawFrameTime` are that frame's own time in the file, so boxes drawn against it line
  up.
- **R4** — Frame step forward and back works, by seeking one frame.
- **R5** — Reverse playback is not offered on the light engine: the reverse speeds are
  hidden, and a negative rate is refused rather than half-working.
- **R6** — Memory: playing on the light engine holds no decoded frames of its own
  (`VideoFrame`s created by the player stay at zero).
- **R7** — Desktop and WebView2 behaviour is unchanged: the existing unit tests pass. One
  was widened, not changed: `probeMediaSource` now also returns the frame rates and whether
  there is audio, and its test asserts them.

## Open assumptions

- [x] **A1 · product/UI · blocking** — answered 2026-12-19: the original file. — What does a phone play: the **original file**,
  streamed straight from Jellyfin, or the **720p transcode**?
  - Original: every frame is at its true time, so boxes line up exactly; but it is the full
    file's data rate over the phone's connection.
  - 720p transcode: about a quarter of the data; but the browser plays Jellyfin's stream as
    it is, and the player's correction for Jellyfin's transcode starting up to ten seconds
    off (#20) cannot run there, so after a seek the picture can be seconds away from the
    time shown and boxes would not line up.
  Recommended: the original file.
  Isaac: the 720p stream is worth doing later if its timing can be corrected to be exact.
- [x] **A2 · product/UI · blocking** — answered 2026-12-19: losing smooth reverse playback
  on a phone is accepted (Isaac chose option 1 on #40 knowing it).
- [x] **A3 · architectural** — answered 2026-12-19: the switch lives inside the player
  library, so every page gets it and none changes (option 1 as described on #40).

## Decisions

- **2026-12-19** — Option 1 on #40: a phone plays through the browser's own video element;
  the desktop keeps the WebCodecs engine.
- **2026-12-19** — The light engine paints each frame onto the player's existing canvas
  instead of showing the `<video>`: pages place their overlays from that canvas (MARP_API's
  video page draws boxes over it), so nothing in them changes.
- **2026-12-19** — The 720p stream on a phone is left for later, once its timing can be
  corrected exactly (Isaac).

## Plan

1. `src/native-video-engine.js`: a `<video>`-backed engine with the shim's surface.
2. `player-ui.js`: choose the engine at load (`engine` option, phone detection); hide
   reverse speeds on the light engine; the canvas is swapped for the video element.
3. Unit tests for the engine against a fake video element; a browser check under phone
   emulation that the light engine is chosen, plays, steps a frame, and creates no
   `VideoFrame`s.
4. Install into MARP_API's video page and try it on a phone.

## Acceptance criteria

- On a phone the video page plays without freezing, and the box on a paused frame sits on
  the animal.
- On a desktop nothing changes.

## Test plan

See `.marp/verification.md` once the design is settled.
