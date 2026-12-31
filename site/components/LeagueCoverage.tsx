import { nbaTeams } from "../../frontend/lib/teams";

export async function LeagueCoverage() {
  return (
    <section aria-labelledby="teams-title" className="league">
      <h2 id="teams-title">Dime’s private warehouse covers all {nbaTeams.length} NBA teams</h2>
      <ul className="grid grid-cols-6 items-center justify-items-center gap-x-3 gap-y-5 sm:grid-cols-10 sm:gap-y-7">
        {await Promise.all(nbaTeams.map(async ({ name, abbr }) => {
          const logo = await import(`../../frontend/public/teams/${abbr}.webp`);
          return (
            <li key={abbr}>
              <img src={logo.default.src} alt={name} title={name} width={56} height={56} loading="lazy" />
            </li>
          );
        }))}
      </ul>
    </section>
  );
}
