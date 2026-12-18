import test from "node:test";
import assert from "node:assert/strict";
import {
  AnkiClient,
  readConfig,
  suggest,
  defaultsFor,
  validate,
  makeNote,
} from "../src/anki.ts";
import { prepare } from "../src/ankiUpdate.ts";
import { EcdictReader } from "../src/dictionary.ts";
const yes = () => true;
const main = ["Word", "Meaning", "IPA", "Example", "Source", "Image", "Times"];
const catalog = {
  decks: ["COCA30000", "短语", "生词本", "句子"],
  models: ["COCA30000", "短语", "生词本", "Basic"],
  version: 6,
};
const draft = {
  kind: "main",
  front: "strategy",
  example: "My strategy works.",
  emphasis: 3,
  exampleTranslation: "策略有效。",
  back: "不要覆盖",
  title: "A book",
  chapter: "Chapter",
  link: "obsidian://folio-reader?v=1&path=b",
  image: "demo.png",
};
function fake(kind = "main", names = main) {
  const target = {
    ...readConfig(null)[kind],
    ...defaultsFor(kind, catalog),
    map: suggest(kind, names),
  };
  const saved = {
    Word: "strategy",
    Meaning: "old",
    IPA: "original",
    Example: "<b>Original</b>",
    Source: "keep",
    Times: "4",
    Image: "",
    Phrase: "take care",
    Examples: "First",
    Front: "take care",
    Back: "First",
  };
  const calls = [],
    tags = [];
  const mock = {
    found: true,
    deck: target.deck,
    model: target.model,
    dupes: false,
    drop: false,
    failTags: false,
    words: [],
    tags,
    calls,
    target,
    saved,
  };
  mock.api = new AnkiClient(
    "http://localhost:8765",
    "",
    async (url, key, action, p) => {
      calls.push(action);
      switch (action) {
        case "version":
          return 6;
        case "modelNames":
          return catalog.models;
        case "deckNames":
          return catalog.decks;
        case "modelFieldNames":
          return names;
        case "findNotes":
          mock.words.push(p.query);
          return mock.found ? (mock.dupes ? [1, 2] : [1]) : [];
        case "notesInfo":
          return p.notes.map((id) => ({
            noteId: id,
            modelName: mock.model,
            fields: Object.fromEntries(names.map((n) => [n, { value: saved[n] ?? "" }])),
            tags,
            cards: [id + 10],
          }));
        case "cardsInfo":
          return p.cards.map((cardId) => ({ note: cardId - 10, cardId, deckName: mock.deck }));
        case "updateNoteFields":
          assert.equal(p.note.id, 1);
          Object.assign(saved, p.note.fields);
          if (mock.drop) throw Error("timeout");
          return null;
        case "addTags":
          if (mock.failTags) throw Error("failed");
          tags.push(...p.tags.split(" "));
          return null;
        case "forgetCards":
        case "unsuspend":
          assert.deepEqual(p.cards, [11]);
          return true;
        case "canAddNotesWithErrorDetail":
          return [{ canAdd: true }];
        case "addNote":
          mock.added = p.note;
          return 7;
        default:
          throw Error(action);
      }
    },
    () => (mock.authorize ? mock.authorize() : Promise.resolve(yes)),
  );
  mock.prepare = (d = draft) => prepare(mock.api, d, target);
  mock.writes = () =>
    calls.filter((x) => /addNote$|updateNoteFields|forgetCards|unsuspend|addTags/.test(x));
  return mock;
}
test("legacy word stays create-only, four targets are independent and secrets never persist", () => {
  const c = readConfig({
    word: {
      deck: "旧牌组",
      map: { front: "word", back: "translation" },
      reset: true,
      key: "secret",
    },
    sentence: { deck: "句子" },
  });
  assert.equal(c.word.deck, "旧牌组");
  assert.equal(c.main.deck, "");
  assert.equal(c.main.reset, false);
  assert.equal(c.word.reset, false);
  assert.equal(c.sentence.deck, "句子");
  assert(!JSON.stringify(c).includes("secret"));
  assert.deepEqual(defaultsFor("main", catalog), { deck: "COCA30000", model: "COCA30000" });
  assert.equal(c.main.count, true);
  assert.equal(c.main.link, true);
  assert.equal(c.word.link, false);
  assert.deepEqual(readConfig(c), c);
});
test("main Word need not be first. Optional mappings cannot collide or point to deleted fields", () => {
  const m = fake("main", ["Meaning", "Word", "Example"]);
  validate(m.target, catalog, ["Meaning", "Word", "Example"], "main");
  for (const invalid of ["Word", "Unknown", ""]) {
    m.target.map.example = invalid;
    assert.throws(() => validate(m.target, catalog, ["Meaning", "Word", "Example"], "main"));
  }
});
test("main lookup is read-only, exact, with inflection fallback and recheck before writing", async () => {
  const m = fake();
  m.target.tags = "reading";
  const input = {
    ...draft,
    front: "strategies",
    example: "My strategies work.",
    lemma: "strategy",
  };
  const plan = await m.prepare(input);
  assert.equal(m.words.length, 2);
  assert.match(m.words[1], /Word:strategy/);
  assert.deepEqual(m.writes(), []);
  assert.equal(await plan.commit(yes), "updated");
  assert.deepEqual(m.writes(), ["updateNoteFields", "addTags"]);
  assert.equal(m.saved.Times, "5");
  assert.equal(m.saved.Meaning, "old");
  assert.equal(m.saved.IPA, "original");
  assert.match(
    m.saved.Example,
    /^<b>Original<\/b>.*My <b>strategies<\/b> work\..*策略有效。.*A book.*obsidian:/,
  );
  assert.equal(m.saved.Image, '<img src="demo.png">');
  await assert.rejects(m.prepare(input), /相同/);
  assert.equal(m.saved.Times, "5");
  assert.deepEqual(m.tags, ["reading"]);
  const multiline = { ...input, example: "Other strategies\ncan work too." };
  await (await m.prepare(multiline)).commit(yes);
  await assert.rejects(m.prepare(multiline), /相同/);
  assert.equal(m.saved.Times, "6");
});
test("main never creates for misses, other decks, subdecks, other models, ambiguous notes or close", async () => {
  for (const change of [
    { found: false },
    { deck: "COCA30000::other" },
    { model: "Other" },
    { dupes: true },
  ]) {
    const m = Object.assign(fake(), change);
    await assert.rejects(m.prepare());
    assert.deepEqual(m.writes(), []);
  }
  const m = fake();
  assert.equal(await (await m.prepare()).commit(() => false), "cancelled");
  assert.deepEqual(m.writes(), []);
});
test("a changed note or changed match between preview and confirm aborts", async () => {
  const m = fake();
  const plan = await m.prepare();
  m.saved.Example += "manual change";
  await assert.rejects(plan.commit(yes), /变化/);
  assert.deepEqual(m.writes(), []);
});
test("reset is explicit, after writing and once per new example. Counting can be disabled", async () => {
  const m = fake();
  m.target.reset = true;
  m.target.count = false;
  const plan = await m.prepare();
  assert(plan.reset);
  assert.match(plan.changes.join(""), /重置/);
  await plan.commit(yes);
  assert.deepEqual(m.writes(), ["updateNoteFields", "forgetCards", "unsuspend"]);
  assert.equal(m.saved.Times, "4");
  await assert.rejects(m.prepare(), /已有相同/);
});
test("timeout after write and incomplete tag step are read-only on verification and never trigger reset", async () => {
  for (const mode of ["drop", "failTags"]) {
    const m = fake();
    m[mode] = true;
    m.target.reset = true;
    m.target.tags = "tag";
    const result = await (await m.prepare()).commit(yes);
    const before = m.writes();
    assert.match(await result.inspect(), /字段已写入/);
    assert.deepEqual(m.writes(), before);
    assert(!before.includes("forgetCards"));
    assert.equal(m.saved.Times, "5");
  }
});
test("invalid times and unsafe media inputs are rejected; named source appends without replacing", async () => {
  const m = fake();
  m.saved.Times = "unknown";
  await assert.rejects(m.prepare(), /Times/);
  m.target.map.times = "";
  for (const image of [
    "../test.png",
    "https://site/img.png",
    "javascript:bad",
    '<img src="x">',
  ])
    await assert.rejects(m.prepare({ ...draft, image }), /图片/);
  m.target.map.source = "Source";
  await (await m.prepare()).commit(yes);
  assert.match(m.saved.Source, /^keep.*A book.*obsidian:/);
  assert(!m.saved.Example.includes("obsidian:"));
});

