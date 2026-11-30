# Two-way contract warehouse annotation specification

## Rule baseline

A player under a two-way contract is not one of the team's 15 standard-contract
roster players. A team may carry up to three two-way players in addition to the
standard roster. While the contract remains a two-way contract, its salary is
excluded from Team Salary, and therefore from the salary-cap, luxury-tax and
apron calculations in Dime's evaluator.

That exclusion ends when the contract is converted to a standard NBA contract.
It does not retroactively erase dead salary created by a different, previously
terminated standard contract.

Dead salary is a separate question from two-way status. When any contract is
terminated, the waiving team remains responsible for protected compensation,
subject to the contract's protection language, amounts already earned, the
universal January 10 cutdown rule, any buyout, any stretch election, and the
prior team's right of set-off from subsequent professional-basketball
compensation. Two-way contracts are usually minimally protected, but protection
is contractual. Do not infer that a two-way salary is either fully guaranteed or
fully non-guaranteed from the base salary alone.

For set-off, subsequent compensation is not limited to a standard NBA contract.
Compensation earned under a two-way contract can be relevant. The calculation
subtracts the applicable minimum salary before halving the remainder, so many
small two-way salaries produce no positive set-off amount, but that is a result
of the calculation rather than a blanket exemption.

## Implementation ownership

Warehouse writes remain cloud-owned. This specification is the contract those
seeders implement; evaluator code must keep working against older warehouses
that lack the newer columns or annotations.

| Component | Owner | Responsibility |
| --- | --- | --- |
| `silver_transactions` | `backend/scripts/seed_transactions.py` movement-feed path | Fetch the NBA player-movement feed, preserve transaction ordering evidence, partition rows into the existing `_season` units, and dedupe exact transaction identities. |
| `silver_salaries` | `backend/scripts/seed_salaries.py` | Own salary-row shape, contract-year columns, row identity, carry-forward rows, `ROW_KIND`, and eventually explicit `two_way`/`dead_money` annotations. |
| `silver_contracts` | `backend/scripts/seed_recent_market.py` contract transform | Own the static contract fallback fields, including `TWO_WAY` and `TERMINATED`. These fields are evidence, not final current-state authority. |
| Cap evaluator | `backend/shared/tools/league/cba_two_way.py` plus its callers | Compatibility reconstruction for incompletely annotated warehouses. It must not require columns that an older warehouse does not have. |

No existing seeder currently owns the full protected-compensation calculation.
That input is unavailable in the warehouse; see the dead-money limits below.
Do not pretend that adding transaction rows alone proves exact dead salary.

## `silver_transactions` output contract

The movement-feed seeder writes these data columns, followed by the normal
warehouse metadata columns `_source`, `_season`, `_fetched_at`, and `_entity`:

| Column | Polars type as written | Meaning |
| --- | --- | --- |
| `txn_date` | `String` | First ten characters (`YYYY-MM-DD`) of `TRANSACTION_DATE`. |
| `txn_type` | `String` | Source `Transaction_Type`, such as `Signing`, `Waive`, `Trade`, `ContractConverted`, or `AwardOnWaivers`. |
| `player` | `String` | Source `PLAYER_SLUG`. It is a slug, not display-name text. |
| `player_id` | `Float64` | Source `PLAYER_ID`. Values are integral in the feed but are currently stored in the feed-native floating representation for compatibility with existing warehouses. |
| `team` | `String` | Source `TEAM_SLUG`. |
| `team_id` | `Float64` | Source `TEAM_ID`, with the same integral-value/floating-storage caveat as `player_id`. |
| `detail` | `String` | Full source `TRANSACTION_DESCRIPTION`. |
| `group_sort` | `String` | Source `GroupSort`, preserved verbatim. For signing, waive, conversion, and waiver-claim rows its trailing integer is the feed's same-date ordering evidence. Trade values are trade identifiers in a different numeric namespace and are not comparable with non-trade ordering identifiers. |
| `additional_sort` | `Float64` | Source `Additional_Sort`, preserved verbatim. It is zero for non-trade rows in the observed feed and nonzero trade metadata for trade rows; it is not cross-type time-of-day evidence. |

