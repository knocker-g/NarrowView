# Native chat layout provenance

The independent viewport and native chat height calculations in `src/native-chat-layout-core.js` and eight tests in `test/native-chat-layout.test.js` originated in [LiveFlow](https://github.com/knocker-g/LiveFlow), copyright 2026 knocker-g, under the [MIT license](../LICENSE). The original development revision was `f33c31ad39c9439720c453979215eb2b54c7b5a1` (an internal revision, not a public tag).

The extraction removed the management bar reservation and related tests, retained the zero-reservation geometry and CommonJS exports, and renamed the browser global. The core only calculates dimensions. Narrow View supplies page observation, measurement and restoration. No LiveFlow installation, chat reader or network client is required.
