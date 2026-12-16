import { useEffect, useRef, type ReactNode } from "react";
import { useLocation } from "wouter";
import {
  QueryClient,
  QueryClientProvider,
  useQueryClient,
} from "@tanstack/react-query";
import { ClerkProvider, useClerk } from "@clerk/react";
import { FeedbackButton, resolveClerkNavigation } from "@workspace/access";
import { createClerkAppearance, clerkLocalization } from "@workspace/brand";
import { publishableKeyFromHost } from "@clerk/react/internal";
import { shadcn } from "@clerk/themes";
import { DraftProfileSync } from "./DraftProfileSync";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 4,
      retryDelay: (attempt) => Math.min(2000 * attempt, 8000),
      refetchOnWindowFocus: false,
    },
  },
});

const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");

const clerkPubKey = publishableKeyFromHost(
  window.location.hostname,
  import.meta.env.VITE_CLERK_PUBLISHABLE_KEY,
);

const clerkProxyUrl = import.meta.env.VITE_CLERK_PROXY_URL;

const clerkAppearance = createClerkAppearance({
  theme: shadcn,
  cssLayerName: "clerk",
  options: {
    logoPlacement: "inside" as const,
    logoLinkUrl: basePath || "/",
    logoImageUrl: `${window.location.origin}${basePath}/logo.svg`,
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
    footerAction: "bg-background",
  },
});

function ClerkQueryClientCacheInvalidator() {
  const { addListener } = useClerk();
  const qc = useQueryClient();
  const prevUserIdRef = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    const unsub = addListener(({ user }) => {
      const userId = user?.id ?? null;
      if (
        prevUserIdRef.current !== undefined &&
        prevUserIdRef.current !== userId
      ) {
        qc.clear();
      }
      prevUserIdRef.current = userId;
    });
    return unsub;
  }, [addListener, qc]);

  return null;
}

function clerkNavigate(
  to: string,
  setLocation: (path: string, options?: { replace?: boolean }) => void,
  replace = false,
) {
  const target = resolveClerkNavigation(to, window.location.origin, basePath);
  if (target.kind === "global") {
    if (replace) window.location.replace(target.destination);
    else window.location.assign(target.destination);
    return;
  }
  setLocation(target.destination, { replace });
}

/**
 * Wires Clerk + React Query for the Redraft tool. ClerkProvider lives inside
 * QueryClientProvider so `useEntitlements` (from @workspace/access) can run.
 */
export function AppProviders({ children }: { children: ReactNode }) {
  const [, setLocation] = useLocation();

  return (
    <ClerkProvider
      publishableKey={clerkPubKey!}
      proxyUrl={clerkProxyUrl}
      appearance={clerkAppearance}
      localization={clerkLocalization}
      signInUrl="/sign-in"
      signUpUrl="/sign-up"
      routerPush={(to) => clerkNavigate(to, setLocation)}
      routerReplace={(to) => clerkNavigate(to, setLocation, true)}
    >
      <QueryClientProvider client={queryClient}>
        <ClerkQueryClientCacheInvalidator />
        <DraftProfileSync>{children}</DraftProfileSync>
        <FeedbackButton />
      </QueryClientProvider>
    </ClerkProvider>
  );
}
