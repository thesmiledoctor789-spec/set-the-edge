import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Camera, ImageUp, Move, ZoomIn } from "lucide-react";
import { useRequestAvatarUpload, useUpdateOwnProfile, type Creator } from "@workspace/dih-api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { CreatorAvatar } from "@/components/creator/identity";
import { invalidateAll } from "@/lib/admin";
import { errMsg } from "@/lib/format";

const MAX = 5 * 1024 * 1024;
const OUT = 512;
const VIEW = 260;

type Crop = { zoom: number; x: number; y: number };

function draw(canvas: HTMLCanvasElement, img: HTMLImageElement, crop: Crop, size: number) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  canvas.width = size;
  canvas.height = size;
  const base = Math.min(img.naturalWidth, img.naturalHeight);
  const side = base / crop.zoom;
  const maxX = img.naturalWidth - side, maxY = img.naturalHeight - side;
  const sx = Math.max(0, Math.min(maxX, maxX / 2 + crop.x * (maxX / 2 || 0)));
  const sy = Math.max(0, Math.min(maxY, maxY / 2 + crop.y * (maxY / 2 || 0)));
  ctx.fillStyle = "#14161c";
  ctx.fillRect(0, 0, size, size);
  ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
}

export function ProfileEditor({ creator, creatorId }: { creator: Creator; creatorId?: number }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [name, setName] = useState(creator.name);
  const [cropOpen, setCropOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const requestUpload = useRequestAvatarUpload();
  const update = useUpdateOwnProfile();

  useEffect(() => { setName(creator.name); }, [creator.id, creator.name]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const pick = (f?: File) => {
    setError(null);
    if (!f) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(f.type)) return setError("Use a JPEG, PNG or WebP image.");
    if (f.size > MAX) return setError(`That file is ${(f.size / 1048576).toFixed(1)} MB. The limit is 5 MB.`);
    setFile(f);
    setCropOpen(true);
  };

  const dirty = name.trim() !== creator.name || !!blob;

  const save = async () => {
    setError(null);
    if (!name.trim()) return setError("Display name is required.");
    setBusy(true);
    try {
      let avatar_path: string | undefined;
      if (blob) {
        const up = await requestUpload.mutateAsync({ data: { creator_id: creatorId, size: blob.size, content_type: "image/jpeg" } });
        const res = await fetch(up.upload_url, { method: "PUT", body: blob, headers: { "Content-Type": "image/jpeg" } });
        if (!res.ok) throw new Error(`Upload failed (${res.status}).`);
        avatar_path = up.object_path;
      }
      await update.mutateAsync({ data: { creator_id: creatorId, name: name.trim(), ...(avatar_path ? { avatar_path } : {}) } });
      invalidateAll(qc);
      qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0] ?? "").startsWith("/api/dih/creator") });
      setBlob(null);
      setPreview(null);
      toast({ title: "Profile saved" });
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-md border bg-card" data-testid="panel-profile-editor">
      <div className="flex items-center justify-between border-b px-5 py-3">
        <span className="num text-[10px] font-bold uppercase tracking-[0.2em] text-muted-foreground">Public profile</span>
        <span className="text-[11px] text-muted-foreground">Name and photo only</span>
      </div>
      <div className="flex flex-col gap-5 p-5 sm:flex-row sm:items-center">
        <button type="button" onClick={() => fileRef.current?.click()} className="group relative self-start" data-testid="button-change-avatar" aria-label="Change profile photo">
          {preview ? <img src={preview} alt="" className="h-24 w-24 rounded-full border border-primary object-cover" /> : <CreatorAvatar creator={creator} size="xl" />}
          <span className="absolute inset-0 grid place-items-center rounded-full bg-background/70 opacity-0 transition-opacity group-hover:opacity-100"><Camera className="h-5 w-5 text-primary" /></span>
        </button>
        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} data-testid="input-avatar-file" />
        <div className="flex-1 space-y-3">
          <label className="block">
            <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">Display name</span>
            <Input className="mt-1.5" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} data-testid="input-display-name" />
          </label>
          <p className="text-[11px] text-muted-foreground">Square crop, up to 5 MB. The server stores a resized copy. Links, bio and history are managed by the site admin.</p>
          {error && <p className="text-sm text-loss" data-testid="text-profile-error">{error}</p>}
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()} data-testid="button-upload-avatar"><ImageUp className="mr-1.5 h-4 w-4" /> Photo</Button>
            <Button size="sm" disabled={!dirty || busy} onClick={save} data-testid="button-save-profile">{busy ? "Saving..." : "Save profile"}</Button>
          </div>
        </div>
      </div>
      {cropOpen && file && (
        <CropDialog
          file={file}
          onClose={() => setCropOpen(false)}
          onDone={(b) => { setBlob(b); setPreview(URL.createObjectURL(b)); setCropOpen(false); }}
        />
      )}
    </div>
  );
}

