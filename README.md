# Folio Reader

Read reflowable EPUB books in an Obsidian desktop vault. Highlight a passage to save it under its chapter in a Markdown note, then follow ↩ back to the exact selection. Reading, highlighting and copying drafts work offline without an account. Sending or updating Anki cards requires online verification of a Books-Club VIP or SVIP membership. The interface is in Simplified Chinese. Requires Obsidian desktop **1.8.7 or later**.

[简体中文使用指南](README.zh-CN.md) · [Release notes](CHANGELOG.md) · [Recovery guide](RESTORE.md) · [Report an issue](https://github.com/haimingyue/folio-reader/issues)

![EPUB highlights and their Markdown excerpts in adjacent panes](docs/side-by-side.png)

## Quick start

1. Download the three assets from the [latest release](https://github.com/haimingyue/folio-reader/releases/latest) or extract them from a local build. Put `main.js`, `manifest.json` and `styles.css` in `.obsidian/plugins/folio-reader/` inside your vault. Restart Obsidian and enable Folio Reader under **Community plugins**. Keep `data.json` when upgrading.
2. Open a DRM-free EPUB in your vault. If another plugin handles EPUBs, use **Folio Reader: 打开 EPUB** in the command palette.
3. Select a passage and click a color. By default the excerpt goes into a Markdown note next to the book, grouped under a chapter heading. Use **复制摘录** to copy or **插入** to insert it into a different note.
4. Open the note in Live Preview or Reading view and click ↩. The link still works if you remove the highlight. Keep the original EPUB available.

To report a problem, include the plugin version, desktop OS, Obsidian version and steps to reproduce it with a sample passage. Remove API keys, account details, vault paths and private book content.

## Reading and excerpts

**Reading progress in 1.20.0.** In **Folio Reader → 管理同步** on each desktop, choose the same vault folder and a device name. Progress defaults to local only, independently of highlight sharing. Choose **同步，跳转前询问** for a prompt or **同步，打开时自动跳转** to resume on opening a book. Sync the same EPUB and the folder's `Progress/*.json` files with your vault sync tool. Turn a page or scroll to share a position. The most recent reading time wins even when rereading. A verified text anchor takes priority over the chapter percentage. Changes received while reading always prompt first. After dismissing a prompt, run **查看其他设备的阅读进度** in the reader to check again.

**Recover highlights from Markdown.** Open an excerpt note and run **从 Markdown 摘录恢复高亮**. Review matches against the original EPUB, choose a color and confirm. Running the command in the reader limits recovery to that edition. Edited quotes, duplicates and ranges already covered are skipped. Known deletions are unchecked. A merged quote restores one highlight. The original color and automatic note ownership cannot be inferred. Recovery leaves Markdown untouched, offers immediate undo and participates in highlight sharing if enabled.

**Cross-device highlights in 1.19.0.** Back up your vault first. On each desktop open **Folio Reader → 跨设备高亮同步与阅读进度 → 管理同步**, choose the same folder and enable the switch. This is optional and off by default. Existing highlights are imported automatically. Use your vault sync tool to transfer the original EPUB, notes and all JSON files under `Folio Reader/Highlights` or the selected folder. Your devices must use the same EPUB bytes. Use **立即合并跨设备高亮** to rescan locally available files.

Each device writes its own file per book. Concurrent additions survive, identical locations deduplicate and deletion wins against a concurrent recolor. Undo a deletion on the originating device. Incoming changes refresh highlights without editing Markdown, translating or writing Anki cards. Highlight files exclude reading position, note bindings and credentials. Back up all replicas, including deletion records. Disabling the switch leaves the files in place.

**EPUB footnotes in 1.18.0.** Click a superscript or focus it and press Enter or Space to read and copy a note. Press Escape to close it. Folio collapses clearly identified, paired text notes in the same chapter and can preview linked notes from other chapters. Unmatched notes and notes containing tables or images remain in the book. Ordinary images use safe numeric size hints and fit the page. Pagination may change. Existing highlights and excerpt links keep their source locations.

**Deleting highlights in 1.17.0.** Deleting a highlight also removes its verified automatic excerpt and unedited automatic translation by default, including after upgrading. Turn off **删除高亮时同步删除摘录** in settings to keep excerpts. Shared excerpts follow the remaining ranges. A changed range loses its old automatic translation without sending a new request. Manual inserts, edited quotes, referenced blocks and uncertain matches stay in place. No cleanup runs on upgrade. Use **撤销** in the notice or **撤销上一次删除高亮** from the command palette to restore the last deletion in this session while the affected note and highlights are unchanged.

**Smart excerpts.** Highlighting part of a sentence and then the whole sentence updates a single automatic quote and its ↩ link. Matching uses verified positions in the same EPUB edition and chapter. Overlapping highlights of the same color combine. Other colors remain visible. Manual insertion remains available for separate quotes. Turn off **自动合并重叠摘录** in settings to keep overlaps separate. Adjacent selections stay separate unless enabled for that book.

Use **撤销** on the notice or **撤销上一次摘录合并** to undo the last merge while the note and highlights are unchanged. To review older duplicates, open a note in editing mode and run **整理当前笔记中的重复摘录**. Preview the changes before confirming. The original EPUB is required. The command works locally on the current note, leaves highlights and Anki cards untouched and skips edited originals or conflicting block references. Check any retained translations after expanding a quote.

Since 1.15.2, EPUB links use `epub` for the book's vault-relative path. If an older ↩ link shows “Vault not found”, enable Folio Reader in the vault that contains the book and click the icon in Live Preview or Reading view. To update the links in one note, open it in editing mode and run **Folio Reader: 修复当前笔记的旧版原文回链**. The command is undoable. It leaves other notes and existing Anki cards alone.

Use a two-page spread on a wide screen or scroll through one chapter at a time in a narrow pane. Select a color to save a highlight. Excerpts appear under level-two chapter headings in book order, even if you select a later passage first. You can turn off automatic capture, bind a different note, or change the default folder.

![Two-page view in a wide pane](docs/spread.png)

For offline English–Chinese lookup, import your own ECDICT CSV in the dictionary settings. Try the [small synthetic example](docs/sample-ecdict.csv) first. For bilingual notes, configure a provider, test manual translation, then enable automatic translation if you want it. The original passage is saved first. You can review failed translations and retry them.

![Bilingual excerpts in Markdown](docs/bilingual.png)

Use the card preview to check the word, example and translation before sending to Anki. Pick the deck, note type and fields in the AnkiConnect settings. Check the changes shown for an existing note before confirming an update.

## Privacy, network and costs

**Optional payment.** Sending new cards or updating existing cards via AnkiConnect requires a Books-Club account and an active paid VIP or SVIP membership. Reading, editing drafts, copying, lookup, mapping and duplicate checks are available without Books-Club. Optional cloud translation may require a separate account, API key and provider fees. There is no analytics, advertising, remote code or automatic dictionary download.

- **Local files.** Books, notes and plugin data stay in your vault. The optional offline dictionary reads only the CSV you explicitly choose, which may be outside your vault. Its index is stored locally in IndexedDB. Remove the index in dictionary settings. Your original CSV stays intact.
- **Optional progress sharing.** Each device writes one plaintext file with its display name, random ID, book fingerprints, chapter labels, timestamps and positions. These can reveal reading history to anyone with access. Local caches and dismissed reminders stay on the device. Switching to local mode leaves existing files in the vault.
- **Optional highlight sharing.** Highlight files contain readable passages, book and chapter titles, vault paths, positions, colors, random device IDs and revision metadata. Anyone with access to these files may read them. Transfer is handled by your existing sync provider. Folio Reader does not upload them to a server.
- **Cloud translation needs a configured service and key.** Testing a connection sends a fixed sentence. Manual translation sends selected text, with nearby sentence context for a single word. Separately enabled bilingual capture sends the saved English highlight. With the new consent prompt, a merged excerpt can include English outside the latest selection. Old approvals cover only the current selection. Turn bilingual capture off and on to review the new scope. When you open a word or phrase card, Folio first checks for a saved translation of the example sentence. If none is available, the sentence is sent to your configured service by default, even if you later cancel the card. Uncheck 制卡时自动翻译例句 in Anki settings to disable this. Requests include translation instructions, model parameters and your API credential. They go directly to the selected DeepSeek, Alibaba Cloud Qwen or custom HTTPS endpoint. Provider terms, data retention and pricing apply. Turn off bilingual capture and disable translation in settings to stop requests.
- **Books-Club sign-in.** User-initiated login sends your email, password and image challenge response, or a bound phone number and SMS challenge response, to `https://books-club.cn/api`. Each confirmed write verifies your membership online at `/membership/status` using the access token only. Books-Club receives no card contents, deck names, books, notes or AI credentials. No background account checks. Your password and codes are never saved. Login is session-only unless you opt in to Obsidian secret storage for the session token, display name and expiry. Sign out under Books-Club 账号. An unavailable service blocks writes and leaves the current draft open.
- **Anki is optional.** Anki data goes directly to local AnkiConnect. Opening setup or a preview reads the catalog. Looking up a word or phrase reads matching local notes and cards. Confirmation sends chosen content, fields and tags for creation or update. Existing examples are preserved. A new main profile includes the book title and a vault-relative link by default. Disable these options to omit them. Resetting and reactivating matched cards is off by default and requires explicit confirmation. Verification is read-only. Avoid these actions to stay disconnected. Anki sync is managed separately.

## Compatibility and development

Folio Reader supports text-based, reflowable EPUB 2 and EPUB 3 books. Scanned pages, DRM and fixed-layout content are outside the supported scope. Back up your vault before replacing a book with a different edition. A new edition may have different text locations.

Use Node.js 24 and npm 11. Run `npm ci` in a clean checkout, then `npm run build` to produce `main.js`. Run `npm run release:local` for type checks, linting, tests and packaging. See [testing notes](TESTING.md) and the [release checklist](RELEASING.md).

## License

Folio Reader uses the [MIT License](LICENSE). The bundled epub.js code (FuturePress), JSZip, Pako and zlib retain their [third-party notices](THIRD-PARTY-NOTICES.txt). No published books or full dictionaries are redistributed. The example CSV and EPUB test fixtures are synthetic.
