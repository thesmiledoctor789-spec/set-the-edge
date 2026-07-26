import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ClerkProvider, useUser } from "@clerk/react";
import { publishableKeyFromHost } from "@clerk/react/internal";
import { shadcn } from "@clerk/themes";
import { motion } from "framer-motion";
import { Target, ClipboardList, LineChart, Trophy, Sparkles, ArrowRight, User, type LucideIcon } from "lucide-react";
import { BrandLogo, BrandWordmark } from "@workspace/brand";

const queryClient = new QueryClient();

const clerkPubKey = publishableKeyFromHost(
  window.location.hostname,
  import.meta.env.VITE_CLERK_PUBLISHABLE_KEY,
);

const clerkProxyUrl = import.meta.env.VITE_CLERK_PROXY_URL;

const clerkAppearance = {
  theme: shadcn,
  cssLayerName: "clerk",
  variables: {
    colorPrimary: "#FFC21A",
    colorForeground: "#f5f5f5",
    colorMutedForeground: "#8a8c96",
    colorDanger: "#ef4444",
    colorBackground: "#10111a",
    colorInput: "#252729",
    colorInputForeground: "#f5f5f5",
    colorNeutral: "#252729",
    fontFamily: "'Inter', sans-serif",
    borderRadius: "0.75rem",
  },
};

type Tool = {
  name: string;
  description: string;
  icon: LucideIcon;
  href?: string;
  available: boolean;
};

const TOOLS: Tool[] = [
  {
    name: "Best Ball Draft Assistant",
    description: "Live pick-by-pick advice powered by ~2M historical Underdog BBM teams. Get real advance-rate data after every pick.",
    icon: Target,
    href: "/best-ball/",
    available: true,
  },
  {
    name: "Season Record Predictor",
    description: "Pick every 2026 NFL game week by week, build the standings live, play out the playoffs, and see how your season stacks up against Vegas win totals.",
    icon: Trophy,
    href: "/record-predictor/",
    available: true,
  },
  {
    name: "Redraft Draft Assistant",
    description: "Season-long redraft guidance with live pick recommendations tuned for head-to-head and points leagues.",
    icon: ClipboardList,
    href: "/redraft/",
    available: false,
  },
  {
    name: "Vegas Value",
    description: "Projects fantasy outcomes using Vegas season-long markets to surface the biggest projection edges.",
    icon: LineChart,
    href: "/vegas-value/",
    available: false,
  },
  {
    name: "More tools on the way",
    description: "New tools are in the works. Send feedback to tell us what you'd find most valuable next.",
    icon: Sparkles,
    available: false,
  },
];

function ToolCard({ tool }: { tool: Tool }) {
  const Icon = tool.icon;

  const inner = (
    <div
      className={
        tool.available
          ? "group relative h-full rounded-2xl border border-border/50 bg-secondary/20 p-6 transition-all hover:border-primary/50 hover:bg-secondary/40"
          : "relative h-full rounded-2xl border border-border/30 bg-secondary/10 p-6 opacity-60"
      }
    >
      <div className="flex items-start justify-between gap-3">
        <div
          className={
            tool.available
              ? "flex h-11 w-11 items-center justify-center rounded-xl bg-primary/15 text-primary"
              : "flex h-11 w-11 items-center justify-center rounded-xl bg-secondary text-muted-foreground"
          }
        >
          <Icon className="h-5 w-5" />
        </div>
        {tool.available ? (
          <ArrowRight className="h-5 w-5 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />
        ) : (
          <span className="inline-flex items-center rounded-full border border-border/60 bg-background/60 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
            Coming soon
          </span>
        )}
      </div>

      <h3 className="mt-4 font-display text-lg font-bold text-foreground">{tool.name}</h3>
      <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{tool.description}</p>

      {tool.available && (
        <span className="mt-4 inline-flex items-center gap-1 text-sm font-semibold text-primary">
          Open tool
          <ArrowRight className="h-3.5 w-3.5" />
        </span>
      )}
    </div>
  );

  if (tool.href) {
    return (
      <a href={tool.href} className="block h-full">
        {inner}
      </a>
    );
  }
  return <div className="h-full cursor-default">{inner}</div>;
}

function Home() {
  const { user, isSignedIn } = useUser();
  const initial = isSignedIn
    ? (user?.firstName?.[0] ?? user?.primaryEmailAddress?.emailAddress?.[0] ?? "?").toUpperCase()
    : null;

  return (
    <div className="min-h-screen bg-background flex flex-col selection:bg-primary/30">
      <header className="sticky top-0 z-50 w-full border-b border-border/50 bg-background/90 backdrop-blur-xl">
        <div className="flex h-16 items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <BrandLogo className="h-9 w-9 shrink-0" />
            <BrandWordmark className="font-display font-extrabold text-xl tracking-tight text-foreground" />
          </div>

          {isSignedIn ? (
            <a
              href="/best-ball/account"
              className="flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-secondary/50 hover:text-foreground"
            >
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary/20 text-[11px] font-bold text-primary">
                {initial}
              </span>
              <span className="hidden sm:inline">Account</span>
            </a>
          ) : (
            <div className="flex items-center gap-2">
              <a
                href="/best-ball/sign-in"
                className="flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-secondary/50 hover:text-foreground"
              >
                <User className="h-4 w-4" />
                <span>Sign in</span>
              </a>
              <a
                href="/best-ball/sign-up"
                className="rounded-md bg-primary px-3.5 py-2 text-sm font-semibold text-background transition-colors hover:bg-primary/90"
              >
                Sign up
              </a>
            </div>
          )}
        </div>
      </header>

      <main className="flex-1 w-full max-w-6xl mx-auto px-4 pb-20 pt-10 sm:px-6 sm:pt-14 lg:pt-16">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35 }}
          className="mb-10 sm:mb-12"
        >
          <h1 className="font-display text-3xl font-extrabold tracking-tight text-foreground sm:text-4xl">
            Your edge for every <span className="text-primary">fantasy draft</span>.
          </h1>
          <p className="mt-3 max-w-2xl text-base text-muted-foreground">
            A growing suite of data-driven fantasy football tools. Pick a tool below to get started.
          </p>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, delay: 0.05 }}
          className="grid grid-cols-1 gap-4 sm:grid-cols-2"
        >
          {TOOLS.map((tool) => (
            <ToolCard key={tool.name} tool={tool} />
          ))}
        </motion.div>
      </main>
    </div>
  );
}

function App() {
  return (
    <ClerkProvider
      publishableKey={clerkPubKey!}
      proxyUrl={clerkProxyUrl}
      appearance={clerkAppearance}
      signInUrl="/best-ball/sign-in"
      signUpUrl="/best-ball/sign-up"
    >
      <QueryClientProvider client={queryClient}>
        <Home />
      </QueryClientProvider>
    </ClerkProvider>
  );
}

export default App;
