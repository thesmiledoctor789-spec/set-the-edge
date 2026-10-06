import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@clerk/react", () => ({ useAuth: () => ({ userId: "u1", isLoaded: true }) }));
import { AddPlayerDialog } from "../AddPlayerDialog";

const candidates = { ambiguous: true, candidates: [
  { canonicalPlayerId: "c1", sleeperId: "4046", espnId: "3918298", playerName: "Josh Allen", position: "QB", team: "BUF" },
  { canonicalPlayerId: "c2", sleeperId: "7777", espnId: null, playerName: "Josh Allen", position: "QB", team: null },
  { canonicalPlayerId: "c3", sleeperId: "999", espnId: null, playerName: "Josh Allen", position: "QB", team: "FA" },
], warnings: ["Two active players share this name."] };
const existing = [{ canonicalPlayerId: "x", rank: 1, tierId: "t1", note: "keep", playerName: "Existing", position: "RB", team: "SF" }];
const added = { set: { id: "s1", revision: 4, tiers: [{ id: "t1", name: "S" }] },
  entries: [...existing, { canonicalPlayerId: "c2", rank: 2, tierId: null, note: null, playerName: "Josh Allen", position: "QB", team: null }] };

let fetchMock: ReturnType<typeof vi.fn>;
const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));

function setup(editsBlocked = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onAdded = vi.fn(); const onOpenChange = vi.fn(); const onStale = vi.fn();
  render(<QueryClientProvider client={client}>
    <AddPlayerDialog setId="s1" open onOpenChange={onOpenChange} expectedRevision={3} existingIds={new Set(["c3"])}
      editsBlocked={editsBlocked} onAdded={onAdded} onStaleRevision={onStale} />
  </QueryClientProvider>);
  return { client, onAdded, onOpenChange, onStale };
}
const search = async () => {
  fireEvent.change(screen.getByLabelText("Player name"), { target: { value: "Josh Allen" } });
  fireEvent.change(screen.getByLabelText("Position"), { target: { value: "QB" } });
  fireEvent.click(screen.getByRole("button", { name: /Search/ }));
  await screen.findByLabelText("Matching players");
};

beforeEach(() => {
  fetchMock = vi.fn((url: string, init?: RequestInit) => {
    if (url.includes("/player-candidates")) return json(candidates);
    if (url.endsWith("/players") && init?.method === "POST") return json(added);
    return json({}, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("AddPlayerDialog", () => {
  it("searches by name + position and shows exact candidates with IDs, ambiguity and already-ranked state", async () => {
    setup();
    await search();
    expect(String(fetchMock.mock.calls[0][0])).toContain("/api/rankings/sets/s1/player-candidates?name=Josh+Allen&position=QB");
    expect(screen.getByText(/Several players match/)).toBeTruthy();
    expect(screen.getByText(/Sleeper 4046 · ESPN 3918298 · ID c1/)).toBeTruthy();
    expect(screen.getByText(/Sleeper 7777 · ESPN none · ID c2/)).toBeTruthy();
    expect(screen.getByText("Two active players share this name.")).toBeTruthy();
    const ranked = screen.getByText(/ID c3/).closest("button") as HTMLButtonElement;
    expect(ranked.disabled).toBe(true);
  });

  it("requires a position, requires choosing a match, explains unresolved photo/stats, appends and opens the player", async () => {
    const { client, onAdded, onOpenChange } = setup();
    fireEvent.change(screen.getByLabelText("Player name"), { target: { value: "Josh Allen" } });
    expect((screen.getByRole("button", { name: /Search/ }) as HTMLButtonElement).disabled).toBe(true);
    await search();
    expect((screen.getByRole("button", { name: "Choose a player" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByText(/ID c2/).closest("button")!);
    expect(screen.getByText(/shows them as unavailable/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add Josh Allen" }));
    await waitFor(() => expect(onAdded).toHaveBeenCalledWith("c2"));
    const post = fetchMock.mock.calls.find(([, i]) => i?.method === "POST")!;
    expect(JSON.parse(post[1].body)).toEqual({ expectedRevision: 3, canonicalPlayerId: "c2" });
    const cached = client.getQueryData<typeof added>(["/api/rankings/sets/s1"])!;
    expect(cached.entries[0]).toEqual(existing[0]);
    expect(cached.entries.at(-1)?.canonicalPlayerId).toBe("c2");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("blocks adding while edits are unsaved", async () => {
    setup(true);
    await search();
    fireEvent.click(screen.getByText(/ID c1/).closest("button")!);
    expect((screen.getByRole("button", { name: "Add Josh Allen" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("on 409 keeps the cache and requests a reload of the latest revision", async () => {
    fetchMock.mockImplementation((url: string) => url.includes("/player-candidates") ? json(candidates) : json({ error: "stale" }, 409));
    const { client, onStale, onAdded } = setup();
    await search();
    fireEvent.click(screen.getByText(/ID c1/).closest("button")!);
    fireEvent.click(screen.getByRole("button", { name: "Add Josh Allen" }));
    expect(await screen.findByText(/changed since this loaded/)).toBeTruthy();
    expect(onStale).toHaveBeenCalled();
    expect(onAdded).not.toHaveBeenCalled();
    expect(client.getQueryData(["/api/rankings/sets/s1"])).toBeUndefined();
  });
});
