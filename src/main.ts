import {
  App,
  Component,
  FileSystemAdapter,
  FuzzySuggestModal,
  MarkdownView,
  Modal,
  Notice,
  Plugin,
  PluginSettingTab,
  Setting,
  TFile,
  editorLivePreviewField,
  normalizePath,
  type Editor,
  type WorkspaceLeaf,
} from "obsidian";
import {
  appendOnce,
  addTranslation,
  backfill,
  intactSource,
  extracts,
  defaults,
  fingerprint,
  localPath,
  moved,
  parseLink,
  portableLink,
  protocol,
  repairExcerptLinks,
  defaultPath,
  loadLibrary,
  matchesNote,
  noteTarget,
  insertExcerpt,
  sortExcerpts,
  type Clip,
  type Library,
  type Locator,
  type Mark,
  type RecordBook,
} from "./core";
import { Reader, VIEW } from "./reader";
import { Dictionary } from "./dictionary";
import { DictionaryModal } from "./lexicon";
import { Cloud } from "./cloud";
import { CloudModal } from "./translation";
import { Automatic, type Work } from "./automatic";
import { type Draft } from "./anki";
import { AnkiModal } from "./ankiModal";
import { Club } from "./club";
import { ClubModal } from "./clubModal";
import { Examples, fromExcerpt } from "./examples";
import { TranslationTasks, confirmAutomatic } from "./tasks";
import {
  Decoration,
  MatchDecorator,
  ViewPlugin,
  type EditorView,
  type ViewUpdate,
} from "@codemirror/view";

