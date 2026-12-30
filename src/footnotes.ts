import { resolvePath } from "./core.ts";

// Only these numeric hints cross the boundary into the rebuilt document.
// Do not copy arbitrary book styles, selectors, URLs, or event handlers.
function dimension(source: Element, axis: "width" | "height") {
  const style = source.getAttribute("style") ?? "";
  const hint = style.split(";").find((d) => d.split(":")[0].trim().toLowerCase() === axis);
  for (const raw of [hint?.slice(hint.indexOf(":") + 1), source.getAttribute(axis)]) {
    const m = /^(\d{1,5}(?:\.\d{1,4})?|\.\d{1,4})(px|em|rem|%)?$/i.exec(raw?.trim() ?? "");
    if (!m || Number(m[1]) <= 0) continue;
    const unit = m[2]?.toLowerCase() ?? "px";
    if (unit === "%" && (axis === "height" || Number(m[1]) > 100)) continue;
    return Number(m[1]) + unit;
  }
}

const tokens = (el: Element) =>
  [
    el.getAttribute("epub:type"),
    el.getAttributeNS("http://www.idpf.org/2007/ops", "type"),
    el.getAttribute("role"),
    el.getAttribute("class"),
  ]
    .join(" ")
    .toLowerCase()
    .split(/\s+/);

export function layoutElement(source: Element, el: HTMLElement) {
  const tag = el.localName;
  if (tag === "img") {
    const w = dimension(source, "width");
    const h = dimension(source, "height");
    if (w) el.style.width = w;
    else if (h) el.style.height = h;
    if (
      tokens(source).some((t) =>
        ["epub-footnote", "noteref", "footnote-ref", "doc-noteref"].includes(t),
      )
    )
      el.classList.add("note-icon");
  } else if (tag === "a") {
    if (
      tokens(source).some((t) =>
        [
          "noteref",
          "doc-noteref",
          "footnote-ref",
          "footnoteref",
          "epub-footnote",
          "endnoteref",
        ].includes(t),
      )
    )
      el.classList.add("note-link");
    if (tokens(source).some((t) => ["backlink", "doc-backlink"].includes(t)))
      el.classList.add("note-back");
  } else if (
    ["aside", "p", "li", "div", "span", "section", "dd"].includes(tag) &&
    tokens(source).some((t) =>
      [
        "footnote",
        "doc-footnote",
        "endnote",
        "doc-endnote",
        "rearnote",
        "epub-footnote",
      ].includes(t),
    )
  ) {
    el.dataset.noteBody = "";
  }
}

