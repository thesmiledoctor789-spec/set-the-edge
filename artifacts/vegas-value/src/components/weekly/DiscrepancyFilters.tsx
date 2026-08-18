// Filter controls for the Top-10 discrepancy panel. Category / Type / Sportsbook
// are all rendered as button chips (avoids portal complexity, keeps everything
// testable) and drive SERVER-SIDE query params so the Top 10 is re-ranked per
// filter. Neutral labels only. bet365 is always offered but may return an empty
// result — the panel shows an honest empty state in that case.
import { Button } from "@/components/ui/button";
import {
  BOOK_FILTER_OPTIONS,
  CATEGORY_FILTER_OPTIONS,
  TYPE_FILTER_OPTIONS,
  type DiscrepancyFilters as Filters,
} from "@/lib/weekly/discrepancyModels";

function ChipGroup<T extends string>({
  legend,
  testIdPrefix,
  options,
  value,
  onChange,
}: {
  legend: string;
  testIdPrefix: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="mr-0.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground/70">
        {legend}
      </span>
      {options.map((opt) => (
        <Button
          key={opt.value}
          size="sm"
          variant={value === opt.value ? "default" : "outline"}
          className="h-7 text-xs font-bold"
          onClick={() => onChange(opt.value)}
          data-testid={`${testIdPrefix}-${opt.value}`}
          aria-pressed={value === opt.value}
        >
          {opt.label}
        </Button>
      ))}
    </div>
  );
}

export function DiscrepancyFilters({
  filters,
  onChange,
}: {
  filters: Filters;
  onChange: (next: Filters) => void;
}) {
  return (
    <div
      className="flex flex-col gap-2 rounded-md border border-border/50 bg-background/40 px-3 py-2"
      data-testid="discrepancy-filters"
    >
      <ChipGroup
        legend="Market"
        testIdPrefix="discrepancy-filter-category"
        options={CATEGORY_FILTER_OPTIONS}
        value={filters.category}
        onChange={(category) => onChange({ ...filters, category })}
      />
      <ChipGroup
        legend="Type"
        testIdPrefix="discrepancy-filter-type"
        options={TYPE_FILTER_OPTIONS}
        value={filters.type}
        onChange={(type) => onChange({ ...filters, type })}
      />
      <ChipGroup
        legend="Book"
        testIdPrefix="discrepancy-filter-book"
        options={BOOK_FILTER_OPTIONS}
        value={filters.book}
        onChange={(book) => onChange({ ...filters, book })}
      />
    </div>
  );
}
