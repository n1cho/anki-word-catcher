// Anki Word Catcher — content script
// Ловит двойной клик, вырезает предложение, показывает popup и отправляет карточку в Anki.

(() => {
  const api = globalThis.browser ?? globalThis.chrome;

  const MAX_WORDS = 4;
  const MAX_LEN = 60;
  const MAX_SENTENCE = 400;
  const BLOCK_SELECTOR =
    "p,li,td,th,dd,dt,blockquote,h1,h2,h3,h4,h5,h6,figcaption,caption,article,section,div";

  let modifier = "none";
  let host = null;   // элемент-контейнер popup на странице
  let shadow = null; // закрытый Shadow DOM: стили сайта не ломают popup и наоборот
  let current = null;

  // ---------- Настройки ----------
  api.storage.local.get("settings").then((r) => {
    if (r.settings?.modifier) modifier = r.settings.modifier;
  });
  api.storage.onChanged.addListener((changes) => {
    if (changes.settings?.newValue?.modifier) modifier = changes.settings.newValue.modifier;
  });

  function modifierPressed(e) {
    switch (modifier) {
      case "alt": return e.altKey;
      case "ctrl": return e.ctrlKey || e.metaKey;
      case "shift": return e.shiftKey;
      default: return true;
    }
  }

  // ---------- Слово и предложение ----------
  function isEditable(el) {
    if (!el || el.nodeType !== 1) return false;
    return el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
  }

  function cleanWord(text) {
    return text.trim().replace(/^[\p{P}\p{S}\s]+|[\p{P}\p{S}\s]+$/gu, "");
  }

  function getSentence(range) {
    const startEl =
      range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
    const block = startEl?.closest(BLOCK_SELECTOR) || document.body;

    const pre = document.createRange();
    pre.selectNodeContents(block);
    pre.setEnd(range.startContainer, range.startOffset);
    const offset = pre.toString().length;
    const text = block.textContent || "";

    // Начало: после последнего . ! ? … перед словом. Конец: первый . ! ? … после слова.
    const before = text.slice(0, offset);
    const startMatch = before.match(/^[\s\S]*[.!?…]\s+/);
    let start = startMatch ? startMatch[0].length : 0;
    const endMatch = text.slice(offset).match(/[.!?…](?=\s|$)/);
    let end = endMatch ? offset + endMatch.index + 1 : text.length;

    // Слишком длинный фрагмент — обрезаем вокруг слова
    if (end - start > MAX_SENTENCE) {
      start = Math.max(start, offset - MAX_SENTENCE / 2);
      end = Math.min(end, offset + MAX_SENTENCE / 2);
    }
    return text.slice(start, end).replace(/\s+/g, " ").trim();
  }

  // ---------- Мини-хелпер для создания DOM (без innerHTML → нет XSS) ----------
  function el(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === "class") node.className = v;
      else if (k === "text") node.textContent = v;
      else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v);
    }
    for (const c of [].concat(children)) {
      if (c == null) continue;
      node.append(c instanceof Node ? c : document.createTextNode(c));
    }
    return node;
  }

  function highlighted(sentence, word) {
    const frag = document.createDocumentFragment();
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const parts = sentence.split(new RegExp(`(${escaped})`, "giu"));
    parts.forEach((p, i) => frag.append(i % 2 ? el("b", { text: p }) : p));
    return frag;
  }

  // ---------- Popup ----------
  const STYLES = `
    :host { all: initial; }
    .card {
      font: 14px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif;
      color: #1f2328; background: #fff;
      width: 340px; max-width: calc(100vw - 24px);
      border: 1px solid #d0d7de; border-radius: 10px;
      box-shadow: 0 8px 28px rgba(0,0,0,.18);
      padding: 12px; box-sizing: border-box;
      display: flex; flex-direction: column;
    }
    header, footer, .status, .hint { flex-shrink: 0; }
    .body {
      flex: 1 1 auto; min-height: 0; overflow-y: auto;
      margin: 0 -6px; padding: 0 6px 2px; overscroll-behavior: contain;
    }
    .status:empty { display: none; }
    header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; }
    .lang { font-size: 12px; color: #57606a; text-transform: uppercase; letter-spacing: .04em; }
    .x { border: 0; background: none; font-size: 16px; cursor: pointer; color: #57606a; padding: 2px 6px; }
    .x:hover { color: #1f2328; }
    label { display: block; font-size: 12px; color: #57606a; margin: 6px 0 2px; }
    input {
      width: 100%; box-sizing: border-box; font: inherit; color: inherit;
      padding: 6px 8px; border: 1px solid #d0d7de; border-radius: 6px; background: #f6f8fa;
    }
    input:focus { outline: 2px solid #1f6feb55; border-color: #1f6feb; background: #fff; }
    .word-input { font-size: 17px; font-weight: 600; }
    .alts { margin-top: 6px; display: flex; flex-wrap: wrap; gap: 4px; }
    .pos { font-size: 11px; color: #57606a; width: 100%; margin-top: 4px; }
    .chip {
      font: inherit; font-size: 12px; border: 1px solid #d0d7de; background: #f6f8fa;
      border-radius: 999px; padding: 2px 8px; cursor: pointer; color: #1f2328;
    }
    .chip:hover { background: #ddf4ff; border-color: #54aeff; }
    .sentence { margin-top: 10px; padding: 8px; background: #f6f8fa; border-radius: 6px; font-size: 13px; }
    .sentence b { background: #fff8c5; font-weight: 600; }
    .sentence-tr { margin-top: 4px; font-size: 13px; color: #57606a; font-style: italic; }
    footer { display: flex; justify-content: space-between; align-items: center; margin-top: 10px; gap: 8px; padding-top: 8px; border-top: 1px solid #eaeef2; }
    .deck { font-size: 12px; color: #57606a; display: flex; align-items: center; gap: 6px; min-width: 0; }
    select {
      font: inherit; font-size: 13px; color: #1f2328; background: #f6f8fa;
      border: 1px solid #d0d7de; border-radius: 6px; padding: 3px 6px; cursor: pointer;
      text-transform: none; letter-spacing: normal;
    }
    select:focus { outline: 2px solid #1f6feb55; border-color: #1f6feb; }
    .deck-select { max-width: 170px; }
    .add {
      font: inherit; font-weight: 600; border: 0; border-radius: 6px; padding: 7px 12px;
      background: #1f6feb; color: #fff; cursor: pointer; white-space: nowrap;
    }
    .add:hover { background: #1a5fd0; }
    .add:disabled { background: #8c959f; cursor: default; }
    .status { margin-top: 8px; font-size: 13px; }
    .status.ok { color: #1a7f37; }
    .status.err { color: #cf222e; }
    .loading { color: #57606a; padding: 6px 0; }
    .hint { font-size: 11px; color: #8c959f; margin-top: 6px; }
  `;

  function ensureHost() {
    if (host) return;
    host = document.createElement("div");
    host.style.cssText = "position:absolute;z-index:2147483647;top:0;left:0;";
    shadow = host.attachShadow({ mode: "closed" });
    shadow.append(el("style", { text: STYLES }));
    shadow.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closePopup();
      if (e.key === "Enter" && e.target?.tagName !== "SELECT") { e.preventDefault(); current?.submit(); }
      e.stopPropagation(); // не отдаём горячие клавиши сайту
    });
  }

  const MARGIN = 12; // отступ от краёв экрана
  const GAP = 8;     // отступ от слова
  let anchorRect = null;

  function position(rect) {
    anchorRect = rect;
  }

  // Размещаем окно после отрисовки, когда известна его высота:
  // снизу от слова, если помещается; иначе — там, где больше места (сверху/снизу),
  // а высоту ограничиваем, чтобы кнопка «В Anki» всегда была на экране.
  function place() {
    const card = shadow.querySelector(".card");
    if (!card || !anchorRect) return;
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    const width = Math.min(340, vw - 2 * MARGIN);

    let left = Math.min(anchorRect.left, vw - width - MARGIN);
    left = Math.max(left, MARGIN);

    const spaceBelow = vh - anchorRect.bottom - GAP - MARGIN;
    const spaceAbove = anchorRect.top - GAP - MARGIN;
    card.style.maxHeight = "";
    const natural = card.offsetHeight;

    let top;
    if (natural <= spaceBelow || spaceBelow >= spaceAbove) {
      card.style.maxHeight = `${Math.max(spaceBelow, 220)}px`;
      top = anchorRect.bottom + GAP;
    } else {
      const h = Math.min(natural, spaceAbove);
      card.style.maxHeight = `${h}px`;
      top = anchorRect.top - GAP - h;
    }
    host.style.left = `${left + window.scrollX}px`;
    host.style.top = `${Math.max(top, MARGIN) + window.scrollY}px`;
  }

  function render(node) {
    shadow.querySelector(".card")?.remove();
    shadow.append(node);
    if (!host.isConnected) document.documentElement.append(host);
    place();
  }

  function closePopup() {
    host?.remove();
    current = null;
  }

  const TARGET_LANGS = [
    ["uk", "Українська"], ["ru", "Русский"], ["en", "English"],
    ["cs", "Čeština"], ["de", "Deutsch"], ["pl", "Polski"]
  ];

  function closeBtn() {
    return el("button", { class: "x", title: "Закрыть (Esc)", onclick: closePopup, text: "✕" });
  }

  function renderLoading(word) {
    render(el("div", { class: "card" }, [
      el("header", {}, [el("span", { class: "lang", text: "Перевод…" }), closeBtn()]),
      el("div", { class: "loading", text: `«${word}» — ищу перевод…` })
    ]));
  }

  function renderError(message) {
    render(el("div", { class: "card" }, [
      el("header", {}, [el("span", { class: "lang", text: "Ошибка" }), closeBtn()]),
      el("div", { class: "status err", text: message || "Неизвестная ошибка" })
    ]));
  }

  async function openPopup(rect, word, sentence) {
    ensureHost();
    position(rect);
    const state = { word, sentence, editedWord: word, decks: [] };
    current = state;
    renderLoading(word);

    // Перевод и список колод — параллельно
    const [res, decksRes] = await Promise.all([
      api.runtime.sendMessage({ type: "lookup", word, sentence }),
      api.runtime.sendMessage({ type: "getDecks" })
    ]);
    if (current !== state) return; // пользователь уже кликнул на другое слово
    state.decks = decksRes?.ok ? [...decksRes.data].sort((a, b) => a.localeCompare(b)) : [];
    if (!res?.ok) return renderError(res?.error);
    renderResult(res.data);
  }

  async function changeLanguage(targetLang) {
    const state = current;
    if (!state) return;
    api.runtime.sendMessage({ type: "saveChoice", patch: { targetLang } }); // запомнить на следующий раз
    renderLoading(state.editedWord);
    const res = await api.runtime.sendMessage({
      type: "lookup", word: state.editedWord, sentence: state.sentence, targetLang
    });
    if (current !== state) return;
    if (!res?.ok) return renderError(res?.error);
    renderResult(res.data);
  }

  function renderResult(data) {
    const state = current;
    const { word, sentence } = state;
    const wordInput = el("input", { class: "word-input", value: state.editedWord, spellcheck: "false" });
    wordInput.addEventListener("input", () => { state.editedWord = wordInput.value.trim() || word; });
    const trInput = el("input", { value: data.translation || "" });
    const status = el("div", { class: "status" });
    const addBtn = el("button", { class: "add", text: "В Anki ⏎" });

    // Выбор языка перевода
    const langSelect = el("select", { class: "lang-select", title: "Язык перевода" },
      TARGET_LANGS.map(([code, name]) => el("option", { value: code, text: name })));
    if (!TARGET_LANGS.some(([c]) => c === data.targetLang)) {
      langSelect.append(el("option", { value: data.targetLang, text: data.targetLang.toUpperCase() }));
    }
    langSelect.value = data.targetLang;
    langSelect.addEventListener("change", () => changeLanguage(langSelect.value));

    // Выбор колоды
    const deckNames = [...new Set([data.deckName, ...state.decks])].filter(Boolean);
    const deckSelect = el("select", { class: "deck-select", title: "Колода" },
      deckNames.map((d) => el("option", { value: d, text: d })));
    deckSelect.value = data.deckName;
    deckSelect.addEventListener("change", () =>
      api.runtime.sendMessage({ type: "saveChoice", patch: { deckName: deckSelect.value } }));

    const alts = el("div", { class: "alts" });
    for (const group of data.alternatives || []) {
      if (group.pos) alts.append(el("div", { class: "pos", text: group.pos }));
      for (const term of group.terms) {
        alts.append(el("button", {
          class: "chip", text: term,
          onclick: () => {
            const cur = trInput.value.trim();
            const items = cur ? cur.split(/\s*,\s*/) : [];
            if (!items.includes(term)) trInput.value = [...items, term].join(", ");
            trInput.focus();
          }
        }));
      }
    }

    const from = (data.detectedLang || "?").toUpperCase();

    async function submit() {
      if (addBtn.disabled) return;
      addBtn.disabled = true;
      status.className = "status";
      status.textContent = "Добавляю…";
      const res = await api.runtime.sendMessage({
        type: "addNote",
        card: {
          word: wordInput.value.trim(),
          originalWord: word,
          translation: trInput.value.trim(),
          sentence,
          sentenceTranslation: data.sentenceTranslation || "",
          deckName: deckSelect.value,
          url: location.href,
          title: document.title
        }
      });
      if (res?.ok) {
        status.className = "status ok";
        status.textContent = `✓ Добавлено в «${res.data.deckName}»`;
        setTimeout(closePopup, 1200);
      } else {
        status.className = "status err";
        status.textContent = res?.error || "Ошибка";
        addBtn.disabled = false;
      }
    }
    addBtn.addEventListener("click", submit);
    current.submit = submit;

    render(el("div", { class: "card" }, [
      el("header", {}, [
        el("span", { class: "lang" }, [`${from} → `, langSelect]),
        closeBtn()
      ]),
      // Прокручиваемая середина — шапка и кнопка всегда остаются видны
      el("div", { class: "body" }, [
        el("label", { text: "Слово (можно исправить на начальную форму)" }),
        wordInput,
        el("label", { text: "Перевод" }),
        trInput,
        alts.childNodes.length ? alts : null,
        sentence && sentence !== word ? el("div", { class: "sentence" }, highlighted(sentence, word)) : null,
        data.sentenceTranslation ? el("div", { class: "sentence-tr", text: data.sentenceTranslation }) : null
      ]),
      el("footer", {}, [el("span", { class: "deck" }, ["Колода ", deckSelect]), addBtn]),
      status,
      el("div", { class: "hint", text: "Enter — добавить · Esc — закрыть" })
    ]));
    trInput.focus({ preventScroll: true });
    trInput.select();
  }

  // ---------- События страницы ----------
  document.addEventListener("dblclick", (e) => {
    if (!e.isTrusted) return; // игнорируем клики, сымитированные скриптами сайта
    if (host && e.composedPath().includes(host)) return;
    if (!modifierPressed(e) || isEditable(e.target)) return;

    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const word = cleanWord(sel.toString());
    if (!word || word.length > MAX_LEN || word.split(/\s+/).length > MAX_WORDS) return;
    if (!/\p{L}/u.test(word)) return; // только если есть буквы (не числа/символы)

    const range = sel.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    let sentence = "";
    try { sentence = getSentence(range); } catch { /* необычная разметка — без предложения */ }
    openPopup(rect, word, sentence);
  });

  document.addEventListener("mousedown", (e) => {
    if (host?.isConnected && !e.composedPath().includes(host)) closePopup();
  }, true);

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && host?.isConnected) closePopup();
  });
})();
