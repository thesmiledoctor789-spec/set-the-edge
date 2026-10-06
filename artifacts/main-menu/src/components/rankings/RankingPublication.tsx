import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  getGetRankingPublicationStatusQueryKey,
  useGetRankingPublicationStatus,
  usePublishRankingSet,
  type RankingSetPublication,
  type RankingSetPublicationStatus,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertCircle, CheckCircle2, UploadCloud, CircleDot, History, RotateCw, X, UserPlus } from "lucide-react";
import { RankingHistoryPanel } from "./RankingHistoryPanel";
import { AddPlayerDialog } from "./AddPlayerDialog";

interface RankingPublicationProps {
  setId: string;
  orderDirty: boolean;
  orderPending: boolean;
  orderConflict: boolean;
  expectedRevision: number;
  /** Called after a 409/412 so the order owner can load the latest persisted revision. */
  onStaleRevision?: () => void;
  /** Canonical IDs already in the working ranking (add-player marks them as ranked). */
  existingPlayerIds?: ReadonlySet<string>;
  onPlayerAdded?: (canonicalPlayerId: string) => void;
}

type Tone = "ok" | "pending" | "new" | "muted" | "error";

const toneClasses: Record<Tone, string> = {
  ok: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  pending: "border-amber-400/40 bg-amber-400/10 text-amber-300",
  new: "border-primary/40 bg-primary/10 text-primary",
  muted: "border-border/60 bg-muted/40 text-muted-foreground",
  error: "border-destructive/40 bg-destructive/10 text-destructive",
};

function formatDay(value: string | null | undefined) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
}

