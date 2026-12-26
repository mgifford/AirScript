/**
 * @jest-environment jsdom
 */

'use strict';

const { webcrypto, createHash } = require('crypto');

function block(level, seconds = 0.1) {
  return new Float32Array(Math.round(16000 * seconds)).fill(level);
}

describe('AirScriptWhisperSession', () => {
  let whisper;

  beforeAll(() => {
    require('./whisper-session.js');
    whisper = window.AirScriptWhisperSession;
  });

  test('downsample averages to 16 kHz', () => {
    const output = whisper.downsample(new Float32Array(4800).fill(0.5), 48000);
    expect(output).toHaveLength(1600);
    expect(output[800]).toBeCloseTo(0.5);
    expect(whisper.downsample(new Float32Array(4410), 44100)).toHaveLength(1600);
  });

  test('segmenter ends a segment at a pause', () => {
    const segmenter = whisper.createSegmenter();
    let segment = null;
    for (let i = 0; i < 25; i += 1) {
      expect(segmenter.push(block(0.1))).toBeNull();
    }
    let pauses = 0;
    while (!segment) {
      segment = segmenter.push(block(0.005));
      pauses += 1;
    }
    expect(pauses).toBe(4);
    expect(segment.length).toBe(16000 * 2.9);
  });

  test('segmenter keeps quiet speech and drops silence', () => {
    const segmenter = whisper.createSegmenter();
    segmenter.push(block(0.004));
    expect(segmenter.flush()).not.toBeNull();
    segmenter.push(block(0.0005));
    expect(segmenter.flush()).toBeNull();
  });

  test('segmenter splits speech that never pauses', () => {
    const segmenter = whisper.createSegmenter({ maxSeconds: 3 });
    const segments = Array.from({ length: 30 }, () => segmenter.push(block(0.1))).filter(Boolean);
    expect(segments).toHaveLength(1);
  });

  test('caption window drops the oldest text but always keeps the newest', () => {
    const captions = whisper.createCaptionWindow(12);
    captions.add('one two');
    expect(captions.add('four')).toBe('one two four');
    expect(captions.add('five')).toBe('four five');
    expect(captions.add('a very long sentence')).toBe('a very long sentence');
  });
});

describe('AirScriptWhisperSession session', () => {
  let session;
  let hooks;
  let worker;
  let port;
  let track;

  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  beforeEach(async () => {
    track = { stop: jest.fn() };
    window.AirScriptWhisperModel = {
      CACHE_NAME: 'c',
      MODEL: { repository: 'r', revision: 'v' },
      isInstalled: jest.fn(async () => true)
    };
    global.Worker = function () {
      worker = this;
      this.terminate = jest.fn();
      this.postMessage = jest.fn((message) => {
        if (message.type === 'load') {
          setTimeout(() => this.onmessage({ data: { type: 'ready' } }), 0);
        }
      });
    };
    window.AudioContext = function () {
      this.sampleRate = 16000;
      this.state = 'running';
      this.audioWorklet = { addModule: async () => {} };
      this.resume = async () => {};
      this.close = async () => {};
      this.createMediaStreamSource = () => ({ connect: () => {} });
    };
    window.AudioWorkletNode = function () {
      port = this.port = {};
    };
    Object.defineProperty(window.navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: jest.fn(async () => ({ getTracks: () => [track] })) }
    });
    hooks = { onStart: jest.fn(), onStop: jest.fn(), onError: jest.fn(), onCaption: jest.fn(), onStatus: jest.fn() };
    require('./whisper-session.js');
    session = window.AirScriptWhisperSession.createSession({}, hooks, {
      provider: 'local-whisper', label: 'Local', maxQueuedSeconds: 10
    });
  });

  const speak = (seconds) => port.onmessage({ data: block(0.1, seconds) });
  const segmentsSent = () => worker.postMessage.mock.calls.filter(([m]) => m.type === 'transcribe').length;
  const reply = (text) => worker.onmessage({ data: { type: 'text', text } });

  async function startSession() {
    session.start();
    for (let i = 0; i < 5; i += 1) {
      await settle();
    }
    expect(hooks.onStart).toHaveBeenCalledTimes(1);
  }

  test('does not open the microphone when the model is missing', async () => {
    window.AirScriptWhisperModel.isInstalled.mockResolvedValue(false);
    session.start();
    await settle();
    expect(hooks.onError.mock.calls[0][0].message).toMatch(/Download/);
    expect(window.navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();
  });

  test('stop releases the microphone at once and finishes the last words', async () => {
    await startSession();
    speak(1);
    session.stop();
    expect(track.stop).toHaveBeenCalled();
    expect(hooks.onStop).not.toHaveBeenCalled();
    reply(' Last words. ');
    expect(hooks.onCaption).toHaveBeenCalledWith('Last words.', expect.any(Object));
    expect(hooks.onStop).toHaveBeenCalledTimes(1);
  });

  test('says so in the captions when speech is dropped', async () => {
    await startSession();
    for (let i = 0; i < 3; i += 1) {
      speak(8);
    }
    expect(segmentsSent()).toBe(1);
    reply('First.');
    reply('Third.');
    expect(hooks.onCaption).toHaveBeenLastCalledWith('First. [some speech was missed] Third.', expect.any(Object));
  });

  test('a worker failure closes the microphone and reports the error', async () => {
    await startSession();
    worker.onmessage({ data: { type: 'error', message: 'out of memory' } });
    expect(track.stop).toHaveBeenCalled();
    expect(worker.terminate).toHaveBeenCalled();
    expect(hooks.onError.mock.calls[0][0].message).toMatch(/out of memory/);
  });

  test('stopping while loading never opens the microphone', async () => {
    session.start();
    session.stop();
    for (let i = 0; i < 5; i += 1) {
      await settle();
    }
    expect(window.navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();
    expect(hooks.onStop).toHaveBeenCalledTimes(1);
    expect(hooks.onStart).not.toHaveBeenCalled();
  });
});

