# Changelog

Notable changes to marp-video-player. Format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [0.8.0]

### Added
- Zoom in on the picture. The wheel zooms about the pointer, up to 8x; on a
  phone a pinch zooms, even over something the page handles itself. A drag
  moves the zoomed picture where the page leaves the press to the player, and
  the middle or right mouse button moves it anywhere -- for a page where a
  plain drag means something else, as on MARP_API's video page, where it
  draws a box. A drag or pinch is never a click. A chip in the top left shows
  the zoom and puts the whole picture back. The zoom holds through play,
  steps and seeks, and resets when another video opens.
- `getZoom()`, `setZoom()` and `resetZoom()` on the player, a bubbling
  `marpzoom` event on its root, and `zoomRect` for a host mapping its own
  rectangles onto the zoomed picture.

### Fixed
- The phone engine no longer reports a frame shown while a seek is still
  under way, which could answer a seek with the frame before it.

## [0.7.0]

### Added
- On a phone or tablet, a Jellyfin item plays through the browser's own video
  element instead of the WebCodecs engine. The WebCodecs engine keeps whole
  decoded units in memory -- about 3 GB on an original 1080p file, whatever
  budget it is given -- which froze phones. The browser's element decodes in
  hardware and keeps a few frames. It plays the original file, so frame times
  stay exact, and paints onto the same canvas, so overlays drawn over it are
  unchanged. Reverse playback is not offered there; stepping a frame is a seek.
  Desktops and WebView2 hosts keep the WebCodecs engine.
- `engine` option: `'auto'` (default), `'webcodecs'` or `'native'`.
- `probeMediaSource` also returns `realFrameRate`, `averageFrameRate` and
  `hasAudio`.

## [0.6.0]

### Fixed
- A seek on a transcode shows the frame asked for. Jellyfin cold-starts a
  transcode from the source keyframe before the segment it was asked for and
  keeps that segment's label, so the pictures arrived up to ten seconds early
  -- 4 to 9 seconds on a phone. Units are now assembled from the frames' own
  timestamps, each segment decoded once, and requests that would restart the
  transcode are held while a unit is assembled.
- Direct Play and local files apply the MP4 edit list, so a picture is no
  longer two or three frames before its reported time.

### Changed
- On a transcode the reported time is the frame's own timestamp rather than a
  unit's start. Minor rather than patch for that: the host contract is the
  same, the frames shown for a given time are not.

## [0.5.3]

### Fixed
- The controls row fits a phone. It needed about 440px once a video's time
  was showing, so on a phone Android Chrome widened the whole page to fit
  it: the page zoomed out, the fullscreen button went off the edge, the time
  overlapped the step buttons and the settings menu opened partly off
  screen. Touch screens now drop the volume slider, and phone widths drop
  the step buttons' words, stack the time and tighten the buttons.

## [0.5.2]

### Fixed
- `decodedCacheGiB` now sets the budget the engine is built with. It only set
  the Advanced field, so every engine started at the 5 GiB default and a host
  could shrink it only after the load, by which point a phone had already
  decoded past what it could hold. A host that sets no budget still gets the
  default.

## [0.5.1]

### Fixed
- Background prefetching stops once the raw cache is full. It went on
  launching fetches the cache then evicted to make room, so with a budget
  smaller than the video it never stopped: a phone with a 128 MB cache,
  paused, downloaded 530 MB in thirty seconds and decoded as it went, until
  the whole device froze. The segments around the playhead are still always
  fetched.

## [0.5.0]

### Added
- Opening at a given time. `createMarpVideoEngine(canvas, { startTime })`, and
  `loadItem`, `loadUrl` and `loadFile` with `{ startTime }`, fetch and decode the
  unit holding that moment first. The engine always began with unit 0 and then
  seeked, so opening deep into a long dive paid for the start of the file first
  and showed its first frame -- which, on a phone, was the moment it ran out of
  memory.
- The live watch-mode surface the inference worker's watch window draws with.

### Changed
- Changing quality from the settings menu keeps the place instead of starting
  the video over.

## [0.3.2]

### Fixed
- The loading spinner starts when a load starts. It was driven entirely by
  engine events, and the listeners were attached only after the engine had been
  built -- so the slow part of a load, which is the negotiating, the first fetch
  and the first decode, reported nothing at all. A cold load looked like a click
  that had not registered.

### Changed
- Loading a video clears the previous one's picture back to the placeholder
  mark. A spinner over the last frame of the previous video read as "still
  playing that one".

## [0.3.1]

### Fixed
- A host is now told the frame playback paused on. Its clock came only from
  per-frame messages, which report the frame being displayed, so after a pause
  it could sit a frame or more behind the picture -- worse at higher speeds.
  Annotations are recorded against a frame, so this mattered.

### Changed
- The development server supports byte-range requests, so the player can load a
  URL source from it. It previously answered a range request with the whole
  file.

## [0.3.0]

### Added
- `VERSION` export reporting the build's own version, compiled in at build
  time.
- `player.html` puts that version in the page title, so a host can read
  `document.title` to see exactly which player is loaded.

## [0.2.1]

### Changed
- Releases publish through npm trusted publishing rather than a token, so
  there is no secret to leak or expire.

## [0.2.0]

First published version.

## [Unreleased]

### Added
- Extracted from `MARE_API`, where the player was developed as `video-engine/`.
- Three build outputs: ESM for `import`, IIFE for a plain script tag, and a
  minified single-file build for native hosts.
- `demo/` with three runnable embedding examples.
- Automated browser test suite that starts its own server and downloads its own
  test media.
- `CONTRIBUTING.md`, `NOTICE`, and `CLAUDE.md`.

### Fixed
- Dropping a video file onto the player now loads it. The listeners were on the
  canvas, which the centre overlay covers until the first frame is presented.
- The browser suite's `baseURL` pointed at the server root, so it could not run
  at all.

### Removed
- The Phase 0 measurement probes, whose questions were answered and shipped.

[Unreleased]: https://github.com/MarineAppliedResearch/marp-video-player/commits/master
