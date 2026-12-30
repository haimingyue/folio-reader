import JSZip from "jszip";
import CFI from "epubjs/src/epubcfi";
import { checksum, fingerprint, localPath, resolvePath, type Locator } from "./core";
import type { Ranges, Span } from "./merge";
import {
  excerptFragment,
  layoutElement,
  linkNotes,
  omitFromExcerpt,
  readNote,
} from "./footnotes";

type Entry = { path: string; label: string; anchor: string; index: number };
const allowed = new Set(
  "p div section main article aside h1 h2 h3 h4 h5 h6 blockquote pre code span ruby rt rp b i em strong u s sub sup small br hr wbr ol ul li dl dt dd figure figcaption table thead tbody tfoot td tr th caption address abbr cite q header footer nav a img bdi bdo mark".split(
    " ",
  ),
);
const omit = new Set(
  "head script style template iframe object embed audio video form noscript link meta base math".split(
    " ",
  ),
);
const images: Record<string, string> = {
  png: "png",
  jpg: "jpeg",
  jpeg: "jpeg",
  gif: "gif",
  webp: "webp",
  avif: "avif",
  bmp: "bmp",
};
const attr = (el: Element, name: string) => el.getAttribute(name) || "";
const all = (root: Document | Element, tag: string) =>
  Array.from(root.getElementsByTagNameNS("*", tag));
