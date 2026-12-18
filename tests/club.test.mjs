import { test } from "node:test";
import assert from "node:assert/strict";
import { Club, membership } from "../src/club.ts";
import { AnkiClient } from "../src/anki.ts";

const credentials = {
  email: "a@example.org",
  password: "example-only",
  id: "image-id",
  code: "ABCDE",
};
const token = "session-for-tests";
const attempt = "a".repeat(48);
const user = {
  name: "Demo",
  is_admin: true,
  membership: { tier: "svip", active: true, expires_at: null },
};
const signed = { user, access_token: token, token_type: "bearer", expires_in: 300 };
const ack = (data) => ({ status: 200, data });
const mark = (tier) => ({ active: true, tier, expires_at: null });
function fixture() {
  const store = new Map();
  const secretStorage = {
    getSecret: (k) => store.get(k) ?? null,
    setSecret: (k, v) => store.set(k, v),
  };
  const calls = [];
  const f = { store, calls, secretStorage, reply: ack({ active: false }), login: ack(signed) };
  const transport = async (route, signal, payload, key) => {
    calls.push([route, payload, key]);
    if (route === "/auth/captcha")
      return ack({ captcha_id: "image-id", image: "data:image/svg+xml;base64,PHN2Zy8+" });
    if (route === "/auth/login") return f.login;
    if (route === "/auth/sms/start") return ack({ attempt_id: attempt, resend_after: 60 });
    if (route === "/auth/sms/complete") return f.sms;
    if (route === "/membership/status")
      return typeof f.reply === "function" ? f.reply() : f.reply;
    throw Error("Unexpected endpoint");
  };
  const control = new AbortController();
  f.make = () => new Club({ secretStorage }, transport);
  f.club = f.make();
  f.loginNow = (remember = false) => f.club.login(credentials, remember, control.signal);
  f.authorize = () => f.club.authorize(control.signal);
  f.control = control;
  return f;
}

