import { useState } from "react";
import { ArrowLeft } from "lucide-react";
import { BrandLogo, BrandWordmark } from "@workspace/brand";
import { LeagueProviderGrid, Provider } from "@/components/league/LeagueProviderGrid";
import { LeagueSetupForm } from "@/components/league/LeagueSetupForm";
import { LeagueSummary } from "@/components/league/LeagueSummary";
import { League } from "@/lib/league";

function App() {
  const [provider, setProvider] = useState<Provider | null>(null);
  const [savedLeague, setSavedLeague] = useState<League | null>(null);

  const handleProviderSelect = (selected: Provider) => {
    setProvider(selected);
    if (savedLeague) {
      setSavedLeague(null);
    }
  };

  const handleCreateLeague = (league: League) => {
    console.log("Created League:", league);
    setSavedLeague(league);
    // In the future: API call to save league and start draft process
    // window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
  };

  const handleReset = () => {
    setSavedLeague(null);
    setProvider(null);
  };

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

      <main className="flex-1 w-full max-w-4xl mx-auto px-4 py-12 flex flex-col items-center">
        
        {/* Header Section */}
        <div className="text-center mb-12 max-w-2xl">
          <h1 className="font-display text-4xl font-extrabold tracking-tight text-foreground sm:text-5xl mb-4 text-glow">
            Redraft Draft Assistant
          </h1>
          <p className="text-lg text-muted-foreground">
            Analyze your draft in real time based on your league settings, roster construction, player projections, and available players.
          </p>
        </div>

        <div className="w-full space-y-12 flex flex-col items-center pb-20">
          
          <div className="w-full space-y-6">
            <div className="flex flex-col items-center space-y-2">
              <h2 className="text-2xl font-bold font-display">League Setup</h2>
              <p className="text-muted-foreground">Select your platform to sync settings, or set up manually.</p>
            </div>
            
            <LeagueProviderGrid 
              selectedProvider={provider} 
              onSelectProvider={handleProviderSelect} 
            />
          </div>

          {provider === "manual" && (
            <div className="w-full max-w-3xl">
              <LeagueSetupForm onSubmit={handleCreateLeague} />
            </div>
          )}

          {/* Saved League Summary Underneath */}
          {savedLeague && (
            <div className="w-full max-w-3xl mt-8">
              <LeagueSummary league={savedLeague} onReset={handleReset} />
            </div>
          )}
          
        </div>
      </main>
    </div>
  );
}

export default App;
