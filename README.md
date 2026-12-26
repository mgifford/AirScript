# LocalSync Captions

Live captions with a browser-first transcription path. The speaker chooses between the browser's own speech recognition and a downloaded AI model that runs on their device, so AirScript needs no speech backend and the UI can be hosted as static files, including on GitHub Pages. The default, browser speech recognition, may send microphone audio to a remote speech service; see [Transcription Engines](#transcription-engines). HTMX remains the delivery layer for audience updates when a relay stream is present. When you want shared audience captions, a local or remote relay can be added without changing the default capture flow.

## Try The Demo

Start here if you want to see the app before reading the setup notes.

- Live demo: `https://mgifford.github.io/AirScript/demo/`
- Canonical document URL: `https://mgifford.github.io/AirScript/demo/index.html`

The root GitHub Pages URL redirects into the demo, but the `/demo/` path is the main public entry point and the one intended for sharing and QR codes.

## Features

- Web Speech API as the default Phase 1 transcription engine
- Choice of transcription engine: the browser's speech recognition, the browser limited to on-device processing, a downloaded Whisper model, or an HTTPS speech/LLM service
- Static-friendly speaker and audience pages that can be hosted on GitHub Pages
- Default GitHub Pages publish path at `/demo/`, with fork-friendly URL generation
- Client-side QR fallback for the static Pages demo URL when the local relay QR is unavailable
- Optional relay mode for local Express broadcasting over Wi-Fi or Internet Sharing
- Audience page using HTMX SSE for near real-time updates when a relay is configured
- Optional bearer-token support for compatible third-party relay endpoints
- Dynamic QR code generation from the local Node relay when you run it

## How It Works

AirScript now has a simple split of responsibilities:

1. The speaker page handles speech capture and default transcription in the browser.
2. The audience page is a lightweight reading interface with local personalization controls.
3. The optional Node relay exists to broadcast captions and slides to other devices.
4. The relay also serves the static files locally, prints or generates the QR code, and exposes SSE endpoints.

The longer architecture and deployment notes live in [HOW_IT_WORKS.md](./HOW_IT_WORKS.md).

## Transcription Engines

The speaker page asks which engine to use and remembers the answer. Engines the browser cannot run are shown as unavailable, with the reason.

| Engine | Where audio is processed | Download | Browsers |
|---|---|---|---|
| Browser speech recognition (`web-speech`, default) | The browser decides; may be a remote service | None | Chrome, Edge, Safari |
| Browser, on this device only (`web-speech-local`) | On the device | Language pack, managed by the browser | Desktop Chrome and Edge 139+, desktop Firefox 160+ |
| Downloaded AI model (`local-whisper`) | On the device | About 43 MB model, plus 11 MB of software from the AirScript site | Current browsers with WebAssembly SIMD and AudioWorklet |
| Browser plus HTTPS service (`https-json`) | As `web-speech`, then text goes to your endpoint | None | As `web-speech` |

If the browser cannot run the chosen engine, AirScript selects an on-device engine instead. It never downloads a model or language pack until the speaker asks.

About the downloaded model:

