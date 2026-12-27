# Maintaining Narrow View

The root manifest is the shipping allowlist. It injects only in the top frame on www.youtube.com at document_idle. The URL classifier accepts standard watch pages. Each layout policy checks its own measurements and eligibility. Never use the viewport classifier alone to enable a change.

1. Observe transitions and resizes in lifecycle.js and page-signals.js.
2. Keep site selectors and outer-frame measurements in youtube-adapter.js. Do not inspect the chat document.
3. Decide in feature policies. Connect once through content.js and corrections.js.
4. Apply scoped markers through the mutation ledger. Yield when another owner changes them. Release on navigation, orientation changes or loss of eligibility.
5. Keep the product free of analytics, network calls, persistence, simulated input and automatic chat actions. See [native chat provenance](liveflow-handoff.md).

Run the Node test suite and build described in the [README](../README.md). Development-only diagnostic and trial sources support regression tests. Do not ship those builds, paste diagnostic dumps in public issues, or enable two builds together.

For each release, check the packaged files against the manifest. Its action has the icons and nothing else: without one Chromium shows the icon in grey, as switched off. On an Android phone with a compatible browser in desktop mode, reload a watch page, test title and details, chat open/close and typing without posting, landscape cards, fullscreen with and without chat, rotation back, video navigation and home. Return to the watch page for three reloads and three minutes of stability. Verify normal controls, then disable and reload. Record the browser version and package digest separately. Synthetic tests cannot establish coverage of site variations.

Design notes, in Japanese: [fullscreen recovery](fullscreen-recovery-design.ja.md) and [fault isolation](fault-isolation-design.ja.md). A new source file has to be required in content.js or listed with the features that need it in test/fault-isolation.test.js. In the trial build only: [diagnosis of the layout and the player controls](controls-diagnosis-design.ja.md). [Layout of the fullscreen chat and controls](theatre-and-fullscreen-layout-design.ja.md), and the correction of the theatre layout held upright: cause, conditions and limits. [Design of larger, safer player controls for touch](player-controls-redesign-design.ja.md), which also tells how the row of buttons follows the player. [Design of the settings menu](settings-menu-design.ja.md) and the slider of the volume, and how a tap beside the menu closes it. [Design for the order of the page, narrow screens and fullscreen held upright](narrow-fullscreen-design.ja.md), with what has another place in a player with little width.

A style sheet must not make the browser look at the whole player again each time something is added to it: name what is to the right of `:has()`, and never put it on the root (test/style-cost.test.js). scripts/build-diagnostic.js builds the trial with diagnosis, scripts/build-product-trial.js the same product files without it.
