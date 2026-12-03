import { useState } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { KeyRound, PenLine, Pencil, Plus, Power, Trash2 } from "lucide-react";
import { getListCreatorsQueryKey, useCreateCreator, useDeleteCreator, useListCreators, useUpdateCreator, type Creator, type CreatorInput } from "@workspace/dih-api-client-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { DemoTag, EmptyState, ErrorState, RowsSkeleton } from "@/components/bits";
import { CreatorAvatar } from "@/components/creator/identity";
import { CreatorAccessDialog } from "@/components/admin/creator-access";
import { F } from "@/components/admin/leg-fields";
import { invalidateAll } from "@/lib/admin";
import { errMsg } from "@/lib/format";

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 100);

function toInput(c: Creator): CreatorInput {
  return { name: c.name, slug: c.slug, handle: c.handle ?? "", platform_url: c.platform_url ?? "", bio: c.bio ?? "", active: c.active !== false, youtube_url: c.youtube_url ?? "", patreon_url: c.patreon_url ?? "", x_url: c.x_url ?? "", backfill_floor: c.backfill_floor ?? 2026 };
}

export function CreatorsManager() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { data, isLoading, isError, error, refetch } = useListCreators({ query: { queryKey: getListCreatorsQueryKey(), refetchInterval: 30_000 } });
  const update = useUpdateCreator();
  const [editing, setEditing] = useState<Creator | "new" | null>(null);
  const [deleting, setDeleting] = useState<Creator | null>(null);
  const [access, setAccess] = useState<Creator | null>(null);

  const toggle = (c: Creator) =>
    update.mutate(
      { id: c.id, data: { ...toInput(c), active: c.active === false } },
      {
        onSuccess: () => {
          invalidateAll(qc);
          toast({ title: `${c.name} ${c.active === false ? "reactivated" : "deactivated"}` });
        },
        onError: (e) => toast({ title: "Could not update", description: errMsg(e), variant: "destructive" }),
      },
    );

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button onClick={() => setEditing("new")} data-testid="button-new-creator"><Plus className="mr-1 h-4 w-4" /> Add creator</Button>
      </div>
      {isLoading ? <RowsSkeleton rows={3} /> : isError ? <ErrorState message={errMsg(error)} onRetry={() => refetch()} /> : !data?.length ? (
        <EmptyState title="No creators yet" body="Add the first creator to start recording picks." />
      ) : (
        <div className="overflow-hidden rounded-md border bg-card">
          {data.map((c) => (
            <div key={c.id} className="row-hover flex items-center gap-3 border-b px-4 py-3 last:border-b-0" data-testid={`row-admin-creator-${c.id}`}>
              <CreatorAvatar creator={c} size="sm" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <Link href={`/creators/${c.slug}`} className="truncate font-semibold hover:text-primary">{c.name}</Link>
                  {c.is_demo && <DemoTag />}
                  {c.active === false && <span className="num text-[10px] font-bold uppercase tracking-widest text-muted-foreground">inactive</span>}
                </div>
                <div className="num truncate text-xs text-muted-foreground">/{c.slug}{c.handle ? ` · @${c.handle.replace(/^@/, "")}` : ""}</div>
              </div>
              <div className="flex gap-1">
                <Link href={`/creator?creator_id=${c.id}`} title={`Enter picks as ${c.name}`} className="grid h-8 w-8 place-items-center rounded-[4px] border hover:border-primary hover:text-primary" data-testid={`link-enter-as-${c.id}`}><PenLine className="h-3.5 w-3.5" /></Link>
                <button onClick={() => setAccess(c)} title="Login access" className="grid h-8 w-8 place-items-center rounded-[4px] border hover:border-primary hover:text-primary" data-testid={`button-access-creator-${c.id}`}><KeyRound className="h-3.5 w-3.5" /></button>
                <button onClick={() => toggle(c)} title={c.active === false ? "Reactivate" : "Deactivate"} className="grid h-8 w-8 place-items-center rounded-[4px] border hover:border-primary hover:text-primary" data-testid={`button-toggle-creator-${c.id}`}><Power className="h-3.5 w-3.5" /></button>
                <button onClick={() => setEditing(c)} title="Edit" className="grid h-8 w-8 place-items-center rounded-[4px] border hover:border-primary hover:text-primary" data-testid={`button-edit-creator-${c.id}`}><Pencil className="h-3.5 w-3.5" /></button>
                <button onClick={() => setDeleting(c)} title="Delete" className="grid h-8 w-8 place-items-center rounded-[4px] border hover:border-loss hover:text-loss" data-testid={`button-delete-creator-${c.id}`}><Trash2 className="h-3.5 w-3.5" /></button>
              </div>
            </div>
          ))}
        </div>
      )}
      {editing && <CreatorDialog creator={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      {access && <CreatorAccessDialog creator={access} onClose={() => setAccess(null)} />}
      {deleting && <DeleteCreatorDialog creator={deleting} onClose={() => setDeleting(null)} />}
    </div>
  );
}

