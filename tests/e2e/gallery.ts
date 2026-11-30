// Builds screenshots/index.html: every screenshot grouped by UI section,
// for visual review (open the file in a browser).
import { readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../screenshots');
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

const sections = readdirSync(dir)
  .filter((d) => statSync(join(dir, d)).isDirectory())
  .sort()
  .map((d) => ({ name: d, files: readdirSync(join(dir, d)).filter((f) => f.endsWith('.png')).sort() }))
  .filter((s) => s.files.length);

const total = sections.reduce((n, s) => n + s.files.length, 0);
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>OVN UI screenshots</title>
<style>
body{font-family:'Open Sans',Helvetica,Arial,sans-serif;margin:0;background:#f5f5f5;color:#363636}
header{background:#030303;border-top:2px solid #0088ce;color:#fff;padding:14px 24px;font-size:18px;font-weight:300}
nav{position:sticky;top:0;background:#292e34;padding:8px 24px;display:flex;flex-wrap:wrap;gap:6px 16px;z-index:2}
nav a{color:#d1d1d1;text-decoration:none;font-size:13px}nav a:hover{color:#fff}
section{padding:8px 24px 24px}h2{font-weight:400;border-bottom:1px solid #d1d1d1;padding-bottom:6px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(480px,1fr));gap:16px}
figure{margin:0;background:#fff;border:1px solid #d1d1d1}figure img{width:100%;display:block;border-bottom:1px solid #ededed}
figcaption{padding:6px 10px;font-size:12px}a.img{display:block}
</style></head><body>
<header><b>oVirt</b> OVN UI — screenshots (${total})</header>
<nav>${sections.map((s) => `<a href="#${esc(s.name)}">${esc(s.name)} (${s.files.length})</a>`).join('')}</nav>
${sections
  .map(
    (s) => `<section id="${esc(s.name)}"><h2>${esc(s.name)}</h2><div class="grid">${s.files
      .map((f) => `<figure><a class="img" href="${esc(s.name)}/${esc(f)}" target="_blank"><img loading="lazy" src="${esc(s.name)}/${esc(f)}" alt="${esc(f)}"></a><figcaption>${esc(f.replace(/\.png$/, ''))}</figcaption></figure>`)
      .join('')}</div></section>`,
  )
  .join('\n')}
</body></html>
`;
writeFileSync(join(dir, 'index.html'), html);
console.log(`screenshots/index.html: ${total} screenshots in ${sections.length} sections`);
