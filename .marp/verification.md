---
task: MarineAppliedResearch/marp-video-player#40
---

## What was run

| Requirement | Test | Tier | Result |
| --- | --- | --- | --- |
| R1 | `native-video-engine.test.js` › choosing the engine; `phone-engine.spec.js` (both) | unit, browser | pass |
| R2 | `native-video-engine.test.js` › NativeVideoEngine | unit | pass |
| R3 | `phone-engine.spec.js` › seeks to frames 100, 249, 250, 251, 749, 990: the frame read back from the canvas pixels equals the frame reported | browser, emulated Pixel 7 | pass |
| R4 | `phone-engine.spec.js` › steps across the keyframe at 500, both ways | browser | pass |
| R5 | unit: rate refused; shuttle does not start forward play. browser: `setPlaybackRate(-1)` leaves it paused and forward | unit, browser | pass |
| R6 | `phone-engine.spec.js` › VideoFrames created on the page: 0 | browser | pass |
| R7 | `npx jest` | unit | 340 pass (315 existing + 25 new) |

The browser test was shown to fail: with the seek nudge set to land 20 ms early it failed at
"seek to frame 100" (reported and painted both one frame off).

`phone-engine.spec.js` makes its clip with ffmpeg and fakes Jellyfin on the test server's own
origin, so it needs no server.

## Not covered

- **A real phone.** Emulation gives a phone's screen, touch and user agent, not its memory
  limit or its hardware decoder. Whether the freezing stops is only settled on a phone.
- iOS Safari: not available here.
- The full browser suite was not run (end of phase, and it logs in to the live Jellyfin to
  check fixtures).
