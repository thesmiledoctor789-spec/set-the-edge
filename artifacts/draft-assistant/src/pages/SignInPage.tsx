import { SignIn } from "@clerk/react";
import { authCardAppearance } from "@/App";
import { founderWindowOpen, FounderBadge } from "@workspace/access";

const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");

export function SignInPage() {
  return (
    <div className="min-h-screen bg-background flex items-center justify-center px-4">
      <div className="w-full max-w-md space-y-4">
        {founderWindowOpen() && (
          <div
            className="glass-panel rounded-2xl p-4 border border-primary/25 flex items-start gap-3"
            data-testid="note-founder-signin"
          >
            <FounderBadge size="md" className="shrink-0 mt-0.5" />
            <p className="text-sm text-foreground/90 leading-relaxed">
              New here? Sign up to become a{" "}
              <span className="font-semibold text-foreground">Founding Member</span> and get
              lifetime Premium, never billed.
            </p>
          </div>
        )}
        <SignIn
          appearance={authCardAppearance}
          routing="path"
          path={`${basePath}/sign-in`}
          signUpUrl={`${basePath}/sign-up`}
          fallbackRedirectUrl={basePath || "/"}
        />
      </div>
    </div>
  );
}
