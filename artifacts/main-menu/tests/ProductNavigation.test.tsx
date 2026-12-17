import React from "react";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { describe, expect, it, afterEach } from "vitest";
import { ProductNavigation } from "@workspace/brand";

describe("ProductNavigation", () => {
  it("adds Rankings without changing existing destinations", () => {
    render(<ProductNavigation activeProduct="rankings" />);
    for (const [name, href] of [
      ["Home", "/"], ["League Hub", "/leagues"], ["Rankings", "/rankings"],
      ["Redraft Assistant", "/redraft/"], ["Best Ball Assistant", "/best-ball/"],
      ["Analysis", "/record-predictor/"],
    ]) {
      expect(screen.getByRole("link", { name, exact: true }).getAttribute("href")).toBe(href);
    }
    expect(screen.getByRole("link", { name: "Rankings" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("link", { name: "Home" }).getAttribute("aria-current")).toBeNull();
  });
  afterEach(() => {
    cleanup();
  });

  it("links to the other suite tools, opening Sims in a new tab while it lives on its own site", () => {
    render(<ProductNavigation />);
    const sims = screen.getByRole("link", { name: "Sims", exact: true });
    expect(sims.getAttribute("href")).toBe("https://sundayledger.net/");
    expect(sims.getAttribute("target")).toBe("_blank");
    expect(sims.getAttribute("rel")).toBe("noopener noreferrer");
    const didItHit = screen.getByRole("link", { name: "Did It Hit?", exact: true });
    expect(didItHit.getAttribute("href")).toBe("/did-it-hit/");
    expect(didItHit.getAttribute("target")).toBeNull();
  });

  it("renders correctly and manages dropdown accessibility", async () => {
    render(<ProductNavigation />);

    const trigger = screen.getByRole("button", { name: /draft tools/i });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");

    // Click opens dropdown
    fireEvent.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");

    const menu = screen.getByRole("link", { name: /redraft assistant/i }).closest("div");
    expect(menu?.getAttribute("id")).toBe(trigger.getAttribute("aria-controls"));
    
    // Links are tabbable when open
    expect(screen.getByRole("link", { name: /redraft assistant/i }).getAttribute("tabIndex")).toBe("0");

    // Escape closes dropdown and returns focus
    fireEvent.keyDown(trigger, { key: "Escape" });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByRole("link", { name: /redraft assistant/i }).getAttribute("tabIndex")).toBe("-1");
    // The collapsed state is owned by the component, so focus returning to the
    // trigger must not leave the submenu exposed.
    trigger.focus();
    expect(document.activeElement).toBe(trigger);
    expect(menu?.parentElement?.getAttribute("data-state")).toBe("closed");
  });
  
  it("opens on pointer hover and closes when the pointer leaves", () => {
    render(<ProductNavigation />);

    const trigger = screen.getByRole("button", { name: /draft tools/i });
    const group = trigger.parentElement as HTMLElement;

    fireEvent.mouseEnter(group);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(group.getAttribute("data-state")).toBe("open");

    fireEvent.mouseLeave(group);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(group.getAttribute("data-state")).toBe("closed");
  });

  it("keeps the menu open when clicking a trigger opened by pointer entry", () => {
    render(<ProductNavigation />);

    const trigger = screen.getByRole("button", { name: /draft tools/i });
    const group = trigger.parentElement as HTMLElement;

    // Browsers dispatch mouseenter before a pointer click. The click must not
    // toggle the just-opened menu closed.
    fireEvent.mouseEnter(group);
    fireEvent.click(trigger, { detail: 1 });

    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(group.getAttribute("data-state")).toBe("open");

    // A second pointer click is a normal toggle and closes the menu.
    fireEvent.click(trigger, { detail: 1 });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(group.getAttribute("data-state")).toBe("closed");
  });

  it("keeps keyboard activation as a normal toggle", () => {
    render(<ProductNavigation />);

    const trigger = screen.getByRole("button", { name: /draft tools/i });

    fireEvent.click(trigger, { detail: 0 });
    expect(trigger.getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(trigger, { detail: 0 });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
  });

  it("stops propagation on keydown", () => {
    let parentKeyDown = false;
    render(
      <div onKeyDown={() => { parentKeyDown = true; }}>
        <ProductNavigation />
      </div>
    );
    
    const trigger = screen.getByRole("button", { name: /draft tools/i });
    fireEvent.keyDown(trigger, { key: "Enter" });
    
    // Should stop propagation and not reach parent
    expect(parentKeyDown).toBe(false);
  });
});

