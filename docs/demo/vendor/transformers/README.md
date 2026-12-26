# Vendored Transformers.js runtime

Copied unmodified from the npm package `@xenova/transformers@2.17.2`. Browsers
request these files only when the speaker starts captions with the downloaded
AI model.

| File | Licence | SHA-256 |
|---|---|---|
| `transformers.min.js` | Apache-2.0 (see `LICENSE`) | `bcf7cf304e51f470ed59409622b9d6ffbad80dfcf5baf6a40c919e4b9c4ff812` |
| `ort-wasm-simd.wasm` (ONNX Runtime Web) | MIT | `9bd07bababc65f53d061f457233eeae501be7ceb8a2adb9eef52d87fe776d865` |

Model weights are not stored in this repository. The speaker page downloads
them from Hugging Face after the speaker asks for them; see `../../whisper-model.js`.
