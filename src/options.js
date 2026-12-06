// Anki Word Catcher — страница настроек

const api = globalThis.browser ?? globalThis.chrome;
const $ = (id) => document.getElementById(id);

// Страница открыта как обычный файл (file://), а не изнутри расширения
if (!api?.runtime?.id) {
  document.querySelector("main").insertAdjacentHTML(
    "afterbegin",
    `<p class="err" style="border:1px solid;padding:10px;border-radius:8px">
      Эта страница открыта как обычный файл, поэтому не работает.<br>
      Откройте настройки так: <b>about:addons</b> → Anki Word Catcher → «…» → <b>Настройки</b>,
      или через значок расширения (меню-пазл на панели Firefox).
    </p>`
  );
  throw new Error("Not running as an extension page");
}

const TEXT_FIELDS = ["deeplKey", "ankiUrl", "ankiKey", "deckName", "tags"];
const SELECT_FIELDS = ["sourceLang", "targetLang", "modifier"];
const ANKI_SELECTS = ["modelName", "frontField", "backField"];

let defaults = {};

async function send(type, extra = {}) {
  const res = await api.runtime.sendMessage({ type, ...extra });
  if (!res?.ok) throw new Error(res?.error || "Ошибка");
  return res.data;
}

function setStatus(id, text, cls = "") {
  const node = $(id);
  node.textContent = text;
  node.className = `inline-status ${cls}`;
}

function fillSelect(select, values, selected) {
  select.replaceChildren(
    ...[...new Set([selected, ...values].filter(Boolean))].map((v) => {
      const o = document.createElement("option");
      o.value = v;
      o.textContent = v;
      return o;
    })
  );
  select.value = selected;
}

function readForm() {
  const s = {};
  for (const id of [...TEXT_FIELDS, ...SELECT_FIELDS, ...ANKI_SELECTS]) s[id] = $(id).value.trim();
  s.provider = document.querySelector("input[name=provider]:checked")?.value || "google";
  s.translateSentence = $("translateSentence").checked;
  return s;
}

function toggleDeepl() {
  const isDeepl = document.querySelector("input[name=provider]:checked")?.value === "deepl";
  $("deepl-row").classList.toggle("hidden", !isDeepl);
}

async function load() {
  defaults = await send("getDefaults");
  const { settings } = await api.storage.local.get("settings");
  const s = { ...defaults, ...(settings || {}) };

  for (const id of [...TEXT_FIELDS, ...SELECT_FIELDS]) $(id).value = s[id];
  for (const id of ANKI_SELECTS) fillSelect($(id), [], s[id]);
  document.querySelector(`input[name=provider][value=${s.provider}]`).checked = true;
  $("translateSentence").checked = s.translateSentence;
  toggleDeepl();

  // Пытаемся тихо подтянуть колоды и типы записей, если Anki уже запущен
  loadAnkiLists(s, true);
}

async function loadAnkiLists(s, silent = false) {
  try {
    const [decks, models] = await Promise.all([
      send("getDecks", { settings: s }),
      send("getModels", { settings: s })
    ]);
    $("decks").replaceChildren(...decks.map((d) => Object.assign(document.createElement("option"), { value: d })));
    fillSelect($("modelName"), models, s.modelName);
    await loadFields(s);
  } catch (e) {
    if (!silent) throw e;
  }
}

async function loadFields(s) {
  const fields = await send("getFields", { modelName: $("modelName").value, settings: s });
  const front = fields.includes(s.frontField) ? s.frontField : fields[0];
  const back = fields.includes(s.backField) ? s.backField : fields[1] || fields[0];
  fillSelect($("frontField"), fields, front);
  fillSelect($("backField"), fields, back);
}

$("check").addEventListener("click", async () => {
  setStatus("check-status", "Проверяю… (если в Anki появится окно — нажмите «Yes»)");
  try {
    const s = readForm();
    const { version } = await send("checkAnki", { settings: s });
    await loadAnkiLists(s);
    setStatus("check-status", `✓ Подключено (AnkiConnect v${version})`, "ok");
  } catch (e) {
    setStatus("check-status", e.message, "err");
  }
});

$("modelName").addEventListener("change", () => loadFields(readForm()).catch(() => {}));
document.querySelectorAll("input[name=provider]").forEach((r) => r.addEventListener("change", toggleDeepl));

$("save").addEventListener("click", async () => {
  const s = readForm();
  if (s.provider === "deepl" && !s.deeplKey) {
    setStatus("save-status", "Для DeepL нужен ключ.", "err");
    return;
  }
  if (s.frontField && s.frontField === s.backField) {
    setStatus("save-status", "Поля «лицо» и «оборот» должны быть разными.", "err");
    return;
  }
  await api.storage.local.set({ settings: s });
  setStatus("save-status", "✓ Сохранено", "ok");
  setTimeout(() => setStatus("save-status", ""), 2000);
});

load().catch((e) => setStatus("save-status", e.message, "err"));
