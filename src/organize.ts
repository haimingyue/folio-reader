import { Modal, Notice, Setting, type App, type TFile } from "obsidian";
import { Book, chapterOf } from "./book";
import { extracts, localPath, type Extract, type Library, type Locator } from "./core";
import { planMerges, type Plan } from "./merge";

// IDs are generated UUIDs. Protect even unresolved embeds and unsaved links;
// an extra match costs a skipped merge rather than a broken block reference.
export function references(app: App, open: () => string[]) {
  let ids: Set<string> | undefined;
  return (id: string) => {
    if (!ids) {
      const found = (ids = new Set<string>());
      const add = (text: string) => {
        for (const m of text.matchAll(/(?:#|%23)(?:\^|%5e)folio-([\w-]+)/gi)) found.add(m[1]);
      };
      for (const f of app.vault.getMarkdownFiles()) {
        const cache = app.metadataCache.getFileCache(f);
        if (!cache) continue;
        for (const l of [cache.links, cache.embeds, cache.frontmatterLinks])
          if (l) for (const link of l) add(link.link);
      }
      for (const text of open()) add(text);
    }
    return ids.has(id);
  };
}

export async function sourceBook(app: App, data: Library, loc: Locator) {
  for (const path of new Set([data.books[loc.book]?.path, loc.path])) {
    if (!path || !localPath(path) || !/\.epub$/i.test(path)) continue;
    const file = app.vault.getFileByPath(path);
    if (!file) continue;
    try {
      const book = await Book.open(await app.vault.readBinary(file), file.basename);
      if (book.hash === loc.book) return { book, path: file.path };
    } catch {
      /* An unavailable edition is reported in the preview. */
    }
  }
}
function collect(items: Extract[]) {
  const books = new Map<string, Map<number, Extract[]>>();
  for (const it of items) {
    let chapters = books.get(it.loc.book);
    if (!chapters) books.set(it.loc.book, (chapters = new Map<number, Extract[]>()));
    const index = chapterOf(it.loc.cfi);
    let list = chapters.get(index);
    if (!list) chapters.set(index, (list = []));
    list.push(it);
  }
  return books;
}
export async function preview(
  app: App,
  data: Library,
  note: string,
  referenced: (id: string) => boolean,
) {
  // Byte-identical copies can be consolidated without losing a reference.
  // Conflicting uses of the same block ID remain excluded by the parser.
  const items = extracts(note, false, true);
  const basic: Plan = { changes: [], skipped: [] },
    adjacent: Plan = { changes: [], skipped: [] };
  for (const chapters of collect(items).values()) {
    const first = [...chapters.values()].find((l) => l.length >= 2);
    if (!first) continue;
    const source = await sourceBook(app, data, first[0].loc);
    for (const [index, list] of chapters) {
      if (list.length < 2) continue;
      try {
        if (!source) throw Error("缺少原书");
        const ranges = await source.book.detachedRanges(index, source.path);
        for (const p of [basic, adjacent]) {
          const part = planMerges(note, list, ranges, { referenced, adjacent: p === adjacent });
          p.changes.push(...part.changes);
          p.skipped.push(...part.skipped);
        }
      } catch {
        for (const p of [basic, adjacent]) p.skipped.push("找不到相同版本的原书或章节");
      }
    }
  }
  return { count: items.length, basic, adjacent };
}

export function previewDialog(
  app: App,
  file: TFile,
  result: Awaited<ReturnType<typeof preview>>,
  apply: (plan: Plan) => void,
) {
  const modal = new Modal(app);
  modal.setTitle("整理重复摘录");
  const el = modal.contentEl;
  el.addClass("folio-organize");
  el.createEl("p", {
    text: file.path + " · 只整理当前笔记，不改书中高亮，不调用翻译或 Anki。",
  });
  let plan = result.basic;
  new Setting(el)
    .setName("同时合并相邻摘录")
    .setDesc("仅限本次整理。只合并原文首尾相接、没有间隔的摘录。")
    .addToggle((t) =>
      t.setValue(false).onChange((on) => {
        plan = on ? result.adjacent : result.basic;
        draw();
      }),
    );
  const details = el.createDiv("folio-merge-preview");
  const actions = el.createDiv("folio-cloud-actions");
  actions.createEl("button", { text: "取消" }).onclick = () => modal.close();
  const button = actions.createEl("button", { text: "确认整理", cls: "mod-cta" });
  button.onclick = () => {
    if (!plan.changes.length) return;
    modal.close();
    apply(plan);
  };
  const draw = () => {
    details.empty();
    const { changes, skipped } = plan;
    const removed = changes.reduce((n, c) => n + c.items.length - 1, 0);
    button.disabled = !removed;
    details.createEl("strong", {
      text: "已识别 " + result.count + " 条，整理后 " + (result.count - removed) + " 条",
    });
    details.createEl("p", {
      text: ["重复", "包含", "重叠", "相邻"]
        .map((k) => k + " " + changes.filter((c) => c.kind === k).length + " 组")
        .join(" · "),
    });
    for (const why of new Set(skipped))
      details.createDiv({
        cls: "mod-warning",
        text: "跳过 " + skipped.filter((s) => s === why).length + " 项 · " + why,
      });
    if (!changes.length) details.createEl("p", { text: "没有可以安全合并的摘录。" });
    for (const c of changes) {
      const row = details.createEl("details");
      row.createEl("summary", {
        text:
          c.kind +
          " · " +
          c.items.length +
          " → 1 · " +
          c.clip.chapter +
          " · " +
          c.clip.text.slice(0, 42),
      });
      row.createEl("p", { text: c.clip.text });
      if (c.reviewTranslation) row.createEl("strong", { text: "保留原译文，请核对译文范围。" });
    }
    if (changes.some((c) => c.reviewTranslation))
      details.createEl("p", { text: "部分摘录将保留原译文，请核对。" });
  };
  draw();
  modal.open();
  return modal;
}

export function undoNotice(message: string, undo: () => void) {
  const body = createFragment();
  body.createSpan({ text: message + "　" });
  const button = body.createEl("button", { text: "撤销", cls: "folio-undo" });
  const toast = new Notice(body, 9000);
  button.onclick = () => {
    toast.hide();
    undo();
  };
}
