// Anki Word Catcher — background script
// Отвечает за: перевод (Google / DeepL), общение с AnkiConnect, настройки.

const api = globalThis.browser ?? globalThis.chrome ?? null; // null — при запуске тестов в Node

const DEFAULT_SETTINGS = {
  provider: "google",          // "google" (без ключа) | "deepl" (нужен ключ)
  deeplKey: "",
  sourceLang: "cs",            // "auto" | "cs" | "en" | ...
  targetLang: "uk",            // "uk" | "ru" | "en" | ...
  translateSentence: true,
  modifier: "none",            // "none" | "alt" | "ctrl" | "shift"
  ankiUrl: "http://127.0.0.1:8765",
  ankiKey: "",
  deckName: "Čeština",
  modelName: "Basic",
  frontField: "Front",
  backField: "Back",
  tags: "word-catcher"
};

// ---------- Сеть ----------

const TIMEOUT_MS = 12000;

async function fetchWithTimeout(url, options = {}, ms = TIMEOUT_MS) {
  try {
    return await fetch(url, { ...options, signal: AbortSignal.timeout(ms) });
  } catch (e) {
    if (e?.name === "TimeoutError" || e?.name === "AbortError") {
      throw new Error("Сервер не ответил вовремя. Попробуйте ещё раз.");
    }
    throw e;
  }
}

// ---------- Настройки ----------

async function getSettings() {
  const { settings } = await api.storage.local.get("settings");
  return { ...DEFAULT_SETTINGS, ...(settings || {}) };
}

// ---------- Перевод: Google (неофициальный endpoint, без ключа) ----------

async function googleTranslate(text, sl, tl, withDict = false) {
  const params = new URLSearchParams({ client: "gtx", sl, tl, q: text });
  let url = `https://translate.googleapis.com/translate_a/single?${params}&dt=t`;
  if (withDict) url += "&dt=bd";
  const res = await fetchWithTimeout(url);
  if (!res.ok) throw new Error(`Google Translate: HTTP ${res.status}`);
  return parseGoogleResponse(await res.json());
}

function parseGoogleResponse(data) {
  const translation = (data?.[0] || [])
    .map((seg) => seg?.[0] ?? "")
    .join("")
    .trim();
  // data[1] — словарные варианты: [[часть речи, [варианты...], ...], ...]
  const alternatives = (Array.isArray(data?.[1]) ? data[1] : [])
    .map((entry) => ({
      pos: entry?.[0] || "",
      terms: Array.isArray(entry?.[1]) ? entry[1].slice(0, 6) : []
    }))
    .filter((a) => a.terms.length);
  const detectedLang = typeof data?.[2] === "string" ? data[2] : null;
  return { translation, alternatives, detectedLang };
}

// ---------- Перевод: DeepL API ----------

function toDeeplLang(code, isTarget) {
  const c = code.toLowerCase();
  if (isTarget && c === "en") return "EN-GB";
  if (isTarget && c === "pt") return "PT-PT";
  return c.toUpperCase();
}