The seeder has no separate stable transaction ID. Row identity for dedupe is
the tuple `(txn_date, txn_type, player, player_id, team, team_id, detail)`.
Exact duplicates on that identity are collapsed, keeping the first feed row.
Distinct rows sharing a date, type, player, and team are still possible when
`detail` differs; they must not be collapsed merely because they look unusual.

Replacement ownership is at the existing `(_season, _entity)` unit. That is a
storage replacement key, not transaction identity and not the cap league-year
mapping.

## Season labels versus cap league years

The movement seeder's existing `_season` partition uses the historical October
cutover: a transaction dated in July through September of year `Y` is stored in
the unit ending in year `Y` (for example, August 2026 is `_season='2025-26'`).
This partition is retained for warehouse-write ownership and resume behavior.

For cap reconstruction, `_season` must not be interpreted as the league year.
The evaluator derives league year from `txn_date`: July 1 of year `Y` through
June 30 of year `Y+1` is league year `Y-(Y+1)`. Thus July-September 2026
belongs to 2026-27 even when the storage row says `_season='2025-26'`.

The evaluator's compatibility reconstruction uses a bounded nine-league-year
window: the salary league year plus the eight preceding league years. A two-way
contract can run for one or two seasons, but ordinary standard contracts,
protection tails, and termination evidence can remain relevant for longer.
Older rows are outside the reconstruction window and are not used for this
compatibility path. Reconstructed active two-way state may cover the formation
league year and the following league year at most; it must not exclude standard
salary in a third league year unless explicit current annotation says the row is
two-way. The window is a compatibility bound, not a claim that old dead money
expires; exact multi-year dead money requires explicit dead-money rows.

## Same-date transaction ordering

`txn_date` alone is not a total order. The real feed contains same-date
sign/waive pairs, including Duane Washington Jr. on 2023-07-24 and Didi
Louzada on 2022-10-17.

When `group_sort` and `additional_sort` are present, reconstruction first uses
a deterministic baseline key of:

1. `txn_date`;
2. the trailing integer in `group_sort`, ascending;
3. `additional_sort`, ascending;
4. deterministic text fallbacks (`txn_type`, canonical team, player, detail).

That numeric baseline is only a compatibility ordering key. It is not a claim
that trade and non-trade identifiers share an ordering namespace. After the
baseline is formed, the reconstruction applies exactly one causal correction:
when the same player has both `Trade` and `Waive` rows for the same team on the
same date, the trade rows precede the waive rows because the waiving team must
first have acquired the contract. Relative order within each type remains the
baseline order, rows outside that collision group keep their positions, and no
other same-date ordering is invented.

Older warehouses do not have these columns. The evaluator must therefore omit
missing keys rather than fail. With both keys absent or tied, the deterministic
fallback orders non-claim rows by case-insensitive `txn_type` and places waiver
claims after non-claim rows on the same date, then uses canonical team, player,
and detail. A same-date waive can therefore be paired with its claim regardless
of scan order, while sign/waive ordering remains deterministic. That fallback is
not evidence of the true time of day. Ordering sensitive cases other than the
waive/claim and same-team acquired-before-waive causal pairs remain approximate
until a reseeded warehouse carries `group_sort` and `additional_sort`.

## Transaction state machine needed in the seeder and evaluator fallback

Process transactions chronologically per player, carrying state across season
boundaries until the contract state changes. Do not depend only on rows whose
storage `_season` equals the salary season; continuing two-way contracts often
have no new transaction row in the later season.

Use case-insensitive detail parsing:

- detail containing `to a two-way contract` starts or continues active two-way
  state for the transaction team, for both `Signing` and `ContractConverted`;
