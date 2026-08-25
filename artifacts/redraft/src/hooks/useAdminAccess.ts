import { useAuth } from "@clerk/react";
import { useEffect, useState } from "react";

export type AdminAccessStatus = "loading" | "allowed" | "denied";

export function useAdminAccess(): {
  status: AdminAccessStatus;
  isAdmin: boolean;
} {
  const { isLoaded, isSignedIn, getToken } = useAuth();
  const [status, setStatus] = useState<AdminAccessStatus>("loading");

  useEffect(() => {
    if (!isLoaded) {
      setStatus("loading");
      return;
    }
    if (!isSignedIn) {
      setStatus("denied");
      return;
    }

    const controller = new AbortController();
    let active = true;
    void (async () => {
      setStatus("loading");
      try {
        const token = await getToken();
        if (!token) {
          if (active) setStatus("denied");
          return;
        }
        const response = await fetch("/api/admin/access", {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
        });
        if (active) setStatus(response.ok ? "allowed" : "denied");
      } catch (error) {
        if (
          active &&
          !(error instanceof DOMException && error.name === "AbortError")
        ) {
          setStatus("denied");
        }
      }
    })();

    return () => {
      active = false;
      controller.abort();
    };
  }, [getToken, isLoaded, isSignedIn]);

  return { status, isAdmin: status === "allowed" };
}