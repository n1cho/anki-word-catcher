// Unit-тесты чистых функций background.js (запуск: npm test)
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  parseGoogleResponse, buildFields, highlight, toDeeplLang, safeUrl, escapeHtml
} = require("../src/background.js");

test("parseGoogleResponse: перевод, словарь и язык", () => {
  const data = [
    [["не розробляє", "nevyvíjí", null, null, 10]],
    [["дієслово", ["розвивати", "розробляти", "виробляти"], [], "vyvíjet", 1]],
    "cs"
  ];
  const r = parseGoogleResponse(data);
  assert.equal(r.translation, "не розробляє");
  assert.equal(r.detectedLang, "cs");
  assert.deepEqual(r.alternatives, [{ pos: "дієслово", terms: ["розвивати", "розробляти", "виробляти"] }]);
});

test("parseGoogleResponse: склеивает сегменты, нет словаря", () => {
  const r = parseGoogleResponse([[["Перше речення. ", "a"], ["Друге.", "b"]], null, "cs"]);
  assert.equal(r.translation, "Перше речення. Друге.");
  assert.deepEqual(r.alternatives, []);
});

test("parseGoogleResponse: не падает на мусоре", () => {
  assert.deepEqual(parseGoogleResponse(null), { translation: "", alternatives: [], detectedLang: null });
  assert.deepEqual(parseGoogleResponse({}), { translation: "", alternatives: [], detectedLang: null });
});

test("escapeHtml экранирует опасные символы", () => {
  assert.equal(escapeHtml(`<img src=x onerror="alert(1)">&`), "&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&amp;");
});

test("highlight выделяет слово без учёта регистра и экранирует HTML", () => {
  assert.equal(highlight("Nevyvíjí <b>nic</b>, nevyvíjí.", "nevyvíjí"),
    "<b>Nevyvíjí</b> &lt;b&gt;nic&lt;/b&gt;, <b>nevyvíjí</b>.");
});

test("highlight: спецсимволы regex в слове не ломают поиск", () => {
  assert.equal(highlight("C++ is (fun)", "C++"), "<b>C++</b> is (fun)");
});

test("safeUrl пропускает только http(s)", () => {
  assert.equal(safeUrl("https://example.cz/a?b=1"), "https://example.cz/a?b=1");
  assert.equal(safeUrl("javascript:alert(1)"), "");
  assert.equal(safeUrl("data:text/html,x"), "");
  assert.equal(safeUrl("не ссылка"), "");
});

test("buildFields: лицо — только слово; оборот — перевод, пример, источник", () => {
  const { front, back } = buildFields({
    word: "vyvíjet",
    originalWord: "nevyvíjí",
    translation: "розвивати",
    sentence: "Firma nový produkt nevyvíjí.",
    sentenceTranslation: "Фірма не розробляє новий продукт.",
    url: "https://x.cz/?a=1&b=2",
    title: "X"
  });
  assert.equal(front, '<div class="awc-word">vyvíjet</div>');
  assert.match(back, /<b>розвивати<\/b>/);
  assert.match(back, /<b>nevyvíjí<\/b>/);
  assert.match(back, /Фірма не розробляє/);
  assert.match(back, /href="https:\/\/x\.cz\/\?a=1&amp;b=2"/);
});

test("buildFields: опасная ссылка не попадает в карточку", () => {
  const { back } = buildFields({ word: "a", translation: "b", url: "javascript:alert(1)" });
  assert.doesNotMatch(back, /javascript:/);
  assert.doesNotMatch(back, /href=/);
});

test("toDeeplLang: коды языков DeepL", () => {
  assert.equal(toDeeplLang("en", true), "EN-GB");
  assert.equal(toDeeplLang("pt", true), "PT-PT");
  assert.equal(toDeeplLang("uk", true), "UK");
  assert.equal(toDeeplLang("cs", false), "CS");
});
