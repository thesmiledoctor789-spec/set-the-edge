import { SignIn, SignUp } from "@clerk/react";

const appearance = {
  elements: {
    cardBox: "w-[440px] max-w-full rounded-2xl border border-border/60 bg-[#161719] overflow-hidden",
    card: "!border-0 !bg-transparent !shadow-none",
    footer: "!border-0 !bg-transparent",
    headerTitle: "text-[#f5f5f5] font-bold",
    headerSubtitle: "text-[#8a8c96]",
    formFieldLabel: "text-[#f5f5f5]",
    formFieldInput: "bg-[#252729] border-[#333538] text-[#f5f5f5]",
    formButtonPrimary: "bg-[#FFC21A] text-[#10111a] hover:bg-[#FFB800] font-bold",
    footerActionLink: "text-[#FFC21A]",
    footerActionText: "text-[#8a8c96]",
  },
};

export function SignInPage() {
  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-background px-4">
      <SignIn
        appearance={appearance}
        routing="path"
        path="/sign-in"
        signUpUrl="/sign-up"
        fallbackRedirectUrl="/"
      />
    </div>
  );
}

export function SignUpPage() {
  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-background px-4">
      <SignUp
        appearance={appearance}
        routing="path"
        path="/sign-up"
        signInUrl="/sign-in"
        fallbackRedirectUrl="/"
      />
    </div>
  );
}