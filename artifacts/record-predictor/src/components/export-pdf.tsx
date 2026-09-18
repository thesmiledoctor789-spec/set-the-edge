import { useCallback, useRef, useState } from "react";
import html2canvas from "html2canvas-pro";
import { jsPDF } from "jspdf";
import { Button } from "@/components/ui/button";
import { Download, Loader2 } from "lucide-react";
import {
  AnalyticsEvents,
  UpgradeModal,
  track,
  useAccountGate,
  useEntitlements,
} from "@workspace/access";
import { usePicks } from "@/hooks/use-picks";
import {
  computeRecords,
  computeDivisionStandings,
  computeSeeding,
  buildBracket,
  getTeam,
  type PlayoffMatchup,
} from "@/lib/season";

// Light, print-friendly report styled after clean predictor infographics:
// page 1 = predicted division standings, page 2 = playoff bracket.

const AFC_RED = "#C8102E";
const NFC_BLUE = "#013369";
const WIN_BG = "#d8f5e0";
const WIN_BORDER = "#34a860";

export function ExportPdfButton() {
  const { picks, playoffPicks } = usePicks();
  const { isPremium, isSignedIn } = useEntitlements();
  const { requireAccount, gateModal } = useAccountGate();
  const [exporting, setExporting] = useState(false);
  const [showUpgrade, setShowUpgrade] = useState(false);
  const page1Ref = useRef<HTMLDivElement>(null);
  const page2Ref = useRef<HTMLDivElement>(null);

  const handleExport = useCallback(async () => {
    if (exporting) return;
    track(AnalyticsEvents.seasonPredictorUsed, { action: "export_pdf" });
    const nodes = [page1Ref.current, page2Ref.current].filter(Boolean) as HTMLDivElement[];
    if (nodes.length === 0) return;
    setExporting(true);
    try {
      let pdf: jsPDF | null = null;
      for (const node of nodes) {
        const canvas = await html2canvas(node, {
          useCORS: true,
          backgroundColor: "#ffffff",
          scale: 2,
          logging: false,
        });
        const w = canvas.width / 2;
        const h = canvas.height / 2;
        if (!pdf) {
          pdf = new jsPDF({ orientation: w > h ? "l" : "p", unit: "px", format: [w, h] });
        } else {
          pdf.addPage([w, h], w > h ? "l" : "p");
        }
        pdf.addImage(canvas.toDataURL("image/jpeg", 0.95), "JPEG", 0, 0, w, h);
      }
      pdf?.save("draftiqu-season-prediction.pdf");
    } catch (err) {
      console.error("PDF export failed", err);
      alert("The PDF export didn't finish. Please try again.");
    } finally {
      setExporting(false);
    }
  }, [exporting]);

  const handleClick = useCallback(() => {
    // PDF export is a persistence/premium boundary. Guests must create an
    // account first (soft gate); signed-in non-premium users get upgrade.
    if (!isSignedIn) {
      track(AnalyticsEvents.premiumFeatureClicked, {
        tool: "season-predictor",
        feature: "pdf-export",
      });
      requireAccount("pdf-export");
      return;
    }
    if (!isPremium) {
      setShowUpgrade(true);
      return;
    }
    void handleExport();
  }, [isSignedIn, isPremium, requireAccount, handleExport]);

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={handleClick}
        disabled={exporting}
        className="flex border-border hover:bg-primary/10 hover:text-primary hover:border-primary/40 gap-1.5 px-2.5 sm:px-3"
        title="Save your standings and playoff results as a PDF."
        data-testid="button-export-pdf"
      >
        {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
        PDF
      </Button>
      <UpgradeModal open={showUpgrade} onClose={() => setShowUpgrade(false)} feature="PDF export" />
      {gateModal}
      {/* Off-screen report pages rendered only for export capture */}
      <div className="fixed top-0 -left-[3000px] pointer-events-none" aria-hidden="true">
        <div ref={page1Ref}>
          <DivisionsPage picks={picks} />
        </div>
        <div ref={page2Ref}>
          <PlayoffsPage picks={picks} playoffPicks={playoffPicks} />
        </div>
      </div>
    </>
  );
}

function PageHeader({ subtitle }: { subtitle: string }) {
  return (
    <div className="flex items-center justify-between px-8 py-5" style={{ backgroundColor: "#0d0e14" }}>
      <div className="text-3xl font-black tracking-tight text-white">
        Draft<span style={{ color: "#FFC21A" }}>IQu</span>
      </div>
      <div className="text-right">
        <div className="text-xl font-black text-white">NFL Season Predictor</div>
        <div className="text-sm font-semibold" style={{ color: "#FFC21A" }}>{subtitle}</div>
      </div>
    </div>
  );
}

