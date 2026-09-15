import {
  patchSavedLeague,
  saveLeagueWithId,
} from "@/lib/league/leagueStore";
import {
  FLOCK_FIXED_LEAGUE_ID,
  createFlockFixedDraft,
  fixedPickCount,
  isValidFlockFixedDraft,
} from "@/lib/historical/fixedFlockLeague";
import { serializeDraft } from "@/lib/draft/serialization";
import { deserializeDraft } from "@/lib/draft/serialization";
import { Button } from "@/components/ui/button";
import type { SavedLeague } from "@/lib/league/leagueStore";
import { BrandHeader, BrandIdentity } from "@workspace/brand";
import { BetaBadge } from "@workspace/access";
import { ArrowLeft, Clapperboard, LockKeyhole, Play } from "lucide-react";

export function VideoLaunchpad({
  savedLeague,
  onOpen,
}: {
  savedLeague: SavedLeague | null;
  onOpen: () => void;
}) {
  const restoredDraft = savedLeague?.draft
    ? deserializeDraft(savedLeague.draft)
    : null;
  const existingDraft = isValidFlockFixedDraft(restoredDraft)
    ? restoredDraft
    : null;
  const completed = existingDraft ? fixedPickCount(existingDraft) : 0;

  const handleCreate = () => {
    if (existingDraft) {
      onOpen();
      return;
    }
    const draft = createFlockFixedDraft();
    if (savedLeague) {
      patchSavedLeague(FLOCK_FIXED_LEAGUE_ID, {
        league: draft.leagueSettings,
        draft: serializeDraft(draft),
      });
    } else {
      saveLeagueWithId(FLOCK_FIXED_LEAGUE_ID, draft.leagueSettings, {
        draft: serializeDraft(draft),
      });
    }
    onOpen();
  };

  return (
    <div className="min-h-[100dvh] bg-background relative overflow-hidden">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(245,184,0,0.12)_0%,transparent_48%)] pointer-events-none" />
      <BrandHeader
        variant="application"
        className="relative z-10"
        innerClassName="px-5"
      >
        <a
          href={import.meta.env.BASE_URL}
          className="min-w-0"
          data-testid="video-home-link"
        >
          <BrandIdentity
            variant="application"
            wordmark="responsive"
            badge={<BetaBadge />}
          />
        </a>
        <nav className="brand-nav justify-end" aria-label="Video navigation">
          <a
            href={import.meta.env.BASE_URL}
            className="brand-nav__link"
            data-testid="video-back-redraft"
          >
            <ArrowLeft className="h-4 w-4" /> Back to Redraft
          </a>
        </nav>
      </BrandHeader>

      <main className="relative z-10 mx-auto flex w-full max-w-5xl flex-col gap-10 px-5 py-14">
        <div className="text-center space-y-5">
          <div className="inline-flex items-center gap-2 rounded-full border border-primary/25 bg-primary/10 px-3 py-1 text-[10px] font-bold uppercase tracking-[0.22em] text-primary">
            <LockKeyhole className="h-3.5 w-3.5" />
            Admin Video Studio
         </div>
          <h1 className="font-display text-5xl font-extrabold tracking-tight text-foreground sm:text-7xl">
            Video
          </h1>
          <p className="mx-auto max-w-2xl text-lg font-medium text-muted-foreground">
            Redraft Jynxzi&apos;s team while DraftIQu rebuilds the picks between
            each decision from the original Yahoo draft.
         </p>
       </div>

        <section className="overflow-hidden rounded-2xl border border-border/60 bg-card shadow-2xl" data-testid="video-flock-card">
          <div className="flex flex-col gap-6 border-b border-border/50 p-6 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-4">
              <div className="rounded-xl border border-primary/30 bg-primary/10 p-3 text-primary">
                <Clapperboard className="h-7 w-7" />
              </div>
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.18em] text-primary">
                  Source League
                </p>
                <h2 className="mt-1 font-display text-3xl font-extrabold">
                  Flock League
                </h2>
                <div className="mt-3 flex flex-wrap gap-2 text-xs font-semibold text-muted-foreground">
                  {["Yahoo", "12 Teams", "Full PPR", "Completed Draft"].map((item) => (
                    <span key={item} className="rounded-md border border-border/60 bg-secondary/30 px-2.5 py-1">
                      {item}
                    </span>
                  ))}
                </div>
              </div>
            </div>
            <Button
              size="lg"
              className="h-14 shrink-0 px-7 font-display text-base font-bold"
              onClick={handleCreate}
              data-testid={existingDraft ? "open-fixed-version" : "create-fixed-version"}
            >
              <Play className="mr-2 h-4 w-4" />
              {existingDraft ? "Open Fixed Version" : "Create Fixed Version"}
            </Button>
          </div>

          <div className="grid gap-4 bg-secondary/10 p-6 sm:grid-cols-[1fr_auto] sm:items-center">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-muted-foreground">
                Fixed Version
              </p>
              <p className="mt-1 text-lg font-bold">
                {existingDraft
                  ? existingDraft.draftComplete
                    ? "Jynxzi redraft complete"
                    : `Jynxzi: ${completed} / 15 picks completed`
                  : "Ready to create an isolated alternate timeline"}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                The immutable Flock League remains available for comparison at every step.
              </p>
            </div>
            {existingDraft && (
              <div className="min-w-36">
                <div className="mb-1 flex justify-between text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  <span>Progress</span>
                  <span>{Math.round((completed / 15) * 100)}%</span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-border/50">
                  <div className="h-full rounded-full bg-primary" style={{ width: `${(completed / 15) * 100}%` }} />
                </div>
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
