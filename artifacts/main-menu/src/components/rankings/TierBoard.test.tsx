import React from "react";
import { createEvent, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup } from "@testing-library/react";
import { TierBoard } from "./TierBoard";

vi.mock("./PlayerHeadshot", () => ({
  PlayerHeadshot: () => <div />,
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

  it("uses the row drop coordinates, not stale dragover state, and saves", () => {
    const { order, save } = setup();
    const source = document.querySelector('[data-player-id="u"]')!;
    const target = document.querySelector('[data-player-id="b"]')!;
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue({
      top: 100, bottom: 140, height: 40, left: 0, right: 200, width: 200, x: 0, y: 100,
      toJSON: () => ({}),
    });
    const dataTransfer = transfer();

    fireEvent.dragStart(source, { dataTransfer });
    fireEvent(target, Object.assign(createEvent.dragOver(target, { dataTransfer }), { clientY: 105 }));
    fireEvent(target, Object.assign(createEvent.drop(target, { dataTransfer }), { clientY: 139 }));

    expect(order.moveTier).toHaveBeenCalledWith(["u", "b", "c"], "u", "a", "b", true);
    expect(save).toHaveBeenCalledOnce();
  });

  it("drops a tier boundary on the requested player edge and saves", () => {
    const { order, save } = setup();
    const handle = screen.getByRole("button", { name: "Drag tier S" });
    const target = document.querySelector('[data-player-id="b"]')!;
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue({
      top: 100, bottom: 140, height: 40, left: 0, right: 200, width: 200, x: 0, y: 100,
      toJSON: () => ({}),
    });
    const dataTransfer = transfer();

    fireEvent.dragStart(handle, { dataTransfer });
    fireEvent.drop(target, { dataTransfer, clientY: 105 });

    expect(order.moveBoundary).toHaveBeenCalledWith("s", "b");
    expect(save).toHaveBeenCalledOnce();
  });
});