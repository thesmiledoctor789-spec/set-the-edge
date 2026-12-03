import { useState, type FormEvent, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { Link, Route, Switch, Router as WouterRouter, useLocation } from 'wouter';
import { LayoutDashboard, CalendarRange, BookCheck, EyeOff, ShieldCheck, Radio, LogOut, Lock, Target, Images } from 'lucide-react';
import { useGetAdminSession, getGetAdminSessionQueryKey, useLoginAdmin, useLogoutAdmin } from '@workspace/sims-api-client-react';
import { ErrorBoundary } from '@/components/error-boundary';
import { FlashProvider, errStatus, errText, useAdminState, useFlash } from './lib';
import { Pill } from './ui';
import { OverviewPage, GamesPage, RecordPage, ShadowPage, DiagnosticsPage, OperationsPage } from './pages';
import { AdminPropsPage, RecapsPage } from './phase15';
import { AdminGamePage } from './game';

// Isolated cache: nothing admin leaks into the public ledger cache, and logout clears it whole.
const adminClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 5_000, refetchOnWindowFocus: true, retry: (n, e) => errStatus(e) !== 401 && errStatus(e) !== 403 && n < 2 } },
});

const NAV = [
  { href: '/', label: 'Today', icon: LayoutDashboard },
  { href: '/games', label: 'Games', icon: CalendarRange },
  { href: '/props', label: 'Props', icon: Target },
  { href: '/record', label: 'Record', icon: BookCheck },
  { href: '/recaps', label: 'Recaps', icon: Images },
  { href: '/shadow', label: 'Shadow', icon: EyeOff },
  { href: '/diagnostics', label: 'Diagnostics', icon: ShieldCheck },
  { href: '/operations', label: 'Operations', icon: Radio },
];

function Brand() {
  return (
    <div className="flex items-center gap-2">
      <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" className="w-7 h-7 rounded-md" style={{ background: '#fbfcf7' }} />
      <div className="leading-none"><div className="sl-serif text-[1.1rem] font-semibold">Sunday Ledger</div><div className="sl-mono text-[.56rem] uppercase tracking-[.12em] opacity-70 mt-0.5">control room</div></div>
    </div>
  );
}

function Login() {
  const qc = useQueryClient();
  const [pw, setPw] = useState('');
  const login = useLoginAdmin();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!pw) return;
    login.mutate({ data: { password: pw } }, {
      onSuccess: (s) => { setPw(''); qc.setQueryData(getGetAdminSessionQueryKey(), s); void qc.invalidateQueries(); },
    });
  };
  const s = errStatus(login.error);
  return (
    <div className="adm min-h-[100dvh] grid lg:grid-cols-[1.1fr_1fr]">
      <div className="hidden lg:flex adm-side flex-col justify-between p-10">
        <Brand />
        <div>
          <p className="sl-serif text-[2.6rem] leading-[1.05] font-medium max-w-md" style={{ color: '#fbfcf7' }}>Picks are published on purpose, not by accident.</p>
          <p className="mt-4 max-w-sm text-[.85rem]" style={{ color: '#bcd0c4' }}>Review projections, confirm quarterbacks, lock with provenance, then prepare the game-day post.</p>
        </div>
        <span className="sl-mono text-[.62rem] uppercase tracking-[.1em] opacity-60">Private sessions. Simulations and refreshes run as durable jobs.</span>
      </div>
      <div className="flex items-center justify-center p-5">
        <form onSubmit={submit} className="adm-panel w-full max-w-sm p-6 flex flex-col gap-4" data-testid="form-login">
          <div className="lg:hidden" style={{ color: 'var(--sl-forest)' }}><Brand /></div>
          <div><span className="sl-label">Analyst sign-in</span><h1 className="sl-serif text-[1.7rem] font-semibold leading-tight" style={{ color: 'var(--sl-forest)' }}>Open the ledger</h1></div>
          <label className="flex flex-col gap-1"><span className="sl-label">Password</span>
            <input type="password" autoFocus autoComplete="current-password" className="adm-in !h-10" value={pw} onChange={(e) => setPw(e.target.value)} maxLength={256} data-testid="input-password" /></label>
          {login.isError && (
            <div className="adm-alert bad" data-testid="status-login-error">
              {s === 401 || s === 403 ? 'That password was not accepted.' : s === 429 ? 'Too many attempts. Wait a minute and try again.' : `Sign-in failed: ${errText(login.error)}`}
            </div>
          )}
          <button className="adm-btn pri !h-10" disabled={!pw || login.isPending} data-testid="button-login"><Lock size={14} />{login.isPending ? 'Checking...' : 'Sign in'}</button>
        </form>
      </div>
    </div>
  );
}