function CreatorDialog({ creator, onClose }: { creator: Creator | null; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const create = useCreateCreator();
  const update = useUpdateCreator();
  const [f, setF] = useState<CreatorInput>(creator ? toInput(creator) : { name: "", slug: "", handle: "", platform_url: "", bio: "", active: true, youtube_url: "", patreon_url: "", x_url: "", backfill_floor: 2026 });
  const [slugTouched, setSlugTouched] = useState(!!creator);
  const [error, setError] = useState<string | null>(null);
  const pending = create.isPending || update.isPending;

  const save = () => {
    setError(null);
    if (!f.name.trim()) return setError("Name is required.");
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(f.slug)) return setError("Slug must be lowercase letters, numbers and single hyphens.");
    if (f.platform_url && !/^https?:\/\//.test(f.platform_url)) return setError("Platform URL must be a full URL.");
    for (const [k, l] of [["youtube_url", "YouTube"], ["patreon_url", "Patreon"], ["x_url", "X"]] as const) if (f[k] && !/^https?:\/\//.test(f[k] ?? "")) return setError(`${l} link must be a full URL.`);
    const data = { ...f, name: f.name.trim() };
    const opts = {
      onSuccess: (c: Creator) => {
        invalidateAll(qc);
        toast({ title: creator ? `Saved ${c.name}` : `Added ${c.name}` });
        onClose();
      },
      onError: (e: unknown) => setError(errMsg(e)),
    };
    if (creator) update.mutate({ id: creator.id, data }, opts);
    else create.mutate({ data }, opts);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="display">{creator ? `Edit ${creator.name}` : "Add creator"}</DialogTitle>
          <DialogDescription>Public profile details and links. Creators manage their own name and photo from the creator desk.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <F label="Name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value, slug: slugTouched ? f.slug : slugify(e.target.value) })} data-testid="input-creator-name" /></F>
          <F label="Slug"><Input className="num" value={f.slug} onChange={(e) => { setSlugTouched(true); setF({ ...f, slug: e.target.value }); }} data-testid="input-creator-slug" /></F>
          <F label="Handle"><Input value={f.handle ?? ""} onChange={(e) => setF({ ...f, handle: e.target.value })} data-testid="input-creator-handle" /></F>
          <F label="Platform URL"><Input value={f.platform_url ?? ""} onChange={(e) => setF({ ...f, platform_url: e.target.value })} data-testid="input-creator-url" /></F>
          <F label="Bio" className="sm:col-span-2"><Textarea rows={3} value={f.bio ?? ""} onChange={(e) => setF({ ...f, bio: e.target.value })} data-testid="input-creator-bio" /></F>
          <F label="YouTube URL"><Input value={f.youtube_url ?? ""} onChange={(e) => setF({ ...f, youtube_url: e.target.value })} placeholder="https://youtube.com/@..." data-testid="input-creator-youtube" /></F>
          <F label="Patreon URL"><Input value={f.patreon_url ?? ""} onChange={(e) => setF({ ...f, patreon_url: e.target.value })} placeholder="https://patreon.com/..." data-testid="input-creator-patreon" /></F>
          <F label="X URL"><Input value={f.x_url ?? ""} onChange={(e) => setF({ ...f, x_url: e.target.value })} placeholder="https://x.com/..." data-testid="input-creator-x" /></F>
          <F label="Backfill floor">
            <div className="grid grid-cols-2 gap-1">
              {([2026, 2024] as const).map((y) => (
                <button key={y} type="button" onClick={() => setF({ ...f, backfill_floor: y })} data-testid={`button-floor-${y}`} className={`num h-9 rounded-[4px] border text-sm font-bold ${(f.backfill_floor ?? 2026) === y ? "border-primary bg-primary/15 text-primary" : ""}`}>{y}{y === 2024 ? " exception" : " default"}</button>
              ))}
            </div>
          </F>
          <label className="flex items-center gap-2 text-sm"><Switch checked={f.active !== false} onCheckedChange={(v) => setF({ ...f, active: v })} data-testid="switch-creator-active" /> Active</label>
        </div>
        {error && <p className="text-sm text-loss" data-testid="text-creator-error">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={pending} onClick={save} data-testid="button-save-creator">{pending ? "Saving..." : "Save"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DeleteCreatorDialog({ creator, onClose }: { creator: Creator; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const del = useDeleteCreator();
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="display">Delete {creator.name}?</DialogTitle>
          <DialogDescription>The server decides whether a creator with recorded picks can be deleted; deactivating is usually the safer choice. Type the slug to confirm.</DialogDescription>
        </DialogHeader>
        <Input className="num" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={creator.slug} data-testid="input-confirm-creator-delete" />
        {error && <p className="text-sm text-loss" data-testid="text-creator-delete-error">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button
            variant="destructive"
            disabled={typed !== creator.slug || del.isPending}
            onClick={() =>
              del.mutate(
                { id: creator.id },
                {
                  onSuccess: (r) => { invalidateAll(qc); toast({ title: "Creator deleted", description: r.message }); onClose(); },
                  onError: (e) => setError(errMsg(e)),
                },
              )
            }
            data-testid="button-confirm-creator-delete"
          >
            {del.isPending ? "Deleting..." : "Delete creator"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
