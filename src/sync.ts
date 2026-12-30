import { Modal, Notice, Setting, TFile, type App } from "obsidian";
import type Folio from "./main";
import { displayName, type ResumeMode } from "./positions";
import type { RecordBook } from "./core";
import {
  bookId,
  decode,
  deviceId,
  edit,
  encode,
  initial,
  join,
  maxBytes,
  observe,
  project,
  syncFolder,
  type Cache,
} from "./highlights";

const preference = "folio-reader.highlight-sync.v1";
const standard = "Folio Reader";
type Pref = {
  device: string;
  folder: string;
  enabled: boolean;
  configured?: boolean;
  mode?: ResumeMode;
  name?: string;
};
type Viewed = ReturnType<typeof observe>;
function options(app: App): Pref {
  const stored = app.loadLocalStorage(preference) as Partial<Pref> | null;
  if (
    stored &&
    typeof stored.device === "string" &&
    deviceId.test(stored.device) &&
    typeof stored.folder === "string"
  ) {
    try {
      return {
        device: stored.device,
        folder: syncFolder(stored.folder),
        enabled: stored.enabled === true,
        mode: stored.mode === "ask" || stored.mode === "auto" ? stored.mode : undefined,
        name: typeof stored.name === "string" ? stored.name.slice(0, 40) : "",
        configured: true,
      };
    } catch {
      /* Never write to a malformed stored folder. */
    }
  }
  return { device: crypto.randomUUID().replace(/-/g, ""), folder: standard, enabled: false };
}
function same(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b);
}
function filename(name: string) {
  return /^[a-f0-9]{32}\.json$/.test(name);
}
export class HighlightSync {
  private config: Pref;
  private views = new Map<string, Viewed>();
  private opening = new Set<string>();
  private blocked = new Set<string>();
  private timer = 0;
  private queued = new Set<string>();
  private all = false;
  private ready = false;
  private closed = false;
  private generation = 0;
  private lastError = "";
  private changed?: () => void;
  status = "等待检查本地文件";
  constructor(private host: Folio) {
    this.config = options(host.app);
    if (this.config.configured) this.prepare();
  }
  get enabled() {
    return this.config.enabled;
  }
  get mode() {
    return this.config.mode;
  }
  get deviceName() {
    return displayName(this.config.name ?? "", this.device);
  }
  async configureProgress(mode: ResumeMode | undefined, name: string, folder: string) {
    if (this.closed) return;
    const path = syncFolder(folder);
    if ((this.mode || this.enabled) && path !== this.folder)
      throw Error("请先关闭高亮和进度同步再更换目录");
    if (this.host.app.vault.getFileByPath(path)) throw Error("同步目录已被同名文件占用");
    const next = { ...this.config, mode, name: displayName(name, this.device), folder: path };
    this.host.app.saveLocalStorage(preference, next);
    this.config = next;
    await this.host.progress.changed();
    this.changed?.();
  }
  get progressStatus() {
    return this.host.progress.status;
  }
  async checkFiles() {
    if (this.enabled) await this.run(true);
    if (this.mode) await this.host.progress.run();
    this.changed?.();
  }
  get folder() {
    return this.config.folder;
  }
  get root() {
    return this.folder + "/Highlights";
  }
  get device() {
    return this.config.device;
  }
  listen(refresh?: () => void) {
    this.changed = refresh;
  }
  private message(s: string) {
    this.status = s;
    this.changed?.();
  }
  private failure(e: unknown) {
    const msg =
      "高亮同步未完成，已保留本机记录。" +
      (e instanceof Error ? e.message : "请检查文件夹权限");
    this.message(msg);
    if (this.lastError !== msg) new Notice(msg, 9000);
    this.lastError = msg;
  }
  start() {
    if (this.ready || this.closed) return;
    this.ready = true;
    const vault = this.host.app.vault;
    const incoming = (file: { path: string }) => {
      if (!this.enabled || !file.path.startsWith(this.root + "/")) return;
      const [hash, name, extra] = file.path.slice(this.root.length + 1).split("/");
      if (!extra && bookId.test(hash) && filename(name)) this.schedule(hash);
    };
    this.host.registerEvent(vault.on("create", incoming));
    this.host.registerEvent(vault.on("modify", incoming));
    this.host.registerEvent(vault.on("rename", incoming));
    if (this.enabled) this.schedule();
  }
  close() {
    this.closed = true;
    this.generation++;
    window.clearTimeout(this.timer);
    this.changed = undefined;
  }
  async configure(enabled: boolean, folder: string) {
    if (this.closed) return;
    const path = syncFolder(folder);
    if ((this.enabled || this.mode) && path !== this.folder)
      throw Error("请先关闭高亮和进度同步再更换目录");
    if (enabled && this.host.app.vault.getFileByPath(path))
      throw Error("同步目录已被同名文件占用");
    const next = { ...this.config, enabled, folder: path, configured: true };
    this.host.app.saveLocalStorage(preference, next);
    this.config = next;
    this.generation++;
    window.clearTimeout(this.timer);
    this.queued.clear();
    this.all = false;
    this.opening.clear();
    if (!enabled) {
      this.message("已关闭，原有同步文件和本机高亮均保留");
      return;
    }
    this.prepare();
    await this.host.persist();
    await this.run(true);
  }
  private prepare() {
    this.views.clear();
    this.blocked.clear();
    for (const [hash, b] of Object.entries(this.host.data.books)) {
      if (!bookId.test(hash)) continue;
      try {
        const cache = b.highlightCache;
        if (cache?.folder === this.folder) {
          // Validate the local cache too. A vault may also sync plugin settings.
          cache.entries = join(
            decode(encode(hash, this.device, cache.entries), hash, this.device),
          );
          this.views.set(hash, observe(b.marks, cache.groups));
        } else if (this.enabled) {
          if (b.marks.length)
            b.highlightCache = { folder: this.folder, entries: initial(hash, b.marks) };
          this.views.set(hash, observe(b.marks));
        }
      } catch (e) {
        this.blocked.add(hash);
        this.failure(e);
      }
    }
  }
  opened(hash: string) {
    if (this.enabled) {
      this.opening.add(hash);
      this.schedule(hash);
    }
  }
  // Capture local edits synchronously with the normal data.json save. A quit
  // before the debounced vault write is retried from this cache on next load.
  capture() {
    if (!this.config.configured || this.closed) return;
    for (const [hash, b] of Object.entries(this.host.data.books)) {
      if (!bookId.test(hash) || this.blocked.has(hash)) continue;
      // Paused devices retain edits locally, but never touch the vault replicas.
      if (!this.enabled && b.highlightCache?.folder !== this.folder) continue;
      const old = this.views.get(hash) ?? observe([]);
      if (!b.marks.length && !old.size) continue;
      if (
        old.size === b.marks.length &&
        b.marks.every((m) => old.get(m.cfi)?.color === m.color)
      )
        continue;
      try {
        const cache = b.highlightCache;
        const delta = edit(
          hash,
          this.device,
          cache?.folder === this.folder ? cache.entries : [],
          old,
          b.marks,
        );
        if (!delta) continue;
        b.highlightCache = { folder: this.folder, ...delta };
        this.views.set(hash, observe(b.marks, delta.groups));
        this.schedule(hash);
      } catch (e) {
        this.failure(e);
      }
    }
  }
  private schedule(hash?: string) {
    if (!this.enabled || this.closed) return;
    if (hash) this.queued.add(hash);
    else this.all = true;
    if (!this.ready || this.timer) return;
    this.timer = window.setTimeout(() => {
      this.timer = 0;
      void this.run();
    }, 350);
  }
  run(manual = false) {
    if (!this.enabled || this.closed) return Promise.resolve();
    const generation = this.generation;
    const valid = () => generation === this.generation && !this.closed;
    return this.host.serializeSync(async () => {
      if (!valid()) return;
      window.clearTimeout(this.timer);
      this.timer = 0;
      const hashes = this.queued;
      this.queued = new Set();
      const vault = this.host.app.vault;
      const full = manual || this.all;
      if (full) {
        this.all = false;
        for (const [hash, b] of Object.entries(this.host.data.books))
          if (bookId.test(hash) && (b.marks.length || b.highlightCache)) hashes.add(hash);
        for (const child of vault.getFolderByPath(this.root)?.children ?? [])
          if (bookId.test(child.name)) hashes.add(child.name);
      }
      let errors = 0,
        updated = false;
      for (const hash of hashes) {
        if (!valid()) return;
        try {
          if (this.blocked.has(hash)) throw Error("本机高亮缓存无效，请检查备份");
          const rebuild = this.opening.delete(hash) || full;
          if (
            await this.reconcile(hash, valid, rebuild, () => {
              errors++;
            })
          )
            updated = true;
        } catch (e) {
          if (valid()) {
            errors++;
            this.failure(e);
          }
        }
      }
      if (!valid()) return;
      if (updated) await this.host.persist();
      if (!errors) {
        const count = Object.values(this.host.data.books).reduce(
          (sum, b) => sum + b.marks.length,
          0,
        );
        this.lastError = "";
        this.message("本机 " + count + " 条高亮 · 上次检查 " + new Date().toLocaleTimeString());
        if (manual) new Notice("已合并本地可见的高亮文件。设备间传输由仓库同步工具完成。");
      }
    });
  }
  private async reconcile(
    hash: string,
    valid: () => boolean,
    rebuild: boolean,
    report: () => void,
  ) {
    const vault = this.host.app.vault;
    const folder = this.root + "/" + hash;
    const path = folder + "/" + this.device + ".json";
    const local = this.host.data.books[hash];
    const cached = local?.highlightCache;
    const cache = cached?.folder === this.folder ? cached : undefined;
    let entries = cache?.entries ?? initial(hash, local?.marks ?? []);
    let own: string | undefined;
    let failed = false;
    const files = [...(vault.getFolderByPath(folder)?.children ?? [])];
    for (const file of files) {
      if (!(file instanceof TFile) || !filename(file.name)) continue;
      try {
        if (file.stat.size > maxBytes) throw Error("高亮文件过大");
        const raw = await vault.read(file);
        const other = decode(raw, hash, file.basename);
        entries = join(entries, other);
        if (file.path === path) own = raw;
      } catch {
        if (file.path === path) throw Error("本机高亮文件无法读取，请检查或恢复 " + path);
        failed = true;
      }
    }
    if (!valid()) return false;
    // A damaged replica never becomes an empty replica or blocks valid peers.
    if (failed) {
      report();
      this.failure(Error("已跳过格式异常的高亮文件，请检查 " + folder));
    }
    if (!entries.length) return false;
    const live = () =>
      valid() && this.host.data.books[hash] === local && local?.highlightCache === cached;
    if (!live()) {
      this.schedule(hash);
      return false;
    }
    const first = entries.find((r) => r.value)?.value;
    const b: RecordBook = local ?? { path: first?.path ?? "", marks: [] };
    const reader = this.host.readers(b)[0];
    const book = reader?.edition;
    const resolve =
      book?.hash === hash && this.host.data.merge
        ? (index: number) => book.detachedRanges(index, b.path)
        : undefined;
    const incoming = !cache || !same(cache.entries, entries);
    const needsView = incoming || (rebuild && !!book);
    const view = needsView
      ? await project(hash, b.path, entries, b.marks, resolve, b.mergeAdjacent)
      : undefined;
    if (!live()) {
      this.schedule(hash);
      return false;
    }
    const text = encode(hash, this.device, entries);
    // Every writer owns exactly one file. Never clobber a concurrently
    // restored file, an unexpected file type, or a malformed local snapshot.
    if (own !== text) {
      if (!vault.getFolderByPath(folder)) {
        try {
          await vault.createFolder(folder);
        } catch (e) {
          if (!vault.getFolderByPath(folder)) throw e;
        }
      }
      if (!live()) {
        this.schedule(hash);
        return false;
      }
      const f = vault.getAbstractFileByPath(path);
      if (!f && own === undefined) await vault.create(path, text);
      else if (f instanceof TFile && own !== undefined) {
        let written = false;
        await vault.process(f, (raw) => {
          if (!live() || raw !== own) {
            this.schedule(hash);
            return raw;
          }
          written = true;
          return text;
        });
        if (!written) return false;
      } else {
        if (f && !(f instanceof TFile)) throw Error("同步文件名与文件夹冲突");
        this.schedule(hash);
        return false;
      }
    }
    if (!live()) {
      this.schedule(hash);
      return false;
    }
    if (!view) return false;
    const different =
      view.marks.length !== b.marks.length || view.marks.some((m, i) => b.marks[i] !== m);
    if (!incoming && !different && same(cache?.groups ?? [], view.groups)) return false;
    const next: Cache = { folder: this.folder, entries, groups: view.groups };
    b.highlightCache = next;
    b.marks = view.marks;
    this.host.data.books[hash] = b;
    this.views.set(hash, observe(b.marks, view.groups));
    if (different) for (const r of this.host.readers(b)) r.refreshHighlights();
    return true;
  }
}

