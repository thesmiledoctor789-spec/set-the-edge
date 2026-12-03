import { ct, num, pct, price, str, type Row } from '@/lib/ledger';

/**
 * One lean card style for admin and public. Pure presentation: every number shown
 * comes from the lean row the server built; nothing is recomputed here.
 */
type Tag = 'Strong' | 'Lean' | 'Slight' | 'No lean';
const tagOf = (l: Row): Tag => {
  const s = (str(l.strength) ?? '').toLowerCase();
  if (s.startsWith('strong')) return 'Strong';
  if (s.startsWith('slight')) return 'Slight';
  if (s.startsWith('lean')) return 'Lean';
  return 'No lean';
};
const TAG_STYLE: Record<Tag, { bg: string; fg: string }> = {
  Strong: { bg: '#1e3a2f', fg: '#fbfcf7' },
  Lean: { bg: '#dcece8', fg: '#176a62' },
  Slight: { bg: '#f6ecd6', fg: '#8a5f12' },
  'No lean': { bg: '#e9efe7', fg: '#627b79' },
};

function edgeText(l: Row): string {
  const pe = num(l.probability_edge);
  if (pe !== null) return `${(Math.abs(pe) <= 1 ? pe * 100 : pe).toFixed(1)}% prob.`;
  const e = num(l.edge);
  return e === null ? '–' : `${e > 0 ? '+' : ''}${e.toFixed(1)} pts`;
}

export function LeanCard({ l, testid }: { l: Row; testid?: string }) {
  const tag = tagOf(l);
  const ts = TAG_STYLE[tag];
  const line = num(l.line);
  const none = tag === 'No lean';
  const lineMarket = l.market === 'Spread' || l.market === 'Total';
  const currentBook = !lineMarket || (str(l.book_valid_until) && Date.parse(String(l.book_valid_until)) > Date.now());
  const book = currentBook ? str(l.book) : null;
  return (
    <div className="sl-lean flex flex-col gap-1.5" data-testid={testid}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="sl-label !mb-0">{str(l.market) ?? 'Market'}</div>
          <div className="text-[.86rem] font-bold leading-snug" style={none ? { color: 'var(--sl-muted)' } : undefined}>{none ? 'No lean' : str(l.pick) ?? '–'}</div>
        </div>
        <span className="sl-mono text-[.6rem] uppercase tracking-[.06em] rounded-full px-2 py-[.18rem] shrink-0" style={{ background: ts.bg, color: ts.fg }}>{tag}</span>
      </div>
      <div className="grid grid-cols-3 sm:grid-cols-6 gap-x-3 gap-y-1 sl-mono text-[.68rem]">
        <span><span className="sl-label !mb-0">Line</span>{line === null ? '–' : line.toFixed(1)}</span>
        <span><span className="sl-label !mb-0">Book</span><span className="truncate block">{book ?? (lineMarket ? 'No current book' : '–')}</span></span>
        <span><span className="sl-label !mb-0">Price</span>{num(l.price) === null || (lineMarket && !book) ? '–' : price(l.price)}</span>
        <span><span className="sl-label !mb-0">Sim prob</span>{pct(l.probability)}</span>
        <span><span className="sl-label !mb-0">Edge</span>{edgeText(l)}</span>
        <span><span className="sl-label !mb-0">As of</span>{str(l.timestamp) ? ct(l.timestamp, false) : '–'}</span>
      </div>
    </div>
  );
}

function Missing({ market }: { market: string }) {
  return (
    <div className="sl-lean flex items-center justify-between gap-2" style={{ background: 'transparent', borderStyle: 'dashed' }}>
      <div><div className="sl-label !mb-0">{market}</div><div className="text-[.8rem]" style={{ color: 'var(--sl-muted)' }}>No lean. {market === 'Moneyline' ? 'Moneyline leans are not produced by the model.' : 'Needs a sim and a captured market line.'}</div></div>
      <span className="sl-mono text-[.6rem] uppercase rounded-full px-2 py-[.18rem]" style={{ background: '#e9efe7', color: '#627b79' }}>No lean</span>
    </div>
  );
}