- It is [Whisper tiny](https://huggingface.co/Xenova/whisper-tiny.en) (Apache-2.0), English only. Expect more mistakes than larger models or cloud services make.
- Files come from Hugging Face at a pinned revision and are checked against SHA-256 checksums. The speaker page can also remove them.
- Captions appear after each pause, so they arrive a few seconds behind the speaker. If the device cannot keep up, the captions say `[some speech was missed]`.
- The browser stores the model per site address. A model downloaded on GitHub Pages is not available at `https://localhost:8000`, and changing your LAN IP or port means downloading it again.
- Browsers can clear stored files. Before an offline event, open the speaker page and check that the model is ready.

## What Runs Locally

Broadcasting captions and recognizing speech are separate steps. The relay always stays on your network; recognition depends on the engine.

| Step | Where it happens |
|---|---|
| Serving pages, QR codes and caption updates with the local relay (`npm start`) | Your laptop and local network. The relay receives caption text and slides, never audio. |
| Turning speech into text (`web-speech`, the default) | Decided by the browser. It may send audio to a remote speech service, which needs internet. |
| Turning speech into text (`web-speech-local` or `local-whisper`) | The speaker's device, once the language pack or model is downloaded. |
| Caption refinement (`https-json`) | Uses the same browser speech recognition, then sends the transcript text to the endpoint you configure. |

The default engine does not set the Web Speech API's [`processLocally`](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition/processLocally) property, so the browser chooses local or remote recognition and AirScript cannot tell you which one was used. `web-speech-local` sets it to `true`.

Do not rely on the default setup for offline events or for speech that must not leave the device.

## Requirements

- A browser on the speaker machine that supports one of the [transcription engines](#transcription-engines)
- Internet access for the speaker's browser, unless you use an on-device engine that is already downloaded
- Node.js 18+ only if you want the optional local relay server

## First Step For Live Rooms

Before using any network mode, follow the consolidated local setup guide first:

- `https://mgifford.github.io/AirScript/local-setup.html`

Use `mac-internet-sharing.html` only when venue network conditions require that specific workaround.

## Modes

### 1. Static Browser Mode

Host the contents of `docs/` on GitHub Pages or any static host. In this mode:

- Speech recognition runs in the engine the speaker chooses; the default may process audio remotely
- Caption text can stay on the speaker device with no AirScript backend
- HTMX stays in place on the audience page and connects only when you supply a relay stream URL
- You can optionally point the speaker page at a compatible relay endpoint later

For this repository, the default public demo URL is:

- `https://mgifford.github.io/AirScript/demo/`

The canonical document URL is `https://mgifford.github.io/AirScript/demo/index.html`, but the shorter `/demo/` path is the one intended for QR codes and sharing.

Minimal GitHub Pages setup:

1. Push the repository to GitHub.
2. In the repository settings, open Pages.
3. Set Build and deployment Source to `Deploy from a branch`.
4. Set Branch to `main` and folder to `/docs`.
5. Save settings and wait for the Pages publish to complete.

The static app is served from `docs/demo/`, so the public URL stays at `/demo/`. The root `docs/index.html` page is a lightweight landing page that points people to the demo and speaker views first.

The repository includes [docs/.nojekyll](docs/.nojekyll) so GitHub Pages serves the folder as plain static content without Jekyll processing.

The speaker page also includes a browser-side QR fallback. If the locally generated `qr.png` is missing, it renders a QR code for the default GitHub Pages demo URL instead.

### 2. Local Relay Mode

Run the Node server when you want QR discovery, SSE broadcasting, or local audience devices.

```bash
npm install
npm start
```

By default, a successful local server start:

- serves the app over local HTTPS using a self-signed certificate
- opens the speaker page in Google Chrome when available, then Microsoft Edge, then your default browser

The first time, Chrome or Edge may show a certificate warning. Accept the self-signed certificate for your LAN URL before starting captions.

If you want less friction than a self-signed certificate, see the self-hosting options below. The short version is:

- `self-signed`: easiest default, needs no public certificate authority, rough first-run trust UX
- `mkcert` or another local CA: smoother repeated local use on managed devices
- reverse proxy with a real certificate: best long-term option when you control a domain or managed edge

To disable automatic browser launch:

```bash
OPEN_BROWSER=0 npm start
```

Then open:

- Audience view: `https://YOUR_LOCAL_IP:8000/demo/`
- Speaker view: `https://YOUR_LOCAL_IP:8000/demo/speaker.html`

## Troubleshooting

- **Pages URL returns 404:** Confirm repository Pages settings are `Deploy from a branch`, branch `main`, folder `/docs`, and then wait for the next publish.
- **Browser speech recognition is not available:** Choose the downloaded AI model on the speaker page, or use Chrome or Edge.
- **Audience QR does not open the right page:** Verify it resolves to `/demo/` or `/demo/index.html`. Refresh the speaker page after changing publish mode or relay URL.
- **Relay updates fail from GitHub Pages:** If the page is HTTPS and the relay is `http://`, browsers usually block requests as mixed content. Use local server mode or an HTTPS relay.
- **No live audience text yet:** Static mode works without relay. Configure relay mode only when you need cross-device SSE updates.
- **I don't have internet at my event:** The local relay serves pages, QR codes, and captions without internet, and audience devices need only the local network. The default speech recognition may need a remote service, so choose an on-device engine and finish its download beforehand. Test with the internet disconnected before the event, and have another captioning option ready. See [What Runs Locally](#what-runs-locally).
- **Publishing fails with "accepts captions only from the computer it runs on":** Run the speaker page on the relay computer, or start the relay with `ALLOW_REMOTE_PUBLISH=1`. That setting lets anyone who can reach the relay publish captions and slides.
- **Venue Wi-Fi blocks device-to-device traffic:** Use Internet Sharing to create your own network, or run local relay mode (`npm start`) and share your laptop's IP.
- **Need setup help:** Start with `https://mgifford.github.io/AirScript/local-setup.html`, then use `https://mgifford.github.io/AirScript/mac-internet-sharing.html` if you specifically need Internet Sharing.

The local relay accepts cross-origin browser requests so a separately hosted static speaker page can post captions to it, provided browser security rules allow the origin/transport combination.

## Accessibility CI/CD

This repository now has layered accessibility automation in GitHub Actions:

- PR and main-branch gate: `.github/workflows/a11y-ci.yml`
  - Runs Lighthouse assertions from `.lighthouserc.json`.
  - Fails the workflow when accessibility drops below `1.00` or performance drops below `0.90`.
- Scheduled and manual deep scan: `.github/workflows/accessibility-scanner.yml`
  - Runs monthly on the 1st and can be triggered manually.
  - Uses `github/accessibility-scanner` to open trackable issues.

Run the same local check with:

```bash
npm run test:lighthouse
```

The CI gate currently scans:

- `/`
- `/demo/`
- `/demo/speaker.html`
- `/mac-internet-sharing.html`

### Required secret for scheduled scanner

The scheduled scanner needs a fine-grained PAT stored as `GH_TOKEN` because `GITHUB_TOKEN` is not sufficient for issue/PR creation by that action.

Recommended token permissions:

- `actions: write`
- `contents: write`
- `issues: write`
- `pull-requests: write`
- `metadata: read`

If contrast still feels weak in specific places, run the `Accessibility CI` workflow and inspect which route fails. That gives a concrete target before visual adjustments.

## Self-Hosting Options

If you want to avoid the harsh self-signed certificate experience, there are three realistic self-hosted paths:

1. Keep the current self-signed HTTPS default for ad hoc rooms. The certificate needs no internet access, but the first trust prompt is unavoidable.
2. Use a local certificate authority workflow such as `mkcert` for repeat local use on devices you manage. This improves trust UX without requiring a public host.
3. Put the relay behind a reverse proxy with a publicly trusted certificate when you have a real domain or managed network edge. This is the cleanest browser experience, but it is no longer a purely ad hoc offline setup.

There is a fourth option, plain HTTP on a LAN, but it is intentionally no longer the default because modern browser security rules make it brittle.

Detailed tradeoffs are documented in [HOW_IT_WORKS.md](./HOW_IT_WORKS.md).

## GitHub Pages Notes

- The default transcription engine is the browser's [Web Speech API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Speech_API)
- HTMX is still part of the design. It handles SSE-driven audience updates rather than microphone capture, because the Web Speech API itself must run in browser JavaScript.
- If the page is served over HTTPS, browsers usually block requests from that page to an `http://` relay. That matters when GitHub Pages tries to talk to an older local LAN relay such as `http://192.168.2.1:8000`, so the local relay now serves HTTPS with a self-signed certificate instead.
- For local audience broadcasting, the cleanest path is to use the local Express server directly for both the speaker and audience pages.
- For remote or third-party services, prefer an HTTPS relay endpoint that accepts `POST /update` and exposes `GET /stream`.

## Provider Adapters

The speaker app includes a small provider adapter layer with four built-in options:

- `web-speech`: capture and transcription via the browser's Web Speech API, which may send audio to a remote speech service
- `web-speech-local`: the same API with on-device processing required
- `local-whisper`: a downloaded Whisper model that runs in the browser
- `https-json`: browser speech capture plus a configurable HTTPS JSON endpoint for caption refinement or alternate generation

The HTTPS adapter uses this request shape:

```json
{
  "text": "captured speech transcript",
  "prompt": "optional instruction for cleanup or formatting",
  "source": "web-speech",
  "timestamp": "2026-03-28T23:00:00.000Z"
}
```

By default it expects a JSON response with a top-level `text` field. You can override that in the speaker UI with a dot-path such as `result.text` or `choices.0.message.content` if your service uses a different response shape.

## Relay Configuration

The speaker page supports two publish modes:

- `Local preview only`: captions are not published to a relay. This does not change where the browser processes speech
- `Relay`: posts caption JSON to a relay endpoint

Relay requests use this payload shape:

```json
{
  "text": "Hello world",
  "source": "web-speech",
  "timestamp": "2026-03-28T23:00:00.000Z"
}
```

If an API key is entered in the speaker UI, it is sent as `Authorization: Bearer <key>` and stored only for the current browser session.

## Network Setup

The local relay sends caption updates over your local network. Speech recognition is separate and may need internet access, depending on the engine you choose. See [What Runs Locally](#what-runs-locally).

### Simplest Setup: Local Relay Mode

If your venue has regular Wi-Fi (or any network where devices can see each other):

1. Run `npm install && npm start` on your laptop.
2. Find your laptop's IP: **System Settings** → **Wi-Fi** → **Details**, or run `ifconfig | grep inet` in Terminal.
3. Share the URL with audience, e.g., `https://192.168.1.100:8000/demo/`.
4. Audience joins your Wi-Fi and navigates to that URL.
5. Open speaker console on your laptop at `https://localhost:8000/demo/speaker.html`.
6. Start speaking. Caption text syncs in real time to all devices through the local relay.

### If Venue Wi-Fi Blocks Local Traffic: macOS Internet Sharing

Only use this if your network admin has blocked device-to-device communication:

1. Open **System Settings** → **General** → **Sharing**.
2. Select **Internet Sharing**.
3. Set **Share your connection from** to your active uplink (Wi-Fi, Ethernet, or cellular hotspot—you don't need internet visible to devices).
4. Set **To computers using** to **Wi-Fi**.
5. Turn **Internet Sharing** on and configure the network name/password.
6. Follow the same local relay steps as above (devices join your shared network instead).

Note: If you only have one Wi-Fi radio, macOS cannot share Wi-Fi to Wi-Fi. In that case, use the regular network (option 1) or get an Ethernet adapter for option 2.

For step-by-step help with both setups:

- `https://mgifford.github.io/AirScript/local-setup.html` (primary first step)
- `https://mgifford.github.io/AirScript/mac-internet-sharing.html` (Internet Sharing-specific)

## HTTP Endpoints

- `GET /stream`: SSE stream for caption and slide updates
- `POST /update`: broadcast caption text with `{ "text": "..." }`
- `POST /slides`: broadcast slide HTML with `{ "html": "<section>...</section>" }`
- `GET /status`: basic runtime status

`/update` and `/slides` accept requests only from the computer running the relay. Set `ALLOW_REMOTE_PUBLISH=1` to accept them from other devices; the relay has no login, so use that only on a network you trust. Behind a reverse proxy on the same computer, every request looks local, so restrict these two paths in the proxy.

The audience page cleans the HTML it receives. Scripts, forms, and inline styles are removed from slides, so each reader's colour and text settings stay in effect.

## Phase 3 Direction

The relay server already supports a separate `slide-change` SSE event. To integrate a markdown slide deck, render the current slide to HTML and POST it to `/slides` whenever the presenter advances.
