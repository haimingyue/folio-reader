import test from "node:test";
import assert from "node:assert/strict";
import { Cloud, endpoint, example, explanation, limit, presets } from "../src/cloud.ts";

const key = "synthetic-test-credential";
const source = "Read  slowly.\nKeep the punctuation.";
const signal = () => new AbortController().signal;
const profile = { provider: "deepseek", ...presets.deepseek };
const target = { provider: "custom", endpoint: "https://api.example.com/v1", model: "demo" };
const reply = (content = "慢慢读。\n保留标点。", finish_reason = "stop") =>
  JSON.stringify({
    choices: [{ message: { content, reasoning_content: "hidden" }, finish_reason }],
  });
const store = (persistent = true) => {
  const keys = new Map();
  return {
    keys,
    secretStorage: persistent
      ? {
          getSecret: (id) => keys.get(id) ?? null,
          setSecret: (id, value) => keys.set(id, value),
        }
      : undefined,
    saveLocalStorage(_id, data) {
      this.public = structuredClone(data);
    },
    loadLocalStorage() {
      return this.public;
    },
  };
};
const fake = () => {
  const calls = [];
  const post = async (url, token, body, signal) => {
    calls.push({ url, token, body: JSON.parse(body), signal });
    return reply();
  };
  return { calls, post };
};
test("word requests disambiguate the selected occurrence without including clip metadata", async () => {
  const { post, calls } = fake(),
    db = store(),
    cloud = new Cloud(db, post);
  cloud.save(profile, key);
  const selected = { before: "I saw a duck ", word: "duck", after: " under a branch." };
  await cloud.translate(
    cloud.current().revision,
    { ...selected, path: "private.epub", cfi: "epubcfi()", note: "private" },
    signal(),
  );
  const { messages } = calls[0].body;
  assert.match(messages[0].content, /只解释 word/);
  assert.deepEqual(JSON.parse(messages[1].content), selected);
  assert.doesNotMatch(JSON.stringify(db.public), /duck|branch/);
  await cloud.translate(cloud.current().revision, source, signal());
  assert.equal(calls[1].body.messages[1].content, source);
  assert.notEqual(calls[1].body.messages[0].content, messages[0].content);
});
test("accept HTTPS bases and full endpoints, refuse credentials, local models and query strings", () => {
  assert.equal(
    endpoint(" https://api.example.com/v1/ "),
    endpoint("https://api.example.com/v1/chat/completions"),
  );
  for (const url of [
    "http://api.example.com",
    "https://localhost:443",
    "https://127.0.0.1",
    "https://[::1]",
    "https://api.local/",
    "https://name:p@api.example.com",
    "https://api.example.com?q=x",
    "https://api.example.com/#abc",
    "https://api.example.com/sk-abc",
    "file:///book.epub",
    "https://api.example.com\\test",
  ])
    assert.throws(() => endpoint(url));
});
test("each provider tests with fixed non-book text and sends only the original selected text on demand", async () => {
  const { calls, post } = fake(),
    db = store(),
    cloud = new Cloud(db, post);
  for (const provider of ["deepseek", "qwen", "custom"]) {
    const p = provider === "custom" ? target : { provider, ...presets[provider] };
    const credential = key + provider;
    const count = calls.length;
    cloud.save({ ...p, apiKey: credential }, credential);
    assert.equal(calls.length, count);
    await cloud.test(p, "", signal());
    assert.equal(calls.at(-1).body.messages[1].content, example);
    assert.ok(!JSON.stringify(calls.at(-1).body).includes(source));
    const value = await cloud.translate(cloud.current().revision, source, signal());
    assert.equal(value, "慢慢读。\n保留标点。");
    const { body, url, token } = calls.at(-1);
    assert.equal(token, credential);
    assert.equal(url, endpoint(p.endpoint));
    assert.equal(body.model, p.model);
    assert.equal(body.stream, false);
    assert.equal(body.messages.length, 2);
    assert.equal(body.messages[0].role, "system");
    assert.deepEqual(body.messages[1], { role: "user", content: source });
    assert.equal(body.thinking?.type, provider === "deepseek" ? "disabled" : undefined);
    assert.equal(body.enable_thinking, provider === "qwen" ? false : undefined);
    assert.doesNotMatch(JSON.stringify(body), /synthetic|obsidian:|epub|folio|vault/i);
  }
  assert.equal(calls.length, 6);
  assert.equal(db.keys.size, 3);
  assert.doesNotMatch(JSON.stringify(db.public), /synthetic|slowly/);
  const next = new Cloud(db, post);
  next.save(next.profile("deepseek"), "");
  await next.translate(next.current().revision, source, signal());
  assert.equal(calls.at(-1).token, key + "deepseek");
});
test("a changed path or host never reuses a secret, even when a stored reference is modified", async () => {
  const db = store(),
    { post, calls } = fake(),
    cloud = new Cloud(db, post);
  cloud.save(target, key);
  const old = cloud.current();
  for (const address of [target.endpoint + "/other", "https://different.example.com/v1"]) {
    const next = { ...target, endpoint: address };
    assert.throws(() => cloud.save(next, ""), /密钥/);
    await assert.rejects(cloud.test(next, "", signal()), /密钥/);
    db.public.profiles.custom.endpoint = address;
    const changed = new Cloud(db, post);
    assert.equal(changed.hasKey(changed.current()), false);
    await assert.rejects(
      changed.translate(changed.current().revision, source, signal()),
      /密钥/,
    );
  }
  assert.equal(calls.length, 0);
  cloud.save({ ...target, endpoint: "https://different.example.com" }, key + "2");
  assert.equal(db.keys.get(old.ref), "");
  assert.throws(() => cloud.translate(old.revision, source, signal()), /重新选择/);
  assert.equal(calls.length, 0);
  cloud.clear("custom");
  assert.equal(cloud.current(), undefined);
  assert.ok([...db.keys.values()].every((v) => !v));
});
test("old Obsidian versions retain session keys only and no secret survives reload", async () => {
  const db = store(false),
    { post } = fake(),
    cloud = new Cloud(db, post);
  cloud.save(profile, key);
  assert.equal(cloud.persistent, false);
  assert.equal(cloud.hasKey(profile), true);
  assert.doesNotMatch(JSON.stringify(db.public), /synthetic/);
  cloud.close();
  assert.equal(cloud.hasKey(profile), false);
  const next = new Cloud(db, post);
  assert.equal(next.hasKey(profile), false);
  await assert.rejects(next.translate(next.current().revision, source, signal()), /密钥/);
});
test("failed settings writes preserve the previous secret and selected service", async () => {
  const db = store(),
    { post, calls } = fake(),
    cloud = new Cloud(db, post);
  cloud.save(target, key);
  const p = cloud.current();
  db.saveLocalStorage = () => {
    throw Error("quota " + key);
  };
  assert.throws(() => cloud.save(target, key + "-replacement"), /配置/);
  assert.equal(db.keys.get(p.ref), key);
  assert.deepEqual(cloud.current(), p);
  await cloud.translate(p.revision, source, signal());
  assert.equal(calls[0].token, key);
});
test("invalid, canceled and oversized requests never leave the plugin", async () => {
  const { post, calls } = fake(),
    cloud = new Cloud(store(), post);
  assert.throws(() => cloud.save({ ...target, model: " " }, key), /模型/);
  assert.throws(() => cloud.save(profile, key + "\nheader"), /密钥/);
  cloud.save(profile, key);
  const revision = cloud.current().revision;
  for (const value of [" ", "a".repeat(limit + 1)])
    await assert.rejects(cloud.translate(revision, value, signal()), /4,000/);
  await assert.rejects(cloud.translate(revision, source, AbortSignal.abort()), /已取消/);
  assert.equal(calls.length, 0);
});
test("cancellation, provider switch, disable and unload suppress late responses and never retry", async () => {
  for (const reason of ["switch", "disable", "cancel", "close"]) {
    let finish,
      inner,
      calls = 0;
    const cloud = new Cloud(store(), async (u, k, b, job) => {
      calls++;
      inner = job;
      return new Promise((resolve) => {
        finish = resolve;
      });
    });
    cloud.save(profile, key);
    const controller = new AbortController();
    const query = cloud.translate(cloud.current().revision, source, controller.signal);
    if (reason === "switch") cloud.save(target, key + "2");
    if (reason === "disable") cloud.disable();
    if (reason === "cancel") controller.abort();
    if (reason === "close") cloud.close();
    assert.equal(inner.aborted, true);
    finish(reply());
    await assert.rejects(query, /取消/);
    assert.equal(calls, 1);
  }
});
test("absolute timeout aborts a stalled transport", async () => {
  const cloud = new Cloud(
    store(),
    async (u, k, b, job) =>
      new Promise((_, reject) => job.addEventListener("abort", () => reject(Error(key)))),
    10,
  );
  await assert.rejects(cloud.test(target, key, signal()), /超时/);
});
test("invalid responses, API failures and echoed secrets do not surface private content", async () => {
  for (const raw of [
    "invalid" + key,
    JSON.stringify({ error: { message: key } }),
    reply(" "),
    reply(key),
    reply("partial", "length"),
    reply("refused", "content_filter"),
    null,
  ]) {
    const cloud = new Cloud(store(), async () => {
      if (raw === null) throw Error(key);
      return raw;
    });
    await assert.rejects(
      cloud.test(profile, key, signal()),
      (e) => !explanation(e).includes(key) && !e.message.includes(key),
    );
  }
  assert.ok(!explanation(Error(key)).includes(key));
});
