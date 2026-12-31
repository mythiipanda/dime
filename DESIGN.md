# Dime design system

Dime is a workspace for NBA research. A user should be able to ask a question, follow the calculation to a source row, and return to the same place in the conversation. Project brings together Ask, recent work and three starting points for analysis. A result should lead straight to its source, its calculation or the next decision.

Open [the component reference](frontend/app/design-system/page.tsx) at `/design-system` to inspect both themes and try the controls. All example data there is fictional.

## Components and tokens

Use [beUI’s brand guidance](https://beui.dev/brand.md) and [component registry](https://beui.dev/docs/ai-agents) for interaction patterns. Check the installed [motion components](frontend/components/motion/) before adding a dependency. The [Dime components](frontend/components/ds/) supply the app’s roles and variants. [Radix adapters](frontend/components/ui/) own dialog focus, dismissal and keyboard navigation.

| Source | Responsibility |
| --- | --- |
| [globals.css](frontend/app/globals.css) | Semantic colors, font families, focus rings and theme overrides |
| [system.css](frontend/app/system.css) | Type scale, control heights, spacing, data marks and motion durations |
| [dime.css](frontend/app/dime.css) | Sidebar, composer, transcript, activity, evidence and responsive layout |
| [workspace.css](frontend/app/workspace.css) | Command menu, workspace controls and responsive project surfaces |
| [PATTERNS.md](frontend/PATTERNS.md) | Basketball-specific display patterns |

Use the existing button, input, checkbox and menu behavior. A component added from the registry should inherit the app’s theme and work without interaction sounds. Use Phosphor icons with an accessible name on the control. Hide decorative icons from assistive technology.

## Geometry

Use the spacing tokens `--space-1/2/3/4/6/8/12` for 4, 8, 12, 16, 24, 32 and 48px. Default to 4px between a label and its detail, 8px between related controls, 12px inside compact rows, 16px inside a panel, 24px at a workspace edge, 32px between sections and 48px between major regions. Control heights, glyph sizes, hairlines and chart coordinates have separate dimensions. Align text, icons, clear actions and focus rings with the content they affect. Measure the final positions in the browser. A border or an inherited button style can move a label even when the padding tokens match.

| Element | Dimensions |
| --- | --- |
| Expanded / collapsed sidebar | 264 / 56px |
| Sidebar content inset | 12px |
| Navigation / conversation row | 36 / 32px minimum, 44px on touch |
| Controls | 28px compact, 32px small, 40px standard, 44px touch |
| Control / card / window radii | 8 / 16 / 20px |
| Reading width / conversation / wide workspace | 45 / 49 / 75rem |
| Conversation gutters | 24px desktop, 16px phone |

Use a pill radius for compact tags and round icon actions. Keep tables square inside their parent container. A quiet change of surface separates the sidebar from the conversation. Use `--shadow-card` for a hairline, `--shadow-btn` for a raised control and `--shadow-composer` for Ask. Use `--shadow-raised` for popovers and `--shadow-overlay` for dialogs. A flat list needs only row separators.

## Typography and color

Use Plus Jakarta Sans for headings and Inter for reading, controls and tabular figures. Keep weights at 400 for prose, 500 for controls and 600 for titles and key numbers.

| Role | Size / line height |
| --- | --- |
| Page title | 30 / 36px desktop, 24 / 32px compact |
| Section | 20 / 28px |
| Body | 15 / 24px |
| Control / supporting text | 14 / 20px and 13 / 20px |
| Dashboard metric | 32 / 40px |
| Tabular data | 13 or 14px with 1.35 line height, 18 or 20px for emphasis |

Use regular Phosphor glyphs at 16px for row actions and 20px in primary controls. Reserve 24px for a stand-alone action. Keep the glyph optically centered in the hit area. Icon-only actions need a specific accessible name and a visible tooltip when the meaning is ambiguous.

Use the theme’s primary foreground and background together. Blue identifies linked evidence, selection and a focused action. Use green, orange and red for named outcomes. Team colors identify the team only. Pair every status color with text or a symbol.

Check both themes against the actual surface, including hover, tinted and translucent states. Target at least 4.5 to 1 for normal text and 3 to 1 for large text, focus indicators, essential boundaries and data marks.

## Navigation and conversations

- Keep the project, conversations, notebooks, dashboards, sources and library together. Group specialist tools under Tools. Expose the active tool even if the group is closed.
- Give pinned and recent conversations one scroll area. Keep the bottom utilities reachable. Restore the active row immediately on reload and drawer open.
- Align group headings, the wordmark and thread titles to the same inset. Reserve room for pin and menu actions before wrapping a title. Revealing actions must leave the title in place.
- Use short, distinct titles. Preserve the words that separate similar questions. Search results may include the matching text from a turn.
- On phones, open navigation as a modal drawer. Escape and dismissal return focus to the trigger. Choosing a destination moves focus to the new workspace.
- Show one title for the active view. Give the transcript and the docked composer matching edges. When the user scrolls up, hold their place and offer a way back to the latest message.

## The agent

1. **Compose.** Keep the draft, attachments and model visible. An example or a handoff from another tool fills an editable draft. Sending requires a deliberate action. Explain an unavailable model with a next step.
2. **Run.** Stream the response as it arrives. Group tool activity under a short status line. Expanding it reveals the operation, its outcome and any useful row count. Leave Stop within reach. Keep unsent edits intact during cancellation and retry.
3. **Read.** Lead with the result. Put the season, population, unit and qualification threshold beside it. A cited figure opens its source row and returns focus to the same figure on close. Show separate follow-up questions.
4. **Recover.** Distinguish a missing visual, unsupported figures, a stopped run and a failed request. Name the issue before the answer. Keep any valid evidence and make diagnostics available on demand. Preserve the question and offer a retry where possible.

The generative-answer surface uses the allowlisted artifact catalog —
`table`, `compare`, `chart`, `histogram`, `shot_chart`, `scatter`, `timeline`,
`player_card`, `team_card`, `memo`, `trade_verdict`, `cap_summary` — rendered by Dime. Keep the schema, parser, renderer and visual-artifacts skill aligned. Never execute model-generated HTML or JSX.

## Working with saved results

- Name the active project once. Use the same title for its notebook and dashboard. Opening a dashboard result should lead to the underlying calculation.
- Distinguish a saved result from a proposed update. Show the source revision, old and new values and the difference. Carry full precision through the calculation. Show exact dollars when comparing payroll changes.
- Keep a readable summary next to a chart. Preserve the unit, baseline and direction when colors disappear. Label the distance to a threshold separately from available spending room.
- Make save progress, a conflict, a failed refresh and a successful revision distinguishable. Keep the draft available on errors. Review the destination and content of an external write before confirming it.

## Evidence and data

Use a table for lookup, a chart for a relationship, and prose for one conclusion. Keep the source, count, season and unit close to the result. Treat a missing value as unknown. Display a dash for it and preserve a true zero.

Align each header with its cells. Left-align names and right-align tabular figures, including totals. Keep precision consistent across comparable values. Wide tables scroll in their own named, keyboard-accessible region. Pin the identity column when scrolling would separate a value from the player or team.

Use a shared domain for comparable series. Bars start at zero. Signed bars show the zero line and declare their endpoints. Lines can use a fitted range with visible labels. Make data available in a table, including exact values and units. Keep charts still while people read them.

For a proposed trade or contract, show which team and rule determine the outcome, the threshold and the difference. Keep all dependent amounts in sync. Preserve invalid input and label stale results until the next valid calculation arrives.

## Motion and input

Use the installed beUI interactions and the durations in the shared styles. Allow about 120ms for press feedback, 150ms for hover and focus, and 200ms for a panel change. Only animate sidebar width after the user toggles it. Avoid moving text on focus or streaming new answers into a moving container.

Respect reduced motion. Remove travel, decorative transforms and smooth scrolling while keeping visible focus and state feedback. Restrict hover effects to fine pointers. Give touch users direct access to every action.

Use the same primary action for keyboard and pointer input. When a tool inserts a question in Ask, restore the insertion point after the draft changes. Stop pauses queued work immediately. Keep the current answer visible until Dime confirms the stop or the run finishes. In a long import, keep the action row outside the scrolling preview so an error never covers the last selection.

## Mac and exports

The [Mac app](desktop/README.md) uses the same workspace and shortcuts as the web client. Use the system menu bar for window, file, zoom and find commands. Keep model credentials, warehouse selection and connection permissions in native settings. Reopening a workspace should preserve saved work even when its model is unavailable.

[Offline documents](frontend/lib/export-document.ts) and [Excel workbooks](frontend/lib/notebook-workbook.ts) share a print palette. Use high contrast on paper, tabular figures and explicit units. Preserve numeric cell types in spreadsheets. Include the source revision and capture date with the result so a reader can check its scope without Dime.

## Public site

The [landing page](site/app/page.tsx) pairs Newsreader with Inter, warm paper surfaces and textured color fields. Use the real wordmark, team marks and screenshots. Describe a task visitors can inspect. Keep the sample calculation, screenshot and written result consistent. The [media procedure](OPERATIONS.md#landing-media) records how to refresh the captures.

## Verification

Run the frontend typecheck, tests and build. Exercise `/ask?replay=generative` and `/cap?fixture=cap` during development. Check keyboard focus, touch, both themes, reduced motion, long titles, zoom, horizontal overflow, unavailable models, errors and recovery. Include 320px and 390px screens and a wide desktop.

Run the [browser checks](frontend/e2e/README.md) and inspect screenshot changes before accepting new baselines. Check the component reference after changing a shared token. Run `npm run verify` in `site/` for a landing change.
