import type { ReactNode } from 'react';
import { Link } from 'wouter';

/** A player's name, linked to his page when the row carries his id. */
export function PlayerLink({ id, children }: { id: string | null | undefined; children: ReactNode }) {
  if (!id || !/^[A-Za-z0-9_-]{1,40}$/.test(id)) return <>{children}</>;
  return <Link href={`/player/${id}`} className="hover:underline decoration-dotted underline-offset-2" data-testid={`link-player-${id}`}>{children}</Link>;
}