const phrase = {
  ...draft,
  kind: "phrase",
  front: "take care",
  back: "小心",
  example: "I take care.",
  emphasis: 2,
  image: "",
};
test("read-only main and phrase plans work without membership, all commit paths require it", async () => {
  for (const kind of ["main", "existing phrase", "new phrase"]) {
    const main = kind === "main";
    const m = main ? fake() : fake("phrase", ["Phrase", "Meaning", "Examples"]);
    m.found = kind !== "new phrase";
    if (main) m.target.reset = true;
    m.target.tags = "Reading";
    let checks = 0;
    m.authorize = async () => {
      checks++;
      throw Error("membership denied");
    };
    const plan = await m.prepare(main ? draft : phrase);
    assert.equal(checks, 0);
    await assert.rejects(plan.commit(yes), /membership denied/);
    assert.equal(checks, 1);
    assert.deepEqual(m.writes(), []);
    assert.equal(m.saved.Times, "4");
  }
});
test("a grant revoked mid-update stops tags and scheduling and verification stays read-only", async () => {
  const m = fake();
  m.target.reset = true;
  let count = 0;
  m.authorize = async () => {
    count++;
    return () => !m.writes().length;
  };
  const plan = await m.prepare();
  const result = await plan.commit(yes);
  assert.equal(typeof result.inspect, "function");
  await result.inspect();
  assert.deepEqual(m.writes(), ["updateNoteFields"]);
  assert.equal(count, 1);
});
test("phrase Basic combines meaning with example, escapes HTML and avoids duplicates", async () => {
  const m = fake("phrase", ["Front", "Back"]);
  m.target.model = m.model = "Basic";
  const d = { ...phrase, back: "<b>小心</b>" };
  await (await m.prepare(d)).commit(yes);
  assert.match(m.saved.Back, /First.*&lt;b&gt;小心.*I <b>take care<\/b>/);
  await assert.rejects(m.prepare(d), /相同/);
  assert.deepEqual(m.writes(), ["updateNoteFields"]);
});
test("phrase adds once, and aborts creation if a match appears while previewing", async () => {
  const m = fake("phrase", ["Phrase", "Meaning", "Examples"]);
  m.found = false;
  const plan = await m.prepare(phrase);
  m.found = true;
  await assert.rejects(plan.commit(yes), /同名/);
  m.found = false;
  assert.equal(await (await m.prepare(phrase)).commit(yes), "added");
  assert.equal(m.added.fields.Meaning, "小心");
  assert.equal(m.added.fields.Phrase, "take care");
  assert.equal(m.added.options.allowDuplicate, false);
});
test("phrase update keeps a handwritten meaning, appends another gloss and one example", async () => {
  const m = fake("phrase", ["Phrase", "Meaning", "Examples"]);
  m.saved.Meaning = "个人笔记";
  await (await m.prepare(phrase)).commit(yes);
  assert.equal(m.saved.Meaning, "个人笔记<br><br>小心");
  assert.match(m.saved.Examples, /First.*I <b>take care<\/b>/);
  await assert.rejects(m.prepare(phrase), /相同/);
});
test("ECDICT metadata, untrusted text and optional no-send survive configuration round trip", () => {
  const rows = [];
  const r = new EcdictReader((row) => rows.push(row));
  r.csv.feed(
    "word,translation,definition,collins,exchange,audio\nstrategy,策略,<p>,3,s:strategies,[sound:x]\n",
    true,
  );
  const entry = rows.find((x) => x.translation);
  const t = readConfig({
    word: {
      map: suggest("word", [
        "word",
        "translation",
        "definition",
        "collins",
        "exchange",
        "audio",
      ]),
      omit: { phonetic: true, pos: true, source: true },
      link: true,
    },
  }).word;
  const n = makeNote(
    { ...draft, kind: "word", image: "", pos: "n.", phonetic: "IPA", extras: entry.extras },
    t,
  );
  assert.equal(n.fields.definition, "&lt;p&gt;");
  assert.equal(n.fields.collins, "3");
  assert.equal(n.fields.audio, "&#91;sound:x]");
  assert(!/IPA|obsidian:|n\./.test(n.fields.translation));
});