- `ContractConverted` detail containing `to an nba contract` ends active
  two-way state and starts standard-contract treatment. The converted contract
  is a standard contract instance from that point forward, so a later waive is
  reconstructed under standard termination rules even when static salary
  inventory carries `ROW_KIND='roster'`;
- any later non-two-way signing ends active two-way state and starts
  standard-contract treatment;
- a waive of the active two-way team ends active two-way state. After that
  waiver, and before any later standard signing or conversion, the player is on
  no team's standard roster;
- a `Trade` row transfers the current active two-way or standard-contract state
  to the transaction team. In the movement feed, a player row's team is the
  receiving team;
- an `AwardOnWaivers` row claims the most recent unclaimed waive. The claimed
  contract continues with the claiming team, so a known two-way state resumes
  as two-way and a known standard state resumes as standard. The claiming team
  assumes current and future contract ownership; rows for the waiving team are
  stale transferred inventory, count for neither roster payroll nor dead money,
  and must not become live again merely because the claiming team later waives
  the contract. If the warehouse has no claiming-team salary row, the evaluator
  must not fabricate one. A claimed waive is not terminated-contract evidence
  for the waiving team;
- preserve every waive event, even when the waived contract was not itself a
  two-way contract, because it is needed to connect later dead-money rows;
- bind a waive to the contract instance active at the waive time. When an
  unclaimed standard or unknown-contract waive is followed by a later standard
  signing or conversion on the same team, that later signing starts a new
  standard-contract instance. The current row counts as roster payroll, while
  the prior waived obligation remains dead-money evidence. An intermediate
  two-way stint does not erase that pairing; conversely, a waive known to apply
  to a two-way contract does not create standard-contract dead-money evidence.

When the waived contract's type is outside reconstruction coverage, an
`AwardOnWaivers` row still blocks terminated-contract inference for that waive,
but the evaluator cannot know which contract type continues. That boundary
requires explicit row annotation rather than a confident reconstruction.

Resolve transaction team slugs through the canonical team mapping, including
nicknames such as `sixers` and `blazers`.

When a two-way formation follows a waiver, record the pair as durable
terminated-contract evidence. That evidence must survive the later end of the
two-way contract. In particular:

- if the two-way contract is subsequently waived, the player is on no standard
  roster and the earlier terminated standard row remains dead-money evidence;
- if the two-way contract is converted, the new standard contract governs rows
  belonging to that contract, but the earlier terminated row must not migrate
  onto the converting team's standard payroll merely because playing evidence
  places the player there.

## Required annotation model

Keep two concepts distinct:

1. `ROW_KIND` describes the row's cap-ledger role. Required values for this work:
   - `roster`: standard-contract salary counting as roster payroll;
   - `two_way`: active two-way compensation excluded from Team Salary and the
     standard-roster count;
   - `dead_money`: terminated-contract obligation counting as dead salary;
   - `unknown`: the seeder could not declare the row's cap-ledger role. This is
     not a roster declaration and must fall through to compatibility
     reconstruction.
2. `RESURRECTED`, if present and true, marks a roster row whose current standard
   contract followed a same-team waiver of an earlier contract instance. It does
   not change the row's roster treatment; it preserves prior-obligation
   disclosure when transaction reconstruction is unavailable or incomplete.
3. `CONTRACT_TYPE`, if present, describes the underlying contract type
   (`standard`, `two_way`, or a more specific source type). It is useful
   evidence, but it must not replace `ROW_KIND`, because one player can have a
   terminated standard-contract dead-money row and an active two-way row at the
   same time.

A terminated standard row and an active two-way row coexist as separate rows
whenever the warehouse has enough contract identity:

- the terminated row keeps the original team and contract identity, has
  `ROW_KIND='dead_money'`, and carries protected amounts by season;
- the active row keeps the current team and contract identity, has
  `ROW_KIND='two_way'` and `CONTRACT_TYPE='two_way'`, and is excluded from
  Team Salary and the standard-roster count;
