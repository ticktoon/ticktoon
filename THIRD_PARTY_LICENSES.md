# Third Party Licenses

Ticktoon source is distributed under Apache-2.0. Runtime dependencies retain their own licenses.

| Dependency | Version | License | Project |
| --- | --- | --- | --- |
| Three.js | 0.180.0 | MIT | https://github.com/mrdoob/three.js |
| Mediabunny | 1.65.2 | MPL-2.0 | https://github.com/Vanilagy/mediabunny |
| @mediabunny/aac-encoder | 1.65.2 | MPL-2.0 | https://github.com/Vanilagy/mediabunny/tree/main/packages/aac-encoder |
| FFmpeg/libavcodec, bundled in the AAC encoder extension | Extension-pinned | LGPL-2.1-or-later | https://ffmpeg.org/legal.html |

The AAC encoder extension contains a minimized FFmpeg/libavcodec WASM encoder. It is lazy-loaded, but is still part of prebuilt browser distributions.

Full license texts are retained in their npm packages. After `npm install`, see the corresponding package under `node_modules/`, including:

- `node_modules/mediabunny/LICENSE`
- `node_modules/@mediabunny/aac-encoder/LICENSE`
- `node_modules/@mediabunny/aac-encoder/licenses/ffmpeg/`
- `node_modules/three/LICENSE`

Normal development builds do not copy individual dependency license files into `dist/`. Review notice requirements for prebuilt binary distributions before public release; 
