import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import type { RankingSetEntry } from "@workspace/api-client-react";
import { computePositionalRanks, sortEntries } from "../../ranking-presentation";
import { PlayerHeadshotProvider } from "../../player-headshots";
import {
  buildRankingExport, buildExportText, buildExportCsv, csvCell, exportFileBase, type BuildExportInput,
} from "../ranking-export";
import { layoutPages, renderRankingImages, listColumns, MAX_PAGE_H, IMG_W } from "../ranking-export-image";
import { RankingsExportMenu } from "../RankingsExportMenu";

const e = (id: string, name: string, pos: string, team: string, tierId: string | null, marketRank: number | null, marketValue = 55.5): RankingSetEntry =>
  ({ canonicalPlayerId: id, rank: 0, tierId, note: null, playerName: name, position: pos, team, marketRank, marketValue, valueStatus: "OK" } as unknown as RankingSetEntry);

const canonical = [
  e("uuid-gibbs", "Jahmyr Gibbs", "RB", "DET", "t-s", 2),
  e("uuid-bijan", "Bijan Robinson", "RB", "ATL", "t-s", 1),
  e("uuid-chase", "Ja'Marr Chase", "WR", "CIN", "t-a", 3),
  e("uuid-achane", "De'Von Achane", "RB", "MIA", "t-a", null),
  e("uuid-evil", "=HYPERLINK(\"x\")", "TE", "@SEA", null, 9),
].map((x, i) => ({ ...x, rank: i + 1 }));
const tiers = [{ id: "t-a", name: "Elite Plus" }, { id: "t-s", name: "Custom S" }, { id: "t-empty", name: "Ghost" }];
const posRanks = computePositionalRanks(canonical);
const set = { name: "My Draft Board", season: 2026, mode: "DRAFT", scoringFormat: "PPR", week: null };

const input = (over: Partial<BuildExportInput> = {}): BuildExportInput => ({
  set, canonicalEntries: canonical, currentEntries: canonical, tiers, posRanks,
  scope: "full", lens: "my", view: "list", compareMode: false, positionFilter: "ALL", search: "", ...over,
});
const rbView = canonical.filter(x => x.position === "RB");
const snapshot = JSON.stringify({ canonical, tiers });

