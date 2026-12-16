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
    colorPrimary: "hsl(20 73% 45%)",
    colorForeground: "hsl(163 45% 13%)",
    colorMutedForeground: "hsl(160 10% 34%)",
    colorDanger: "hsl(2 70% 44%)",
    colorBackground: "hsl(44 60% 97%)",
    colorInput: "hsl(44 60% 99%)",
    colorInputForeground: "hsl(163 45% 13%)",
    colorNeutral: "hsl(163 45% 13%)",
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
 * accidentally discarding the shared Set the Edge defaults.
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
/**
 * Wording for the sign-in and sign-up forms. Without this, the forms show the
 * application's internal name ("Sign in to set-the-edge").
 */
export const clerkLocalization = {
  signIn: {
    start: {
      title: "Sign in to Set the Edge",
      titleCombined: "Continue to Set the Edge",
    },
  },
  signUp: {
    start: {
      title: "Create your Set the Edge account",
      titleCombined: "Create your Set the Edge account",
    },
  },
} as const;
