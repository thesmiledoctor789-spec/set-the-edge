import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@clerk/react";

interface FeedbackItem {
  id: number;
  clerk_user_id: string | null;
  email: string | null;
  message: string;
  rating: number | null;
  category: string | null;
  page: string | null;
  browser: string | null;
  app_version: string | null;
  screenshot_url: string | null;
  submitted_at: string;
  reviewed: boolean;
  reply_message: string | null;
  replied_at: string | null;
  first_name: string | null;
  last_name: string | null;
  user_email: string | null;
}

const CATEGORY_STYLES: Record<string, string> = {
  bug: "bg-red-500/15 text-red-400",
  suggestion: "bg-blue-500/15 text-blue-400",
  feature: "bg-purple-500/15 text-purple-400",
  general: "bg-secondary/60 text-muted-foreground",
};

/** Derive a friendly app name from the recorded page path. */
function appFromPage(page: string | null): string {
  if (!page) return "Unknown";
  try {
    const path = page.startsWith("http") ? new URL(page).pathname : page;
    const seg = path.replace(/^\//, "").split("/")[0];
    switch (seg) {
      case "best-ball":
        return "Best Ball";
      case "redraft":
        return "Redraft";
      case "record-predictor":
        return "Record Predictor";
      case "":
      case "pricing":
      case "faq":
        return "Main site";
      default:
        return seg;
    }
  } catch {
    return "Unknown";
  }
}

function isRetiredProductPage(page: string | null): boolean {
  if (!page) return false;
  try {
    const path = page.startsWith("http") ? new URL(page).pathname : page;
    return path.replace(/^\/+/, "").split("/")[0]?.toLowerCase() === "vegas-value";
  } catch {
    return false;
  }
}

/**
 * Admin-only feedback inbox: lists all submitted feedback with rating,
 * category, page, browser, and version; filterable by category, rating, app,
 * and reviewed state; each item can be marked reviewed/unreviewed.
 */
export function AdminFeedback() {
  const { getToken, isSignedIn, isLoaded } = useAuth();
  const [forbidden, setForbidden] = useState(false);
  const [items, setItems] = useState<FeedbackItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [categoryFilter, setCategoryFilter] = useState("all");
  const [ratingFilter, setRatingFilter] = useState("all");
  const [appFilter, setAppFilter] = useState("all");
  const [reviewedFilter, setReviewedFilter] = useState<"all" | "unreviewed" | "reviewed">(
    "unreviewed",
  );
  const [shot, setShot] = useState<{ id: number; url: string } | null>(null);
  const [replyTo, setReplyTo] = useState<FeedbackItem | null>(null);
  const [replyText, setReplyText] = useState("");
  const [replySending, setReplySending] = useState(false);
  const [replyError, setReplyError] = useState<string | null>(null);

  async function api(path: string, init?: RequestInit) {
    const token = await getToken();
    const res = await fetch(`/api/feedback${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        ...(init?.headers ?? {}),
      },
    });
    if (res.status === 401 || res.status === 403) {
      setForbidden(true);
      throw new Error("Forbidden");
    }
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(body?.error ?? `Request failed (${res.status})`);
    return body;
  }

  useEffect(() => {
    if (!isLoaded || !isSignedIn) return;
    setLoading(true);
    api("")
      .then((b) => setItems(b.feedback))
      .catch((e) => {
        if (e.message !== "Forbidden") setError(e.message);
      })
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoaded, isSignedIn]);

  async function toggleReviewed(item: FeedbackItem) {
    const next = !item.reviewed;
    // Optimistic update; revert on failure.
    setItems((prev) => prev.map((f) => (f.id === item.id ? { ...f, reviewed: next } : f)));
    try {
      await api(`/${item.id}`, { method: "PATCH", body: JSON.stringify({ reviewed: next }) });
    } catch {
      setItems((prev) =>
        prev.map((f) => (f.id === item.id ? { ...f, reviewed: item.reviewed } : f)),
      );
    }
  }

  async function sendReply() {
    if (!replyTo || !replyText.trim() || replySending) return;
    setReplySending(true);
    setReplyError(null);
    try {
      const body = await api(`/${replyTo.id}/reply`, {
        method: "POST",
        body: JSON.stringify({ message: replyText.trim() }),
      });
      setItems((prev) =>
        prev.map((f) =>
          f.id === replyTo.id
            ? { ...f, reply_message: replyText.trim(), replied_at: body.replied_at ?? new Date().toISOString() }
            : f,
        ),
      );
      setReplyTo(null);
      setReplyText("");
    } catch (e: any) {
      if (e.message !== "Forbidden") setReplyError(e.message);
    } finally {
      setReplySending(false);
    }
  }

  async function viewScreenshot(item: FeedbackItem) {
    if (!item.screenshot_url) return;
    const id = item.screenshot_url.split("/").pop();
    try {
      const token = await getToken();
      const res = await fetch(`/api/feedback/screenshots/uploads/${id}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error("Failed to load screenshot");
      const blob = await res.blob();
      setShot({ id: item.id, url: URL.createObjectURL(blob) });
    } catch (e: any) {
      setError(e.message);
    }
  }

  const apps = useMemo(
    () => Array.from(new Set(items.filter((f) => !isRetiredProductPage(f.page)).map((f) => appFromPage(f.page)))).sort(),
    [items],
  );

  const visibleItems = useMemo(
    () => items.filter((f) => !isRetiredProductPage(f.page)),
    [items],
  );

  const filtered = useMemo(
    () =>
      visibleItems.filter((f) => {
        if (categoryFilter !== "all" && (f.category ?? "general") !== categoryFilter) return false;
        if (ratingFilter !== "all") {
          if (ratingFilter === "none" ? f.rating != null : f.rating !== Number(ratingFilter))
            return false;
        }
        if (appFilter !== "all" && appFromPage(f.page) !== appFilter) return false;
        if (reviewedFilter === "unreviewed" && f.reviewed) return false;
        if (reviewedFilter === "reviewed" && !f.reviewed) return false;
        return true;
      }),
    [visibleItems, categoryFilter, ratingFilter, appFilter, reviewedFilter],
  );

  const unreviewedCount = visibleItems.filter((f) => !f.reviewed).length;

  if (!isLoaded) return null;
  if (!isSignedIn || forbidden) {
    return (
      <div className="flex h-[50vh] flex-col items-center justify-center text-center">
        <h2 className="font-display text-2xl font-bold text-foreground">Admin access required</h2>
        <p className="mt-2 text-muted-foreground">This page is only available to the site admin.</p>
      </div>
    );
  }

  const selectCls =
    "rounded-lg border border-border/60 bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-primary";

  return (
    <div className="w-full max-w-5xl mx-auto px-4 pb-20 pt-10 sm:px-6">
      <h1 className="font-display text-2xl font-extrabold text-foreground">Feedback</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {visibleItems.length} total · {unreviewedCount} awaiting review
      </p>

      <div className="mt-6 flex flex-wrap items-end gap-3">
        <div>
          <label className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Status
          </label>
          <select
            value={reviewedFilter}
            onChange={(e) => setReviewedFilter(e.target.value as any)}
            className={`mt-1 ${selectCls}`}
          >
            <option value="unreviewed">Unreviewed</option>
            <option value="reviewed">Reviewed</option>
            <option value="all">All</option>
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Category
          </label>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className={`mt-1 ${selectCls}`}
          >
            <option value="all">All</option>
            <option value="bug">Bug</option>
            <option value="suggestion">Suggestion</option>
            <option value="feature">Feature</option>
            <option value="general">General</option>
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Rating
          </label>
          <select
            value={ratingFilter}
            onChange={(e) => setRatingFilter(e.target.value)}
            className={`mt-1 ${selectCls}`}
          >
            <option value="all">All</option>
            {[5, 4, 3, 2, 1].map((r) => (
              <option key={r} value={r}>
                {r} star{r > 1 ? "s" : ""}
              </option>
            ))}
            <option value="none">No rating</option>
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            App
          </label>
          <select
            value={appFilter}
            onChange={(e) => setAppFilter(e.target.value)}
            className={`mt-1 ${selectCls}`}
          >
            <option value="all">All</option>
            {apps.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </div>
        <span className="ml-auto text-sm text-muted-foreground">
          Showing {filtered.length} of {visibleItems.length}
        </span>
      </div>

      {error && <p className="mt-4 text-sm text-red-500">{error}</p>}
      {loading && <p className="mt-8 text-sm text-muted-foreground">Loading feedback…</p>}

      <div className="mt-6 space-y-4">
        {!loading && filtered.length === 0 && (
          <p className="py-10 text-center text-muted-foreground">
            No feedback matches these filters.
          </p>
        )}
        {filtered.map((f) => {
          const name = [f.first_name, f.last_name].filter(Boolean).join(" ");
          const cat = f.category ?? "general";
          return (
            <div
              key={f.id}
              className={`rounded-2xl border p-5 ${
                f.reviewed ? "border-border/40 opacity-70" : "border-border/60"
              }`}
            >
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${
                    CATEGORY_STYLES[cat] ?? CATEGORY_STYLES.general
                  }`}
                >
                  {cat}
                </span>
                <span className="rounded-full bg-secondary/40 px-2.5 py-0.5 text-xs text-muted-foreground">
                  {appFromPage(f.page)}
                </span>
                {f.rating != null && (
                  <span className="text-xs text-primary" title={`${f.rating}/5`}>
                    {"★".repeat(f.rating)}
                    <span className="text-muted-foreground/50">{"★".repeat(5 - f.rating)}</span>
                  </span>
                )}
                {f.replied_at && (
                  <span
                    className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold text-emerald-400"
                    title={f.reply_message ?? undefined}
                  >
                    Replied {new Date(f.replied_at).toLocaleDateString()}
                  </span>
                )}
                <span className="ml-auto text-xs text-muted-foreground">
                  {new Date(f.submitted_at).toLocaleString()}
                </span>
                {(f.email || f.user_email) && (
                  <button
                    data-testid={`feedback-reply-${f.id}`}
                    onClick={() => {
                      setReplyTo(f);
                      setReplyText("");
                      setReplyError(null);
                    }}
                    className="rounded-lg border border-primary/50 px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-primary/10"
                  >
                    {f.replied_at ? "Reply again" : "Reply"}
                  </button>
                )}
                <button
                  onClick={() => toggleReviewed(f)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                    f.reviewed
                      ? "border border-border/60 text-muted-foreground hover:bg-secondary/40"
                      : "bg-primary text-background hover:bg-primary/90"
                  }`}
                >
                  {f.reviewed ? "Mark unreviewed" : "Mark reviewed"}
                </button>
              </div>

              <p className="mt-3 whitespace-pre-wrap text-sm text-foreground">{f.message}</p>

              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <span>{name || f.email || (f.clerk_user_id ? "Signed-in user" : "Anonymous")}</span>
                {f.email && name && <span>{f.email}</span>}
                {f.page && <span title={f.page}>Page: {f.page}</span>}
                {f.browser && <span title={f.browser}>Browser: {f.browser.slice(0, 60)}</span>}
                {f.app_version && <span>v{f.app_version}</span>}
                {f.screenshot_url && (
                  <button
                    onClick={() => viewScreenshot(f)}
                    className="font-semibold text-primary hover:underline"
                  >
                    View screenshot
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {replyTo && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-black/80"
            onClick={() => !replySending && setReplyTo(null)}
          />
          <div
            className="relative w-full max-w-lg rounded-2xl border border-border/60 bg-background p-6 shadow-2xl"
            data-testid="feedback-reply-dialog"
          >
            <h3 className="font-display text-lg font-bold text-foreground">Reply to feedback</h3>
            <p className="mt-1 text-xs text-muted-foreground">
              Sends an email titled “Set the Edge Feedback” to{" "}
              <span className="font-semibold text-foreground">{replyTo.email || replyTo.user_email}</span>
            </p>

            <div className="mt-4 max-h-24 overflow-y-auto rounded-lg border border-border/40 bg-secondary/20 p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Their feedback</p>
              <p className="mt-1 whitespace-pre-wrap text-xs text-muted-foreground">{replyTo.message}</p>
            </div>

            <div className="mt-4 rounded-lg border border-border/40 bg-secondary/20 p-3">
              <p className="text-xs text-muted-foreground italic">
                Every reply opens with: “Thank you for the feedback! Set the Edge can only get better from
                people like you leaving real, actionable feedback.”
              </p>
            </div>

            <label className="mt-4 block text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Your message
            </label>
            <textarea
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              rows={5}
              maxLength={5000}
              autoFocus
              placeholder="e.g. Great catch - this has been fixed and is live now."
              data-testid="feedback-reply-text"
              className="mt-1 w-full resize-y rounded-lg border border-border/60 bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-primary"
            />

            {replyError && <p className="mt-2 text-sm text-red-500">{replyError}</p>}

            <div className="mt-4 flex justify-end gap-2">
              <button
                onClick={() => setReplyTo(null)}
                disabled={replySending}
                className="rounded-lg border border-border/60 px-4 py-2 text-sm font-semibold text-muted-foreground transition-colors hover:bg-secondary/40"
              >
                Cancel
              </button>
              <button
                onClick={sendReply}
                disabled={replySending || !replyText.trim()}
                data-testid="feedback-reply-send"
                className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-background transition-colors hover:bg-primary/90 disabled:opacity-50"
              >
                {replySending ? "Sending…" : "Send email"}
              </button>
            </div>
          </div>
        </div>
      )}

      {shot && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center p-4"
          onClick={() => {
            URL.revokeObjectURL(shot.url);
            setShot(null);
          }}
        >
          <div className="absolute inset-0 bg-black/80" />
          <img
            src={shot.url}
            alt="Feedback screenshot"
            className="relative max-h-[85vh] max-w-full rounded-xl border border-border/60 shadow-2xl"
          />
        </div>
      )}
    </div>
  );
}