- both rows may share `PLAYER_ID` and normalized player name. Neither player
  identity nor team alone is a contract identity.

The preferred contract-row identity is `(PLAYER_ID, contract identity,
team, first contract season)`. The warehouse currently does not provide a real
source contract ID. Until one exists, seeders may use a clearly documented
synthetic key only if it is stable across reseeds; otherwise contract identity
is unavailable and must be disclosed rather than invented. This is why exact
coexistence cannot be reconstructed for every legacy row.

Recognized explicit `ROW_KIND` is authoritative for the cap-ledger role of the
contract instance it describes: `roster` counts as roster payroll, `two_way` is
excluded as two-way compensation, and `dead_money` counts as dead salary. It is
static instance evidence, not proof that ownership remained with the row team
after later causal transaction evidence. When reconstruction transfers the
contract instance to another team or terminates that instance without a later
live contract on the row team, a static `roster` row for the old instance is
excluded as mismatched inventory or classified as terminated-standard evidence.
That override is instance-causal only; it does not make a later same-team
contract row non-roster merely because an earlier instance was waived, and it
never fabricates a missing salary row for the acquiring or claiming team.
Values are read case-insensitively after trimming the full Python whitespace
class and normalizing hyphens to underscores, so whitespace pollution cannot
fall between the Python and SQL predicates. That class includes the control
characters VT (U+000B), NEL (U+0085), and FS/GS/RS/US (U+001C-U+001F) in
addition to ordinary and Unicode separators. `ROW_KIND='unknown'` is an
explicit lack of declaration rather than a recognized role: it falls through
to transaction reconstruction, never counts as roster payroll merely because a
salary row is present, and produces an honest `amount_unknown` dead-money
detail when reconstruction cannot resolve the obligation.
`CONTRACT_TYPE='two_way'` is exclusion evidence only when `ROW_KIND` is absent
or undeclared. Detection of both `ROW_KIND` and `RESURRECTED` is
column-optional because older warehouses may lack one or both columns.

## Clayton end state

Observed facts:

- Memphis waived Walter Clayton Jr. on 2026-10-19.
- Dallas signed him to a two-way contract on 2026-10-21.
- The surviving `silver_salaries` row is `PLAYER_NAME='Walter Clayton'`,
  `TEAM='MEM'`, `PLAYER_ID=1642383`, `SALARY_2026_27=$4,190,520`,
  `GUARANTEED=$4,190,520`, `ROW_KIND` currently roster or absent depending on
  warehouse vintage.
- `silver_player_season` has him with Dallas in 2026-27. That is factual playing
  evidence, not authority for standard-roster cap treatment.

Correct cap-ledger end state:

1. No Memphis roster row for Clayton.
2. No Dallas standard-roster row for Clayton.
3. A Dallas `ROW_KIND='two_way'` row may exist for contract inventory, with the
   actual prorated two-way compensation if known. Its salary must not be included
   in Team Salary or the 15-man roster count.
4. A Memphis `ROW_KIND='dead_money'` row must represent the protected portion of
   the terminated standard rookie-scale contract. Based on the warehouse row,
   the current-season protected amount is $4,190,520. That amount should remain
   unless the seeder has evidence of a buyout, stretch election, set-off, or a
   different protection allocation. No such evidence is present in the warehouse
   probe.
5. The Memphis dead-money row must not make Clayton a Memphis roster player.
   The Dallas two-way row must not make him a Dallas standard-roster player.
6. If Dallas later waives the two-way contract, Clayton is on no team's standard
   roster and the Memphis dead-money evidence still survives.
7. If Dallas converts the two-way contract, the converted Dallas contract is a
   standard contract, but the terminated Memphis row still must not be counted
   as Dallas standard payroll.

The later Dallas two-way signing does not erase the Memphis obligation. It only
means the subsequent Dallas compensation is excluded while it remains two-way.
Any set-off must be calculated from the CBA formula using actual subsequent
compensation; do not zero the Memphis row merely because a new contract exists.