function mockCanvas() {
  const texts: string[] = [];
  const sizes: { w: number; h: number }[] = [];
  const drawn: unknown[] = [];
  const ctx = new Proxy({} as Record<string, unknown>, {
    get(target, prop) {
      if (prop === "fillText") return (t: string) => texts.push(t);
      if (prop === "measureText") return (t: string) => ({ width: t.length * (Number(/(\d+)px/.exec(String(target.font ?? ""))?.[1] ?? 16)) * 0.55 });
      if (prop === "drawImage") return (img: unknown) => drawn.push(img);
      if (prop in target) return target[prop as string];
      return () => {};
    },
    set(target, prop, value) { target[prop as string] = value; return true; },
  });
  const createCanvas = (w: number, h: number) => {
    sizes.push({ w, h });
    return { width: w, height: h, getContext: () => ctx, toBlob: (cb: (b: Blob) => void) => cb(new Blob(["png"])) } as unknown as HTMLCanvasElement;
  };
  return { texts, sizes, drawn, createCanvas };
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("export data model", () => {
  it("full-ranking export ignores filters and search by default", () => {
    const exp = buildRankingExport(input({ currentEntries: rbView, positionFilter: "RB", search: "gib" }));
    expect(exp.rows.map(r => r.playerName)).toHaveLength(5);
    expect(exp.filterNote).toBeNull();
    expect(exp.statusLabel).toBe("Working rankings");
  });

  it("current-view export respects position filter and search, keeping canonical ranks and posRanks", () => {
    const exp = buildRankingExport(input({ scope: "current", currentEntries: rbView, positionFilter: "RB" }));
    expect(exp.rows.map(r => [r.rank, r.playerName, r.posRank])).toEqual([[1, "Jahmyr Gibbs", "RB1"], [2, "Bijan Robinson", "RB2"], [4, "De'Von Achane", "RB3"]]);
    expect(exp.title).toBe("2026 PPR RB Rankings");
    const searched = buildRankingExport(input({ scope: "current", currentEntries: [canonical[2]], search: "chase" }));
    expect(searched.rows.map(r => r.playerName)).toEqual(["Ja'Marr Chase"]);
    expect(searched.filterNote).toContain('search "chase"');
  });

  it("compare OFF forces My Rankings even if market was chosen", () => {
    const exp = buildRankingExport(input({ lens: "market", compareMode: false }));
    expect(exp.lens).toBe("my");
    expect(exp.rows[0].playerName).toBe("Jahmyr Gibbs");
    expect(buildExportCsv(exp).split("\r\n")[0]).not.toContain("Difference");
  });

  it("compare ON: market lens orders by existing sortEntries and keeps null market ranks missing", () => {
    const exp = buildRankingExport(input({ lens: "market", compareMode: true }));
    expect(exp.rows.map(r => r.playerName)).toEqual(sortEntries(canonical, "market", true).map(x => x.playerName));
    const achane = exp.rows.find(r => r.playerName === "De'Von Achane")!;
    expect(achane.marketRank).toBeNull();
    expect(buildExportText(exp)).toContain("- De'Von Achane - MIA (no market rank)");
  });

  it("comparison lens includes my rank, market rank and difference", () => {
    const exp = buildRankingExport(input({ lens: "comparison", compareMode: true }));
    const text = buildExportText(exp);
    expect(text).toContain("1. Jahmyr Gibbs - DET · Market 2 (+1)");
    expect(text).toContain("2. Bijan Robinson - ATL · Market 1 (-1)");
    expect(text).toContain("4. De'Von Achane - MIA · Market -");
    const csv = buildExportCsv(exp).split("\r\n");
    expect(csv[0]).toContain('"Difference"');
    expect(csv[4]).toMatch(/,$/); // null market rank + difference stay empty
  });

  it("tier export preserves custom tier order and names, empty tiers and Unassigned", () => {
    const exp = buildRankingExport(input({ view: "tiers" }));
    expect(exp.groups!.map(g => g.name)).toEqual(["Elite Plus", "Custom S", "Ghost", "Unassigned"]);
    expect(exp.groups![1].rows.map(r => r.playerName)).toEqual(["Jahmyr Gibbs", "Bijan Robinson"]);
    const text = buildExportText(exp);
    expect(text.indexOf("Elite Plus")).toBeLessThan(text.indexOf("Custom S"));
    expect(text).toContain("Ghost\n(empty tier)");
    expect(text).toContain("Custom S\nJahmyr Gibbs - DET\nBijan Robinson - ATL");
  });

  it("CSV escapes formula injection and quotes; omits IDs and dollar values", () => {
    const csv = buildExportCsv(buildRankingExport(input()));
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain(`"'@SEA"`);
    expect(csv).not.toMatch(/uuid-|t-s|55\.5|\$/);
    expect(csvCell(-3)).toBe("-3");
    expect(csvCell('a"b')).toBe('"a""b"');
  });

  it("text and filenames never leak IDs or values and mark working rankings", () => {
    const exp = buildRankingExport(input({ view: "tiers", lens: "comparison", compareMode: true }));
    const text = buildExportText(exp);
    expect(text).toContain("Working rankings (not a published snapshot)");
    expect(text).not.toMatch(/uuid-|55\.5|\$|published history/i);
    expect(exportFileBase(exp)).not.toContain("uuid");
  });

  it("uses existing entry.rank without recalculating (sparse ranks)", () => {
    const sparse = canonical.map((x, i) => ({ ...x, rank: [3, 7, 10, 42, 99][i] }));
    const exp = buildRankingExport(input({ canonicalEntries: sparse, currentEntries: sparse, lens: "comparison", compareMode: true }));
    expect(exp.rows.map(r => r.rank)).toEqual([3, 7, 10, 42, 99]);
    expect(exp.rows[0].difference).toBe(2 - 3);
    expect(buildExportText(exp)).toContain("42. De'Von Achane");
    expect(buildExportCsv(exp).split("\r\n")[1].startsWith("3,")).toBe(true);
    const cur = buildRankingExport(input({ canonicalEntries: sparse, currentEntries: [sparse[3]], scope: "current" }));
    expect(cur.rows.map(r => r.rank)).toEqual([42]);
  });

  it("always includes Unassigned like TierBoard, even when empty or filtered away", () => {
    const assigned = canonical.map(x => ({ ...x, tierId: x.tierId ?? "t-a" }));
    const exp = buildRankingExport(input({ canonicalEntries: assigned, currentEntries: assigned, view: "tiers" }));
    expect(exp.groups!.at(-1)).toMatchObject({ name: "Unassigned", rows: [], total: 0 });
    const filtered = buildRankingExport(input({ view: "tiers", scope: "current", currentEntries: rbView, positionFilter: "RB" }));
    expect(filtered.groups!.at(-1)).toMatchObject({ name: "Unassigned", rows: [], total: 1 });
    expect(buildExportText(filtered)).toContain("Unassigned\n(no matching players)");
  });

  it("building exports never mutates ranking data", () => {
    buildRankingExport(input({ view: "tiers", lens: "market", compareMode: true }));
    buildExportCsv(buildRankingExport(input({ lens: "comparison", compareMode: true })));
    expect(JSON.stringify({ canonical, tiers })).toBe(snapshot);
  });
});

describe("PNG renderer", () => {
  it("list PNG draws brand, working label, ranks and initials for missing headshots", async () => {
    const m = mockCanvas();
    const img = {} as CanvasImageSource;
    const res = await renderRankingImages(buildRankingExport(input()), id => (id === "uuid-gibbs" ? "https://a.espncdn.com/g.png" : null), { createCanvas: m.createCanvas, loadImage: async () => img });
    expect(res.blobs).toHaveLength(1);
    expect(res.missingHeadshots).toBe(4);
    expect(m.texts).toEqual(expect.arrayContaining(["SetThe", "Edge", "WORKING RANKINGS", "Jahmyr Gibbs", "BR", "JC"]));
    expect(m.drawn).toContain(img);
    expect(m.texts.join("|")).not.toMatch(/uuid-|55\.5|\$/);
  });

  it("only requests URLs returned by the existing resolver", async () => {
    const m = mockCanvas();
    const load = vi.fn(async () => null);
    await renderRankingImages(buildRankingExport(input()), () => null, { createCanvas: m.createCanvas, loadImage: load });
    expect(load).not.toHaveBeenCalled();
  });

  it("finishes within one shared image budget, retaining loaded images and using initials for the rest", async () => {
    vi.useFakeTimers();
    try {
      const many = Array.from({ length: 216 }, (_, i) => ({ ...e(`p${i}`, `Player ${i}`, "WR", "NYJ", null, i + 1), rank: i + 1 }));
      const exp = buildRankingExport(input({ canonicalEntries: many, currentEntries: many, posRanks: computePositionalRanks(many) }));
      const m = mockCanvas();
      const loaded = {} as CanvasImageSource;
      const loadImage = vi.fn((url: string) => url.endsWith("/p0")
        ? Promise.resolve(loaded)
        : new Promise<CanvasImageSource>(() => {}));
      const pending = renderRankingImages(exp, id => `https://example.com/${id}`, {
        createCanvas: m.createCanvas, loadImage, logoUrl: "https://example.com/logo",
      });
      await vi.advanceTimersByTimeAsync(9_999);
      expect(vi.getTimerCount()).toBe(1);
      await vi.advanceTimersByTimeAsync(1);
      const result = await pending;
      expect(result.blobs.length).toBeGreaterThan(1);
      expect(result.missingHeadshots).toBe(215);
      expect(m.drawn).toContain(loaded);
      expect(m.texts).toContain("P1");
      expect(loadImage).toHaveBeenCalledWith("https://example.com/logo", expect.any(AbortSignal));
      expect(loadImage.mock.calls.length).toBeLessThanOrEqual(10); // eight headshot workers + logo; no later batches
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("tier PNG draws tiers in configured order with custom names", async () => {
    const m = mockCanvas();
    await renderRankingImages(buildRankingExport(input({ view: "tiers" })), () => null, { createCanvas: m.createCanvas });
    const order = ["Elite Plus", "Custom S", "Ghost", "Unassigned"].map(n => m.texts.indexOf(n));
    expect(order.every((v, i) => v >= 0 && (i === 0 || v > order[i - 1]))).toBe(true);
    expect(m.texts).toContain("Empty tier");
  });

  it("keeps full player names and long custom tier names readable (wrapped, not ellipsized)", async () => {
    const long = [
      { ...e("p1", "Marvin Harrison Jr.", "WR", "ARI", "t1", 5), rank: 1 },
      { ...e("p2", "Amon-Ra St. Brown", "WR", "DET", "t1", 4), rank: 2 },
      { ...e("p3", "Christian McCaffrey", "RB", "SF", "t1", 3), rank: 3 },
    ];
    const t = [{ id: "t1", name: "Late Round Dart Throws Tier" }];
    const m = mockCanvas();
    await renderRankingImages(buildRankingExport(input({ canonicalEntries: long, currentEntries: long, tiers: t, posRanks: computePositionalRanks(long), view: "tiers" })), () => null, { createCanvas: m.createCanvas });
    const all = m.texts.join(" ");
    for (const n of ["Marvin Harrison Jr.", "Amon-Ra St. Brown", "Christian McCaffrey"]) expect(all.replace(/\s+/g, " ")).toContain(n);
    for (const w of ["Late", "Round", "Dart", "Throws", "Tier"]) expect(all).toContain(w);
    expect(m.texts.some(x => x.includes("…"))).toBe(false);
  });

  it("tier comparison PNG labels My Rank, Market Rank and Difference", async () => {
    const m = mockCanvas();
    await renderRankingImages(buildRankingExport(input({ view: "tiers", lens: "comparison", compareMode: true })), () => null, { createCanvas: m.createCanvas });
    expect(m.texts).toContain("My 1  ·  Mkt 2  ·  Diff +1");
    expect(m.texts).toContain("My 4  ·  Mkt -  ·  Diff -");
  });

  it("list comparison columns are labelled and well separated", async () => {
    const c = listColumns("comparison");
    const xs = [c.team, c.pos, c.market!, c.diff!];
    xs.slice(1).forEach((x, i) => expect(x - xs[i]).toBeGreaterThanOrEqual(80));
    const m = mockCanvas();
    await renderRankingImages(buildRankingExport(input({ lens: "comparison", compareMode: true })), () => null, { createCanvas: m.createCanvas });
    expect(m.texts).toEqual(expect.arrayContaining(["MY RANK", "TEAM", "POS", "MARKET", "DIFF", "+1", "-1"]));
  });

  it("text and CSV agree on order and ranks for each lens", () => {
    for (const lens of ["my", "market", "comparison"] as const) {
      const exp = buildRankingExport(input({ lens, compareMode: true }));
      const csvNames = buildExportCsv(exp).trim().split("\r\n").slice(1).map(l => l.split(",")[1].replace(/"/g, ""));
      const text = buildExportText(exp);
      const positions = exp.rows.map(r => text.indexOf(r.playerName));
      expect(positions.every((v, i) => v >= 0 && (i === 0 || v > positions[i - 1]))).toBe(true);
      expect(csvNames.length).toBe(exp.rows.length);
    }
  });

  it("falls back to initials if headshots taint the canvas", async () => {
    let first = true;
    const m = mockCanvas();
    const createCanvas = (w: number, h: number) => {
      const c = m.createCanvas(w, h) as unknown as { toBlob: (cb: (b: Blob) => void) => void };
      if (first) { first = false; c.toBlob = () => { const err = new Error("tainted"); err.name = "SecurityError"; throw err; }; }
      return c as unknown as HTMLCanvasElement;
    };
    const res = await renderRankingImages(buildRankingExport(input()), () => "https://a.espncdn.com/x.png", { createCanvas, loadImage: async () => ({}) as CanvasImageSource });
    expect(res.usedInitialsFallback).toBe(true);
    expect(res.blobs).toHaveLength(1);
  });

  it("splits very long lists into parts within canvas bounds without dropping players", async () => {
    const many = Array.from({ length: 400 }, (_, i) => ({ ...e(`p${i}`, `Player ${i}`, "WR", "NYJ", i < 300 ? "t-s" : null, i + 1), rank: i + 1 }));
    for (const view of ["list", "tiers"] as const) {
      const exp = buildRankingExport(input({ canonicalEntries: many, currentEntries: many, posRanks: computePositionalRanks(many), view }));
      const pages = layoutPages(exp);
      expect(pages.length).toBeGreaterThan(1);
      expect(pages.every(p => p.height <= MAX_PAGE_H && p.height * IMG_W < 16_700_000)).toBe(true);
      const count = pages.reduce((n, p) => n + (p.list?.rows.length ?? 0) + (p.tiers?.reduce((k, s) => k + s.rows.length, 0) ?? 0), 0);
      expect(count).toBe(400);
      const m = mockCanvas();
      await renderRankingImages(exp, () => null, { createCanvas: m.createCanvas });
      expect(m.texts.join("|")).toContain(`Part 1 of ${pages.length}`);
    }
  });
});

describe("RankingsExportMenu", () => {
  const baseProps = {
    set, canonicalEntries: canonical, currentEntries: rbView, tiers, posRanks, view: "list" as const,
    compareMode: false, positionFilter: "RB", search: "", orderDirty: false, orderPending: false, orderConflict: false,
  };
  const open = () => fireEvent.keyDown(screen.getByRole("button", { name: /export/i }), { key: "Enter" });

  it.each([["orderDirty"], ["orderPending"], ["orderConflict"]])("is disabled while %s", key => {
    render(<RankingsExportMenu {...baseProps} {...{ [key]: true }} />);
    expect(screen.getByRole("button", { name: /export/i }).hasAttribute("disabled")).toBe(true);
  });

  it("copies full list by default with no network, publication or mutation", async () => {
    const writeText = vi.fn(async () => {});
    Object.assign(navigator, { clipboard: { writeText } });
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    render(<RankingsExportMenu {...baseProps} />);
    open();
    expect(screen.queryByText("Market")).toBeNull(); // compare OFF hides lens choices
    fireEvent.click(await screen.findByRole("menuitem", { name: /copy as text/i }));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    const text = (writeText.mock.calls[0] as unknown as [string])[0];
    expect(text).toContain("Ja'Marr Chase");
    expect(text).toContain("Working rankings");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(JSON.stringify({ canonical, tiers })).toBe(snapshot);
  });

  it("offers My/Market/Comparison when compare is on and current-view scope", async () => {
    const writeText = vi.fn(async () => {});
    Object.assign(navigator, { clipboard: { writeText } });
    render(<RankingsExportMenu {...baseProps} compareMode />);
    open();
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "Export current view" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Comparison" }));
    expect(screen.getByRole("menuitemradio", { name: "My Rankings" })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: /copy as text/i }));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    const text = (writeText.mock.calls[0] as unknown as [string])[0];
    expect(text).toContain("2026 PPR RB Rankings · vs Market");
    expect(text).not.toContain("Chase");
  });

  it("shows a retryable error when an export fails", async () => {
    const writeText = vi.fn().mockRejectedValueOnce(new Error("Clipboard blocked")).mockResolvedValueOnce(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    render(<RankingsExportMenu {...baseProps} />);
    open();
    fireEvent.click(await screen.findByRole("menuitem", { name: /copy as text/i }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Clipboard blocked");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("downloads PNG and CSV using the headshot provider resolver", async () => {
    const m = mockCanvas();
    const urls: string[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => "blob:x");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { urls.push(this.download); });
    const loadImage = vi.fn(async () => null);
    render(
      <PlayerHeadshotProvider headshots={[{ canonicalPlayerId: "uuid-chase", url: "https://a.espncdn.com/i/headshots/nfl/players/full/4362628.png" }]}>
        <RankingsExportMenu {...baseProps} view="tiers" renderDeps={{ createCanvas: m.createCanvas, loadImage, logoUrl: null }} />
      </PlayerHeadshotProvider>,
    );
    open();
    fireEvent.click(await screen.findByRole("menuitem", { name: /tier list png/i }));
    await waitFor(() => expect(urls.some(u => u.endsWith(".png"))).toBe(true));
    expect(loadImage.mock.calls.length).toBeLessThanOrEqual(1);
    open();
    fireEvent.click(await screen.findByRole("menuitem", { name: /download csv/i }));
    await waitFor(() => expect(urls.some(u => u.endsWith(".csv"))).toBe(true));
    expect(urls.join()).not.toContain("uuid");
  });
});