function Shell({ children }: { children: ReactNode }) {
  const [loc] = useLocation();
  const qc = useQueryClient();
  const flash = useFlash();
  const logout = useLogoutAdmin();
  const { data: st } = useAdminState();
  const active = (h: string) => (h === '/' ? loc === '/' : loc.startsWith(h) || (h === '/games' && loc.startsWith('/game/')));
  const doLogout = () => logout.mutate(undefined, {
    onSettled: (_d, e) => { if (e) flash('bad', `Logout error: ${errText(e)}. Local cache cleared anyway.`); qc.clear(); qc.setQueryData(getGetAdminSessionQueryKey(), { authenticated: false }); },
  });
  return (
    <div className="adm lg:grid lg:grid-cols-[13.5rem_1fr]">
      <aside className="adm-side hidden lg:flex flex-col gap-5 p-4 sticky top-0 h-[100dvh]">
        <Brand />
        <nav className="flex flex-col gap-0.5">
          {NAV.map((n) => <Link key={n.href} href={n.href} className={active(n.href) ? 'on' : ''} data-testid={`link-admin-${n.label.toLowerCase()}`}><n.icon size={15} className="shrink-0" /><span>{n.label}</span></Link>)}
        </nav>
        <div className="mt-auto flex flex-col gap-2 text-[.72rem]" style={{ color: '#bcd0c4' }}>
          {st && <div className="flex items-center gap-2">Pick writer <Pill v={st.lock_owner} t={st.lock_owner === 'web' ? 'ok' : 'warn'} testid="status-lock-owner" /></div>}
          <button className="adm-btn sm !bg-transparent !text-[#e8efe6] !border-[#3c5a4d]" onClick={doLogout} disabled={logout.isPending} data-testid="button-logout"><LogOut size={12} />Sign out</button>
        </div>
      </aside>
      <header className="lg:hidden sticky top-0 z-30 adm-side flex items-center justify-between px-3 h-12">
        <Brand />
        <button className="adm-btn sm !bg-transparent !text-[#e8efe6] !border-[#3c5a4d]" onClick={doLogout} data-testid="button-logout-mobile"><LogOut size={12} /></button>
      </header>
      <main className="min-w-0 px-3 sm:px-5 py-4 pb-24 lg:pb-8 max-w-[1280px]">
        <ErrorBoundary resetKey={loc}>{children}</ErrorBoundary>
      </main>
      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 adm-tabbar flex" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
        {NAV.map((n) => <Link key={n.href} href={n.href} className={active(n.href) ? 'on' : ''} data-testid={`tab-admin-${n.label.toLowerCase()}`}><n.icon size={17} />{n.label.slice(0, 8)}</Link>)}
      </nav>
    </div>
  );
}

function NotFound() {
  return <div className="sl-empty mt-10"><strong>No such control</strong>This admin route does not exist. <Link href="/" className="underline">Back to overview</Link></div>;
}

function Gate() {
  const sess = useGetAdminSession({ query: { queryKey: getGetAdminSessionQueryKey(), retry: false, refetchInterval: 60_000 } });
  if (sess.isLoading) {
    return <div className="adm flex items-center justify-center"><div className="flex flex-col items-center gap-3"><div className="sl-skel w-48 h-3" /><div className="sl-skel w-32 h-3" /></div></div>;
  }
  if (sess.isError && errStatus(sess.error) !== 401 && errStatus(sess.error) !== 403) {
    return (
      <div className="adm flex items-center justify-center p-5">
        <div className="adm-panel p-6 max-w-md flex flex-col gap-3" data-testid="status-session-error">
          <span className="sl-label">Session check failed</span>
          <h1 className="sl-serif text-[1.5rem] font-semibold">The admin API did not answer</h1>
          <p className="text-[.82rem]" style={{ color: 'var(--sl-muted)' }}>{errText(sess.error)}</p>
          <button className="adm-btn pri self-start" onClick={() => sess.refetch()} data-testid="button-retry-session">Try again</button>
        </div>
      </div>
    );
  }
  if (!sess.data?.authenticated) return <Login />;
  return (
    <Shell>
      <Switch>
        <Route path="/" component={OverviewPage} />
        <Route path="/games" component={GamesPage} />
        <Route path="/game/:id">{(p) => <AdminGamePage id={decodeURIComponent(p.id)} />}</Route>
        <Route path="/props" component={AdminPropsPage} />
        <Route path="/recaps" component={RecapsPage} />
        <Route path="/record" component={RecordPage} />
        <Route path="/shadow" component={ShadowPage} />
        <Route path="/diagnostics" component={DiagnosticsPage} />
        <Route path="/operations" component={OperationsPage} />
        <Route component={NotFound} />
      </Switch>
    </Shell>
  );
}

/**
 * Mount inside the public WouterRouter (base is appended to the parent's base).
 * Default base '/admin-next'; pass base="/admin" after cutover, or "" if mounted under a nested Route.
 */
export default function AdminApp({ base = '/admin-next' }: { base?: string }) {
  return (
    <QueryClientProvider client={adminClient}>
      <FlashProvider>
        <WouterRouter base={base}>
          <Gate />
        </WouterRouter>
      </FlashProvider>
    </QueryClientProvider>
  );
}
