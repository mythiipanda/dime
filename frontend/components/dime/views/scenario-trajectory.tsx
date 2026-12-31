import { formatMoneyCompact } from "@/lib/money";
import type { ProjectionSeason } from "@/lib/planner";

function trajectoryMargin(payroll: number, line: number | null | undefined): { amount: string; direction: string } | null {
  if (line == null || !Number.isFinite(line)) return null;
  const margin = line - payroll;
  return { amount: formatMoneyCompact(Math.abs(margin)), direction: margin < 0 ? "over" : margin > 0 ? "below" : "even" };
}

function TrajectoryMarginCell({ payroll, line }: { payroll: number; line: number | null | undefined }) {
  const margin = trajectoryMargin(payroll, line);
  if (!margin) return <span className="text-ink-3">–</span>;
  return <span className="grid justify-items-end whitespace-nowrap leading-none">
    <span className="text-ui tabular-nums text-ink-2">{margin.amount}</span>{" "}
    <span className="mt-1 text-meta leading-none text-ink-3">{margin.direction}</span>
  </span>;
}

export function TrajectoryPreview({ seasons }: { seasons: ProjectionSeason[] }) {
  return <div className="mt-3 overflow-x-auto overscroll-x-contain [contain:paint] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent-ink" role="region" aria-label="Baseline payroll trajectory" tabIndex={0}>
    <table className="w-full min-w-[19rem] table-fixed border-collapse">
      <thead>
        <tr>
          <th scope="col" className="w-20 border-b border-line-strong pb-2 pr-2 text-left text-meta font-semibold text-ink-3 sm:w-24">Season</th>
          <th scope="col" className="border-b border-line-strong pb-2 px-1 text-right text-meta font-semibold text-ink-3 sm:px-2">Payroll</th>
          <th scope="col" className="border-b border-line-strong pb-2 px-1 text-right text-meta font-semibold text-ink-3 sm:px-2">vs. tax</th>
          <th scope="col" className="border-b border-line-strong pb-2 px-1 text-right text-meta font-semibold text-ink-3 sm:px-2">vs. <span className="whitespace-nowrap">apron 1</span></th>
          <th scope="col" className="w-11 border-b border-line-strong pb-2 pl-1 text-right text-meta font-semibold text-ink-3 sm:w-14 sm:pl-2">Roster</th>
        </tr>
      </thead>
      <tbody>
        {seasons.map((season, index) => <tr key={`${season.season}-${index}`}>
          <th scope="row" className="border-t border-line py-2 pr-2 text-left align-top">
            <span className="block whitespace-nowrap text-ui font-semibold tabular-nums text-ink">{season.season}</span>
          </th>
          <td className="border-t border-line px-1 py-2 text-right align-top ds-data-cell font-semibold text-ink whitespace-nowrap sm:px-2">{formatMoneyCompact(season.pay_after)}</td>
          <td className="border-t border-line px-1 py-2 text-right align-top sm:px-2"><TrajectoryMarginCell payroll={season.pay_after} line={season.lines?.tax} /></td>
          <td className="border-t border-line px-1 py-2 text-right align-top sm:px-2"><TrajectoryMarginCell payroll={season.pay_after} line={season.lines?.apron1} /></td>
          <td className="border-t border-line py-2 pl-1 text-right align-top text-ui tabular-nums text-ink-2 whitespace-nowrap sm:pl-2">{Number.isFinite(season.roster_after) ? season.roster_after : "–"}</td>
        </tr>)}
      </tbody>
    </table>
  </div>;
}
