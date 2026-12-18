# Folio Reader 发布清单

版本 **1.14.0**，仓库 [haimingyue/folio-reader](https://github.com/haimingyue/folio-reader)。本地构建、回归和打包与公开发布分开进行。此仓库的工作流只读，不创建标签、不上传附件、不提交目录。测试范围和限制见 [TESTING.md](TESTING.md)。

## 社区目录资料

| 项目 | 准备值 |
| --- | --- |
| Name / ID | Folio Reader / `folio-reader` |
| Author / License | 逃离平庸 / MIT |
| Description | Read EPUB books, highlight text, save bilingual Markdown excerpts with precise backlinks, and create Anki cards. |
| Desktop | Obsidian 1.8.7 或更高版本。桌面专用，界面为简体中文 |
| Version / Git tag | `1.14.0`，不加 v |
| Payment | **Optional payment**。直接新增或更新 Anki 卡片需要 Books-Club 账号及有效 VIP 或 SVIP。用户选用的翻译服务也可能要求账号和付费 |
| Keywords | EPUB, reading, highlights, excerpts, bilingual, Anki |
| 图片 | [双页](docs/spread.png) · [窄窗](docs/narrow.png) · [查词](docs/lookup.png) · [双语摘录](docs/bilingual.png) · [例句译文](docs/anki-example.png) · [主卡片设置](docs/anki-settings.png) · [核对变更](docs/anki-main.png) |

本次在[公开插件列表](https://github.com/obsidianmd/obsidian-releases/blob/master/community-plugins.json)中未发现相同 ID 或全名。此项不预留名称。提交前重查，并确认 GitHub 所有者、作者署名、仓库可见性、付费分类和提交账号。

## 从源码重建

在独立目录解开源码包，进入含 `manifest.json` 的根目录。使用 Node.js 24 和 pnpm 8.6.0。

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm run release:local
pnpm run test:https
pnpm run test:reader
```

桌面、实书、完整词典和旧包恢复按[测试说明](TESTING.md)单独运行。构建入口是 `pnpm run build`，输出可读的 CommonJS。运行时使用 Obsidian、CodeMirror 和桌面 Node 内置模块，不需要用户另装 npm 包。

- `release:local` 依次运行类型检查、构建、[Obsidian ESLint 规则](https://github.com/obsidianmd/eslint-plugin)、单元测试和本地发布校验，最后重新解压验证两份 ZIP。检查覆盖版本、描述、隐私声明、README 链接、运行时依赖、许可、常见敏感串和源文件范围。自动检查不能代替人工检查。
- `dist/1.14.0/assets/` 只放三个独立发布附件。另有手动安装包、源码包、`RELEASE.md` 和 `SHA256SUMS`。校验值用于核对本地文件一致性。
- 源码包的 `folio-reader/` 内层目录可直接作为仓库根目录。包括锁文件、测试、文档、许可和只读 CI。检查隐藏文件也进入版本控制。保留合成测试数据，排除个人仓库、真实词库、实书、测试配置、依赖目录、构建输出和密钥。复查图片和 [第三方声明](THIRD-PARTY-NOTICES.txt)。
- 候选版本变化时同步更新 `manifest.json`、`package.json`、`versions.json`、README、版本说明和本清单。可设置环境变量 `FOLIO_RELEASE_TAG` 校验拟用标签。标签构建会自动检查 GitHub 标签。后续版本保留历次已发布的版本映射。

账号相关改动应复测登录、退出、授权变化和服务不可用时的行为。核对 README 中的账号、网络和付费说明。真实账号测试与自动化测试分开记录。确认发布内容不含个人会话或验证码，会员服务故障时免费功能仍可用。

## 获得公开发布授权后

1. 在 GitHub 建立源码仓库。默认分支根目录应能直接看到 manifest、README、LICENSE 和构建入口。记录实际提交 SHA，确认 CI 通过，从同一提交重建附件。
2. 按[官方提交指南](https://docs.obsidian.md/plugins/releasing/submit-plugin)创建正式 GitHub Release。使用上表的标签，从 `RELEASE.md` 复制发布说明，分别附上 `main.js`、`manifest.json` 和 `styles.css`。只上传 ZIP 无法供社区安装。重新下载附件核对散列，在空白仓库复测安装、回跳及关闭插件。
3. 登录 [Obsidian 社区目录](https://community.obsidian.md)，关联 GitHub 账号，选择有权限的仓库。按[提交要求](https://docs.obsidian.md/community-directory/submission-requirements-for-plugins)和[开发者政策](https://docs.obsidian.md/community-directory/developer-policies)复核必填项及网络披露。首次提交通过目录办理。
4. 在条目管理页可用时，使用 **Review branch** 对选定的分支、标签或提交 SHA 进行官方预扫描。核对依赖安装、自动构建、权限、网络连接、源代码与发布附件的匹配情况。处理报告后重新验证，记录扫描链接、SHA、结果和仍需人工复核的项目。预扫描和正式审核的区别、付费分类见[目录常见问题](https://docs.obsidian.md/community-directory/faq)。

如发现原文丢失、定位到错误句子、改写无关笔记、非预期外发、重复写卡或未经确认的复习进度变化，暂停发布，按[恢复指引](RESTORE.md)处理。实际发布前应另用授权测试账号验证选定云服务，不使用读者的摘录、API 密钥或私人牌组。
