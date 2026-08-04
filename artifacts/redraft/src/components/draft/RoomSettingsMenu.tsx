// Draft Room settings — persisted DISPLAY preferences only.
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import {
  ROOM_SETTING_LABELS,
  setRoomSetting,
  useRoomSettings,
  type RoomSettings,
} from "@/lib/room/roomSettings";
import { Settings2 } from "lucide-react";

const ORDER: (keyof RoomSettings)[] = [
  "showConfidence",
  "showReasons",
  "showDecisionScore",
  "showEngineScores",
  "compactMode",
  "largeText",
];

export function RoomSettingsMenu() {
  const settings = useRoomSettings();
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="font-bold border-border/50"
          data-testid="room-settings"
        >
          <Settings2 className="w-4 h-4 mr-2" />
          Settings
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 space-y-3">
        <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
          Draft Room Display
        </p>
        {ORDER.map((key) => (
          <div key={key} className="flex items-center justify-between gap-3">
            <Label htmlFor={`room-${key}`} className="text-sm">
              {ROOM_SETTING_LABELS[key]}
            </Label>
            <Switch
              id={`room-${key}`}
              data-testid={`room-setting-${key}`}
              checked={settings[key]}
              onCheckedChange={(checked) => setRoomSetting(key, checked)}
            />
          </div>
        ))}
        <p className="text-[11px] text-muted-foreground">
          Display preferences only — recommendations are unaffected.
        </p>
      </PopoverContent>
    </Popover>
  );
}
