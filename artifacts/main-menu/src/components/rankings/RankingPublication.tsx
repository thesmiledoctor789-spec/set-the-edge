import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  getGetRankingPublicationStatusQueryKey,
  useGetRankingPublicationStatus,
  usePublishRankingSet,
  type RankingSetPublication,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertCircle, CheckCircle2, UploadCloud, Clock } from "lucide-react";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";

interface RankingPublicationProps {
  setId: string;
  orderDirty: boolean;
  orderPending: boolean;
  orderConflict: boolean;
  expectedRevision: number;
}

export function RankingPublication({ setId, orderDirty, orderPending, orderConflict, expectedRevision }: RankingPublicationProps) {
  const queryClient = useQueryClient();
  const publishMutation = usePublishRankingSet();
  const [confirmation, setConfirmation] = useState<RankingSetPublication["status"] | null>(null);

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
    }
  });
  const refetchRef = useRef(refetch);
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
      const nextMidnight = Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate() + 1,
      );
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
      void refetchRef.current();
    }
  }, [setId, expectedRevision]);

  const status = statusResponse?.status;
  const canPublish = statusResponse?.canPublish;
  const publishedAt = statusResponse?.publishedAt;
  const statusMatchesPersistedRevision = statusResponse?.currentRevision === expectedRevision;

  const isPublishDisabled =
    orderDirty ||
    orderPending ||
    orderConflict ||
    !canPublish ||
    !statusMatchesPersistedRevision ||
    publishMutation.isPending;

  const handlePublish = async () => {
    if (isPublishDisabled) return;

    setConfirmation(null);
    try {
      const result = await publishMutation.mutateAsync({
        id: setId,
        data: { expectedRevision },
      });
      setConfirmation(result.status);
      await refetchRef.current();

      const historyPrefix = `/api/rankings/sets/${setId}/players/`;
      queryClient.invalidateQueries({
        predicate: (query) => {
          const path = query.queryKey[0];
          return typeof path === "string" &&
            path.startsWith(historyPrefix) &&
            path.endsWith("/history");
        },
      });
    } catch {
      // Refreshing exposes a revision race and disables publishing until the
      // parent receives the newly persisted revision. Existing status remains
      // visible while the actionable mutation error is shown below.
      void refetchRef.current();
    }
  };

  const statusDescription = isStatusLoading
    ? "Loading private history status…"
    : isStatusError
      ? "Private history status could not be loaded."
      : status === "PUBLISHED_TODAY"
        ? "Today's private history snapshot matches your saved rankings."
        : status === "UNPUBLISHED_CHANGES"
          ? "You have saved changes that aren't in your private history yet."
          : status === "PUBLISHED_OTHER_DAY"
            ? "Your private history has an earlier snapshot, but none for today."
            : status === "NO_PUBLICATION"
              ? "No private history snapshot has been created yet."
              : "Private history status is unavailable.";

  const confirmationDescription = confirmation === "created"
    ? "Today's private history snapshot was created."
    : confirmation === "replaced"
      ? "Today's private history snapshot was updated."
      : confirmation === "unchanged"
        ? "Today's private history snapshot already matches your saved rankings."
        : null;

  const mutationErrorStatus = publishMutation.error &&
    typeof publishMutation.error === "object" &&
    "status" in publishMutation.error
      ? (publishMutation.error as { status?: number }).status
      : undefined;
  const stalePublication = mutationErrorStatus === 409 || mutationErrorStatus === 412;

  return (
    <div className="flex flex-col gap-3 p-4 rounded-xl border border-border/50 bg-card/30">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h3 className="font-display font-bold text-lg flex items-center gap-2">
            Publication Status
            {status === "PUBLISHED_TODAY" && <CheckCircle2 className="h-4 w-4 text-emerald-500" />}
            {status === "UNPUBLISHED_CHANGES" && <Clock className="h-4 w-4 text-warning" />}
          </h3>
          <p className="text-sm text-muted-foreground">
            {statusDescription}
            {publishedAt && ` Last saved to history: ${new Date(publishedAt).toLocaleString()}`}
          </p>
        </div>
        <Button onClick={handlePublish} disabled={isPublishDisabled} className="whitespace-nowrap shrink-0">
          <UploadCloud className="mr-2 h-4 w-4" />
          {publishMutation.isPending ? "Publishing…" : "Publish Changes"}
        </Button>
      </div>

      {isStatusError && (
        <Alert variant="destructive" className="py-2">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle className="text-sm">Status unavailable</AlertTitle>
          <AlertDescription className="text-xs">
            {statusError instanceof Error ? statusError.message : "Check your connection and try again."}{" "}
            <button className="underline font-medium" type="button" onClick={() => void refetchRef.current()}>
              Retry
            </button>
          </AlertDescription>
        </Alert>
      )}

      {publishMutation.isError && (
        <Alert variant="destructive" className="py-2">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle className="text-sm">Publication Failed</AlertTitle>
          <AlertDescription className="text-xs">
            {stalePublication
              ? "Your saved rankings changed before publishing. Wait for the latest revision to load, then try again."
              : "Your private history could not be updated. Your saved rankings are unchanged; try again."}
          </AlertDescription>
        </Alert>
      )}

      {confirmationDescription && !publishMutation.isError && (
        <Alert className="py-2">
          <CheckCircle2 className="h-4 w-4" />
          <AlertTitle className="text-sm">Publication complete</AlertTitle>
          <AlertDescription className="text-xs">{confirmationDescription}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}
