# Folio Reader

## 1.16.0

Overlapping automatic EPUB excerpts now merge by source position. Extend a highlight to update its quote and backlink, keep different highlight colors, and undo a merge. Preview cleanup of older excerpts in one note at a time. Edited originals and competing block references are protected.

支持智能合并重叠摘录、保留不同颜色的高亮、撤销合并。扩选时同步更新原文与回链。通过「整理当前笔记中的重复摘录」预览并整理旧笔记，保护手改内容及块引用。双语自动摘录可为合并后的英文重新翻译。修复恢复工作区时插件可能加载失败的问题。

## 1.15.2

Fixed a URI parameter conflict that could cause “Vault not found” when following an EPUB excerpt. Old links open in the current vault, including pop-out windows. An optional command updates recognized legacy links in the active note and supports Undo.

修复点击摘录回链可能出现的“Vault not found”。旧摘录可直接点击，也可在编辑模式运行「修复当前笔记的旧版原文回链」。保留原文、译文和块标识。手动更新时替换 `main.js`、`manifest.json` 和 `styles.css`，保留 `data.json`。

## 1.15.1

This maintenance release switches clean builds to npm and separates the [English overview](https://github.com/haimingyue/folio-reader/blob/1.15.1/README.md) from the [Chinese guide](https://github.com/haimingyue/folio-reader/blob/1.15.1/README.zh-CN.md). No new permissions, account requirements or changes to reading data.

**Optional payment.** Only direct Anki writes require an active Books-Club VIP or SVIP membership. Optional translation uses your own service and may incur fees. Requires Obsidian desktop 1.8.7 or later. The interface is in Simplified Chinese.

**Install or update** by placing the three files below in `.obsidian/plugins/folio-reader/`. Keep your existing `data.json` and reload the plugin.

本次修复社区审核环境的依赖安装兼容性，保留原有阅读数据、摘录格式和会员规则。手动升级请替换 `main.js`、`manifest.json` 和 `styles.css`，保留 `data.json`，再重新加载插件。

## 1.14.0

Read EPUBs in your vault, collect highlights in chapter order and jump back from Markdown to the original sentence. The interface is in Simplified Chinese. Requires Obsidian desktop 1.8.7 or later.

Optional payment. Direct Anki writes now require a Books-Club account, an active VIP or SVIP membership and online verification. Reading, translation with your own service, card preview, copying and duplicate checks remain independent. The plugin remains MIT licensed.

Cloud translation is optional and may incur provider fees. Once configured, opening a word or phrase card can send the example sentence to the provider if its translation is missing. This can be disabled in Anki settings.

**Installation** — Place `main.js`, `manifest.json` and `styles.css` in `.obsidian/plugins/folio-reader/`, restart Obsidian and enable Folio Reader. Existing users should keep `data.json`.

**安装**　将三个附件放在仓库的 `.obsidian/plugins/folio-reader/` 下，重启 Obsidian 并启用插件。升级请保留 `data.json`。详见[使用说明和隐私披露](https://github.com/haimingyue/folio-reader/blob/1.14.0/README.md)。

- 新增 Books-Club 邮箱和已绑定手机号登录，支持退出、重新验证和可选的密钥存储。登录不会自动发送卡片。
- 新增和更新 Anki 卡片需要有效 VIP 或 SVIP，确认时在线核验。无会员或网络异常时保留预览和草稿。会员验证不上传卡片或书籍内容。
- 阅读、摘录、回跳、词典、自配 AI、例句翻译、Anki 配置及只读操作不需要会员。仍采用 MIT 协议。

## 1.13.0

Word and phrase cards reuse existing sentence translations. When a translation is missing, opening a card preview now sends the example sentence to your configured translation service by default. Provider fees may apply. Disable this separately in Anki settings. You can edit or clear the result before confirming.

- 主卡片、生词本和短语卡片优先带入双语摘录或会话中已有的整句译文。保留手动修订，区分单词释义与整句翻译。
- 缺少译文时默认使用已配置的云端接口翻译所在句，可在「配置 Anki 制卡」关闭。打开制卡预览即可能计费，取消预览无法撤回已发出的请求。
- 允许手填、修改和清空，可取消或重试翻译。手动输入后不再回填，写入 Anki 仍需确认。

## 1.12.0

Anki now has four profiles. Preview and append examples to existing word notes, add or extend phrase notes, or create vocabulary and sentence notes. Scheduling changes are off by default. A new main word profile includes the book title and a local passage link by default. Review these options before syncing.

- 主卡片可查找 COCA30000 中已有的单词，去重后追加例句或例句译文。可选 Times、来源、已有媒体图片及标签。匹配不到时保留草稿，允许切换到生词本。
- 短语卡片优先补充已有内容，无匹配时新增。生词本与句子卡保留只新增、重复跳过的行为。原单词卡配置仍用于生词本。
- 主卡片和短语在写入前核对变更。默认保留复习进度。仅当单独勾选「遗忘并重新激活」且确认重置时，才重置本次新增例句所对应的主卡片。
- 既有词典仍可查词。要使用新增的 ECDICT 扩展列，请重新导入 CSV。升级前请分别备份 Obsidian 和 Anki。

## 1.11.0

Desktop release candidate for Obsidian 1.8.7 and later. Read and highlight EPUBs offline. Collect chapter-ordered excerpts and follow a link back to the original passage. Optional dictionary, translation and Anki workflows are documented in the README. Translation can involve third-party charges.

- 最低桌面版本改为 1.8.7，与仓库本地存储接口的可用版本一致。旧版设置页与新版设置搜索共用配置，新增「备份与恢复」说明。
- 修正滚动阅读首屏可能显示 100% 的问题。调整双页切换与书页初始化，保留脚本和外部资源隔离。
- 加强翻译响应、Anki 返回值、后台任务记录和词典索引的有效性检查。构建结果内含 MIT 许可与第三方声明。
- 升级前请备份仓库和插件目录，保留 data.json。恢复旧版时先另存新增内容，勿用旧版整理双语笔记。已保存的自动摘录偏好不会因升级被强制重置。

## 1.10.0

支持本机 AnkiConnect 制卡、编辑预览、字段映射、查重和发送结果核验。

## 1.9.0

支持自愿开启的双语自动摘录、异步回填、冲突保护与手动重试。
