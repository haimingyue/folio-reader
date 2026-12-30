import { Modal, Setting, type App } from "obsidian";
import { colors, type Color } from "./core";
import type { Recovery, Candidate } from "./recover";

export function recoveryModal(
  app: App,
  result: Recovery,
  file: string,
  synced: boolean,
  apply: (items: Candidate[], color: Color) => void,
) {
  const modal = new Modal(app);
  modal.setTitle("从 Markdown 摘录恢复高亮");
  const panel = modal.contentEl;
  panel.createEl("p", {
    text:
      file + " · 仅按已核对的原文范围恢复。回链没有原来的颜色，合并摘录只能恢复为一条高亮。",
  });
  const selected = new Set(result.items.filter((item) => !item.deleted));
  let color: Color = "honey";
  if (result.items.length)
    new Setting(panel).setName("恢复颜色").addDropdown((d) => {
      d.addOptions({ honey: "琥珀", mint: "薄荷", sky: "晴蓝", rose: "蔷薇" })
        .setValue(color)
        .onChange((v) => {
          color = colors.find((c) => c === v) ?? "honey";
        });
    });
  const status = panel.createEl("strong");
  for (const [reason, n] of result.skipped)
    panel.createDiv({ cls: "mod-muted", text: "跳过 " + n + " 条 · " + reason });
  if (result.items.some((x) => x.deleted))
    panel.createEl("p", {
      cls: "mod-warning",
      text: "已删除过的高亮默认不选。勾选即确认重新创建。",
    });
  const list = panel.createDiv("folio-recover-list");
  const buttons = new Setting(panel);
  buttons.addButton((b) => b.setButtonText("取消").onClick(() => modal.close()));
  let refresh = () => {};
  buttons.addButton((b) => {
    refresh = () => {
      b.setDisabled(selected.size === 0);
      status.setText(
        result.items.length
          ? "已选 " + selected.size + " / " + result.items.length + " 条"
          : "没有可恢复的高亮。请确认笔记保留了完整的 Folio 摘录和原文回链。",
      );
    };
    b.setButtonText("恢复所选高亮")
      .setCta()
      .onClick(() => {
        if (!selected.size) return;
        modal.close();
        apply([...selected], color);
      });
  });
  for (const item of result.items) {
    const clip = item.clip;
    new Setting(list)
      .setName((item.deleted ? "已删除 · " : "") + clip.title + " · " + clip.chapter)
      .setDesc(clip.text.length > 180 ? clip.text.slice(0, 180) + "…" : clip.text)
      .addToggle((t) =>
        t.setValue(selected.has(item)).onChange((v) => {
          if (v) selected.add(item);
          else selected.delete(item);
          refresh();
        }),
      );
  }
  panel.createEl("small", {
    text: "不会改写 Markdown、翻译或制卡。" + (synced ? "恢复结果会加入高亮同步。" : ""),
  });
  refresh();
  modal.open();
  return modal;
}
