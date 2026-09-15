/**
 * The generated API client keeps the decoded server payload on `error.data`.
 * Reading that field (rather than the Error object itself) preserves useful
 * 4xx/422 domain messages for the user.
 */
export function getApiErrorMessage(
  error: unknown,
  fallback: string,
): string {
  if (error && typeof error === "object") {
    const data = (error as { data?: unknown }).data;
    if (
      data &&
      typeof data === "object" &&
      typeof (data as { error?: unknown }).error === "string"
    ) {
      return (data as { error: string }).error;
    }

    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message.trim().length > 0) {
      return message;
    }
  }

  return fallback;
}