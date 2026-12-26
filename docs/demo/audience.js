/**
 * Connects the audience page to a caption stream through HTMX, cleans the
 * HTML it receives, and announces new captions to screen readers.
 */
(function () {
  const ANNOUNCE_DELAY_MS = 2000;
  const MAX_ANNOUNCEMENTS = 5;
  const MIN_OVERLAP_WORDS = 3;
  const WAITING_TEXT = 'Waiting for speaker...';

  /**
   * Streams can come from any address in a link, so their HTML is never
   * trusted. Styles are removed too: they would override the colours and text
   * size each reader chose.
   */
  function cleanHtml(html) {
    return window.DOMPurify.sanitize(html, {
      USE_PROFILES: { html: true },
      ALLOW_DATA_ATTR: false,
      FORBID_TAGS: ['style', 'form', 'input', 'button', 'select', 'textarea', 'dialog'],
      FORBID_ATTR: ['style']
    });
  }

  function splitWords(text) {
    return text.split(/\s+/).filter(Boolean);
  }

  /**
   * Returns the part of the caption that has not been announced. Captions
   * repeat earlier text as they grow, may drop their oldest words, and may
   * revise their newest ones.
   */
  function newCaptionText(announced, latest) {
    const before = splitWords(announced);
    const after = splitWords(latest);
    const startsWith = (words) => words.length <= after.length && words.every((word, i) => word === after[i]);

    for (let i = 0; i < before.length; i += 1) {
      const kept = before.slice(i);
      if ((i === 0 || kept.length >= MIN_OVERLAP_WORDS) && startsWith(kept)) {
        return after.slice(kept.length).join(' ');
      }
    }

    let same = 0;
    while (same < before.length && same < after.length && before[same] === after[same]) {
      same += 1;
    }
    return after.slice(same).join(' ');
  }

  /**
   * Adds only new words to a live log, at most every two seconds. Announcing
   * the whole caption on each update would bury the reader in repeats.
   */
  function createAnnouncer(log) {
    let announced = '';
    let latest = '';
    let timer;

    function announce() {
      timer = undefined;
      const text = newCaptionText(announced, latest);
      announced = latest;
      if (!text) {
        return;
      }

      const entry = document.createElement('p');
      entry.textContent = text;
      log.appendChild(entry);
      while (log.children.length > MAX_ANNOUNCEMENTS) {
        log.firstElementChild.remove();
      }
    }

    return {
      update(text) {
        latest = text.trim() === WAITING_TEXT ? '' : text.trim();
        if (timer === undefined) {
          timer = window.setTimeout(announce, ANNOUNCE_DELAY_MS);
        }
      }
    };
  }

  function connect(streamUrl, { captionStream, log, setStatus }) {
    const { htmx } = window;
    const announcer = createAnnouncer(log);

    // No cookies: the relay has none, and browsers refuse a cross-origin
    // stream that asks for them.
    htmx.createEventSource = (url) => new window.EventSource(url);
    htmx.config.allowEval = false;
    htmx.config.allowScriptTags = false;
    htmx.defineExtension('clean-html', { transformResponse: cleanHtml });

    const { body } = document;
    body.addEventListener('htmx:sseOpen', () => setStatus('Connected to the caption stream.'));
    body.addEventListener('htmx:sseError', () => {
      setStatus('Not connected to the caption stream. Trying to reconnect. Captions may be missing.');
    });
    captionStream.addEventListener('htmx:sseMessage', () => announcer.update(captionStream.textContent));

    setStatus('Connecting to the caption stream.');
    body.setAttribute('hx-ext', 'sse, clean-html');
    body.setAttribute('sse-connect', streamUrl);
    htmx.process(body);
  }

  window.AirScriptAudience = { cleanHtml, newCaptionText, createAnnouncer, connect };
})();