function formatTime(value: string | null | undefined) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export function RankingPublication({ setId, orderDirty, orderPending, orderConflict, expectedRevision, onStaleRevision, existingPlayerIds, onPlayerAdded }: RankingPublicationProps) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const queryClient = useQueryClient();
  const publishMutation = usePublishRankingSet();
  const [confirmation, setConfirmation] = useState<RankingSetPublication["status"] | null>(null);
  const [confirming, setConfirming] = useState(false);

  const {
    data: statusResponse,
    error: statusError,
    isError: isStatusError,
    isLoading: isStatusLoading,
    refetch,
  } = useGetRankingPublicationStatus(setId, {
    query: {
      enabled: !!setId,
      queryKey: getGetRankingPublicationStatusQueryKey(setId),
      staleTime: 1000 * 60 * 5,
    },
  });
  const refetchRef = useRef(refetch);
  const onStaleRef = useRef(onStaleRevision);
  onStaleRef.current = onStaleRevision;
  refetchRef.current = refetch;

  // Publication days are UTC. Keep one focus listener and one timer which is
  // rescheduled after each rollover rather than using a polling interval.
  useEffect(() => {
    const handleFocus = () => {
      void refetchRef.current();
    };
    let midnightTimer: ReturnType<typeof setTimeout>;
    const scheduleMidnightRefetch = () => {
      const now = new Date();
      const nextMidnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
      midnightTimer = setTimeout(() => {
        void refetchRef.current();
        scheduleMidnightRefetch();
      }, Math.max(1, nextMidnight - now.getTime()));
    };

    window.addEventListener("focus", handleFocus);
    scheduleMidnightRefetch();
    return () => {
      window.removeEventListener("focus", handleFocus);
      clearTimeout(midnightTimer);
    };
  }, [setId]);

  // expectedRevision is the persisted revision supplied by the ranking order
  // owner. Avoid an extra request on mount and refetch only when it advances.
  const previousPersistedState = useRef({ setId, expectedRevision });
  useEffect(() => {
    const previous = previousPersistedState.current;
    previousPersistedState.current = { setId, expectedRevision };
    if (previous.setId === setId && previous.expectedRevision !== expectedRevision) {
      setConfirmation(null);
      void refetchRef.current();
    }
  }, [setId, expectedRevision]);

  const status = statusResponse?.status;
  const canPublish = statusResponse?.canPublish;
  const publishedAt = statusResponse?.publishedAt;
  const statusMatchesPersistedRevision = statusResponse?.currentRevision === expectedRevision;
  const autosaveBusy = orderDirty || orderPending;

  const isPublishDisabled =
    orderDirty ||
    orderPending ||
    orderConflict ||
    !canPublish ||
    !statusMatchesPersistedRevision ||
    publishMutation.isPending;

  // A pending confirm must not survive into a state where publishing is blocked.
  useEffect(() => {
    if (isPublishDisabled) setConfirming(false);
  }, [isPublishDisabled]);

  const publish = async () => {
    if (isPublishDisabled) return;
    setConfirming(false);
    setConfirmation(null);
    try {
      const result = await publishMutation.mutateAsync({ id: setId, data: { expectedRevision } });
      setConfirmation(result.status);

      // Patch the persisted status immediately, then confirm with the server.
      queryClient.setQueryData<RankingSetPublicationStatus>(
        getGetRankingPublicationStatusQueryKey(setId),
        old => old ? {
          ...old,
          status: "PUBLISHED_TODAY",
          canPublish: false,
          publishedAt: result.publishedAt,
          publicationDate: result.publicationDate,
          sourceRevision: result.sourceRevision,
        } : old,
      );
      void refetchRef.current();

      const historyPrefix = `/api/rankings/sets/${setId}/players/`;
      queryClient.invalidateQueries({
        predicate: query => {
          const path = query.queryKey[0];
          return typeof path === "string" && path.startsWith(historyPrefix) && path.endsWith("/history");
        },
      });
    } catch (error) {
      // Refresh status and ask the order owner to pull the latest persisted
      // revision (it declines when a local draft is dirty or saving).
      void refetchRef.current();
      const code = error && typeof error === "object" && "status" in error ? (error as { status?: number }).status : undefined;
      if (code === 409 || code === 412) onStaleRef.current?.();
    }
  };

  const lastDay = formatDay(statusResponse?.publicationDate ?? publishedAt);
  const lastTime = formatTime(publishedAt);

  let tone: Tone = "muted";
  let chip = "Checking history";
  let detail = "Loading publication status.";
  if (isStatusError && !statusResponse) {
    tone = "error";
    chip = "Status unavailable";
    detail = "Publication status could not be loaded.";
  } else if (status === "PUBLISHED_TODAY") {
    tone = "ok";
    chip = lastDay ? `Published ${lastDay}` : "Published today";
    detail = "No changes since publish. Today's snapshot matches your saved rankings.";
  } else if (status === "UNPUBLISHED_CHANGES") {
    tone = "pending";
    chip = "Unpublished to history";
    detail = "Saved changes are not in Ranking History yet. Publishing adds a new snapshot; earlier ones, including today's, are kept.";
  } else if (status === "PUBLISHED_OTHER_DAY") {
    tone = "pending";
    chip = lastDay ? `Last published ${lastDay}` : "Earlier snapshot";
    detail = "No snapshot for today yet. Publishing creates today's snapshot; earlier days stay unchanged.";
  } else if (status === "NO_PUBLICATION") {
    tone = "new";
    chip = "Never published";
    detail = "Publishing creates your first Ranking History snapshot.";
  } else if (!isStatusLoading) {
    detail = "Publication status is unavailable.";
  }

  const blockedReason = orderConflict
    ? "Resolve the save conflict before publishing."
    : autosaveBusy
      ? "Waiting for autosave to finish before publishing."
      : statusResponse && !statusMatchesPersistedRevision
        ? "Syncing latest saved revision."
        : null;

  const confirmCopy = status === "PUBLISHED_TODAY" || status === "UNPUBLISHED_CHANGES"
    ? "This adds another Ranking History snapshot for today. Earlier snapshots are kept."
    : status === "NO_PUBLICATION"
      ? "This creates your first Ranking History snapshot."
      : "This creates today's Ranking History snapshot.";

  const confirmationDescription = confirmation === "created"
    ? "Snapshot published to Ranking History."
    : confirmation === "unchanged"
        ? "No content changes. Today's snapshot already matches your saved rankings."
        : null;

  const mutationErrorStatus = publishMutation.error && typeof publishMutation.error === "object" && "status" in publishMutation.error
    ? (publishMutation.error as { status?: number }).status
    : undefined;
  const stalePublication = mutationErrorStatus === 409 || mutationErrorStatus === 412;

  const buttonLabel = publishMutation.isPending
    ? "Publishing…"
    : status === "PUBLISHED_TODAY" && !canPublish
      ? "Up to date"
      : "Publish Changes";

  return (
    <div className="relative flex w-full flex-col gap-2 sm:w-auto sm:items-end" data-testid="ranking-publication">
      <div className="flex flex-wrap items-center gap-2 sm:justify-end">
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold tracking-wide ${toneClasses[tone]}`}
          data-tone={tone}
          title={lastTime ? `Last published ${lastTime}` : undefined}
        >
          {tone === "ok" ? <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            : tone === "error" ? <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
            : tone === "new" ? <History className="h-3.5 w-3.5" aria-hidden="true" />
            : <CircleDot className="h-3.5 w-3.5" aria-hidden="true" />}
          {chip}
        </span>
        <Button
          size="sm"
          onClick={() => setConfirming(value => !value)}
          disabled={isPublishDisabled}
          aria-expanded={confirming}
          aria-haspopup="dialog"
          className="h-8 whitespace-nowrap"
          variant={status === "PUBLISHED_TODAY" ? "outline" : "default"}
        >
          <UploadCloud className="mr-1.5 h-4 w-4" aria-hidden="true" />
          {buttonLabel}
        </Button>
        <Button size="sm" variant="outline" className="h-8" onClick={() => setHistoryOpen(true)}>
          <History className="mr-1.5 h-4 w-4" aria-hidden="true" />History
        </Button>
        <Button size="sm" variant="outline" className="h-8" onClick={() => setAddOpen(true)}>
          <UserPlus className="mr-1.5 h-4 w-4" aria-hidden="true" />Add player
        </Button>
      </div>

      {historyOpen && <RankingHistoryPanel setId={setId} open={historyOpen} onOpenChange={setHistoryOpen}
        expectedRevision={expectedRevision} editsBlocked={orderDirty || orderPending || orderConflict}
        onStaleRevision={() => onStaleRef.current?.()} />}
      {addOpen && <AddPlayerDialog setId={setId} open={addOpen} onOpenChange={setAddOpen}
        expectedRevision={expectedRevision} existingIds={existingPlayerIds ?? new Set()}
        editsBlocked={orderDirty || orderPending || orderConflict}
        onStaleRevision={() => onStaleRef.current?.()} onAdded={onPlayerAdded} />}

      <p className="max-w-sm text-xs text-muted-foreground sm:text-right" aria-live="polite">
        {publishMutation.isError ? null : confirmationDescription ?? detail}
        {!confirmationDescription && blockedReason && !publishMutation.isError && <span className="block text-amber-300/90">{blockedReason}</span>}
      </p>

      {confirming && (
        <div
          role="dialog"
          aria-label="Confirm publish"
          className="z-20 w-full rounded-lg border border-border/70 bg-popover p-3 text-left shadow-lg shadow-black/40 sm:absolute sm:right-0 sm:top-11 sm:w-80"
        >
          <p className="text-sm font-semibold">Publish your current rankings?</p>
          <p className="mt-1 text-xs text-muted-foreground">{confirmCopy}</p>
          <div className="mt-3 flex justify-end gap-2">
            <Button size="sm" variant="ghost" className="h-7" onClick={() => setConfirming(false)}>
              <X className="mr-1 h-3.5 w-3.5" aria-hidden="true" />Cancel
            </Button>
            <Button size="sm" className="h-7" onClick={() => void publish()}>Publish</Button>
          </div>
        </div>
      )}

      {isStatusError && (
        <div role="alert" className="flex max-w-sm items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            {statusError instanceof Error ? statusError.message : "Check your connection and try again."}{" "}
            <button className="font-semibold underline" type="button" onClick={() => void refetchRef.current()}>Retry</button>
          </span>
        </div>
      )}

      {publishMutation.isError && (
        <div role="alert" className="flex max-w-sm items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <div className="flex-1">
            <p className="font-semibold">Publication failed</p>
            <p className="text-destructive/90">
              {stalePublication
                ? "Your saved rankings changed before publishing. Wait for the latest revision to load, then try again."
                : "Ranking History could not be updated. Your saved rankings are unchanged."}
            </p>
            <button
              type="button"
              className="mt-1 inline-flex items-center gap-1 font-semibold underline disabled:opacity-50 disabled:no-underline"
              disabled={isPublishDisabled}
              onClick={() => void publish()}
            >
              <RotateCw className="h-3 w-3" aria-hidden="true" />Retry publish
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
