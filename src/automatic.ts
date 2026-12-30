import { createHash } from "node:crypto";
import { list, record } from "./shape.ts";
import type { App, TFile } from "obsidian";
import { explanation, type Cloud, type Profile } from "./cloud.ts";
import { legacySourceQuote, type Library, type Mark } from "./core.ts";
import { classify, type SelectionInfo } from "./selection.ts";

const consentKey = "folio-reader.auto-consent.v1";
const pendingKey = "folio-reader.auto-pending.v1";
const parallel = 3;

export const states = {
  waiting: "等待翻译",
  checking: "核对原文",
  sending: "翻译中",
  writing: "正在回填",
  done: "已回填",
  failed: "翻译失败",
  paused: "已暂停",
  conflict: "内容已变化",
};
type State = keyof typeof states;
export type Work = {
  source: Mark;
  path: string;
  file?: TFile;
  target: Profile;
  state: State;
  message?: string;
  result?: string;
};
type Receipt = {
  book: string;
  id: string;
  path: string;
  epub: string;
  digest: string;
  target: Profile;
};
type Storage = Pick<App, "loadLocalStorage" | "saveLocalStorage">;
type IO = {
  check: (job: Work) => Promise<boolean>;
  fill: (job: Work, answer: string, valid: () => boolean) => Promise<boolean>;
  warn: (message: string) => void;
  recover?: (book: string, path: string, id: string) => Promise<Mark | undefined>;
};

function digest(mark: Mark) {
  // Receipts must survive upgrades, including the URI key change in 1.15.2.
  return createHash("sha256").update(legacySourceQuote(mark, mark.id)).digest("hex");
}
function destination({ provider, endpoint, model }: Profile): Profile {
  return { provider, endpoint, model };
}
function isProfile(value: unknown): value is Profile {
  return (
    record(value) &&
    (value.provider === "qwen" ||
      value.provider === "deepseek" ||
      value.provider === "custom") &&
    typeof value.endpoint === "string" &&
    typeof value.model === "string"
  );
}
function same(a?: Profile, b?: Profile) {
  return (
    !!a && !!b && a.provider === b.provider && a.endpoint === b.endpoint && a.model === b.model
  );
}
export function processing(job: Work) {
  return ["waiting", "checking", "sending", "writing"].includes(job.state);
}
export function english(kind: SelectionInfo["kind"]) {
  return kind === "word" || kind === "phrase" || kind === "passage";
}

