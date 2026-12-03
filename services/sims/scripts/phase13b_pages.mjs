import { chromium } from 'playwright';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
await readFile('generated-artifacts/phase13/e2e-runtime.json');
const browser = await chromium.launch({executablePath:execFileSync('which',['chromium']).toString().trim(),args:['--no-sandbox']});
const context = await browser.newContext({baseURL:`https://${process.env.REPLIT_DEV_DOMAIN}`});
await context.route('**/api/admin/**',route=>{
  const url=new URL(route.request().url());
  if(url.pathname.endsWith('/commands')) return route.abort();
  url.pathname=url.pathname.replace('/api/admin/','/api/admin/test/');
  return route.continue({url:url.toString()});
});
const page=await context.newPage();
const errors=[];page.on('pageerror',e=>errors.push(e.message));
try {
  await page.goto('/admin/');
  await page.getByTestId('input-password').fill(process.env.ADMIN_TEST_PASSWORD);
  await page.getByTestId('button-login').click();
  await page.getByTestId('panel-today').waitFor();
  const rows=[];
  await mkdir('generated-artifacts/phase13b',{recursive:true});
  for(const [path,api] of [['/','state'],['/games','state'],['/record','record'],['/shadow','shadow'],['/diagnostics','diagnostics'],['/operations','state']]){
    const response=page.waitForResponse(r=>new RegExp(`/api/admin/(test/)?${api}(?:\\?|$)`).test(r.url())&&r.request().method()==='GET');
    const start=performance.now();
    await page.goto(`/admin${path}`);
    const r=await response;await r.finished();
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    rows.push({page:path,ms:Math.round(performance.now()-start),status:r.status(),serverTiming:r.headers()['server-timing']});
    await page.waitForTimeout(400); // Evidence after cosmetic transitions, outside the timing.
    await page.screenshot({path:`generated-artifacts/phase13b/${path==='/'?'overview':path.slice(1)}.png`});
  }
  await page.goto('/admin/game/2026_09_JAX_BAL');
  await page.getByTestId('game-folds').waitFor();
  const toggles=await page.locator('[data-testid^="toggle-fold-"]').evaluateAll(els=>els.map(el=>el.getAttribute('data-testid')));
  const collapsed=await page.locator('[data-testid^="toggle-fold-"][aria-expanded="false"]').count();
  if(collapsed!==11) throw new Error(`Expected 11 collapsed sections, found ${collapsed}`);
  await page.screenshot({path:'generated-artifacts/phase13b/game-collapsed.png'});
  for(const id of toggles){
    await page.getByTestId(id).click();
    if(await page.getByTestId(id).getAttribute('aria-expanded')!=='true') throw new Error(`Section did not expand: ${id}`);
    if(id.includes('box')||id.includes('inputs')){
      await page.getByTestId(id).scrollIntoViewIfNeeded();
      await page.screenshot({path:`generated-artifacts/phase13b/game-${id.replace('toggle-fold-','')}.png`});
    }
    await page.getByTestId(id).click();
  }
  await page.goto('/admin-next/');
  await page.getByTestId('panel-today').waitFor();
  const report={rows,errors,sectionsExpanded:toggles,aliasLoaded:true,scope:'Workspace HTTPS proxy, prewarmed isolated API; full route reloads to response plus two animation frames. Read-only section checks, no commands. Not production certification.'};
  await writeFile('generated-artifacts/phase13/phase13b-pages.json',JSON.stringify(report,null,2));
  console.log(JSON.stringify(report,null,2));
} finally {await browser.close();}
