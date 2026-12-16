import type { ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import { RotateCw } from 'lucide-react';

const NAV = [
  { href: '/', label: 'Games' },
  { href: '/last-week', label: 'Last Week' },
  { href: '/props', label: 'Props' },
  { href: '/players', label: 'Players' },
  { href: '/record', label: 'Record' },
  { href: '/about', label: 'About' },
];

export function Shell({ children }: { children: ReactNode }) {
  const [loc] = useLocation();
  return (
    <div className="sl-page min-h-[100dvh] flex flex-col" style={{ background: 'var(--sl-paper)', color: 'var(--sl-ink)' }}>
      <header className="sticky top-0 z-20 border-b backdrop-blur" style={{ borderColor: 'var(--sl-line)', background: 'rgba(243,245,237,.88)' }}>
        {/* Phones: the name on one line, the tabs on a second line that fills the width. Wider screens: one row. */}
        <div className="mx-auto max-w-6xl px-4 py-2 sm:py-0 sm:h-14 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 sm:gap-3">
          <Link href="/" className="flex items-center gap-2 shrink-0" data-testid="link-home">
            <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" className="w-7 h-7" />
            <span className="sl-serif text-[1.2rem] font-semibold whitespace-nowrap" style={{ color: 'var(--sl-forest)' }}>Sunday Ledger</span>
          </Link>
          <nav className="sl-nav flex justify-between sm:justify-end gap-0.5 sm:gap-1 min-w-0 -mx-1 sm:mx-0">
            {NAV.map((n) => {
              const active = n.href === '/' ? loc === '/' || loc.startsWith('/game') : (loc.startsWith(n.href) || (n.href === '/players' && loc.startsWith('/player/')));
              return (
                <Link key={n.href} href={n.href} data-testid={`link-${n.label.toLowerCase()}`}
                  className="shrink-0 whitespace-nowrap px-1.5 min-[400px]:px-2 sm:px-2.5 py-1.5 rounded-full text-[clamp(.66rem,3.25vw,.78rem)] font-semibold transition-colors"
                  style={active ? { background: 'var(--sl-forest)', color: '#fbfcf7' } : { color: 'var(--sl-muted)' }}>
                  {n.label}
                </Link>
              );
            })}
          </nav>
        </div>
      </header>
      <main className="flex-1 mx-auto w-full max-w-6xl px-4 py-6">{children}</main>
      <footer className="border-t" style={{ borderColor: 'var(--sl-line)' }}>
        <div className="mx-auto max-w-6xl px-4 py-5 text-[.74rem] leading-relaxed" style={{ color: 'var(--sl-muted)' }} data-testid="text-footer">
          Model projections for entertainment and information, not betting advice. 21+. Gambling problem? Call 1-800-GAMBLER.
        </div>
      </footer>
    </div>
  );
}

export function PageHead({ kicker, title, children }: { kicker: string; title: string; children?: ReactNode }) {
  return (
    <div className="mb-5">
      <div className="sl-label">{kicker}</div>
      <h1 className="sl-serif text-[2rem] leading-tight font-semibold" style={{ color: 'var(--sl-forest)' }}>{title}</h1>
      {children && <div className="mt-1 text-[.85rem]" style={{ color: 'var(--sl-muted)' }}>{children}</div>}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children: ReactNode }) {
  return <div className="sl-empty" data-testid="status-empty"><strong>{title}</strong>{children}</div>;
}

export function ErrorState({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="sl-empty" data-testid="status-error">
      <strong>The ledger could not be loaded</strong>
      Published results are temporarily unavailable.
      <div className="mt-4">
        <button onClick={onRetry} data-testid="button-retry"
          className="inline-flex items-center gap-2 rounded-full px-4 py-2 text-[.8rem] font-bold transition-colors"
          style={{ background: 'var(--sl-forest)', color: '#fbfcf7' }}>
          <RotateCw className="w-3.5 h-3.5" /> Try again
        </button>
      </div>
    </div>
  );
}

export function Skeleton() {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {[0, 1, 2, 3].map((i) => <div key={i} className="sl-skel h-64" />)}
    </div>
  );
}

export function Stat({ label, value, testId }: { label: string; value: ReactNode; testId?: string }) {
  return <div><span className="sl-label">{label}</span><span className="sl-value block" data-testid={testId}>{value}</span></div>;
}

export function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="sl-card p-4">
      <div className="flex items-baseline justify-between gap-3 mb-3">
        <h2 className="sl-serif text-[1.15rem] font-semibold" style={{ color: 'var(--sl-forest)' }}>{title}</h2>
        {aside && <span className="sl-mono text-[.62rem]" style={{ color: 'var(--sl-muted)' }}>{aside}</span>}
      </div>
      {children}
    </section>
  );
}
