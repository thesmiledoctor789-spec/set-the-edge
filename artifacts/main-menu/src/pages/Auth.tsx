import { SignIn, SignUp } from "@clerk/react";
import { createClerkAppearance } from "@workspace/brand";

const appearance = createClerkAppearance({
  elements: {
    cardBox: "brand-clerk-card-box w-[440px] max-w-full",
  },
});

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