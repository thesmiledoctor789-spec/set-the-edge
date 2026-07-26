import { useCallback, useRef, useState } from "react";
import html2canvas from "html2canvas-pro";
import { jsPDF } from "jspdf";
import { Button } from "@/components/ui/button";
import { Download, Loader2 } from "lucide-react";
import { usePicks } from "@/hooks/use-picks";
import {
  computeRecords,
  computeDivisionStandings,
  computeSeeding,
  buildBracket,
  getTeam,
  type PlayoffMatchup,
} from "@/lib/season";

const ROUND_LABELS: Record<PlayoffMatchup["round"], string> = {
  WC: "Wild Card Round",
  DIV: "Divisional Playoffs",
  CONF: "Conference Championships",
  SB: "Super Bowl",
};

export function ExportPdfButton() {
  const { picks, playoffPicks } = usePicks();
  const [exporting, setExporting] = useState(false);
  const reportRef = useRef<HTMLDivElement>(null);

  const handleExport = useCallback(async () => {
    const node = reportRef.current;
    if (!node || exporting) return;
    setExporting(true);
    try {
      const canvas = await html2canvas(node, {
        useCORS: true,
        backgroundColor: "#0d0e14",
        scale: 2,
        logging: false,
      });
      const imgData = canvas.toDataURL("image/jpeg", 0.92);
      const pdf = new jsPDF({
        orientation: canvas.width > canvas.height ? "l" : "p",
        unit: "px",
        format: [canvas.width / 2, canvas.height / 2],
      });
      pdf.addImage(imgData, "JPEG", 0, 0, canvas.width / 2, canvas.height / 2);
      pdf.save("draftiqu-season-prediction.pdf");
    } catch (err) {
      console.error("PDF export failed", err);
      alert("Sorry, the PDF export failed. Please try again.");
    } finally {
      setExporting(false);
    }
  }, [exporting]);

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={handleExport}
        disabled={exporting}
        className="hidden sm:flex border-border hover:bg-primary/10 hover:text-primary hover:border-primary/40 gap-1.5"
        title="Save your standings and playoff results as a PDF"
      >
        {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
        PDF
      </Button>
      {/* Off-screen report rendered only during export layout capture */}
      <div className="fixed top-0 -left-[3000px] pointer-events-none" aria-hidden="true">
        <div ref={reportRef}>
          <Report picks={picks} playoffPicks={playoffPicks} />
        </div>
      </div>
    </>
  );
}

function Report({ picks, playoffPicks }: { picks: Record<string, string>; playoffPicks: Record<string, string> }) {
  const records = computeRecords(picks);
  const standings = computeDivisionStandings(picks, records);
  const seeding = computeSeeding(picks, records);
  const bracket = buildBracket(seeding, playoffPicks);
  const champion = playoffPicks["SB"];

  return (
    <div className="w-[1000px] bg-[#0d0e14] text-white p-10 font-sans">
      <div className="flex items-center justify-between mb-8 border-b border-white/15 pb-5">
        <div>
          <div className="text-2xl font-black tracking-tight">
            Draft<span className="text-[#FFC21A]">IQu</span> — 2026 Season Prediction
          </div>
          <div className="text-sm text-white/50 mt-1">Final standings and playoff results</div>
        </div>
        {champion && (
          <div className="flex items-center gap-3 rounded-xl border border-[#FFC21A]/50 bg-[#FFC21A]/10 px-4 py-2.5">
            <TeamLogo abbr={champion} size={36} />
            <div>
              <div className="text-[10px] font-bold uppercase tracking-widest text-[#FFC21A]">Super Bowl Champion</div>
              <div className="text-base font-bold">{getTeam(champion).name}</div>
            </div>
          </div>
        )}
      </div>

      <div className="text-sm font-bold uppercase tracking-widest text-white/60 mb-3">Final Standings</div>
      <div className="grid grid-cols-4 gap-4 mb-9">
        {standings.map((div) => (
          <div key={`${div.conference}-${div.division}`} className="rounded-lg border border-white/12 overflow-hidden">
            <div
              className="px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-white/80"
              style={{ backgroundColor: div.conference === "AFC" ? "rgba(239,68,68,0.18)" : "rgba(59,130,246,0.18)" }}
            >
              {div.conference} {div.division}
            </div>
            {div.teams.map((abbr) => {
              const r = records[abbr];
              return (
                <div key={abbr} className="flex items-center justify-between px-3 py-1.5 border-t border-white/8">
                  <div className="flex items-center gap-2">
                    <TeamLogo abbr={abbr} size={20} />
                    <span className="text-sm font-semibold">{abbr}</span>
                  </div>
                  <span className="text-sm font-mono text-white/80">
                    {r.wins}-{r.losses}
                  </span>
                </div>
              );
            })}
          </div>
        ))}
      </div>

      <div className="text-sm font-bold uppercase tracking-widest text-white/60 mb-3">Playoff Results</div>
      {(["WC", "DIV", "CONF", "SB"] as const).map((round) => {
        const games = bracket.filter((m) => m.round === round);
        return (
          <div key={round} className="mb-5">
            <div className="text-xs font-bold uppercase tracking-widest text-[#FFC21A] mb-2 text-center">
              {ROUND_LABELS[round]}
            </div>
            <div className={round === "SB" ? "flex justify-center" : "grid grid-cols-2 gap-3"}>
              {games.map((m) => (
                <MatchupRow key={m.id} matchup={m} winner={playoffPicks[m.id]} />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function MatchupRow({ matchup, winner }: { matchup: PlayoffMatchup; winner?: string }) {
  return (
    <div className="flex items-center gap-2 rounded-lg border border-white/12 bg-white/[0.03] px-3 py-2 min-w-[320px]">
      <Side abbr={matchup.away} seed={matchup.awaySeed} winner={winner} align="left" />
      <span className="text-[10px] font-black text-white/40 px-1">{matchup.round === "SB" ? "VS" : "@"}</span>
      <Side abbr={matchup.home} seed={matchup.homeSeed} winner={winner} align="right" />
    </div>
  );
}

function Side({ abbr, seed, winner, align }: { abbr: string | null; seed: number | null; winner?: string; align: "left" | "right" }) {
  const isWinner = !!abbr && winner === abbr;
  const isLoser = !!abbr && !!winner && winner !== abbr;
  const content = abbr ? (
    <>
      <TeamLogo abbr={abbr} size={22} />
      <span className={isWinner ? "text-sm font-bold text-[#FFC21A]" : isLoser ? "text-sm text-white/40" : "text-sm font-semibold"}>
        {abbr}
      </span>
      {seed != null && <span className="text-[10px] font-mono text-white/40">#{seed}</span>}
      {isWinner && <span className="text-[9px] font-black uppercase tracking-widest text-[#FFC21A]">W</span>}
    </>
  ) : (
    <span className="text-sm text-white/30">TBD</span>
  );
  return (
    <div className={`flex-1 flex items-center gap-2 ${align === "right" ? "justify-end flex-row-reverse" : ""}`}>
      {content}
    </div>
  );
}

function TeamLogo({ abbr, size }: { abbr: string; size: number }) {
  return (
    <span
      className="inline-flex items-center justify-center bg-white rounded"
      style={{ width: size, height: size, padding: 2 }}
    >
      <img src={getTeam(abbr).logo} alt={abbr} crossOrigin="anonymous" style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain" }} />
    </span>
  );
}
