import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import {
  BrandHeader,
  BrandIdentity,
  createClerkAppearance,
} from "@workspace/brand";

afterEach(() => {
  cleanup();
});

describe("shared brand headers", () => {
  it.each(["marketing", "tool", "application", "compact"] as const)(
    "renders the real %s header and identity variant",
    (variant) => {
      const action = vi.fn();
      const { container } = render(
        <BrandHeader
          variant={variant}
          secondaryContent={
            <a href="/secondary" data-testid="secondary-link">
              Secondary
            </a>
          }
        >
          <BrandIdentity
            variant={variant}
            badge={<span data-testid="beta-slot">Beta</span>}
          />
          <button type="button" onClick={action}>
            Open tool
          </button>
        </BrandHeader>,
      );

      const header = container.querySelector("header");
      const identity = container.querySelector(".brand-identity");
      const mark = container.querySelector("svg.brand-identity__logo");
      const wordmark = container.querySelector(".brand-wordmark");
      const secondaryLink = screen.getByTestId("secondary-link");

      expect(header).not.toBeNull();
      expect(header?.getAttribute("data-brand-variant")).toBe(variant);
      expect(header?.className).toContain(`brand-header--${variant}`);
      expect(identity?.className).toContain(`brand-identity--${variant}`);

      // The identity is the canonical SE mark and SetTheEdge wordmark, rather
      // than a host-provided replacement or a mocked brand component.
      expect(mark).not.toBeNull();
      expect(mark?.getAttribute("viewBox")).toBe("0 0 40 40");
      expect(mark?.getAttribute("aria-hidden")).toBe("true");
      expect(wordmark).not.toBeNull();
      expect(screen.getByText("SetThe")).not.toBeNull();
      expect(screen.getByText("Edge")).not.toBeNull();
      expect(identity?.getAttribute("aria-label")).toBe("Set the Edge");

      expect(screen.getByTestId("beta-slot").textContent).toBe("Beta");
      expect(secondaryLink.getAttribute("href")).toBe("/secondary");

      fireEvent.click(screen.getByRole("button", { name: "Open tool" }));
      expect(action).toHaveBeenCalledTimes(1);
    },
  );
});

describe("shared Clerk appearance", () => {
  it("merges shared defaults while preserving local options and element overrides", () => {
    const localOptions = {
      logoPlacement: "inside",
      logoLinkUrl: "/vegas-value",
      logoImageUrl: "/vegas-value/logo.svg",
    };
    const appearance = createClerkAppearance({
      options: localOptions,
      variables: {
        colorPrimary: "hsl(42 100% 50%)",
      },
      elements: {
        cardBox: "brand-clerk-card-box w-[440px] max-w-full",
        footerActionLink: "vegas-value-link",
      },
    });

    expect(appearance.options).toBe(localOptions);
    expect(appearance.variables?.colorPrimary).toBe("hsl(42 100% 50%)");
    expect(appearance.variables?.fontFamily).toBe("'Inter', sans-serif");
    expect(appearance.elements?.cardBox).toBe(
      "brand-clerk-card-box w-[440px] max-w-full",
    );
    expect(appearance.elements?.footerActionLink).toBe("vegas-value-link");
    expect(appearance.elements?.card).toBe("brand-clerk-card");
    expect(appearance.elements?.formButtonPrimary).toBe(
      "brand-clerk-primary-button",
    );
  });

  it("does not put fixed width or overflow constraints on shared Clerk card CSS", () => {
    const themeCss = readFileSync(
      resolve(process.cwd(), "../../lib/brand/src/theme.css"),
      "utf8",
    );
    const sharedCardRules = (
      themeCss.match(
        /\.brand-clerk-(?:root|card-box|card|footer)\s*(?:,\s*\.brand-clerk-(?:root|card-box|card|footer)\s*)*\{[^}]*\}/g,
      ) ?? []
    ).join("\n");

    expect(sharedCardRules).toContain(".brand-clerk-card-box");
    expect(sharedCardRules).not.toMatch(
      /\b(?:min-width|max-width|width)\s*:\s*[^;]*(?:px|rem|vw|vh)\s*;/,
    );
    expect(sharedCardRules).not.toMatch(
      /\boverflow(?:-x|-y)?\s*:\s*[^;]+\s*;/,
    );
  });
});