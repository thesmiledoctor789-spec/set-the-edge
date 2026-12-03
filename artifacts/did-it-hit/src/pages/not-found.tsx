import { Link } from "wouter";

export default function NotFound() {
  return (
    <div className="rise mx-auto max-w-md py-16 text-center">
      <div className="num text-[11px] font-bold uppercase tracking-[0.25em] text-primary">Error 404</div>
      <div className="num mt-2 text-8xl font-extrabold text-muted-foreground/40">VOID</div>
      <h1 className="display mt-2 text-2xl font-extrabold">No pick record for this page</h1>
      <p className="mt-2 text-sm text-muted-foreground">The address does not match anything on the ledger.</p>
      <Link href="/" className="mt-6 inline-block rounded-[4px] bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition-transform hover:-translate-y-0.5" data-testid="link-home-404">
        Back to the leaderboard
      </Link>
    </div>
  );
}
