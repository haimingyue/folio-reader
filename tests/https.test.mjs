import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:https";
import { once } from "node:events";
import * as tls from "node:tls";
import fs from "node:fs";
import path from "node:path";
import { Cloud, post } from "../src/cloud.ts";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";
import { Club } from "../src/club.ts";

// Run separately. Trust the throwaway loopback certificate only inside this test process.
test("HTTPS POST, header isolation, redirect rejection, bounded responses, timeout and status mapping", async (t) => {
  const dir = path.resolve(".test", "tls-" + Date.now());
  fs.mkdirSync(dir, { recursive: true });
  const openssl =
    process.env.OPENSSL ||
    (process.platform === "win32"
      ? "C:\\Program Files\\Git\\usr\\bin\\openssl.exe"
      : "openssl");
  execFileSync(
    openssl,
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-keyout",
      "key.pem",
      "-out",
      "cert.pem",
      "-sha256",
      "-days",
      "1",
      "-nodes",
      "-subj",
      "/CN=127.0.0.1",
      "-addext",
      "subjectAltName=IP:127.0.0.1",
    ],
    { cwd: dir, stdio: "ignore" },
  );
  const cert = fs.readFileSync(path.join(dir, "cert.pem"), "utf8");
  const privateKey = fs.readFileSync(path.join(dir, "key.pem"), "utf8");
  fs.unlinkSync(path.join(dir, "key.pem"));
  fs.unlinkSync(path.join(dir, "cert.pem"));
  fs.rmdirSync(dir);
  const saved = tls.getCACertificates();
  tls.setDefaultCACertificates([cert]);
  const requests = [];
  let code = 200,
    body = JSON.stringify({ choices: [{ message: { content: "读得慢一点。" } }] });
  const server = createServer({ cert, key: privateKey }, async (req, res) => {
    let text = "";
    req.setEncoding("utf8");
    for await (const chunk of req) text += chunk;
    requests.push({
      method: req.method,
      headers: req.headers,
      body: text ? JSON.parse(text) : null,
      url: req.url,
    });
    if (code === 0) return;
    if (code === 307) res.setHeader("Location", base + "/forbidden");
    res.writeHead(code);
    res.end(body);
  });
  t.after(() => {
    server.closeAllConnections();
    server.close();
    tls.setDefaultCACertificates(saved);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "https://127.0.0.1:" + server.address().port;
  // Public profiles do not accept local endpoints. Route this test's transport to loopback only.
  const sender = (_url, key, body, signal) =>
    post(base + "/v1/chat/completions", key, body, signal);
  const cloud = new Cloud({}, sender, 1200);
  const key = "synthetic-tls-key";
  cloud.save(
    { provider: "custom", endpoint: "https://api.example.com/v1", model: "tls-demo" },
    key,
  );
  const ask = () =>
    cloud.translate(cloud.current().revision, "Read slowly.", new AbortController().signal);
  assert.equal(await ask(), "读得慢一点。");
  const first = requests[0];
  assert.equal(first.method, "POST");
  assert.equal(first.url, "/v1/chat/completions");
  assert.equal(first.headers.authorization, "Bearer " + key);
  assert.equal(first.headers.cookie, undefined);
  assert.equal(first.headers.referer, undefined);
  assert.equal(first.body.messages[1].content, "Read slowly.");
  assert.ok(!JSON.stringify(first.body).includes(key));
  body = JSON.stringify({ error: { message: key } });
  for (const [status, expected] of [
    [307, /重定向/],
    [401, /密钥/],
    [402, /额度/],
    [403, /权限/],
    [404, /地址/],
    [413, /过长/],
    [429, /频繁/],
    [500, /不可用/],
    [504, /超时/],
    [0, /超时/],
  ]) {
    code = status;
    const count = requests.length;
    await assert.rejects(ask(), (e) => expected.test(e.message) && !e.message.includes(key));
    assert.equal(requests.length, count + 1);
  }
  code = 200;
  body = "x".repeat(600000);
  await assert.rejects(ask(), /响应过大/);
  assert.ok(!requests.some((r) => r.url === "/forbidden"));
  // Exercise the production account transport against this ephemeral server only.
  const request = https.request;
  const seen = [];
  const stub = t.mock.method(https, "request", (target, options, callback) => {
    const url = new URL(target);
    assert.equal(url.origin, "https://books-club.cn");
    assert.equal(url.search, "");
    seen.push(url.pathname);
    return request(base + url.pathname, options, callback);
  });
  syncBuiltinESMExports();
  try {
    const club = new Club({});
    const controller = new AbortController();
    const login = { id: "fake", code: "DEMO", email: "a@example.org", password: "fake-secret" };
    body = JSON.stringify({
      token_type: "bearer",
      access_token: "demo-token",
      expires_in: 100,
      user: { name: "Demo" },
    });
    await club.login(login, false, controller.signal);
    assert.equal(requests.at(-1).method, "POST");
    assert.equal(requests.at(-1).headers.authorization, undefined);
    assert.equal(requests.at(-1).body.password, login.password);
    body = JSON.stringify({ active: true, tier: "vip", expires_at: null });
    const grant = await club.authorize(controller.signal);
    assert(grant());
    const status = requests.at(-1);
    assert.equal(status.method, "GET");
    assert.equal(status.body, null);
    assert.equal(status.headers.authorization, "Bearer demo-token");
    assert.equal(status.headers.cookie, undefined);
    assert.equal(status.headers.referer, undefined);
    code = 307;
    await assert.rejects(club.authorize(controller.signal));
    assert(!grant());
    assert.deepEqual(seen, [
      "/api/auth/login",
      "/api/membership/status",
      "/api/membership/status",
    ]);
    assert(!requests.some((r) => r.url === "/forbidden"));
  } finally {
    stub.mock.restore();
    syncBuiltinESMExports();
  }
});