const returnAttrs = { title: "返回原文", "aria-label": "返回原文" };
// Decorate the label only, leaving Obsidian's URL and editable Markdown intact.
const blockId = Decoration.mark({ class: "folio-block-id" });
const footers = new MatchDecorator({
  regexp:
    /\[(↩|返回原文)\]\((obsidian:\/\/folio-reader\?[^)\s]+)\)( \^folio-[\w-]+| %%folio-tr:[\w-]+%%)?\s*$| \^folio-[\w-]+\s*$/g,
  decorate(add, from, _to, match, view) {
    if (!view.state.field(editorLivePreviewField, false)) return;
    const [, label, href, id] = match;
    if (!href) {
      if (view.state.doc.lineAt(from).text.startsWith("> "))
        add(from, from + match[0].length, blockId);
      return;
    }
    add(
      from + 1,
      from + 1 + label.length,
      Decoration.mark({
        class: "folio-return",
        attributes: {
          "data-folio-href": portableLink(href),
          role: "link",
          tabindex: "0",
          ...returnAttrs,
        },
      }),
    );
    if (id) {
      const start = from + match[0].lastIndexOf(id);
      add(start, start + id.length, blockId);
    }
  },
});
const excerptView = ViewPlugin.fromClass(
  class {
    decorations;
    constructor(view: EditorView) {
      this.decorations = footers.createDeco(view);
    }
    update(update: ViewUpdate) {
      this.decorations =
        update.startState.field(editorLivePreviewField, false) !==
        update.state.field(editorLivePreviewField, false)
          ? footers.createDeco(update.view)
          : footers.updateDeco(update, this.decorations);
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

// Reading view uses an anchor. CodeMirror may wrap the decorated icon in
// .cm-link, or put both classes on the same node, depending on the editor.
function returnHref(ev: Event) {
  const target = ev.target as HTMLElement | null;
  const selector = ".folio-return[data-folio-href]";
  const icon =
    target?.closest?.<HTMLElement>(selector) ??
    target?.closest?.(".cm-link")?.querySelector<HTMLElement>(selector);
  const anchor = target?.closest?.("a");
  const prefix = "obsidian://" + protocol + "?";
  return [
    icon?.dataset.folioHref,
    anchor?.getAttribute("href"),
    anchor?.getAttribute("data-href"),
  ].find((href) => href?.startsWith(prefix));
}

export function warn(error: unknown) {
  new Notice(error instanceof Error ? error.message : String(error), 5500);
}
class Picker extends FuzzySuggestModal<TFile> {
  constructor(
    app: App,
    private files: TFile[],
    heading: string,
    private accept: (f: TFile) => void,
  ) {
    super(app);
    this.setPlaceholder(heading);
  }
  getItems() {
    return this.files;
  }
  getItemText(file: TFile) {
    return file.path;
  }
  onChooseItem(file: TFile) {
    this.accept(file);
  }
}
// Keep edits local to the affected section and make them undoable as one action.
function updateEditor(ed: Editor, next: string) {
  const old = ed.getValue();
  if (old === next) return;
  let start = 0,
    tail = 0;
  while (start < Math.min(old.length, next.length) && old[start] === next[start]) start++;
  while (
    tail < Math.min(old.length, next.length) - start &&
    old[old.length - 1 - tail] === next[next.length - 1 - tail]
  )
    tail++;
  ed.replaceRange(
    next.slice(start, next.length - tail),
    ed.offsetToPos(start),
    ed.offsetToPos(old.length - tail),
  );
}
export default class Folio extends Plugin {
  data: Library = defaults();
  dictionary!: Dictionary;
  cloud!: Cloud;
  automatic!: Automatic;
  private tasks?: TranslationTasks;
  private approval?: Modal;
  showTasks() {
    this.focusReader();
    if (this.tasks?.containerEl.isConnected) return;
    this.tasks = new TranslationTasks(this);
    this.tasks.open();
  }
  toggleBilingual() {
    if (this.automatic.enabled) {
      this.automatic.disable();
      return;
    }
    if (this.approval?.containerEl.isConnected) return;
    this.focusReader();
    this.approval = confirmAutomatic(this);
  }
  private cloudModal?: CloudModal;
  private ankiModal?: AnkiModal;
  club!: Club;
  private clubModal?: ClubModal;
  manageClub() {
    if (this.clubModal?.containerEl.isConnected) return;
    if (!this.ankiModal) this.focusReader();
    this.clubModal = new ClubModal(this.app, this.club, () => {
      this.clubModal = undefined;
      this.ankiModal?.accountChanged();
    });
    this.clubModal.open();
  }
  private ankiSession = { endpoint: "", key: "" };
  readonly examples = new Examples();
  get autoExamples() {
    const value: unknown = this.app.loadLocalStorage("folio-reader.anki-examples.v1");
    return value == null || value === "on";
  }
  set autoExamples(value: boolean) {
    this.app.saveLocalStorage("folio-reader.anki-examples.v1", value ? "on" : "off");
  }
  manageAnki(draft?: Draft, clip?: Clip) {
    if (this.ankiModal?.containerEl.isConnected) return;
    this.focusReader();
    this.ankiModal = new AnkiModal(this, this.ankiSession, draft, clip, () => {
      this.ankiModal = undefined;
    });
    this.ankiModal.open();
  }
  private focusReader() {
    // Restore focus to the host after a command, not to a node inside a sandboxed chapter.
    const el = this.app.workspace.getActiveViewOfType(Reader)?.contentEl;
    if (el?.ownerDocument.activeElement?.tagName === "IFRAME") {
      el.tabIndex = -1;
      el.focus({ preventScroll: true });
    }
  }
  manageCloud() {
    if (this.cloudModal?.containerEl.isConnected) this.cloudModal.close();
    this.focusReader();
    this.cloudModal = new CloudModal(this.app, this.cloud);
    this.cloudModal.open();
  }
  manageDictionary() {
    this.focusReader();
    new DictionaryModal(this.app, this.dictionary).open();
  }
  private recent: MarkdownView[] = [];
  private saving = Promise.resolve();
  private writing = Promise.resolve();
  private queued = new WeakSet<Mark>();
  private timer = 0;
  private disposed = false;
  async onload() {
    const vault = this.app.vault;
    this.cloud = new Cloud(this.app);
    this.club = new Club(this.app);
    this.addCommand({
      id: "manage-books-club",
      name: "管理 Books-Club 账号",
      callback: () => this.manageClub(),
    });
    this.addCommand({
      id: "manage-anki",
      name: "配置 Anki 制卡",
      callback: () => this.manageAnki(),
    });
    this.addCommand({
      id: "manage-cloud",
      name: "配置云端翻译",
      callback: () => this.manageCloud(),
    });
    this.dictionary = new Dictionary(
      vault.adapter instanceof FileSystemAdapter
        ? vault.adapter.getBasePath()
        : vault.getName(),
    );
    this.addCommand({
      id: "manage-dictionary",
      name: "管理离线英汉词典",
      callback: () => this.manageDictionary(),
    });
    const previous = (await this.loadData()) as Parameters<typeof loadLibrary>[0];
    this.data = loadLibrary(previous);
    this.automatic = new Automatic(this.app, this.data, this.cloud, {
      check: (job) => this.checkSource(job),
      fill: (job, answer, valid) => this.writeTranslation(job, answer, valid),
      warn,
    });
    this.addCommand({
      id: "translation-tasks",
      name: "双语自动摘录与任务",
      callback: () => this.showTasks(),
    });
    const preferences = new Preferences(this.app, this);
    this.addSettingTab(preferences);
    if (previous?.version === 1) await this.persist();
    const ws = this.app.workspace;
    this.registerView(VIEW, (leaf) => new Reader(leaf, this));
    try {
      this.registerExtensions(["epub"], VIEW);
    } catch {
      new Notice("EPUB 已被其他插件注册，可用命令「打开 EPUB」选择书籍。");
    }
    this.registerEditorExtension(excerptView);
    this.registerMarkdownPostProcessor((el) => {
      for (const a of el.querySelectorAll<HTMLAnchorElement>(
        'a[href^="obsidian://folio-reader?"]',
      )) {
        if (a.textContent !== "↩" && a.textContent !== "返回原文") continue;
        // Also protect the native "copy link" and "open link" actions.
        const href = a.getAttribute("href") ?? "";
        const next = portableLink(href);
        if (next !== href) {
          a.setAttribute("href", next);
          if (a.getAttribute("data-href") === href) a.setAttribute("data-href", next);
        }
        a.addClass("folio-return");
        a.setAttrs(returnAttrs);
      }
    });
    this.addCommand({
      id: "add-translation",
      name: "为当前摘录添加译文",
      editorCallback: (ed, view) => {
        const text = ed.getValue(),
          pos = ed.posToOffset(ed.getCursor());
        const item = extracts(text).find((it) => it.start <= pos && pos <= it.end);
        if (!item) return warn("请将光标放在带完整回链的 Folio 摘录内");
        if (item.bilingual) return warn("这条摘录已有译文，请直接在笔记中编辑");
        const file = view.file;
        const modal = new Modal(this.app);
        modal.setTitle("为当前摘录添加译文");
        const input = modal.contentEl.createEl("textarea", {
          cls: "folio-translation-input",
          attr: { "aria-label": "译文", rows: "6", placeholder: "在这里输入或粘贴译文…" },
        });
        new Setting(modal.contentEl).setDesc("仅写入当前摘录，不会联网。").addButton((btn) =>
          btn
            .setButtonText("添加译文")
            .setCta()
            .onClick(() => {
              if (!file || view.file !== file || view.editor !== ed || ed.getValue() !== text)
                return warn("笔记已变化，请复制译文并重新选择摘录");
              try {
                updateEditor(ed, addTranslation(text, item, input.value));
                modal.close();
              } catch (e) {
                warn(e);
              }
            }),
        );
        modal.open();
        input.focus();
      },
    });
    this.addCommand({
      id: "open",
      name: "打开 EPUB",
      callback: () => this.chooseBook((file) => void this.show(file).catch(warn)),
    });
    this.addCommand({
      id: "open-excerpts",
      name: "在旁边打开本书摘录",
      checkCallback: (checking) => {
        const view = ws.getActiveViewOfType(Reader);
        if (!view?.record) return false;
        if (!checking) void view.openExcerpts().catch(warn);
        return true;
      },
    });
    this.addCommand({
      id: "bind",
      name: "为当前书籍绑定笔记",
      checkCallback: (checking) => {
        const view = ws.getActiveViewOfType(Reader);
        if (!view?.record) return false;
        if (!checking) this.bind(view.record);
        return true;
      },
    });
    this.addCommand({
      id: "repair-excerpt-links",
      name: "修复当前笔记的旧版原文回链",
      editorCallback: (ed) => {
        const { text, count } = repairExcerptLinks(ed.getValue());
        if (count) updateEditor(ed, text);
        new Notice(
          count ? "已修复 " + count + " 条原文回链，可撤销" : "没有需要修复的旧版回链",
        );
      },
    });
    this.addCommand({
      id: "sort-excerpts",
      name: "按章节分组并按书中顺序整理当前笔记的摘录",
      editorCallback: (ed) => {
        const text = ed.getValue(),
          next = sortExcerpts(text);
        if (next !== text) updateEditor(ed, next);
        new Notice(next === text ? "没有需要调整的连续摘录" : "已按章节分组和原文顺序整理摘录");
      },
    });
    this.registerEvent(
      ws.on("file-open", () =>
        this.remember(ws.getActiveViewOfType(MarkdownView)?.leaf ?? null),
      ),
    );
    this.registerEvent(ws.on("active-leaf-change", (leaf) => this.remember(leaf)));
    this.registerEvent(
      ws.on("editor-change", (_, info) => {
        if (info instanceof MarkdownView && ws.getActiveViewOfType(MarkdownView) === info)
          this.remember(info.leaf);
      }),
    );
    ws.onLayoutReady(() => {
      if (!this.disposed) {
        for (const l of ws.getLeavesOfType("markdown")) this.remember(l);
        this.remember(ws.getActiveViewOfType(MarkdownView)?.leaf ?? null);
      }
    });
    this.registerEvent(
      this.app.vault.on("rename", (file, old) => {
        this.automatic.renamed(old, file.path);
        for (const b of Object.values(this.data.books)) {
          b.path = moved(b.path, old, file.path);
          if (b.note) b.note = moved(b.note, old, file.path);
          for (const m of b.marks) {
            m.path = moved(m.path, old, file.path);
            if (m.pending) m.pending = moved(m.pending, old, file.path);
          }
        }
        void this.persist();
      }),
    );
    const follow = (args: Record<string, string>) =>
      ws.onLayoutReady(() => {
        if (!this.disposed) void this.jump(parseSafe(args)).catch(warn);
      });
    function parseSafe(args: Record<string, string>) {
      try {
        return parseLink(args);
      } catch (e) {
        warn(e);
        return null;
      }
    }
    this.registerObsidianProtocolHandler(protocol, (p) => follow({ ...p }));
    // Capture before document/editor handlers can hand an old URI to the OS.
    // Suppress mouse down/up but navigate only once, on click or Enter.
    const handle = (ev: MouseEvent | KeyboardEvent) => {
      if ("key" in ev ? ev.key !== "Enter" : ev.button !== 0) return;
      const href = returnHref(ev);
      if (!href) return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
      if (ev.type === "click" || ev.type === "keydown")
        follow(Object.fromEntries(new URL(href).searchParams));
    };
    const windows = new Map<Window, Component>();
    const listen = (win: Window) => {
      if (this.disposed || windows.has(win)) return;
      const events = this.addChild(new Component());
      windows.set(win, events);
      for (const type of ["mousedown", "mouseup", "click", "keydown"] as const)
        events.registerDomEvent(win, type, handle, true);
    };
    listen(ws.rootSplit.win);
    this.registerEvent(ws.on("window-open", (_, win) => listen(win)));
    this.registerEvent(
      ws.on("window-close", (_, win) => {
        const events = windows.get(win);
        if (events) this.removeChild(events);
        windows.delete(win);
      }),
    );
    ws.onLayoutReady(() => {
      if (!this.disposed) ws.iterateAllLeaves((leaf) => listen(leaf.getContainer().win));
    });
  }
  onunload() {
    this.disposed = true;
    this.automatic?.close();
    if (this.ankiModal?.containerEl.isConnected) this.ankiModal.close();
    if (this.clubModal?.containerEl.isConnected) this.clubModal.close();
    this.club.close();
    this.ankiSession.key = "";
    if (this.tasks?.containerEl.isConnected) this.tasks.close();
    if (this.approval?.containerEl.isConnected) this.approval.close();
    if (this.cloudModal?.containerEl.isConnected) this.cloudModal.close();
    this.cloud.close();
    this.dictionary.close();
    window.clearTimeout(this.timer);
    void this.persist();
  }
  persist() {
    window.clearTimeout(this.timer);
    this.saving = this.saving
      .then(() => this.saveData(this.data))
      .catch((e) => {
        warn("无法保存阅读数据，请检查仓库写入权限");
        console.error(e);
      });
    return this.saving;
  }
  later() {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.persist(), 450);
  }
  private remember(leaf: WorkspaceLeaf | null) {
    const v = leaf?.view;
    if (v instanceof MarkdownView && v.file && v.getMode() === "source")
      this.recent = [v, ...this.recent.filter((w) => w !== v && w.leaf.view === w)].slice(
        0,
        40,
      );
  }
  target() {
    const live = this.app.workspace.getLeavesOfType("markdown");
    const recent = this.recent.find(
      (v) => live.includes(v.leaf) && v.leaf.view === v && v.file && v.getMode() === "source",
    );
    if (recent) return recent;
    const available = live
      .map((l) => l.view)
      .filter(
        (v): v is MarkdownView =>
          v instanceof MarkdownView && !!v.file && v.getMode() === "source",
      );
    return available.length === 1 ? available[0] : undefined;
  }
  private chooseBook(accept: (file: TFile) => void) {
    const files = this.app.vault.getFiles().filter((f) => f.extension.toLowerCase() === "epub");
    if (!files.length) {
      new Notice("请先将 EPUB 添加到当前仓库");
      return;
    }
    new Picker(this.app, files, "选择仓库中的 EPUB", accept).open();
  }
  async show(file: TFile) {
    const ws = this.app.workspace;
    let leaf = ws.getLeavesOfType(VIEW).find((l) => l.getViewState().state?.file === file.path);
    if (!leaf) {
      leaf = ws.getLeaf("tab");
      await leaf.setViewState({
        type: VIEW,
        active: true,
        state: { file: file.path },
      });
    }
    await ws.revealLeaf(leaf);
    if (!(leaf.view instanceof Reader)) throw Error("阅读器尚未加载");
    return leaf.view;
  }
  private async jump(loc: Locator | null) {
    if (!loc) return;
    const vault = this.app.vault;
    const matches = async (f: TFile) =>
      f.extension.toLowerCase() === "epub" &&
      (await fingerprint(await vault.readBinary(f))) === loc.book;
    const paths = new Set([this.data.books[loc.book]?.path, loc.path]);
    for (const path of paths) {
      const f = path && localPath(path) && vault.getFileByPath(path);
      if (f && (await matches(f))) {
        await (await this.show(f)).jump(loc);
        return;
      }
    }
    new Notice("未找到相同版本，请重新选择原书");
    this.chooseBook(
      (f) =>
        void (async () => {
          if (!(await matches(f))) throw Error("文件与原书不一致，已取消跳转");
          await (await this.show(f)).jump(loc);
        })().catch(warn),
    );
  }
  chooseNote(heading: string, accept: (file: TFile) => void) {
    const notes = this.app.vault.getMarkdownFiles();
    if (!notes.length) {
      new Notice("仓库内还没有 Markdown 笔记，可先复制摘录");
      return;
    }
    new Picker(this.app, notes, heading, accept).open();
  }
  bind(record: RecordBook, onBound?: () => void) {
    this.chooseNote("绑定自动摘录笔记", (file) => {
      record.note = file.path;
      delete record.automaticFolder;
      void this.persist();
      new Notice("已绑定 " + file.path);
      onBound?.();
    });
  }
  private viewsFor(file: TFile) {
    return this.app.workspace
      .getLeavesOfType("markdown")
      .map((l) => l.view)
      .filter(
        (view): view is MarkdownView =>
          view instanceof MarkdownView && view.file === file && view.getMode() === "source",
      );
  }
  private viewFor(file: TFile) {
    const views = this.viewsFor(file);
    return this.recent.find((v) => views.includes(v)) ?? views[0];
  }
  private editorFor(file: TFile) {
    return this.viewFor(file)?.editor;
  }
  async exampleFromNotes(clip: Clip, text: string, signal: AbortSignal) {
    const b = this.data.books[clip.book];
    const paths = new Set([b?.note, defaultPath(clip.path, clip.title, this.data.folder)]);
    for (const job of this.automatic.jobs) {
      if (job.source.book === clip.book) paths.add(job.file?.path ?? job.path);
    }
    const vault = this.app.vault;
    for (const path of paths) {
      if (signal.aborted) return;
      const file = path && localPath(path) && vault.getFileByPath(path);
      if (!file || file.extension.toLowerCase() !== "md") continue;
      const content = this.editorFor(file)?.getValue() ?? (await vault.cachedRead(file));
      const match = fromExcerpt(content, clip, text);
      if (match) return match;
    }
    // Manual excerpts can be in a different open note, including unsaved edits.
    for (const view of this.recent) {
      if (signal.aborted) return;
      if (
        view.leaf.view !== view ||
        !view.file ||
        paths.has(view.file.path) ||
        view.getMode() !== "source"
      )
        continue;
      const match = fromExcerpt(view.editor.getValue(), clip, text);
      if (match) return match;
    }
  }
  private jobFile(job: Work) {
    const file = localPath(job.path) && this.app.vault.getFileByPath(job.path);
    if (!file || file.extension.toLowerCase() !== "md" || (job.file && job.file !== file))
      return;
    return (job.file = file);
  }
  private async checkSource(job: Work) {
    const file = this.jobFile(job);
    if (!file) return false;
    const saved = await this.app.vault.read(file);
    return (
      this.jobFile(job) === file &&
      !!intactSource(saved, job.source) &&
      this.viewsFor(file).every((view) => !!intactSource(view.editor.getValue(), job.source))
    );
  }
  // Only the local read/modify/write shares the original excerpt queue.
  // Waiting for HTTPS here would block subsequent highlights.
  private writeTranslation(job: Work, answer: string, valid: () => boolean) {
    const write = this.writing.then(async () => {
      const file = this.jobFile(job);
      if (!file || !valid()) return false;
      const view = this.viewFor(file);
      if (view) {
        const saved = await this.app.vault.read(file);
        if (
          !valid() ||
          this.jobFile(job) !== file ||
          this.viewFor(file) !== view ||
          !intactSource(saved, job.source)
        )
          return false;
        const current = view.editor.getValue();
        if (this.viewsFor(file).some((v) => v.editor.getValue() !== current)) return false;
        const next = backfill(current, job.source, answer);
        if (next === undefined) return false;
        updateEditor(view.editor, next);
        await view.save();
        return true;
      }
      const changed = new Error("摘录已变化");
      try {
        await this.app.vault.process(file, (text) => {
          if (!valid() || this.jobFile(job) !== file || this.editorFor(file)) throw changed;
          const next = backfill(text, job.source, answer);
          if (next === undefined) throw changed;
          return next;
        });
        return true;
      } catch (e) {
        if (e === changed) return false;
        throw e;
      }
    });
    this.writing = write.then(
      () => {},
      () => {},
    );
    return write;
  }
  async openExcerpts(reader: Reader, b: RecordBook, title: string, book: string) {
    await this.writing;
    if (reader.record !== b) return;
    const target = noteTarget(b, this.data.folder);
    const file = await this.destination(b, { title, book }, target, "open");
    if (reader.record !== b) return;
    if (!file) {
      const message = createFragment();
      message.createSpan({
        text:
          b.note && b.automaticFolder === undefined
            ? "找不到绑定笔记「" + b.note + "」，请恢复文件或重新绑定。"
            : this.data.auto
              ? "本书还没有摘录笔记。首次新增高亮时将自动创建。"
              : "本书还没有摘录笔记。开启「高亮即摘录」后，新增高亮时将自动创建。",
      });
      const bind = message.createEl("button", { text: "绑定已有笔记…" });
      const notice = new Notice(message, 8500);
      bind.onclick = () => {
        notice.hide();
        if (reader.record === b)
          this.bind(b, () => {
            if (reader.record === b) void reader.openExcerpts().catch(warn);
          });
      };
      return;
    }
    const ws = this.app.workspace;
    const source = reader.leaf;
    // A tab in the reader's own group cannot be visible alongside the book.
    const existing = ws
      .getLeavesOfType("markdown")
      .find(
        (leaf) =>
          leaf.parent !== source.parent &&
          leaf.getRoot() === source.getRoot() &&
          leaf.getViewState().state?.file === file.path,
      );
    if (existing) return ws.revealLeaf(existing);
    const leaf = ws.createLeafBySplit(source, "vertical", false);
    try {
      await leaf.openFile(file, { active: true, state: { mode: "source" } });
    } catch (error) {
      if (leaf.getViewState().type === "empty") leaf.detach();
      throw error;
    }
  }
  async insert(clip: Clip, preferred?: MarkdownView, chosen?: TFile, translation?: string) {
    const ws = this.app.workspace;
    let view = preferred;
    if (chosen) {
      let leaf = ws
        .getLeavesOfType("markdown")
        .find((l) => l.getViewState().state?.file === chosen.path);
      if (!leaf) {
        leaf = ws.getLeaf("split");
        await leaf.openFile(chosen, {
          active: true,
          state: { mode: "source" },
        });
      }
      await ws.revealLeaf(leaf);
      view = leaf.view instanceof MarkdownView ? leaf.view : undefined;
    }
    if (
      !view?.file ||
      !ws.getLeavesOfType("markdown").includes(view.leaf) ||
      view.leaf.view !== view ||
      view.getMode() !== "source" ||
      (chosen && view.file !== chosen)
    ) {
      throw Error("请在编辑模式打开目标笔记，或使用复制摘录");
    }
    const ed = view.editor;
    updateEditor(
      ed,
      insertExcerpt(
        ed.getValue(),
        clip,
        undefined,
        ed.posToOffset(ed.getCursor()),
        translation,
      ),
    );
    this.remember(view.leaf);
    new Notice("已插入 " + view.file.path);
  }
  private async destination(
    b: RecordBook,
    { title, book }: Pick<Clip, "title" | "book">,
    { path: binding, folder, automatic }: ReturnType<typeof noteTarget>,
    action: "open" | "write",
  ): Promise<TFile | null> {
    const vault = this.app.vault;
    const create = action === "write";
    const usable = async (file: TFile, allowEmpty: boolean) => {
      const text = this.editorFor(file)?.getValue() ?? (await vault.read(file));
      return text.trim() ? matchesNote(text, book) : allowEmpty;
    };
    if (binding) {
      const bound = localPath(binding) && vault.getFileByPath(binding);
      const file = bound && bound.extension.toLowerCase() === "md" ? bound : null;
      if (!automatic) return file;
      if (file && (await usable(file, true))) return file;
    }
    const base = defaultPath(b.path, title, folder);
    const dir = base.slice(0, Math.max(0, base.lastIndexOf("/")));
    if (create && dir && !vault.getAbstractFileByPath(dir)) await vault.createFolder(dir);
    for (let n = 1; ; n++) {
      const dest = n === 1 ? base : base.slice(0, -3) + " (" + n + ").md";
      const old = vault.getAbstractFileByPath(dest);
      if (!old) return create ? vault.create(dest, "") : null;
      if (dest !== binding && old instanceof TFile && (await usable(old, create))) return old;
    }
  }
  enqueue(b: RecordBook, m: Mark, redirect?: string, ticket?: number) {
    if (this.queued.has(m) || m.pending === undefined) return this.writing;
    this.queued.add(m);
    if (redirect) m.pending = redirect;
    const target = noteTarget(b, this.data.folder, m.pending);
    this.writing = this.writing
      .then(async () => {
        if (!b.marks.includes(m)) return;
        const vault = this.app.vault;
        // The vault rename event also updates paths waiting in the queue.
        target.path = m.pending ?? target.path;
        const { path, automatic, folder } = target;
        const file = await this.destination(b, m, target, "write");
        if (!file) throw Error("找不到绑定笔记「" + path + "」，请恢复文件或重新绑定");
        if (
          automatic &&
          this.data.folder === folder &&
          (b.note ?? "") === path &&
          (!path || b.automaticFolder !== undefined)
        ) {
          b.note = file.path;
          b.automaticFolder = folder;
        }
        m.pending = file.path;
        await this.persist();
        if (!b.marks.includes(m)) return;
        if (vault.getFileByPath(file.path) !== file || file.path !== m.pending)
          throw Error("摘录笔记已变动，请检查目标后重试");
        let added = false;
        const source = { ...m };
        const append = (s: string) => {
          if (automatic && s.trim() && !matchesNote(s, m.book))
            throw Error("同名笔记内容已变动，已停止写入");
          const next = appendOnce(s, source);
          added =
            ticket !== undefined &&
            !s.includes("^folio-" + source.id) &&
            !!intactSource(next, source);
          return next;
        };
        const view = this.viewFor(file);
        if (view) {
          updateEditor(view.editor, append(view.editor.getValue()));
          if (added) await view.save();
        } else await vault.process(file, append);
        delete m.pending;
        await this.persist();
        if (added && ticket !== undefined && !this.disposed)
          this.automatic.submit(ticket, source, file);
        new Notice("已按章节整理至 " + file.basename);
      })
      .catch((e: unknown) => {
        if (!b.marks.includes(m)) return;
        warn("高亮已保留，点击高亮可重试摘录。" + (e instanceof Error ? e.message : String(e)));
        return this.persist();
      })
      .finally(() => this.queued.delete(m));
    return this.writing;
  }
}
class Preferences extends PluginSettingTab {
  private unsubscribe?: () => void;
  hide() {
    this.unsubscribe?.();
  }
  constructor(
    app: App,
    private host: Folio,
  ) {
    super(app, host);
  }
  // Both the legacy settings page and the newer searchable page share the same controls.
  display() {
    this.unsubscribe?.();
    this.containerEl.empty();
    for (const item of this.rows()) {
      const cleanup = item.render(
        new Setting(this.containerEl).setName(item.name).setDesc(item.desc),
      );
      if (cleanup) this.unsubscribe = cleanup;
    }
  }
  getSettingDefinitions() {
    return this.rows();
  }
  private rows(): {
    name: string;
    desc: string;
    render: (setting: Setting) => void | (() => void);
  }[] {
    const p = this.host;
    return [
      {
        name: "离线英汉词典",
        desc: "导入或替换 ECDICT CSV，试查单词和管理本机索引。查词不联网。",
        render: (row) => {
          row.addButton((btn) =>
            btn.setButtonText("管理词典").onClick(() => p.manageDictionary()),
          );
        },
      },
      {
        name: "手动翻译",
        desc: "点击翻译后，单词连同所在句发送，短语和段落只发送选文。查词使用离线词典。",
        render: (row) => {
          row.addButton((btn) =>
            btn.setButtonText("配置云端翻译").onClick(() => p.manageCloud()),
          );
        },
      },
      {
        name: "Anki 制卡",
        desc: "本机配置、查重和预览无需登录。发送和更新卡片需要 Books-Club VIP 或 SVIP。",
        render: (row) => {
          row.addButton((btn) => btn.setButtonText("配置 Anki").onClick(() => p.manageAnki()));
          row.addButton((btn) =>
            btn.setButtonText("Books-Club 账号").onClick(() => p.manageClub()),
          );
        },
      },
      {
        name: "双语自动摘录",
        desc: "新英文高亮先保存原文和 ↩，再由指定的云端服务翻译。默认关闭。",
        render: (bilingual) => {
          let unsubscribe: (() => void) | undefined;
          const refresh = () => {
            bilingual
              .setName("双语自动摘录")
              .setDesc(
                !p.automatic.enabled
                  ? "新英文高亮先保存原文和 ↩，再由指定的云端服务翻译。默认关闭。"
                  : !p.data.auto
                    ? "已暂停。开启高亮即摘录后仅处理新英文高亮。"
                    : "已开启 · " +
                      p.cloud.current()?.model +
                      " · " +
                      p.cloud.current()?.endpoint,
              );
          };
          bilingual
            .addButton((btn) => btn.setButtonText("查看任务").onClick(() => p.showTasks()))
            .addToggle((t) => {
              unsubscribe = p.automatic.subscribe(() => {
                refresh();
                t.setValue(p.automatic.enabled);
              });
              t.setValue(p.automatic.enabled).onChange((value) => {
                if (value === p.automatic.enabled) return;
                t.setValue(p.automatic.enabled);
                p.toggleBilingual();
              });
            });

          refresh();
          return unsubscribe;
        },
      },
      {
        name: "高亮即摘录",
        desc: "新高亮按章节写入摘录笔记，以二级标题分组，章内按原文顺序排列。改色和删除高亮不改动笔记。",
        render: (row) => {
          row.addToggle((t) =>
            t.setValue(p.data.auto).onChange(async (v) => {
              p.automatic.setAuto(v);
              await p.persist();
            }),
          );
        },
      },
      {
        name: "默认摘录文件夹",
        desc: "留空使用 EPUB 所在文件夹，文件名为「书籍名 - 摘录.md」。可填写仓库内相对路径。手动绑定优先。",
        render: (row) => {
          row.addText((t) => {
            t.setPlaceholder("EPUB 所在文件夹").setValue(p.data.folder);
            t.inputEl.onchange = () => {
              const raw = t.getValue().trim().replace(/\\/g, "/");
              if (raw && (!localPath(raw) || /[?*"<>|]/.test(raw))) {
                t.setValue(p.data.folder);
                new Notice("请输入有效的仓库内文件夹路径");
                return;
              }
              p.data.folder = raw ? normalizePath(raw) : "";
              for (const book of Object.values(p.data.books)) {
                if (
                  book.automaticFolder !== undefined &&
                  book.automaticFolder !== p.data.folder
                ) {
                  delete book.note;
                  delete book.automaticFolder;
                }
              }
              void p.persist();
            };
          });
        },
      },
      {
        name: "备份与恢复",
        desc: "备份 EPUB、Markdown 和插件目录的 data.json。后者保留高亮、阅读进度及笔记绑定。",
        render: (row) => {
          row.addButton((btn) =>
            btn.setButtonText("查看说明").onClick(() => this.backupGuide()),
          );
        },
      },
    ];
  }
  private backupGuide() {
    const modal = new Modal(this.app);
    modal.setTitle("备份与恢复");
    const steps = modal.contentEl.createEl("ol");
    for (const text of [
      "等待摘录写入完成，记录仍待翻译的任务，关闭 Obsidian。",
      "完整备份仓库并包含隐藏配置目录。插件版本、设置和高亮位于 " +
        this.app.vault.configDir +
        "/plugins/" +
        this.host.manifest.id +
        "/。请同时保留原 EPUB 和摘录笔记。",
      "回退前另存升级后的完整副本。在独立目录恢复同一时间点的旧版插件和仓库。不要用旧版整理工具处理双语笔记。",
      "核对颜色、进度、绑定和回链。换设备时重新导入本机词典，检查 Anki、云端密钥和自动翻译授权。",
    ])
      steps.createEl("li", { text });
    modal.open();
  }
}
