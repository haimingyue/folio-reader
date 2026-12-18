import test from "node:test";
import assert from "node:assert/strict";
import { Examples, fromExcerpt } from "../src/examples.ts";
import { quote } from "../src/core.ts";
import { Cloud } from "../src/cloud.ts";

const example = "We learned to master this skill.";
const clip = {
  book: "a".repeat(64),
  title: "Only local",
  text: "master",
  chapter: "Learning",
  cfi: "epubcfi(/6/4!/4/2,/1:14,/1:20)",
  offset: 114,
  check: "123",
  path: "书/Private.epub",
};
const full = { ...clip, text: example, offset: 100, cfi: "epubcfi(/6/4!/4/2,/1:0,/1:32)" };
const translation = "我们学会了掌握这项技能。";
const empty = async () => undefined;
const idle = { jobs: [] };
function fixture() {
  const calls = [];
  const memory = new Examples();
  const cloud = new Cloud(
    { saveLocalStorage() {}, loadLocalStorage() {} },
    async (address, key, params) => {
      calls.push(JSON.parse(params));
      return JSON.stringify({ choices: [{ message: { content: translation } }] });
    },
  );
  const enable = () =>
    cloud.save(
      { provider: "custom", endpoint: "https://example.com/v1", model: "fake" },
      "fake-key",
    );
  const get = (
    notes = empty,
    auto = idle,
    allow = true,
    task = new AbortController(),
    source = clip,
  ) => memory.resolve(source, example, task.signal, notes, auto, cloud, allow, () => {});
  return { calls, cloud, memory, get, enable };
}
test("exact saved bilingual excerpt wins over AI memory including manual Markdown corrections", async () => {
  const f = fixture();
  f.enable();
  f.memory.remember(full, example, "旧版翻译");
  const custom = "自定义 [方括号] *原样* <文本> % & \\ 100%\n第二行。";
  const note = quote(full, "pair", custom).replaceAll("\n", "\r\n");
  assert.equal(fromExcerpt(note, clip, "We learned   to master this skill."), custom);
  const result = await f.get(async () => fromExcerpt(note, clip, example));
  assert.deepEqual(result, { source: "excerpt", text: custom });
  assert.equal(f.calls.length, 0);
});
test("matches whole sentence, book and section, avoids unrelated glosses and damaged pairs", () => {
  const pair = quote(full, "pair", translation);
  for (const note of [
    quote(clip, "gloss", "掌握"),
    quote({ ...full, text: example + " More." }, "passage", "段落"),
    quote({ ...full, book: "b".repeat(64) }, "other", "另一本"),
    quote({ ...full, cfi: "epubcfi(/6/8!/4/2,/1:0,/1:32)" }, "else", "另一章"),
    pair.replace("^folio-pair", "^folio-mismatch"),
    pair + "\n\n" + pair,
  ]) {
    assert.equal(fromExcerpt(note, clip, example), undefined);
  }
  const second = quote({ ...full, offset: 200 }, "second", "第二处");
  assert.equal(
    fromExcerpt(pair + "\n\n" + second, { ...clip, offset: 214 }, example),
    "第二处",
  );
});
test("cloud receives just the example. Sequential word and phrase drafts share the full sentence", async () => {
  const f = fixture();
  f.enable();
  f.memory.remember(clip, clip.text, "掌握");
  assert.equal((await f.get()).source, "cloud");
  assert.equal(
    (await f.get(empty, idle, true, undefined, { ...clip, text: "this skill", offset: 121 }))
      .text,
    translation,
  );
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].messages[1].content, example);
  assert(!JSON.stringify(f.calls).includes("Private.epub"));
  assert(!JSON.stringify(f.calls).includes(clip.title));
});
test("no service, disabled automation or cancelled draft sends nothing, saved sentence remains available", async () => {
  const f = fixture();
  assert.equal(await f.get(), undefined);
  f.enable();
  assert.equal(await f.get(empty, idle, false), undefined);
  const t = new AbortController();
  assert.equal(
    await f.get(
      async () => {
        t.abort();
      },
      idle,
      true,
      t,
    ),
    undefined,
  );
  f.memory.remember(full, example, translation);
  f.cloud.disable();
  assert.equal((await f.get()).text, translation);
  assert.equal(f.calls.length, 0);
});
test("do not redirect the current draft to another model after settings change", async () => {
  const f = fixture();
  f.enable();
  await assert.rejects(
    f.get(async () => {
      f.cloud.save(
        { provider: "custom", endpoint: "https://another.example.org", model: "second" },
        "new-key",
      );
    }),
    /已更改/,
  );
  assert.equal(f.calls.length, 0);
});
test("an in-flight bilingual excerpt is reused and listeners detach on completion or cancellation", async () => {
  for (const cancel of [true, false]) {
    const f = fixture();
    f.enable();
    const listeners = new Set();
    const job = { source: full, state: "sending" };
    const auto = {
      jobs: [job],
      subscribe(cb) {
        listeners.add(cb);
        return () => listeners.delete(cb);
      },
    };
    let value;
    const task = new AbortController();
    const pending = f.get(async () => value, auto, true, task);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(listeners.size, 1);
    if (cancel) task.abort();
    else {
      job.state = "done";
      value = translation;
      listeners.forEach((f) => f());
    }
    assert.equal((await pending)?.text, cancel ? undefined : translation);
    assert.equal(listeners.size, 0);
    assert.equal(f.calls.length, 0);
  }
});
