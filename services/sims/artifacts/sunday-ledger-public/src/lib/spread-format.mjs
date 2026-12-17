/** Stored margin is home-positive; a betting handicap has the opposite sign. */
export function formatSpread(home, away, margin, team) {
  if (margin === null || margin === undefined || margin === '') return '-';
  const value = Number(margin);
  if (!Number.isFinite(value)) return '-';
  const rounded = Number(value.toFixed(1));
  if (rounded === 0) return 'PK';
  const selected = team || (rounded > 0 ? home : away);
  const handicap = selected === home ? -rounded : rounded;
  return `${selected} ${handicap > 0 ? '+' : '-'}${Math.abs(handicap).toFixed(1)}`;
}
