import { LineChart, ArrowLeft } from "lucide-react";
import { BrandLogo, BrandWordmark } from "@workspace/brand";
import { FeedbackButton } from "@workspace/access";

function App() {
  return (
    <div className="min-h-screen bg-background flex flex-col selection:bg-primary/30">
      <header className="sticky top-0 z-50 w-full border-b border-border/50 bg-background/90 backdrop-blur-xl">
        <div className="flex h-16 items-center justify-between px-4 sm:px-6">
          <a href="/" className="flex items-center gap-2.5">
            <BrandLogo className="h-9 w-9 shrink-0" />
            <BrandWordmark className="font-display font-extrabold text-xl tracking-tight text-foreground" />
          </a>
          <a
            href="/"
            className="flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-secondary/50 hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" />
            <span className="hidden sm:inline">All tools</span>
          </a>
        </div>
      </header>

      <main className="flex-1 w-full max-w-2xl mx-auto px-4 flex flex-col items-center justify-center text-center pb-20">
        <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-primary/15 text-primary">
          <LineChart className="h-7 w-7" />
        </div>
        <span className="mt-6 inline-flex items-center rounded-full border border-border/60 bg-background/60 px-3 py-1 text-[11px] font-bold uppercase tracking-widest text-muted-foreground">
          Coming soon
        </span>
        <h1 className="mt-5 font-display text-3xl font-extrabold tracking-tight text-foreground sm:text-4xl">
          Vegas Value
        </h1>
        <p className="mt-3 max-w-md text-base text-muted-foreground">
          Projects fantasy outcomes using Vegas season-long markets to surface the biggest projection edges. We're building it now, so check back soon.
        </p>
        <a
          href="/"
          className="mt-8 inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2.5 text-sm font-semibold text-background transition-colors hover:bg-primary/90"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to all tools
        </a>
      </main>

      <FeedbackButton />
    </div>
  );
}

export default App;
