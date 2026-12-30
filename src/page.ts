export const pageStyle = `
*{box-sizing:border-box}
html{overflow-x:hidden;scrollbar-width:thin;scrollbar-color:#9099ab55 transparent;overflow-anchor:none}
body{margin:0 auto;max-width:39em;padding:4px 14px 48px;
line-height:1.88;overflow-wrap:anywhere;font-family:Georgia,"Noto Serif CJK SC","Songti SC","SimSun",serif;
color:var(--ink);background:transparent;cursor:text;user-select:text;-webkit-user-select:text}
body.sans{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;line-height:1.87}
html.pages{overflow:hidden;scrollbar-width:none}
.pages body{height:100vh;width:100vw;margin:0;padding:0;max-width:none;
column-width:100vw;column-gap:0;column-fill:auto}
h1,h2,h3,h4{font-weight:550;line-height:1.47;letter-spacing:.005em;break-after:avoid;margin:1.5em 0 .85em}
h1,body>h2:first-child{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;
font-weight:450;color:var(--chapter);font-size:1.54em;border-inline-start:4px solid currentColor;
padding-inline-start:.42em;margin:1.25em 0 1.9em}
h2{font-size:1.3em}h3{font-size:1.14em}
p{margin:0 0 1em;orphans:2;widows:2}
.center,.credits{text-align:center}
.credits :is(h1,h2),h1.center{color:inherit;border:0;padding:0;margin:.45em 0 1em}
.credits p{margin:0 0 1em}
hr{border:0;border-top:1px solid currentColor;opacity:.45;width:94%;margin:1em auto}
a[href]{color:var(--link);cursor:pointer;text-decoration:underline;text-underline-offset:.2em}
figure{margin:1em auto;text-align:center}img{max-width:100%;max-height:88vh;object-fit:contain}
[data-note-body][hidden]{display:none}
sup.note-sup{font-size:inherit;line-height:0}
.note-link{vertical-align:super;margin-inline:.1em;line-height:0;font-size:.72em}
sup.note-sup .note-link{vertical-align:baseline}
.note-link[data-note-ref]{color:var(--link);cursor:pointer;text-decoration:none;border-radius:.24em}
.note-link[data-note-ref]:hover,.note-link[aria-expanded=true]{background:#8598bf30}
.note-link[data-note-ref]:focus-visible{outline:2px solid var(--link);outline-offset:2px}
.note-link.note-missing::after{content:"※"}
img.note-icon{width:.88em;min-width:max(10px,.68em);max-width:1.1em;max-height:1.1em;height:auto;object-fit:contain;vertical-align:middle}
img.note-icon.note-link{vertical-align:super}
.note-link sup{font-size:inherit;vertical-align:baseline}
blockquote{border-left:3px solid #969dac66;padding-left:1em;margin-inline:1em}
pre{white-space:pre-wrap}table{border-collapse:collapse;max-width:100%}td,th{border:1px solid #9997;padding:.3em}
::selection{background:#80adff66}::highlight(honey){background:#ffc44175}
::highlight(mint){background:#53c9a461}::highlight(sky){background:#58aaff65}
::highlight(rose){background:#f680996b}::highlight(locate){background:#f7a020a8;text-decoration:underline}
`;
