import { useMemo, useState, useEffect } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { ArrowUpRight, Clock, Hourglass, LogIn, LogOut, ShieldAlert, UserCog } from "lucide-react";
import { useAuth } from "@workspace/replit-auth-web";
import { suiteSignInHref, useSuiteSession } from "@/lib/suite-session";
import { getGetAdminSessionQueryKey, useGetAdminSession, getGetCreatorWorkspaceQueryKey, getListCreatorsQueryKey, useGetCreatorWorkspace, useListCreators, type Bet } from "@workspace/dih-api-client-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EmptyState, ErrorState, ResultTag } from "@/components/bits";
import { PickForm } from "@/components/creator/pick-form";
import { ProfileEditor } from "@/components/creator/profile-editor";
import { CreatorAvatar, SelfSubmittedBadge } from "@/components/creator/identity";
import { usePrefs } from "@/components/prefs";
import { errMsg, fmtDate, odds } from "@/lib/format";
import { shortWhen } from "@/lib/tz";

export default function CreatorWorkspacePage() {
  const { user, isLoading, isAuthenticated, login, logout } = useAuth();
  const admin = useGetAdminSession({ query: { queryKey: getGetAdminSessionQueryKey() } });
  const [, setLocation] = useLocation();
  const suite = useSuiteSession();
  const adminIn = !!admin.data?.authenticated;
  // Signed in through a Set the Edge account (the server decides what that account may do).
  const suiteIn = !isAuthenticated && !!suite.data?.signedIn;
  if (isLoading || ((admin.isLoading || suite.isLoading) && !isAuthenticated)) return <WorkspaceSkeleton />;
  if (!isAuthenticated && !adminIn && !suiteIn) return <SignIn onLogin={login} suiteEnabled={!!suite.data?.enabled} />;
  if (suiteIn && !adminIn) return <Workspace email={suite.data?.email ?? null} onLogout={() => { window.location.href = "/account"; }} logoutLabel="Account" />;
  // Password-admin without OIDC: "log out" returns to the admin console instead of the OIDC logout.
  return <Workspace email={user?.email ?? null} onLogout={isAuthenticated ? logout : () => setLocation("/admin")} logoutLabel={isAuthenticated ? "Log out" : "Admin console"} />;
}

function Workspace({ email, onLogout, logoutLabel }: { email: string | null; onLogout: () => void; logoutLabel: string }) {
  const search = useSearch();
  const [, setLocation] = useLocation();
  const asId = Number(new URLSearchParams(search).get("creator_id")) || undefined;
  const params = asId ? { creator_id: asId } : undefined;
  const ws = useGetCreatorWorkspace(params, { query: { queryKey: getGetCreatorWorkspaceQueryKey(params), retry: false } });
  const isAdmin = !!ws.data?.admin;
  const creators = useListCreators({ query: { queryKey: getListCreatorsQueryKey(), enabled: isAdmin } });

  if (ws.isLoading) return <WorkspaceSkeleton />;
  const status = (ws.error as { status?: number } | null)?.status;
  if (ws.isError && (status === 401 || status === 403 || status === 404)) return <AccessPending email={email} onLogout={onLogout} />;
  if (ws.isError || !ws.data) return <ErrorState title="Workspace unavailable" message={errMsg(ws.error)} onRetry={() => ws.refetch()} />;

  const { creator, picks } = ws.data;
  if (!creator && !isAdmin) return <AccessPending email={email} onLogout={onLogout} />;

  const adminBar = isAdmin && (
    <div className="flex flex-wrap items-center gap-3 rounded-md border border-dashed border-primary/60 bg-primary/5 px-4 py-3" data-testid="bar-admin-as">
      <UserCog className="h-4 w-4 text-primary" />
      <span className="text-sm font-semibold">Admin · entering as</span>
      <Select value={asId ? String(asId) : creator ? String(creator.id) : ""} onValueChange={(v) => setLocation(`/creator?creator_id=${v}`)}>
        <SelectTrigger className="h-9 w-56" data-testid="select-admin-creator"><SelectValue placeholder="Choose creator" /></SelectTrigger>
        <SelectContent>{(creators.data ?? []).map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.name}{c.is_demo ? " (demo)" : ""}</SelectItem>)}</SelectContent>
      </Select>
      <span className="text-[11px] text-muted-foreground">Works without access emails, for testing.</span>
    </div>
  );

  if (!creator) {
    return (
      <div className="space-y-6">
        <Header email={email} onLogout={onLogout} logoutLabel={logoutLabel} title="Creator desk" />
        {adminBar}
        <EmptyState title="Pick a creator to operate as" body="Admin can post and edit profiles on behalf of any creator. Choose one above." />
      </div>
    );
  }

  const opId = isAdmin ? creator.id : undefined;
  return (
    <div className="space-y-6">
      <Header email={email} onLogout={onLogout} logoutLabel={logoutLabel} title={creator.name} creator={creator} />
      {adminBar}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
        <div className="rise"><PickForm key={creator.id} creatorId={opId} creatorName={creator.name} /></div>
        <div className="rise space-y-6" style={{ animationDelay: "80ms" }}>
          <ProfileEditor creator={creator} creatorId={opId} />
          <MyPicks picks={picks} />
        </div>
      </div>
    </div>
  );
}