## Dead-money data the seeder must preserve when available

For each terminated-contract row, preserve enough fields to evaluate dead salary
without guessing:

- original contract type and contract identity;
- waiver/release date and waiving team;
- base salary by season;
- protected amount by season, not only one aggregate `GUARANTEED` value;
- earned amount through release when protection is partial or absent;
- whether termination occurred before or after the universal cutdown guarantee;
- team/player option status and whether the option had been exercised;
- buyout amount, if any;
- stretch election and allocation, if any;
- subsequent compensation and computed set-off, if any;
- source transaction rows used for the inference.

The current warehouse cannot provide true source contract identity, per-season
protection allocations, amounts earned through release, buyout amount, stretch
elections, or subsequent-compensation set-off inputs. Those inputs are
unavailable, not optional conveniences. Until a source supplies them, the
seeder must write an explicit unknown/approximation status rather than a false
exact amount. Do not silently treat aggregate remaining protection as exact
current-season dead salary: that field can span multiple seasons and can include
or exclude option years depending on source semantics.

## Current evaluator compatibility behavior and limits

The evaluator-side compatibility path:

- treats explicit `ROW_KIND` as authoritative and uses `CONTRACT_TYPE='two_way'`
  only when the row kind is absent or undeclared;
- reconstructs active, ended, and converted two-way state from transaction
  details and the `silver_contracts.TWO_WAY` fallback, using a nine-league-year
  evidence window so ordinary multiyear standard contracts and their stretch or
  protection tail remain visible;
- uses the static `silver_contracts.TWO_WAY` fallback only when no transaction
  evidence exists for that player, so the static current-state row cannot rewrite
  the chronology of reconstructed transactions;
- bounds reconstructed active two-way state to the maximum two-league-year term
  unless explicit current annotation exists, and classifies multi-season cap
  surfaces separately for each salary season rather than carrying the base-season
  classification forward;
- treats a missing or malformed formation date as unknown rather than permanently
  active: the row is not excluded on that unknown evidence, and cap surfaces
  disclose the affected player/seasons through `two_way_classification_unknown`
  metadata or projection disclosures. A static fallback row is positive evidence
  only for its own `_season`; later seasons remain unknown;
- transfers reconstructed contract state on `Trade` rows and honors
  `AwardOnWaivers` as continuation with the claiming team. The chain also
  carries a latest causal contract-owner team through formations, trades,
  claims, and noncontradictory waives; ownership transfer is evidence even when
  reconstruction cannot determine whether the transferred contract is standard
  or two-way;
- maps transaction dates to cap league years rather than trusting the storage
  `_season` partition;
- uses `group_sort`/`additional_sort` when present and a documented deterministic
  ordering when absent;
- excludes active two-way rows from Team Salary and the roster-player list in
  payroll, cap-sheet, and cap-projection baselines;
- recognizes conversion back `to an NBA Contract` as standard-contract treatment;
- preserves terminated-contract evidence after a later two-way waiver or
  conversion, except when the underlying waive was claimed;
- keeps transaction rows with missing or malformed dates when their details are
  contract-state evidence, ordering them after dated rows and degrading the
  resulting classification to the disclosed-unknown path rather than silently
  reconstructing empty evidence;
- matches transaction-state and salary-row identity by `PLAYER_ID` whenever both
  sides carry one; normalized suffixless names are fallback-only when either
  side lacks an ID, so Gary Payton and Gary Payton II do not collide;
- recognizes the Clayton pattern when a player was waived by the salary-row team
  before signing a two-way contract elsewhere;
- recognizes same-team waive-then-standard-resign chains only when the signing
  causally resurrects the immediately preceding same-team contract instance.
  The waive binds the contract instance active at waive time, including across
  an intermediate two-way stint; intervening contracts, trades, claims, waives,
  or signings for another team break the chain. The later standard signing
  starts a new instance whose row counts as roster payroll, while the prior
  obligation is surfaced as prior-dead-money evidence. Explicit
  `ROW_KIND='roster'` plus `RESURRECTED=true` receives the same treatment even
  when transaction evidence is absent. The original amount is normally
  unavailable in the warehouse, so the evidence is a null-salary
  `amount_unknown` detail unless explicit dead rows already carry a corrected
  amount;
