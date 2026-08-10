// Cross-window channel for the pop-out draft board. The draft room broadcasts
// the serialized draft on every change; a pop-out window renders it read-only.
// BroadcastChannel is same-origin, so only our own windows can listen.
import { useEffect } from "react";
import type { Draft } from "@/lib/draft/models";
import { serializeDraft, deserializeDraft } from "@/lib/draft/serialization";

const CHANNEL = "draftiqu.board.v1";

type BoardMessage =
  | { type: "state"; draft: unknown }
  | { type: "request" }
  | { type: "closed" };

/** Draft room side: broadcast draft state and answer pop-out requests. */
export function useBoardBroadcast(draft: Draft | null) {
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const ch = new BroadcastChannel(CHANNEL);
    const post = () => {
      ch.postMessage({
        type: draft ? "state" : "closed",
        ...(draft ? { draft: serializeDraft(draft) } : {}),
      } as BoardMessage);
    };
    ch.onmessage = (e: MessageEvent<BoardMessage>) => {
      if (e.data?.type === "request") post();
    };
    post();
    return () => ch.close();
  }, [draft]);
}

/** Pop-out side: subscribe to draft state pushed from the draft room. */
export function subscribeToBoard(
  onDraft: (draft: Draft | null) => void,
): () => void {
  if (typeof BroadcastChannel === "undefined") return () => {};
  const ch = new BroadcastChannel(CHANNEL);
  ch.onmessage = (e: MessageEvent<BoardMessage>) => {
    if (e.data?.type === "state") onDraft(deserializeDraft(e.data.draft));
    else if (e.data?.type === "closed") onDraft(null);
  };
  ch.postMessage({ type: "request" } as BoardMessage);
  return () => ch.close();
}

/** Open (or focus) the pop-out board window. */
export function openBoardPopout() {
  const base = import.meta.env.BASE_URL; // includes trailing slash
  window.open(
    `${base}board`,
    "draftiqu-board",
    "popup=yes,width=1280,height=800",
  );
}