function CropDialog({ file, onClose, onDone }: { file: File; onClose: () => void; onDone: (b: Blob) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [crop, setCrop] = useState<Crop>({ zoom: 1, x: 0, y: 0 });
  const drag = useRef<{ px: number; py: number; x: number; y: number } | null>(null);

  useEffect(() => {
    const url = URL.createObjectURL(file);
    const i = new Image();
    i.onload = () => setImg(i);
    i.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => { if (img && canvasRef.current) draw(canvasRef.current, img, crop, VIEW * 2); }, [img, crop]);

  const clamp = (n: number) => Math.max(-1, Math.min(1, n));
  const onDown = (e: RPointerEvent<HTMLCanvasElement>) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { px: e.clientX, py: e.clientY, x: crop.x, y: crop.y }; };
  const onMove = (e: RPointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    if (!d) return;
    const k = 2 / (VIEW * Math.max(crop.zoom - 0.6, 0.4));
    setCrop((c) => ({ ...c, x: clamp(d.x - (e.clientX - d.px) * k), y: clamp(d.y - (e.clientY - d.py) * k) }));
  };

  const finish = () => {
    if (!img) return;
    const c = document.createElement("canvas");
    draw(c, img, crop, OUT);
    c.toBlob((b) => b && onDone(b), "image/jpeg", 0.9);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle className="display">Crop photo</DialogTitle>
          <DialogDescription>Drag to position. The circle shows how it appears on your profile.</DialogDescription>
        </DialogHeader>
        <div className="relative mx-auto overflow-hidden rounded-md border bg-muted" style={{ width: VIEW, height: VIEW }}>
          <canvas ref={canvasRef} style={{ width: VIEW, height: VIEW, touchAction: "none" }} className="cursor-grab active:cursor-grabbing" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={() => (drag.current = null)} data-testid="canvas-crop" />
          <div className="pointer-events-none absolute inset-0 rounded-full shadow-[0_0_0_999px_hsl(var(--background)/0.55)] ring-2 ring-primary" />
        </div>
        <div className="space-y-3">
          <label className="flex items-center gap-3 text-xs"><ZoomIn className="h-4 w-4 text-muted-foreground" /><Slider min={1} max={4} step={0.01} value={[crop.zoom]} onValueChange={([z]) => setCrop((c) => ({ ...c, zoom: z }))} data-testid="slider-zoom" /></label>
          <label className="flex items-center gap-3 text-xs"><Move className="h-4 w-4 text-muted-foreground" /><Slider min={-1} max={1} step={0.01} value={[crop.x]} onValueChange={([x]) => setCrop((c) => ({ ...c, x }))} data-testid="slider-x" /></label>
          <label className="flex items-center gap-3 text-xs"><Move className="h-4 w-4 rotate-90 text-muted-foreground" /><Slider min={-1} max={1} step={0.01} value={[crop.y]} onValueChange={([y]) => setCrop((c) => ({ ...c, y }))} data-testid="slider-y" /></label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={!img} onClick={finish} data-testid="button-apply-crop">Use photo</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
