import { request } from "node:https";
import * as timers from "node:timers";
import { record } from "./shape.ts";

const origin = "https://books-club.cn/api";
const secretName = "folio-reader-books-club-session";
const lost = "登录已失效，请重新登录 Books-Club。";
const unavailable = "暂时无法连接 Books-Club，请检查网络后重试。";
const invalid = "Books-Club 返回异常，请重试。";
const cancelled = "已取消验证。";
type Route =
  | "/auth/captcha"
  | "/auth/login"
  | "/auth/sms/start"
  | "/auth/sms/complete"
  | "/membership/status";
type Transport = (
  route: Route,
  signal: AbortSignal,
  payload?: object,
  token?: string,
) => Promise<{ status: number; data: unknown }>;
type Store = {
  secretStorage?: {
    getSecret(name: string): string | null;
    setSecret(name: string, value: string): void;
  };
};
type Session = { token: string; name: string; until: number };
type Access = { tier: "vip" | "svip"; until: number };

// A fixed HTTPS origin and no redirects. The access token is used only on the
// status request. Never include arbitrary remote error bodies in the UI.
const send: Transport = (route, signal, payload, token) =>
  new Promise((resolve, reject) => {
    const data = payload ? JSON.stringify(payload) : "";
    const headers: Record<string, string> = {
      Accept: "application/json",
      "Cache-Control": "no-store",
    };
    if (data) {
      headers["Content-Type"] = "application/json";
      headers["Content-Length"] = String(Buffer.byteLength(data));
    }
    if (route === "/membership/status" && token) headers.Authorization = "Bearer " + token;
    const req = request(
      origin + route,
      { method: data ? "POST" : "GET", headers, agent: false, signal },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status !== 200) {
          res.destroy();
          resolve({ status, data: null });
          return;
        }
        let size = 0;
        const parts: Buffer[] = [];
        res.on("error", () => reject(Error(unavailable)));
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > 128 * 1024) {
            res.destroy();
            reject(Error(invalid));
            return;
          }
          parts.push(chunk);
        });
        res.on("end", () => {
          try {
            const result: unknown = JSON.parse(Buffer.concat(parts).toString("utf8"));
            resolve({ status, data: result });
          } catch {
            reject(Error(invalid));
          }
        });
      },
    );
    const timer = timers.setTimeout(() => req.destroy(), 15000);
    req.on("close", () => timers.clearTimeout(timer));
    req.on("error", () => reject(Error(unavailable)));
    req.end(data);
  });

function time(raw: unknown) {
  if (
    typeof raw !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(raw)
  )
    throw Error(invalid);
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) throw Error(invalid);
  return ms;
}

// Ignore future scheduled entitlements. Only the server's current entitlement counts.
export function membership(raw: unknown, now = Date.now()): Access | undefined {
  if (!record(raw) || typeof raw.active !== "boolean") throw Error(invalid);
  if (!raw.active) return;
  if (raw.tier !== "vip" && raw.tier !== "svip") throw Error(invalid);
  if (raw.starts_at != null && time(raw.starts_at) > now) return;
  const until = raw.expires_at === null ? Infinity : time(raw.expires_at);
  if (until > now) return { tier: raw.tier, until };
}
function session(raw: unknown): Session {
  if (
    !record(raw) ||
    typeof raw.token !== "string" ||
    !/^[A-Za-z0-9._~-]{1,8192}$/.test(raw.token) ||
    typeof raw.until !== "number" ||
    !Number.isSafeInteger(raw.until) ||
    raw.until <= Date.now() ||
    typeof raw.name !== "string"
  )
    throw Error(lost);
  return { token: raw.token, until: raw.until, name: raw.name.slice(0, 48) };
}
function positive(raw: unknown) {
  if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw <= 0) throw Error(invalid);
  return raw;
}

