import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@clerk/react";

type Audience = "all" | "founders" | "premium" | "free" | "beta";

const AUDIENCES: { value: Audience; label: string }[] = [
  { value: "all", label: "All users" },
  { value: "founders", label: "Founders" },
  { value: "premium", label: "Premium" },
  { value: "free", label: "Free" },
  { value: "beta", label: "Launch cohort" },
];

interface AdminUser {
  clerk_user_id: string;
  email: string;
  first_name: string | null;
  last_name: string | null;
  plan: string;
  is_founder: boolean;
  comp_premium: boolean;
  subscription_status: string | null;
  first_seen_at: string;
  last_seen_at: string;
}

interface Campaign {
  id: number;
  subject: string;
  audience: string;
  status: string;
  recipient_count: number;
  sent_count: number;
  error: string | null;
  created_at: string;
  sent_at: string | null;
}

/**
 * Admin-only email dashboard: user list, audience segments, newsletter
 * compose with preview + test send, and campaign history. Non-admins get a
 * 403 from the API and see an access message.
 */
export function AdminEmail() {
  const { getToken, isSignedIn, isLoaded } = useAuth();
  const [forbidden, setForbidden] = useState(false);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [audience, setAudience] = useState<Audience>("all");
  const [subject, setSubject] = useState("");
  const [html, setHtml] = useState("");
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [busy, setBusy] = useState<"" | "test" | "send" | "backfill">("");
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [showPreview, setShowPreview] = useState(true);
  const [confirmSend, setConfirmSend] = useState(false);

  async function api(path: string, init?: RequestInit) {
    const token = await getToken();
    const res = await fetch(`/api/admin/email${path}`, {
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
    api(`/users?audience=${audience}`)
      .then((b) => setUsers(b.users))
      .catch(() => {});
  }, [isLoaded, isSignedIn, audience]);

  useEffect(() => {
    if (!isLoaded || !isSignedIn) return;
    api("/campaigns")
      .then((b) => setCampaigns(b.campaigns))
      .catch(() => {});
  }, [isLoaded, isSignedIn]);

  const audienceLabel = useMemo(
    () => AUDIENCES.find((a) => a.value === audience)?.label ?? audience,
    [audience],
  );

  async function planAction(u: AdminUser, action: string, confirmText: string) {
    if (!window.confirm(confirmText)) return;
    setBusy("backfill");
    try {
      await api(`/users/${u.clerk_user_id}/plan`, {
        method: "POST",
        body: JSON.stringify({ action }),
      });
      const refreshed = await api(`/users?audience=${audience}`);
      setUsers(refreshed.users);
      setNotice({ kind: "ok", text: `Updated ${u.email}.` });
    } catch (e: any) {
      setNotice({ kind: "err", text: e.message ?? "Update failed" });
    } finally {
      setBusy("");
    }
  }

  async function loadLaunchTemplate() {
    try {
      const b = await api("/template/launch");
      setSubject(b.subject);
      setHtml(b.html);
      setNotice(null);
    } catch (e: any) {
      setNotice({ kind: "err", text: e.message });
    }
  }

  async function sendTest() {
    setBusy("test");
    setNotice(null);
    try {
      const b = await api("/test", { method: "POST", body: JSON.stringify({ subject, html }) });
      setNotice({ kind: "ok", text: `Test email sent to ${b.to}.` });
    } catch (e: any) {
      setNotice({ kind: "err", text: e.message });
    } finally {
      setBusy("");
    }
  }

  async function sendCampaign() {
    setConfirmSend(false);
    setBusy("send");
    setNotice(null);
    try {
      const b = await api("/send", {
        method: "POST",
        body: JSON.stringify({ subject, html, audience }),
      });
      setNotice({
        kind: "ok",
        text: `Sent to ${b.sent} of ${b.total} recipients (${audienceLabel}).`,
      });
      const c = await api("/campaigns");
      setCampaigns(c.campaigns);
    } catch (e: any) {
      setNotice({ kind: "err", text: e.message });
    } finally {
      setBusy("");
    }
  }

  if (!isLoaded) return null;
  if (!isSignedIn || forbidden) {
    return (
      <div className="flex h-[50vh] flex-col items-center justify-center text-center">
        <h2 className="font-display text-2xl font-bold text-foreground">Admin access required</h2>
        <p className="mt-2 text-muted-foreground">This page is only available to the site admin.</p>
      </div>
    );
  }

  const composeReady = subject.trim().length > 0 && html.trim().length > 0;

  return (
    <div className="w-full max-w-6xl mx-auto px-4 pb-20 pt-10 sm:px-6">
      <h1 className="font-display text-2xl font-extrabold text-foreground">Email &amp; Newsletter</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Send announcements to registered Set the Edge users.
      </p>

      {/* Compose */}
      <section className="mt-8 rounded-2xl border border-border/60 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-lg font-bold text-foreground">Compose</h2>
          <button
            onClick={loadLaunchTemplate}
            className="rounded-lg border border-primary/40 bg-primary/10 px-3 py-1.5 text-xs font-semibold text-primary hover:bg-primary/20 transition-colors"
          >
            Load launch newsletter
          </button>
        </div>

        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div>
            <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Subject
            </label>
            <input
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              className="mt-1 w-full rounded-lg border border-border/60 bg-background p-2.5 text-sm text-foreground outline-none focus:border-primary"
              placeholder="Email subject"
            />
            <label className="mt-4 block text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Body (HTML)
            </label>
            <textarea
              value={html}
              onChange={(e) => setHtml(e.target.value)}
              rows={16}
              className="mt-1 w-full rounded-lg border border-border/60 bg-background p-2.5 font-mono text-xs text-foreground outline-none focus:border-primary"
              placeholder="<html>…</html>"
            />
          </div>
          <div>
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Preview
              </label>
              <button
                onClick={() => setShowPreview((v) => !v)}
                className="text-xs text-muted-foreground hover:text-foreground"
              >
                {showPreview ? "Hide" : "Show"}
              </button>
            </div>
            {showPreview && (
              <iframe
                title="Email preview"
                srcDoc={html || "<p style='font-family:sans-serif;color:#888;padding:20px'>Preview appears here.</p>"}
                sandbox=""
                className="mt-1 h-[420px] w-full rounded-lg border border-border/60 bg-white"
              />
            )}
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <div>
            <label className="mr-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Audience
            </label>
            <select
              value={audience}
              onChange={(e) => setAudience(e.target.value as Audience)}
              className="rounded-lg border border-border/60 bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-primary"
            >
              {AUDIENCES.map((a) => (
                <option key={a.value} value={a.value}>
                  {a.label}
                </option>
              ))}
            </select>
          </div>
          <span className="text-sm text-muted-foreground">{users.length} recipients</span>
          <div className="ml-auto flex gap-2">
            <button
              onClick={sendTest}
              disabled={!composeReady || busy !== ""}
              className="rounded-lg border border-border/60 px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-secondary/40 disabled:opacity-50"
            >
              {busy === "test" ? "Sending…" : "Send test to me"}
            </button>
            <button
              onClick={() => setConfirmSend(true)}
              disabled={!composeReady || busy !== "" || users.length === 0}
              className="rounded-lg bg-primary px-4 py-2 text-sm font-bold text-background transition-colors hover:bg-primary/90 disabled:opacity-50"
            >
              {busy === "send" ? "Sending…" : `Send to ${audienceLabel}`}
            </button>
          </div>
        </div>

        {notice && (
          <p
            className={`mt-3 text-sm ${notice.kind === "ok" ? "text-green-500" : "text-red-500"}`}
          >
            {notice.text}
          </p>
        )}
      </section>

      {confirmSend && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/70" onClick={() => setConfirmSend(false)} />
          <div className="relative w-full max-w-sm rounded-2xl border border-border/60 bg-background p-6 shadow-2xl">
            <h3 className="font-display text-lg font-bold text-foreground">Send this campaign?</h3>
            <p className="mt-2 text-sm text-muted-foreground">
              "{subject}" will be emailed to {users.length} {audienceLabel.toLowerCase()} recipients.
              This can't be undone.
            </p>
            <div className="mt-5 flex gap-2">
              <button
                onClick={sendCampaign}
                className="flex-1 rounded-lg bg-primary px-4 py-2 text-sm font-bold text-background hover:bg-primary/90"
              >
                Send now
              </button>
              <button
                onClick={() => setConfirmSend(false)}
                className="rounded-lg border border-border/60 px-4 py-2 text-sm text-muted-foreground hover:bg-secondary/40"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Users */}
      <section className="mt-8 rounded-2xl border border-border/60 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-lg font-bold text-foreground">
            Users <span className="text-sm font-normal text-muted-foreground">({audienceLabel})</span>
          </h2>
          <button
            disabled={busy !== ""}
            onClick={async () => {
              if (!window.confirm("Grant Founder status to ALL existing accounts? This cannot be undone from this page.")) return;
              setBusy("backfill");
              try {
                const b = await api("/founders/backfill", { method: "POST" });
                setNotice({ kind: "ok", text: `Granted founder to ${b.granted} account${b.granted === 1 ? "" : "s"} (${b.totalFounders} founders total).` });
                const refreshed = await api(`/users?audience=${audience}`);
                setUsers(refreshed.users);
              } catch (e: any) {
                setNotice({ kind: "err", text: e.message ?? "Backfill failed" });
              } finally {
                setBusy("");
              }
            }}
            className="rounded-full border border-primary/30 bg-primary/10 px-4 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-primary/20 disabled:opacity-50"
          >
            {busy === "backfill" ? "Granting…" : "Make all accounts Founders"}
          </button>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border/60 text-xs uppercase tracking-wide text-muted-foreground">
                <th className="py-2 pr-4">Email</th>
                <th className="py-2 pr-4">Name</th>
                <th className="py-2 pr-4">Plan</th>
                <th className="py-2 pr-4">Founder</th>
                <th className="py-2 pr-4">Signed up</th>
                <th className="py-2 pr-4">Last seen</th>
                <th className="py-2">Actions</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.clerk_user_id} className="border-b border-border/30 text-foreground">
                  <td className="py-2 pr-4">{u.email}</td>
                  <td className="py-2 pr-4">
                    {[u.first_name, u.last_name].filter(Boolean).join(" ") || "-"}
                  </td>
                  <td className="py-2 pr-4 capitalize">
                    {u.plan}
                    {u.comp_premium && !u.is_founder && (
                      <span className="ml-1.5 rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
                        comped
                      </span>
                    )}
                  </td>
                  <td className="py-2 pr-4">{u.is_founder ? "Yes" : "-"}</td>
                  <td className="py-2 pr-4">{new Date(u.first_seen_at).toLocaleDateString()}</td>
                  <td className="py-2 pr-4">{new Date(u.last_seen_at).toLocaleDateString()}</td>
                  <td className="py-2 whitespace-nowrap">
                    {!u.is_founder && (
                      <button
                        disabled={busy !== ""}
                        onClick={() => planAction(u, "grant_founder", `Make ${u.email} a Founder (permanent lifetime Premium)?`)}
                        className="mr-2 rounded-full border border-border/60 px-2.5 py-0.5 text-xs font-medium text-foreground transition-colors hover:border-primary/50 hover:text-primary disabled:opacity-50"
                      >
                        Make Founder
                      </button>
                    )}
                    {!u.is_founder && !u.comp_premium && (
                      <button
                        disabled={busy !== ""}
                        onClick={() => planAction(u, "grant_premium", `Give ${u.email} free Premium? (revocable)`)}
                        className="rounded-full border border-border/60 px-2.5 py-0.5 text-xs font-medium text-foreground transition-colors hover:border-primary/50 hover:text-primary disabled:opacity-50"
                      >
                        Comp Premium
                      </button>
                    )}
                    {!u.is_founder && u.comp_premium && (
                      <button
                        disabled={busy !== ""}
                        onClick={() => planAction(u, "revoke_premium", `Remove ${u.email}'s comped Premium?`)}
                        className="rounded-full border border-border/60 px-2.5 py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:border-destructive/50 hover:text-destructive disabled:opacity-50"
                      >
                        Revoke comp
                      </button>
                    )}
                    {u.is_founder && <span className="text-xs text-muted-foreground">Lifetime Premium</span>}
                  </td>
                </tr>
              ))}
              {users.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-4 text-center text-muted-foreground">
                    No users in this segment.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Campaign history */}
      <section className="mt-8 rounded-2xl border border-border/60 p-5">
        <h2 className="font-display text-lg font-bold text-foreground">Send history</h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border/60 text-xs uppercase tracking-wide text-muted-foreground">
                <th className="py-2 pr-4">Subject</th>
                <th className="py-2 pr-4">Audience</th>
                <th className="py-2 pr-4">Status</th>
                <th className="py-2 pr-4">Sent</th>
                <th className="py-2">Date</th>
              </tr>
            </thead>
            <tbody>
              {campaigns.map((c) => (
                <tr key={c.id} className="border-b border-border/30 text-foreground">
                  <td className="py-2 pr-4">{c.subject}</td>
                  <td className="py-2 pr-4 capitalize">{AUDIENCES.find((a) => a.value === c.audience)?.label ?? c.audience}</td>
                  <td className="py-2 pr-4 capitalize">{c.status}</td>
                  <td className="py-2 pr-4">
                    {c.sent_count}/{c.recipient_count}
                  </td>
                  <td className="py-2">{new Date(c.sent_at ?? c.created_at).toLocaleString()}</td>
                </tr>
              ))}
              {campaigns.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-4 text-center text-muted-foreground">
                    No campaigns sent yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
