import type { ReactElement } from "react";
import { describe, expect, it } from "vitest";
import { UpgradePrompt, type UpgradePromptProps } from "./UpgradePrompt";

const contents = (props: UpgradePromptProps) =>
  UpgradePrompt(props).props.children as ReactElement<{
    children: string;
    href?: string;
  }>[];

describe("Premium promotional presentation", () => {
  it("supports neutral product copy while retaining the existing pricing destination", () => {
    const [heading, description, link] = contents({
      variant: "card",
      title: "Get More From Set the Edge",
      description: "Explore the current Premium options.",
      ctaLabel: "Explore Premium",
    });
    expect(heading.props.children).toBe("Get More From Set the Edge");
    expect(description.props.children).toBe("Explore the current Premium options.");
    expect(link.props.children).toBe("Explore Premium");
    expect(link.props.href).toBe("/pricing");
  });

  it("preserves the existing default and feature-lock copy", () => {
    expect(contents({})[0].props.children).toBe("Upgrade to Premium");
    expect(contents({ feature: "PDF Export" })[0].props.children).toBe("PDF Export requires Premium");
  });

  it("supports non-purchasing Premium discovery without changing lock defaults", () => {
    const [, , link] = contents({
      href: "/premium",
      ctaLabel: "Explore Premium",
      title: "Take Set the Edge Further",
    });
    expect(link.props.href).toBe("/premium");
    expect(link.props.children).toBe("Explore Premium");
    expect(contents({ feature: "PDF Export" })[2].props.href).toBe("/pricing");
  });
});