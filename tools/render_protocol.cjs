const fs = require('fs');
const { marked } = require(process.env.MARKED_MODULE || 'marked');
const path = require('node:path');
const base = path.join(__dirname, '..', 'GK600FS_USB通信协议');
function renderProtocol(md) {
  md = md.replaceAll('\r\n', '\n');
  const headings = [];
  let headingNumber = 0;
  const renderer = new marked.Renderer();
  renderer.heading = function ({ tokens, depth }) {
    const label = this.parser.parseInline(tokens);
    const plain = label.replace(/<[^>]*>/g, '');
    const id = 'section-' + ++headingNumber;
    if (depth <= 2) headings.push({ id, label: plain, depth });
    return `<h${depth} id="${id}">${label}</h${depth}>\n`;
  };
  const body = marked.parse(md, { renderer, gfm: true });
  const toc = headings
    .filter((h) => h.depth === 2)
    .map((h) => `<li><a href="#${h.id}">${h.label}</a></li>`)
    .join('');
  const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>惠普 GK600FS 键盘 USB 通信协议逆向记录</title>
<style>
:root{color-scheme:light;--ink:#182434;--muted:#53657b;--border:#dbe4ee;--accent:#096a88;--surface:#f3f7fa}*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:#f1f5f8;color:var(--ink);font:16px/1.75 "Segoe UI","Microsoft YaHei",sans-serif}main{max-width:1150px;margin:36px auto;padding:48px 60px;background:#fff;box-shadow:0 12px 40px #18354a12;border:1px solid #e4ebf1;border-radius:14px}h1{font-size:2.15rem;line-height:1.25;letter-spacing:-.03em;margin:0 0 1em}h2{font-size:1.45rem;margin:2.4em 0 .8em;padding-bottom:.35em;border-bottom:2px solid #d9e8ee;scroll-margin-top:20px}h3{font-size:1.13rem;margin:1.8em 0 .5em}p,li{overflow-wrap:anywhere}a{color:var(--accent)}blockquote{margin:0 0 2em;padding:14px 20px;background:#fff8e8;border-left:4px solid #d89a22;color:#584825;border-radius:4px}blockquote p{margin:.25em 0}nav{background:var(--surface);padding:16px 22px;border-radius:8px}nav strong{color:#355166}nav ol{columns:2;margin:.4em 0;padding-left:1.4em}nav li{break-inside:avoid}table{border-collapse:collapse;width:100%;font-size:.9rem;margin:1.2em 0;table-layout:auto}th,td{border:1px solid var(--border);padding:8px 10px;text-align:left;vertical-align:top}th{background:#eaf2f6;color:#244459}tbody tr:nth-child(even){background:#f8fafc}code{font-family:Consolas,monospace;font-size:.9em;background:#edf3f5;border-radius:3px;padding:.12em .3em}pre{padding:18px;background:#122333;color:#e6f4fa;overflow:auto;border-radius:7px;line-height:1.55}pre code{background:none;color:inherit;padding:0}footer{margin-top:3em;border-top:1px solid var(--border);padding-top:1em;color:var(--muted);font-size:.85rem}@media(max-width:700px){main{margin:0;padding:26px 18px;border:0;border-radius:0}nav ol{columns:1}table{display:block;overflow:auto}h1{font-size:1.65rem}}@media print{body{background:white;font-size:10pt}main{max-width:none;margin:0;padding:0;border:0;box-shadow:none}nav{background:#f3f7fa}h2,h3{break-after:avoid}table,pre{break-inside:auto}tr{break-inside:avoid}a{color:inherit;text-decoration:none}}
</style></head><body><main><nav aria-label="目录"><strong>目录</strong><ol>${toc}</ol></nav>${body}<footer>离线协议记录 · 历史实测日期和适用范围见正文</footer></main></body></html>`;
  return html;
}

function checkDocument(md, actual) {
  if (renderProtocol(md) !== actual.replaceAll('\r\n', '\n')) {
    throw Error('Protocol HTML differs from Markdown. Run npm run docs:build and review the diff.');
  }
}

module.exports = { renderProtocol, checkDocument };
if (require.main === module) {
  const md = fs.readFileSync(base + '.md', 'utf8');
  if (process.argv.includes('--check')) {
    checkDocument(md, fs.readFileSync(base + '.html', 'utf8'));
    console.log('PASS protocol HTML matches Markdown');
  } else {
    const output = renderProtocol(md);
    fs.writeFileSync(base + '.html', output, 'utf8');
    console.log('Generated protocol HTML', Buffer.byteLength(output), 'bytes');
  }
}