function DivisionsPage({ picks }: { picks: Record<string, string> }) {
  const records = computeRecords(picks);
  const standings = computeDivisionStandings(picks, records);
  const afc = standings.filter((s) => s.conference === "AFC");
  const nfc = standings.filter((s) => s.conference === "NFC");

  return (
    <div className="w-[760px] bg-white text-[#1a1a2e] font-sans" style={{ border: "1px solid #d0d4dc" }}>
      <PageHeader subtitle="My Predicted Standings 2026" />
      <div className="grid grid-cols-2 gap-x-8 gap-y-6 px-8 py-7">
        {[0, 1, 2, 3].map((i) => (
          <DivisionCards key={i} left={afc[i]} right={nfc[i]} records={records} index={i} />
        ))}
      </div>
      <div className="pb-5 text-center text-xs text-[#8a8f9c]">DraftIQu Season Record Predictor</div>
    </div>
  );
}

function DivisionCards({
  left,
  right,
  records,
  index,
}: {
  left: { conference: string; division: string; teams: string[] };
  right: { conference: string; division: string; teams: string[] };
  records: Record<string, { wins: number; losses: number; ties: number }>;
  index: number;
}) {
  void index;
  return (
    <>
      <DivisionTable standing={left} records={records} color={AFC_RED} />
      <DivisionTable standing={right} records={records} color={NFC_BLUE} />
    </>
  );
}

function DivisionTable({
  standing,
  records,
  color,
}: {
  standing: { conference: string; division: string; teams: string[] };
  records: Record<string, { wins: number; losses: number; ties: number }>;
  color: string;
}) {
  return (
    <div style={{ border: "1px solid #d0d4dc" }}>
      <div className="py-1.5 text-center text-sm font-black uppercase tracking-wider text-white" style={{ backgroundColor: color }}>
        {standing.conference} {standing.division}
      </div>
      <div
        className="grid items-center px-4 py-1 text-[11px] font-black uppercase tracking-wider text-[#5a5f6c]"
        style={{ gridTemplateColumns: "24px 40px 1fr 64px", backgroundColor: "#f2f4f7", borderBottom: "1px solid #e2e5ea" }}
      >
        <span>#</span>
        <span />
        <span>Team</span>
        <span className="text-right">Rec</span>
      </div>
      {standing.teams.map((abbr, i) => {
        const r = records[abbr];
        return (
          <div
            key={abbr}
            className="grid items-center px-4 py-2"
            style={{ gridTemplateColumns: "24px 40px 1fr 64px", borderBottom: i < standing.teams.length - 1 ? "1px solid #eef0f4" : "none" }}
          >
            <span className="text-sm font-bold text-[#5a5f6c]" style={{ lineHeight: "26px" }}>{i + 1}</span>
            <TeamLogo abbr={abbr} size={26} />
            <span className="text-base font-bold" style={{ lineHeight: "26px" }}>{abbr}</span>
            <span className="text-right text-base font-bold" style={{ color: standing.conference === "AFC" ? AFC_RED : NFC_BLUE }}>
              {r.wins} - {r.losses}{r.ties ? ` - ${r.ties}` : ''}
            </span>
          </div>
        );
      })}
    </div>
  );
}

const ROUND_LABELS: Record<PlayoffMatchup["round"], string> = {
  WC: "Wild Card Round",
  DIV: "Divisional Playoffs",
  CONF: "Conference Championship",
  SB: "Super Bowl",
};

