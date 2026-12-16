import { useCallback, useState } from "react";
import { Button } from "@/components/ui/button";
import { ImageDown, Loader2 } from "lucide-react";
import {
  AnalyticsEvents,
  UpgradeModal,
  track,
  useAccountGate,
  useEntitlements,
} from "@workspace/access";
import { usePicks } from "@/hooks/use-picks";
import { SCHEDULE } from "@/data/season2026";
import { predictionGraphicBlob } from "@/lib/prediction-graphic";

const SEASON = SCHEDULE.length ? new Date(SCHEDULE[0].date).getFullYear() : 2026;
const FILE_NAME = `set-the-edge-season-prediction-${SEASON}.png`;

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ExportImageButton() {
  const { picks, playoffPicks } = usePicks();
  const { isPremium, isSignedIn } = useEntitlements();
  const { requireAccount, gateModal } = useAccountGate();
  const [exporting, setExporting] = useState(false);
  const [showUpgrade, setShowUpgrade] = useState(false);

  const handleExport = useCallback(async () => {
    if (exporting) return;
    track(AnalyticsEvents.seasonPredictorUsed, { action: "export_png" });
    setExporting(true);
    try {
      const blob = await predictionGraphicBlob({ picks, playoffPicks, season: SEASON });
      download(blob, FILE_NAME);
    } catch (err) {
      console.error("Image export failed", err);
      alert("The image didn't finish saving. Please try again.");
    } finally {
      setExporting(false);
    }
  }, [exporting, picks, playoffPicks]);

  const handleClick = useCallback(() => {
    // Export is a persistence/premium boundary. Guests must create an
    // account first (soft gate); signed-in non-premium users get upgrade.
    if (!isSignedIn) {
      track(AnalyticsEvents.premiumFeatureClicked, {
        tool: "season-predictor",
        feature: "image-export",
      });
      requireAccount("image-export");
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
        title="Save your standings and playoff picks as an image."
        data-testid="button-export-image"
      >
        {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ImageDown className="w-3.5 h-3.5" />}
        PNG
      </Button>
      <UpgradeModal open={showUpgrade} onClose={() => setShowUpgrade(false)} feature="Image export" />
      {gateModal}
    </>
  );
}
