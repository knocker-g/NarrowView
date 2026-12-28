# Narrow View privacy policy

Version 1.1.0 · 28 December 2026 · [日本語](PRIVACY.ja.md)

Narrow View adjusts the layout of desktop YouTube watch pages on narrow screens. The public extension processes the following data locally for this purpose only.

| Local input | Use |
| --- | --- |
| Current page URL, video and playlist identifiers | Recognize eligible watch pages, detect in-page navigation and avoid applying a layout to the wrong video. |
| Page structure, nonblank text nodes and text bounds, element geometry and visibility, colors, video dimensions and playback state | Measure the picture, descriptions and outer chat frame, detect clipping and fit the page. |
| Screen and viewport size, orientation, fullscreen, scrolling, pointer, touch and click events (target category, timing, pointer identifier and type, and in fullscreen the position of a finger while it is on the picture) | Respond to rotation, keyboard-related changes and taps, and estimate when the chat entry is ready. The position of the finger only decides whether a swipe down leaves fullscreen, and is dropped when the finger is lifted. |

The script runs in the top page on https://www.youtube.com/ including pages where navigation can later open a watch page. It does not query browser history, inspect the chat iframe’s contents, capture keystrokes or chat messages, or record audio, video or screenshots.

Measurements and temporary page state stay in memory for the page session. The extension writes no persistent records and sends no data to the developer, analytics providers or anyone else. It does not sell or share data, use it for advertising, or use it for credit decisions. Its use of information is limited to the stated layout feature. Narrow View adheres to the [Chrome Web Store user data requirements](https://developer.chrome.com/docs/webstore/program-policies/limited-use), including its Limited Use requirements.

Disable the extension and reload the page to remove its adjustments. Closing the page ends the page session. The extension does not change how YouTube handles your use of its service. If you choose to file a [public issue](https://github.com/knocker-g/NarrowView/issues), remove personal information before posting.
