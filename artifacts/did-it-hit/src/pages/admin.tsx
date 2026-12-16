import { useState, type FormEvent, type ReactNode } from "react";
import { suiteSignInHref, useSuiteSession } from "@/lib/suite-session";
import { useQueryClient } from "@tanstack/react-query";
import { KeyRound, LogOut, PenLine, ShieldAlert } from "lucide-react";
import { Link } from "wouter";
import { getGetAdminSessionQueryKey, useClearDemo, useGetAdminSession, useGetConfig, useLoginAdmin, useLogoutAdmin } from "@workspace/dih-api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { ErrorState, Segmented } from "@/components/bits";
import { BetBuilder } from "@/components/admin/bet-builder";
import { PicksManager } from "@/components/admin/picks-manager";
import { CreatorsManager } from "@/components/admin/creators-manager";
import { CsvImport } from "@/components/admin/csv-import";
import { JobsAlertBanner, JobsPanel } from "@/components/admin/jobs-panel";
import { SocialCards } from "@/components/admin/social-cards";
import { VerificationPanel } from "@/components/admin/verification-panel";
import { invalidateAll, invalidateSession } from "@/lib/admin";
import { errMsg } from "@/lib/format";

/** The other way in: the Set the Edge account whose verified email is the site admin's. */
function SuiteAdminHint() {
  const suite = useSuiteSession();
  if (!suite.data?.enabled) return null;
  if (suite.data.signedIn) {
    return <p className="text-xs text-muted-foreground" data-testid="text-suite-not-admin">Signed in to Set the Edge as {suite.data.email}, which is not the admin account. Use the admin password instead.</p>;
  }
  return <p className="text-xs text-muted-foreground">Or <a href={suiteSignInHref()} className="font-semibold text-primary hover:underline" data-testid="link-admin-suite-signin">sign in with your Set the Edge admin account</a>.</p>;
}

export default function Admin({ initialTab }: { initialTab?: Tab } = {}) {
  const { data, isLoading, isError, error, refetch } = useGetAdminSession({ query: { queryKey: getGetAdminSessionQueryKey(), refetchInterval: 30_000 } });
  if (isLoading) return <div className="mx-auto max-w-sm space-y-3" data-testid="state-loading"><Skeleton className="h-8 w-40" /><Skeleton className="h-40 w-full" /></div>;
  if (isError || !data) return <ErrorState title="Admin session unavailable" message={errMsg(error)} onRetry={() => refetch()} />;
  // The suite admin account is enough by itself, even where no admin password is set.
  if (data.authenticated) return <Console initialTab={initialTab} />;
  if (!data.configured) return <NotConfigured />;
  return <Login />;
}

function Gate({ children }: { children: ReactNode }) {
  return <div className="rise mx-auto max-w-md py-6 sm:py-12">{children}</div>;
}

function NotConfigured() {
  return (
    <Gate>
      <div className="rounded-md border bg-card p-6" data-testid="panel-not-configured">
        <ShieldAlert className="h-6 w-6 text-primary" />
        <h1 className="display mt-3 text-2xl font-extrabold">Admin is locked</h1>
        <p className="mt-2 text-sm text-muted-foreground">No admin password has been set, so nobody can sign in. There is no default password.</p>
        <ol className="mt-4 list-decimal space-y-1.5 pl-5 text-sm">
          <li>Open the Secrets panel for this app.</li>
          <li>Add a secret named <code className="num rounded bg-muted px-1">ADMIN_PASSWORD</code> with a long, unique value.</li>
          <li>Restart the API server, then reload this page.</li>
        </ol>
      </div>
    </Gate>
  );
}

function Login() {
  const qc = useQueryClient();
  const login = useLoginAdmin();
  const [pw, setPw] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!pw) return setError("Enter the admin password.");
    login.mutate(
      { data: { password: pw } },
      {
        onSuccess: (s) => {
          qc.setQueryData(getGetAdminSessionQueryKey(), s);
          invalidateSession(qc);
          setPw("");
        },
        onError: (err) => setError(errMsg(err)),
      },
    );
  };
  return (
    <Gate>
      <form onSubmit={submit} className="overflow-hidden rounded-md border bg-card" data-testid="form-login">
        <div className="bg-primary px-6 py-3 text-primary-foreground">
          <span className="num text-[11px] font-bold uppercase tracking-[0.25em]">Restricted · Admin</span>
        </div>
        <div className="perf bg-primary" />
        <div className="space-y-4 p-6">
          <div>
            <KeyRound className="h-5 w-5 text-primary" />
            <h1 className="display mt-2 text-2xl font-extrabold">Sign in to record picks</h1>
            <p className="mt-1 text-sm text-muted-foreground">Attempts are rate-limited by the server.</p>
          </div>
          <Input type="password" autoComplete="current-password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} placeholder="Admin password" data-testid="input-password" />
          {error && <p className="text-sm text-loss" data-testid="text-login-error">{error}</p>}
          <Button type="submit" className="w-full" disabled={login.isPending} data-testid="button-login">{login.isPending ? "Checking..." : "Sign in"}</Button>
          <SuiteAdminHint />
        </div>
      </form>
    </Gate>
  );
}

