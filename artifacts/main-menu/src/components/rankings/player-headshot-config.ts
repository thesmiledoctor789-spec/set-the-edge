export const PLAYER_HEADSHOT_ALLOWED_HOSTS = new Set([
  "a.espncdn.com",
]);

export const PLAYER_HEADSHOT_LOAD_TIMEOUT_MS = 8_000;
export const PLAYER_HEADSHOT_REQUEST_TIMEOUT_MS = 10_000;

const ESPN_HEADSHOT_PATH = /^\/i\/headshots\/nfl\/players\/full\/[1-9][0-9]{0,19}\.png$/;

export function validatePlayerHeadshotUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    const imagePath = url.searchParams.get("img");
    if (
      url.protocol !== "https:" ||
      !PLAYER_HEADSHOT_ALLOWED_HOSTS.has(url.hostname) ||
      url.username !== "" ||
      url.password !== "" ||
      url.port !== "" ||
      url.pathname !== "/combiner/i" ||
      url.hash !== "" ||
      url.searchParams.size !== 1 ||
      imagePath === null ||
      !ESPN_HEADSHOT_PATH.test(imagePath) ||
      url.search !== `?img=${imagePath}`
    ) return null;
    return url.href;
  } catch {
    return null;
  }
}

// Player images remain owned and served by the external ESPN source; Set the Edge
// does not claim ownership. The API disables the provider by omitting its URLs.