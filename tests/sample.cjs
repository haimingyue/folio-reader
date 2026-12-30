const JSZip = require("jszip");
module.exports = async function sample(lang = "zh", old = false, spread = false) {
  const zip = new JSZip();
  const title =
    lang === "tools"
      ? "阅读与练习"
      : spread
        ? "候潮记"
        : lang === "mixed"
          ? "雙語筆記 Reading"
          : lang === "zh"
            ? "窗边的阅读札记"
            : "Notes by the Window";
  zip.file("mimetype", "application/epub+zip");
  zip.file(
    "META-INF/container.xml",
    '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>',
  );
  zip.file(
    "OPS/book.opf",
    '<package version="' +
      (old ? "2.0" : "3.0") +
      '" xmlns="http://www.idpf.org/2007/opf"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>' +
      title +
      '</dc:title></metadata><manifest><item id="a" href="one.xhtml"/><item id="b" href="two.xhtml"/><item id="toc" ' +
      (old
        ? 'media-type="application/x-dtbncx+xml" href="toc.ncx"'
        : 'properties="nav" href="toc.xhtml"') +
      '/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>',
  );
  const wrap = (s) =>
    '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>' +
    title +
    "</title></head><body>" +
    s +
    "</body></html>";
  const toc =
    lang === "tools"
      ? ["一 · 把书读慢一点", "Practice and feedback"]
      : spread
        ? ["版权信息", "楔子"]
        : lang === "mixed"
          ? ["第一章 · Reading", "第二章 · 重讀"]
          : lang === "zh"
            ? ["一 · 在窗边", "二 · 重读的意义"]
            : ["By the window", "Reading twice"];
  zip.file(
    "OPS/toc.xhtml",
    wrap(
      '<nav epub:type="toc"><a href="one.xhtml">' +
        toc[0] +
        '</a><a href="two.xhtml#second">' +
        toc[1] +
        "</a></nav>",
    ),
  );
  zip.file(
    "OPS/toc.ncx",
    "<ncx><navMap>" +
      toc
        .map(
          (t, i) =>
            "<navPoint><navLabel><text>" +
            t +
            '</text></navLabel><content src="' +
            (i ? "two" : "one") +
            '.xhtml"/></navPoint>',
        )
        .join("") +
      "</navMap></ncx>",
  );
  const phrase =
    lang === "mixed"
      ? "讀書要保留 feedback 與「原文」。"
      : lang === "zh"
        ? "阅读需要耐心。"
        : "Reading takes patience.";
  const filler =
    lang === "zh"
      ? "把书翻到上次停下的地方，窗外的光已经移到了桌角。读到一句熟悉的话，我把它抄在纸上，留出一些空白，等着下一次阅读时再回来。"
      : "I found a line I had copied last winter. The light had moved to the far side of the desk. I left space for a second thought.";
  const para = "<p>" + filler + "</p>";
  zip.file(
    "OPS/one.xhtml",
    wrap(
      "<h1>" +
        toc[0] +
        "</h1><p>" +
        phrase +
        "</p>" +
        para +
        '<p>One <b>two</b> three.</p><a href="two.xhtml#second">Next</a><img src="dot.png"/><img src="https://example.invalid/blocked"/><script>top.bad=1</script><style>@import "https://example.invalid/a";</style>' +
        para.repeat(12),
    ),
  );
  zip.file(
    "OPS/two.xhtml",
    wrap(
      "<h1>" +
        toc[1] +
        "</h1><p>" +
        phrase +
        "</p>" +
        para.repeat(7) +
        '<p id="second">' +
        phrase +
        "</p><p>After <em>the</em> rain.</p>" +
        para.repeat(8),
    ),
  );
  zip.file(
    "OPS/dot.png",
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/a7sAAAAASUVORK5CYII=",
      "base64",
    ),
  );
  if (lang === "footnotes") {
    zip.file(
      "OPS/marker.png",
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAS0lEQVR4nGNgwAHCKub+R8a41BHUSLRBhDQSNAibIhggaAAuW/AZgGIIqc5HMQCfAkIuABsyDAygaSwQbQDFCYkqSZnizETIIFzqAG1S69R17cv1AAAAAElFTkSuQmCC",
        "base64",
      ),
    );
    zip.file("OPS/bad.png", "not a valid image");
    const icon = (alt, size) =>
      '<sup><a epub:type="noteref" href="#dup"><img class="epub-footnote" src="marker.png" width="' +
      size +
      '" alt="' +
      alt +
      '"/></a></sup>';
    const body = (text) => '<aside epub:type="footnote" id="dup">' + text + "</aside>";
    zip.file(
      "OPS/one.xhtml",
      wrap(
        "<h1>窗边的灯塔</h1>" +
          body("第一条注释，指早期的港口灯塔。") +
          '<p id="first">黄昏时，海面上的雾薄了。' +
          icon("第一条注释，指早期的港口灯塔。", 10) +
          "灯光照亮了岸边的小路。</p>" +
          body("第二条注释，指海图中的标记。") +
          '<p id="last">我们在旧海图上找到了记号。' +
          icon("第二条注释，指海图中的标记。", 11) +
          "</p>" +
          '<p>Across chapters <a role="doc-noteref" href="two.xhtml#note">[1]</a> and a <a href="two.xhtml#second">regular link</a>.</p>' +
          '<p>城外没有路灯。<a epub:type="noteref" href="#inline">②</a>我们听着潮声回家。</p>' +
          '<aside id="inline" role="doc-footnote"><p>A <i>quiet</i> evening.</p><p>Second line <a role="doc-backlink" href="#first">↩</a></p></aside>' +
          '<p>小图 <img width="36" height="900" alt="标尺" src="dot.png"/> <img style="width: 2em; color:red; background:url(https://example.invalid)" alt="示意" src="dot.png"/></p>',
      ),
    );
    zip.file(
      "OPS/two.xhtml",
      wrap(
        '<h1 id="second">On the shore</h1><p>Waves <sup><a role="doc-noteref" href="#local">2</a></sup> broke against the rocks.</p>' +
          '<aside id="local" epub:type="footnote">The tide was coming in.</aside>' +
          '<aside id="note" epub:type="endnote">An endnote in another chapter.</aside>' +
          '<p><a href="#orphan" epub:type="noteref"><img class="epub-footnote" width="800" alt="注释备用文字" src="marker.png"/></a> 远处的潮水涌来。</p>' +
          '<p>潮汐表<a epub:type="noteref" href="#tide"><img src="bad.png"/></a>与灯塔<a epub:type="noteref" href="#missing"><img src="https://example.invalid/missing.png" alt="另一条说明"/></a>。</p>' +
          '<aside role="doc-footnote" id="tide">潮汐观测记录</aside>' +
          '<p><a epub:type="noteref" href="#long">长注</a></p><aside id="long" epub:type="footnote">' +
          filler.repeat(10) +
          "</aside>" +
          '<p><img width="900" src="dot.png" alt="插图甲"/></p>' +
          '<img src="dot.png" width="12px;display:none" style="width:calc(10px + 1em);position:fixed" alt="测试图"/>' +
          '<aside epub:type="footnote" id="unused">Unreferenced material must remain readable.</aside>',
      ),
    );
  }
  if (lang === "tools") {
    zip.file(
      "OPS/one.xhtml",
      wrap(
        "<h1>" +
          toc[0] +
          "</h1>" +
          "<p>读书时，碰到特别有意思的句子，我会先读一遍，再把书合上。等上几分钟，试着用自己的话复述一遍。</p>" +
          "<p>第一遍閱讀讓人熟悉文字，第二遍才看清細節。</p>" +
          "<p>老师在我的笔记旁写下了 <em>feedback</em> 这个词。原来，练习之后得到的反馈，往往比反复阅读更有用。</p>" +
          "<p>2026</p><p>练习时要辨认 feed<b>back</b> 的完整边界。</p>" +
          "<p>Our strategy is to test ourselves before rereading. A strategy should suit the task.</p>",
      ),
    );
    zip.file(
      "OPS/two.xhtml",
      wrap(
        "<h1>" +
          toc[1] +
          "</h1>" +
          "<p>“We don’t learn a passage by counting how often we read it,” she said. “We learn it by remembering what matters.”</p>" +
          "<p>It is a well-known habit to underline the first sentence and move on. Try a different approach.</p>" +
          "<p>Start with “deliberate,” then look at the word that follows it. What makes deliberate practice different from repetition?</p>" +
          "<p>Keep  the Original wording.</p><p>Don’t change the writer’s punctuation.</p>" +
          "<p>Read the passage again and compare your answer with the one you wrote yesterday.</p>",
      ),
    );
  }
  if (spread) {
    zip.file(
      "OPS/one.xhtml",
      wrap(
        "<h1>版权信息</h1><p>书名：候潮记</p><p>作者：南浦</p><p>版本：阅读样章</p><p>语言：简体中文</p><hr/><p>本书为 Folio Reader 排版测试样书</p>",
      ),
    );
    const story = [
      "轮船进港的那天，城里下了一场很大的雨。码头上的人纷纷挤到候船室里去，只有一个穿蓝布褂子的老人，站在雨里，举着一面小小的白旗。那旗子早被淋透了，湿漉漉地贴在竹竿上。他迎着风，把旗子展开，又看它慢慢地垂下来。",
      "我在舷梯上认出了他。他是外祖父从前的同事，大家都叫他老周。小时候我常去看他们在堤岸上测量水位。每天早晨五点，老周准时从值班室出来，先把一只铜壶搁在炉子上，再拿起望远镜，走到那根漆成红白两色的水尺跟前。",
      "离开这里的时候，我只有十一岁。如今值班室已经拆了，堤岸往外移了半里，老周却还在这里等我。",
      "“你怎么知道是今天？”我问。",
      "他把竹竿往腋下一夹，从口袋里掏出一张折得方方正正的纸，递到我面前。我以为那是一封信，打开看时，却是外祖父亲手绘制的一张潮汐表。纸的边角发了黄，有几处还沾着浅褐色的水渍。",
      "我顺着他手指的方向往下看。最末一行，挨着今天的日期，有一枚铅笔画的小小的圆圈。旁边写了两个字，回家。",
      "天快黑了。隔着雨幕，远处的灯塔亮了起来。白光扫过水面，照亮了堤岸尽头的一截石阶，又很快地移向别处。",
    ];
    zip.file(
      "OPS/two.xhtml",
      wrap(
        "<h1>楔子</h1>" +
          Array.from({ length: 7 }, (_, i) =>
            story.map((t, j) => '<p id="s' + i + "-" + j + '">' + t + "</p>").join(""),
          ).join(""),
      ),
    );
  }
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
};