type Tab = "new" | "picks" | "import" | "verify" | "jobs" | "creators" | "social" | "demo";

function Console({ initialTab }: { initialTab?: Tab }) {
  const qc = useQueryClient();
  const logout = useLogoutAdmin();
  const [tab, setTab] = useState<Tab>(initialTab ?? "new");
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="num text-[11px] font-bold uppercase tracking-[0.25em] text-primary">Admin</div>
          <h1 className="display text-3xl font-extrabold sm:text-4xl">Record keeping</h1>
        </div>
        <div className="flex gap-2">
        <Link href="/creator" className="inline-flex h-8 items-center gap-1 rounded-md border border-primary/60 px-3 text-sm font-semibold text-primary hover:bg-primary/10" data-testid="link-fast-entry"><PenLine className="h-4 w-4" /> Fast entry as creator</Link>
        <Button variant="outline" size="sm" disabled={logout.isPending} onClick={() => logout.mutate(undefined, { onSettled: () => { qc.setQueryData(getGetAdminSessionQueryKey(), { authenticated: false, configured: true }); invalidateSession(qc); } })} data-testid="button-logout">
          <LogOut className="mr-1 h-4 w-4" /> Sign out
        </Button>
        </div>
      </div>
      {tab !== "jobs" && <JobsAlertBanner onOpen={() => setTab("jobs")} />}
      <div className="overflow-x-auto">
        <Segmented testId="tab-admin" value={tab} onChange={setTab} options={[{ value: "new", label: "New pick" }, { value: "picks", label: "Picks" }, { value: "import", label: "Import" }, { value: "verify", label: "Verify lines" }, { value: "jobs", label: "Jobs" }, { value: "creators", label: "Creators" }, { value: "social", label: "Social cards" }, { value: "demo", label: "Demo data" }]} />
      </div>
      <div className="rise" key={tab}>
        {tab === "new" && <BetBuilder />}
        {tab === "picks" && <PicksManager />}
        {tab === "import" && <CsvImport />}
        {tab === "verify" && <VerificationPanel />}
        {tab === "jobs" && <JobsPanel />}
        {tab === "creators" && <CreatorsManager />}
        {tab === "social" && <SocialCards />}
        {tab === "demo" && <DemoPanel />}
      </div>
    </div>
  );
}

function DemoPanel() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { data: config } = useGetConfig();
  const clear = useClearDemo();
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="max-w-lg rounded-md border border-loss/40 bg-card p-6" data-testid="panel-demo">
      <h2 className="display text-xl font-extrabold">Clear demo data</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Permanently removes the fictional creators and their picks. <span className="num font-semibold text-foreground">{config?.demo_count ?? 0}</span> demo records currently exist. Real records are untouched.
      </p>
      <p className="mt-4 text-sm">Type <code className="num rounded bg-muted px-1 font-bold">CLEAR DEMO</code> to confirm.</p>
      <Input className="num mt-2" value={typed} onChange={(e) => setTyped(e.target.value)} data-testid="input-clear-demo" />
      {error && <p className="mt-2 text-sm text-loss" data-testid="text-demo-error">{error}</p>}
      <Button
        variant="destructive"
        className="mt-4"
        disabled={typed !== "CLEAR DEMO" || clear.isPending || !config?.demo_count}
        onClick={() =>
          clear.mutate(
            { data: { confirmation: "CLEAR DEMO" } },
            {
              onSuccess: (r) => { invalidateAll(qc); setTyped(""); toast({ title: "Demo data cleared", description: r.message }); },
              onError: (e) => setError(errMsg(e)),
            },
          )
        }
        data-testid="button-clear-demo"
      >
        {clear.isPending ? "Clearing..." : "Clear demo data"}
      </Button>
    </div>
  );
}
