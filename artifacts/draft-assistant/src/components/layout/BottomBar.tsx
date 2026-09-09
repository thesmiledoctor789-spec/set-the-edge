import { useEffect } from "react";
import { useUser, useAuth } from "@clerk/react";
import { FeedbackButton } from "@workspace/access";

const BASE = "";

export function BottomBar() {
  const { user, isSignedIn } = useUser();
  const { getToken } = useAuth();

  // Register user in DB whenever they're signed in
  useEffect(() => {
    if (!isSignedIn || !user) return;
    getToken().then((token) => {
      if (!token) return;
      fetch(`${BASE}/api/feedback/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          email: user.primaryEmailAddress?.emailAddress,
          firstName: user.firstName,
          lastName: user.lastName,
        }),
      }).catch(() => {});
    });
  }, [isSignedIn, user?.id]);

  return (
    <>
      {/* Bottom bar — full-width with background so it never bleeds over content on mobile */}
      <div className="fixed bottom-0 left-0 right-0 z-50 flex items-center justify-between px-4 py-2 bg-background border-t border-border/40">
        {/* Left: BETA */}
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center rounded-md border border-primary/40 bg-primary/10 px-2 py-0.5 text-[11px] font-bold uppercase tracking-widest text-primary">
            Beta
          </span>
        </div>

      </div>

      {/* Shared feedback entry point — floats above the bottom bar */}
      <FeedbackButton buttonClassName="bottom-12 right-3" />

    </>
  );
}
