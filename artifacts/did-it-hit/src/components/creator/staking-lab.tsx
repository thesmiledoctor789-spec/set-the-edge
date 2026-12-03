import { useMemo, useState } from "react";
import { FlaskConical } from "lucide-react";
import type { Bet, Metrics } from "@workspace/dih-api-client-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { pct, plClass, units } from "@/lib/format";

/** Risk path only: ordered verified, priced, graded picks. Returns/ROI come from server metrics. */
function riskPath(bets: Bet[], sized: boolean) {
  const rows = bets
    .filter((b) => !b.record_excluded && !b.deleted_at && b.line_status === "found" && b.profit != null && b.settled_at && ["win", "loss", "push"].includes(b.result))
    .sort((a, b) => (a.settled_at ?? "").localeCompare(b.settled_at ?? ""));
  let run = 0, peak = 0, dd = 0, maxStake = 0, streak = 0, worst = 0;
  for (const b of rows) {
    const u = sized ? b.units ?? 1 : 1;
    maxStake = Math.max(maxStake, u);
    run += (b.profit ?? 0) * u;
    peak = Math.max(peak, run);
    dd = Math.max(dd, peak - run);
    streak = b.result === "loss" ? streak + 1 : b.result === "win" ? 0 : streak;
    worst = Math.max(worst, streak);
  }
  return { n: rows.length, drawdown: dd, maxStake, lossStreak: worst };
}

export function StakingLab({ metrics: m, bets }: { metrics: Metrics; bets: Bet[] }) {
  const [unitDollars, setUnitDollars] = useState("100");
  const hasSized = m.sized_profit != null && m.sized_staked != null;
  const flatRisk = useMemo(() => riskPath(bets, false), [bets]);
  const sizedRisk = useMemo(() => riskPath(bets, true), [bets]);
  const usd = Number(unitDollars) || 0;
  const money = (u: number) => `${u < 0 ? "\u2212" : u > 0 ? "+" : ""}$${Math.abs(u * usd).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;

  if (m.priced_settled === 0) return null;

  const plans = [
    { key: "flat", name: "Flat 1u", sub: "Official record basis", profit: m.profit, staked: m.staked, roi: m.roi, risk: flatRisk, ok: true },
    { key: "sized", name: "Creator's units", sub: "Stakes as posted, live and timestamped", profit: m.sized_profit ?? 0, staked: m.sized_staked ?? 0, roi: m.sized_roi ?? 0, risk: sizedRisk, ok: hasSized },
  ];

  return (
    <section className="rise space-y-3" data-testid="section-staking-lab">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="display flex items-center gap-2 text-xl font-bold"><FlaskConical className="h-5 w-5 text-primary" /> Staking Lab</h2>
          <p className="text-[11px] text-muted-foreground">Hypothetical. Same {m.priced_settled} verified, priced, graded picks under two staking plans. Never uses claimed odds.</p>
        </div>
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          1u =
          <span className="relative">
            <span className="num absolute left-2 top-1/2 -translate-y-1/2 text-xs">$</span>
            <Input inputMode="numeric" className="num h-8 w-24 pl-5" value={unitDollars} onChange={(e) => setUnitDollars(e.target.value.replace(/[^\d]/g, "").slice(0, 7))} data-testid="input-unit-dollars" />
          </span>
        </label>
      </div>
      <div className="grid gap-px overflow-hidden rounded-md border bg-border sm:grid-cols-2">
        {plans.map((p) => (
          <div key={p.key} className="bg-card p-5" data-testid={`plan-${p.key}`}>
            <div className="flex items-baseline justify-between gap-2">
              <div>
                <div className="font-bold">{p.name}</div>
                <div className="text-[11px] text-muted-foreground">{p.sub}</div>
              </div>
              {p.key === "flat" && <span className="num rounded-[3px] bg-primary/15 px-1.5 text-[10px] font-bold uppercase tracking-widest text-primary">Official</span>}
            </div>
            {p.ok ? (
              <>
                <div className={cn("num mt-4 text-4xl font-extrabold leading-none", plClass(p.profit))}>{units(p.profit)}</div>
                <div className="num mt-1 text-sm text-muted-foreground">{money(p.profit)} at ${usd.toLocaleString()} per unit</div>
                <dl className="num mt-4 grid grid-cols-2 gap-x-4 gap-y-2 border-t pt-3 text-xs">
                  <dt className="text-muted-foreground">ROI</dt><dd className={cn("text-right font-semibold", plClass(p.roi))}>{pct(p.roi, 1, true)}</dd>
                  <dt className="text-muted-foreground">Risked</dt><dd className="text-right font-semibold">{p.staked.toFixed(1)}u</dd>
                  <dt className="text-muted-foreground">Max drawdown</dt><dd className="text-right font-semibold text-loss">{p.risk.drawdown > 0 ? `\u2212${p.risk.drawdown.toFixed(2)}u` : "0.00u"}</dd>
                  <dt className="text-muted-foreground">Largest stake</dt><dd className="text-right font-semibold">{p.risk.maxStake.toFixed(1)}u</dd>
                  <dt className="text-muted-foreground">Longest losing run</dt><dd className="text-right font-semibold">{p.risk.lossStreak}</dd>
                </dl>
              </>
            ) : (
              <div className="ledger-grid mt-4 grid h-28 place-items-center rounded-[5px] border border-dashed px-4 text-center text-[11px] text-muted-foreground">No live-posted unit sizes in this view.</div>
            )}
          </div>
        ))}
      </div>
      <p className="text-[11px] text-muted-foreground">Returns and ROI come from the server record. Drawdown and streaks are worked out from the picks shown here, in grading order. Imported picks without posted sizes count as 1u.</p>
    </section>
  );
}