const clean = (el?: Element) => el?.textContent?.replace(/\s+/g, " ").trim() || "";
export class Book {
  title = "";
  hash = "";
  spine: string[] = [];
  toc: Entry[] = [];
  private base = 6;
  private fallbackToc = false;
  private zip!: JSZip;
  static async open(data: ArrayBuffer, fallback: string) {
    const book = new Book();
    book.hash = await fingerprint(data);
    book.zip = await JSZip.loadAsync(data);
    const container = await book.xml("META-INF/container.xml");
    const root = all(container, "rootfile")[0]?.getAttribute("full-path");
    if (!root) throw Error("找不到 EPUB 包清单");
    const opf = await book.xml(root);
    book.title = clean(all(opf, "title")[0]) || fallback;
    const spine = all(opf, "spine")[0];
    if (!spine) throw Error("缺少阅读顺序");
    book.base = 2 * (Array.from(opf.documentElement.children).indexOf(spine) + 1);
    const items = new Map<string, string>();
    let nav = "",
      ncx = "";
    for (const item of all(opf, "item")) {
      const file = resolvePath(root, attr(item, "href"));
      if (!file) continue;
      items.set(attr(item, "id"), file.path);
      if (attr(item, "properties").split(/\s+/).includes("nav")) nav = file.path;
      if (attr(item, "media-type") === "application/x-dtbncx+xml") ncx = file.path;
    }
    book.spine = all(spine, "itemref").map((e) => items.get(attr(e, "idref")) || "");
    if (!book.spine.some(Boolean)) throw Error("没有可读章节");
    // A damaged or missing navigation file should not prevent reading the spine.
    for (const path of [nav, ncx].filter(Boolean)) {
      try {
        const doc = await book.xml(path);
        const navs = all(doc, "nav");
        const list =
          navs.find(
            (e) =>
              attr(e, "epub:type").split(/\s/).includes("toc") || attr(e, "role") === "doc-toc",
          ) || navs[0];
        for (const el of list ? all(list, "a") : all(doc, "navPoint")) {
          const src = list ? attr(el, "href") : all(el, "content")[0]?.getAttribute("src");
          const target = src && resolvePath(path, src);
          if (!target) continue;
          const index = book.spine.indexOf(target.path);
          const label = clean(list ? el : all(el, "navLabel")[0]);
          if (index >= 0 && label) book.toc.push({ ...target, index, label });
        }
      } catch {
        /* Fall back to the spine below. */
      }
      if (book.toc.length) break;
    }
    book.fallbackToc = !book.toc.length;
    if (book.fallbackToc)
      book.toc = book.spine.map((path, index) => ({
        path,
        index,
        anchor: "",
        label: "章节 " + (index + 1),
      }));
    return book;
  }
  label(i: number) {
    return this.toc.find((t) => t.index === i)?.label || "章节 " + (i + 1);
  }
  private file(path: string, limit: number) {
    const f = localPath(path) ? this.zip.file(path) : null;
    if (!f) throw Error("缺少书内文件 " + path);
    const size = (f as JSZip.JSZipObject & { _data?: { uncompressedSize: number } })._data
      ?.uncompressedSize;
    if (size && size > limit) throw Error("书内资源过大 " + path);
    return f;
  }
  private async xml(path: string) {
    const raw = await this.file(path, 12 * 1024 * 1024).async("string");
    if (/<!ENTITY/i.test(raw)) throw Error("不支持自定义 XML 实体");
    // Numeric equivalents for common XHTML entities in legacy EPUB 2 books.
    const entities: Record<string, number> = {
      nbsp: 160,
      ensp: 8194,
      emsp: 8195,
      thinsp: 8201,
      shy: 173,
      mdash: 8212,
      ndash: 8211,
      hellip: 8230,
      ldquo: 8220,
      rdquo: 8221,
      lsquo: 8216,
      rsquo: 8217,
      copy: 169,
      reg: 174,
      trade: 8482,
      middot: 183,
      bull: 8226,
      laquo: 171,
      raquo: 187,
    };
    const xml = raw.replace(/&([a-zA-Z]+);/g, (full, name: string) =>
      Object.hasOwn(entities, name) ? "&#" + entities[name] + ";" : full,
    );
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    if (all(doc, "parsererror").length) throw Error("章节格式错误或受保护 " + path);
    return doc;
  }
  // Build a fresh, inert element tree. Book markup, external URLs, CSS, events and IDs
  // are never installed in the host. data-anchor preserves internal note targets.
  async chapter(index: number, d: Document, imagesEnabled = true) {
    const path = this.spine[index],
      source = await this.xml(path);
    const root = all(source, "body")[0] || source.documentElement;
    const content = d.createDocumentFragment();
    const jobs: Array<() => Promise<void>> = [];
    let imageBytes = 0;
    const copy = (n: Node, parent: Node) => {
      if (n.nodeType === 3 || n.nodeType === 4) {
        parent.appendChild(d.createTextNode(n.textContent || ""));
        return;
      }
      if (n.nodeType !== 1) return;
      const el = n as Element,
        tag = el.localName.toLowerCase();
      if (omit.has(tag)) return;
      const kind = tag === "image" ? "img" : allowed.has(tag) ? tag : "span";
      const dest = d.createElement(kind);
      parent.appendChild(dest);
      layoutElement(el, dest);
      if (el.id || attr(el, "name")) dest.dataset.anchor = el.id || attr(el, "name");
      if (/^(rtl|ltr|auto)$/.test(attr(el, "dir"))) dest.dir = attr(el, "dir");
      // Keep safe alignment hints without importing publisher styles or changing CFI nodes.
      if (
        attr(el, "align") === "center" ||
        /(?:^|;)\s*text-align\s*:\s*center\b/i.test(attr(el, "style"))
      )
        dest.classList.add("center");
      if (kind === "a") {
        const t = resolvePath(path, attr(el, "href"));
        if (t && this.spine.includes(t.path)) {
          dest.dataset.ref = attr(el, "href");
          dest.setAttribute("href", "#");
        }
      }
      if (kind === "img") {
        const img = dest as HTMLImageElement;
        img.alt = attr(el, "alt") || "插图";
        const t = resolvePath(
          path,
          attr(el, "src") || attr(el, "href") || attr(el, "xlink:href"),
        );
        if (!t) img.hidden = true;
        if (t && imagesEnabled)
          jobs.push(async () => {
            const ext = t.path.split(".").pop()!.toLowerCase();
            if (!Object.hasOwn(images, ext) || imageBytes > 48 * 1024 * 1024) return;
            const data = await this.file(t.path, 16 * 1024 * 1024).async("base64");
            imageBytes += data.length;
            img.src = "data:image/" + images[ext] + ";base64," + data;
          });
        return;
      }
      for (const child of n.childNodes) copy(child, dest);
    };
    for (const child of root.childNodes) copy(child, content);
    for (const job of jobs)
      try {
        await job();
      } catch {
        /* keep alt text */
      }
    content.normalize();
    linkNotes(content, path);
    return content;
  }
  async footnote(index: number, ref: HTMLElement) {
    const target = resolvePath(this.spine[index], ref.dataset.ref ?? "");
    const doc = ref.ownerDocument;
    if (ref.dataset.noteRef === "chapter" && target) {
      const i = this.spine.indexOf(target.path);
      if (i < 0) return "";
      const detached = doc.implementation.createHTMLDocument("");
      return readNote(await this.chapter(i, detached, false), ref, target.anchor);
    }
    return readNote(doc, ref, target?.anchor ?? "");
  }
  // A spine item can hold several TOC destinations, or continue the previous chapter.
  // Resolve the nearest preceding anchor in document order, independent of navigation.
  chapterAt(index: number, range: Range) {
    const d = range.startContainer.ownerDocument!;
    const entries = this.fallbackToc ? [] : this.toc.filter((t) => t.index === index);
    const preceding = (el: Element) =>
      el.contains(range.startContainer) ||
      !!(el.compareDocumentPosition(range.startContainer) & Node.DOCUMENT_POSITION_FOLLOWING);
    if (entries.length) {
      let entry = entries.find((t) => !t.anchor) ?? entries[0];
      if (entries.length > 1) {
        const targets = new Map(entries.filter((t) => t.anchor).map((t) => [t.anchor, t]));
        for (const el of d.querySelectorAll<HTMLElement>("[data-anchor]")) {
          if (!preceding(el)) break;
          const hit = targets.get(el.dataset.anchor!);
          if (hit) entry = hit;
        }
      }
      const ord = entries.indexOf(entry);
      const sameName = ord > 0 && entries.slice(0, ord).some((t) => t.label === entry.label);
      return {
        chapter: entry.label,
        ...(sameName ? { section: index * 2 + 2 + "-" + ord } : {}),
      };
    }
    const titles = Array.from(d.querySelectorAll("h1"));
    const heading = clean(
      titles.filter(preceding).at(-1) ?? titles[0] ?? d.querySelector("h2") ?? undefined,
    );
    if (heading) return { chapter: heading };
    const previous = !this.fallbackToc && this.toc.filter((t) => t.index < index).at(-1);
    if (previous) return { chapter: previous.label, section: String(previous.index * 2 + 2) };
    return { chapter: this.label(index) };
  }
  selection(index: number, range: Range) {
    const doc = range.startContainer.ownerDocument!;
    const ancestor = range.commonAncestorContainer;
    const parent = ancestor.nodeType === 1 ? (ancestor as Element) : ancestor.parentElement;
    if (parent?.closest("[data-note-ref]")) throw Error("请选择正文文字");
    // Browser selections sometimes end at an element boundary. Canonicalize to text nodes.
    if (range.startContainer.nodeType !== 3 || range.endContainer.nodeType !== 3) {
      const walker = doc.createTreeWalker(doc.body, 4);
      let first: Node | undefined, last: Node | undefined;
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (
          range.intersectsNode(n) &&
          n.textContent &&
          !n.parentElement?.closest(omitFromExcerpt)
        ) {
          first ??= n;
          last = n;
        }
      }
      if (!first || !last) throw Error("请选择正文文字");
      if (range.startContainer.nodeType !== 3) range.setStart(first, 0);
      if (range.endContainer.nodeType !== 3) range.setEnd(last, last.textContent!.length);
    }
    const text = range.toString();
    const cfi = new CFI(range, "/" + this.base + "/" + (2 * index + 2)).toString();
    const check = checksum(text);
    const prefix = doc.createRange();
    prefix.selectNodeContents(doc.body);
    prefix.setEnd(range.startContainer, range.startOffset);
    const offset = prefix.toString().length;
    if (cfi.length > 4096) throw Error("此处文档结构过深，请缩小选区");
    this.range(doc, { cfi, check }, index);
    // Keep the raw source for the CFI and checksum, but omit collapsed
    // references from excerpts, translations and card drafts.
    const fragment = excerptFragment(range);
    for (const b of fragment.querySelectorAll("p,div,li,h1,h2,h3,h4,h5,h6,br,blockquote"))
      b.after("\n");
    const visible = fragment.textContent?.trim();
    if (!visible) throw Error("请选择正文文字");
    return {
      cfi,
      offset,
      check,
      text: visible,
      book: this.hash,
      title: this.title,
      ...this.chapterAt(index, range),
    };
  }
  range(d: Document, loc: Pick<Locator, "cfi" | "check">, index: number) {
    const c = new CFI(loc.cfi);
    if (c.spinePos !== index) throw Error("原文章节不匹配");
    const r = c.toRange(d);
    if (!r || r.collapsed || checksum(r.toString()) !== loc.check)
      throw Error("无法确认原文位置，请检查书籍版本");
    return r;
  }
  // Resolve each endpoint against the actual chapter. Display text is trimmed
  // and can include extra paragraph breaks, so its length is not an EPUB offset.
  ranges(index: number, doc: Document, path: string): Ranges {
    const cache = new Map<string, { span: Span; range: Range }>();
    const read = (range: Range) => {
      const clip = { ...this.selection(index, range), path };
      return { clip, start: clip.offset, end: clip.offset + range.toString().length };
    };
    return {
      resolve: (loc) => {
        if (loc.book !== this.hash || chapterOf(loc.cfi) !== index) return;
        let entry = cache.get(loc.cfi);
        if (!entry) {
          const range = this.range(doc, loc, index);
          entry = { range, span: read(range) };
          cache.set(loc.cfi, entry);
        }
        const { span } = entry;
        if (
          loc.check === span.clip.check &&
          span.clip.cfi === loc.cfi &&
          (loc.offset === undefined || loc.offset === span.start) &&
          span.end > span.start
        )
          return span;
      },
      // An EPUB can place consecutive paragraphs, image captions or line breaks
      // at the same text offset. They are not contiguous selections.
      touches: (left, right) => {
        const a = cache.get(left.clip.cfi)!.range;
        const b = cache.get(right.clip.cfi)!.range;
        const blocks = "p,div,section,li,blockquote,h1,h2,h3,h4,h5,h6,td,th,figcaption,pre";
        if (
          a.endContainer.parentElement?.closest(blocks) !==
          b.startContainer.parentElement?.closest(blocks)
        )
          return false;
        const gap = doc.createRange();
        gap.setStart(a.endContainer, a.endOffset);
        gap.setEnd(b.startContainer, b.startOffset);
        return !gap.cloneContents().querySelector(blocks + ",br,hr,img");
      },
      union: (left, right) => {
        const range = cache.get(left.clip.cfi)!.range.cloneRange();
        const tail = cache.get(right.clip.cfi)!.range;
        range.setEnd(tail.endContainer, tail.endOffset);
        const span = read(range);
        if (span.start !== left.start || span.end !== right.end) throw Error("合并范围不匹配");
        return span.clip;
      },
    };
  }
  async detachedRanges(index: number, path: string) {
    const doc = activeDocument.implementation.createHTMLDocument("");
    doc.body.replaceChildren(await this.chapter(index, doc, false));
    return this.ranges(index, doc, path);
  }
}
export function chapterOf(cfi: string) {
  return new CFI(cfi).spinePos;
}
