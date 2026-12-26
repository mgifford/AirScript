(function () {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

  const LANGUAGE = 'en-US';

  const providerDefinitions = [
    {
      id: 'web-speech',
      label: 'Browser speech recognition',
      details: 'Uses whatever your browser provides, with nothing for you to download. The browser may send audio to a remote speech service, so this may need internet access.',
      unavailableReason: () => (SpeechRecognition ? '' : 'This browser does not offer speech recognition.')
    },
    {
      id: 'web-speech-local',
      label: 'Browser speech recognition, on this device only',
      details: 'Requires your browser to process audio on this device. The browser may need to download a language pack first.',
      unavailableReason: () => (supportsOnDeviceSpeech() ? '' : 'This browser does not offer on-device speech recognition.'),
      download: {
        name: 'browser language pack',
        details: 'Your browser downloads and manages the English language pack. It decides the size and where it is stored.',
        getState: getLanguagePackState,
        install: installLanguagePack
      }
    },
    {
      id: 'local-whisper',
      label: 'Downloaded AI model, on this device only',
      details: 'Runs the Whisper speech model in this browser. Audio stays on this device, and it works without internet once downloaded. English only. Captions appear a few seconds after each pause.',
      unavailableReason: () => window.AirScriptWhisperModel?.unavailableReason() ?? 'The model files are not loaded.',
      download: {
        name: 'speech model',
        details: 'Whisper tiny (English), about 43 MB, from huggingface.co. Hugging Face will see your IP address, but not your audio. Starting captions also loads about 11 MB of software from this site.',
        getState: async () => ((await window.AirScriptWhisperModel.isInstalled()) ? 'ready' : 'needed'),
        install: (options) => window.AirScriptWhisperModel.install(options),
        remove: () => window.AirScriptWhisperModel.remove()
      }
    },
    {
      id: 'https-json',
      label: 'Browser speech recognition plus an HTTPS service',
      details: 'Uses the same browser speech recognition, which may send audio to a remote speech service, then sends transcript text to your HTTPS JSON endpoint for refinement or alternate caption generation.',
      unavailableReason: () => (SpeechRecognition ? '' : 'This browser does not offer speech recognition.')
    }
  ];

  function supportsOnDeviceSpeech() {
    return Boolean(SpeechRecognition)
      && typeof SpeechRecognition.available === 'function'
      && typeof SpeechRecognition.install === 'function';
  }

  /** Finds the best quality level this browser offers for live captions. */
  async function findLanguagePack() {
    for (const quality of ['conversation', 'dictation']) {
      const options = { langs: [LANGUAGE], quality, processLocally: true };
      const state = await SpeechRecognition.available(options);
      if (state !== 'unavailable') {
        return { options, state };
      }
    }
    return { state: 'unavailable' };
  }

  async function getLanguagePackState() {
    const { state } = await findLanguagePack();
    if (state === 'unavailable') {
      return 'unavailable';
    }
    return state === 'available' ? 'ready' : 'needed';
  }

  async function installLanguagePack() {
    const { options } = await findLanguagePack();
    if (!options || !(await SpeechRecognition.install(options))) {
      throw new Error('The browser did not install the language pack.');
    }
  }

  function listProviders() {
    return providerDefinitions.slice();
  }

  function getProviderDefinition(providerId) {
    return providerDefinitions.find((provider) => provider.id === providerId) || providerDefinitions[0];
  }

  /**
   * Keeps the requested engine when it can run here. Otherwise prefers an
   * on-device engine, so a fallback never sends audio anywhere new.
   */
  function resolveProviderId(providerId) {
    const requested = getProviderDefinition(providerId);
    const candidates = [requested, getProviderDefinition('local-whisper'), getProviderDefinition('web-speech-local')];
    return (candidates.find((provider) => !provider.unavailableReason()) || requested).id;
  }

  function createProviderSession(config, hooks) {
    const provider = getProviderDefinition(config.provider);

    if (provider.id === 'https-json') {
      return createHttpsJsonSession(config, hooks);
    }

    if (provider.id === 'local-whisper') {
      const reason = provider.unavailableReason();
      if (reason) {
        throw new Error(reason);
      }
      return window.AirScriptWhisperSession.createSession(config, hooks, { provider: provider.id, label: provider.label });
    }

    return createWebSpeechSession(config, hooks, provider.id === 'web-speech-local');
  }

  function createWebSpeechSession(config, hooks, onDeviceOnly = false) {
    const provider = onDeviceOnly ? 'web-speech-local' : 'web-speech';
    const { label } = getProviderDefinition(provider);

    if (!SpeechRecognition) {
      throw new Error('This browser does not support the Web Speech API.');
    }

    if (onDeviceOnly && !supportsOnDeviceSpeech()) {
      throw new Error('This browser does not offer on-device speech recognition.');
    }

    const recognition = new SpeechRecognition();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = config.language || LANGUAGE;
    if (onDeviceOnly) {
      recognition.processLocally = true;
    }

    recognition.onstart = () => {
      hooks.onStart?.({
        provider,
        label
      });
    };

    recognition.onend = () => {
      hooks.onStop?.({
        provider,
        label
      });
    };

    recognition.onerror = (event) => {
      const hint = ['network', 'service-not-allowed', 'language-not-supported'].includes(event.error)
        ? '. Check the connection, or choose another transcription option.'
        : '';
      hooks.onError?.(new Error(`Speech recognition error: ${event.error}${hint}`));
    };

    recognition.onresult = (event) => {
      const rawText = Array.from(event.results)
        .map((result) => result[0].transcript)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();

      hooks.onCaption?.(rawText, {
        provider,
        rawText
      });
    };

    return {
      start() {
        recognition.start();
      },
      stop() {
        recognition.stop();
      },
      destroy() {
        recognition.onstart = null;
        recognition.onend = null;
        recognition.onerror = null;
        recognition.onresult = null;
      }
    };
  }

  function createHttpsJsonSession(config, hooks) {
    if (!config.providerEndpoint) {
      throw new Error('An HTTPS provider endpoint is required for the HTTPS adapter.');
    }

    if (!/^https:\/\//i.test(config.providerEndpoint)) {
      throw new Error('The HTTPS adapter requires an https:// endpoint.');
    }

    let debounceTimer;
    let abortController;
    let requestSequence = 0;
    let deliveredSequence = 0;
    let lastRawText = '';

    const baseSession = createWebSpeechSession(config, {
      onStart(info) {
        hooks.onStart?.({
          ...info,
          provider: 'https-json',
          label: getProviderDefinition('https-json').label
        });
      },
      onStop(info) {
        clearPendingRequest();
        hooks.onStop?.({
          ...info,
          provider: 'https-json',
          label: getProviderDefinition('https-json').label
        });
      },
      onError(error) {
        hooks.onError?.(error);
      },
      onCaption(rawText) {
        lastRawText = rawText;
        scheduleRemoteRequest(rawText);
      }
    });

    function clearPendingRequest() {
      if (debounceTimer) {
        window.clearTimeout(debounceTimer);
        debounceTimer = undefined;
      }

      if (abortController) {
        abortController.abort();
        abortController = undefined;
      }
    }

    function scheduleRemoteRequest(rawText) {
      clearPendingRequest();
      hooks.onStatus?.('Sending transcript to HTTPS provider...');

      debounceTimer = window.setTimeout(() => {
        void requestRemoteCaption(rawText);
      }, 350);
    }

    async function requestRemoteCaption(rawText) {
      requestSequence += 1;
      const currentSequence = requestSequence;
      abortController = new AbortController();

      try {
        const response = await fetch(config.providerEndpoint, {
          method: 'POST',
          mode: 'cors',
          signal: abortController.signal,
          headers: window.LocalSyncConfig.publishHeaders(config.apiKey),
          body: JSON.stringify({
            text: rawText,
            prompt: config.providerPrompt || '',
            source: 'web-speech',
            timestamp: new Date().toISOString()
          })
        });

        if (!response.ok) {
          throw new Error(`Provider request failed with HTTP ${response.status}`);
        }

        const responseBody = await readRemoteResponse(response);

        if (currentSequence < deliveredSequence) {
          return;
        }

        deliveredSequence = currentSequence;
        hooks.onCaption?.(extractRemoteCaption(responseBody, config.providerResponseField || 'text', lastRawText), {
          provider: 'https-json',
          rawText,
          responseBody
        });
      } catch (error) {
        if (error.name === 'AbortError') {
          return;
        }
        hooks.onCaption?.(lastRawText, { provider: 'https-json', rawText, error });
      }
    }

    return {
      start() {
        baseSession.start();
      },
      stop() {
        clearPendingRequest();
        baseSession.stop();
      },
      destroy() {
        clearPendingRequest();
        baseSession.destroy();
      }
    };
  }

  async function readRemoteResponse(response) {
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      return response.json();
    }

    return { text: await response.text() };
  }

  function extractRemoteCaption(payload, responseField, fallbackText) {
    if (typeof payload === 'string') {
      return payload.trim() || fallbackText;
    }

    const fields = responseField.split('.').map((part) => part.trim()).filter(Boolean);
    let value = payload;

    for (const field of fields) {
      value = value?.[field];
    }

    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }

    return fallbackText;
  }

  window.LocalSyncProviders = {
    listProviders,
    getProviderDefinition,
    resolveProviderId,
    createProviderSession
  };
})();