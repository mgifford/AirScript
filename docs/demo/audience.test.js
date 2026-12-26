/**
 * @jest-environment jsdom
 */

'use strict';

window.DOMPurify = require('./vendor/dompurify/purify.min.js');
require('./audience.js');

const { cleanHtml, newCaptionText, createAnnouncer } = window.AirScriptAudience;

describe('cleanHtml', () => {
  test.each([
    '<img src=x onerror="alert(1)">',
    '<script>alert(1)</script>',
    '<a href="javascript:alert(1)">x</a>',
    '<p data-hx-get="/x" hx-on:click="alert(1)" style="position:fixed">x</p>',
    '<style>body{display:none}</style>',
    '<form action="https://example.com"><input name="password"></form>'
  ])('removes unsafe content from %s', (html) => {
    expect(cleanHtml(html)).not.toMatch(/alert|hx-|style|form|input|script/);
  });

  test('keeps slide structure and image descriptions', () => {
    const html = '<section class="slide"><h2 lang="fr">Bonjour</h2><ul><li>One</li></ul><img alt="Chart" src="a.png"></section>';
    const result = document.createElement('div');
    result.innerHTML = cleanHtml(html);
    expect(result.querySelector('h2[lang="fr"]').textContent).toBe('Bonjour');
    expect(result.querySelector('li')).not.toBeNull();
    expect(result.querySelector('img').alt).toBe('Chart');
  });
});

describe('newCaptionText', () => {
  test.each([
    ['', 'Hello there', 'Hello there'],
    ['Hello there', 'Hello there everyone', 'everyone'],
    ['Hello there', 'Hello there', ''],
    ['one two three four five', 'three four five six', 'six'],
    ['I want to wreck a', 'I want to recognize speech', 'recognize speech'],
    ['First talk', 'Something else', 'Something else'],
    ['this is the', 'the end', 'the end'],
    ['Hello', '', '']
  ])('%p then %p announces %p', (announced, latest, expected) => {
    expect(newCaptionText(announced, latest)).toBe(expected);
  });
});

describe('createAnnouncer', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const texts = (log) => Array.from(log.children, (entry) => entry.textContent);

  test('batches fast updates and announces each word once', () => {
    const log = document.createElement('div');
    const announcer = createAnnouncer(log);
    announcer.update('Good');
    announcer.update('Good morning');
    expect(texts(log)).toEqual([]);
    jest.advanceTimersByTime(2000);
    announcer.update('Good morning everyone');
    jest.advanceTimersByTime(2000);
    expect(texts(log)).toEqual(['Good morning', 'everyone']);
  });

  test('keeps announcing while updates never pause', () => {
    const log = document.createElement('div');
    const announcer = createAnnouncer(log);
    let text = '';
    for (let i = 0; i < 10; i += 1) {
      text += ` word${i}`;
      announcer.update(text);
      jest.advanceTimersByTime(500);
    }
    expect(log.children.length).toBeGreaterThanOrEqual(2);
  });

  test('skips the waiting message and limits old entries', () => {
    const log = document.createElement('div');
    const announcer = createAnnouncer(log);
    announcer.update('Waiting for speaker...');
    jest.advanceTimersByTime(2000);
    expect(texts(log)).toEqual([]);
    for (let i = 0; i < 8; i += 1) {
      announcer.update(`caption${i}`);
      jest.advanceTimersByTime(2000);
    }
    expect(texts(log)).toEqual(['caption3', 'caption4', 'caption5', 'caption6', 'caption7']);
  });
});
