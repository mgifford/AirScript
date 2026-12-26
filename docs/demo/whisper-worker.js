/**
 * Runs Whisper off the main thread. Model files come only from the cache that
 * whisper-model.js fills; remote loading is disabled, so this worker cannot
 * send audio or fetch weights.
 */
import { pipeline, env } from './vendor/transformers/transformers.min.js';

env.allowRemoteModels = false;
env.useBrowserCache = false;
env.useCustomCache = true;
env.backends.onnx.wasm.numThreads = 1;
env.backends.onnx.wasm.wasmPaths = new URL('./vendor/transformers/', import.meta.url).href;

let transcriber;

async function load({ cacheName, repository, revision }) {
  const cache = await caches.open(cacheName);
  env.customCache = {
    match: (key) => (String(key).startsWith('https://') ? cache.match(key) : undefined),
    put: async () => {}
  };
  transcriber = await pipeline('automatic-speech-recognition', repository, { revision, quantized: true });
}

self.addEventListener('message', async ({ data }) => {
  try {
    if (data.type === 'load') {
      await load(data);
      self.postMessage({ type: 'ready' });
      return;
    }

    const output = await transcriber(data.audio);
    self.postMessage({ type: 'text', text: output.text || '' });
  } catch (error) {
    self.postMessage({ type: 'error', message: error?.message || String(error) });
  }
});
