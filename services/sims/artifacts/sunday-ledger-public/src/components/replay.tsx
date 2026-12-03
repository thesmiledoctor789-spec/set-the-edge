import type { Row } from '@/lib/ledger';
import { ct } from '@/lib/ledger';

/** Only server-approved assets in the reviewed public snapshot have media URLs. */
export function PublishedReplay({ game }: { game: { game_id: string; replay?: unknown } }) {
  const replay = game.replay as Row | undefined;
  if (!replay || !Array.isArray(replay.assets)) return null;
  const assets = replay.assets as Row[];
  const video = assets.find(a => String(a.name).includes('_highlight_1920x1080') && a.mime === 'video/mp4');
  const still = assets.find(a => a.name === 'link_preview.png');
  const url = (asset: Row) => `${import.meta.env.BASE_URL}api/public/replay/${encodeURIComponent(game.game_id)}/${encodeURIComponent(String(asset.sha256))}/${encodeURIComponent(String(asset.name))}`;
  if (!video) return null;
  return (
    <section className="sl-card p-4" aria-label="Representative simulated replay">
      <h2 className="sl-serif text-[1.1rem] font-semibold mb-1" style={{ color: "var(--sl-forest)" }}>One representative simulated game</h2>
      <p className="text-[.78rem] mb-3" style={{ color: "var(--sl-muted)" }}>An illustrative game path, not a prediction of the exact score.</p>
      <video controls preload="none" playsInline poster={still ? url(still) : undefined} className="w-full rounded-md" src={url(video)} />
      <p className="sl-mono text-[.62rem] mt-2" style={{ color: "var(--sl-muted)" }}>Official simulation: {ct(replay.simmed_at)}</p>
    </section>
  );
}
