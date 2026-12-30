import { FileView, Menu, Notice, setIcon, type TFile, type WorkspaceLeaf } from "obsidian";
import type Folio from "./main";
import { warn } from "./main";
import { Book, chapterOf } from "./book";
import { Sheet } from "./sheet";
import { samePosition, type Position, type RemoteVisit } from "./positions";
import { revealNote } from "./footnotes";
import { identify, selectionLabels, toolbarTools, wordContext, type Tool } from "./selection";
import { keyboardToolbar, placeToolbar } from "./toolbar";
import { showDefinition } from "./lexicon";
import { receiver, translationPanel } from "./translation";
import { processing } from "./automatic";
import {
  colors,
  link,
  quote,
  compareSource,
  resolvePath,
  type Clip,
  type Locator,
  type Mark,
  type RecordBook,
} from "./core";

export const VIEW = "folio-reader-view";
type Job = () => unknown;
function button(parent: HTMLElement, icon: string, label: string, job: Job, caption = "") {
  const btn = parent.createEl("button", {
    cls: "folio-btn clickable-icon",
    attr: { "aria-label": label, title: label },
  });
  if (icon) setIcon(btn, icon);
  if (caption) btn.createSpan({ text: caption });
  btn.onclick = () => void Promise.resolve().then(job).catch(warn);
  return btn;
}
const colorNames = ["琥珀", "薄荷", "晴蓝", "蔷薇"];
export class Reader extends FileView {
  icon = "book-open";
  record?: RecordBook;
  private book?: Book;
  private sheets!: HTMLElement;
  private left!: Sheet;
  private right?: Sheet;
  private previewId = 0;
  private preview: Promise<void> = Promise.resolve();
  private wheelAt = 0;
  private pin?: Range;
  private hiddenMarks = false;
  private marksBtn!: HTMLButtonElement;
  private nightBtn!: HTMLButtonElement;
  private modeBtn!: HTMLButtonElement;
  private stage!: HTMLElement;
  private toc!: HTMLElement;
  private heading!: HTMLElement;
  private count!: HTMLElement;

  private popup!: HTMLElement;
  private footnote?: { panel: HTMLElement; ref: HTMLElement };
  private activeSheet?: Sheet;
  private selectedText = false;
  private previous!: HTMLButtonElement;
  private next!: HTMLButtonElement;
  private index = 0;
  private epoch = 0;
  private request = 0;
  private busy = false;
  private openingExcerpts = false;
  private observer?: ResizeObserver;
  private flash?: number;
  private selectionTimer?: number;
  private cancelTranslation?: () => void;
  private unsubscribeTasks?: () => void;

