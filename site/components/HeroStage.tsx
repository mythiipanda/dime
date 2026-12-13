import { bostonTax as example } from "../../frontend/lib/boston-tax";

export function HeroStage() {
  return (
    <section id="example" aria-labelledby="example-title" className="editorial-backdrop-slate scroll-mt-20 rounded-3xl px-5 py-6 sm:p-12">
      <div className="relative z-10 grid items-start gap-5 lg:grid-cols-2 lg:gap-16">
        <div className="contents lg:block">
          <p className="text-sm text-ink-2">Boston Celtics · {example.season} · {example.date}</p>
          <h2 id="example-title" className="max-w-sm text-3xl lg:mt-5 font-bold leading-tight tracking-tight sm:text-4xl">{example.question}</h2>
          <p className="order-last max-w-sm text-base leading-relaxed text-ink-2 lg:mt-5">{example.note}</p>
        </div>
        <div>
          <p className="text-lg text-ink-2">
            <strong className="mr-2 font-display text-4xl font-bold tracking-tight text-ink tabular-nums sm:text-5xl">{example.gap}</strong>
            below the tax line
          </p>
          <div aria-hidden="true" className="mt-4 sm:mt-7 h-2 bg-white/20">
            <div className="h-full bg-ink" style={{ width: `${example.share * 100}%` }} />
          </div>
          <dl className="mt-3 flex justify-between gap-4 text-sm text-ink-2">
            <div><dt>Committed payroll</dt><dd className="mt-1 text-xl font-bold text-ink tabular-nums">{example.payroll}</dd></div>
            <div className="text-right"><dt>Luxury tax</dt><dd className="mt-1 text-xl font-bold text-ink tabular-nums">{example.tax}</dd></div>
          </dl>
          <details className="mt-4">
            <summary className="cursor-pointer py-3 text-[15px] underline underline-offset-4">Inspect {example.rows.length} contracts</summary>
            <table className="w-full text-left text-sm leading-7 tabular-nums">
              <caption className="sr-only">Boston contracts, {example.season}</caption>
              <tbody>{example.rows.map(row => (
                <tr key={row.player}>
                  <th scope="row" className="font-normal">{row.player}{"option" in row && <span className="ml-1 text-ink-2">(option)</span>}</th>
                  <td className="text-right">{row.salary}</td>
                </tr>
              ))}</tbody>
            </table>
          </details>
          <p className="mt-1 text-sm leading-relaxed text-ink-2">{example.source}</p>
        </div>
      </div>
    </section>
  );
}
