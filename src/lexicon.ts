import { App, Modal, Notice, Setting } from "obsidian";
import { type Dictionary, type DictionaryInfo, type Entry, type Hit } from "./dictionary";

function message(error: unknown) {
  if (error instanceof DOMException && error.name === "QuotaExceededError")
    return "本机存储空间不足，请清理空间后重试";
  return error instanceof Error ? error.message : "无法读取离线词典";
}

export function sound(entry: Entry) {
  const value = entry.phonetic;
  return value && !value.startsWith("[") && !value.startsWith("/") ? "/" + value + "/" : value;
}
export function part(entry: Entry) {
  return entry.pos
    .split("/")
    .map((s) => s.split(":")[0].trim())
    .filter(Boolean)
    .join(" · ");
}
export function definitionText(hit: Hit) {
  const describe = (e: Entry) =>
    [e.word, sound(e), part(e)].filter(Boolean).join(" ") + "\n" + e.translation;
  return describe(hit.entry) + (hit.base ? "\n\n原形 " + describe(hit.base) : "");
}

function renderEntry(container: HTMLElement, e: Entry, label: string) {
  const header = container.createDiv("folio-headword");
  if (label) header.createSpan({ text: label, cls: "folio-origin" });
  header.createEl("strong", { text: e.word });
  if (e.phonetic) header.createSpan({ text: sound(e), cls: "folio-phonetic" });
  if (e.pos) header.createSpan({ text: part(e), cls: "folio-pos" });
  const meanings = container.createDiv("folio-meanings");
  for (const line of e.translation.split("\n")) {
    const row = meanings.createDiv();
    const prefix =
      /^(n|adj|adv|a|v|vi|vt|prep|pron|conj|art|num|int|interj|pl|aux|abbr)\.\s*/i.exec(line);
    if (prefix) row.createSpan({ cls: "folio-pos", text: prefix[1] + "." });
    row.createSpan({ text: line.slice(prefix?.[0].length ?? 0) });
  }
}

// The same renderer serves the in-book popup and the management dialog.
// An older query can only update the element it was created in.
export async function showDefinition(
  parent: HTMLElement,
  dictionary: Dictionary,
  word: string,
  manage?: () => void,
) {
  parent.empty();
  const body = parent.createDiv("folio-definition");
  body.setAttribute("aria-live", "polite");
  body.setText("正在查询本机词典…");
  try {
    const hit = await dictionary.lookup(word);
    if (!body.isConnected) return;
    body.empty();
    if (!hit) {
      body.createDiv({
        text: hit === undefined ? "尚未导入离线英汉词典。" : "本机词典未收录「" + word + "」。",
      });
      if (manage) {
        const button = body.createEl("button", {
          cls: "folio-btn",
          text: hit === undefined ? "导入词典" : "管理词典",
        });
        button.onclick = manage;
      }
      return;
    }
    const entries = body.createDiv("folio-entries");
    entries.tabIndex = 0;
    entries.setAttribute("aria-label", "词条释义");
    renderEntry(
      entries,
      hit.entry,
      hit.entry.word.toLowerCase() === word.toLowerCase() ? "" : "匹配",
    );
    if (hit.base) renderEntry(entries, hit.base, "原形");
    const footer = body.createDiv("folio-lexicon-footer");
    footer.createSpan({ text: "离线词典" });
    const copy = footer.createEl("button", {
      cls: "folio-btn",
      text: "复制释义",
      attr: { "aria-label": "复制释义" },
    });
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(definitionText(hit));
        new Notice("已复制释义");
      } catch {
        new Notice("无法写入剪贴板");
      }
    };
  } catch (error) {
    body.setText("查词失败。" + message(error));
  }
}

