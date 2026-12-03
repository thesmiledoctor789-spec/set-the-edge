/* Browser profiling, not a broad parity run. Only a disposable fixture may be written. */
const { chromium } = require('playwright');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const assert = require('node:assert/strict');

async function main() {
  const runtime = JSON.parse(fs.readFileSync('generated-artifacts/phase13/e2e-runtime.json'));
  assert.match(runtime.schema, /^admin_e2e_[a-f0-9]{12}$/);
  assert(process.env.ADMIN_TEST_PASSWORD && process.env.REPLIT_DEV_DOMAIN);
  const label = process.argv[2] || 'baseline';
  assert.match(label, /^[a-z0-9-]+$/);
  const origin = `https://${process.env.REPLIT_DEV_DOMAIN}`;
  const browser = await chromium.launch({
    executablePath: execFileSync('which', ['chromium']).toString().trim(),
    headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  const report = { environment: 'development Vite, authenticated isolated fixture; real browser; no throttling',
    routes: {}, errors: [] };
  try {
    for (const base of ['/admin', '/admin-next']) {
      const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
      await context.route('**/api/admin/**', async (route) => {
        const request = route.request();
        assert(!request.url().includes('/api/admin/test/'));
        if (request.method() === 'POST' && request.url().endsWith('/commands')) {
          assert.equal(request.postDataJSON().action, 'save_inputs', 'Only fixture input saves are allowed');
        }
        await route.continue({ url: request.url().replace('/api/admin/', '/api/admin/test/') });
      });
      await context.addInitScript(() => {
        const b = window.__adminBench = { fetches: [], longTasks: [], save: null, ready: null };
        const nativeFetch = window.fetch;
        window.fetch = async (...args) => {
          const start = performance.now();
          const url = new URL(typeof args[0] === 'string' ? args[0] : args[0].url, location.origin);
          const response = await nativeFetch(...args);
          if (url.pathname.startsWith('/api/admin/')) {
            const sample = { path: url.pathname, start, headersMs: performance.now() - start,
              status: response.status, serverTiming: response.headers.get('server-timing') };
            b.fetches.push(sample);
            if (url.pathname.endsWith('/commands') && b.save && !b.save.responseAt) {
              b.save.responseAt = performance.now();
              b.save.http = sample;
            }
          }
          return response;
        };
        new PerformanceObserver((list) => {
          for (const e of list.getEntries()) b.longTasks.push({ start: e.startTime, duration: e.duration });
        }).observe({ type: 'longtask', buffered: true });
        document.addEventListener('click', (e) => {
          if (e.target.closest?.('[data-testid="button-save-inputs"]')) b.save = { start: performance.now() };
        }, true);
        const observe = () => {
          if (!b.ready && document.querySelector('[data-testid="input-temperature"]')) {
            b.ready = { dom: performance.now() };
            requestAnimationFrame(() => requestAnimationFrame(() => { b.ready.paint = performance.now(); }));
          }
          if (b.save?.responseAt && !b.save.paint && !document.querySelector('[data-testid="status-dirty"]')) {
            if (!b.save.dom) {
              b.save.dom = performance.now();
              requestAnimationFrame(() => requestAnimationFrame(() => { b.save.paint = performance.now(); }));
            }
          }
        };
        new MutationObserver(observe).observe(document, { subtree: true, childList: true, attributes: true });
      });
      const page = await context.newPage();
      page.on('pageerror', (error) => report.errors.push(error.message));
      await page.goto(origin + base + '/', { waitUntil: 'domcontentloaded' });
      await page.getByTestId('input-password').fill(process.env.ADMIN_TEST_PASSWORD);
      await page.getByTestId('button-login').click();
      await page.getByTestId('link-admin-games').waitFor();
      await page.goto(origin + base + '/game/2026_09_BUF_MIN', { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.__adminBench.ready?.paint);
      const cdp = await context.newCDPSession(page);
      const results = report.routes[base] = { reloads: [], saves: [] };
      for (let i = 0; i < 3; i++) {
        if (i === 0) await cdp.send('Network.clearBrowserCache');
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.__adminBench.ready?.paint);
        results.reloads.push(await page.evaluate(() => ({
          cache: null, ...window.__adminBench.ready,
          navigation: performance.getEntriesByType('navigation').map(n => ({
            ttfb: n.responseStart, domContentLoaded: n.domContentLoadedEventEnd, transferSize: n.transferSize,
          }))[0],
          fetches: window.__adminBench.fetches,
          resources: performance.getEntriesByType('resource').map(r => ({
            path: new URL(r.name).pathname, start: r.startTime, duration: r.duration, size: r.transferSize,
          })).sort((a,b) => b.duration-a.duration).slice(0,15),
          longTasks: window.__adminBench.longTasks,
        })));
        results.reloads[i].cache = i === 0 ? 'cold HTTP cache' : 'warm HTTP cache';
        const value = String(68 + i);
        await page.getByTestId('input-temperature').fill(value);
        await page.getByTestId('status-dirty').waitFor();
        await cdp.send('Profiler.enable');
        await cdp.send('Profiler.start');
        await page.getByTestId('button-save-inputs').click();
        await page.waitForFunction(() => window.__adminBench.save?.paint, { timeout: 10000 });
        const { profile } = await cdp.send('Profiler.stop');
        const save = await page.evaluate(() => {
          const b = window.__adminBench, s = b.save;
          return { feedbackMs: s.paint-s.start, commitMs: s.dom-s.start, headersMs: s.responseAt-s.start,
            afterHeadersMs: s.paint-s.responseAt, http: s.http,
            longTasks: b.longTasks.filter(t => t.start >= s.start),
            refetches: b.fetches.filter(f => f.start >= s.start && !f.path.endsWith('/commands')) };
        });
        const nodes = new Map(profile.nodes.map(n => [n.id,n.callFrame]));
        const totals = {};
        (profile.samples || []).forEach((id,j) => {
          const f = nodes.get(id), key = (f?.functionName || '(anonymous)') + ' ' + (f?.url?.split('?')[0] || '');
          totals[key] = (totals[key] || 0) + (profile.timeDeltas[j] || 0)/1000;
        });
        save.cpuTop = Object.entries(totals).sort((a,b) => b[1]-a[1]).slice(0,15);
        results.saves.push(save);
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.getByTestId('input-temperature').waitFor();
        assert.equal(await page.getByTestId('input-temperature').inputValue(), value, 'Saved input must survive reload');
      }
      await context.close();
    }
  } finally {
    await browser.close();
    fs.writeFileSync(`generated-artifacts/phase13/profile-${label}.json`, JSON.stringify(report, null, 2));
  }
  console.log(JSON.stringify(Object.fromEntries(Object.entries(report.routes).map(([route,r]) => [route,{
    reloadMs:r.reloads.map(x=>Math.round(x.paint)), saveMs:r.saves.map(x=>Math.round(x.feedbackMs)),
    handler:r.saves.map(x=>x.http.serverTiming), errors:report.errors,
  }])),null,2));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
