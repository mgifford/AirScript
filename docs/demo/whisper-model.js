/**
 * Downloads, verifies and removes the Whisper speech model.
 *
 * Nothing is fetched until install() is called. Every file is pinned to one
 * Hugging Face revision and checked against its SHA-256 before it is stored,
 * so a file present in the cache is a complete, verified file.
 */
(function () {
  const CACHE_NAME = 'airscript-whisper-v1';

  const MODEL = {
    name: 'Whisper tiny (English)',
    repository: 'Xenova/whisper-tiny.en',
    revision: '79fb389fc764e7c395bd330e9531d9d32ada7049',
    license: 'Apache-2.0',
    files: [
      { path: 'config.json', bytes: 2202, sha256: '37a1073be00d19118c06557896c7c148598f4d8277edc0f5bc07c9f5554839f1' },
      { path: 'tokenizer.json', bytes: 2128494, sha256: 'c6ee8f089220a5b1188f6426456772572671c6141ae007eecb83c6a8349f5deb' },
      { path: 'preprocessor_config.json', bytes: 339, sha256: 'a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d' },
      { path: 'tokenizer_config.json', bytes: 835, sha256: 'e082c1ad251541bf277967a703252cddd4bb37a71a43737e03d050c22ec08238' },
      { path: 'generation_config.json', bytes: 1590, sha256: '132c95ba9db45f4498f2eab3fea7c1d6a174005010f8f6b7d20cfd5e9795996b' },
      { path: 'onnx/encoder_model_quantized.onnx', bytes: 10124913, sha256: '8cc3c6f8563d1b3fbd2c5af9f64c2bed8b020bc593c402d1ef53b9f08fbf1b90' },
      { path: 'onnx/decoder_model_merged_quantized.onnx', bytes: 30727382, sha256: 'dbb2e063b7fbc41d9803b9698f93ecb035c50cbb3fb87b56cb131e4a5eb99059' }
    ]
  };

  const totalBytes = MODEL.files.reduce((sum, file) => sum + file.bytes, 0);

  // Smallest module that uses a SIMD instruction; only the SIMD runtime is vendored.
  const SIMD_PROBE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);

  function fileUrl(path) {
    return `https://huggingface.co/${MODEL.repository}/resolve/${MODEL.revision}/${path}`;
  }

  /** Returns '' when the model can run here, otherwise the reason it cannot. */
  function unavailableReason() {
    if (!window.isSecureContext) {
      return 'Needs a secure page. Open this page over HTTPS or on localhost.';
    }

    if (typeof WebAssembly === 'undefined' || !WebAssembly.validate(SIMD_PROBE)) {
      return 'This browser cannot run the model.';
    }

    if (!window.caches || !window.crypto?.subtle || !window.Worker || !window.AudioWorkletNode) {
      return 'This browser is missing features the model needs.';
    }

    return '';
  }

  async function isInstalled() {
    try {
      const cache = await window.caches.open(CACHE_NAME);
      const matches = await Promise.all(MODEL.files.map((file) => cache.match(fileUrl(file.path))));
      return matches.every(Boolean);
    } catch (error) {
      return false;
    }
  }

  async function readBody(response, onBytes) {
    const reader = response.body.getReader();
    const chunks = [];
    let length = 0;

    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      chunks.push(value);
      length += value.length;
      onBytes(length);
    }

    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    return bytes;
  }

  async function sha256(bytes) {
    const digest = await window.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  }

  /**
   * Downloads any missing files. Files already verified are kept, so a
   * cancelled or failed download continues where it left off.
   */
  async function install({ signal, onProgress } = {}) {
    const cache = await window.caches.open(CACHE_NAME);
    let finishedBytes = 0;

    for (const file of MODEL.files) {
      const url = fileUrl(file.path);

      if (!(await cache.match(url))) {
        const response = await fetch(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
        if (!response.ok) {
          throw new Error(`The download failed with HTTP ${response.status}.`);
        }

        const bytes = await readBody(response, (received) => {
          onProgress?.(Math.min(1, (finishedBytes + received) / totalBytes));
        });

        if ((await sha256(bytes)) !== file.sha256) {
          throw new Error('A downloaded file did not match its expected checksum, so it was discarded.');
        }

        signal?.throwIfAborted?.();
        await cache.put(url, new Response(bytes, {
          headers: {
            'Content-Type': response.headers.get('content-type') || 'application/octet-stream',
            'Content-Length': String(bytes.length)
          }
        }));
      }

      finishedBytes += file.bytes;
      onProgress?.(finishedBytes / totalBytes);
    }

    // Ask the browser not to evict the model when space runs low. It may refuse.
    void window.navigator.storage?.persist?.().catch(() => {});
  }

  function remove() {
    return window.caches.delete(CACHE_NAME);
  }

  window.AirScriptWhisperModel = {
    CACHE_NAME,
    MODEL,
    totalBytes,
    fileUrl,
    unavailableReason,
    isInstalled,
    install,
    remove
  };
})();
