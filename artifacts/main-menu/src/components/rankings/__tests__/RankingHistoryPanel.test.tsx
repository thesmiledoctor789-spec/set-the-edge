import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@clerk/react", () => ({ useAuth: () => ({ userId: "u1", isLoaded: true }) }));
import { RankingHistoryPanel } from "../RankingHistoryPanel";

const summary = (snapshotId: string, publishedAt: string, sourceRevision: number) =>
  ({ snapshotId, publicationDate: publishedAt.slice(0, 10), publishedAt, sourceRevision, playerCount: 2 });
const list = { rankingSetId: "s1", publications: [
  summary("p1", "2025-08-01T10:00:00Z", 3), summary("p2", "2025-08-01T18:00:00Z", 5), summary("p0", "2025-07-30T09:00:00Z", 1),
] };
const detail = { rankingSetId: "s1", publication: list.publications[1], tiers: [{ id: "t1", name: "S" }],
  entries: [
    { canonicalPlayerId: "a", rank: 1, tierId: "t1", note: "Elite", playerName: "Alpha Back", position: "RB", team: "BUF" },
    { canonicalPlayerId: "b", rank: 2, tierId: null, note: null, playerName: "Beta Wide", position: "WR", team: "KC" },
  ] };
const restored = { set: { id: "s1", revision: 7, tiers: [{ id: "t1", name: "S" }] }, entries: detail.entries };

let fetchMock: ReturnType<typeof vi.fn>;
const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));

function setup(props: Partial<Parameters<typeof RankingHistoryPanel>[0]> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onStale = vi.fn();
  render(<QueryClientProvider client={client}>
    <RankingHistoryPanel setId="s1" open onOpenChange={() => {}} expectedRevision={6} editsBlocked={false} onStaleRevision={onStale} {...props} />
  </QueryClientProvider>);
  return { client, onStale };
}

beforeEach(() => {
  fetchMock = vi.fn((url: string, init?: RequestInit) => {
    if (url.endsWith("/publications")) return json(list);
    if (url.endsWith("/publications/p2")) return json(detail);
    if (url.endsWith("/publications/p2/restore") && init?.method === "POST") return json(restored);
    return json({ error: "nope" }, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("RankingHistoryPanel", () => {
  it("lists every publish including multiple on the same UTC day, newest first", async () => {
    setup();
    expect(await screen.findByText(/2 publishes/)).toBeTruthy();
    const rows = screen.getAllByText(/rev \d+ · 2 players/).map(n => n.textContent);
    expect(rows).toEqual(["rev 5 · 2 players", "rev 3 · 2 players", "rev 1 · 2 players"]);
  });

  it("opens detail, confirms restore with a replace warning, sends expectedRevision and patches the set cache", async () => {
    const { client } = setup();
    fireEvent.click(await screen.findByText("rev 5 · 2 players"));
    expect(await screen.findByText("Alpha Back")).toBeTruthy();
    expect(screen.getByText("Elite")).toBeTruthy();
    expect(screen.getByText("S")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Restore this version/ }));
    expect(screen.getByRole("alertdialog").textContent).toMatch(/replaced by this snapshot/);
    expect(screen.getByRole("alertdialog").textContent).toMatch(/stay in history/);
    fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(client.getQueryData(["/api/rankings/sets/s1"])).toEqual(restored));
    const call = fetchMock.mock.calls.find(([u]) => String(u).endsWith("/restore"))!;
    expect(JSON.parse(call[1].body)).toEqual({ expectedRevision: 6 });
    expect(await screen.findByRole("status")).toBeTruthy();
  });

  it("blocks restore while the working ranking has unsaved edits", async () => {
    setup({ editsBlocked: true });
    fireEvent.click(await screen.findByText("rev 5 · 2 players"));
    await screen.findByText("Alpha Back");
    expect((screen.getByRole("button", { name: /Restore this version/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith("/restore"))).toBe(false);
  });

  it("on revision conflict leaves cache untouched and asks the owner to reload", async () => {
    fetchMock.mockImplementation((url: string) => {
      if (url.endsWith("/publications")) return json(list);
      if (url.endsWith("/publications/p2")) return json(detail);
      return json({ error: "stale" }, 409);
    });
    const { client, onStale } = setup();
    fireEvent.click(await screen.findByText("rev 5 · 2 players"));
    await screen.findByText("Alpha Back");
    fireEvent.click(screen.getByRole("button", { name: /Restore this version/ }));
    fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    expect(await screen.findByText(/changed since this view loaded/)).toBeTruthy();
    expect(onStale).toHaveBeenCalled();
    expect(client.getQueryData(["/api/rankings/sets/s1"])).toBeUndefined();
  });
});