function noteText(el: Element) {
  const clone = el.cloneNode(true) as Element;
  for (const e of clone.querySelectorAll(".note-back")) e.remove();
  for (const e of clone.querySelectorAll("br,p,li,div,blockquote")) e.after("\n");
  return (clone.textContent ?? "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

function readableText(body: Element | undefined | null, ref: HTMLElement) {
  if (!body || body.contains(ref) || body.querySelector("img,table,figure,[data-note-body]"))
    return "";
  return noteText(body);
}

export const omitFromExcerpt = "[data-note-body][hidden],[data-note-ref]";

// Project the visible passage only. Never edit the range used for positioning.
export function excerptFragment(range: Range) {
  const fragment = range.cloneContents();
  for (const el of fragment.querySelectorAll(omitFromExcerpt)) el.remove();
  return fragment;
}

function targets(root: ParentNode) {
  const map = new Map<string, HTMLElement[]>();
  for (const node of root.querySelectorAll<HTMLElement>("[data-anchor]")) {
    const anchor = node.dataset.anchor!;
    const body = node.closest<HTMLElement>("[data-note-body]") ?? node;
    const list = map.get(anchor) ?? [];
    list.push(body);
    map.set(anchor, list);
  }
  return map;
}

function resolveBody(matches: HTMLElement[], alt: string) {
  if (matches.length === 1) return matches[0];
  // Some editions restart their numbering even within one spine item.
  // An image's accessible description can identify the exact duplicate.
  if (!alt) return;
  const same = matches.filter(
    (n) => noteText(n).replace(/\s+/g, " ") === alt.replace(/\s+/g, " "),
  );
  if (same.length === 1) return same[0];
}

function description(ref: HTMLElement) {
  const img = ref.localName === "img" ? ref : ref.querySelector("img");
  const alt = (img?.getAttribute("data-note-alt") ?? img?.getAttribute("alt"))?.trim();
  return alt && alt !== "插图" && alt !== "※" ? alt : "";
}

// Hide only paired, readable notes. Never remove, move or wrap source nodes:
// saved CFI paths, source offsets and checksums include the original text.
export function linkNotes(root: DocumentFragment, path: string) {
  const byAnchor = targets(root);
  let index = 0;
  for (const ref of root.querySelectorAll<HTMLElement>("a,img.note-icon")) {
    if (ref.localName === "img" && ref.closest("a")) continue;
    const link = resolvePath(path, ref.dataset.ref ?? "");
    const alt = description(ref);
    const body =
      link?.path === path && link.anchor
        ? resolveBody(byAnchor.get(link.anchor) ?? [], alt)
        : undefined;
    const typed = body?.hasAttribute("data-note-body");
    const icon = ref.localName === "img" ? ref : ref.querySelector("img");
    const explicit =
      ref.classList.contains("note-link") || icon?.classList.contains("note-icon");
    if (
      !explicit &&
      !typed &&
      !(
        ref.closest("sup") &&
        link &&
        /^(?:fn|footnote|endnote|note)[-_.:\d]/i.test(link.anchor)
      )
    )
      continue;
    const sup = ref.closest("sup");
    if (sup) sup.classList.add("note-sup");
    ref.classList.add("note-link");
    icon?.classList.add("note-icon");
    const remote = link && link.path !== path && link.anchor;
    const readable = readableText(body, ref);
    if (!readable && !remote && !alt) continue;
    const key = String(++index);
    if (body && readable && typed) {
      if (!body.dataset.noteBody) body.dataset.noteBody = key;
      body.hidden = true;
      ref.dataset.noteRef = body.dataset.noteBody;
    } else ref.dataset.noteRef = remote ? "chapter" : "inline";
    ref.tabIndex = 0;
    ref.setAttribute("role", "button");
    ref.setAttribute("aria-label", "查看脚注 " + (ref.textContent?.trim() || key));
    ref.setAttribute("aria-haspopup", "dialog");
    ref.setAttribute("aria-expanded", "false");
  }
}

// Use a generated marker if the local image is unavailable. Never insert a
// replacement text node into the chapter because that would change old CFIs.
export function finishNoteIcons(doc: Document) {
  for (const ref of doc.querySelectorAll<HTMLElement>("[data-note-ref]")) {
    if (ref.localName === "img") {
      const image = ref as HTMLImageElement;
      if (image.complete && !image.naturalWidth) {
        image.dataset.noteAlt ??= image.alt;
        image.alt = "※";
        image.hidden = false;
      }
    } else if (!ref.textContent?.trim()) {
      const icons = Array.from(ref.querySelectorAll("img"));
      for (const image of icons) if (image.complete && !image.naturalWidth) image.hidden = true;
      ref.classList.toggle("note-missing", !icons.some((i) => !i.hidden));
    }
  }
}

// Returned text is always installed as plain text, never as markup.
export function readNote(root: ParentNode, ref: HTMLElement, anchor: string) {
  const alt = description(ref);
  const key = ref.dataset.noteRef;
  const body =
    key && /^\d+$/.test(key)
      ? root.querySelector('[data-note-body="' + key + '"]')
      : resolveBody(targets(root).get(anchor) ?? [], alt);
  return readableText(body, ref) || alt;
}

export function revealNote(node: Node | null) {
  const parent = node?.nodeType === 1 ? (node as Element) : node?.parentElement;
  const note = parent?.closest<HTMLElement>("[data-note-body][hidden]");
  if (note) note.hidden = false;
}
