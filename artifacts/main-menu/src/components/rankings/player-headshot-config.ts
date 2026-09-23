export const PLAYER_HEADSHOT_ALLOWED_HOSTS = new Set([
  "a.espncdn.com",
]);

export const PLAYER_HEADSHOT_LOAD_TIMEOUT_MS = 8_000;
export const PLAYER_HEADSHOT_REQUEST_TIMEOUT_MS = 10_000;

export function validatePlayerHeadshotUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      !PLAYER_HEADSHOT_ALLOWED_HOSTS.has(url.hostname) ||
      url.username !== "" ||
      url.password !== "" ||
      (url.port !== "" && url.port !== "443")
    ) return null;
    return url.href;
  } catch {
    return null;
  }
}

// Player images remain owned and served by the external ESPN source; DraftIQu
// does not claim ownership. The API disables the provider by omitting its URLs.