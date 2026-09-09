import { useEffect, useRef, type ReactNode } from "react";
import { useLocation } from "wouter";
import {
  QueryClient,
  QueryClientProvider,
  useQueryClient,
} from "@tanstack/react-query";
import { ClerkProvider, useClerk } from "@clerk/react";
import { FeedbackButton, resolveClerkNavigation } from "@workspace/access";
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

const clerkAppearance = {
  theme: shadcn,
  cssLayerName: "clerk",
  options: {
    logoPlacement: "inside" as const,
    logoLinkUrl: basePath || "/",
    logoImageUrl: `${window.location.origin}${basePath}/logo.svg`,
  },
  variables: {
    colorPrimary: "#FFC21A",
    colorForeground: "#f5f5f5",
    colorMutedForeground: "#8a8c96",
    colorDanger: "#ef4444",
    colorBackground: "#10111a",
    colorInput: "#252729",
    colorInputForeground: "#f5f5f5",
    colorNeutral: "#252729",
    fontFamily: "'Inter', sans-serif",
    borderRadius: "0.75rem",
  },
  elements: {
    rootBox: "w-full flex justify-center",
    cardBox:
      "bg-[#161719] rounded-2xl w-[440px] max-w-full overflow-hidden border border-[#252729]",
    card: "!shadow-none !border-0 !bg-transparent !rounded-none",
    footer: "!shadow-none !border-0 !bg-transparent !rounded-none",
    headerTitle: "text-[#f5f5f5] font-bold",
    headerSubtitle: "text-[#8a8c96]",
    socialButtonsBlockButtonText: "text-[#f5f5f5]",
    formFieldLabel: "text-[#f5f5f5]",
    footerActionLink: "text-[#FFC21A] hover:text-[#FFC21A]/80",
    footerActionText: "text-[#8a8c96]",
    dividerText: "text-[#8a8c96]",
    identityPreviewEditButton: "text-[#FFC21A]",
    formFieldSuccessText: "text-green-400",
    alertText: "text-[#f5f5f5]",
    logoBox: "mb-2",
    logoImage: "h-10 w-10",
    socialButtonsBlockButton:
      "border border-[#252729] bg-[#1c1e21] hover:bg-[#252729]",
    formButtonPrimary:
      "bg-[#FFC21A] text-[#10111a] hover:bg-[#FFB800] font-bold",
    formFieldInput: "bg-[#252729] border-[#333538] text-[#f5f5f5]",
    footerAction: "bg-[#10111a]",
    dividerLine: "bg-[#252729]",
    alert: "bg-[#1c1e21] border border-[#252729]",
    otpCodeFieldInput: "bg-[#252729] border-[#333538] text-[#f5f5f5]",
    formFieldRow: "gap-3",
    main: "gap-4",
  },
};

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
