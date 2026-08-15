// Quick Pick component tests — keyboard-first opponent pick entry.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QuickPickPanel } from "./QuickPickPanel";
import { createDraft, draftPlayer } from "@/lib/draft/engine";
import { MOCK_PLAYERS } from "@/lib/draft/mockPlayers";
import { leagueFormSchema, defaultLeague, type League } from "@/lib/league";
import type { Draft } from "@/lib/draft/models";

const league: League = leagueFormSchema.parse({
  ...defaultLeague,
  name: "QP Test",
  size: 10,
});

/** Fresh draft with the USER on slot 1. Pick 1.01 is therefore the user's,
 *  so by default the user is on the clock. Use `advance` to move off it. */
function makeDraft(): Draft {
  return createDraft(league, MOCK_PLAYERS, { userDraftSlot: 1 });
}

/** Draft one player (first available) so the clock moves to team 2. */
function afterFirstPick(): Draft {
  const d = makeDraft();
  return draftPlayer(d, d.availablePlayers[0].playerId);
}

beforeEach(() => cleanup());
afterEach(() => cleanup());

describe("QuickPickPanel", () => {
  it("opens the popover from the trigger and shows the clock", () => {
    render(<QuickPickPanel draft={afterFirstPick()} onDraftPlayer={() => {}} />);
    fireEvent.click(screen.getByTestId("quick-pick-trigger"));
    expect(screen.getByTestId("quick-pick-panel")).toBeTruthy();
    // Team 1 already picked; now on the clock is an opponent, pick 1.02.
    expect(screen.getByTestId("quick-pick-clock").textContent).toContain("Pick 1.02");
  });

  it("searches available players and renders name/pos/team/ADP", () => {
    render(<QuickPickPanel draft={afterFirstPick()} onDraftPlayer={() => {}} />);
    fireEvent.click(screen.getByTestId("quick-pick-trigger"));
    const input = screen.getByTestId("quick-pick-input");
    fireEvent.change(input, { target: { value: "bijan" } });
    const results = screen.getByTestId("quick-pick-results");
    expect(results.textContent).toContain("Bijan Robinson");
    expect(results.textContent).toContain("RB");
    expect(results.textContent).toContain("ATL");
    expect(results.textContent).toContain("ADP");
  });

  it("Enter applies the highlighted pick, clears input, keeps focus", () => {
    const onDraftPlayer = vi.fn();
    render(<QuickPickPanel draft={afterFirstPick()} onDraftPlayer={onDraftPlayer} />);
    fireEvent.click(screen.getByTestId("quick-pick-trigger"));
    const input = screen.getByTestId("quick-pick-input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "bijan" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onDraftPlayer).toHaveBeenCalledTimes(1);
    expect(onDraftPlayer).toHaveBeenCalledWith("p002"); // Bijan Robinson
    expect(input.value).toBe("");
    expect(document.activeElement).toBe(input);
  });

  it("supports consecutive picks without touching the mouse", () => {
    const onDraftPlayer = vi.fn();
    render(<QuickPickPanel draft={afterFirstPick()} onDraftPlayer={onDraftPlayer} />);
    fireEvent.click(screen.getByTestId("quick-pick-trigger"));
    const input = screen.getByTestId("quick-pick-input") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "bijan" } });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.change(input, { target: { value: "chase" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onDraftPlayer).toHaveBeenCalledTimes(2);
    expect(input.value).toBe("");
    expect(document.activeElement).toBe(input);
  });

  it("arrow keys move the highlight before Enter", () => {
    const onDraftPlayer = vi.fn();
    render(<QuickPickPanel draft={afterFirstPick()} onDraftPlayer={onDraftPlayer} />);
    fireEvent.click(screen.getByTestId("quick-pick-trigger"));
    const input = screen.getByTestId("quick-pick-input");
    // "chase" matches multiple players; move down then pick.
    fireEvent.change(input, { target: { value: "chase" } });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onDraftPlayer).toHaveBeenCalledTimes(1);
  });

  it("already-drafted players are not selectable and show the pick label", () => {
    const onDraftPlayer = vi.fn();
    // Draft the #1 overall player, then start on team 2's clock. Its name is
    // now searched exactly → non-selectable "Already drafted at R.PP".
    const d = makeDraft();
    const firstPlayer = d.availablePlayers[0];
    const after = draftPlayer(d, firstPlayer.playerId);

    render(<QuickPickPanel draft={after} onDraftPlayer={onDraftPlayer} />);
    fireEvent.click(screen.getByTestId("quick-pick-trigger"));
    const input = screen.getByTestId("quick-pick-input");
    fireEvent.change(input, { target: { value: firstPlayer.name } });

    const drafted = screen.getByTestId(`quick-pick-drafted-${firstPlayer.playerId}`);
    expect(drafted.textContent).toContain("Already drafted at 1.01");
    expect(drafted.getAttribute("aria-disabled")).toBe("true");
    // No selectable result row for the drafted player.
    expect(screen.queryByTestId(`quick-pick-result-${firstPlayer.playerId}`)).toBeNull();
    // Enter does nothing (no available result highlighted).
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onDraftPlayer).not.toHaveBeenCalled();
  });

  it("shows a disabled already-drafted row for an INITIALS match (CMC) after McCaffrey is drafted", () => {
    const onDraftPlayer = vi.fn();
    // Christian McCaffrey is p006. Draft him, then search "CMC".
    let d = makeDraft();
    // Advance off the user's clock without drafting McCaffrey (draft the
    // top ADP player first), then draft McCaffrey specifically.
    d = draftPlayer(d, "p006"); // Christian McCaffrey
    render(<QuickPickPanel draft={d} onDraftPlayer={onDraftPlayer} />);
    fireEvent.click(screen.getByTestId("quick-pick-trigger"));
    fireEvent.change(screen.getByTestId("quick-pick-input"), {
      target: { value: "CMC" },
    });
    const row = screen.getByTestId("quick-pick-drafted-p006");
    expect(row.textContent).toContain("Christian McCaffrey");
    expect(row.textContent).toContain("Already drafted at");
    expect(row.getAttribute("aria-disabled")).toBe("true");
    // It's not rendered as a selectable available row.
    expect(screen.queryByTestId("quick-pick-result-p006")).toBeNull();
  });

  it("shows a disabled already-drafted row for a PARTIAL-name match", () => {
    const onDraftPlayer = vi.fn();
    let d = makeDraft();
    d = draftPlayer(d, "p002"); // Bijan Robinson
    render(<QuickPickPanel draft={d} onDraftPlayer={onDraftPlayer} />);
    fireEvent.click(screen.getByTestId("quick-pick-trigger"));
    fireEvent.change(screen.getByTestId("quick-pick-input"), {
      target: { value: "bija" }, // partial
    });
    const row = screen.getByTestId("quick-pick-drafted-p002");
    expect(row.textContent).toContain("Bijan Robinson");
    expect(row.getAttribute("aria-disabled")).toBe("true");
  });

  it("restores focus to the trigger when closed via Escape", () => {
    render(<QuickPickPanel draft={afterFirstPick()} onDraftPlayer={() => {}} />);
    const trigger = screen.getByTestId("quick-pick-trigger");
    fireEvent.click(trigger);
    const input = screen.getByTestId("quick-pick-input");
    // Empty query → Escape closes and returns focus to the trigger.
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByTestId("quick-pick-panel")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("blocks entry and shows 'You're on the clock' on the user's pick", () => {
    // Default: user on slot 1 → on the clock at 1.01.
    render(<QuickPickPanel draft={makeDraft()} onDraftPlayer={() => {}} />);
    fireEvent.click(screen.getByTestId("quick-pick-trigger"));
    expect(screen.getByTestId("quick-pick-your-turn").textContent).toContain(
      "You're on the clock",
    );
    // No search input rendered while it's the user's turn.
    expect(screen.queryByTestId("quick-pick-input")).toBeNull();
  });

  it("Escape clears the query, then closes the panel", () => {
    render(<QuickPickPanel draft={afterFirstPick()} onDraftPlayer={() => {}} />);
    fireEvent.click(screen.getByTestId("quick-pick-trigger"));
    const input = screen.getByTestId("quick-pick-input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "bijan" } });
    fireEvent.keyDown(input, { key: "Escape" }); // clears query
    expect((screen.getByTestId("quick-pick-input") as HTMLInputElement).value).toBe("");
    fireEvent.keyDown(screen.getByTestId("quick-pick-input"), { key: "Escape" }); // closes
    expect(screen.queryByTestId("quick-pick-panel")).toBeNull();
  });

  it("close button dismisses the panel", () => {
    render(<QuickPickPanel draft={afterFirstPick()} onDraftPlayer={() => {}} />);
    fireEvent.click(screen.getByTestId("quick-pick-trigger"));
    fireEvent.click(screen.getByTestId("quick-pick-close"));
    expect(screen.queryByTestId("quick-pick-panel")).toBeNull();
  });

  it("styles the trigger prominently when connected to ESPN", () => {
    render(
      <QuickPickPanel
        draft={afterFirstPick()}
        onDraftPlayer={() => {}}
        liveProviderId="espn"
      />,
    );
    const trigger = screen.getByTestId("quick-pick-trigger");
    // ESPN adds a highlight shadow class (primary/prominent styling).
    expect(trigger.className).toContain("shadow-");
  });
});