function Header({ title, email, onLogout, logoutLabel, creator }: { title: string; email: string | null; onLogout: () => void; logoutLabel: string; creator?: { name: string; avatar?: string | null; slug: string } }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="flex items-center gap-3">
        {creator && <CreatorAvatar creator={creator} size="lg" />}
        <div>
          <div className="num text-[11px] font-bold uppercase tracking-[0.25em] text-primary">Creator desk</div>
          <h1 className="display text-3xl font-extrabold sm:text-4xl" data-testid="text-workspace-title">{title}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <SelfSubmittedBadge />
            {creator && <Link href={`/creators/${creator.slug}`} className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-primary" data-testid="link-public-profile">Public profile <ArrowUpRight className="h-3 w-3" /></Link>}
          </div>
        </div>
      </div>
      <div className="flex items-center gap-2">
        {email && <span className="num hidden text-xs text-muted-foreground sm:inline" data-testid="text-user-email">{email}</span>}
        <Button variant="outline" size="sm" onClick={onLogout} data-testid="button-creator-logout"><LogOut className="mr-1 h-4 w-4" /> {logoutLabel}</Button>
      </div>
    </div>
  );
}

function MyPicks({ picks }: { picks: Bet[] }) {
  const { timezone } = usePrefs();
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(timer); }, []);
  const sorted = useMemo(() => [...picks].sort((a, b) => b.posted_at.localeCompare(a.posted_at)), [picks]);
  return (
    <div className="rounded-md border bg-card" data-testid="panel-my-picks">
      <div className="flex items-center justify-between border-b px-5 py-3">
        <span className="num text-[10px] font-bold uppercase tracking-[0.2em] text-muted-foreground">Your picks</span>
        <span className="num text-[11px] text-muted-foreground">{picks.length} posted</span>
      </div>
      {sorted.length === 0 ? (
        <div className="ledger-grid px-5 py-10 text-center">
          <Hourglass className="mx-auto h-5 w-5 text-primary" />
          <p className="mt-2 text-sm font-semibold">Nothing posted yet</p>
          <p className="text-xs text-muted-foreground">Your first pick will land here with its private window.</p>
        </div>
      ) : (
        <ul className="max-h-[560px] divide-y overflow-y-auto">
          {sorted.map((b) => {
            const priv = b.release_at && new Date(b.release_at).getTime() > now && (!b.commence_time || new Date(b.commence_time).getTime() > now);
            return (
              <li key={b.id} className="row-hover px-5 py-3" data-testid={`row-my-pick-${b.id}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold">{b.selection}</div>
                    <div className="num mt-0.5 text-[11px] text-muted-foreground">
                      {b.event_name ?? "\u2014"} · taken {odds(b.odds_taken ?? b.verified_odds)}{b.taken_book ? ` @ ${b.taken_book}` : ""} · {b.units ?? 1}u
                      {b.price_verification && <span className="mt-1 block">Verified: {odds(b.verified_odds)}{b.verified_book ? ` @ ${b.verified_book}` : ""} · {b.price_verification}</span>}
                    </div>
                    <div className="num mt-0.5 text-[11px] text-muted-foreground">posted {fmtDate(b.posted_at, timezone)}</div>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    {priv ? (
                      <span className="num inline-flex h-5 items-center gap-1 rounded-[3px] border border-primary/60 px-1.5 text-[10px] font-bold uppercase tracking-wider text-primary" data-testid={`badge-private-${b.id}`}>
                        <Clock className="h-3 w-3" /> Private until {shortWhen(b.release_at!, timezone)}
                      </span>
                    ) : <ResultTag result={b.result} />}
                    {!priv && <Link href={`/bets/${b.id}`} className="text-[11px] text-muted-foreground hover:text-primary">Record</Link>}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function SignIn({ onLogin, suiteEnabled }: { onLogin: () => void; suiteEnabled: boolean }) {
  return (
    <div className="rise mx-auto max-w-md py-6 sm:py-12">
      <div className="overflow-hidden rounded-md border bg-card" data-testid="panel-creator-signin">
        <div className="bg-primary px-6 py-3 text-primary-foreground"><span className="num text-[11px] font-bold uppercase tracking-[0.25em]">Creators · Post picks</span></div>
        <div className="perf bg-primary" />
        <div className="space-y-4 p-6">
          <h1 className="display text-3xl font-extrabold leading-tight">Post it before it plays.</h1>
          <p className="text-sm text-muted-foreground">Trusted creators log in to post picks. The server stamps the time, holds the pick privately until your release, and publishes it at kickoff at the latest. No edits after posting.</p>
          {suiteEnabled && (
            <Button asChild className="h-11 w-full"><a href={suiteSignInHref()} data-testid="button-creator-suite-login"><LogIn className="mr-2 h-4 w-4" /> Sign in with Set the Edge</a></Button>
          )}
          <Button variant={suiteEnabled ? "outline" : "default"} className="h-11 w-full" onClick={onLogin} data-testid="button-creator-login"><LogIn className="mr-2 h-4 w-4" /> {suiteEnabled ? "Log in with Replit" : "Log in"}</Button>
          <p className="text-[11px] text-muted-foreground">Access is by invitation. Use the email the site admin added to your profile. Site admin? <Link href="/admin" className="text-primary hover:underline" data-testid="link-admin-signin">Sign in to admin</Link>, then return here.</p>
        </div>
      </div>
    </div>
  );
}

function AccessPending({ email, onLogout }: { email: string | null; onLogout: () => void }) {
  return (
    <div className="rise mx-auto max-w-md py-6 sm:py-12">
      <div className="rounded-md border border-dashed border-primary/60 bg-card p-6" data-testid="panel-access-pending">
        <ShieldAlert className="h-6 w-6 text-primary" />
        <h1 className="display mt-3 text-2xl font-extrabold">Access pending</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          You're logged in{email ? <> as <span className="num font-semibold text-foreground">{email}</span></> : null}, but that email isn't linked to an active creator profile. If you were invited, ask the admin to add this exact email, or check whether access was paused.
        </p>
        <div className="mt-5 flex gap-2">
          <Button variant="outline" onClick={onLogout} data-testid="button-pending-logout"><LogOut className="mr-1 h-4 w-4" /> Use another account</Button>
          <Link href="/" className="inline-flex h-9 items-center px-3 text-sm font-semibold text-primary hover:underline">Leaderboard</Link>
        </div>
      </div>
    </div>
  );
}

function WorkspaceSkeleton() {
  return (
    <div className="space-y-6" data-testid="state-loading">
      <div className="flex items-center gap-3"><Skeleton className="h-16 w-16 rounded-full" /><div className="space-y-2"><Skeleton className="h-8 w-56" /><Skeleton className="h-4 w-40" /></div></div>
      <div className="grid gap-6 lg:grid-cols-2"><Skeleton className="h-[640px]" /><Skeleton className="h-80" /></div>
    </div>
  );
}
