# Anki Word Catcher

![CI](../../actions/workflows/ci.yml/badge.svg)

A Firefox extension for language learners: **double-click any word on a web page → get a translation → save it as an Anki flashcard** in one keystroke. Works with any language pair (built for Czech → Ukrainian / Russian).

<!-- Add a screenshot or GIF: docs/demo.gif -->
<!-- ![Demo](docs/demo.gif) -->

## Features

- **Double-click lookup** with a popup right next to the word
- **Change the target language and the deck inside the popup**; the last choice is remembered
- **Context sentence** is captured automatically and translated
- **Dictionary variants** grouped by part of speech (Google); click a variant to add it
- **Editable word field**: fix an inflected form to its base form before saving (*nevyvíjí → vyvíjet*)
- **Clean card layout**
  - front: the word only
  - back: translation, example sentence (word highlighted), its translation, source link
- Duplicate protection, automatic deck creation, any note type and field mapping
- Optional trigger modifier (Alt / Ctrl / Shift + double-click)
- Popup is isolated in a closed **Shadow DOM**, so page styles cannot break it, and it always fits the viewport

## How it works

```
content.js  ──(word + sentence)──▶  background.js ──▶ Google Translate / DeepL API
   popup    ◀──(translation)───────                ──▶ AnkiConnect (localhost:8765) ──▶ Anki
```

| File | Role |
|---|---|
| `src/manifest.json` | Manifest V3, Firefox 128+ |
| `src/content.js` | Double-click handling, sentence extraction, popup UI |
| `src/background.js` | Translation providers, AnkiConnect client, message routing |
| `src/options.*` | Settings page |
| `tests/` | Unit tests (Node built-in test runner) |

## Installation

1. **Anki:** Tools → Add-ons → Get Add-ons → code `2055492159` ([AnkiConnect](https://ankiweb.net/shared/info/2055492159)) → restart Anki.
2. **Firefox:** open `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on…** → select `src/manifest.json`.
3. Open the extension settings (about:addons → Anki Word Catcher → Options) → **Check connection** → click **Yes** in the Anki dialog.

> A temporary add-on is removed when Firefox restarts. For permanent use, sign it on addons.mozilla.org (it can be unlisted).

## Translation providers

| Provider | API key | Cost | Notes |
|---|---|---|---|
| Google Translate | not needed | free | unofficial public endpoint; may be rate-limited or change without notice |
| DeepL API | required | free tier available | the key is stored only in the browser's local extension storage |

## Privacy & security

- **No analytics, no tracking, no third-party libraries.**
- The selected word and its sentence are sent **only** to the translation provider you choose.
- The card (word, translation, sentence, page URL and title) is sent **only** to your local Anki via AnkiConnect (`127.0.0.1:8765`).
- The popup is built with DOM APIs and `textContent`, never `innerHTML`, so page content cannot inject code into it.
- All values put into Anki cards are HTML-escaped; source links are limited to `http(s)`.
- Synthetic (script-generated) double-clicks from web pages are ignored.
- Web pages cannot change the Anki address or other settings: sensitive messages are accepted only from the extension's own pages.
- Network requests have timeouts.

## Development

```bash
npm install
npm test        # unit tests
npm run lint    # Mozilla web-ext lint (AMO validation)
npm start       # run Firefox with the extension loaded
npm run build   # build a .zip for addons.mozilla.org
```

## Roadmap

- [ ] Base form and grammar via an LLM API (e.g. Claude Haiku)
- [ ] Pronunciation audio (TTS)
- [ ] Custom Anki note type with a styled template
- [ ] Firefox for Android (AnkiDroid + AnkiConnect Android)
- [ ] UI localization (en / uk / ru)
- [ ] Publish on addons.mozilla.org

## License

[MIT](LICENSE)
