import { useEffect, useState } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import { getGetCreatorAccessQueryKey, useGetCreatorAccess, useSaveCreatorAccess, type Creator } from "@workspace/dih-api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { ErrorState } from "@/components/bits";
import { errMsg } from "@/lib/format";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function CreatorAccessDialog({ creator, onClose }: { creator: Creator; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const q = useGetCreatorAccess(creator.id, { query: { queryKey: getGetCreatorAccessQueryKey(creator.id), refetchInterval: false } });
  const save = useSaveCreatorAccess();
  const [emails, setEmails] = useState<string[]>([]);
  const [enabled, setEnabled] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (q.data && !ready) { setEmails(q.data.emails); setEnabled(q.data.enabled); setReady(true); }
  }, [q.data, ready]);

  const add = () => {
    const e = draft.trim().toLowerCase();
    if (!e) return;
    if (!EMAIL.test(e)) return setError("That doesn't look like an email.");
    if (emails.includes(e)) return setDraft("");
    if (emails.length >= 10) return setError("Up to 10 emails per creator.");
    setEmails([...emails, e]); setDraft(""); setError(null);
  };

  const submit = () => {
    setError(null);
    save.mutate({ id: creator.id, data: { emails, enabled } }, {
      onSuccess: (d) => {
        qc.setQueryData(getGetCreatorAccessQueryKey(creator.id), d);
        qc.invalidateQueries({ predicate: (x) => String(x.queryKey[0] ?? "").startsWith("/api/dih/creator") });
        toast({ title: `Access saved for ${creator.name}`, description: d.enabled ? `${d.emails.length} email${d.emails.length === 1 ? "" : "s"} can log in.` : "Login access is off." });
        onClose();
      },
      onError: (e) => setError(errMsg(e)),
    });
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="display">Login access · {creator.name}</DialogTitle>
          <DialogDescription>Anyone logging in with one of these emails claims this profile and can post picks. Leave blank or switch off to revoke.</DialogDescription>
        </DialogHeader>
        {q.isLoading ? <Skeleton className="h-32" /> : q.isError ? <ErrorState message={errMsg(q.error)} onRetry={() => q.refetch()} /> : (
          <div className="space-y-4">
            <label className="flex items-center justify-between rounded-[5px] border px-3 py-2.5">
              <span className="text-sm font-semibold">{enabled ? "Access enabled" : "Access disabled"}</span>
              <Switch checked={enabled} onCheckedChange={setEnabled} data-testid="switch-access-enabled" />
            </label>
            <div className="space-y-1.5">
              {emails.length === 0 && <div className="rounded-[5px] border border-dashed px-3 py-3 text-xs text-muted-foreground" data-testid="text-no-emails">No emails yet. That's valid; nobody can claim this profile until one is added.</div>}
              {emails.map((e) => (
                <div key={e} className="num flex items-center justify-between rounded-[4px] bg-muted/50 px-3 py-1.5 text-sm" data-testid={`row-access-email-${e}`}>
                  {e}
                  <button onClick={() => setEmails(emails.filter((x) => x !== e))} aria-label={`Remove ${e}`} className="text-muted-foreground hover:text-loss" data-testid={`button-remove-email-${e}`}><X className="h-3.5 w-3.5" /></button>
                </div>
              ))}
            </div>
            <div className="flex gap-2">
              <Input type="email" placeholder="creator@email.com" value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} data-testid="input-access-email" />
              <Button variant="outline" onClick={add} data-testid="button-add-email"><Plus className="h-4 w-4" /></Button>
            </div>
            <Link href={`/creator?creator_id=${creator.id}`} className="inline-block text-xs font-semibold text-primary hover:underline" data-testid="link-preview-as">Preview creator desk as {creator.name}</Link>
          </div>
        )}
        {error && <p className="text-sm text-loss" data-testid="text-access-error">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={!ready || save.isPending} onClick={submit} data-testid="button-save-access">{save.isPending ? "Saving..." : "Save access"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
