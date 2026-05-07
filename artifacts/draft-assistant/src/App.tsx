import { useState } from "react";
import { Switch, Route, Router as WouterRouter } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { DraftProvider } from "@/context/DraftContext";

// Pages
import { Assistant } from "@/pages/Assistant";
import { Historical } from "@/pages/Historical";
import NotFound from "@/pages/not-found";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 4,
      retryDelay: (attempt) => Math.min(2000 * attempt, 8000),
      refetchOnWindowFocus: false,
    },
  },
});

function getDraftId(): string {
  const params = new URLSearchParams(window.location.search);
  let id = params.get('d');
  if (!id) {
    id = crypto.randomUUID();
    params.set('d', id);
    window.history.replaceState(null, '', `${window.location.pathname}?${params}`);
  }
  return id;
}

function Router() {
  return (
    <Switch>
      <Route path="/" component={Assistant} />
      <Route path="/historical" component={Historical} />
      <Route component={NotFound} />
    </Switch>
  );
}

function App() {
  const [draftId, setDraftId] = useState<string>(getDraftId);

  const handleNewDraft = () => {
    const newId = crypto.randomUUID();
    const params = new URLSearchParams(window.location.search);
    params.set('d', newId);
    window.history.replaceState(null, '', `${window.location.pathname}?${params}`);
    setDraftId(newId);
  };

  const handleResumeDraft = (id: string) => {
    const params = new URLSearchParams(window.location.search);
    params.set('d', id);
    window.history.replaceState(null, '', `${window.location.pathname}?${params}`);
    setDraftId(id);
  };

  return (
    <QueryClientProvider client={queryClient}>
      <DraftProvider key={draftId} draftId={draftId} onNewDraft={handleNewDraft} onResumeDraft={handleResumeDraft}>
        <TooltipProvider>
          <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
            <Router />
          </WouterRouter>
          <Toaster />
        </TooltipProvider>
      </DraftProvider>
    </QueryClientProvider>
  );
}

export default App;
