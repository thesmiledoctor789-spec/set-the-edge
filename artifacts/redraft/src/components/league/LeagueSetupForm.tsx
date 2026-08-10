import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { 
  League, 
  leagueFormSchema, 
  defaultLeague, 
  leagueSizes, 
  scoringOptions 
} from "@/lib/league";

import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";

interface LeagueSetupFormProps {
  onSubmit: (data: League) => void;
}

export function LeagueSetupForm({ onSubmit }: LeagueSetupFormProps) {
  const form = useForm<League>({
    resolver: zodResolver(leagueFormSchema),
    defaultValues: defaultLeague,
  });

  const scoring = form.watch("scoring");
  const tePremium = form.watch("tePremium");
  
  // Track if user manually touched receptionPoints to avoid overriding their manual edit
  // The simplest rule requested: changing Scoring resets it.
  useEffect(() => {
    if (scoring === "Standard") form.setValue("receptionPoints", 0, { shouldValidate: true });
    if (scoring === "Half PPR") form.setValue("receptionPoints", 0.5, { shouldValidate: true });
    if (scoring === "Full PPR") form.setValue("receptionPoints", 1, { shouldValidate: true });
  }, [scoring, form]);

  const handleSubmit = (data: League) => {
    onSubmit(data);
  };

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(handleSubmit)} className="space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500">
        
        {/* Core Settings */}
        <Card className="glass-panel border-card-border/50">
          <CardHeader className="pb-4">
            <CardTitle>Core Settings</CardTitle>
            <CardDescription>The basics of your league</CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>League Name</FormLabel>
                  <FormControl>
                    <Input placeholder="e.g. The League, Office Redraft 2024" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <FormField
                control={form.control}
                name="size"
                render={({ field }) => (
                  <FormItem className="space-y-3">
                    <FormLabel>League Size</FormLabel>
                    <FormControl>
                      <ToggleGroup 
                        type="single" 
                        value={field.value.toString()} 
                        onValueChange={(val) => val && field.onChange(parseInt(val))}
                        className="justify-start flex-wrap"
                      >
                        {leagueSizes.map((size) => (
                          <ToggleGroupItem 
                            key={size} 
                            value={size.toString()} 
                            className="data-[state=on]:bg-primary data-[state=on]:text-primary-foreground"
                          >
                            {size}
                          </ToggleGroupItem>
                        ))}
                      </ToggleGroup>
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="scoring"
                render={({ field }) => (
                  <FormItem className="space-y-3">
                    <FormLabel>Scoring Format</FormLabel>
                    <FormControl>
                      <ToggleGroup 
                        type="single" 
                        value={field.value} 
                        onValueChange={(val) => val && field.onChange(val)}
                        className="justify-start flex-wrap"
                      >
                        {scoringOptions.map((opt) => (
                          <ToggleGroupItem 
                            key={opt} 
                            value={opt}
                            className="data-[state=on]:bg-primary data-[state=on]:text-primary-foreground"
                          >
                            {opt}
                          </ToggleGroupItem>
                        ))}
                      </ToggleGroup>
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
          </CardContent>
        </Card>

        {/* Roster Construction */}
        <Card className="glass-panel border-card-border/50">
          <CardHeader className="pb-4">
            <CardTitle>Roster Construction</CardTitle>
            <CardDescription>Number of active slots per position</CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-4">
              <FormField
                control={form.control}
                name="qbSlots"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-pos-qb text-xs font-bold uppercase tracking-wider">QB</FormLabel>
                    <FormControl>
                      <Input type="number" min={0} {...field} className="text-center text-lg font-display" />
                    </FormControl>
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="rbSlots"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-pos-rb text-xs font-bold uppercase tracking-wider">RB</FormLabel>
                    <FormControl>
                      <Input type="number" min={0} {...field} className="text-center text-lg font-display" />
                    </FormControl>
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="wrSlots"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-pos-wr text-xs font-bold uppercase tracking-wider">WR</FormLabel>
                    <FormControl>
                      <Input type="number" min={0} {...field} className="text-center text-lg font-display" />
                    </FormControl>
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="teSlots"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-pos-te text-xs font-bold uppercase tracking-wider">TE</FormLabel>
                    <FormControl>
                      <Input type="number" min={0} {...field} className="text-center text-lg font-display" />
                    </FormControl>
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="flexSlots"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-muted-foreground text-xs font-bold uppercase tracking-wider">Flex</FormLabel>
                    <FormControl>
                      <Input type="number" min={0} {...field} className="text-center text-lg font-display" />
                    </FormControl>
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="kSlots"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-muted-foreground text-xs font-bold uppercase tracking-wider">K</FormLabel>
                    <FormControl>
                      <Input type="number" min={0} max={2} {...field} className="text-center text-lg font-display" />
                    </FormControl>
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="defSlots"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-muted-foreground text-xs font-bold uppercase tracking-wider">DST</FormLabel>
                    <FormControl>
                      <Input type="number" min={0} max={2} {...field} className="text-center text-lg font-display" />
                    </FormControl>
                  </FormItem>
                )}
              />
            </div>
            
            <Separator className="bg-border/50" />
            
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 items-center">
              <FormField
                control={form.control}
                name="superflex"
                render={({ field }) => (
                  <FormItem className="flex flex-row items-center justify-between rounded-lg border border-border/50 bg-background/50 p-4 shadow-sm">
                    <div className="space-y-0.5">
                      <FormLabel className="text-base font-semibold">Superflex</FormLabel>
                      <FormDescription>
                        Allow QB in Flex spots
                      </FormDescription>
                    </div>
                    <FormControl>
                      <Switch
                        checked={field.value}
                        onCheckedChange={field.onChange}
                      />
                    </FormControl>
                  </FormItem>
                )}
              />
              
              <FormField
                control={form.control}
                name="benchSpots"
                render={({ field }) => (
                  <FormItem className="flex flex-row items-center gap-4 rounded-lg border border-border/50 bg-background/50 p-4 shadow-sm">
                    <div className="flex-1 space-y-0.5">
                      <FormLabel className="text-base font-semibold">Bench Spots</FormLabel>
                      <FormDescription>
                        Reserve roster limits
                      </FormDescription>
                    </div>
                    <FormControl>
                      <Input type="number" min={0} {...field} className="w-20 text-center" />
                    </FormControl>
                  </FormItem>
                )}
              />
            </div>
          </CardContent>
        </Card>

        {/* Point Settings */}
        <Card className="glass-panel border-card-border/50">
          <CardHeader className="pb-4">
            <CardTitle>Point Settings</CardTitle>
            <CardDescription>Custom scoring rules (TE premium, 6pt passing TDs, etc.)</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-4">
              <FormField
                control={form.control}
                name="passingTds"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-xs">Pass TD Points</FormLabel>
                    <FormControl>
                      <Input type="number" step="0.5" {...field} />
                    </FormControl>
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="passingYards"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-xs">Pass Yds / Pt</FormLabel>
                    <FormControl>
                      <Input type="number" step="1" {...field} />
                    </FormControl>
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="rushYards"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-xs">Rush Yds / Pt</FormLabel>
                    <FormControl>
                      <Input type="number" step="1" {...field} />
                    </FormControl>
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="receivingYards"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-xs">Rec Yds / Pt</FormLabel>
                    <FormControl>
                      <Input type="number" step="1" {...field} />
                    </FormControl>
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="receptionPoints"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-xs">Pts / Reception</FormLabel>
                    <FormControl>
                      <Input 
                        type="number" 
                        step="0.5" 
                        {...field} 
                        className="border-primary/40 focus-visible:ring-primary/50" 
                      />
                    </FormControl>
                    <FormDescription className="text-[10px] text-primary/70 font-medium">
                      Auto-synced
                    </FormDescription>
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="rushingTds"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-xs">Rush TD Points</FormLabel>
                    <FormControl>
                      <Input type="number" step="0.5" {...field} />
                    </FormControl>
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="receivingTds"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-xs">Rec TD Points</FormLabel>
                    <FormControl>
                      <Input type="number" step="0.5" {...field} />
                    </FormControl>
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="interceptions"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-xs">INT Points</FormLabel>
                    <FormControl>
                      <Input type="number" step="0.5" {...field} />
                    </FormControl>
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="fumblesLost"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-xs">Fumble Lost Points</FormLabel>
                    <FormControl>
                      <Input type="number" step="0.5" {...field} />
                    </FormControl>
                  </FormItem>
                )}
              />
            </div>

            <Separator className="my-6 bg-border/50" />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 items-center">
              <FormField
                control={form.control}
                name="tePremium"
                render={({ field }) => (
                  <FormItem className="flex flex-row items-center justify-between rounded-lg border border-border/50 bg-background/50 p-4 shadow-sm">
                    <div className="space-y-0.5">
                      <FormLabel className="text-base font-semibold">TE Premium</FormLabel>
                      <FormDescription>
                        Bonus points per TE reception
                      </FormDescription>
                    </div>
                    <FormControl>
                      <Switch
                        checked={field.value}
                        onCheckedChange={field.onChange}
                      />
                    </FormControl>
                  </FormItem>
                )}
              />

              {tePremium && (
                <FormField
                  control={form.control}
                  name="tePremiumBonus"
                  render={({ field }) => (
                    <FormItem className="flex flex-row items-center gap-4 rounded-lg border border-primary/30 bg-primary/5 p-4 shadow-sm animate-in fade-in slide-in-from-left-2 duration-300">
                      <div className="flex-1 space-y-0.5">
                        <FormLabel className="text-base font-semibold">TE Bonus / Reception</FormLabel>
                        <FormDescription>
                          Added on top of Pts / Reception
                        </FormDescription>
                      </div>
                      <FormControl>
                        <Input type="number" step="0.5" min={0} {...field} className="w-20 text-center" />
                      </FormControl>
                    </FormItem>
                  )}
                />
              )}
            </div>
          </CardContent>
        </Card>

        <Button type="submit" size="lg" className="w-full font-bold text-base h-14 font-display">
          Create League
        </Button>
      </form>
    </Form>
  );
}