test("only current VIP and SVIP, including permanent and offset-aware expiry", () => {
  const now = Date.parse("2026-12-18T00:00:00Z");
  for (const tier of ["vip", "svip"]) {
    assert.equal(membership(mark(tier), now).tier, tier);
    assert.equal(
      membership({ ...mark(tier), expires_at: "2026-12-18T08:00:00+08:00" }, now),
      undefined,
    );
    assert.equal(
      membership({ ...mark(tier), expires_at: "2026-12-18T08:00:01.176221+08:00" }, now).tier,
      tier,
    );
    assert.equal(
      membership({ ...mark(tier), starts_at: "2027-01-01T00:00:00Z" }, now),
      undefined,
    );
    assert.equal(membership({ active: false, scheduled: [mark(tier)] }, now), undefined);
  }
  for (const raw of [
    null,
    {},
    { active: "yes" },
    mark("other"),
    { active: true, tier: "vip" },
    { ...mark("vip"), expires_at: "broken" },
  ])
    assert.throws(() => membership(raw));
});
test("no requests at startup, email login and captcha never store password, authorization only carries token", async () => {
  const f = fixture();
  await assert.rejects(f.authorize(), /登录/);
  assert.equal(f.calls.length, 0);
  assert.equal((await f.club.captcha(f.control.signal)).id, "image-id");
  await f.loginNow();
  assert.equal(f.store.size, 0);
  assert.deepEqual(f.calls[1], [
    "/auth/login",
    {
      email: credentials.email,
      password: credentials.password,
      captcha_id: credentials.id,
      captcha_code: credentials.code,
    },
    undefined,
  ]);
  assert.equal(f.club.level, "SVIP");
  await assert.rejects(f.authorize(), /VIP/);
  assert.equal(f.club.level, "无有效会员");
  assert.deepEqual(f.calls.at(-1), ["/membership/status", undefined, token]);
});
test("explicit remember restores login in SecretStorage, never restores membership, logout clears", async () => {
  const f = fixture();
  await f.loginNow(true);
  assert.equal(f.store.size, 1);
  const secret = JSON.parse([...f.store.values()][0]);
  assert.deepEqual(Object.keys(secret).sort(), ["name", "token", "until"]);
  f.club.close();
  f.club = f.make();
  assert(f.club.signedIn);
  assert.equal(f.club.level, "待验证");
  assert.equal(f.calls.length, 1);
  await assert.rejects(f.authorize(), /VIP/);
  f.club.logout();
  assert.equal(f.make().signedIn, false);
});
test("SMS login is for an existing account only. No signup, binding or payment requests", async () => {
  const f = fixture();
  const signal = f.control.signal;
  await assert.rejects(f.club.sms("123", signal));
  assert.equal(f.calls.length, 0);
  const challenge = await f.club.sms("13800000000", signal);
  const input = { id: challenge.id, code: "123456" };
  f.sms = ack({ state: "unbound", phone_proof: "discard" });
  await assert.rejects(f.club.login(input, false, signal), /未绑定/);
  assert(!f.club.signedIn);
  f.sms = ack({ ...signed, state: "authenticated" });
  await f.club.login(input, false, signal);
  assert(f.club.signedIn);
  assert.deepEqual(
    f.calls.map((x) => x[0]),
    ["/auth/sms/start", "/auth/sms/complete", "/auth/sms/complete"],
  );
  assert.deepEqual(f.calls[0][1], { purpose: "access", phone: "13800000000" });
  assert.deepEqual(f.calls[1][1], { attempt_id: attempt, code: input.code });
});
test("VIP then SVIP authorize separate writes, revocation closes old grants including before a reset", async () => {
  const f = fixture();
  await f.loginNow();
  const outbound = [];
  const client = new AnkiClient(
    "http://localhost:8765",
    "anki-key",
    async (url, key, action, params) => {
      assert.equal(key, "anki-key");
      assert(!JSON.stringify(params).includes(token));
      outbound.push(action);
      return null;
    },
    f.authorize,
  );
  f.reply = ack(mark("vip"));
  const first = await client.beginWrite(() => true);
  await first.send("updateNoteFields", {});
  await first.send("addTags", {});
  assert.equal(f.calls.length, 2);
  f.reply = ack(mark("svip"));
  const next = await client.beginWrite(() => true);
  assert.throws(() => first.send("forgetCards", {}));
  await next.send("addNote", {});
  f.reply = ack({ active: false });
  await assert.rejects(
    client.beginWrite(() => true),
    /VIP/,
  );
  assert.throws(() => next.send("unsuspend", {}));
  assert.deepEqual(outbound, ["updateNoteFields", "addTags", "addNote"]);
});
test("raw read operations and unconfigured clients cannot write, even with no modal", async () => {
  const calls = [];
  const api = new AnkiClient("http://localhost:8765", "", async (url, key, action) => {
    calls.push(action);
    return [{ canAdd: true }];
  });
  for (const name of [
    "addNote",
    "updateNoteFields",
    "addTags",
    "forgetCards",
    "unsuspend",
    "unknown",
  ])
    assert.throws(() => api.call(name, {}), /只读/);
  await assert.rejects(
    api.add({}, () => true),
    /登录/,
  );
  assert.deepEqual(calls, ["canAddNotesWithErrorDetail"]);
});
test("no cached access on error, invalid credentials clear the session and errors never reflect provider bodies", async () => {
  for (const status of [302, 401, 403, 429, 500, 503]) {
    const f = fixture();
    await f.loginNow(true);
    f.reply = ack(mark("vip"));
    const valid = await f.authorize();
    f.reply = { status, data: { detail: token } };
    await assert.rejects(f.authorize(), (e) => !e.message.includes(token));
    assert(!valid());
    assert.equal(f.make().signedIn, ![401, 403].includes(status));
  }
  const f = fixture();
  await f.loginNow();
  f.reply = () => {
    throw Error(token);
  };
  await assert.rejects(f.authorize(), /无法连接/);
});
test("closing, aborting and logout during a membership lookup cannot authorize a late response", async () => {
  for (const action of ["abort", "close", "logout"]) {
    const f = fixture();
    await f.loginNow();
    let finish;
    f.reply = () =>
      new Promise((r) => {
        finish = r;
      });
    const pending = f.authorize();
    if (action === "abort") f.control.abort();
    else f.club[action]();
    finish(ack(mark("svip")));
    await assert.rejects(pending, /取消/);
  }
});
test("expired sessions, invalid login or failed secret storage do not grant persistent access", async () => {
  const f = fixture();
  f.login = ack({ ...signed, expires_in: 0 });
  await assert.rejects(f.loginNow(true));
  assert(!f.club.signedIn);
  f.login = ack(signed);
  f.secretStorage.setSecret = () => {
    throw Error("no access");
  };
  await f.loginNow(true);
  assert(f.club.warning);
  assert(!f.make().signedIn);
});