- finalizes durable terminated-contract evidence from every eligible unclaimed
  standard or unknown-kind waive after the transaction scan. The evidence does
  not depend on a later two-way formation. Claimed waives, waives known to end
  a two-way contract, and unknown waives contradicted by another reconstructed
  contract active at the waive time are not standard termination evidence;
- binds standard-roster inclusion to the reconstructed contract-owner team.
  When ownership is live with another team or was transferred before a later
  termination, rows for other teams are stale transferred inventory: they
  neither count as roster payroll nor create dead-money rows unless that row's
  own team has unclaimed termination evidence;
- binds active two-way exclusion to the salary row's team in the same way. A
  stale row for a prior team does not become the live two-way row merely because
  the player currently has a two-way contract elsewhere;
- expires standard contracts whose transaction detail explicitly says `10-Day
  Contract` or `Rest-of-Season Contract` at the end of that stated term. This
  expiration is not termination evidence and does not fabricate dead money; it
  excludes the stale row as unknown inventory when the next target season is
  reached;
- treats reconstruction with no contract evidence as unknown rather than
  confidently roster when transaction coverage exists. Coverage means at least
  one transaction row is relevant to the target evidence window: a validly dated
  row inside that window, or malformed-date contract-state evidence retained for
  the disclosure path. When no target season is supplied, every row is in scope.
  An empty table, a malformed/unreadable table, and a table whose rows are all
  outside the target window do not establish coverage. Once coverage exists,
  a player with no per-player transaction state is genuinely unrepresented in
  the covered stream. A positive salary amount is a value to classify, not
  evidence that the underlying contract is still live, so matching flat base and
  current-season amounts do not resurrect carried-forward inventory. Warehouses
  without coverage retain the legacy positive-salary fallback because there is
  no relevant contract evidence stream to contradict the salary inventory;
- lets a later waive of the contract that resurrected a player supersede that
  resurrection. The final state is no standard roster and honest dead-money
  evidence rather than continued roster payroll.

The dead-money inference is deliberately narrow. It infers the current salary as
Memphis-style dead money only when the warehouse shows a preceding unclaimed
waive of a standard or unknown contract by that row team, the row team differs
from the two-way formation team, the row has no positive future-season salary,
and `GUARANTEED` covers at least the full current salary. A waive known to end
a two-way contract does not feed this standard-contract inference. The
different-team requirement avoids treating an indistinguishable same-team
current two-way row as its own terminated standard row. A same-team
waive-then-resign chain instead uses the new-contract semantics above: the
current row remains roster payroll, and the prior obligation is disclosed as an
unknown amount unless an explicit dead row supplies the amount. An explicit
dead-money row for the same player and team suppresses inference regardless of
whether the amounts agree, including a corrected zero row. A null explicit
amount is carried as `amount_unknown` evidence rather than dropped. When both
rows carry player IDs, identity suppression compares `PLAYER_ID`;
normalized-name matching is only the fallback when either row lacks an ID,
avoiding suffix collisions such as Gary Payton versus Gary Payton II.

When terminated-contract evidence exists but protection is partial, missing, or
cannot be allocated because positive future salary remains, the evaluator emits
a dead-money detail row with null salary, `amount_unknown=true`, and a
protection-unknown basis. Numeric payroll totals do not fabricate that amount,
and dead-money component availability is false for the affected cap-sheet
season. Those cases remain unquantified until the seeder writes explicit
dead-money rows with the fields above.

