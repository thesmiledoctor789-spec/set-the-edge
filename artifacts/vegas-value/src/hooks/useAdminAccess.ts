import { useAuth } from "@clerk/react";
import { useEffect, useState } from "react";

export function useAdminAccess(enabled = true): boolean {
  const { isLoaded, isSignedIn, getToken } = useAuth();
  const [isAdmin, setIsAdmin] = useState(false);

  useEffect(() => {
    if (!enabled || !isLoaded || !isSignedIn) {
      setIsAdmin(false);
      return;
    }
    const controller = new AbortController();
    void (async () => {
      try {
        const token = await getToken();
        if (!token) return setIsAdmin(false);
        const response = await fetch("/api/admin/access", {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
          cache: "no-store",
        });
        setIsAdmin(response.ok);
      } catch (error) {
        if (!(error instanceof DOMException && error.name === "AbortError")) {
          setIsAdmin(false);
        }
      }
    })();
    return () => controller.abort();
  }, [enabled, getToken, isLoaded, isSignedIn]);

  return isAdmin;
}
