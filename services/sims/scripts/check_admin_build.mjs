/**
 * Exercise real Vite output, not dev CSS injection or a fixture database.
 * Only auth-session GET is stubbed; no API command or lock endpoint exists here.
 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
const root = resolve('artifacts/sunday-ledger-public/dist/public');
const server = createServer(async (req,res) => {
  const path = new URL(req.url, 'http://local').pathname;
  if (path === '/api/admin/session') {
    res.setHeader('Content-Type','application/json');
    res.end('{"authenticated":false}'); return;
  }
  if (path.startsWith('/api/')) { res.writeHead(405); res.end(); return; }
  const file = path.startsWith('/assets/') ? resolve(root, `.${path}`) : resolve(root,'index.html');
  if (!file.startsWith(root+'/')) { res.writeHead(403); res.end(); return; }
  try {
    const data = await readFile(file);
    res.setHeader('Content-Type', ({'.js':'application/javascript','.css':'text/css','.html':'text/html'})[extname(file)] || 'application/octet-stream');
    res.end(data);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
const browser = await chromium.launch({headless:true,
  executablePath:execFileSync('which',['chromium'],{encoding:'utf8'}).trim(),
  args:['--no-sandbox']});
try {
  const page = await browser.newPage();
  const assets = [], errors = [];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('response',r=>{
    if (new URL(r.url()).pathname.startsWith('/assets/')) assets.push({path:new URL(r.url()).pathname,status:r.status()});
  });
  for (const path of ['/admin/','/admin-next/']) {
    await page.goto(`http://127.0.0.1:${server.address().port}${path}`);
    await page.getByTestId('button-login').waitFor({timeout:15000});
    const styles = await page.getByTestId('button-login').evaluate(el => ({
      display:getComputedStyle(el).display,
      background:getComputedStyle(el).backgroundColor,
      css:[...document.styleSheets].map(s=>s.href).filter(Boolean),
    }));
    // Inline flex is blockified to "flex" when the button is itself a flex item.
    assert(['inline-flex','flex'].includes(styles.display),`${path}: missing admin CSS`);
    assert.notEqual(styles.background,'rgba(0, 0, 0, 0)',`${path}: missing button styling`);
    assert(styles.css.some(url=>/\/assets\/[^/]+\.css/.test(url)),`${path}: no hashed entry CSS link`);
    console.log(JSON.stringify({path,...styles}));
  }
  assert(assets.every(a=>a.status===200),'An asset failed');
  assert.equal(errors.length,0,JSON.stringify(errors));
  console.log('PASS: both built admin routes load hashed JS and admin CSS; no commands or database writes.');
} finally {
  await browser.close();
  await new Promise(resolve=>server.close(resolve));
}