// Only local receipts survive a restart. They point to existing marks, never
// contain another copy of the passage or an API key, and never start a request.
export class Automatic {
  private expanded = false;
  private consent?: Profile;
  private version = 0;
  private closed = false;
  private active = new Map<Work, AbortController>();
  private listeners = new Set<() => void>();
  readonly jobs: Work[] = [];
  private store: Storage;
  private data: Library;
  private io: IO;
  private cloud: Cloud;
  constructor(store: Storage, data: Library, cloud: Cloud, io: IO) {
    this.store = store;
    this.data = data;
    this.cloud = cloud;
    this.io = io;
    try {
      const saved: unknown = store.loadLocalStorage?.(consentKey);
      if (isProfile(saved) && same(saved, cloud.current())) {
        this.consent = destination(saved);
        this.expanded = "expanded" in saved && saved.expanded === true;
      } else if (saved) store.saveLocalStorage(consentKey, null);
      const pending: unknown = store.loadLocalStorage?.(pendingKey);
      if (list(pending)) for (const receipt of pending) this.restore(receipt);
    } catch {
      io.warn("无法读取双语摘录设置，请检查本机存储。");
    }
    cloud.onChange = () => {
      if (this.consent && !same(this.consent, cloud.current())) {
        this.disable();
        this.io.warn("翻译服务或模型已变更，双语自动摘录已关闭。请确认新的接收方后再开启。");
      } else this.pause("服务配置已更新，请核对后手动重试。");
    };
  }
  private restore(r: unknown) {
    if (
      !record(r) ||
      typeof r.book !== "string" ||
      typeof r.id !== "string" ||
      typeof r.digest !== "string" ||
      typeof r.path !== "string" ||
      typeof r.epub !== "string" ||
      !isProfile(r.target)
    )
      return;
    const receipt: Receipt = {
      book: r.book,
      id: r.id,
      path: r.path,
      epub: r.epub,
      digest: r.digest,
      target: r.target,
    };
    const mark = this.data.books[r.book]?.marks?.find((m) => m.id === r.id);
    if (mark && this.resume(receipt, mark)) return;
    // A merged excerpt may span several independently colored marks. Re-read
    // the original only if its entire saved digest matches this local receipt.
    void this.io
      .recover?.(receipt.book, receipt.path, receipt.id)
      .then((source) => {
        if (source && !this.closed && this.resume(receipt, source)) this.notify();
      })
      .catch(() => {
        /* A missing or edited note is never retried automatically. */
      });
  }
  private resume(r: Receipt, mark: Mark) {
    if (
      mark.book !== r.book ||
      this.jobs.some((j) => j.source.id === mark.id && j.path === r.path)
    )
      return false;
    const source = { ...mark, path: r.epub };
    if (digest(source) !== r.digest || !english(classify(source.text).kind)) return false;
    this.jobs.push({
      source,
      path: r.path,
      target: destination(r.target),
      state: "paused",
      message: "上次任务未完成，未自动重发。重试可能再次计费。",
    });
    return true;
  }
  get enabled() {
    return !this.closed && same(this.consent, this.cloud.current());
  }
  enable(approved: Profile) {
    if (
      this.closed ||
      !this.data.auto ||
      !same(approved, this.cloud.current()) ||
      !this.cloud.hasKey(approved)
    )
      throw Error("请先开启高亮即摘录，并核对当前翻译服务和密钥。");
    try {
      this.store.saveLocalStorage(consentKey, { ...destination(approved), expanded: true });
    } catch {
      throw Error("无法保存确认信息，请检查 Obsidian 版本和本机存储。");
    }
    this.consent = destination(approved);
    this.expanded = true;
    this.notify();
  }
  disable() {
    this.consent = undefined;
    try {
      this.store.saveLocalStorage(consentKey, null);
    } catch {
      this.io.warn("本次已关闭自动翻译，无法保存设置。请在重启前检查本机存储。");
    }
    this.pause("双语自动摘录已关闭。");
  }
  setAuto(value: boolean) {
    this.data.auto = value;
    if (!value) this.pause("高亮即摘录已关闭。");
    else this.notify();
  }
  // Capture consent when the user highlights, not when a slow vault finishes writing.
  ticket(kind: SelectionInfo["kind"]) {
    if (this.enabled && this.data.auto && english(kind)) return this.version;
  }
  accepts(ticket: number | undefined, mark: Pick<Mark, "text">, expanded: boolean) {
    return (
      ticket !== undefined &&
      ticket === this.ticket(classify(mark.text).kind) &&
      (!expanded || this.expanded)
    );
  }
  needsExpandedConsent(ticket: number, merged: Pick<Mark, "text" | "cfi">, selection: Mark) {
    return (
      merged.cfi !== selection.cfi && !this.expanded && this.accepts(ticket, merged, false)
    );
  }
  supersede(path: string, ids: Set<string>) {
    let changed = false;
    for (let i = this.jobs.length - 1; i >= 0; i--) {
      const job = this.jobs[i];
      if (
        job.path !== path ||
        !ids.has(job.source.id) ||
        (job.state === "conflict" && job.result)
      )
        continue;
      const controller = this.active.get(job);
      this.active.delete(job);
      controller?.abort();
      this.jobs.splice(i, 1);
      changed = true;
    }
    if (changed) this.schedule();
  }
  submit(ticket: number, mark: Mark, file: TFile) {
    if (
      ticket === undefined ||
      ticket !== this.ticket(classify(mark.text).kind) ||
      !this.consent ||
      this.jobs.some(
        (j) => j.source.id === mark.id && j.path === file.path && j.state !== "conflict",
      )
    )
      return;
    this.jobs.unshift({
      source: { ...mark },
      file,
      path: file.path,
      target: this.consent,
      state: "waiting",
    });
    this.schedule();
  }
  canRetry(job: Work) {
    return (
      (job.state === "failed" || job.state === "paused") &&
      this.enabled &&
      this.data.auto &&
      same(job.target, this.consent) &&
      this.jobs.includes(job)
    );
  }
  retry(job: Work) {
    if (!this.canRetry(job)) return;
    job.state = "waiting";
    job.message = undefined;
    this.schedule();
  }
  dismiss(job: Work) {
    const index = this.jobs.indexOf(job);
    if (index < 0 || processing(job)) return;
    this.jobs.splice(index, 1);
    this.save();
    this.notify();
  }
  subscribe(callback: () => void) {
    this.listeners.add(callback);
    return () => {
      this.listeners.delete(callback);
    };
  }
  private notify() {
    for (const draw of this.listeners) draw();
  }
  private save() {
    const records: Receipt[] = this.jobs
      .filter((j) => processing(j) || j.state === "failed" || j.state === "paused")
      .map(({ source, file, path, target }) => ({
        book: source.book,
        id: source.id,
        path: file?.path ?? path,
        epub: source.path,
        digest: digest(source),
        target,
      }));
    try {
      this.store.saveLocalStorage(pendingKey, records.length ? records : null);
      return true;
    } catch {
      this.io.warn("无法保存翻译任务记录，请检查本机存储。");
      return false;
    }
  }
  renamed(oldPath: string, newPath: string) {
    let changed = false;
    for (const job of this.jobs) {
      if (job.path === oldPath || job.path.startsWith(oldPath + "/")) {
        job.path = newPath + job.path.slice(oldPath.length);
        changed = true;
      }
    }
    if (changed) {
      this.save();
      this.notify();
    }
  }
  private pause(message: string) {
    this.version++;
    for (const job of this.jobs)
      if (processing(job)) {
        job.state = "paused";
        job.message = message + " 未自动重发，已发出的请求可能计费。";
      }
    for (const task of this.active.values()) task.abort();
    this.active.clear();
    this.notify();
  }
  close() {
    this.closed = true;
    this.cloud.onChange = undefined;
    this.listeners.clear();
    this.pause("插件已关闭。");
  }
  private schedule() {
    if (!this.save()) {
      for (const job of this.jobs)
        if (job.state === "waiting") {
          job.state = "failed";
          job.message = "任务记录保存失败，未发送。";
        }
    }
    this.pump();
  }
  private pump() {
    if (this.closed) return;
    while (this.active.size < parallel) {
      let job: Work | undefined;
      for (let i = this.jobs.length - 1; i >= 0; i--)
        if (this.jobs[i].state === "waiting") {
          job = this.jobs[i];
          break;
        }
      if (!job) break;
      const controller = new AbortController();
      this.active.set(job, controller);
      job.state = "checking";
      void this.run(job, controller);
    }
    this.notify();
  }
  private async run(job: Work, task: AbortController) {
    const current = () => this.active.get(job) === task && !task.signal.aborted;
    const allowed = () =>
      current() && this.enabled && this.data.auto && same(job.target, this.consent);
    let answer: string | undefined;
    try {
      const intact = await this.io.check(job);
      if (!current()) return;
      if (!intact) {
        job.state = "conflict";
        job.message = "目标已变化或已有译文，未发送。";
        return;
      }
      const service = this.cloud.current();
      if (!allowed() || !service || !same(service, job.target)) {
        job.state = "paused";
        job.message = "开关或翻译服务已变化，未发送。";
        return;
      }
      job.state = "sending";
      this.notify();
      if (!allowed()) return;
      answer = await this.cloud.translate(service.revision, job.source.text, task.signal);
      if (!allowed()) return;
      job.state = "writing";
      this.notify();
      const written = await this.io.fill(job, answer, allowed);
      if (!current()) return;
      if (written) {
        job.state = "done";
        const completed = this.jobs.filter((j) => j.state === "done");
        if (completed.length > 10) this.jobs.splice(this.jobs.indexOf(completed.at(-1)!), 1);
      } else {
        job.state = "conflict";
        job.message = "原文、回链或目标已变化，未覆盖笔记。";
        job.result = answer;
      }
    } catch (error) {
      if (!current()) return;
      const checking = job.state === "checking";
      job.state = answer ? "conflict" : "failed";
      job.result = answer;
      job.message = answer
        ? "无法确认译文已保存，请核对笔记。"
        : checking
          ? "无法读取原摘录，请核对笔记。"
          : explanation(error);
    } finally {
      if (current()) {
        this.active.delete(job);
        this.save();
        this.pump();
      }
    }
  }
}