export class DictionaryModal extends Modal {
  private dictionary: Dictionary;
  private importing = false;
  private status!: HTMLElement;
  private actions!: HTMLElement;
  private result!: HTMLElement;
  private progress!: HTMLProgressElement;
  constructor(app: App, dictionary: Dictionary) {
    super(app);
    this.dictionary = dictionary;
  }
  onOpen() {
    const el = this.contentEl;
    this.setTitle("离线英汉词典");
    el.addClass("folio-dictionary");
    this.status = el.createDiv({ cls: "folio-dict-status", attr: { role: "status" } });
    this.progress = el.createEl("progress", { attr: { max: "100", "aria-label": "词典导入进度" } });
    this.progress.hidden = true;
    this.actions = el.createDiv("folio-dict-actions");
    el.createEl("p", {
      cls: "setting-item-description",
      text: "选择本机 ECDICT 格式的 UTF-8 CSV。必须包含 word 和 translation 列，可选 phonetic、pos、exchange。索引仅存于本机，不随笔记同步。",
    });
    const field = new Setting(el).setName("试查单词");
    const search = () => {
      const word = input.value.trim();
      if (word) void showDefinition(this.result, this.dictionary, word);
      else input.focus();
    };
    const input = field.controlEl.createEl("input", {
      type: "text",
      placeholder: "feedback",
      attr: { "aria-label": "试查单词", maxlength: "512", spellcheck: "false" },
    });
    input.onkeydown = (e) => {
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        search();
      }
    };
    field.addButton((btn) => btn.setButtonText("查询").onClick(search));
    this.result = el.createDiv();
    void this.refresh();
  }
  private async refresh(notice = "") {
    try {
      const info = await this.dictionary.info();
      const state = info
        ? info.name +
          " · " +
          info.count.toLocaleString("zh-CN") +
          " 条释义" +
          (info.skipped ? "（跳过 " + info.skipped + " 条空释义）" : "")
        : "尚未导入词典";
      this.status.setText(notice ? notice + "\n" + state : state);
      this.actions.empty();
      this.progress.hidden = true;
      const file = this.actions.createEl("input", {
        type: "file",
        attr: { accept: ".csv,text/csv", "aria-label": "选择离线词典 CSV" },
      });
      file.hidden = true;
      file.onchange = () => {
        if (file.files?.[0]) void this.load(file.files[0]);
      };
      this.actions.createEl("button", {
        cls: "mod-cta",
        text: info ? "替换词典" : "导入 CSV",
      }).onclick = () => file.click();
      if (info)
        this.actions.createEl("button", { text: "移除词典" }).onclick = () =>
          this.confirmRemove(info);
    } catch (error) {
      this.status.setText("本机词典不可用。" + message(error));
    }
  }
  private confirmRemove(info: DictionaryInfo) {
    this.actions.empty();
    this.status.setText("移除「" + info.name + "」的本机索引？原 CSV、笔记和高亮均会保留。");
    this.actions.createEl("button", { text: "取消" }).onclick = () => void this.refresh();
    this.actions.createEl("button", { text: "确认移除", cls: "mod-warning" }).onclick =
      async () => {
        this.actions.empty();
        try {
          await this.dictionary.remove();
          this.result.empty();
          await this.refresh("已移除本机索引。");
        } catch (error) {
          await this.refresh(message(error));
        }
      };
  }
  private async load(file: File) {
    if (this.dictionary.busy) {
      new Notice("已有导入任务正在进行");
      return;
    }
    this.importing = true;
    this.actions.empty();
    this.result.empty();
    this.status.setText("正在读取 " + file.name);
    this.progress.value = 0;
    this.progress.hidden = false;
    this.actions.createEl("button", { text: "取消导入" }).onclick = () => this.dictionary.cancel();
    try {
      await this.dictionary.importFile(file, ({ percent, count }) => {
        if (this.progress.value === percent) return;
        this.progress.value = percent;
        this.status.setText(
          "正在建立索引 · " + percent + "% · " + count.toLocaleString("zh-CN") + " 条",
        );
      });
      this.result.empty();
      await this.refresh("导入完成。");
    } catch (error) {
      await this.refresh(
        error instanceof DOMException && error.name === "AbortError"
          ? "已取消导入，词典未更改。"
          : "导入失败。" + message(error),
      );
    } finally {
      this.importing = false;
    }
  }
  onClose() {
    if (this.importing) this.dictionary.cancel();
    this.contentEl.empty();
  }
}
