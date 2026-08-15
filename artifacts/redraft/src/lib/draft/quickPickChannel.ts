// Tiny event channel so a [Quick Pick] action anywhere in the draft room
// (e.g. the ESPN live-sync banner note) can open the Quick Pick popover that
// lives in the DraftBoard header — without threading a callback through
// unrelated props. Purely a UI convenience; no draft-state involvement.

const EVENT = "draftiqu:open-quick-pick";

/** Ask the Quick Pick panel to open. */
export function openQuickPick(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(EVENT));
}

/** Subscribe to open requests; returns an unsubscribe fn. */
export function onOpenQuickPick(handler: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const listener = () => handler();
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}
