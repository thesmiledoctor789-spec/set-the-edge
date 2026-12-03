/**
 * Read-only authenticated production evidence. No fixture routing or commands.
 * ADMIN_AUDIT_URL must be the URL verified through getDeploymentInfo().
 */
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
const origin = process.env.ADMIN_AUDIT_URL;
if (!origin || !/^https:\/\/[^/]+$/.test(origin)) throw new Error('Verified HTTPS origin required');
if (!process.env.APP_PASSWORD) throw new Error('App password not configured');
const out = 'generated-artifacts/admin-production-before';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: execFileSync('which', ['chromium'], { encoding: 'utf8' }).trim(),
  headless: true, args: ['--no-sandbox'],
});
const context = await browser.newContext({ baseURL: origin, viewport: { width: 1440, height: 1000 } });
const errors = [], blockedCommands = [], timings = [], assets = [];
await context.route('**/api/admin/commands', async route => {
  blockedCommands.push(route.request().method());
  await route.abort('blockedbyclient');
});
const page = await context.newPage();
page.on('pageerror', e => errors.push(e.message));
page.on('response', response => {
  if (new URL(response.url()).pathname.startsWith('/assets/')) assets.push({
    path: new URL(response.url()).pathname, status: response.status(),
    type: response.headers()['content-type'], cache: response.headers()['cache-control'],
  });
});
try {
  await page.goto('/admin/', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('input-password').fill(process.env.APP_PASSWORD);
  const authenticated = page.waitForResponse(r => r.url().endsWith('/api/admin/login'));
  await page.getByTestId('button-login').click();
  const login = await authenticated;
  if (!login.ok()) throw new Error(`Production login returned ${login.status()}`);
  await page.getByTestId('button-logout').waitFor({ timeout: 60000 });
  const states = await context.request.get('/api/admin/state');
  const state = await states.json();
  const games = state.games || [];
  const gid = (games.find(g => g.status !== 'Final') || games[0])?.game_id;
  const paths = [['overview','/','state'],['games','/games','state'],
    ...(gid ? [['game-collapsed',`/game/${encodeURIComponent(gid)}`,'games/']] : []),
    ['record','/record','record'],['shadow','/shadow','shadow'],
    ['diagnostics','/diagnostics','diagnostics'],['operations','/operations','market']];
  for (const [name,path,api] of paths) {
    const start = performance.now();
    const responsePromise = page.waitForResponse(r =>
      r.url().includes(`/api/admin/${api}`) && r.request().method() === 'GET', { timeout: 90000 });
    await page.goto(`/admin${path}`, { waitUntil: 'domcontentloaded' });
    const response = await responsePromise;
    await response.finished();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    timings.push({ page: name, ms: Math.round(performance.now()-start),
      status: response.status(), serverTiming: response.headers()['server-timing'] });
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${out}/${name}.png` });
    if (name === 'game-collapsed') {
      for (const id of ['summary','box']) {
        const toggle = page.getByTestId(`toggle-fold-${id}`);
        if (await toggle.count()) await toggle.click();
      }
      await page.waitForTimeout(600);
      await page.screenshot({ path: `${out}/game-expanded.png` });
    }
  }
  const browserAssets = await page.evaluate(async () => ({
    styleSheets: [...document.styleSheets].map(sheet => sheet.href).filter(Boolean),
    scripts: [...document.scripts].map(s => s.src).filter(Boolean),
    buttonDisplay: document.querySelector('.adm-btn')
      ? getComputedStyle(document.querySelector('.adm-btn')).display : null,
    navDisplay: document.querySelector('.adm-side nav a')
      ? getComputedStyle(document.querySelector('.adm-side nav a')).display : null,
    serviceWorkers: 'serviceWorker' in navigator
      ? (await navigator.serviceWorker.getRegistrations()).map(r => r.scope) : [],
  }));
  const report = { origin, capturedAt: new Date().toISOString(), scope: 'Real production, read-only; before candidate publish',
    lockOwner: state.lock_owner, timings, assets, browserAssets, errors, blockedCommands };
  await writeFile(`${out}/report.json`, JSON.stringify(report,null,2));
  console.log(JSON.stringify(report,null,2));
} finally { await browser.close(); }
