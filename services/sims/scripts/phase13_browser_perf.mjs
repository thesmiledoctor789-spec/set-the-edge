/**
 * Focused performance probe, not a full parity suite. Requires the explicitly
 * started admin_e2e_fixture; all API traffic is redirected to its isolated DB.
 * Secrets are consumed from the environment and never written to the report.
 */
import { chromium } from 'playwright';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';

const root = 'generated-artifacts/phase13';
await readFile(`${root}/e2e-runtime.json`); // Fail closed without the isolated API.
if (!process.env.ADMIN_TEST_PASSWORD) throw new Error('ADMIN_TEST_PASSWORD is required');
const browser = await chromium.launch({
  executablePath: process.env.PERF_CHROMIUM || undefined,
  headless: true,
});
const origin = process.env.PERF_ORIGIN || `https://${process.env.REPLIT_DEV_DOMAIN}`;
const context = await browser.newContext({ baseURL: origin, viewport: { width: 1440, height: 1000 } });
let commandGate = null;
let refuseNextSave = false;
await context.route('**/api/admin/**', async route => {
  const url = new URL(route.request().url());
  if (url.pathname.endsWith('/commands') && commandGate) {
    const gate = commandGate;
    commandGate = null;
    gate.started();
    await gate.released;
  } else if (url.pathname.endsWith('/commands') && refuseNextSave) {
    refuseNextSave = false;
    await route.fulfill({ status: 400, contentType: 'application/json',
      body: '{"error":"Fixture save refusal"}' });
    return;
  }
  if (!url.pathname.startsWith('/api/admin/test/')) {
    url.pathname = url.pathname.replace('/api/admin/', '/api/admin/test/');
  }
  await route.continue({ url: url.toString() });
});
const page = await context.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
await page.addInitScript(() => {
  window.__perf = { requests: [], tasks: [] };
  const ready = new MutationObserver(() => {
    if (document.querySelector('[data-testid="input-temperature"]')) {
      ready.disconnect();
      requestAnimationFrame(() => { window.__perf.readyMs = performance.now(); });
    }
  });
  ready.observe(document, { childList: true, subtree: true });
  new PerformanceObserver(list => {
    for (const entry of list.getEntries()) window.__perf.tasks.push({ start: entry.startTime, ms: entry.duration });
  }).observe({ type: 'longtask', buffered: true });
  const original = window.fetch;
  window.fetch = async (...args) => {
    const start = performance.now();
    const response = await original(...args);
    const end = performance.now();
    if (String(args[0]).includes('/api/admin/')) window.__perf.requests.push({
      path: String(args[0]), start, headersMs: end - start,
      serverTiming: response.headers.get('Server-Timing'), status: response.status,
    });
    return response;
  };
});
const gid = '2026_09_JAX_BAL';
const reports = [];
try {
  await page.goto('/admin-next/');
  await page.getByTestId('input-password').fill(process.env.ADMIN_TEST_PASSWORD);
  await page.getByTestId('button-login').click();
  await page.getByTestId('link-admin-games').waitFor();
  for (const base of ['/admin-next', '/admin']) {
    for (let i = 0; i < 3; i++) {
      const start = performance.now();
      await page.goto(`${base}/game/${gid}`, { waitUntil: 'domcontentloaded' });
      await page.getByTestId('input-temperature').waitFor();
      const loadMs = performance.now() - start;
      const data = await page.evaluate(() => ({
        ...window.__perf,
        resources: performance.getEntriesByType('resource').map(r => ({
          path: new URL(r.name).pathname, start: r.startTime, ms: r.duration,
        })),
        document: performance.getEntriesByType('navigation').map(n => ({
          ttfb: n.responseStart, responseEnd: n.responseEnd, dom: n.domContentLoadedEventEnd,
        })),
      }));
      const input = page.getByTestId('input-wind');
      await input.fill(String(4 + i));
      await page.getByTestId('input-manual-spread').fill('-3.5');
      await page.getByTestId('input-manual-total').fill('46.5');
      await page.evaluate(() => { window.__perf.requests = []; });
      // Time the actual handler-to-paint, not polling/assertion/actionability
      // delays in a remote browser driver.
      const saveMs = await page.evaluate(() => new Promise((resolve, reject) => {
        const start = performance.now();
        const timeout = setTimeout(() => { observer.disconnect(); reject(new Error('Save acknowledgement timed out')); }, 10000);
        const observer = new MutationObserver(() => {
          if (!document.querySelector('[data-testid="status-dirty"]')) {
            observer.disconnect();
            clearTimeout(timeout);
            requestAnimationFrame(() => resolve(performance.now() - start));
          }
        });
        observer.observe(document.body, { childList: true, subtree: true });
        document.querySelector('[data-testid="button-save-inputs"]').click();
      }));
      const save = await page.evaluate(() => window.__perf.requests);
      // Persistence is verified using a fresh page, not the local query cache.
      const reloadStart = performance.now();
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.getByTestId('input-wind').waitFor();
      const reloadMs = performance.now() - reloadStart;
      const reload = await page.evaluate(() => window.__perf);
      if (await input.inputValue() !== String(4 + i)) throw new Error('Saved wind did not persist');
      if (await page.getByTestId('input-manual-spread').inputValue() !== '-3.5' ||
          await page.getByTestId('input-manual-total').inputValue() !== '46.5') {
        throw new Error('Comparison lines did not persist');
      }
      reports.push({ base, sample: i + 1, loadMs, reloadMs, saveMs, load: data, reload, save });
    }
  }
  await writeFile(`${root}/browser-perf-samples.json`, JSON.stringify(reports, null, 2));
  // A late acknowledgement must never clear newer, unsaved edits.
  let release, started;
  const gate = new Promise(resolve => { release = resolve; });
  const saving = new Promise(resolve => { started = resolve; });
  commandGate = { started, released: gate };
  await page.getByTestId('input-wind').fill('8');
  await page.getByTestId('button-save-inputs').evaluate(el => el.click());
  await saving;
  await page.getByTestId('input-wind').fill('9');
  const response = page.waitForResponse(r => r.url().endsWith('/commands'));
  release();
  await response;
  await page.waitForFunction(() => !document.querySelector('[data-testid="button-save-inputs"]').disabled);
  if (!await page.getByTestId('status-dirty').isVisible()) throw new Error('Late save cleared newer edits');
  if (await page.getByTestId('input-wind').inputValue() !== '9') throw new Error('Late save clobbered newer edits');
  await page.getByTestId('button-save-inputs').evaluate(el => el.click());
  await page.getByTestId('status-dirty').waitFor({ state: 'detached' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('input-wind').waitFor();
  if (await page.getByTestId('input-wind').inputValue() !== '9') throw new Error('Newer edit did not persist');
  refuseNextSave = true;
  await page.getByTestId('input-wind').fill('10');
  await page.getByTestId('button-save-inputs').evaluate(el => el.click());
  await page.getByTestId('flash-bad').waitFor();
  if (!await page.getByTestId('status-dirty').isVisible()) throw new Error('Failed save cleared dirty state');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('input-wind').waitFor();
  if (await page.getByTestId('input-wind').inputValue() !== '9') throw new Error('Failed save patched persisted state');
  // Ordinary local controls and route navigation, without remote-driver waits.
  const interactions = await page.evaluate(async () => {
    const measure = async (selector, visible) => {
      const start = performance.now();
      const done = new Promise(resolve => {
        const observer = new MutationObserver(() => {
          if (document.querySelector(visible)) {
            observer.disconnect();
            requestAnimationFrame(() => resolve(performance.now() - start));
          }
        });
        observer.observe(document.body, { childList: true, subtree: true });
      });
      document.querySelector(selector).click();
      return done;
    };
    return {
      resultsMs: await measure('[data-testid="tab-results"]', '[data-testid="kv-provenance"]'),
      inputsMs: await measure('[data-testid="tab-inputs"]', '[data-testid="input-wind"]'),
      gamesMs: await measure('[data-testid="link-admin-games"]', '[data-testid="card-game-2026_09_JAX_BAL"]'),
    };
  });
  await mkdir(root, { recursive: true });
  const budgets = {
    pagesUnder1s: reports.every(r => r.load.readyMs < 1000 && r.reload.readyMs < 1000),
    savesUnder300ms: reports.every(r => r.saveMs < 300),
    controlsUnder300ms: interactions.resultsMs < 300 && interactions.inputsMs < 300,
    navigationUnder1s: interactions.gamesMs < 1000,
  };
  const report = { originKind: origin.includes('localhost') ? 'local-proxy' : 'workspace-https-proxy',
    scope: 'Isolated API; real SQL input saves; no simulation, paid source or publication',
    reports, interactions, budgets, saveRacePreserved: true, failedSavePreserved: true, errors };
  const output = process.env.PERF_OUTPUT || `${root}/browser-perf.json`;
  await writeFile(output, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ output, measurements: reports.map(({ base, sample, loadMs, reloadMs, load, reload, saveMs, save }) =>
    ({ base, sample, pageReadyMs: Math.round(load.readyMs), reloadReadyMs: Math.round(reload.readyMs),
      driverLoadMs: Math.round(loadMs), driverReloadMs: Math.round(reloadMs), saveMs: Math.round(saveMs), save })),
    interactions, budgets, saveRacePreserved: true, failedSavePreserved: true, errors }, null, 2));
  if (errors.length || Object.values(budgets).some(passed => !passed)) {
    throw new Error('Performance budget or browser runtime check failed; inspect the report');
  }
} finally {
  await context.close();
  await browser.close();
}
