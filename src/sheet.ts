import { pageStyle } from "./page";
import { finishNoteIcons } from "./footnotes";
import { colors, type Library, type Mark } from "./core";
import { chapterOf, type Book } from "./book";

// Each page has its own unmodified chapter body. CFIs and offsets are always
// relative to that chapter, including a new chapter starting on the right.
export class Sheet {
  readonly frame: HTMLIFrameElement;
  readonly doc: Document;
  readonly visible = new Map<Mark, Range>();
  index = -1;
  constructor(parent: HTMLElement, title: string) {
    this.frame = parent.createEl("iframe", { attr: { title, sandbox: "allow-same-origin" } });
    const d = (this.doc = this.frame.contentDocument!);
    // Keep the original sandboxed about:blank document. Only trusted nodes
    // are added to its head and chapter content is rebuilt by Book.
    const csp = d.createElement("meta");
    csp.httpEquiv = "Content-Security-Policy";
    csp.content =
      "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'";
    const css = d.createElement("style");
    css.textContent = pageStyle;
    d.head.append(csp, css);
  }
  get win() {
    return this.doc.defaultView!;
  }
  get pages() {
    return this.doc.documentElement.classList.contains("pages");
  }
  get extent() {
    const html = this.doc.documentElement;
    return Math.max(
      0,
      // A freshly sandboxed about:blank can report the full document as the
      // root's clientHeight. Measure the actual viewport for both layout modes.
      this.pages
        ? Math.max(html.scrollWidth, this.doc.body.scrollWidth) - this.win.innerWidth
        : Math.max(html.scrollHeight, this.doc.body.scrollHeight) - this.win.innerHeight,
    );
  }
  get last() {
    return Math.round(this.extent / Math.max(1, this.win.innerWidth));
  }
  get page() {
    return Math.round(this.win.scrollX / Math.max(1, this.win.innerWidth));
  }
  go(page: number) {
    this.win.scrollTo(page * this.win.innerWidth, 0);
  }
  style(data: Library, pages: boolean, night: boolean) {
    const d = this.doc;
    d.documentElement.classList.toggle("pages", pages);
    d.body.classList.toggle("sans", !data.serif);
    d.body.style.fontSize = data.size + "px";
    d.body.style.setProperty("--ink", night ? "#c5c8ce" : "#18212f");
    d.body.style.setProperty("--chapter", night ? "#ea9286" : "#be392e");
    d.body.style.setProperty("--link", night ? "#90b3ea" : "#496d9f");
  }
  async set(index: number, fragment: Node, label: string) {
    this.index = index;
    const d = this.doc;
    d.getSelection()?.removeAllRanges();
    d.body.replaceChildren(fragment);
    d.body.classList.toggle(
      "credits",
      /^(版权(?:信息|页|声明)?|Copyright(?: Page)?|出版信息)$/i.test(label.trim()),
    );
    await Promise.allSettled(Array.from(d.images, (i) => i.decode()));
    finishNoteIcons(d);
  }
  paint(book: Book, marks: Mark[], hidden: boolean) {
    const w = this.win;
    w.CSS.highlights.clear();
    this.visible.clear();
    if (hidden) return;
    for (const color of colors) w.CSS.highlights.set(color, new w.Highlight());
    for (const m of marks) {
      try {
        if (chapterOf(m.cfi) !== this.index) continue;
        const r = book.range(this.doc, m, this.index);
        this.visible.set(m, r);
        w.CSS.highlights.get(m.color)?.add(r);
      } catch {
        /* unresolved locations stay in the highlights list */
      }
    }
  }
  // Remember a text point before reflow, so changing type size or pane width
  // keeps the passage in sight even when the chapter's page count changes.
  pin() {
    const w = this.win,
      d = this.doc;
    const x = Math.max(4, (w.innerWidth - d.body.clientWidth) / 2 + 16);
    for (let y = 4; y < Math.min(w.innerHeight, 220); y += 16) {
      const r = d.caretRangeFromPoint(x, y);
      if (r?.startContainer.nodeType === 3 && r.getClientRects().length) {
        const b = r.getBoundingClientRect();
        if (b.left >= -1 && b.left < w.innerWidth && b.top >= -1 && b.top < w.innerHeight)
          return r;
      }
    }
  }
  reveal(box: DOMRect, align = 0.28) {
    const win = this.win;
    // After a resize the old scroll offset can be between two new columns.
    if (this.pages) this.go(Math.floor((win.scrollX + box.left + 1) / win.innerWidth));
    else win.scrollBy(0, box.top - win.innerHeight * align);
  }
}
