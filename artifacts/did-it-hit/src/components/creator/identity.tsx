import { siPatreon, siX, siYoutube } from "simple-icons";
import { Radio } from "lucide-react";
import type { Bet, Creator } from "@workspace/dih-api-client-react";
import { Initials } from "@/components/bits";
import { cn } from "@/lib/utils";

export function CreatorAvatar({ creator, size = "md", className }: { creator: Pick<Creator, "name"> & { avatar?: string | null }; size?: "sm" | "md" | "lg" | "xl"; className?: string }) {
  if (!creator.avatar) return size === "xl" ? <div className={cn("num grid h-24 w-24 shrink-0 place-items-center rounded-full border border-primary/40 bg-primary/10 text-3xl font-bold text-primary", className)}>{creator.name.slice(0, 2).toUpperCase()}</div> : <Initials name={creator.name} size={size} />;
  const s = size === "xl" ? "h-24 w-24" : size === "lg" ? "h-16 w-16" : size === "sm" ? "h-7 w-7" : "h-10 w-10";
  return <img src={creator.avatar} alt="" className={cn("shrink-0 rounded-full border border-primary/40 object-cover", s, className)} data-testid="img-creator-avatar" />;
}

const LINKS = [
  { key: "youtube_url", icon: siYoutube, label: "YouTube" },
  { key: "patreon_url", icon: siPatreon, label: "Patreon" },
  { key: "x_url", icon: siX, label: "X" },
] as const;

export function SocialLinks({ creator }: { creator: Creator }) {
  const items = LINKS.filter((l) => creator[l.key]);
  if (!items.length) return null;
  return (
    <div className="flex items-center gap-1.5">
      {items.map((l) => {
        const brand = l.label === "X" ? "currentColor" : `#${l.icon.hex}`;
        return (
          <a
            key={l.key}
            href={creator[l.key]}
            target="_blank"
            rel="noopener"
            aria-label={`${creator.name} on ${l.label}`}
            title={l.label}
            data-testid={`link-social-${l.label.toLowerCase()}`}
            className="grid h-9 w-9 place-items-center rounded-[5px] border bg-card transition-transform hover:-translate-y-0.5 hover:border-foreground/40"
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill={brand} aria-hidden><path d={l.icon.path} /></svg>
          </a>
        );
      })}
    </div>
  );
}

export function SelfSubmittedBadge({ className }: { className?: string }) {
  return (
    <span data-testid="badge-self-submitted" title="Picks are entered live by the creator and stamped by the server at submission." className={cn("num inline-flex h-5 items-center gap-1 rounded-[3px] border border-primary/50 bg-primary/10 px-1.5 text-[10px] font-bold uppercase tracking-widest text-primary", className)}>
      <Radio className="h-3 w-3" /> Self-submitted · timestamped
    </span>
  );
}

export const isLivePick = (b: Pick<Bet, "entry_origin" | "import_batch_id">) => {
  const o = (b.entry_origin ?? "").toLowerCase();
  return o.includes("live") || o.includes("creator");
};
export const isImportedPick = (b: Pick<Bet, "entry_origin" | "import_batch_id">) => {
  const o = (b.entry_origin ?? "").toLowerCase();
  return o.includes("import") || b.import_batch_id != null;
};

export function OriginTag({ bet }: { bet: Bet }) {
  if (isLivePick(bet)) return <span className="num inline-flex h-5 items-center rounded-[3px] bg-primary/15 px-1.5 text-[10px] font-bold uppercase tracking-widest text-primary">Live</span>;
  if (isImportedPick(bet)) return <span className="num inline-flex h-5 items-center rounded-[3px] border border-dashed px-1.5 text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Imported</span>;
  return null;
}
