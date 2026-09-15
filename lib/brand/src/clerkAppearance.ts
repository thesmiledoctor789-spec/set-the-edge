/**
 * A dependency-free Clerk appearance contract.
 *
 * Clerk's appearance object is intentionally structural, so keeping this
 * export free of Clerk imports lets each host continue selecting its own
 * Clerk theme and route-aware logo options. Hosts can spread this object and
 * override any element/layout key they already customize.
 */
export interface BrandClerkAppearance {
  cssLayerName?: string;
  options?: Record<string, unknown>;
  variables?: Record<string, string>;
  elements?: Record<string, string>;
  [key: string]: unknown;
}

export const clerkAppearance: BrandClerkAppearance = {
  cssLayerName: "clerk",
  variables: {
    colorPrimary: "hsl(45 100% 55%)",
    colorForeground: "hsl(0 0% 96%)",
    colorMutedForeground: "hsl(220 6% 58%)",
    colorDanger: "hsl(0 84% 60%)",
    colorBackground: "hsl(220 6% 7%)",
    colorInput: "hsl(220 6% 17%)",
    colorInputForeground: "hsl(0 0% 96%)",
    colorNeutral: "hsl(220 6% 14%)",
    fontFamily: "'Inter', sans-serif",
    borderRadius: "0.75rem",
  },
  elements: {
    rootBox: "brand-clerk-root",
    cardBox: "brand-clerk-card-box",
    card: "brand-clerk-card",
    footer: "brand-clerk-footer",
    headerTitle: "brand-clerk-title",
    headerSubtitle: "brand-clerk-subtitle",
    socialButtonsBlockButton: "brand-clerk-social-button",
    socialButtonsBlockButtonText: "brand-clerk-social-button-text",
    formFieldLabel: "brand-clerk-field-label",
    formFieldInput: "brand-clerk-input",
    formButtonPrimary: "brand-clerk-primary-button",
    footerAction: "brand-clerk-footer-action",
    footerActionLink: "brand-clerk-link",
    footerActionText: "brand-clerk-footer-action-text",
    dividerText: "brand-clerk-divider-text",
    dividerLine: "brand-clerk-divider-line",
    alert: "brand-clerk-alert",
    alertText: "brand-clerk-alert-text",
    otpCodeFieldInput: "brand-clerk-input",
    identityPreviewEditButton: "brand-clerk-link",
    formFieldSuccessText: "brand-clerk-success",
    logoBox: "brand-clerk-logo-box",
    logoImage: "brand-clerk-logo",
    formFieldRow: "brand-clerk-field-row",
    main: "brand-clerk-main",
  },
};

/**
 * Merge host-specific Clerk options, variables, and elements without
 * accidentally discarding the shared DraftIQu defaults.
 */
export function createClerkAppearance(
  overrides: BrandClerkAppearance = {},
): BrandClerkAppearance {
  const { variables, elements, ...rest } = overrides;
  return {
    ...clerkAppearance,
    ...rest,
    variables: {
      ...clerkAppearance.variables,
      ...variables,
    },
    elements: {
      ...clerkAppearance.elements,
      ...elements,
    },
  };
}

/** Explicit alias for callers that prefer the package-qualified name. */
export const brandClerkAppearance = clerkAppearance;