async function deeplTranslate(texts, sl, tl, key, context) {
  if (!key) throw new Error("Не указан ключ DeepL (Настройки → Перевод).");
  const host = key.trim().endsWith(":fx") ? "api-free.deepl.com" : "api.deepl.com";
  const body = { text: texts, target_lang: toDeeplLang(tl, true) };
  if (sl && sl !== "auto") body.source_lang = toDeeplLang(sl, false);
  if (context) body.context = context; // контекст не тарифицируется и улучшает перевод слова
  const res = await fetchWithTimeout(`https://${host}/v2/translate`, {
    method: "POST",
    headers: {
      "Authorization": `DeepL-Auth-Key ${key.trim()}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  });
  if (res.status === 403) throw new Error("DeepL: неверный ключ.");
  if (res.status === 456) throw new Error("DeepL: закончился лимит символов.");
  if (!res.ok) throw new Error(`DeepL: HTTP ${res.status}`);
  const data = await res.json();
  return {
    texts: data.translations.map((t) => t.text),
    detectedLang: data.translations[0]?.detected_source_language?.toLowerCase() || null
  };
}

// ---------- Поиск слова ----------

const MAX_WORD = 100;
const MAX_SENTENCE = 600;
const LANG_RE = /^[a-z]{2,3}(-[a-z]{2,4})?$/i;

async function lookup({ word, sentence, targetLang }) {
  if (typeof word !== "string" || !word.trim() || word.length > MAX_WORD) {
    throw new Error("Некорректное слово.");
  }
  sentence = typeof sentence === "string" ? sentence.slice(0, MAX_SENTENCE) : "";
  if (targetLang && !LANG_RE.test(targetLang)) targetLang = undefined;
  const s = await getSettings();
  const tl = targetLang || s.targetLang; // язык можно сменить прямо в popup
  const wantSentence = s.translateSentence && sentence && sentence !== word;

  if (s.provider === "deepl") {
    const texts = wantSentence ? [word, sentence] : [word];
    const r = await deeplTranslate(texts, s.sourceLang, tl, s.deeplKey, sentence);
    return {
      translation: r.texts[0],
      sentenceTranslation: wantSentence ? r.texts[1] : "",
      alternatives: [],
      detectedLang: r.detectedLang,
      targetLang: tl,
      deckName: s.deckName
    };
  }

  // Google: слово (со словарём) и предложение — параллельно
  const [w, sent] = await Promise.all([
    googleTranslate(word, s.sourceLang, tl, true),
    wantSentence ? googleTranslate(sentence, s.sourceLang, tl) : null
  ]);
  return {
    translation: w.translation,
    sentenceTranslation: sent?.translation || "",
    alternatives: w.alternatives,
    detectedLang: w.detectedLang,
    targetLang: tl,
    deckName: s.deckName
  };
}

// ---------- AnkiConnect ----------

async function anki(action, params = {}, settingsOverride) {
  const s = settingsOverride || (await getSettings());
  const payload = { action, version: 6, params };
  if (s.ankiKey) payload.key = s.ankiKey;
  let res;
  try {
    // requestPermission ждёт, пока пользователь нажмёт кнопку в Anki, — даём больше времени
    res = await fetchWithTimeout(s.ankiUrl, { method: "POST", body: JSON.stringify(payload) },
      action === "requestPermission" ? 60000 : TIMEOUT_MS);
  } catch (e) {
    if (/вовремя/.test(e.message)) throw new Error("Anki не ответил вовремя.");
    throw new Error("Нет связи с Anki. Запустите Anki и проверьте, что установлен AnkiConnect.");
  }
  if (res.status === 403) {
    throw new Error("AnkiConnect отклонил запрос. Нажмите «Проверить подключение» в настройках и разрешите доступ в окне Anki.");
  }
  const data = await res.json();
  if (data.error) throw new Error(`Anki: ${data.error}`);
  return data.result;
}

function escapeHtml(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function highlight(sentence, word) {
  const safe = escapeHtml(sentence);
  if (!word) return safe;
  const re = new RegExp(`(${escapeRegExp(escapeHtml(word))})`, "giu");
  return safe.replace(re, "<b>$1</b>");
}

function safeUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : "";
  } catch {
    return "";
  }
}

function buildFields({ word, translation, sentence, originalWord, sentenceTranslation, url, title }) {
  url = safeUrl(url);
  // Лицо: только слово. Оборот: перевод, пример, перевод примера, источник.
  const front = `<div class="awc-word">${escapeHtml(word)}</div>`;
  const back =
    `<div class="awc-translation" style="font-size:1.15em"><b>${escapeHtml(translation)}</b></div>` +
    (sentence
      ? `<div class="awc-sentence" style="margin-top:14px">${highlight(sentence, originalWord || word)}</div>`
      : "") +
    (sentenceTranslation
      ? `<div class="awc-sentence-tr" style="margin-top:4px;opacity:.75"><i>${escapeHtml(sentenceTranslation)}</i></div>`
      : "") +
    (url
      ? `<div class="awc-source" style="margin-top:12px;font-size:.65em;opacity:.6"><a href="${escapeHtml(url)}">${escapeHtml(title || url)}</a></div>`
      : "");
  return { front, back };
}

async function addNote(card) {
  const s = await getSettings();
  if (!card.word?.trim() || !card.translation?.trim()) {
    throw new Error("Поля «Слово» и «Перевод» не должны быть пустыми.");
  }
  const deckName = card.deckName?.trim() || s.deckName; // колоду можно выбрать в popup
  await anki("createDeck", { deck: deckName }, s); // если колода уже есть — ничего не происходит
  const { front, back } = buildFields(card);
  const tags = s.tags.split(/[\s,]+/).filter(Boolean);
  try {
    const noteId = await anki("addNote", {
      note: {
        deckName,
        modelName: s.modelName,
        fields: { [s.frontField]: front, [s.backField]: back },
        tags,
        options: { allowDuplicate: false, duplicateScope: "deck" }
      }
    }, s);
    return { noteId, deckName };
  } catch (e) {
    if (/duplicate/i.test(e.message)) throw new Error("Такая карточка уже есть в колоде.");
    throw e;
  }
}

async function checkAnki(settingsOverride) {
  const s = settingsOverride ? { ...DEFAULT_SETTINGS, ...settingsOverride } : await getSettings();
  // requestPermission: при первом обращении Anki покажет окно «разрешить доступ?»
  const perm = await anki("requestPermission", {}, s);
  if (perm.permission !== "granted") {
    throw new Error("Доступ к AnkiConnect не разрешён.");
  }
  const version = await anki("version", {}, s);
  return { version };
}

// ---------- Сообщения от content script и страницы настроек ----------

const handlers = {
  lookup: (msg) => lookup(msg),
  addNote: (msg) => addNote(msg.card),
  checkAnki: (msg) => checkAnki(msg.settings),
  getDecks: (msg) => anki("deckNames", {}, msg.settings && { ...DEFAULT_SETTINGS, ...msg.settings }),
  getModels: (msg) => anki("modelNames", {}, msg.settings && { ...DEFAULT_SETTINGS, ...msg.settings }),
  getFields: (msg) => anki("modelFieldNames", { modelName: msg.modelName }, msg.settings && { ...DEFAULT_SETTINGS, ...msg.settings }),
  getDefaults: () => DEFAULT_SETTINGS,
  saveChoice: (msg) => saveChoice(msg.patch)
};

// Запоминаем последний выбор из popup (язык перевода, колода)
async function saveChoice(patch = {}) {
  const allowed = ["targetLang", "deckName"];
  const clean = Object.fromEntries(
    Object.entries(patch).filter(([k, v]) => allowed.includes(k) && typeof v === "string" && v.trim())
  );
  const current = await getSettings();
  await api.storage.local.set({ settings: { ...current, ...clean } });
  return true;
}

// Сообщения, которые разрешены только страницам самого расширения (настройки),
// но не content script'у, работающему внутри чужих сайтов.
const EXTENSION_PAGE_ONLY = new Set(["checkAnki", "getModels", "getFields", "getDefaults"]);

if (api) {
  api.runtime.onMessage.addListener((msg, sender) => {
    if (sender?.id !== api.runtime.id) return undefined;
    const handler = handlers[msg?.type];
    if (!handler) return undefined;
    const fromExtensionPage = !!sender.url?.startsWith(api.runtime.getURL(""));
    if (!fromExtensionPage) {
      if (EXTENSION_PAGE_ONLY.has(msg.type)) {
        return Promise.resolve({ ok: false, error: "Недоступно со страницы сайта." });
      }
      // Сайты не могут подменять адрес Anki или другие настройки
      msg = { ...msg, settings: undefined };
    }
    return Promise.resolve()
      .then(() => handler(msg))
      .then((data) => ({ ok: true, data }))
      .catch((err) => ({ ok: false, error: err?.message || String(err) }));
  });

  api.action.onClicked.addListener(() => api.runtime.openOptionsPage());
}

// Экспорт для тестов в Node (в браузере игнорируется)
if (typeof module !== "undefined") {
  module.exports = { parseGoogleResponse, buildFields, highlight, toDeeplLang, safeUrl, escapeHtml };
}
