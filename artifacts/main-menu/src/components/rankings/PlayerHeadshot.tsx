import { useEffect, useRef, useState } from "react";
import { PLAYER_HEADSHOT_LOAD_TIMEOUT_MS } from "./player-headshot-config";
import { usePlayerHeadshot } from "./player-headshots";

const MAX_FAILED_HEADSHOTS = 512;
const failedHeadshots = new Set<string>();

function rememberFailure(key: string) {
  if (failedHeadshots.has(key)) return;
  failedHeadshots.add(key);
  if (failedHeadshots.size > MAX_FAILED_HEADSHOTS) {
    const oldest = failedHeadshots.values().next().value;
    if (oldest) failedHeadshots.delete(oldest);
  }
}

export function getInitials(name: string) {
  const safeName = name.trim() || "Unknown player";
  const parts = safeName.split(/\s+/);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return safeName.substring(0, 2).toUpperCase();
}

export function clearFailedHeadshotsForTests() {
  failedHeadshots.clear();
}

export function PlayerHeadshot({
  canonicalPlayerId,
  playerName,
  eager = false,
}: {
  canonicalPlayerId: string;
  playerName?: string | null;
  eager?: boolean;
}) {
  const url = usePlayerHeadshot(canonicalPlayerId);
  const failureKey = url ? `${canonicalPlayerId}\n${url}` : "";
  const rootRef = useRef<HTMLSpanElement>(null);
  const [nearViewport, setNearViewport] = useState(eager);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(() => !!failureKey && failedHeadshots.has(failureKey));

  useEffect(() => {
    setLoaded(false);
    setFailed(!!failureKey && failedHeadshots.has(failureKey));
  }, [failureKey]);

  useEffect(() => {
    if (eager) {
      setNearViewport(true);
      return;
    }
    // Metadata can arrive after this component mounts. Do not mark an empty-URL
    // item as visible or a later batch would bypass the observer for every row.
    if (!url) return;
    if (typeof IntersectionObserver === "undefined") {
      setNearViewport(true);
      return;
    }
    const node = rootRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        setNearViewport(true);
        observer.disconnect();
      }
    }, { rootMargin: "200px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [eager, url]);

  useEffect(() => {
    if (!url || !nearViewport || loaded || failed) return;
    const timeout = window.setTimeout(() => {
      rememberFailure(failureKey);
      setFailed(true);
    }, PLAYER_HEADSHOT_LOAD_TIMEOUT_MS);
    return () => window.clearTimeout(timeout);
  }, [failed, failureKey, loaded, nearViewport, url]);

  const fail = () => {
    rememberFailure(failureKey);
    setFailed(true);
  };
  const safeName = playerName?.trim() || "Unknown player";
  const showImage = !!url && nearViewport && !failed;

  return (
    <span
      ref={rootRef}
      className="relative flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border/50 bg-card shadow-sm sm:h-10 sm:w-10"
      data-testid={`headshot-${canonicalPlayerId}`}
      title={safeName}
    >
      <span className="absolute inset-0 flex items-center justify-center bg-card text-[10px] font-semibold text-muted-foreground">
        {getInitials(safeName)}
      </span>
      {showImage && (
        <img
          src={url}
          alt=""
          aria-hidden="true"
          draggable={false}
          // IntersectionObserver is the lazy-loading gate. Once mounted the
          // request must start now so the bounded load timer is meaningful.
          loading="eager"
          decoding="async"
          onLoad={() => setLoaded(true)}
          onError={fail}
          className={`absolute inset-0 h-full w-full object-cover transition-opacity motion-reduce:transition-none ${loaded ? "opacity-100" : "opacity-0"}`}
          data-testid={`headshot-image-${canonicalPlayerId}`}
        />
      )}
    </span>
  );
}