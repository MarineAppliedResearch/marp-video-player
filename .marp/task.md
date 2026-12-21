---
task: MarineAppliedResearch/marp-video-player#44
repos: [marp-video-player, marp-api]
status: implemented
needs: []
---

## Goal

Zoom in on part of the video, on a desktop and on a phone, in the player itself so every page that uses it gets it. On MARP_API's video page the boxes follow the zoom.

## Requirements

- **R1**: Desktop: the mouse wheel zooms about the pointer, up to 8×.
- **R2**: A drag on the zoomed picture moves it, unless the page claims the drag (the video page draws a new box with a plain drag). The middle or right mouse button moves the picture anywhere on it.
- **R3**: Phone: a pinch zooms, even with fingers on a box. One finger moves the zoomed picture where the page leaves the press to the player.
- **R4**: A drag or a pinch is not a click. A click or tap still plays or pauses.
- **R5**: A chip shows the zoom level while zoomed in. Pressing it goes back to the whole picture.
- **R6**: The zoom holds through play, steps and seeks, and resets when another video is opened.
- **R7**: Hosts read the zoom with `getZoom()` and hear each change as a `marpzoom` event. `zoomRect` maps a host's rectangles.
- **R8** (MARP_API): boxes are drawn where the zoomed picture puts them, with lines and labels at their usual size. A second finger lets go of a box being moved.

## Open assumptions

- [x] **A1 · product/UI · blocking**: answered 2026-12-19. Isaac: "Make an issue for this and solve it for both desktop and phone", on the controls proposed: wheel and pinch zoom, drag pan, and a reset.
- [x] **A2 · product/UI**: the reset chip sits in the picture's top left corner (the video page's observation panel is in the top right), not in the controls row, because the controls row only just fits a phone (#33).
- [x] **A3 · product/UI · blocking**: answered 2026-12-19, keep it as built (Isaac: "A"). On the video page a plain drag already draws a new box. Built: the plain drag still draws, the middle or right mouse button moves the zoomed picture, and two fingers on a phone. Isaac to confirm, or choose a plain drag that moves the picture once zoomed in.

## Decisions

- **2026-12-19**: zoom is a CSS transform on the canvas inside a clipping `.marp-viewport`. It is engine-agnostic, and frame reads of the canvas pixels are unchanged.
