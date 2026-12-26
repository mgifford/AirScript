/**
 * Captions from the downloaded Whisper model: microphone -> segments split at
 * pauses -> worker -> caption text. Audio never leaves this browser.
 */
(function () {
  const SAMPLE_RATE = 16000;
  const MISSED_SPEECH = '[some speech was missed]';

  const base = document.currentScript?.src || window.location.href;

  /** Averages neighbouring samples down to 16 kHz, the rate Whisper expects. */
  function downsample(samples, inputRate) {
    if (inputRate === SAMPLE_RATE) {
      return Float32Array.from(samples);
    }

    const ratio = inputRate / SAMPLE_RATE;
    const output = new Float32Array(Math.floor(samples.length / ratio));
    for (let i = 0; i < output.length; i += 1) {
      const start = Math.floor(i * ratio);
      const end = Math.max(start + 1, Math.floor((i + 1) * ratio));
      let sum = 0;
      for (let j = start; j < end; j += 1) {
        sum += samples[j];
      }
      output[i] = sum / (end - start);
    }
    return output;
  }

  function loudness(block) {
    let sum = 0;
    for (const sample of block) {
      sum += sample * sample;
    }
    return Math.sqrt(sum / block.length);
  }

  /**
   * Groups blocks into segments, ending each at a pause so words are not cut
   * in half. A pause is judged against the loudest part of the same segment
   * because microphone levels vary. Near-digital silence is dropped: Whisper
   * tends to invent words for it.
   */
  function createSegmenter({ minSeconds = 2, maxSeconds = 8, pauseSeconds = 0.4, silence = 0.002 } = {}) {
    let blocks = [];
    let length = 0;
    let peak = 0;
    let quiet = 0;

    function flush() {
      const wasSpeech = peak >= silence;
      const segment = new Float32Array(length);
      let offset = 0;
      for (const block of blocks) {
        segment.set(block, offset);
        offset += block.length;
      }
      blocks = [];
      length = 0;
      peak = 0;
      quiet = 0;
      return wasSpeech && segment.length ? segment : null;
    }

    function push(block) {
      const level = loudness(block);
      blocks.push(block);
      length += block.length;
      peak = Math.max(peak, level);
      quiet = level < Math.max(silence, peak * 0.2) ? quiet + block.length : 0;

      const seconds = length / SAMPLE_RATE;
      const paused = quiet / SAMPLE_RATE >= pauseSeconds;
      return seconds >= maxSeconds || (seconds >= minSeconds && paused) ? flush() : null;
    }

    return { push, flush };
  }

  /** Joins recent segments, dropping the oldest so a long talk stays readable. */
  function createCaptionWindow(maxCharacters = 600) {
    let parts = [];
    return {
      add(text) {
        parts.push(text);
        while (parts.length > 1 && parts.join(' ').length > maxCharacters) {
          parts.shift();
        }
        return parts.join(' ');
      }
    };
  }

  function createSession(config, hooks, { provider, label, maxQueuedSeconds = 30 }) {
    const model = window.AirScriptWhisperModel;
    let run = null;
    let worker = null;
    let workerReady = null;

    function closeWorker() {
      worker?.terminate();
      worker = null;
      workerReady = null;
    }

    function loadWorker() {
      if (!workerReady) {
        worker = new Worker(new URL('whisper-worker.js', base), { type: 'module' });
        workerReady = new Promise((resolve, reject) => {
          worker.onmessage = ({ data }) => {
            if (data.type === 'ready') {
              resolve();
            } else if (data.type === 'text') {
              handleText(data.text);
            } else {
              const error = new Error(`The speech model stopped: ${data.message}`);
              reject(error);
              fail(error);
            }
          };
          worker.onerror = (event) => {
            const error = new Error(`The speech model could not start: ${event.message || 'unknown error'}`);
            reject(error);
            fail(error);
          };
        });
        worker.postMessage({
          type: 'load',
          cacheName: model.CACHE_NAME,
          repository: model.MODEL.repository,
          revision: model.MODEL.revision
        });
      }
      return workerReady;
    }

    function releaseMicrophone(target) {
      target.stream?.getTracks().forEach((track) => {
        track.onended = null;
        track.stop();
      });
      if (target.context && target.context.state !== 'closed') {
        void target.context.close();
      }
    }

    function fail(error) {
      if (!run) {
        return;
      }
      releaseMicrophone(run);
      run = null;
      closeWorker();
      hooks.onError?.(error);
    }

    function enqueue(segment) {
      if (!segment) {
        return;
      }
      run.queue.push(segment);

      let queued = run.queue.reduce((sum, item) => sum + item.length, 0);
      while (queued > maxQueuedSeconds * SAMPLE_RATE && run.queue.length > 1) {
        queued -= run.queue.shift().length;
        run.missed = true;
      }
      pump();
    }

    function pump() {
      if (!run || run.busy) {
        return;
      }

      const segment = run.queue.shift();
      if (segment) {
        run.busy = true;
        if (run.missed) {
          run.missed = false;
          run.captions.add(MISSED_SPEECH);
          hooks.onStatus?.('This device cannot keep up with the speech, so some was missed.');
        }
        worker.postMessage({ type: 'transcribe', audio: segment }, [segment.buffer]);
      } else if (run.stopping) {
        run = null;
        hooks.onStop?.({ provider, label });
      }
    }

    function handleText(rawText) {
      if (!run) {
        return;
      }
      run.busy = false;

      const text = rawText.replace(/\[BLANK_AUDIO\]/g, '').replace(/\s+/g, ' ').trim();
      if (text) {
        hooks.onCaption?.(run.captions.add(text), { provider, rawText: text });
      }
      pump();
    }

    async function begin(current) {
      if (!(await model.isInstalled())) {
        throw new Error('Download the speech model before starting captions.');
      }

      // Load first: the microphone should not open until captions can follow.
      await loadWorker();
      if (run !== current) {
        return;
      }

      current.stream = await window.navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
      if (run !== current) {
        releaseMicrophone(current);
        return;
      }

      await current.context.audioWorklet.addModule(new URL('whisper-capture-worklet.js', base));
      await current.context.resume();
      if (run !== current) {
        releaseMicrophone(current);
        return;
      }

      const node = new window.AudioWorkletNode(current.context, 'airscript-capture');
      node.port.onmessage = ({ data }) => {
        if (run === current && !current.stopping) {
          enqueue(current.segmenter.push(downsample(data, current.context.sampleRate)));
        }
      };
      current.context.createMediaStreamSource(current.stream).connect(node);
      current.stream.getTracks().forEach((track) => {
        track.onended = () => fail(new Error('The microphone was disconnected.'));
      });
      current.listening = true;
      hooks.onStart?.({ provider, label });
    }

    return {
      start() {
        if (run) {
          return;
        }

        const current = {
          // Created here, inside the click, so browsers let it play.
          context: new window.AudioContext(),
          segmenter: createSegmenter(),
          captions: createCaptionWindow(),
          queue: [],
          busy: false,
          missed: false,
          listening: false,
          stopping: false
        };
        run = current;
        hooks.onStarting?.({ provider, label });

        begin(current).catch((error) => {
          if (run === current) {
            fail(error.name === 'NotAllowedError'
              ? new Error('Microphone access was blocked. Allow it in the browser, then start again.')
              : error);
          }
        });
      },
      stop() {
        if (!run || run.stopping) {
          return;
        }

        releaseMicrophone(run);
        if (!run.listening) {
          run = null;
          hooks.onStop?.({ provider, label });
          return;
        }

        run.stopping = true;
        hooks.onStatus?.('Microphone off. Finishing the last captions.');
        enqueue(run.segmenter.flush());
        pump();
      },
      destroy() {
        if (run) {
          releaseMicrophone(run);
          run = null;
        }
        closeWorker();
      }
    };
  }

  window.AirScriptWhisperSession = {
    SAMPLE_RATE,
    downsample,
    createSegmenter,
    createCaptionWindow,
    createSession
  };
})();
