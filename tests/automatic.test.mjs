import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate as tick } from "node:timers/promises";
import { createHash } from "node:crypto";
import { Automatic } from "../src/automatic.ts";
import { Cloud, presets } from "../src/cloud.ts";
import { appendOnce, backfill, defaults, intactSource, quote } from "../src/core.ts";
import { classify } from "../src/selection.ts";

const book = "a".repeat(64);
const mark = (n, text = "Selected text number " + n + ".") => ({
  id: "id-" + n,
  book,
  path: "Books/a.epub",
  title: "Sample",
  chapter: "Unit 1",
  text,
  cfi: "epubcfi(/6/4!/4/" + n * 2 + ",/1:0,/1:6)",
  offset: n,
  check: "abcd",
  color: "mint",
});
const file = { path: "Notes/book.md" };
const key = "synthetic-test-only";
const profiles = [
  { provider: "deepseek", ...presets.deepseek },
  { provider: "qwen", ...presets.qwen },
  {
    provider: "custom",
    endpoint: "https://api.example.com/v1/chat/completions",
    model: "compatible",
  },
];
const reply = (text) => JSON.stringify({ choices: [{ message: { content: text } }] });
function sample(timeout = 30000) {
  const data = defaults();
  data.books[book] = { path: "Books/a.epub", marks: [] };
  const storage = new Map(),
    keys = new Map(),
    calls = [],
    warnings = [];
  const store = {
    loadLocalStorage(id) {
      return structuredClone(storage.get(id));
    },
    saveLocalStorage(id, v) {
      if (!v) storage.delete(id);
      else storage.set(id, structuredClone(v));
    },
    secretStorage: { getSecret: (id) => keys.get(id), setSecret: (id, v) => keys.set(id, v) },
  };
  const db = { data, store, storage, calls, keys, warnings, note: "# Sample\n\n" };
  const io = {
    check: async (j) => !!intactSource(db.note, j.source),
    fill: async (j, answer, valid) => {
      if (!valid()) return false;
      const next = backfill(db.note, j.source, answer);
      if (next === undefined) return false;
      db.note = next;
      return true;
    },
    warn: (s) => warnings.push(s),
  };
  const post = (url, k, body, signal) =>
    new Promise((resolve, reject) => {
      calls.push({
        url,
        k,
        body: JSON.parse(body),
        signal,
        answer: (t) => resolve(reply(t)),
        fail: reject,
      });
      signal.addEventListener("abort", () => reject(Error("aborted")), { once: true });
    });
  const reload = () => {
    db.auto?.close();
    db.cloud?.close();
    db.cloud = new Cloud(store, post, timeout);
    db.auto = new Automatic(store, data, db.cloud, io);
  };
  reload();
  const start = (p = profiles[0]) => {
    db.cloud.save(p, key);
    db.auto.enable(db.cloud.current());
  };
  const add = (m, ticket = db.auto.ticket(classify(m.text).kind)) => {
    data.books[book].marks.push(m);
    db.note = appendOnce(db.note, m);
    if (ticket !== undefined) db.auto.submit(ticket, m, file);
  };
  return Object.assign(db, { io, reload, start, add });
}
test("consent is separate from manual requests and tied to the exact service, URL and model", async () => {
  const db = sample();
  const { auto, cloud } = db;
  assert.equal(auto.enabled, false);
  assert.throws(() => auto.enable(profiles[0]));
  cloud.save(profiles[0], key);
  const manual = cloud.translate(
    cloud.current().revision,
    "hello",
    new AbortController().signal,
  );
  db.calls[0].answer("你好");
  await manual;
  db.add(mark(1));
  assert.equal(auto.enabled, false);
  for (const p of profiles) {
    cloud.save(p, key);
    assert.equal(auto.enabled, false);
    auto.enable(p);
    const n = db.calls.length + 2;
    const m = mark(n);
    db.add(m);
    auto.submit(auto.ticket("passage"), m, file);
    await tick();
    const request = db.calls.at(-1);
    assert.equal(request.url, p.endpoint);
    assert.equal(request.body.model, p.model);
    assert.equal(request.body.messages[1].content, m.text);
    assert.doesNotMatch(
      JSON.stringify(request.body),
      /Books\/|Notes\/|folio-|Sample|abcd|Unit 1/,
    );
    request.answer("译文 " + n);
    await tick();
    assert.ok(db.note.includes(quote(m, m.id, "译文 " + n)));
  }
  assert.equal(db.calls.length, 4);
  cloud.save({ ...profiles[2], model: "new-model" }, key);
  assert.equal(auto.enabled, false);
  assert.throws(() => auto.enable(profiles[2]));
  auto.enable(cloud.current());
  cloud.save({ ...cloud.current(), endpoint: "https://other.example.com/service" }, key);
  assert.equal(auto.enabled, false);
  assert.equal(auto.ticket("phrase"), undefined);
});
test("only confirmed English selections are eligible, stale tickets and session changes cannot send", async () => {
  const db = sample();
  db.start();
  const { auto } = db;
  assert.equal(auto.ticket("unknown"), undefined);
  for (const [i, text] of ["繁體中文", "中文 text", "123", "000 ###", "α beta"].entries())
    db.add(mark(i + 1, text));
  const ticket = auto.ticket("passage");
  auto.setAuto(false);
  db.add(mark(6));
  auto.setAuto(true);
  db.add(mark(7), ticket);
  const another = auto.ticket("word");
  auto.disable();
  db.start();
  db.add(mark(8), another);
  await tick();
  assert.equal(db.calls.length, 0);
  assert.equal(auto.jobs.length, 0);
  db.add(mark(9, "strategy"));
  await tick();
  assert.equal(db.calls[0].body.messages[1].content, "strategy");
  db.calls[0].answer("策略");
  await tick();
  const note = db.note;
  auto.disable();
  assert.equal(db.note, note);
});
test("three requests, late fourth, reorder and C-A-B completion preserve exact excerpt identities", async () => {
  const db = sample();
  db.start();
  const marks = [mark(6, "We learn."), mark(4), mark(8, "We learn."), mark(1)];
  for (const m of marks) db.add(m);
  await tick();
  assert.equal(db.calls.length, 3);
  const snapshot = marks.map((m) => ({ ...m }));
  db.data.books[book].note = "Other.md";
  marks[1].path = "Book renamed.epub";
  db.note = "手写开头\r\n" + db.note.replaceAll("\n", "\r\n") + "\r\n个人评论\r\n";
  let expected = db.note;
  for (const i of [2, 0, 1, 3]) {
    const m = snapshot[i],
      text = "译文 " + i + " [[不链接]]";
    expected = expected.replace(quote(m, m.id), quote(m, m.id, text).replaceAll("\n", "\r\n"));
    db.calls[i].answer(text);
    await tick();
    assert.equal(db.note, expected);
    assert.equal(backfill(db.note, m, "重复"), undefined);
  }
  assert.equal(db.calls.length, 4);
  assert.ok(db.auto.jobs.every((job) => job.state === "done" && job.path === file.path));
});
test("edited text, link, missing source, existing translation or ambiguous block only get a preview", async () => {
  const source = mark(1);
  for (const change of [
    (s) => s.replace("Selected", "Edited"),
    (s) => s.replace("check=abcd", "check=abc1"),
    (s) => s.replace("[↩]", "[返回原文]"),
    (s) => s.replace("a.epub", "b.epub"),
    (s) => s.replace(quote(source, source.id), quote(source, source.id, "我的手写译文")),
    (s) => s.trimEnd() + "\n>\n> 用户自己的翻译\n",
    () => "# 删除摘录\n",
    (s) => s + "\n" + quote(source, source.id),
    (s) => s + "\n> 已经修改的副本 ^folio-id-1",
    (s) => s.replace(" ^folio-id-1", ""),
    (s) => s.replace("chapter=", "wrong="),
  ]) {
    const db = sample();
    db.start();
    db.add(source);
    await tick();
    const edited = (db.note = change(db.note));
    db.calls[0].answer("译文供复制");
    await tick();
    assert.equal(db.note, edited);
    const job = db.auto.jobs[0];
    assert.equal(job.result, "译文供复制");
    assert.equal(job.state, "conflict");
    assert.equal(db.auto.canRetry(job), false);
    assert.ok(!JSON.stringify([...db.storage]).includes("译文供复制"));
  }
});
test("turning off either switch, changing service or unloading cancels ready and in-flight requests", async () => {
  for (const stop of [
    (db) => db.auto.disable(),
    (db) => db.auto.setAuto(false),
    (db) => db.cloud.save(profiles[1], key),
    (db) => db.cloud.disable(),
    (db) => db.auto.close(),
  ]) {
    const db = sample();
    db.start();
    [1, 2, 3, 4, 5].forEach((n) => db.add(mark(n)));
    await tick();
    assert.equal(db.calls.length, 3);
    const saved = db.note;
    stop(db);
    for (const r of db.calls) {
      assert.ok(r.signal.aborted);
      r.answer("过期");
    }
    await tick();
    assert.equal(db.note, saved);
    assert.equal(db.calls.length, 3);
    assert.ok(db.auto.jobs.every((j) => j.state === "paused"));
    if (db.cloud.current()?.provider === "qwen") {
      db.auto.enable(profiles[1]);
      db.auto.retry(db.auto.jobs[0]);
      await tick();
      assert.equal(db.calls.length, 3);
    }
  }
});
test("cancel while waiting on disk or queued behind a local write prevents stale work", async () => {
  const db = sample();
  db.start();
  const gate = Promise.withResolvers();
  db.io.check = () => gate.promise;
  db.add(mark(1));
  db.auto.disable();
  gate.resolve(true);
  await tick();
  assert.equal(db.calls.length, 0);
  db.start();
  db.auto.retry(db.auto.jobs[0]);
  await tick();
  const write = Promise.withResolvers();
  const apply = db.io.fill;
  db.io.fill = async (...args) => {
    await write.promise;
    return apply(...args);
  };
  db.calls[0].answer("迟到");
  await tick();
  assert.equal(db.auto.jobs[0].state, "writing");
  db.auto.setAuto(false);
  write.resolve();
  await tick();
  assert.ok(!db.note.includes("迟到"));
});
test("1.15.1 pending receipt resumes against an untouched or explicitly repaired note", async () => {
  for (const repaired of [false, true]) {
    const db = sample();
    db.start();
    const m = mark(1);
    db.add(m);
    await tick();
    const original = quote(m, m.id).replace("&epub=", "&path=");
    const receipt = db.storage.get("folio-reader.auto-pending.v1")[0];
    assert.equal(receipt.digest, createHash("sha256").update(original).digest("hex"));
    if (!repaired) db.note = db.note.replace("&epub=", "&path=");
    db.reload();
    await tick();
    assert.equal(db.auto.jobs[0].state, "paused");
    assert.equal(db.calls.length, 1);
    db.auto.retry(db.auto.jobs[0]);
    await tick();
    db.calls[1].answer("续写");
    await tick();
    assert.equal(db.auto.jobs[0].state, "done");
    assert.ok(db.note.includes("续写"));
    assert.ok(db.note.includes(repaired ? "&epub=" : "&path="));
  }
});
test("unfinished tasks survive reload as paused receipts, repeated retry never sends twice", async () => {
  const db = sample();
  db.start();
  const m = mark(1);
  db.add(m);
  await tick();
  const saved = JSON.stringify([...db.storage]);
  assert.ok(!saved.includes(m.text) && !saved.includes(key));
  assert.ok(saved.includes(file.path) && saved.includes(m.id));
  db.reload();
  await tick();
  assert.equal(db.calls.length, 1);
  const job = db.auto.jobs[0];
  assert.equal(job.state, "paused");
  assert.equal(db.auto.enabled, true);
  db.auto.retry(job);
  db.auto.retry(job);
  await tick();
  assert.equal(db.calls.length, 2);
  db.calls[1].answer("一次");
  await tick();
  db.auto.retry(job);
  db.reload();
  await tick();
  assert.ok(db.note.includes(quote(m, m.id, "一次")));
  assert.equal(db.calls.length, 2);
  assert.equal(db.auto.jobs.length, 0);
});
test("before retry recheck the current Markdown, no silent resend after a manual translation", async () => {
  const db = sample();
  db.start();
  db.add(mark(4));
  await tick();
  db.calls[0].fail(Error("secret error"));
  await tick();
  const job = db.auto.jobs[0];
  assert.equal(job.state, "failed");
  db.note = backfill(db.note, job.source, "我自己翻译");
  db.auto.retry(job);
  await tick();
  assert.equal(db.calls.length, 1);
  assert.equal(job.state, "conflict");
  assert.doesNotMatch(db.note, /secret error|失败/);
});
test("missing keys, network failures and a timed-out response leave only the source", async () => {
  const db = sample(12);
  db.start();
  db.keys.clear();
  db.add(mark(1));
  const saved = db.note;
  await tick();
  const job = db.auto.jobs[0];
  assert.equal(db.calls.length, 0);
  assert.equal(job.state, "failed");
  db.cloud.save(profiles[0], key);
  db.auto.retry(job);
  await tick();
  db.calls[0].fail(Error(key));
  await tick();
  assert.equal(job.state, "failed");
  assert.ok(!job.message.includes(key));
  db.auto.retry(job);
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(job.state, "failed");
  assert.match(job.message, /超时/);
  assert.equal(db.note, saved);
  assert.equal(db.calls.length, 2);
});
test("existing consent never silently expands to text beyond the selection", async () => {
  const db = sample();
  db.start();
  db.storage.set("folio-reader.auto-consent.v1", profiles[0]);
  db.reload();
  const ticket = db.auto.ticket("passage");
  assert.ok(db.auto.accepts(ticket, mark(1), false));
  assert.ok(!db.auto.accepts(ticket, mark(1), true));
  assert.ok(db.auto.needsExpandedConsent(ticket, mark(1), mark(2)));
  db.auto.disable();
  db.auto.enable(db.cloud.current());
  assert.ok(db.auto.accepts(db.auto.ticket("passage"), mark(1), true));
  assert.ok(!db.auto.accepts(ticket, mark(1), true));
});
test("an interrupted union can recover from its note only after digest validation and manual retry", async () => {
  const db = sample();
  db.start();
  const merged = mark(3, "The union covers two highlight colors.");
  db.add(merged);
  await tick();
  db.data.books[book].marks = [];
  db.io.recover = async () => ({ ...merged, text: "Edited" });
  db.reload();
  await tick();
  assert.equal(db.auto.jobs.length, 0);
  db.io.recover = async () => merged;
  db.reload();
  await tick();
  assert.equal(db.auto.jobs[0].state, "paused");
  assert.equal(db.calls.length, 1);
  db.auto.retry(db.auto.jobs[0]);
  await tick();
  assert.equal(db.calls.length, 2);
  db.calls[1].answer("覆盖两种颜色。");
  await tick();
  assert.ok(db.note.includes("覆盖两种颜色。"));
});
