# Narrow View

[Chrome Web Store](https://chromewebstore.google.com/detail/narrow-view/kggpkcmofpfdieckakakhcenpddikdpj) · [日本語](README.ja.md) · [Privacy](PRIVACY.md) · [Release notes](CHANGELOG.md)

<img src="icons/icon-128.png" width="72" alt="Narrow View">

Keep the picture in view beside live chat on a phone, with player controls made for a finger. Narrow View adjusts the desktop YouTube watch page in a compatible browser. It is independent of YouTube and Google.

## Install

Narrow View is on the [Chrome Web Store](https://chromewebstore.google.com/detail/narrow-view/kggpkcmofpfdieckakakhcenpddikdpj). While a new version is in review, the store can be behind this page.

1. Use a browser with Chromium Manifest V3 extension support and desktop site mode. The main test environment is Quetta on an Android phone. The YouTube app and mobile site are outside scope.
2. Open the [store page](https://chromewebstore.google.com/detail/narrow-view/kggpkcmofpfdieckakakhcenpddikdpj) in that browser and add the extension.
3. Allow access to www.youtube.com, enable desktop site mode and reload a standard `https://www.youtube.com/watch?v=…` page. Adjustments are automatic. To revert, disable the extension and reload.

### Without the store

Use this if your browser cannot install from the store. A copy installed this way is not updated by the store, so check [Releases](https://github.com/knocker-g/NarrowView/releases) for new versions.

1. Download **narrow-view-1.1.0.zip** from [Releases](https://github.com/knocker-g/NarrowView/releases). Choose the extension ZIP, not GitHub’s source archive. Check its [SHA-256](CHANGELOG.md).
2. In a browser supporting local ZIP installation, open extension management and import that ZIP. On desktop Chromium, extract it and choose **Load unpacked** in developer mode, selecting the folder containing manifest.json.
3. Continue with step 3 above.

Keep only one copy enabled. Disable older copies and trial builds, and do not run the store version and a manual copy together.

## Watch a stream

- **Landscape fullscreen** — Open chat, a playlist, the description or another panel using the site's controls, and the video fits beside it. The seek bar runs along the lower edge of the whole screen, so the second half of a video stays within reach. The panel is a little shorter for it.
- **Portrait fullscreen** — A panel opens below the picture.
- **Leave fullscreen** — Draw one finger clearly down over the picture, at least 12% of the screen height and 48 pixels. Buttons, the seek bar, menus and panels keep their own gestures.
- **Player controls** — On a touch screen the buttons are larger, and the settings menu closes with ×, and in fullscreen also with a tap outside it. The first tap still shows the controls and the second one plays or pauses, as YouTube does it.
- **Portrait** — On supported single-column pages, long titles can wrap, details and chat become easier to distinguish, and the layout adjusts to the on-screen keyboard.
- **Landscape outside fullscreen** — Look for separate description and chat entry cards. A blue line and “少し待ってからタップ” (wait briefly before tapping) may appear after another touch. Wait for the line to disappear, then tap. This is an estimate, not a chat control.

The browser can request access across www.youtube.com because navigation to a video can happen without a page reload. Playing, pausing, seeking and volume stay YouTube’s own, and the extension never triggers them. It does not open or close chat, operate playlists, change the user agent or post messages. It has no analytics or external service. [How local processing works](PRIVACY.md).

## Limits and support

Direct `/live/` paths, embeds, Shorts and m.youtube.com are outside scope. In regular landscape view the keyboard can hide the input field. Rotate to portrait to type. At the very ends of the seek bar YouTube’s own calculation can miss the first or last moments, about 24 to 35 seconds in a 12-hour video, depending on the width. A swipe that starts at the upper edge of the screen belongs to the phone, and a short, quick swipe down on the picture can leave fullscreen by YouTube’s own rule. On the normal page held upright, a tap beside the settings menu closes it and can also play or pause the video; × does not. On very narrow or low screens, or with a time of many hours, the time can be cut off or lie under the button for more videos. Where there is no room for it in fullscreen, the volume slider is hidden and the volume button stays. Tablet layouts, Premieres, simultaneous playlist and chat, landscape light mode and combinations with other extensions have limited or no device coverage. Layout changes on YouTube may affect results. No other extension is required.

[Report a problem](https://github.com/knocker-g/NarrowView/issues) with browser version, orientation, page type and steps. Remove account details, chat and private URLs from screenshots. Support is best effort.

## Build from source

Use Node.js 24. No dependency installation is required.

```sh
node --test test/*.test.js
node scripts/build-product.js
```

The ZIP in `dist/` has a content hash in its filename. The release asset is a byte-identical copy with a shorter name. Install the product build only. The diagnostic and trial tools are for local development and are excluded from it. [Development notes](docs/development.md).

[MIT](LICENSE) covers this project and its icon. YouTube and third-party content remain the property of their respective owners.
