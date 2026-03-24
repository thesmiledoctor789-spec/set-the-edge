import { useState } from "react";
import { motion } from "framer-motion";
import { useDraft } from "@/context/DraftContext";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Settings, Play, ShieldAlert } from "lucide-react";

export function DraftSetup() {
  const { startDraft } = useDraft();
  const [position, setPosition] = useState<number>(1);
  const [teams, setTeams] = useState<number>(12);
  const [rounds, setRounds] = useState<number>(18); // Underdog is typically 18 now for standard BB

  const handleStart = () => {
    startDraft(position, teams, rounds);
  };

  return (
    <div className="min-h-[80vh] flex items-center justify-center p-4">
      <motion.div 
        initial={{ opacity: 0, y: 20, scale: 0.95 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.4, ease: "easeOut" }}
        className="w-full max-w-md"
      >
        <Card className="glass-panel border-primary/20 shadow-primary/10 shadow-2xl relative overflow-hidden">
          <div className="absolute top-0 inset-x-0 h-1 bg-gradient-to-r from-primary via-accent to-primary"></div>
          
          <CardHeader className="text-center pb-8 pt-8">
            <div className="mx-auto bg-primary/10 w-16 h-16 rounded-full flex items-center justify-center mb-4 border border-primary/20">
              <Settings className="w-8 h-8 text-primary" />
            </div>
            <CardTitle className="text-3xl font-display">Draft Setup</CardTitle>
            <CardDescription className="text-base mt-2">
              Configure your room settings to start the live analytics overlay.
            </CardDescription>
          </CardHeader>
          
          <CardContent className="space-y-6">
            <div className="space-y-3">
              <label className="text-sm font-medium text-foreground flex justify-between">
                <span>Draft Position</span>
                <span className="text-primary font-display font-bold">{position}</span>
              </label>
              <input 
                type="range" 
                min="1" max={teams} 
                value={position} 
                onChange={(e) => setPosition(parseInt(e.target.value))}
                className="w-full accent-primary h-2 bg-secondary rounded-lg appearance-none cursor-pointer"
              />
              <div className="flex justify-between text-xs text-muted-foreground px-1">
                <span>1.01</span>
                <span>1.{teams < 10 ? `0${teams}` : teams}</span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4 pt-2">
              <div className="space-y-2">
                <label className="text-sm font-medium text-muted-foreground">Total Teams</label>
                <select 
                  value={teams}
                  onChange={(e) => {
                    const newTeams = parseInt(e.target.value);
                    setTeams(newTeams);
                    if (position > newTeams) setPosition(newTeams);
                  }}
                  className="w-full bg-background border border-border rounded-lg px-3 py-2.5 text-foreground focus:ring-2 focus:ring-primary/50 outline-none"
                >
                  <option value="6">6 Teams</option>
                  <option value="10">10 Teams</option>
                  <option value="12">12 Teams</option>
                  <option value="14">14 Teams</option>
                </select>
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium text-muted-foreground">Total Rounds</label>
                <select 
                  value={rounds}
                  onChange={(e) => setRounds(parseInt(e.target.value))}
                  className="w-full bg-background border border-border rounded-lg px-3 py-2.5 text-foreground focus:ring-2 focus:ring-primary/50 outline-none"
                >
                  <option value="18">18 Rounds (Standard)</option>
                  <option value="20">20 Rounds</option>
                </select>
              </div>
            </div>

            <div className="bg-yellow-500/10 border border-yellow-500/30 rounded-lg p-3 flex gap-3 mt-4">
              <ShieldAlert className="w-5 h-5 text-yellow-400 shrink-0 mt-0.5" />
              <p className="text-xs text-yellow-200">
                Keep this window open next to your active draft room. You will manually input your picks as they happen.
              </p>
            </div>

            <button 
              onClick={handleStart}
              className="w-full mt-4 bg-gradient-to-r from-primary to-accent hover:from-primary/90 hover:to-accent/90 text-white font-semibold py-4 rounded-xl shadow-lg shadow-primary/25 hover:shadow-primary/40 transition-all active:scale-[0.98] flex items-center justify-center gap-2 group"
            >
              <Play className="w-5 h-5 group-hover:translate-x-1 transition-transform" />
              Start Draft Overlay
            </button>
          </CardContent>
        </Card>
      </motion.div>
    </div>
  );
}