function PlayoffsPage({ picks, playoffPicks }: { picks: Record<string, string>; playoffPicks: Record<string, string> }) {
  const records = computeRecords(picks);
  const seeding = computeSeeding(picks, records);
  const bracket = buildBracket(seeding, playoffPicks);

  const byRoundConf = (round: PlayoffMatchup["round"], conf: string) =>
    bracket.filter((m) => m.round === round && m.conference === conf);
  const sb = bracket.find((m) => m.round === "SB");
  const champion = playoffPicks["SB"];

  return (
    <div className="w-[760px] bg-white text-[#1a1a2e] font-sans" style={{ border: "1px solid #d0d4dc" }}>
      <PageHeader subtitle="My Playoff Predictions 2026" />
      {/* Conference banner */}
      <div className="grid grid-cols-2">
        <div className="py-2 text-center text-lg font-black tracking-widest text-white" style={{ backgroundColor: AFC_RED }}>
          AFC
        </div>
        <div className="py-2 text-center text-lg font-black tracking-widest text-white" style={{ backgroundColor: NFC_BLUE }}>
          NFC
        </div>
      </div>

      <div className="px-8 py-6">
        {(["WC", "DIV", "CONF"] as const).map((round) => (
          <div key={round} className="mb-6">
            <div className="mb-3 text-center text-lg font-bold italic">{ROUND_LABELS[round]}</div>
            <div className="grid grid-cols-2 gap-x-10" style={{ position: "relative" }}>
              <div
                style={{ position: "absolute", left: "50%", top: 0, bottom: 0, width: 1, backgroundColor: "#c6cad2" }}
              />
              {(["AFC", "NFC"] as const).map((conf) => (
                <div key={conf} className="flex flex-col gap-3">
                  {byRoundConf(round, conf).map((m) => (
                    <BracketMatchup key={m.id} matchup={m} winner={playoffPicks[m.id]} />
                  ))}
                </div>
              ))}
            </div>
          </div>
        ))}

        {sb && (
          <div className="mb-2">
            <div className="mb-3 text-center text-lg font-bold italic">{ROUND_LABELS.SB}</div>
            <div className="flex justify-center">
              <BracketMatchup matchup={sb} winner={champion} superBowl />
            </div>
          </div>
        )}

        {champion && (
          <div className="mt-5 flex items-center justify-center gap-3 rounded-md py-3" style={{ backgroundColor: "#fff7dd", border: `1px solid #e8c84a` }}>
            <TeamLogo abbr={champion} size={34} />
            <div>
              <div className="text-[10px] font-black uppercase tracking-widest text-[#a07d00]">Super Bowl Champion</div>
              <div className="text-lg font-black">{getTeam(champion).name}</div>
            </div>
          </div>
        )}
      </div>
      <div className="pb-5 text-center text-xs text-[#8a8f9c]">DraftIQu Season Record Predictor</div>
    </div>
  );
}

function BracketMatchup({ matchup, winner, superBowl }: { matchup: PlayoffMatchup; winner?: string; superBowl?: boolean }) {
  return (
    <div className="flex items-center justify-center gap-3">
      <SeedBox abbr={matchup.away} seed={matchup.awaySeed} winner={winner} seedSide="left" />
      <span className="text-sm font-bold text-[#5a5f6c]">{superBowl ? "vs" : "@"}</span>
      <SeedBox abbr={matchup.home} seed={matchup.homeSeed} winner={winner} seedSide="right" />
    </div>
  );
}

function SeedBox({
  abbr,
  seed,
  winner,
  seedSide,
}: {
  abbr: string | null;
  seed: number | null;
  winner?: string;
  seedSide: "left" | "right";
}) {
  const isWinner = !!abbr && winner === abbr;
  const seedLabel = seed != null ? <span className="text-xs font-bold text-[#5a5f6c]">#{seed}</span> : null;
  return (
    <div
      className="flex items-center gap-2 px-3 py-2"
      style={{
        minWidth: 136,
        justifyContent: "space-between",
        backgroundColor: isWinner ? WIN_BG : "#ffffff",
        border: `2px solid ${isWinner ? WIN_BORDER : "#d0d4dc"}`,
        borderRadius: 4,
        whiteSpace: "nowrap",
      }}
    >
      {seedSide === "left" && seedLabel}
      {abbr ? (
        <span className="flex items-center gap-1.5" style={{ flexShrink: 0 }}>
          <TeamLogo abbr={abbr} size={30} plain />
          <span className="text-sm font-black" style={{ whiteSpace: "nowrap" }}>{abbr}</span>
        </span>
      ) : (
        <span className="text-sm text-[#9aa0ac]">TBD</span>
      )}
      {seedSide === "right" && seedLabel}
    </div>
  );
}

function TeamLogo({ abbr, size, plain }: { abbr: string; size: number; plain?: boolean }) {
  // html2canvas mis-renders flex-centered images (drawn above the text line).
  // Classic inline-block + vertical-align:middle inside a line box of the same
  // height renders identically in the DOM and in the canvas export.
  const inner = plain ? size : size - 4;
  return (
    <span
      style={{
        display: "inline-block",
        width: size,
        height: size,
        lineHeight: `${size}px`,
        textAlign: "center",
        flexShrink: 0,
        fontSize: 0,
      }}
    >
      <img
        src={getTeam(abbr).logo}
        alt={abbr}
        crossOrigin="anonymous"
        width={inner}
        height={inner}
        style={{
          display: "inline-block",
          verticalAlign: "middle",
          objectFit: "contain",
          // html2canvas draws text ~3px lower than the browser; nudge logos to match
          position: "relative",
          top: 3,
        }}
      />
    </span>
  );
}