export class Club {
  private store: Store;
  private transport: Transport;
  private current?: Session;
  private access?: Access;
  private revision = 0;
  private closed = false;
  private checking = 0;
  private known = false;
  private remembered = false;
  warning = "";
  constructor(store: Store, transport: Transport = send) {
    this.store = store;
    this.transport = transport;
    try {
      const saved = store.secretStorage?.getSecret(secretName);
      if (saved) {
        this.remembered = true;
        this.current = session(JSON.parse(saved));
      }
    } catch {
      this.warning = "无法恢复登录，请重新登录。";
      if (this.remembered) this.logout();
    }
  }
  get persistent() {
    return (
      typeof this.store.secretStorage?.setSecret === "function" &&
      typeof this.store.secretStorage?.getSecret === "function"
    );
  }
  get signedIn() {
    return !!this.current && this.current.until > Date.now() && !this.closed;
  }
  get name() {
    return this.signedIn ? this.current?.name : "";
  }
  get active() {
    return this.signedIn && this.known && !!this.access && this.access.until > Date.now();
  }
  get level() {
    if (!this.signedIn) return "未登录";
    if (!this.known) return "待验证";
    if (!this.access) return "无有效会员";
    if (this.access.until <= Date.now()) return "会员已到期";
    return this.access.tier === "vip" ? "VIP" : "SVIP";
  }
  get expiry() {
    if (!this.signedIn || !this.known || !this.access) return "";
    return this.access.until === Infinity
      ? "永久有效"
      : new Date(this.access.until).toLocaleString() + " 到期";
  }
  private async call(route: Route, signal: AbortSignal, body?: object, token?: string) {
    const revision = this.revision;
    if (signal.aborted || this.closed) throw Error(cancelled);
    const reply = await this.transport(route, signal, body, token).catch(() => {
      throw Error(signal.aborted ? cancelled : unavailable);
    });
    if (signal.aborted || this.closed || this.revision !== revision) throw Error(cancelled);
    const { status, data } = reply;
    if (status === 401 || status === 403) {
      if (token) {
        this.logout();
        throw Error(lost);
      }
      throw Error(
        route === "/auth/login"
          ? "邮箱、密码或图形验证码有误，或账号不可用。"
          : "登录验证失败，请检查账号和验证码。",
      );
    }
    if (status === 429) throw Error("请求过于频繁，请稍后重试。");
    if (status === 400 || status === 422 || status === 409)
      throw Error("请核对登录信息及验证码。");
    if (status !== 200)
      throw Error(
        status === 503 && route.startsWith("/auth/sms/")
          ? "短信服务不可用，请尝试邮箱登录。"
          : unavailable,
      );
    if (!record(data)) throw Error(invalid);
    return data;
  }
  async captcha(signal: AbortSignal) {
    const r = await this.call("/auth/captcha", signal);
    if (
      typeof r.captcha_id !== "string" ||
      !r.captcha_id ||
      typeof r.image !== "string" ||
      !/^data:image\/(?:svg\+xml|png|jpeg);base64,[A-Za-z0-9+/]+=*$/.test(r.image)
    )
      throw Error(invalid);
    return { id: r.captcha_id, image: r.image };
  }
  async sms(phone: string, signal: AbortSignal) {
    if (!/^(?:\+86)?1[3-9]\d{9}$/.test(phone.trim()))
      throw Error("请输入已绑定的中国大陆手机号。");
    const r = await this.call("/auth/sms/start", signal, {
      purpose: "access",
      phone: phone.trim(),
    });
    if (typeof r.attempt_id !== "string" || !/^[a-f0-9]{48}$/.test(r.attempt_id))
      throw Error(invalid);
    return { id: r.attempt_id, retry: positive(r.resend_after) };
  }
  async login(
    input:
      | { email: string; password: string; id: string; code: string }
      | { id: string; code: string },
    remember: boolean,
    signal: AbortSignal,
  ) {
    const email = "email" in input;
    if (!input.id || !input.code.trim()) throw Error("请先获取并输入验证码。");
    if (email && (!input.email.trim() || !input.password)) throw Error("请输入邮箱和密码。");
    if (!email && !/^\d{6}$/.test(input.code.trim())) throw Error("请输入六位短信验证码。");
    const r = email
      ? await this.call("/auth/login", signal, {
          email: input.email.trim(),
          password: input.password,
          captcha_id: input.id,
          captcha_code: input.code.trim(),
        })
      : await this.call("/auth/sms/complete", signal, {
          attempt_id: input.id,
          code: input.code.trim(),
        });
    if (!email && r.state === "unbound")
      throw Error("该手机号尚未绑定，请在 Books-Club 官网绑定已有账号。");
    if ((!email && r.state !== "authenticated") || r.token_type !== "bearer" || !record(r.user))
      throw Error(invalid);
    const next = session({
      token: r.access_token,
      until: Date.now() + positive(r.expires_in) * 1000,
      name: r.user.name,
    });
    if (signal.aborted || this.closed) throw Error(cancelled);
    this.logout();
    this.current = next;
    // Login metadata is for display only. Each write obtains fresh server approval.
    try {
      this.access = membership(r.user.membership);
      this.known = true;
    } catch {
      this.known = false;
    }
    const storage = this.store.secretStorage;
    if (remember && this.persistent && storage) {
      const saved = JSON.stringify(next);
      try {
        this.remembered = true;
        storage.setSecret(secretName, saved);
        if (storage.getSecret(secretName) !== saved) throw Error();
        this.warning = "";
      } catch {
        this.warning = "无法记住登录，仅在本次会话使用。";
        this.forget();
      }
    }
  }
  private forget() {
    if (!this.remembered) return;
    try {
      const storage = this.store.secretStorage;
      if (!storage) throw Error();
      storage.setSecret(secretName, "");
      if (storage.getSecret(secretName)) throw Error();
      this.remembered = false;
    } catch {
      this.warning = "请在 Obsidian 密钥管理中清除 " + secretName + "。";
    }
  }
  private clear() {
    this.current = undefined;
    this.access = undefined;
    this.known = false;
    this.revision++;
    this.checking++;
  }
  logout() {
    this.clear();
    this.warning = "";
    this.forget();
  }
  close() {
    this.closed = true;
    this.clear();
  }
  async refresh(signal: AbortSignal) {
    const identity = this.current;
    if (!identity || !this.signedIn) {
      this.logout();
      throw Error(lost);
    }
    const check = ++this.checking;
    this.known = false;
    this.access = undefined;
    const reply = await this.call("/membership/status", signal, undefined, identity.token);
    if (
      check !== this.checking ||
      this.current !== identity ||
      signal.aborted ||
      !this.signedIn
    )
      throw Error(cancelled);
    this.access = membership(reply);
    this.known = true;
    return this.access;
  }
  async authorize(signal: AbortSignal) {
    const result = await this.refresh(signal);
    if (!result) throw Error("发送和更新卡片需要有效的 VIP 或 SVIP。草稿已保留。");
    const version = this.revision;
    const check = this.checking;
    const deadline = Math.min(Date.now() + 60000, result.until);
    return () =>
      !signal.aborted &&
      version === this.revision &&
      check === this.checking &&
      this.signedIn &&
      Date.now() < deadline;
  }
}
