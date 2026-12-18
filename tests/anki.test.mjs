import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import {
  AnkiClient,
  copyText,
  defaultsFor,
  localAddress,
  makeNote,
  post,
  readConfig,
  suggest,
  tagsFor,
  validate,
} from "../src/anki.ts";
const endpoint = "http://127.0.0.1:8765";
const catalog = {
  version: 6,
  decks: ["Default", "生词本", "句子"],
  models: ["Basic", "生词本", "短语"],
};
const fields = ["Word", "Phonetic", "POS", "translation", "Definition", "Examples", "Source"];
const target = {
  ...readConfig(null).word,
  deck: "生词本",
  model: "生词本",
  map: suggest("word", fields),
};
const draft = {
  kind: "word",
  front: "strategy",
  back: "策略",
  example: "Our strategy is simple.",
  emphasis: 4,
  phonetic: "/ipa/",
  pos: "n.",
  title: "A Book / 第2册",
  chapter: "One",
  link: "obsidian://folio-reader?v=1&path=local.epub",
};
const yes = () => true;
function client(opts = {}, authorize = async () => yes) {
  const calls = [];
  const api = new AnkiClient(
    endpoint,
    "",
    async (url, key, action, params) => {
      calls.push({ action, params });
      const answer = {
        version: 6,
        deckNames: catalog.decks,
        modelNames: catalog.models,
        modelFieldNames: fields,
        canAddNotesWithErrorDetail: [{ canAdd: true }],
        addNote: 10,
        ...opts,
      }[action];
      return typeof answer === "function" ? answer(params) : answer;
    },
    authorize,
  );
  return { api, calls };
}
test("AnkiConnect accepts only an explicit loopback port and never resolves hostnames", () => {
  assert.equal(localAddress("http://localhost:8765/"), endpoint);
  assert.equal(localAddress("http://[::1]:9000"), "http://[::1]:9000");
  for (const s of [
    "https://127.0.0.1:1",
    "http://localhost:65536",
    "http://localhost:0",
    endpoint + "#frag",
    endpoint + "/foo",
    endpoint + "?q=x",
    endpoint + "@remote",
    "http://127.0.0.1.example.com:80",
    "http://10.0.0.2:8765",
    "file:///tmp/a",
    "http://user@localhost:8765",
  ])
    assert.throws(() => localAddress(s));
});
test("Anki config is restricted to profiles and picks Book Club style decks and models independently", () => {
  assert.deepEqual(defaultsFor("word", catalog), { deck: "生词本", model: "生词本" });
  assert.deepEqual(defaultsFor("sentence", catalog), { deck: "句子", model: "Basic" });
  const config = readConfig({
    key: "secret",
    word: { ...target, secret: "secret", link: 1 },
    sentence: { book: true },
  });
  assert(!JSON.stringify(config).includes("secret"));
  assert.equal(config.word.link, false);
  assert.equal(config.sentence.book, true);
  assert.equal(config.sentence.deck, "");
  assert.equal(config.word.deck, "生词本");
  assert.equal(defaultsFor("word", { decks: ["A", "B"], models: ["a", "b"] }).deck, "");
});
test("Anki field aliases, invalid mappings, empty input and first-field duplicate protection", () => {
  assert.deepEqual(target.map, {
    front: "Word",
    back: "translation",
    example: "Examples",
    phonetic: "Phonetic",
    pos: "POS",
    source: "Source",
    definition: "Definition",
  });
  assert.equal(suggest("sentence", ["Phrase", "Meaning", "Examples"]).back, "Meaning");
  assert.equal(suggest("word", ["单词", "释义", "所在句"]).example, "所在句");
  assert.equal(suggest("sentence", ["正面", "背面"]).front, "正面");
  validate(target, catalog, fields);
  for (const map of [
    { back: "" },
    { front: "Definition" },
    { back: "Word" },
    { example: "removed" },
  ])
    assert.throws(() =>
      validate({ ...target, map: { ...target.map, ...map } }, catalog, fields),
    );
  for (const change of [{ front: " " }, { back: "" }])
    assert.throws(() => makeNote({ ...draft, ...change }, target));
});
test("Anki rich note fields escape markup, preserve line breaks, highlight only the selected occurrence and omit sources by default", () => {
  const note = makeNote(
    {
      ...draft,
      example: "strategy strategy <img src=x>",
      emphasis: 9,
      back: "<img>\nAT&T [sound:a] {{c1::b}}",
    },
    target,
  );
  assert.equal(note.fields.Examples, "strategy <b>strategy</b> &lt;img src=x&gt;");
  assert.equal(
    note.fields.translation,
    "&lt;img&gt;<br>AT&amp;T &#91;sound:a] &#123;&#123;c1::b}}",
  );
  assert.equal(note.fields.Phonetic, "/ipa/");
  assert.equal(note.fields.Source, undefined);
  assert.equal(note.options.allowDuplicate, false);
  assert.deepEqual(note.tags, []);
  assert(!copyText(draft, target).includes("local.epub"));
});
test("Anki Basic merges optional material into Back and attaches only explicitly chosen provenance", () => {
  const basic = {
    ...target,
    model: "Basic",
    map: suggest("word", ["Front", "Back"]),
    book: true,
    chapter: true,
    link: true,
    bookTag: true,
    tags: "Demo Demo,Read",
  };
  const n = makeNote(draft, basic);
  assert.deepEqual(
    { ...n.fields },
    {
      Front: "strategy",
      Back: '/ipa/<br>n.<br>策略<br>Our <b>strategy</b> is simple.<br>A Book / 第2册 · One <a href="obsidian://folio-reader?v=1&amp;path=local.epub">↩</a>',
    },
  );
  assert.deepEqual(tagsFor(basic, draft.title), ["Demo", "Read", "folio::a-book-第2册"]);
  assert.match(copyText(draft, basic), /local\.epub/);
  assert.equal(
    makeNote({ ...draft, kind: "sentence", example: "" }, target).fields.Examples,
    undefined,
  );
});
test("Anki phrase templates keep editable context separate from meaning", () => {
  const t = {
    ...target,
    model: "短语",
    map: suggest("sentence", ["Phrase", "Meaning", "Examples"]),
  };
  const d = {
    ...draft,
    kind: "sentence",
    front: "test ourselves",
    back: "自测",
    example: "We test ourselves.",
    emphasis: 3,
  };
  assert.deepEqual(
    { ...makeNote(d, t).fields },
    { Phrase: "test ourselves", Meaning: "自测", Examples: "We <b>test ourselves</b>." },
  );
});
test("word and sentence read-only preflight can run but failed authorization never calls addNote", async () => {
  for (const kind of ["word", "sentence"]) {
    let count = 0;
    const { api, calls } = client({}, async () => {
      count++;
      throw Error("membership denied");
    });
    const t =
      kind === "word"
        ? target
        : {
            ...readConfig(null).sentence,
            deck: target.deck,
            model: target.model,
            map: { front: "Word", back: "translation" },
          };
    await assert.rejects(api.send({ ...draft, kind }, t, yes), /membership denied/);
    assert.equal(count, 1);
    assert.equal(calls.at(-1).action, "canAddNotesWithErrorDetail");
    assert(!calls.some((x) => x.action === "addNote"));
  }
});
test("Anki validates again before addNote and never calls update, scheduling or media actions", async () => {
  const { api, calls } = client();
  assert.equal(await api.send(draft, target, yes), "added");
  assert.deepEqual(
    calls.map((x) => x.action),
    [
      "version",
      "deckNames",
      "modelNames",
      "modelFieldNames",
      "canAddNotesWithErrorDetail",
      "addNote",
    ],
  );
  assert.deepEqual(calls[4].params.notes[0], calls[5].params.note);
  assert(!JSON.stringify(calls.slice(0, 4)).includes("strategy"));
});
test("Anki duplicate or cancelled draft never writes and invalid preflight is not success", async () => {
  const { api, calls } = client({
    canAddNotesWithErrorDetail: [
      { canAdd: false, error: "cannot create note because it is a duplicate" },
    ],
  });
  assert.equal(await api.send(draft, target, yes), "duplicate");
  assert.equal(await api.send(draft, target, () => false), "cancelled");
  assert(!calls.some((x) => x.action === "addNote"));
  for (const opts of [
    { version: 5 },
    { deckNames: ["Default"] },
    { modelNames: ["Basic"] },
    { modelFieldNames: ["Word"] },
    { canAddNotesWithErrorDetail: [] },
    { canAddNotesWithErrorDetail: [{ canAdd: false, error: "unknown template" }] },
  ]) {
    const failed = client(opts);
    await assert.rejects(failed.api.send(draft, target, yes));
    assert(!failed.calls.some((x) => x.action === "addNote"));
  }
});
test("Anki lost acknowledgements require a read-only check against the original submission", async () => {
  for (const addNote of [
    null,
    -1,
    () => {
      throw Error("timeout");
    },
  ]) {
    let n = 0;
    const { api, calls } = client({
      addNote,
      canAddNotesWithErrorDetail: () =>
        ++n === 1 ? [{ canAdd: true }] : [{ canAdd: false, error: "duplicate" }],
    });
    const d = { ...draft };
    const outcome = await api.send(d, target, yes);
    d.front = "modified";
    assert.equal(await outcome.verify(), "duplicate");
    assert.equal(calls.at(-1).params.notes[0].fields.Word, "strategy");
    assert.equal(calls.filter((x) => x.action === "addNote").length, 1);
  }
});
test("Anki HTTP v6 authenticates, rejects redirects and malformed results, and times out without retry", async () => {
  const calls = [];
  const server = createServer(async (req, res) => {
    const data = [];
    for await (const c of req) data.push(c);
    const body = JSON.parse(Buffer.concat(data));
    calls.push(body);
    switch (calls.length) {
      case 1:
        return res.end(JSON.stringify({ result: 6, error: null }));
      case 2:
        res.writeHead(302, { Location: "http://127.0.0.1:1" });
        return res.end();
      case 3:
        return res.end("{}");
      case 4:
        return res.end(JSON.stringify({ result: null, error: "invalid api key SECRET" }));
      case 5:
        return;
      case 6:
        return res.end(JSON.stringify({ result: null, error: "duplicate" }));
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const query = () =>
      post("http://127.0.0.1:" + server.address().port, "SECRET", "version", {}, 250);
    assert.equal(await query(), 6);
    assert.deepEqual(calls[0], { action: "version", params: {}, key: "SECRET", version: 6 });
    await assert.rejects(query(), /无法连接/);
    await assert.rejects(query(), /异常/);
    await assert.rejects(
      query(),
      (e) => e.message.includes("密钥") && !e.message.includes("SECRET"),
    );
    await assert.rejects(query(), /超时/);
    await assert.rejects(query(), /重复/);
    assert.equal(calls.length, 6);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
