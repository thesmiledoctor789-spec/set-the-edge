import React from "react";
import { createEvent, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup } from "@testing-library/react";
import { TierBoard } from "./TierBoard";

vi.mock("./PlayerHeadshot", () => ({
  PlayerHeadshot: ({ canonicalPlayerId }: { canonicalPlayerId: string }) => <span data-testid={`headshot-${canonicalPlayerId}`} />,
  getInitials: (name: string) => name.slice(0, 2),
}));

const entry = (id: string, tierId: string | null, name = id) => ({
  canonicalPlayerId: id,
  rank: 1,
  playerName: name,
  position: "RB",
  team: "BUF",
  marketRank: null,
  marketValue: 10,
  tierId,
  note: null,
  valueStatus: "PROVIDER_VALUE",
});

function transfer() {
  const data = new Map<string, string>();
  return {
    effectAllowed: "",
    dropEffect: "",
    setData: vi.fn((type: string, value: string) => data.set(type, value)),
    getData: vi.fn((type: string) => data.get(type) ?? ""),
  };
}

function setup() {
  const save = vi.fn();
  const entries = [
    entry("u", null, "Unassigned Player"),
    entry("b", "a", "Gibbs"),
    entry("c", "a", "Brown"),
  ];
  const order = {
    tiers: [{ id: "s", name: "S" }, { id: "a", name: "A" }],
    entries,
    pending: false,
    conflict: false,
    moveTier: vi.fn((...args: unknown[]) => save("player", ...args)),
    moveBoundary: vi.fn((...args: unknown[]) => save("boundary", ...args)),
    shiftBoundary: vi.fn(),
    manageTier: vi.fn(),
    generateTiers: vi.fn(),
  };
  render(<TierBoard order={order as any} displayEntries={entries as any} compareMode={false} posRanks={{}} />);
  return { order, save };
}

afterEach(cleanup);

describe("TierBoard native drops", () => {
  it("drops an unassigned player into a compact empty tier and saves", () => {
    const { order, save } = setup();
    const source = document.querySelector('[data-player-id="u"]')!;
    const emptyTier = document.querySelector('[data-empty-tier-id="s"]')!;
    const dataTransfer = transfer();

    fireEvent.dragStart(source, { dataTransfer });
    fireEvent.dragOver(emptyTier, { dataTransfer, clientY: 10 });
    fireEvent.drop(emptyTier, { dataTransfer, clientY: 10 });

    expect(order.moveTier).toHaveBeenCalledWith(["u", "b", "c"], "u", "s", null, false);
    expect(save).toHaveBeenCalledOnce();
  });

  it("uses the row drop coordinates horizontally for players and saves", () => {
    const { order, save } = setup();
    const source = document.querySelector('[data-player-id="u"]')!;
    const target = document.querySelector('[data-player-id="b"]')!;
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue({
      top: 100, bottom: 140, height: 40, left: 100, right: 300, width: 200, x: 100, y: 100,
      toJSON: () => ({}),
    });
    const dataTransfer = transfer();

    fireEvent.dragStart(source, { dataTransfer });
    fireEvent(target, Object.assign(createEvent.dragOver(target, { dataTransfer }), { clientX: 105 }));
    fireEvent(target, Object.assign(createEvent.drop(target, { dataTransfer }), { clientX: 250 }));

    expect(order.moveTier).toHaveBeenCalledWith(["u", "b", "c"], "u", "a", "b", true);
    expect(save).toHaveBeenCalledOnce();
  });

  it("drops a tier boundary on the requested player edge and saves", () => {
    const { order, save } = setup();
    const handle = screen.getByRole("button", { name: "Drag tier S" });
    const target = document.querySelector('[data-player-id="b"]')!;
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue({
      top: 100, bottom: 140, height: 40, left: 100, right: 300, width: 200, x: 100, y: 100,
      toJSON: () => ({}),
    });
    const dataTransfer = transfer();

    fireEvent.dragStart(handle, { dataTransfer });
    fireEvent.drop(target, { dataTransfer, clientX: 105 }); // clientX < mid -> before

    expect(order.moveBoundary).toHaveBeenCalledWith("s", "b"); // b is the target, meaning before b
    expect(save).toHaveBeenCalledOnce();
  });
});

describe("TierBoard generate action", () => {
  it("calls order.generateTiers when clicked and confirmed", () => {
    const { order } = setup();
    order.generateTiers = vi.fn();

    vi.spyOn(window, "confirm").mockReturnValue(true);
    const btn = screen.getByRole("button", { name: "Generate Tier List" });
    fireEvent.click(btn);

    expect(window.confirm).toHaveBeenCalled();
    expect(order.generateTiers).toHaveBeenCalledOnce();
  });

  it("does not call order.generateTiers if confirmation is cancelled", () => {
    const { order } = setup();
    order.generateTiers = vi.fn();

    vi.spyOn(window, "confirm").mockReturnValue(false);
    const btn = screen.getByRole("button", { name: "Generate Tier List" });
    fireEvent.click(btn);

    expect(window.confirm).toHaveBeenCalled();
    expect(order.generateTiers).not.toHaveBeenCalled();
  });

  it("disables the button if no tiers exist", () => {
    const order = {
      tiers: [],
      entries: [entry("u", null, "Unassigned")],
      pending: false,
      conflict: false,
    };
    render(<TierBoard order={order as any} displayEntries={order.entries as any} compareMode={false} posRanks={{}} />);
    const btn = screen.getByRole("button", { name: "Generate Tier List" });
    expect((btn as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("TierBoard player details integration", () => {
  it("passes the canonical player ID when the player name or headshot is clicked", () => {
    const onOpenPlayer = vi.fn();
    const entries = [entry("canonical-gibbs", "a", "Gibbs")];
    const order = {
      tiers: [{ id: "a", name: "A" }],
      entries,
      pending: false,
      conflict: false,
    };
    const { container } = render(
      <TierBoard
        order={order as any}
        displayEntries={entries as any}
        compareMode={false}
        posRanks={{ "canonical-gibbs": "RB1" }}
        onOpenPlayer={onOpenPlayer}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Gibbs" }));
    fireEvent.click(screen.getByTestId("headshot-canonical-gibbs"));
    expect(onOpenPlayer).toHaveBeenNthCalledWith(1, "canonical-gibbs");
    expect(onOpenPlayer).toHaveBeenNthCalledWith(2, "canonical-gibbs");
    expect(container.querySelector("button button")).toBeNull();
  });
});