Continuing two-way players can still be missed when all of the following are
true: the formation is older than the bounded reconstruction window,
`silver_contracts.TWO_WAY` is false or stale, and the salary row lacks explicit
two-way annotation. That is a warehouse coverage limitation, not a CBA
ambiguity. The seeder-side annotation is required to close it.

## Cap-sheet player inventory semantics

`sheet.players` is contract inventory, not a universal per-season roster list. A
row is included when it counts as standard payroll in at least one horizon
season, because removing it entirely would also remove the contract schedule
needed to understand later cap commitments. Each unrolled year carries
`counts_as_standard`, which is the authoritative per-season roster-payroll
inclusion marker. Per-season totals are calculated from that classification and
can therefore exclude an active two-way season while still showing the same
contract's later standard season. `meta.players_inventory` records this
semantics contract and names the per-season field for consumers.

## Known boundaries not closed by this evaluator revision

- Sequential-stint termination generation refresh is not modeled. The evaluator
  binds resurrection and termination causally to contract instances, but it does
  not renumber or regenerate termination sequences across multiple sequential
  standard-contract stints.
- One-year midseason two-way term precision remains season-grained. The
  compatibility bound uses league years and does not calculate exact day-count
  expiry for a one-year two-way contract formed midseason.
- Salary rows with no reconstructed contract evidence are unknown-excluded when
  transaction coverage exists, even when their base and current-season amounts
  agree. Warehouses without relevant in-window transaction coverage still use
  the legacy positive-salary inventory fallback, so a carried flat-rate row in
  such a warehouse can remain a false positive until transaction coverage or
  explicit row annotation is available.
- The frontend TypeScript contract does not yet render the `amount_unknown`
  dead-money marker as a first-class presentation state. Backend payloads carry
  the honest-unknown evidence; frontend rendering alignment remains a separate
  contract-update task.

## Acceptance checks

Minimum seeder/evaluator regression cases:

1. Clayton: Dallas payroll excludes the two-way arrangement; Dallas standard
   roster count excludes him; Memphis roster count excludes him; Memphis dead
   money carries the protected terminated standard-contract amount.
2. Active two-way signing: salary row is excluded from payroll and roster count.
3. July-September signing for the upcoming league year is included in reconstruction
   even when storage `_season` still names the preceding season.
4. Continuing two-way contract with no same-season transaction row remains
   excluded through carried-forward or explicitly seeded annotation.
5. Preseason conversion `to an NBA Contract` overrides a stale `TWO_WAY=True`
   fallback and subsequent standard salary returns to payroll and roster count.
6. Two-way then waived: the player is on no team's standard roster and durable
   terminated-contract evidence remains on the original team.
7. Clayton then converted: the terminated Memphis row is not Dallas standard
   payroll and Memphis dead money survives.
8. Same-date waive/sign ordering is deterministic without ordering columns and
   uses `group_sort`/`additional_sort` when present. A same-player, same-team,
   same-date trade/waive collision orders the acquisition before the waive, as
   in the Micic Milwaukee and Konchar Minnesota rows, without inventing other
   cross-type ordering evidence.
9. Payroll, cap-sheet, and cap-projection baselines agree on the same fixture.
10. Two-way waived with partial protection: dead amount equals the calculated
    protected/earned amount when the inputs exist; otherwise the amount is
    explicitly unknown/approximate rather than automatically zero or full base
    salary.
11. Waived standard contract followed by a two-way contract elsewhere: original
    team keeps dead money, new team's two-way salary is excluded.
12. Explicit `ROW_KIND='roster'` remains roster payroll even when reconstruction
    finds durable termination evidence for the same player, while any resurrected
    prior obligation remains visible as dead-money evidence.
13. A two-way formation two or more league years before the salary season does
    not exclude a current standard row without explicit current annotation.
14. Partial protection or positive unallocated future salary produces a null-
    amount `amount_unknown` dead-money detail rather than silent omission.
15. An explicit corrected dead-money row suppresses inferred dead money for the
    same player and team even when the explicit and inferred amounts differ.