  private loading: Promise<void> = Promise.resolve();
  private ratio = 0;
  private reminder?: HTMLElement;
  private reminderFor?: RemoteVisit;
  private resumeOnOpen = false;
  private progressTimer = 0;
  private progressTime = 0;
  private resuming = false;
  constructor(
    leaf: WorkspaceLeaf,
    private host: Folio,
  ) {
    super(leaf);
    this.registerDomEvent(this.contentEl.ownerDocument, "pointerdown", (e) => {
      if (this.footnote?.panel.contains(e.target as Node)) return;
      if (this.popup && !this.popup.contains(e.target as Node)) this.dismiss();
    });
    this.registerDomEvent(this.contentEl.ownerDocument, "keydown", (e) => {
      if (e.key === "Escape" && this.footnote) {
        e.preventDefault();
        e.stopPropagation();
        this.closeFootnote(true);
      }
    });
  }
  getViewType() {
    return VIEW;
  }
  getDisplayText() {
    return this.file?.basename || "Folio Reader";
  }
  async onLoadFile(file: TFile) {
    this.cleanup();
    const version = this.epoch;
    this.contentEl.addClass("folio-root");
    this.contentEl.setText("正在打开书籍…");
    this.loading = this.loadBook(file, version).catch((e) => {
      if (this.epoch !== version) return;
      if (this.book && this.toc?.isConnected) {
        this.left.doc.body.textContent = "本章无法显示，请通过目录选择其他章节。" + String(e);
        this.heading.textContent = this.book.title;
      } else this.contentEl.setText("无法打开此书。" + String(e));
      console.error(e);
    });
    await this.loading;
  }
  private async loadBook(file: TFile, version: number) {
    const book = await Book.open(await this.app.vault.readBinary(file), file.basename);
    if (version !== this.epoch) return;
    this.book = book;
    this.record = this.host.data.books[book.hash] ??= {
      path: file.path,
      marks: [],
    };
    this.record.path = file.path;
    this.host.highlights.opened(book.hash);
    this.mount(book);
    const pos = this.record.position;
    await this.render(pos?.index ?? 0, pos?.ratio ?? 0);
    if (this.epoch === version) {
      this.resumeOnOpen = this.host.highlights.mode === "auto";
      this.host.progress.opened(this);
    }
  }
  private cleanup() {
    this.flushPosition();
    this.host.progress.detach(this);
    this.resumeOnOpen = false;
    this.resuming = false;
    this.unsubscribeTasks?.();
    this.unsubscribeTasks = undefined;
    this.epoch++;
    this.request++;
    this.observer?.disconnect();
    window.clearTimeout(this.flash);
    this.dismiss();
    this.previewId++;
    this.preview = Promise.resolve();
    this.right = undefined;
    this.pin = undefined;
    this.hiddenMarks = false;
    this.contentEl.empty();
    this.busy = false;
    if (this.record) void this.host.persist();
    this.book = undefined;
    this.record = undefined;
  }
  async onUnloadFile() {
    this.cleanup();
  }
  async onClose() {
    this.cleanup();
  }
  async openExcerpts() {
    if (!this.book || !this.record || this.openingExcerpts) return;
    this.openingExcerpts = true;
    try {
      await this.host.openExcerpts(this, this.record, this.book.title, this.book.hash);
    } finally {
      this.openingExcerpts = false;
    }
  }
  private mount(book: Book) {
    const root = this.contentEl;
    root.empty();
    const desk = root.createDiv("folio-desk");
    const paper = desk.createDiv("folio-paper");
    const header = paper.createDiv("folio-header");
    this.heading = header.createDiv("folio-title");
    const tasks = button(header, "languages", "查看双语摘录任务", () => this.host.showTasks());
    tasks.addClass("folio-progress");
    const status = tasks.createSpan();
    const refresh = () => {
      const jobs = this.host.automatic.jobs.filter(
        (j) => j.source.book === book.hash && j.state !== "done",
      );
      const waiting = jobs.filter(processing).length;
      tasks.hidden = !jobs.length;
      tasks.toggleClass("needs-action", jobs.length > waiting);
      status.setText(waiting ? "翻译中 " + waiting : "待处理 " + jobs.length);
    };
    this.unsubscribeTasks = this.host.automatic.subscribe(refresh);
    refresh();
    button(header, "panel-right-open", "在旁边打开本书摘录", () => this.openExcerpts(), "摘录");
    this.stage = paper.createDiv("folio-stage");
    this.sheets = this.stage.createDiv("folio-sheets");
    this.left = this.makeSheet(book);
    const tools = desk.createDiv("folio-tools");
    tools.setAttrs({ role: "group", "aria-label": "阅读工具" });
    const tool = (icon: string, label: string, fn: Job) => {
      const el = button(tools, icon, label, fn);
      el.removeAttribute("title");
      return el;
    };
    tool("menu", "目录与高亮", () => this.toggleToc());
    tool("feather", "查看本书高亮", () => this.toggleToc(true));
    tool("notebook-pen", "自动摘录与笔记绑定", () => this.preferences(true));
    this.marksBtn = tool("eye-off", "隐藏书中高亮", () => {
      this.hiddenMarks = !this.hiddenMarks;
      this.paint();
      this.labels();
    });
    this.modeBtn = tool("", "切换阅读方式", () => this.setMode(!this.left.pages));
    tool("type", "阅读设置", () => this.preferences(false));
    this.nightBtn = tool("moon", "夜间模式", () => {
      this.host.data.night = !this.night;
      this.appearance();
      return this.host.persist();
    });
    this.toc = this.stage.createDiv("folio-toc");
    this.toc.hidden = true;
    this.popup = this.stage.createDiv("folio-actions");
    this.popup.setAttribute("role", "toolbar");
    this.popup.hidden = true;
    this.popup.onmousedown = (e) => {
      if (!(e.target as Element).closest(".folio-source, .folio-answer, .folio-entries"))
        e.preventDefault();
    };
    const footer = paper.createDiv("folio-footer");
    this.previous = button(footer, "chevron-left", "上一页", () => this.turn(-1), "上一页");
    this.count = footer.createSpan({ cls: "folio-count" });
    this.next = button(footer, "chevron-right", "下一页", () => this.turn(1), "下一页");
    this.appearance();
    this.observer = new ResizeObserver(() => {
      if (this.book === book && root.clientWidth) this.reflow();
    });
    this.observer.observe(root);
    this.registerEvent(
      this.app.workspace.on("css-change", () => {
        if (this.book === book) this.reflow();
      }),
    );
  }
  private dismiss(clear = false) {
    this.closeFootnote();
    this.cancelTranslation?.();
    this.cancelTranslation = undefined;
    window.clearTimeout(this.selectionTimer);
    const pop = this.popup,
      sheet = this.activeSheet;
    this.activeSheet = undefined;
    if (!pop) return;
    const focused = pop.contains(pop.ownerDocument.activeElement);
    pop.hidden = true;
    pop.onkeydown = null;
    pop.empty();
    if (clear && sheet) {
      sheet.doc.getSelection()?.removeAllRanges();
      if (focused) sheet.frame.focus({ preventScroll: true });
    }
  }
  private closeFootnote(focus = false) {
    const note = this.footnote;
    if (!note) return;
    this.footnote = undefined;
    note.panel.remove();
    note.ref.setAttribute("aria-expanded", "false");
    if (focus && note.ref.isConnected) note.ref.focus({ preventScroll: true });
  }
  private async showFootnote(sheet: Sheet, ref: HTMLElement, keyboard: boolean) {
    if (!this.book || this.busy || !ref.isConnected) return;
    this.dismiss();
    this.toc.hidden = true;
    const panel = this.stage.createDiv("folio-footnote");
    this.footnote = { panel, ref };
    panel.hidden = true;
    panel.setAttrs({ role: "dialog", "aria-label": "脚注" });
    const text = await this.book.footnote(sheet.index, ref).catch(() => "");
    if (panel !== this.footnote?.panel) return;
    if (!text || !ref.isConnected) {
      this.closeFootnote();
      const target = resolvePath(this.book.spine[sheet.index], ref.dataset.ref ?? "");
      if (target && ref.isConnected)
        await this.render(this.book.spine.indexOf(target.path), 0, target.anchor);
      else new Notice("未找到脚注内容");
      return;
    }
    const head = panel.createDiv("folio-footnote-head");
    head.createSpan({ text: "脚注" });
    button(head, "copy", "复制脚注", async () => {
      await navigator.clipboard.writeText(text);
      new Notice("已复制脚注");
    });
    const close = button(head, "x", "关闭脚注", () => this.closeFootnote(true));
    const body = panel.createDiv({ cls: "folio-footnote-text", text });
    body.tabIndex = 0;
    body.dir = "auto";
    const range = sheet.doc.createRange();
    range.selectNode(ref);
    panel.hidden = false;
    placeToolbar(panel, this.stage, sheet, range);
    if (panel.hidden) {
      this.closeFootnote();
      return;
    }
    ref.setAttribute("aria-expanded", "true");
    if (keyboard) close.focus({ preventScroll: true });
  }
  private makeSheet(book: Book) {
    const sheet = new Sheet(this.sheets, book.title),
      d = sheet.doc;
    d.addEventListener("scroll", () => {
      if (this.footnote?.ref.ownerDocument === d) this.closeFootnote();
      if (sheet === this.left && !sheet.pages && !this.busy) {
        const before = this.ratio;
        this.update();
        if (this.ratio !== before && sheet.frame.clientWidth) this.moved(true);
        // A scroll event may arrive after selectionchange but before the
        // debounced toolbar is placed, e.g. when extending a selection.
        if (this.activeSheet === sheet) this.dismiss();
      }
    });
    d.addEventListener(
      "wheel",
      (e) => {
        if (!sheet.pages || e.ctrlKey || e.metaKey) return;
        e.preventDefault();
        const delta = Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
        const time = Date.now();
        if (Math.abs(delta) > 6 && time - this.wheelAt > 250)
          void this.turn(Math.sign(delta)).catch(warn);
        this.wheelAt = time;
      },
      { passive: false },
    );
    let dragging = false;
    d.addEventListener("pointerdown", () => {
      dragging = true;
      this.toc.hidden = true;
      this.dismiss(this.activeSheet !== sheet);
    });
    d.addEventListener("pointercancel", () => {
      dragging = false;
    });
    d.addEventListener("selectionchange", () => {
      if (d.getSelection()?.isCollapsed) {
        if (
          this.activeSheet === sheet &&
          this.selectedText &&
          !this.popup.matches(":focus-within")
        )
          this.dismiss();
        return;
      }
      this.dismiss();
      if (!dragging) this.selectionTimer = window.setTimeout(() => this.selected(sheet), 150);
    });
    d.addEventListener("pointerup", () => {
      dragging = false;
      window.clearTimeout(this.selectionTimer);
      this.selected(sheet);
    });
    d.addEventListener("click", (e) => {
      const ref = (e.target as Element)?.closest<HTMLElement>("[data-note-ref]");
      const a = (e.target as Element)?.closest("[data-ref]");
      if (ref || a) e.preventDefault();
      if (!d.getSelection()?.isCollapsed) return;
      if (ref) {
        void this.showFootnote(sheet, ref, e.detail === 0).catch(warn);
        return;
      }
      if (a) {
        const t = resolvePath(book.spine[sheet.index], a.getAttribute("data-ref")!);
        if (t) void this.navigate(book.spine.indexOf(t.path), t.anchor).catch(warn);
        return;
      }
      // A nested word should still be accessible inside an outer highlight.
      for (const [mark, r] of [...sheet.visible].sort(
        ([a], [b]) => a.text.length - b.text.length,
      )) {
        if (
          Array.from(r.getClientRects()).some(
            (b) =>
              e.clientX >= b.left &&
              e.clientX <= b.right &&
              e.clientY >= b.top &&
              e.clientY <= b.bottom,
          )
        ) {
          this.actions(
            sheet,
            {
              ...mark,
              ...book.chapterAt(sheet.index, r),
              path: this.record!.path,
            },
            r,
            mark,
          );
          break;
        }
      }
    });
    d.addEventListener("keydown", (e) => {
      if (e.metaKey || e.altKey || e.ctrlKey || e.shiftKey) return;
      if (e.key === "Enter" || e.key === " ") {
        const ref = d.activeElement?.closest<HTMLElement>("[data-note-ref]");
        if (ref) {
          e.preventDefault();
          void this.showFootnote(sheet, ref, true).catch(warn);
          return;
        }
      }
      if (e.key === "Tab") {
        if (this.popup.hidden && !d.getSelection()?.isCollapsed) {
          window.clearTimeout(this.selectionTimer);
          this.selected(sheet);
        }
        if (this.activeSheet === sheet && !this.popup.hidden) {
          e.preventDefault();
          this.popup.querySelector("button")?.focus({ preventScroll: true });
        }
        return;
      }
      if (e.key === "Escape") {
        this.dismiss();
        this.toc.hidden = true;
        d.getSelection()?.removeAllRanges();
        return;
      }
      const step = ["ArrowRight", "PageDown", " "].includes(e.key)
        ? 1
        : ["ArrowLeft", "PageUp"].includes(e.key)
          ? -1
          : 0;
      if (step) {
        e.preventDefault();
        void this.turn(step).catch(warn);
      }
    });
    return sheet;
  }
  private get night() {
    return (
      this.host.data.night ?? this.contentEl.ownerDocument.body.classList.contains("theme-dark")
    );
  }
  private labels() {
    const set = (btn: HTMLButtonElement, icon: string, label: string) => {
      btn.setAttribute("aria-label", label);
      setIcon(btn, icon);
    };
    set(this.modeBtn, "book-open", this.left.pages ? "上下滚动阅读" : "左右翻页阅读");
    if (this.left.pages) {
      const symbol = this.modeBtn.querySelector("svg")!;
      const path = symbol.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute(
        "d",
        "M2.5 2.5h13v19h-13zM6 7h6m-6 5h6m-6 5h6M20 3v18m-2-16 2-2 2 2m-4 14 2 2 2-2",
      );
      symbol.replaceChildren(path);
    }
    set(this.nightBtn, this.night ? "sun" : "moon", this.night ? "日间模式" : "夜间模式");
    set(
      this.marksBtn,
      this.hiddenMarks ? "eye" : "eye-off",
      this.hiddenMarks ? "显示书中高亮" : "隐藏书中高亮",
    );
  }
  private setMode(pages: boolean, adaptive = false) {
    const data = this.host.data;
    data.adaptive = adaptive;
    data.pages = pages;
    this.reflow();
    return this.host.persist();
  }
  private appearance() {
    const root = this.contentEl,
      data = this.host.data;
    const wide = root.clientWidth >= 980 && root.clientWidth >= data.size * 47;
    const pages = data.adaptive ? wide : data.pages;
    const spread = pages && wide;
    root.toggleClass("folio-night", this.night);
    root.toggleClass("folio-spread", spread);
    root.toggleClass("folio-paged", pages);
    if (spread && !this.right) this.right = this.makeSheet(this.book!);
    if (!spread && this.right) {
      this.previewId++;
      this.right.frame.remove();
      this.right = undefined;
    }
    this.left.style(data, pages, this.night);
    this.right?.style(data, true, this.night);
    this.labels();
  }
  private reflow() {
    const pin = this.pin;
    this.dismiss();
    this.appearance();
    if (this.busy || !this.left.frame.clientWidth || this.left.index < 0) return;
    if (pin?.startContainer.isConnected && pin.getClientRects().length) {
      this.left.reveal(pin.getBoundingClientRect(), 0);
      this.update();
    } else this.place(this.ratio);
    this.syncRight();
  }
  private preferences(notes: boolean) {
    const menu = new Menu(),
      data = this.host.data,
      b = this.record!;
    const item = (title: string, fn: Job, checked?: boolean) =>
      menu.addItem((i) => {
        i.setTitle(title).onClick(() => {
          fn();
          void this.host.persist();
        });
        if (checked !== undefined) i.setChecked(checked);
      });
    const redraw = () => {
      this.reflow();
    };
    if (notes) {
      item(
        "高亮即摘录 · 所有书籍",
        () => {
          this.host.automatic.setAuto(!data.auto);
        },
        data.auto,
      );
      item("双语自动摘录", () => this.host.toggleBilingual(), this.host.automatic.enabled);
      item(
        "自动合并重叠摘录",
        () => {
          data.merge = !data.merge;
        },
        data.merge,
      );
      if (data.merge)
        item(
          "本书也合并首尾相邻的摘录",
          () => {
            b.mergeAdjacent = !b.mergeAdjacent;
          },
          !!b.mergeAdjacent,
        );
      item("双语摘录任务…", () => this.host.showTasks());
      menu.addSeparator();
      item(b.note ? "已绑定 · " + b.note : "绑定已有笔记…", () => this.host.bind(b));
      if (b.note)
        item("解除绑定，保留原笔记", () => {
          delete b.note;
          delete b.automaticFolder;
        });
      item("查看本书高亮", () => this.toggleToc(true));
      item("从 Markdown 摘录恢复高亮", () => this.host.chooseRecovery(this));
    } else {
      item("增大字号 · " + data.size + " px", () => {
        data.size = Math.min(38, data.size + 1);
        redraw();
      });
      item("减小字号", () => {
        data.size = Math.max(13, data.size - 1);
        redraw();
      });
      menu.addSeparator();
      item(
        "宋体 / 衬线",
        () => {
          data.serif = true;
          redraw();
        },
        data.serif,
      );
      item(
        "黑体 / 无衬线",
        () => {
          data.serif = false;
          redraw();
        },
        !data.serif,
      );
      menu.addSeparator();
      item("自动适应窗口", () => this.setMode(false, true), data.adaptive);
      item("查看其他设备的阅读进度", () => this.host.progress.check(this));
      item("滚动阅读", () => this.setMode(false), !data.adaptive && !data.pages);
      item("分页阅读", () => this.setMode(true), !data.adaptive && data.pages);
    }
    const r = this.stage.getBoundingClientRect();
    menu.showAtPosition({ x: r.right - 205, y: r.top });
  }
  private toggleToc(marks = false, force = false) {
    const panel = this.toc;
    if (!force && !panel.hidden && panel.dataset.tab === String(marks)) {
      panel.hidden = true;
      return;
    }
    this.dismiss();
    panel.dataset.tab = String(marks);
    panel.hidden = false;
    panel.empty();
    const book = this.book!,
      b = this.record!;
    panel.createDiv({ cls: "folio-book", text: book.title });
    const tabs = panel.createDiv("folio-tabs");
    const list = panel.createDiv("folio-items");
    button(tabs, "", "章节目录", () => this.toggleToc(false, true), "目录").toggleClass(
      "is-current",
      !marks,
    );
    button(
      tabs,
      "",
      "本书高亮",
      () => this.toggleToc(true, true),
      "高亮 " + b.marks.length,
    ).toggleClass("is-current", marks);
    button(tabs, "x", "关闭", () => (panel.hidden = true));
    if (marks) {
      if (!b.marks.length) list.createEl("p", { text: "选中正文并点击颜色，即可添加高亮。" });
      for (const mark of [...b.marks].sort(compareSource)) {
        const pending = mark.pending !== undefined;
        const label = pending ? mark.chapter + " · 待摘录，点击定位后可重试" : mark.chapter;
        const btn = button(
          list,
          pending ? "refresh-cw" : "",
          label,
          () => this.jump(mark),
          mark.text,
        );
        btn.dataset.tone = mark.color;
      }
    } else {
      for (const entry of book.toc) {
        const btn = button(
          list,
          "",
          entry.label,
          () => this.navigate(entry.index, entry.anchor),
          entry.label,
        );
        btn.toggleClass("is-current", entry.index === this.index);
      }
      list.querySelector(".is-current")?.scrollIntoView({ block: "nearest" });
    }
  }
  private place(ratio: number) {
    const s = this.left;
    if (s.pages) s.go(Math.round(ratio * s.last));
    else s.win.scrollTo(0, ratio * s.extent);
    this.update();
  }
  private update() {
    const s = this.left;
    if (!this.book || !this.record || !s.frame.clientWidth) return;
    const len = s.extent,
      off = s.pages ? s.win.scrollX : s.win.scrollY;
    this.ratio = len ? Math.max(0, Math.min(1, off / len)) : 0;
    this.pin = off > 1 ? s.pin() : undefined;
    this.record.position = { index: this.index, ratio: this.ratio };
    this.host.later();
    const total = this.book.spine.length;
    const lastVisible = s.page + (this.right ? 1 : 0);
    const pageText =
      this.right && s.page < s.last ? s.page + 1 + "–" + (s.page + 2) : String(s.page + 1);
    this.count.textContent =
      this.index +
      1 +
      " / " +
      total +
      "  ·  " +
      (s.pages ? "第 " + pageText + " 页" : (len ? Math.round(this.ratio * 100) : 100) + "%");
    this.previous.disabled = this.index === 0 && off <= 1;
    this.next.disabled =
      this.index === total - 1 && (s.pages ? lastVisible >= s.last : off >= len - 1);
    if (
      this.right &&
      this.right.index === this.index + 1 &&
      this.index === total - 2 &&
      s.page === s.last &&
      this.right.last === 0
    )
      this.next.disabled = true;
  }
  private syncRight() {
    const right = this.right,
      left = this.left,
      book = this.book;
    if (!right || !book) return;
    const id = ++this.previewId;
    const same = left.page < left.last;
    const index = this.index + (same ? 0 : 1);
    const page = same ? left.page + 1 : 0;
    if (index >= book.spine.length) {
      right.frame.addClass("folio-page-pending");
      right.index = -1;
      right.doc.body.replaceChildren();
      return;
    }
    const setup = async () => {
      if (right.index !== index) {
        right.frame.addClass("folio-page-pending");
        let fragment: DocumentFragment;
        if (same) {
          fragment = right.doc.createDocumentFragment();
          for (const node of left.doc.body.childNodes)
            fragment.append(right.doc.importNode(node, true));
        } else fragment = await book.chapter(index, right.doc);
        if (id !== this.previewId) return;
        await right.set(index, fragment, book.label(index));
        if (id !== this.previewId) return;
        right.paint(book, this.record!.marks, this.hiddenMarks);
      }
      right.go(page);
      right.frame.removeClass("folio-page-pending");
      this.update();
    };
    this.preview = setup().catch((e) => {
      if (id === this.previewId) {
        right.index = -1;
        right.frame.addClass("folio-page-pending");
        console.warn(e);
      }
    });
  }
  private async turn(dir: number) {
    if (this.busy || !this.book) return;
    const before = this.index,
      ratio = this.ratio,
      version = this.epoch;
    await this.turnPage(dir);
    if (version === this.epoch && (this.index !== before || this.ratio !== ratio)) this.moved();
  }
  private async navigate(index: number, anchor: string) {
    const version = this.epoch;
    await this.render(index, 0, anchor);
    if (version === this.epoch) this.moved();
  }
  private async turnPage(dir: number) {
    if (this.busy || !this.book) return;
    const left = this.left,
      off = left.pages ? left.win.scrollX : left.win.scrollY;
    this.dismiss();
    this.toc.hidden = true;
    if (!left.pages) {
      if ((dir > 0 && off >= left.extent - 1) || (dir < 0 && off <= 1)) {
        const i = this.index + dir;
        if (i >= 0 && i < this.book.spine.length) await this.render(i, dir > 0 ? 0 : 1);
      } else {
        left.win.scrollBy(0, dir * left.win.innerHeight * 0.86);
        this.update();
      }
      return;
    }
    const step = this.right ? 2 : 1,
      next = left.page + step * dir;
    if (next >= 0 && next <= left.last) {
      left.go(next);
      this.update();
      this.syncRight();
    } else if (dir > 0) {
      await this.preview;
      if (this.busy || !this.book) return;
      const hasNext =
        this.right && left.page === left.last && this.right.index === this.index + 1;
      const skip = hasNext && this.right!.last === 0;
      const index = this.index + (skip ? 2 : 1);
      if (index < this.book.spine.length)
        await this.render(index, 0, "", undefined, hasNext && !skip ? 1 : 0);
    } else if (this.index > 0) {
      await this.render(this.index - 1, 1, "", undefined, Math.min(0, next + 1));
    } else {
      this.place(0);
      this.syncRight();
    }
  }
  private async render(
    index: number,
    ratio = 0,
    anchor = "",
    loc?: Locator,
    shift = 0,
    resume = false,
  ): Promise<void> {
    const id = ++this.request,
      book = this.book!,
      s = this.left,
      d = s.doc;
    this.busy = true;
    this.previewId++;
    this.dismiss();
    this.toc.hidden = true;
    window.clearTimeout(this.flash);
    try {
      const body = await book.chapter(index, d);
      if (id !== this.request) return;
      this.index = index;
      this.heading.textContent =
        (anchor && book.toc.find((t) => t.index === index && t.anchor === anchor)?.label) ||
        book.label(index);
      await s.set(index, body, book.label(index));
      if (id !== this.request) return;
      // Turning back over a one-page chapter needs the preceding page on the left.
      if (shift < 0 && this.right && s.last === 0 && index > 0)
        return await this.render(index - 1, 1);
      // An existing backlink or TOC entry can point into the footnote itself.
      // Reveal just that note before measuring the new page layout.
      const target = anchor
        ? Array.from(d.querySelectorAll<HTMLElement>("[data-anchor]")).find(
            (e) => e.dataset.anchor === anchor,
          )
        : undefined;
      if (target) revealNote(target);
      let selection: Range | undefined;
      if (loc)
        try {
          selection = book.range(d, loc, index);
        } catch (e) {
          if (!resume) throw e;
        }
      if (selection) {
        revealNote(selection.startContainer);
        revealNote(selection.endContainer);
      }
      // A jump into a previously collapsed note can change the page breaks.
      if (this.right?.index === index) this.right.index = -1;
      this.paint();
      this.place(ratio);
      if (s.pages && shift) s.go(Math.max(0, s.page + shift));
      if (target) s.reveal(target.getBoundingClientRect());
      if (selection && (!resume || selection.getClientRects().length)) {
        const r = selection,
          box = r.getClientRects()[0];
        if (!box) throw Error("找不到原文选区");
        s.reveal(box, resume ? 0 : 0.28);
        const w = s.win;
        w.CSS.highlights.set("locate", new w.Highlight(r));
        this.flash = window.setTimeout(() => w.CSS.highlights.delete("locate"), 2600);
      }
      this.update();
      this.syncRight();
    } finally {
      if (id === this.request) this.busy = false;
    }
  }
  async jump(loc: Locator) {
    await this.loading;
    if (!this.book || loc.book !== this.book.hash) throw Error("原书版本不一致");
    this.resumeOnOpen = false;
    this.flushPosition();
    this.clearReminder();
    await this.render(chapterOf(loc.cfi), 0, "", loc);
  }
  private positionAnchor(): Position {
    const fallback = { index: this.index, ratio: this.ratio };
    const pin = this.pin;
    if (
      !this.book ||
      !pin ||
      !pin.startContainer.isConnected ||
      pin.startContainer.nodeType !== 3
    )
      return fallback;
    const text = pin.startContainer.textContent ?? "";
    if (!text.length) return fallback;
    try {
      const r = pin.cloneRange();
      let from = Math.min(pin.startOffset, text.length - 1);
      if (from > 0 && /[\uDC00-\uDFFF]/.test(text[from])) from--;
      r.setStart(pin.startContainer, from);
      r.setEnd(pin.startContainer, Math.min(text.length, from + 16));
      const { cfi, check } = this.book.selection(this.index, r);
      return { ...fallback, cfi, check };
    } catch {
      return fallback;
    }
  }
  private moved(scroll = false) {
    if (!this.book || this.resuming) return;
    this.resumeOnOpen = false;
    this.clearReminder();
    if (!this.host.highlights.mode) return;
    this.progressTime = Date.now();
    window.clearTimeout(this.progressTimer);
    if (scroll) this.progressTimer = window.setTimeout(() => this.flushPosition(), 300);
    else this.flushPosition();
  }
  cancelPosition() {
    window.clearTimeout(this.progressTimer);
    this.progressTime = 0;
    this.resumeOnOpen = false;
  }
  private flushPosition() {
    const time = this.progressTime;
    this.cancelPosition();
    if (time && this.book && this.host.highlights.mode) {
      this.host.progress.remember(this.book.hash, {
        ...this.positionAnchor(),
        time,
        chapter: this.book.label(this.index).slice(0, 256),
      });
    }
  }
  checkedProgress() {
    if (this.stage?.clientWidth) this.resumeOnOpen = false;
  }
  clearReminder() {
    this.reminder?.remove();
    this.reminder = undefined;
    this.reminderFor = undefined;
  }
  offerProgress(visit: RemoteVisit, manual: boolean) {
    const book = this.book;
    if (
      !book ||
      this.busy ||
      this.resuming ||
      !this.stage.clientWidth ||
      !this.host.highlights.mode
    )
      return;
    if (
      !manual &&
      (this.progressTime >= visit.time || samePosition(this.positionAnchor(), visit))
    ) {
      this.clearReminder();
      return;
    }
    if (
      !manual &&
      this.reminderFor?.device === visit.device &&
      this.reminderFor.time === visit.time
    )
      return;
    this.clearReminder();
    const accept = async () => {
      if (this.book !== book || !this.host.highlights.mode || this.busy) return;
      this.clearReminder();
      this.resumeOnOpen = false;
      this.flushPosition();
      this.resuming = true;
      const { index, ratio, cfi, check } = visit;
      const loc =
        cfi && check ? { book: book.hash, path: this.record!.path, cfi, check } : undefined;
      try {
        await this.render(index, ratio, "", loc, 0, true);
        if (this.book === book) this.host.progress.acknowledge(book.hash, visit);
      } finally {
        this.resuming = false;
      }
    };
    if (
      !manual &&
      this.resumeOnOpen &&
      this.host.highlights.mode === "auto" &&
      this.app.workspace.getActiveViewOfType(Reader) === this &&
      !this.activeSheet &&
      !this.footnote &&
      this.toc.hidden
    ) {
      void accept()
        .then(() => new Notice("已接续 " + visit.name + " 的阅读进度"))
        .catch(warn);
      return;
    }
    this.reminderFor = visit;
    const prompt = (this.reminder = this.stage.createDiv("folio-resume"));
    prompt.setAttrs({ role: "region", "aria-label": "其他设备的阅读进度" });
    const details = prompt.createDiv();
    details.setAttribute("aria-live", "polite");
    details.createEl("strong", {
      text: visit.name + " · " + (visit.chapter || book.label(visit.index)),
    });
    details.createEl("small", {
      text:
        new Date(visit.time).toLocaleString() +
        " · 章内 " +
        Math.round(visit.ratio * 100) +
        "%",
    });
    const actions = prompt.createDiv("folio-resume-actions");
    const stay = actions.createEl("button", { text: "留在当前位置" });
    stay.onclick = () => {
      this.resumeOnOpen = false;
      this.host.progress.acknowledge(book.hash, visit);
      this.clearReminder();
    };
    actions.createEl("button", { text: "跳转到最新进度", cls: "mod-cta" }).onclick = () =>
      void accept().catch(warn);
    prompt.onkeydown = (e) => {
      if (e.key === "Escape") stay.click();
    };
  }
  ranges(cfi: string) {
    const index = chapterOf(cfi);
    const sheet = [this.left, this.right].find((s) => s?.index === index);
    if (this.book && this.record && sheet && !this.busy)
      return this.book.ranges(index, sheet.doc, this.record.path);
  }
  get edition() {
    return this.book;
  }
  refreshHighlights() {
    if (!this.book || !this.record || !this.left) return;
    if (this.toc && !this.toc.hidden && this.toc.dataset.tab === "true")
      this.toggleToc(true, true);
    if (!this.popup.hidden && !this.selectedText) this.dismiss();
    this.paint();
  }
  paint() {
    this.left.paint(this.book!, this.record!.marks, this.hiddenMarks);
    this.right?.paint(this.book!, this.record!.marks, this.hiddenMarks);
  }
  private selected(sheet: Sheet) {
    if (sheet !== this.left && sheet !== this.right) return;
    const sel = sheet.doc.getSelection();
    if (
      !this.book ||
      this.busy ||
      !sel?.rangeCount ||
      sel.isCollapsed ||
      !sel.toString().trim()
    )
      return;
    try {
      const r = sel.getRangeAt(0).cloneRange();
      const clip = {
        ...this.book.selection(sheet.index, r),
        path: this.record!.path,
      };
      this.actions(
        sheet,
        clip,
        r,
        this.record!.marks.find((m) => m.cfi === clip.cfi),
      );
    } catch (e) {
      warn(e);
    }
  }
  private actions(sheet: Sheet, c: Clip, r: Range, existing?: Mark) {
    const panel = this.popup,
      b = this.record!,
      host = this.host;
    this.dismiss();
    this.activeSheet = sheet;
    this.selectedText = !sheet.doc.getSelection()?.isCollapsed;
    const info = identify(c.text, r);
    const compact = this.stage.clientWidth < 500;
    panel.dataset.kind = info.kind;
    panel.setAttribute("aria-label", selectionLabels[info.kind] + "操作");
    panel.toggleClass("is-small", this.stage.clientWidth < 365);
    panel.hidden = false;
    panel.scrollTop = 0;
    const pop = panel.createDiv("folio-primary");
    const close = () => {
      if (pop.isConnected) this.dismiss(true);
    };
    keyboardToolbar(panel, close);
    const swatches = pop.createDiv("folio-swatches");
    colors.forEach((color, i) => {
      const btn = button(swatches, "", colorNames[i], () => {
        if (!pop.isConnected || panel.hidden || (existing && !b.marks.includes(existing)))
          return;
        if (existing) {
          const previous = { ...existing };
          existing.color = color;
          if (host.data.merge && previous.color !== color && existing.pending === undefined)
            host.mergeHighlight(
              b,
              existing,
              this.book!.ranges(sheet.index, sheet.doc, b.path),
              previous,
            );
        } else {
          const m: Mark = { ...c, color, id: crypto.randomUUID(), excerpt: null };
          b.marks.push(m);
          b.marks.sort(compareSource);
          if (host.data.auto) {
            m.pending = b.note || "";
            void host.enqueue(b, m, undefined, host.automatic.ticket(info.kind));
          } else if (host.data.merge)
            host.mergeHighlight(b, m, this.book!.ranges(sheet.index, sheet.doc, b.path));
        }
        close();
        this.paint();
        return host.persist();
      });
      btn.dataset.tone = color;
      btn.setAttribute("aria-pressed", String(existing?.color === color));
      if (existing?.color === color) setIcon(btn, "check");
    });
    pop.createDiv("folio-line");
    const copy = async (text: string, message: string) => {
      await navigator.clipboard.writeText(text);
      close();
      new Notice(message);
    };
    button(
      pop,
      "copy",
      "复制摘录",
      () => copy(quote(c), "已复制摘录和原文链接"),
      compact ? "复制" : "复制摘录",
    );
    const choose = (translation?: string) => {
      // Obsidian restores focus to the element active when a modal opened.
      // Use a host element, since sandboxed chapter elements lack Obsidian DOM helpers.
      this.contentEl.tabIndex = -1;
      this.contentEl.focus({ preventScroll: true });
      host.chooseNote(
        translation ? "插入双语摘录到…" : "插入摘录到…",
        (file) => void host.insert(c, undefined, file, translation).then(close).catch(warn),
      );
    };
    const target = host.target(),
      targetFile = target?.file;
    const insert = async (translation?: string) => {
      if (!target || !targetFile || target.file !== targetFile) return choose(translation);
      await host.insert(c, target, undefined, translation);
      close();
    };
    const insertion = pop.createDiv("folio-insertion");
    button(
      insertion,
      "text-cursor-input",
      targetFile ? "插入到 " + targetFile.path : "选择目标笔记",
      () => insert(),
      targetFile && !compact ? targetFile.basename : "插入",
    );
    button(insertion, "chevron-down", "切换目标笔记", () => {
      close();
      choose();
    });
    if (existing) {
      if (existing.pending !== undefined) {
        const retry = button(
          pop,
          "refresh-cw",
          "重试自动摘录",
          () => {
            close();
            return host.enqueue(b, existing);
          },
          "重试",
        );
        retry.title = "重试自动摘录到 " + (existing.pending || "默认摘录文件夹");
        const target = b.note;
        if (target && target !== existing.pending)
          button(
            pop,
            "notebook-pen",
            "改为摘录到 " + target,
            () => {
              close();
              return host.enqueue(b, existing, target);
            },
            "改投",
          );
      }
      const sync = host.syncDeletion(existing);
      button(pop, "trash-2", sync ? "删除高亮和对应摘录" : "删除高亮，保留摘录", () => {
        const ranges = this.book!.ranges(sheet.index, sheet.doc, b.path);
        close();
        return host.deleteHighlight(b, existing, ranges);
      });
    }
    const place = () => placeToolbar(panel, this.stage, sheet, r);
    const handlers: Partial<Record<Tool, Job>> = {
      copyText: () => copy(c.text, "已复制原文"),
    };
    let details: HTMLElement | undefined;
    const toggles = new Map<Tool, HTMLButtonElement>();
    let expanded: Tool | undefined;
    const hideDetails = () => {
      this.cancelTranslation?.();
      this.cancelTranslation = undefined;
      details?.remove();
      details = undefined;
      if (expanded) toggles.get(expanded)?.setAttribute("aria-expanded", "false");
      expanded = undefined;
    };
    const openDetails = (id: "lookup" | "translate") => {
      const collapse = expanded === id;
      hideDetails();
      if (collapse) {
        place();
        return;
      }
      expanded = id;
      toggles.get(id)?.setAttribute("aria-expanded", "true");
      return (details = panel.createDiv(
        id === "lookup" ? "folio-lookup" : "folio-translation",
      ));
    };
    const current = host.cloud.current();
    const targetCloud =
      current &&
      ["word", "phrase", "passage", "mixed"].includes(info.kind) &&
      host.cloud.hasKey(current)
        ? current
        : undefined;
    const configure = () => {
      close();
      this.contentEl.tabIndex = -1;
      this.contentEl.focus({ preventScroll: true });
      host.manageCloud();
    };
    let translatedText = "";
    handlers.card = () => {
      if (!pop.isConnected || panel.hidden) return;
      const front = info.kind === "word" ? info.word : c.text;
      let ctx;
      if (info.kind === "word" || info.kind === "phrase") {
        try {
          ctx = wordContext(r, front);
        } catch {
          // A normalized selection may span more than one text node. Keep manual entry available.
        }
      }
      close();
      this.contentEl.tabIndex = -1;
      this.contentEl.focus({ preventScroll: true });
      host.manageAnki(
        {
          kind: info.kind === "word" ? "word" : info.kind === "phrase" ? "phrase" : "sentence",
          front,
          back: translatedText,
          example: ctx && (ctx.before || ctx.after) ? ctx.before + ctx.word + ctx.after : "",
          emphasis: ctx?.before.length,
          phonetic: "",
          pos: "",
          title: c.title,
          chapter: c.chapter,
          link: link(c),
        },
        c,
      );
    };
    handlers.translate = () => {
      if (!pop.isConnected || panel.hidden) return;
      if (!targetCloud || !host.cloud.hasKey(targetCloud)) return configure();
      const input = info.kind === "word" ? wordContext(r, info.word) : c.text;
      const area = openDetails("translate");
      if (area)
        this.cancelTranslation = translationPanel(
          area,
          host.cloud,
          targetCloud,
          input,
          place,
          configure,
          (parent, translated) => {
            translatedText = translated;
            if (typeof input === "string") host.examples.remember(c, input, translated);
            button(
              parent,
              "",
              "复制双语摘录",
              () => copy(quote(c, undefined, translated), "已复制双语摘录和原文链接"),
              "复制双语摘录",
            );
            const group = parent.createDiv("folio-insertion");
            button(group, "", "插入双语摘录", () => insert(translated), "插入双语摘录").title =
              targetFile ? "插入双语摘录到 " + targetFile.path : "选择目标笔记";
            button(group, "chevron-down", "切换双语摘录目标笔记", () => choose(translated));
          },
        );
    };
    if (info.kind === "word") {
      handlers.copyWord = () => copy(info.word, "已复制单词");
      handlers.lookup = async () => {
        const area = openDetails("lookup");
        if (!area) return;
        const ready = showDefinition(area, host.dictionary, info.word, () => {
          close();
          this.contentEl.tabIndex = -1;
          this.contentEl.focus({ preventScroll: true });
          host.manageDictionary();
        });
        place();
        await ready;
        if (area.isConnected && area === details) place();
      };
    }
    const { tools, collapsed } = toolbarTools(info.kind, handlers, compact);
    if (tools.length) {
      const extra = panel.createDiv("folio-secondary");
      extra.hidden = collapsed;
      extra.createSpan({ cls: "folio-kind", text: selectionLabels[info.kind] });
      if (info.kind === "word") extra.createSpan({ cls: "folio-word", text: info.word });
      if (tools.includes("translate")) {
        const exampleAI =
          targetCloud && host.autoExamples && (info.kind === "word" || info.kind === "phrase");
        const address = extra.createSpan({
          cls: "folio-recipient",
          text: targetCloud
            ? (exampleAI
                ? "制卡缺译时发送所在句 · "
                : info.kind === "word"
                  ? "翻译时发送所在句 · "
                  : "") + receiver(targetCloud)
            : "未配置云端服务",
        });
        address.title = targetCloud
          ? targetCloud.endpoint + " · " + targetCloud.model
          : "点击翻译配置服务";
      }
      const labels: Record<Tool, string> = {
        copyWord: "复制单词",
        copyText: "仅复制原文",
        lookup: "查词",
        translate: "翻译",
        card: "制卡",
      };
      for (const id of tools) {
        const caption =
          id === "translate" && !targetCloud && info.kind !== "word" ? "配置翻译" : labels[id];
        const action = button(extra, "", caption, handlers[id]!, caption);
        if (
          id === "card" &&
          targetCloud &&
          host.autoExamples &&
          (info.kind === "word" || info.kind === "phrase")
        )
          action.title =
            "优先使用已有整句译文，缺失时将所在句发送至 " +
            targetCloud.endpoint +
            "，可能产生费用";
        if (id === "lookup" || id === "translate") {
          toggles.set(id, action);
          action.setAttribute("aria-expanded", "false");
          action.addClass("folio-lookup-toggle");
          if (id === "translate")
            action.title = targetCloud
              ? (info.kind === "word" ? "发送单词及所在句至 " : "发送所选原文至 ") +
                targetCloud.endpoint
              : "配置云端翻译";
        }
      }
      if (collapsed) {
        const more = button(pop, "ellipsis", "更多", () => {
          extra.hidden = !extra.hidden;
          if (extra.hidden) hideDetails();
          more.setAttribute("aria-expanded", String(!extra.hidden));
          place();
          if (!extra.hidden && more.matches(":focus")) extra.querySelector("button")?.focus();
        });
        more.setAttribute("aria-expanded", "false");
      }
    }
    button(pop, "x", "关闭选区工具栏", close).addClass("folio-dismiss");
    place();
  }
}
