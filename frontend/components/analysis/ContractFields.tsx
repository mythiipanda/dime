"use client";

import { useId, type ComponentProps } from "react";
import { Select } from "@/components/ds/Select";
import { TextField } from "@/components/ds/TextField";
import { contractGroups, money, salaryUnit, salaryUnits, spendingLimit, type ContractMapping } from "@/lib/contracts";
import type { SourceSnapshot } from "@/lib/integrations";
import { identifierColumn, playerRows } from "@/lib/table-analysis";

export function SpendingLimitField({ value, change, describedBy, disabled, required }: {
  value: string;
  change: (text: string) => void;
  describedBy: string;
  disabled?: boolean;
  required?: boolean;
}) {
  const amount = spendingLimit(value);
  return <TextField className="tabular-nums text-ink" inputMode="numeric" value={value}
    disabled={disabled} required={required} placeholder={required ? undefined : "Optional"}
    aria-describedby={describedBy} aria-invalid={amount === null || (!!required && amount === undefined)}
    onFocus={event => event.target.select()} onChange={event => change(event.target.value)}
    onBlur={() => { if (amount) change(money(amount)); }} />;
}

export function SelectField({ label, ...props }: ComponentProps<typeof Select> & { label: string }) {
  const id = useId();
  return <div className="grid min-w-0 content-start gap-1">
    <span className="truncate text-meta font-medium text-ink-2" id={id}>{label}</span>
    <Select aria-labelledby={id} className="gap-1 @max-sm:px-2! @md:gap-3"
      contentClassName="min-w-[min(20rem,calc(100vw-2rem))] [&_.truncate]:whitespace-normal [&_.truncate]:[overflow-wrap:anywhere] [&_[role=option]]:shrink-0"
      {...props} />
  </div>;
}

type Props = {
  source: SourceSnapshot;
  mapping: ContractMapping;
  change: (next: ContractMapping) => void;
  disabled: boolean;
};

export function ContractFields({ source, mapping, change, disabled }: Props) {
  const options = source.columns.filter(column => !identifierColumn(column)).map(value => ({ value, label: value }));
  const players = playerRows(source.rows, mapping.player);
  return <div className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))]">
    <SelectField label="Player column" disabled={disabled} options={options} value={mapping.player}
      onValueChange={player => change({ ...mapping, player })} />
    <SelectField label="Salary column" disabled={disabled} options={options} value={mapping.salary}
      onValueChange={salary => change({ ...mapping, salary, units: salaryUnit(source, salary) })} />
    <SelectField label="Salary unit (USD)" disabled={disabled} value={mapping.units} options={salaryUnits}
      onValueChange={value => change({ ...mapping, units: salaryUnits.find(unit => unit.value === value)?.value ?? "" })} />
    {contractGroups(source, players.rows).map(({ column, options }) =>
      <SelectField key={column} label={column} disabled={disabled} value={mapping.filters[column] ?? ""}
        options={options.map(value => ({ value: String(value), label: String(value) }))}
        onValueChange={value => change({ ...mapping, filters: { ...mapping.filters, [column]: value } })} />)}
    {players.totals > 0 && <p className="col-span-full text-meta text-ink-2" role="status">
      Excluded {players.totals} {players.totals === 1 ? "row labeled as a total" : "rows labeled as totals"} from payroll.
    </p>}
  </div>;
}
