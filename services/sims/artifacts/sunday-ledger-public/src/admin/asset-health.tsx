import { useEffect, useRef, useState } from 'react';

type Check = { name: string; pass: boolean; detail: string };

/** Browser evidence, not a DB guard and never authorization to lock. */
export function AssetHealth({ onResult }: { onResult?: (ok: boolean, checkedAt: number) => void } = {}) {
  const [checks, setChecks] = useState<Check[]>([]);
  const cb = useRef(onResult); cb.current = onResult;
  const inspect = () => {
    const sheets = [...document.styleSheets].filter(s => s.href && new URL(s.href).origin === location.origin);
    const loaded = sheets.filter(s => { try { return s.cssRules.length > 0; } catch { return false; } });
    const button = document.querySelector('.adm-btn');
    const scripts = performance.getEntriesByType('resource').filter(entry => {
      const url = new URL(entry.name);
      return url.origin === location.origin && url.pathname.includes('/assets/') && url.pathname.endsWith('.js');
    }) as PerformanceResourceTiming[];
    const failed = scripts.filter(s => 'responseStatus' in s && Number(s.responseStatus) >= 400);
    const next: Check[] = [
      { name: 'Admin stylesheet applied',
        pass: loaded.length > 0 && !!button && ['inline-flex','flex'].includes(getComputedStyle(button).display),
        detail: loaded.map(s => new URL(s.href!).pathname).join(', ') || 'No readable same-origin stylesheet loaded.' },
      { name: 'Admin JavaScript executed',
        pass: scripts.some(s => /\/AdminApp-[^/]+\.js$/.test(new URL(s.name).pathname)) && failed.length === 0,
        detail: scripts.map(s => new URL(s.name).pathname).join(', ') || 'No hashed admin module in browser timing evidence. Reload this page to recheck.' },
    ];
    setChecks(next);
    // Proof is the inspected DOM/resource evidence, never the click itself. DEV builds cannot prove hashed assets.
    cb.current?.(!import.meta.env.DEV && next.length > 0 && next.every((c) => c.pass), Date.now());
  };
  useEffect(() => { inspect(); }, []);
  if (import.meta.env.DEV) return <section className="adm-panel p-3" data-testid="panel-asset-health">
    <b>Browser assets</b><p>Hashed asset checks require the production build. Development injects styles separately.</p>
  </section>;
  return <section className="adm-panel" data-testid="panel-asset-health">
    <div className="adm-ph"><h2>Browser assets</h2>
      <button className="adm-btn sm" onClick={inspect} data-testid="button-check-assets">Check loaded assets</button></div>
    <p className="px-3 py-2 text-sm">Checks this browser’s loaded build, not the test database. Database and lock guards remain separate.</p>
    {checks.map(check => <div className="adm-check" key={check.name} data-testid={`asset-${check.pass ? 'pass' : 'fail'}`}>
      <b>{check.pass ? 'PASS' : 'FAIL'} — {check.name}</b>
      <span className="text-xs break-all">{check.detail}</span>
    </div>)}
  </section>;
}
