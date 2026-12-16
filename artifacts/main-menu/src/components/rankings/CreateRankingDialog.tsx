import { useEffect } from "react";
import * as React from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { useCreateRankingSet, RankingSetMode, RankingSetScoringFormat } from "@workspace/api-client-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AlertCircle } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

import { getApiErrorMessage } from "@/lib/api-errors";
import { Link } from "wouter";

const formSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(120),
  mode: z.enum([RankingSetMode.DRAFT, RankingSetMode.REST_OF_SEASON, RankingSetMode.WEEKLY]),
  scoringFormat: z.enum([RankingSetScoringFormat.PPR, RankingSetScoringFormat.HALF_PPR, RankingSetScoringFormat.STANDARD]),
  season: z.coerce.number().int().min(2000).max(2100),
  week: z.coerce.number().int().min(1).max(18).optional().nullable(),
}).refine(data => {
  if (data.mode === RankingSetMode.WEEKLY) {
    return data.week != null && data.week >= 1 && data.week <= 18;
  }
  return true;
}, {
  message: "Week is required for Weekly mode",
  path: ["week"],
});

type FormValues = z.infer<typeof formSchema>;

interface CreateRankingDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess: (id: string, newSet: any) => void;
}

export function CreateRankingDialog({ open, onOpenChange, onSuccess }: CreateRankingDialogProps) {
  const currentYear = new Date().getFullYear();
  
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      name: "",
      mode: RankingSetMode.DRAFT,
      scoringFormat: RankingSetScoringFormat.PPR,
      season: currentYear,
      week: 1,
    },
  });

  const mode = form.watch("mode");
  const createMutation = useCreateRankingSet();
  const isSubmittingRef = React.useRef(false);

  useEffect(() => {
    if (open) {
      createMutation.reset();
    } else {
      form.reset();
    }
  }, [open, form]); // omit createMutation from deps to avoid loop on reset

  const onSubmit = (data: FormValues) => {
    if (createMutation.isPending || isSubmittingRef.current) return;
    isSubmittingRef.current = true;

    // If not weekly, week must be undefined or null for API
    const weekValue = data.mode === RankingSetMode.WEEKLY ? data.week : null;
    
    createMutation.mutate({
      data: {
        name: data.name,
        mode: data.mode,
        scoringFormat: data.scoringFormat,
        season: data.season,
        week: weekValue,
      }
    }, {
      onSuccess: (response) => {
        isSubmittingRef.current = false;
        onSuccess(response.set.id, response);
      },
      onError: () => {
        isSubmittingRef.current = false;
      }
    });
  };

  const isPending = createMutation.isPending || isSubmittingRef.current;
  const isError = createMutation.isError;
  
  const rawError = createMutation.error as any;
  let errorMessage = getApiErrorMessage(
    rawError,
    "Failed to create ranking set. Please try again. Make sure you are authenticated."
  );
  
  if (rawError && rawError.status === 409) {
    errorMessage = "No compatible Set the Edge baseline snapshot is ready yet. Please try again shortly.";
  }

  const isAuthError = rawError && (rawError.status === 401 || rawError.status === 403);

  return (
    <Dialog open={open} onOpenChange={isPending ? undefined : onOpenChange}>
      <DialogContent className="sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle>Create Ranking Set</DialogTitle>
          <DialogDescription>
            Create a new ranking set derived from the current Set the Edge market baseline.
          </DialogDescription>
        </DialogHeader>

        {isError && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertTitle>{isAuthError ? "Authentication Required" : "Error"}</AlertTitle>
            <AlertDescription className="flex flex-col gap-2 mt-2">
              <p>{isAuthError ? "Your session has expired or you lack permission." : errorMessage}</p>
              {isAuthError && (
                <div>
                  <Button asChild variant="outline" size="sm" onClick={() => onOpenChange(false)}>
                    <Link href="/sign-in?redirect_url=%2Frankings">Sign in to continue</Link>
                  </Button>
                </div>
              )}
            </AlertDescription>
          </Alert>
        )}

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Name</FormLabel>
                  <FormControl>
                    <Input placeholder="e.g. My 2026 Rankings" disabled={isPending} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <div className="grid grid-cols-2 gap-4">
              <FormField
                control={form.control}
                name="mode"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Mode</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value} disabled={isPending}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder="Select mode" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value={RankingSetMode.DRAFT}>Draft</SelectItem>
                        <SelectItem value={RankingSetMode.REST_OF_SEASON}>Rest of Season</SelectItem>
                        <SelectItem value={RankingSetMode.WEEKLY}>Weekly</SelectItem>
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="scoringFormat"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Scoring</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value} disabled={isPending}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder="Select scoring" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value={RankingSetScoringFormat.PPR}>PPR</SelectItem>
                        <SelectItem value={RankingSetScoringFormat.HALF_PPR}>Half PPR</SelectItem>
                        <SelectItem value={RankingSetScoringFormat.STANDARD}>Standard</SelectItem>
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <FormField
                control={form.control}
                name="season"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Season</FormLabel>
                    <FormControl>
                      <Input type="number" step="1" disabled={isPending} {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {mode === RankingSetMode.WEEKLY && (
                <FormField
                  control={form.control}
                  name="week"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Week</FormLabel>
                      <FormControl>
                        <Input type="number" step="1" min={1} max={18} disabled={isPending} {...field} value={field.value || ""} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              )}
            </div>

            <div className="flex justify-end gap-2 pt-4">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={isPending}>
                Cancel
              </Button>
              <Button type="submit" disabled={isPending}>
                {isPending ? "Creating..." : "Create Ranking"}
              </Button>
            </div>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
