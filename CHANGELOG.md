# Changelog

## [1.0.0] — 2026-12-06

First stable release.

### Features
- Double-click a word → popup with translation, dictionary variants and context sentence
- Google Translate (no key) and DeepL API providers
- Target language and deck selectable inside the popup (last choice remembered)
- Editable word field (save the base form instead of an inflected one)
- Card layout: front — word; back — translation, example sentence, its translation, source link
- Settings page: languages, AnkiConnect address/key, deck, note type, field mapping, tags, trigger modifier
- Popup always fits the viewport (opens above the word when needed, scrollable body)

### Security
- Popup built with DOM APIs in a closed Shadow DOM (no `innerHTML`)
- HTML-escaped card content, `http(s)`-only source links
- Synthetic page clicks ignored; sensitive messages accepted only from extension pages
- Network timeouts and input length limits

### Development
- Unit tests (Node test runner), Mozilla `web-ext lint`, GitHub Actions CI