describe('AirScriptWhisperModel', () => {
  let model;
  let store;

  const body = (text) => {
    const bytes = new Uint8Array(Buffer.from(text));
    const parts = [bytes];
    return {
      ok: true,
      headers: { get: () => null },
      body: { getReader: () => ({ read: async () => (parts.length ? { done: false, value: parts.shift() } : { done: true }) }) }
    };
  };

  beforeEach(() => {
    jest.resetModules();
    store = new Map();
    window.caches = {
      open: async () => ({
        match: async (url) => store.get(url),
        put: async (url, response) => { store.set(url, response); }
      }),
      delete: async () => { store.clear(); return true; }
    };
    Object.defineProperty(window, 'crypto', { configurable: true, value: webcrypto });
    global.Response = function () {};
    require('./whisper-model.js');
    model = window.AirScriptWhisperModel;
    for (const file of model.MODEL.files) {
      file.sha256 = createHash('sha256').update(file.path).digest('hex');
    }
    global.fetch = jest.fn(async (url) => body(url.split(`${model.MODEL.revision}/`)[1]));
  });

  test('every file is pinned to a revision and checksum', () => {
    expect(model.MODEL.revision).toMatch(/^[0-9a-f]{40}$/);
    expect(model.fileUrl('config.json')).toContain(model.MODEL.revision);
  });

  test('installs all files, then removes them', async () => {
    expect(await model.isInstalled()).toBe(false);
    const onProgress = jest.fn();
    await model.install({ onProgress });
    expect(onProgress).toHaveBeenLastCalledWith(1);
    expect(await model.isInstalled()).toBe(true);
    await model.remove();
    expect(await model.isInstalled()).toBe(false);
  });

  test('discards a file with the wrong checksum', async () => {
    model.MODEL.files[1].sha256 = 'wrong';
    await expect(model.install()).rejects.toThrow(/checksum/);
    expect(store.size).toBe(1);
    expect(await model.isInstalled()).toBe(false);
  });

  test('a retry fetches only the missing files', async () => {
    const good = model.MODEL.files[2].sha256;
    model.MODEL.files[2].sha256 = 'wrong';
    await expect(model.install()).rejects.toThrow();
    model.MODEL.files[2].sha256 = good;
    fetch.mockClear();
    await model.install();
    expect(fetch).toHaveBeenCalledTimes(model.MODEL.files.length - 2);
  });
});