const TD_CAT: Record<string, string> = { anytime_td: 'Anytime TD', two_plus_td: '2+ TDs', first_td: 'First TD', last_td: 'Last TD' };
/** Public TD scorer card: only reviewed fields; one per category as published. */
function TdCard({ l, testid }: { l: Row; testid?: string }) {
  const cat = str(l.category) ?? '';
  return (
    <div className="sl-lean flex flex-col gap-1.5" data-testid={testid}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="sl-label !mb-0">{TD_CAT[cat] ?? cat.replace(/_/g, ' ')}</div>
          <div className="text-[.86rem] font-bold leading-snug">{str(l.pick) ?? '–'}</div>
        </div>
        {str(l.label) && <span className="sl-mono text-[.6rem] uppercase tracking-[.06em] rounded-full px-2 py-[.18rem] shrink-0" style={{ background: '#f6ecd6', color: '#8a5f12' }}>{str(l.label)}</span>}
      </div>
      <div className="grid grid-cols-3 gap-x-3 sl-mono text-[.68rem]">
        <span><span className="sl-label !mb-0">Price</span>{num(l.price) === null ? '–' : price(l.price)}</span>
        <span><span className="sl-label !mb-0">Sim prob</span>{pct(l.probability)}</span>
        <span><span className="sl-label !mb-0">Implied</span>{pct(l.implied_probability)}</span>
      </div>
    </div>
  );
}

/** Spread, Total, Moneyline, then up to five player props, in that order. */
export function LeanCards({ leans, idPrefix = 'lean', propsLimit = 5 }: { leans: unknown; idPrefix?: string; propsLimit?: number }) {
  const rows = (Array.isArray(leans) ? leans : []).filter((x): x is Row => !!x && typeof x === 'object');
  const by = (m: string) => rows.find((r) => (str(r.market) ?? '').toLowerCase() === m.toLowerCase());
  const isTd = (r: Row) => (str(r.market) ?? '').toLowerCase() === 'td scorers';
  const props = rows.filter((r) => !isTd(r) && !['spread', 'total', 'moneyline'].includes((str(r.market) ?? '').toLowerCase())).slice(0, propsLimit);
  const tds = rows.filter(isTd);
  return (
    <div className="flex flex-col gap-2" data-testid={`${idPrefix}-cards`}>
      {(['Spread', 'Total', 'Moneyline'] as const).map((m) => {
        const l = by(m);
        return l ? <LeanCard key={m} l={l} testid={`${idPrefix}-${m.toLowerCase()}`} /> : <Missing key={m} market={m} />;
      })}
      <div className="sl-label mt-1 !mb-0">Player props</div>
      {props.length ? props.map((l, i) => <LeanCard key={i} l={l} testid={`${idPrefix}-prop-${i}`} />)
        : <div className="text-[.76rem]" style={{ color: 'var(--sl-muted)' }}>No player prop clears the lean threshold.</div>}
      {tds.length > 0 && <>
        <div className="sl-label mt-1 !mb-0">TD scorers</div>
        {tds.map((l, i) => <TdCard key={i} l={l} testid={`${idPrefix}-td-${i}`} />)}
      </>}
    </div>
  );
}

/** Highest-strength lean for a compact card line. */
export function topLean(leans: unknown): Row | null {
  const rows = (Array.isArray(leans) ? leans : []).filter((x): x is Row => !!x && typeof x === 'object' && tagOf(x as Row) !== 'No lean');
  const rank: Record<Tag, number> = { Strong: 3, Lean: 2, Slight: 1, 'No lean': 0 };
  return rows.sort((a, b) => rank[tagOf(b)] - rank[tagOf(a)])[0] ?? null;
}
