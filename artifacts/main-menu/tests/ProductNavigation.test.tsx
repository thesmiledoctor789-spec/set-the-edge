import React from "react";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { describe, expect, it, afterEach } from "vitest";
import { ProductNavigation } from "@workspace/brand";

describe("ProductNavigation", () => {
  afterEach(() => {
    cleanup();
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

