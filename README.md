# Folio Reader

Read reflowable EPUB books in an Obsidian desktop vault. Highlight a passage to save it under its chapter in a Markdown note, then follow ↩ back to the exact selection. Reading, highlighting and copying drafts work offline without an account. Sending or updating Anki cards requires online verification of a Books-Club VIP or SVIP membership. The interface is in Simplified Chinese. Requires Obsidian desktop **1.8.7 or later**.

在 Obsidian 里读 EPUB，把高亮保存成按章节排列的 Markdown 摘录。点击摘录末尾的 ↩ 就能回到原句。支持中英文混排、双页阅读和分栏滚动。

**桌面版 Obsidian 1.8.7 及以上，简体中文界面。** 阅读、摘录、离线查词和编辑卡片草稿无需账号。直接发送或更新 Anki 卡片需要在线验证 Books-Club VIP 或 SVIP。自配云端翻译可能另行收费。

[下载 1.14.0](https://github.com/haimingyue/folio-reader/releases/tag/1.14.0) · [安装](#安装) · [使用与恢复](RESTORE.md) · [版本说明](CHANGELOG.md) · [反馈问题](https://github.com/haimingyue/folio-reader/issues)

![EPUB highlights and their Markdown excerpts in adjacent panes](docs/side-by-side.png)

## Quick start

1. Download the three assets from the [1.14.0 release](https://github.com/haimingyue/folio-reader/releases/tag/1.14.0). Put `main.js`, `manifest.json` and `styles.css` in `.obsidian/plugins/folio-reader/` inside your vault. Restart Obsidian and enable Folio Reader under **Community plugins**. Keep `data.json` when upgrading.
2. Open a DRM-free EPUB in your vault. If another plugin handles EPUBs, use **Folio Reader: 打开 EPUB** in the command palette.
3. Select a passage and click a color. By default the excerpt goes into a Markdown note next to the book, grouped under a chapter heading. Use **复制摘录** to copy or **插入** to insert it into a different note.
4. Open the note in Live Preview or Reading view and click ↩. The link still works if you remove the highlight. Keep the original EPUB available.

To report a problem, include the plugin version, desktop OS, Obsidian version and steps to reproduce it with a sample passage. Remove API keys, account details, vault paths and private book content.

## Privacy, network and costs

**Optional payment.** Sending new cards or updating existing cards via AnkiConnect requires a Books-Club account and an active paid VIP or SVIP membership. Reading, editing drafts, copying, lookup, mapping and duplicate checks are available without Books-Club. Optional cloud translation may require a separate account, API key and provider fees. There is no analytics, advertising, remote code or automatic dictionary download.

- **Local files.** Books, notes and plugin data stay in your vault. The optional offline dictionary reads only the CSV you explicitly choose, which may be outside your vault. Its index is stored locally in IndexedDB. Remove the index in dictionary settings. Your original CSV stays intact.
- **Cloud translation needs a configured service and key.** Testing a connection sends a fixed sentence. Manual translation sends selected text, with nearby sentence context for a single word. Separately enabled bilingual capture sends only the new English highlight after the excerpt is saved. When you open a word or phrase card, Folio first checks for a saved translation of the example sentence. If none is available, the sentence is sent to your configured service by default, even if you later cancel the card. Uncheck 制卡时自动翻译例句 in Anki settings to disable this. Requests include translation instructions, model parameters and your API credential. They go directly to the selected DeepSeek, Alibaba Cloud Qwen or custom HTTPS endpoint. Provider terms, data retention and pricing apply. Turn off bilingual capture and disable translation in settings to stop requests.
- **Books-Club sign-in.** User-initiated login sends your email, password and image challenge response, or a bound phone number and SMS challenge response, to `https://books-club.cn/api`. Each confirmed write verifies your membership online using the access token only. Books-Club receives no card contents, deck names, books, notes or AI credentials. No background account checks. Your password and codes are never saved. Login is session-only unless you opt in to Obsidian secret storage for the session token, display name and expiry. Sign out under Books-Club 账号. An unavailable service blocks writes and leaves the current draft open.
- **Anki is optional.** Anki data goes directly to local AnkiConnect. Opening setup or a preview reads the catalog. Looking up a word or phrase reads matching local notes and cards. Confirmation sends chosen content, fields and tags for creation or update. Existing examples are preserved. A new main profile includes the book title and a vault-relative link by default. Disable these options to omit them. Resetting and reactivating matched cards is off by default and requires explicit confirmation. Verification is read-only. Avoid these actions to stay disconnected. Anki sync is managed separately.

## 隐私、费用与关闭方法

阅读、摘录、查词、草稿预览和复制无需 Books-Club 账号。**从 1.14.0 起，直接写入 Anki 需登录 Books-Club，且有有效的 VIP 或 SVIP 会员资格。** 插件不收集遥测。自选的云端翻译也可能需要第三方账号和付费。下文列出具体接收地址、请求内容和密钥保存方式。外部同步由你使用的 Obsidian、Anki 或其他同步工具控制。

| 功能 | 读取或发送的数据 | 如何关闭 |
| --- | --- | --- |
| 阅读和摘录 | 只读仓库中的 EPUB，写入笔记和插件数据。默认高亮即摘录 | 在设置关闭「高亮即摘录」可只保存高亮 |
| 离线查词 | 仅在导入时读取你用系统文件选择器选中的 CSV，可来自仓库外。索引存入本机 IndexedDB | 「管理词典 → 移除词典」，原 CSV 不变 |
| 手动翻译 | 默认关闭。测试发送固定例句，点击翻译发送选文，单词额外带上本句上下文 | 「配置云端翻译 → 停用翻译」，也可清除保存的密钥 |
| 双语自动摘录 | 单独确认后仅发送新保存的英文高亮原文，失败仍保留原文和回链 | 关闭「双语自动摘录」，已发送的请求无法撤回 |
| 制卡例句翻译 | 已配置云端服务时，打开单词或短语制卡预览默认会先查已有整句译文，缺译时仅发送所在句，可能计费 | 在「配置 Anki 制卡」关闭「制卡时自动翻译例句」。取消制卡无法撤回已发出的请求 |
| Books-Club | 登录和获取验证码时提交必要的账号信息，重新验证或确认写卡时仅携带登录令牌查询当前会员资格。详见下方说明 | 在「Books-Club 账号」退出登录，插件不在后台查询账号 |
| Anki | 配置或制卡时直连本机 AnkiConnect。查找时读取匹配的笔记及卡片，确认后新增或更新。主卡片默认含书名和回链。重置复习须另行启用并确认 | 关闭预览，不使用「制卡」或「配置 Anki」即可。没有后台推送 |

## 安装

1. 解压 `folio-reader-1.14.0.zip`，把整个 `folio-reader` 文件夹放到目标仓库的 `.obsidian/plugins/` 下。也可以在该文件夹内放入同一版本的三个发布附件。如果仓库使用了自定义配置目录，请相应替换 `.obsidian`。升级前按[恢复指引](RESTORE.md)备份，保留原有 `data.json`。
2. 检查 `.obsidian/plugins/folio-reader/manifest.json`、`main.js` 和 `styles.css` 在同一层。请勿再套一层同名文件夹。
3. 重启 Obsidian，在「设置 → 第三方插件」中启用 **Folio Reader**。如果列表没有刷新，请重新加载插件列表。若另一个阅读器已占用 EPUB 类型，可以在命令面板运行「Folio Reader：打开 EPUB」。
4. 把无 DRM 的 EPUB 放进仓库。点击文件打开。如果文件列表隐藏了 EPUB，可使用上述命令。

## 阅读与翻页

默认开启「自动适应窗口」。阅读区域足够宽时显示双页，章末右页可接下一章。分栏较窄时切换成单栏上下滚动。旧版已经开启分页的用户保留分页选择。

![双页阅读样例](docs/spread.png)

右侧圆形工具栏从上到下提供目录、本书高亮、摘录绑定、高亮显隐、阅读方式、字体设置和日夜模式。窄窗下工具栏移到书页上方。

- 单击第五个按钮，在「上下滚动阅读」和「左右翻页阅读」之间切换。插件会记住选择。要恢复自动切换，在文字按钮的菜单中选「自动适应窗口」。
- 点击书页下方的「上一页」「下一页」或使用鼠标滚轮。正文获得焦点时也可用方向键、Page Up、Page Down 和空格翻页。底部数字表示章节文件进度和章内页码或百分比。
- 月亮按钮只切换阅读器的夜间模式。眼睛按钮临时隐藏书中的高亮颜色，已有摘录和标记不会被删除。

## 第一次摘录

直接打开仓库中的 EPUB，选中一句话即可高亮或复制。手动插入会优先使用最近操作过、仍在编辑模式打开的 Markdown 笔记。

- **高亮**。点击色点即可标记并自动摘录。关闭「高亮即摘录」后仅标记。点击已标记的文字可以换色、摘录或删除。工具栏的菜单按钮提供章节目录和本书高亮。
- **复制摘录**。点击「复制摘录」后粘贴到任意笔记。粘贴后只显示摘录正文和末尾的 ↩ 图标。窄窗显示「复制」或复制图标。
- **插入**。点击工具栏上的笔记名称或「插入」，优先复用目标笔记中已有的章节分组。没有对应分组时，在光标处或当前摘录列表中插入。点击旁边的向下箭头可以改选笔记。没有目标时点击「插入」选择。若目标只读，请切换到编辑模式。
- **回到原文**。在笔记实时预览或阅读视图单击 ↩ 图标，插件打开或复用阅读标签页，短暂标出原句。悬停图标可查看「返回原文」提示。删除书中颜色后仍可回跳。原句与前一页的行数可能随排版变化。

## 智能选区与工具栏

工具栏根据这次选中的文字变化，无需为整本书指定语言。选中、展开工具栏和关闭工具栏都不会联网、创建高亮或写笔记。四色高亮、复制摘录和插入始终可用。

| 选中的内容 | 辅助操作 |
| --- | --- |
| 简繁中文、纯数字、残缺单词及无法判断的文字 | 保留基础操作 |
| 英文单词，包括中文里的 feedback | 「查词」打开本机释义。「翻译」根据所在句解释具体词义。「制卡」预览主卡片或生词本。「复制单词」保留大小写、内部撇号和连字符 |
| 英文短语或句段 | 「翻译」将选文译为简体中文。「制卡」预览短语卡片或句子卡。「仅复制原文」保留段落，不带 Markdown 引用和回链 |
| 中英混排整段 | 点击「更多」展开「翻译」「制卡」与「仅复制原文」 |

![双页阅读时在右页选中英文单词](docs/word.png)

例如选中 **“deliberate,”** 时，「复制单词」得到 **deliberate**。使用「复制摘录」、高亮或插入仍会保留原来的引号、逗号和完整回链。

窄窗通过「…」展开辅助操作。鼠标悬停图标可查看名称。选中正文后按 Tab 进入工具栏，方向键切换按钮，Home 和 End 跳到首尾，Enter 或空格执行。按 Esc 或点击 × 关闭。

[查看窄窗夜间模式](docs/compact-tools.png)

识别使用本地字符和词边界规则。其他使用拉丁字母的语言可能被识别为英文。短语与句段的标签只供参考。

## Books-Club 登录与会员权限

- 开启「设置 → Folio Reader → Books-Club 账号」，也可在 Anki 预览中点击「登录 Books-Club」。使用已有账号的邮箱、密码和图形验证码，或已绑定的中国大陆手机号和短信验证码登录。仅在点击「发送验证码」后请求短信。注册、绑定及会员管理在 [Books-Club 官网](https://books-club.cn/login) 完成。插件内不提供微信扫码、注册或支付。
- 无需登录即可连接本机 Anki，选择牌组和字段，编辑、复制草稿及查重。主卡片和短语的查找与变更预览、写入结果核验均为只读。自配 AI 与双语摘录不受会员限制，制卡预览翻译仍可能产生费用。
- 主卡片、短语卡片、生词本、句子卡的新增或更新均需当前有效的 **VIP 或 SVIP**。追加例句、修改字段、标签和同时确认的复习状态变更均属于写入。登录和重新验证不会自动发送。登录后请检查草稿并再次确认。
- 每次确认写入时在线验证，未来才生效的会员不计入当前资格。没有会员、已过期、登录失效或验证失败时保留当前草稿，可复制或重新验证。关闭制卡窗口会丢弃草稿。多步骤更新中断时可使用「核验上次发送」，请勿直接重发。
- 账号服务固定为 `https://books-club.cn/api`。邮箱登录使用 `/auth/captcha` 和 `/auth/login`，手机号登录使用 `/auth/sms/start` 和 `/auth/sms/complete`。登录时仅向该服务提交邮箱及密码或手机号、验证码及对应的验证标识。会员验证使用 `/membership/status`，仅携带登录令牌。不会向 Books-Club 发送书籍、卡片、牌组、仓库路径、AI 密钥或 AnkiConnect 密钥。
- 不保存密码、验证码。默认仅本次会话有效。支持 Obsidian 密钥存储的版本可勾选记住登录，将令牌、账号显示名和过期时间保存在密钥 `folio-reader-books-club-session`，不会写到插件的 `data.json`。退出登录会清除本机保存的这份会话。共享设备建议不要勾选。插件不在启动、阅读或切换书籍时自动请求 Books-Club。

[登录界面](docs/club-login.png) · [会员状态](docs/club-vip.png)

## 发送到本机 Anki

1. 打开桌面版 Anki 并启用 AnkiConnect API v6，确认当前用户。运行「配置 Anki 制卡」，也可在 Obsidian 设置的 Folio Reader 页面打开。默认地址是 `http://127.0.0.1:8765`，仅支持本机回环。密钥只在本次插件会话内有效。
2. 点击各组名称展开配置，选择已有的牌组和笔记类型，核对字段后点「保存配置」。不同卡片共用连接，分别保存映射。配置按设备和仓库保存。旧版的「单词卡」沿用到「生词本」，句子卡保留旧映射。
3. 在书中选取单词，点「制卡」。已配置主卡片或检测到同名 COCA30000 牌组与笔记类型时优先显示主卡片，随时可切到生词本。英文短语默认打开短语卡片，可切到句子卡。句段使用句子卡。
4. 编辑草稿后确认。主卡片和短语先查找，再预览变更，最后确认写入。修改内容或目标需要重新核对。预览里临时改动的配置仅在点「保存为默认」后生效。取消预览不写入。制卡不会创建高亮或摘录。

### 例句译文

打开主卡片、生词本或短语卡片时，插件会在「例句译文（可选）」中填入所在句的译文。单词释义与整句译文分开处理。

- 优先查同一本书同一章节文件的完整双语摘录，保留你在 Markdown 中改过的译文。查找范围包括绑定笔记、默认摘录笔记、自动摘录任务对应的笔记及近期编辑且仍打开的笔记。不会搜索整个仓库。
- 没有匹配时，复用本次阅读期间的整句译文，或等待同一句正在进行的双语摘录。找不到译文时，默认使用已配置的云端服务翻译所在句。无需开启「双语自动摘录」。点击「制卡」时就可能产生费用。
- 可直接编辑或清空译文。手动输入、修改原句或关闭预览都会停止回填。翻译中可取消并继续制卡。连接失败可点「翻译例句」重试，未配置服务也可以手填或留空。
- 在「配置 Anki 制卡」取消勾选「制卡时自动翻译例句」立即生效。关闭后仍可带入已有译文，也能单独点击「翻译例句」。发送到 Anki 前请核对最终文本。

[查看例句自动翻译预览](docs/anki-example.png)

| 用途 | 选哪些字段 | 确认后的行为 |
| --- | --- | --- |
| 主卡片 | Word、Example 必填。Source、Image、Times 可空 | 在指定牌组与笔记类型中查找单词，未命中时尝试离线词典给出的原形。仅更新唯一命中的笔记，追加原句、可选例句译文，保留已有例句。找不到时可切到生词本 |
| 短语卡片 | Phrase、Examples 必填，Meaning 留空时合并到 Examples | 已有短语追加新例句和新释义，保留手写内容。无匹配时新增。Basic 可映射 Front、Back |
| 生词本 | 单词、释义必填，音标、词性、例句及词典扩展可选 | 只新增。优先使用本次手动取得的语境释义，再尝试离线词典。可手填 |
| 句子卡 | 原文和译文或个人解释，通常映射到 Front 和 Back | 只新增。沿用选文及本次已有的译文，允许改写 |

**主卡片示例**　牌组和笔记类型都选 COCA30000，用 Word 查找 strategy，Example 保存所在句。原有的 Meaning 和 IPA 不参与写入。勾选「遇词次数 +1」并映射 Times 后，每条新例句加一次。重复发送同一句不重复追加、计数或重置复习。Times 含非数字内容时会停止更新，可取消计数再核对。书名、章节与 ↩ 按选项附加，Source 留空时显示在例句后，指定字段后追加到该字段。新主卡片配置默认勾选书名和本机回链。回链包含仓库相对路径，请留意同步和分享范围。

**「遗忘并重新激活」默认关闭。** 仅在主卡片新增例句时可用。勾选后先核对笔记、牌组、影响张数，再点击「确认更新并重置复习」。这会改变对应 Anki 卡片的学习进度。只想增加例句时请保持关闭。配置确认和普通查找均不改变进度。

- Image 可引用 Anki 媒体库中已有的图片，例如 `strategy.png`。插件不下载图片、不上传文件。例句会加粗选中的单词或短语，编辑原句后按纯文本发送。
- 生词本和句子卡可给可选内容指定字段、合并到背面或选择「不发送」。扩展字段只传已映射项。旧词典索引可继续查词，重新导入 ECDICT 后可使用英文释义、词频、星级、词形等扩展列。音频列仅作为文本标识。
- 需要新增的类型按 Anki 首字段跨牌组查重，重复时跳过。主卡片和短语更新前会复核牌组、模型及当前字段。多条完全同名结果不批量修改。写入过程分步完成，可能部分成功。遇到超时先用「核验上次发送」只读检查，不会静默重发。仍不明确时打开 Anki 确认。
- 连接失败可复制草稿或修改连接重新尝试。关闭窗口会丢弃草稿。Anki 的笔记和复习记录需要独立备份，回退 Obsidian 插件不能撤销已发生的更新。

[主卡片设置](docs/anki-settings.png) · [主卡片核对](docs/anki-main.png) · [短语预览](docs/anki-phrase.png) · [生词本](docs/anki-word.png) · [句子卡](docs/anki-sentence.png)

## 双语自动摘录

**默认关闭。** 从旧版升级、保存密钥、测试连接或使用手动翻译都不会开启此功能。

1. 在「设置 → Folio Reader」中保持「高亮即摘录」开启，配置并保存云端翻译服务。
2. 开启「双语自动摘录」。也可以从阅读器右侧的笔记菜单进入。核对接收地址、模型、发送范围和费用提示后点击「确认开启」。设置仅对本机当前仓库有效。
3. 在 EPUB 中新高亮一段英文。插件先保存带 ↩ 的原文，再发送选文。你可以继续翻页或切换绑定。译文会回到保存这条摘录时的笔记，和原文一起按章节排序。

![开启前核对接收方和发送范围](docs/auto-consent.png)

每条只发送被识别为英文的选文和必要请求参数。自动翻译单词不附原句。想了解单词在原句中的含义，可单独点击「翻译」。中文、混排、无法识别的选区、复制、手动插入、改色、恢复高亮、原文写入失败或重试写入、整理和旧摘录都不会触发自动请求。

### 查看进度和重试

点击书页上方的「翻译中」或「待处理」，或按 `Ctrl + P` 运行「Folio Reader：双语自动摘录与任务」。同时最多处理三条，未发出的任务按加入顺序等待。任务列表显示所有书籍的待处理项及本次使用期间最多十条成功记录。

| 状态 | 可采取的操作 |
| --- | --- |
| 翻译失败 | 原文和 ↩ 仍可用。检查网络、额度、密钥或选文长度，点该条的「重试翻译」。不会自动重试。每次请求最多 4,000 个字符，超时 30 秒 |
| 内容已变化 | 检测到原文、回链、块标识、目标文件变化或已有译文时停止回填。已收到的译文可在任务列表预览和复制。请在移出列表、重载或退出前复制需要的结果 |
| 已暂停 | 开启两个开关并确认原服务和模型后再手动重试。已发出的请求可能产生费用，即使中途关闭，重试也可能再次计费 |
| 已回填 | 可直接修改笔记中的译文。「移出列表」只移除任务记录 |

![失败重试、冲突预览与成功记录](docs/auto-tasks.png)

关闭「高亮即摘录」会暂停自动翻译。关闭「双语自动摘录」保留已写原文与译文。更换服务、地址或模型需要重新确认。未发送的旧任务不会改投，已发出的请求无法撤回，关闭后插件会尝试取消并忽略迟到的回复。

确认信息及未完成任务的书籍指纹、块标识、原书与笔记路径、校验摘要、接收方和模型保存在本机当前仓库的本地存储。任务记录不另存选文、译文或密钥。重启后只恢复仍能匹配原高亮的未完成记录，显示为暂停。清除本地存储或删除原高亮后，可能无法恢复重试入口。已有摘录和回链保留在笔记中。

## 双语摘录

选中英文后点击「翻译」。收到结果后，浮窗底部有三种操作。查看译文不会修改笔记，以下操作都不会重复请求翻译。

![选区翻译与双语操作](docs/bilingual-actions.png)

| 操作 | 结果 |
| --- | --- |
| 复制译文 | 复制纯文本译文 |
| 复制双语摘录 | 复制一个 Markdown 引用块，包含原文、一个 ↩ 和下方译文 |
| 插入双语摘录 | 写入上方显示的目标笔记并按章节整理。点击按钮右侧的下拉箭头可临时改选其他笔记 |

手动翻译单词时，双语摘录保存选中的词和它的语境释义。整句上下文只用于解释词义。「复制摘录」、普通插入以及未开启双语时的高亮即摘录只保存原文和 ↩。

**给已有摘录补译文**。在 Markdown 编辑模式下，把光标放到摘录中，按 `Ctrl + P` 运行「Folio Reader：为当前摘录添加译文」。输入或粘贴译文后点「添加译文」。该操作完全离线，可用于旧版摘录和自行翻译的段落。已有译文可以直接在笔记里改。

如果目标笔记已经有一条选区、原文和回链都相同的单语摘录，「插入双语摘录」只为它补上译文，沿用已有块标识。已有译文、同一位置存在多条摘录或原文被改动时，插件会提示并保留原内容。可以复制当前译文自行处理。

![示例中，点击右侧的 ↩ 后，左侧标出了对应原句](docs/bilingual.png)

**整理规则**。同一引用块内，上段原文末尾保留一个 ↩，下段是译文。两个段落一起按原书位置移动。相同句子出现在不同位置时各自保留译文。个人评论请写在引用块外，与摘录之间空一行。整理不会越过评论、代码块或其他书的摘录。

源码中，回链后的 `%%folio-tr:标识%%` 与译文末尾的 `^folio-标识` 应成对保留。[实时预览](docs/bilingual-live.png)和阅读视图会隐藏这两个标记。修改译文不影响原文校验。缺失、冲突或无法识别的标记会使该引用块跳过整理，插件不会把相邻中文猜成译文。

## 手动翻译

默认关闭。阅读、查词、摘录和回跳不需要密钥。翻译由用户选择的服务商处理，可能产生费用。发送前请确认你可以将选文交给该服务商。

### 单词的语境词义

选中一个英文单词后，点「查词」查看离线词典，点「翻译」请 AI 解释它在当前句子里的含义。两个视图可以直接切换。未配置服务时，点击单词工具栏的「翻译」会打开设置。查词未命中也不会自动请求翻译。

浮窗会在原句中标出选中的那一次用法，点击「复制译文」只复制解释。摘录、高亮和链接仍按实际选区生成。切回「查词」或换选其他文字会取消正在等待的翻译结果。

插件只在点击单词翻译后向前后取句，遇到句末标点、段落或换行标签就停下。每侧最多截取 512 个 UTF-16 代码单元。异常标点及缩写可能影响断句，特别长的句子只使用靠近单词的片段。语境不足时会要求模型说明不确定性。

![语境词义的模拟响应](docs/context-word.png)

[查看窄窗夜间效果](docs/context-narrow.png)

### 配置云端服务

1. 在命令面板运行「Folio Reader：配置云端翻译」，或进入「设置 → Folio Reader → 手动翻译」。第一次选择英文句段也可点击「配置翻译」。
2. 选择服务，核对实际接收地址和模型，在插件的密码框输入对应 API 密钥。可填 HTTPS 基础地址或完整的 `/chat/completions` 地址。自定义接口须支持 Bearer 认证和非流式 [Chat Completions](https://platform.openai.com/docs/api-reference/chat/create)。
3. 「测试连接」使用当前表单发送固定例句 *A quiet afternoon is perfect for reading.*，不使用书中内容。测试不保存配置。「保存并使用」切换到该服务，保存本身不会发请求。
4. 选择英文短语、句子或段落，核对工具栏里的接收方，再点「翻译」。中英混排与窄窗先点「更多」。浮窗对照显示原文和简体中文，点击「复制译文」复制纯文本。单词选区同时提供「查词」和「翻译」。

| 服务 | 默认模型 | 默认接收地址 |
| --- | --- | --- |
| [DeepSeek](https://api-docs.deepseek.com/api/create-chat-completion/) | `deepseek-flash` | `https://api.deepseek.com/chat/completions` |
| [通义千问](https://help.aliyun.com/zh/model-studio/compatibility-of-openai-with-dashscope) | [`qwen-flash`](https://help.aliyun.com/zh/model-studio/deep-thinking) | `https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions` |
| 自定义 | 按供应商填写 | 例如 `https://api.example.com/v1`，使用时换成实际地址 |

通义千问预设使用北京地域的通用地址。若使用其他地域或业务空间专属域名，请在填入密钥前按百炼控制台修改地址，并使用对应地域的密钥。不同供应商使用独立配置，修改接收地址后需要重新填写密钥。

![模拟响应下的双页翻译界面](docs/translation.png)

[查看翻译设置](docs/cloud-settings.png) · [查看窄窗夜间模式](docs/translation-narrow.png)。截图来自使用模拟响应的测试仓库。

### 数据与故障处理

- 手动翻译短语和句段只发送选文，手动单词翻译会附带单词在本句内的前后文。制卡翻译例句时只发送所在句。请求还包括翻译指令、模型参数及对应凭据。插件不附加书名、章节、路径、回链、笔记或历史对话，不经过 Book Club。每次最多 4,000 个字符，超长时请分段选择。复制和手动插入不触发翻译。只有单独开启双语自动摘录后，符合条件的新高亮才会触发翻译。
- 请求在 30 秒后超时。取消、关闭浮窗、改变选区、停用或切换服务都会终止当前请求或忽略已到达的旧结果。已经发送的内容无法撤回。服务要求重定向时停止请求，不自动重试或改用其他服务商。失败后可手动重试，仍能正常摘录原文。
- 各连接的模型、地址和密钥引用保存在本机当前仓库的本地存储里。支持 [Obsidian 密钥存储](https://github.com/obsidianmd/obsidian-developer-docs/blob/main/en/Plugins/Guides/Store%20secrets.md) 时由它保存密钥，否则密钥仅本次插件会话有效。换设备或清除应用数据后请重新配置。插件不会把密钥写入 `data.json`、Markdown、日志或发布包。
- 「停用翻译」保留配置。「清除密钥」需要再次确认，解除当前表单所选服务的凭据关联并清空插件保存的对应密钥。要撤销服务商发放的密钥，请在服务商控制台操作。

## 离线英汉词典

1. 准备一份 UTF-8 编码的 CSV。可先试用源码包内的[自制示例词典](docs/sample-ecdict.csv)。完整词库可从 [haimingyue/ECDICT](https://github.com/haimingyue/ECDICT) 获取 [ecdict.csv 原文件](https://raw.githubusercontent.com/haimingyue/ECDICT/master/ecdict.csv)。请保留原文件和[来源许可](https://github.com/haimingyue/ECDICT/blob/master/LICENSE)。
2. 在命令面板运行「Folio Reader：管理离线英汉词典」，或打开「设置 → Folio Reader → 管理词典」。点击「导入 CSV」，选取文件后等待完成。可在此输入 feedback 试查。
3. 在 EPUB 里选中一个完整的英文单词，点击「查词」。窄栏先点「…」。浮窗按词条显示音标、词性及中文释义，点击「复制释义」得到纯文本。「复制摘录」和高亮仍使用原文和完整回链。查词不会自动高亮、写笔记或发送网络请求。

![双页查词](docs/lookup.png)

查词优先匹配原始拼写，再处理大小写、弯撇号及连字符。原词缺失时按词典的词形变化查原形，也会尝试去掉所有格 's。原词自身有释义和原形记录时可同时查看两者。未命中时仅提示，可更换词典。词库没有标注的变形可能查不到。

### CSV 字段

| 列 | 是否必填 | 用途 |
| --- | --- | --- |
| word | 是 | 词条原文 |
| translation | 是 | 中文释义，支持字面量 `\n` 与引号内换行。空释义会跳过 |
| phonetic | 否 | 音标 |
| pos | 否 | 词性。释义开头的 n.、v. 等标记也会单独显示 |
| exchange | 否 | ECDICT 词形。例 `p:went/d:gone/i:going/3:goes`。变形词的 `0:go` 表示原形 |

首行为列名，用英文逗号分隔。含逗号或换行的字段需用双引号包裹，内部双引号写两次。支持额外列，插件不会请求音频地址或执行词典内容。只能直接导入 CSV，ZIP 请先解压。

### 保存与替换

插件分批建立索引，保存在当前设备的 Obsidian IndexedDB，按仓库路径隔离。无需 Python、Book Club、密钥或本机模型。完整词库不随插件包分发，插件不会自动下载。移动仓库、更换设备或清理应用存储后，请用原 CSV 再次导入。

每个仓库同时使用一份词典。替换期间原索引仍可查询。关闭导入窗口、点击取消、文件格式损坏或写入失败都不会主动移除现有词典。「移除词典」只清除本机索引，不改动源 CSV、EPUB、笔记或阅读数据。

## 在旁边打开本书摘录

点击书页右上角的「摘录」按钮，或在阅读器中打开命令面板，执行「Folio Reader：在旁边打开本书摘录」。笔记会在书页右侧打开。如果同一窗口的其他分栏已打开该笔记，会直接切到已有标签页。开启「自动适应窗口」时，阅读区变窄后会切换成滚动阅读，关闭笔记分栏后可恢复双页。

![左侧阅读 EPUB，右侧按章显示摘录](docs/side-by-side.png)

尚未创建笔记时，点击「摘录」会显示提示。可以在提示中绑定已有笔记，或开启「高亮即摘录」后添加第一条高亮。仅查看不会新建空文件或修改旧笔记。

## 自动摘录

「设置 → Folio Reader → 高亮即摘录」默认开启。也可以在工具栏的笔记菜单开关此功能，或为单本书绑定已有笔记。升级到 1.1.0 时会开启高亮即摘录，原默认目录「阅读笔记」改为留空。之后会记住你的选择。

「默认摘录文件夹」留空时使用 EPUB 所在文件夹。文件名采用书内标题加 ` - 摘录.md`，缺少标题时用 EPUB 文件名。比如 `Books/Ultralearning.epub` 会在旁边生成 `Books/Ultralearning - 摘录.md`。填入仓库相对路径可以统一存放。已手动绑定的笔记优先，解除绑定后恢复默认规则。

第一次新增高亮时，未绑定的书会自动创建笔记。遇到同名文件时，只有空文件或包含本书摘录的文件会被复用。其他同名文件会保留，摘录另存为「书名 - 摘录 (2).md」等。已在编辑的笔记以编辑器内容为准。改色、恢复、删除高亮均不会重新追加。更换绑定只影响后续摘录。手动插入目标与自动摘录绑定分开管理。

### 写入失败时

- 自动创建的笔记丢失后，下次高亮会按默认规则创建或复用摘录笔记，仅写入新摘录。
- 手动绑定的笔记丢失时会保留高亮并提示。恢复原笔记后，点书中的高亮，再点「重试」。也可以在「查看本书高亮」里找到带重试图标的条目，点击定位。
- 如果换绑了其他笔记，「重试」仍指向原来的笔记。选择「改投」才会把该条摘录写入新绑定的笔记。悬停按钮可核对目标。自动摘录末尾的 `^folio-…` 用于重试去重。

## 按章节分组

每章使用一个 Markdown 二级标题，例如 `## Foreword`。在 Obsidian 的大纲中点击章名即可跳到该章的摘录。章节按原书目录和阅读顺序排列，章内按原句的起始位置排序，补摘时复用已有标题。回跳图标 ↩ 紧跟在摘录最后一段的末尾，中间留一个空格。旧版的「返回原文」链接在预览时也会显示为图标。执行整理命令后，旧链接的 Markdown 标签会更新为 ↩，独立链接行会合并到正文末尾。下例缩短了链接地址。

```markdown
## 第一章 窗边

> 早晨，桌上有一封信。 [↩](obsidian://folio-reader?…)

> 下午，我拆开信封。 [↩](obsidian://folio-reader?…)

## 第二章 重读

> 第二次读到这里时，我停了下来。 [↩](obsidian://folio-reader?…)
```

选区跨段时以开头所在章节为准。同一文件含多个目录锚点时，以选区前最近的目录锚点为准。若没有可用目录则尝试正文标题，最后使用章节序号。整理旧摘录时，插件会把原来源行中的章名存进链接参数，再移除重复显示的书名和章名。原文位置、正文和块标识保持不变。实时预览会隐藏块标识，切换到源码模式时可查看。

高亮即摘录、点击「插入」都会对同一本书的连续摘录排序，按章节和文中位置排列，兼容 1.0.0 的手动和自动摘录。即使先读第二章、再摘第一章，第一章的摘录也会排在前面。复制到剪贴板后自行粘贴的内容可在笔记编辑模式按 `Ctrl + P`，运行「Folio Reader：按章节分组并按书中顺序整理当前笔记的摘录」。

整理仅合并同书连续摘录及对应的章节二级标题。自定义标题、个人评论或其他书籍会划分独立区域，插件不会跨区域移动内容。未能识别的回链及代码块不会参与排序。删除高亮不会删除摘录。自动摘录不会重复写入相同选区，手动仍可在不同位置引用。

## 文件与备份

- EPUB 只读。阅读、摘录写入、排序、查词和回跳均在本地完成。测试连接、手动翻译、双语自动摘录和制卡时的例句翻译可向配置的服务发出请求。阅读器使用统一排版，书内脚本、远程样式和外部图片不会被导入。
- 完整回跳链接记录文件 SHA-256、仓库相对路径、EPUB CFI 选区、章节名、文本校验值和格式版本。源码较长，分享笔记时请留意链接中包含相对路径。无需原高亮记录即可定位。
- 移动、改名时优先在 Obsidian 内操作。若旧路径失效，按提示重选仓库中的原文件。重新打包或换版会改变指纹，插件会拒绝自动跳转。内容完全相同的文件共享同一份阅读记录。
- 备份原 EPUB、笔记及插件目录中的 `data.json`。只恢复前两者并重新启用插件仍可用完整链接，但颜色、设置、绑定和进度需要后者。升级请保留数据文件。

## 支持范围

面向桌面端可选中文字的 EPUB 2 / EPUB 3，优先支持 UTF-8、符合 XML 规范的流式书籍。双页模式下两边都可以跨段选择、摘录和高亮。选区不能横跨左右两页，需要连续选择较长文字时可切换为上下滚动阅读。章节之间通过目录或翻页切换。

不支持 DRM 解密、扫描件文字识别、跨章节文件选区或书籍换版自动匹配。固定版式、嵌入字体、数学公式、复杂 SVG 和多媒体可能简化或缺失。单个章节 XML 超过 12 MiB、单张图片超过 16 MiB 时有限制。阅读进度按章节和章内比例保存，摘录链接按选区定位。测试范围见 TESTING.md。

## 从源码构建

使用 Node.js 24 和 pnpm 8.6.0。安装包不需要开发依赖。运行桌面测试前请阅读[测试说明](TESTING.md)。

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm run release:local
pnpm run test:reader
pnpm run test:desktop
pnpm run test:https
```

HTTPS 测试另外需要 OpenSSL，可通过环境变量 `OPENSSL` 指定。它仅连接本机临时测试服务。各测试均使用虚构凭据，不需要真实 API 密钥。详见 [测试记录](TESTING.md)。

阅读引擎通过 JSZip 读取归档，使用浏览器 XML 解析器重建受限章节，并使用 epub.js 的 EpubCFI 模块定位。构建时用原生 DOMParser 替代上游备用 XML 解析器。阅读器、笔记写入与持久化分别位于 `src/reader.ts`、`src/main.ts` 和 `src/core.ts`。第三方声明见 THIRD-PARTY-NOTICES.txt。

## License

Folio Reader uses the [MIT License](LICENSE). The bundled epub.js code (FuturePress), JSZip, Pako and zlib retain their [third-party notices](THIRD-PARTY-NOTICES.txt). No published books or full dictionaries are redistributed. The example CSV and EPUB test fixtures are synthetic.

项目按 MIT 协议发布。可选词库 [haimingyue/ECDICT](https://github.com/haimingyue/ECDICT) 的[仓库许可](https://github.com/haimingyue/ECDICT/blob/master/LICENSE)为 MIT，版权声明为 Copyright (c) 2025 Linwei。请自行确认所选数据的使用权限。插件不分发完整词典、索引或出版书籍。