16. A traded two-way contract follows the receiving team, a subsequent waive by
    that team ends it, and a waiver claim continues the contract with the
    claiming team rather than creating terminated-contract evidence.
17. A same-team waive followed by a later standard signing counts the new row as
    roster payroll and emits an honest unknown prior-obligation detail, with and
    without an intermediate two-way stint.
18. Explicit `ROW_KIND='roster'` plus `RESURRECTED=true` has the same roster and
    prior-obligation treatment when transaction evidence is absent, and an
    explicit dead row suppresses duplicate inferred unknown detail.
19. `ROW_KIND='unknown'` does not count as roster payroll, does not fabricate a
    dead amount, and emits null-salary `amount_unknown` evidence when
    reconstruction is inconclusive.
20. Salary schemas missing `ROW_KIND`, `RESURRECTED`, or transaction ordering
    columns remain readable without raising.
21. Row kinds padded on both ends by each control whitespace character in the
    full Python whitespace class (VT, NEL, FS, GS, RS, and US) normalize
    identically in Python reads and SQL predicates, so the row has one
    consistent cap classification across payroll, cap sheet, and projection.
22. Missing or malformed transaction formation dates remain in the evidence
    pipeline and surface the disclosed-unknown classification path end to end.
23. Transaction-state identity prefers player IDs over suffixless normalized
    names whenever both sides carry IDs.
24. Cap-sheet `players` inventory exposes `years[].counts_as_standard` and the
    `meta.players_inventory` semantics contract for per-season consumers.
25. A standard-contract waive with no later two-way signing creates durable
    termination evidence: the waiving team's row is not roster payroll and the
    dead-money amount is exact only under the deterministic protection rules,
    otherwise null with `amount_unknown`.
26. An in-window waive followed by a cross-team standard signing does not
    create a resurrection; the waiving row remains terminated evidence and the
    new team's row is unaffected.
27. For a player signed by one team and traded to another, a null-salary stale
    row on the old team is excluded as row/team mismatched inventory without
    fabricating dead money, while the live new-team row counts as roster.
28. A current row with positive current-season salary remains roster when its
    visible formation is inside the nine-league-year evidence window and no
    negative or replacing event exists; with transaction coverage present, a
    row with no reconstructed contract evidence is unknown-excluded even when
    its base and current-season amounts agree.
29. When the same-team contract that resurrected a player is itself later
    waived, the later termination supersedes the resurrection and the row is
    not roster payroll.
30. A standard waive outside the old three-league-year window but inside the
    nine-league-year standard-contract window produces dead or unknown
    classification rather than roster payroll, while a live standard formation
    in the same window still counts.
31. Sequential same-team stints separated by contracts or activity elsewhere do
    not resurrection-pair: the live same-team row counts as roster, prior waives
    remain honest dead or unknown evidence, and no termination is applied to
    the live instance.
32. Active two-way classification is row-team bound: a stale prior-team row is
    excluded as mismatched inventory while the current two-way team's row is
    the two-way row.
33. Explicit `10-Day` and `Rest-of-Season` standard signings expire at their
    stated term; rows carried into the next target season are unknown-excluded
    rather than roster payroll or fabricated dead money.
34. An empty or exclusively out-of-window transaction table does not establish
    coverage and retains the legacy positive-salary fallback, while relevant
    in-window coverage makes a genuinely unrepresented positive-salary row
    unknown-excluded.
35. A standard contract claimed on waivers follows the claiming team even when
    static rows are explicitly `ROW_KIND='roster'`: the waiving team's row is
    excluded with no dead-money fabrication, the claiming team's row counts as
    roster while live, and a later waive by the claiming team binds termination
    evidence to the claiming team rather than reviving the waiving team's row.
36. A two-way contract converted to an NBA contract and then waived produces
    standard termination treatment despite a static roster annotation: no roster
    payroll remains, the dead amount is exact only under the deterministic
    protection rules, and otherwise it is null with `amount_unknown`.