export class SyncDialog extends Modal {
  constructor(
    app: App,
    private sync: HighlightSync,
  ) {
    super(app);
  }
  onOpen() {
    this.setTitle("跨设备高亮同步与阅读进度");
    const sync = this.sync;
    const panel = this.contentEl;
    panel.createEl("p", {
      text: "每台电脑单独开启。请用同一个仓库同步工具传输原版 EPUB、摘录和此目录下的 JSON 文件。无需登录。",
    });
    panel.createEl("p", {
      text: "高亮文件包含明文原文、书名、路径、位置和颜色。进度单独保存设备名称、书籍指纹、章节、时间和位置。请确认仓库的共享范围。",
    });
    let folder = sync.folder;
    const path = new Setting(panel)
      .setName("同步目录")
      .setDesc("使用仓库相对路径。更换目录前先关闭同步，旧文件会保留。");
    const input = path.addText((t) =>
      t.setValue(folder).onChange((v) => {
        folder = v;
      }),
    );
    const state = panel.createEl("p");
    const row = new Setting(panel).setName("本机启用高亮同步");
    let refresh = () => {};
    row.addToggle((t) => {
      row.addButton((b) => {
        refresh = () => {
          input.setDisabled(sync.enabled || !!sync.mode);
          state.setText(
            [
              sync.enabled ? sync.status : "仅在本机保存高亮",
              sync.mode ? sync.progressStatus : "",
            ]
              .filter(Boolean)
              .join(" · "),
          );
          t.setValue(sync.enabled);
          b.setButtonText(sync.enabled ? "立即合并" : "检查进度");
          b.setDisabled(!sync.enabled && !sync.mode);
        };
        b.setButtonText("立即合并").onClick(async () => {
          await sync.checkFiles();
        });
      });
      t.setValue(sync.enabled).onChange(async (value) => {
        row.setDisabled(true);
        try {
          await sync.configure(value, folder);
        } catch (e) {
          new Notice(e instanceof Error ? e.message : "请检查同步目录");
        } finally {
          row.setDisabled(false);
          refresh();
        }
      });
    });
    sync.listen(refresh);
    refresh();
    let alias = sync.deviceName;
    const update = async (mode?: ResumeMode) => {
      try {
        await sync.configureProgress(mode, alias, folder);
        refresh();
      } catch (e) {
        new Notice(e instanceof Error ? e.message : "请检查同步设置");
      }
    };
    new Setting(panel)
      .setName("阅读进度")
      .setDesc("自动跳转只在打开书籍时生效。阅读中收到新进度时会先询问。")
      .addDropdown((d) =>
        d
          .addOptions({
            local: "仅本机",
            ask: "同步，跳转前询问",
            auto: "同步，打开时自动跳转",
          })
          .setValue(sync.mode ?? "local")
          .onChange(async (v) => {
            await update(v === "ask" || v === "auto" ? v : undefined);
            d.selectEl.value = sync.mode ?? "local";
          }),
      );
    new Setting(panel)
      .setName("本机显示名称")
      .setDesc("用于其他设备的阅读位置提醒。")
      .addText((t) => {
        t.inputEl.maxLength = 40;
        t.setValue(alias);
        t.inputEl.addEventListener("change", () => {
          alias = t.getValue();
          void update(sync.mode).then(() => {
            alias = sync.deviceName;
            t.inputEl.value = alias;
          });
        });
      });
    panel.createEl("p", {
      text: "收到其他设备的改动时不会写入笔记、请求翻译或制卡。关闭同步会保留已有文件。",
    });
  }
  onClose() {
    this.sync.listen();
    this.contentEl.empty();
  }
}
