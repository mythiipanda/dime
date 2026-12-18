export type WorkflowValues = Record<string, string>;
export interface WorkflowField {
  id: string;
  label: string;
  kind: "team" | "player" | "text" | "select";
  options?: readonly string[];
  placeholder: string;
  required: boolean;
}
export interface Workflow {
  id: string;
  title: string;
  summary: string;
  category: "Game prep" | "Roster" | "Player evaluation";
  deliverable: readonly string[];
  fields: readonly WorkflowField[];
  buildRequest: (values: WorkflowValues) => string;
}

const field = (id: string, label: string, kind: WorkflowField["kind"], placeholder: string, options?: readonly string[], required = true): WorkflowField =>
  ({ id, label, kind, placeholder, options, required });

export function currentSeasonLabel(now = new Date()): string {
  const endYear = now.getMonth() >= 9 ? now.getFullYear() + 1 : now.getFullYear();
  return `${endYear - 1}-${String(endYear).slice(2)}`;
}

export function buildWorkflowRequest(spec: Pick<Workflow, "title" | "fields" | "deliverable">, values: WorkflowValues): string {
  return [
    `Prepare ${/^[aeiou]/i.test(spec.title) ? "an" : "a"} ${spec.title.toLowerCase()}.`,
    ...spec.fields.flatMap((f) => values[f.id]?.trim() ? [`${f.label}: ${values[f.id].trim()}`] : []),
    `Use the ${currentSeasonLabel()} season unless explicitly stated otherwise. Source all numbers from the warehouse and include citations. Explicitly state when data is missing instead of guessing.`,
    "Return these deliverable sections in this order:",
    ...spec.deliverable.map((section, i) => `${i + 1}. ${section}`),
  ].join("\n");
}

function defineWorkflow(spec: Omit<Workflow, "buildRequest">): Workflow {
  return {
    ...spec,
    buildRequest: (values) => buildWorkflowRequest(spec, values),
  };
}

export const workflows: readonly Workflow[] = [
  defineWorkflow({ id: "opponent-scouting", title: "Opponent scouting report", summary: "Measure the matchup edges and turn them into a game plan.", category: "Game prep", deliverable: ["Matchup overview", "Opponent strengths and weaknesses", "Key matchups", "Recommended game plan", "Data gaps"], fields: [field("team", "Your team", "team", "Boston Celtics"), field("opponent", "Opponent", "team", "New York Knicks")] }),
  defineWorkflow({ id: "lineup-audit", title: "Lineup audit", summary: "Separate reliable combinations from small-sample noise.", category: "Roster", deliverable: ["Rotation overview", "Lineup performance", "Recommended combinations", "Sample limitations"], fields: [field("team", "Team", "team", "Boston Celtics"), field("minutes", "Minimum minutes", "select", "Choose minutes", ["50 minutes", "100 minutes", "200 minutes", "500 minutes"])] }),
  defineWorkflow({ id: "trade-evaluation", title: "Trade evaluation", summary: "Assess the basketball fit and cost for both sides.", category: "Roster", deliverable: ["Trade overview", "Team A impact", "Team B impact", "Salary and feasibility", "Recommendation", "Data gaps"], fields: [field("teamA", "Team A", "team", "Boston Celtics"), field("playersOut", "Players out of team A", "player", "Jayson Tatum, Jaylen Brown"), field("teamB", "Team B", "team", "New York Knicks"), field("playersIn", "Players into team A", "player", "Mikal Bridges, OG Anunoby")] }),
  defineWorkflow({ id: "target-shortlist", title: "Target shortlist", summary: "Build an evidence-led list around a specific roster need.", category: "Roster", deliverable: ["Roster need", "Ranked targets", "Fit and trade-offs", "Salary considerations", "Data gaps"], fields: [field("team", "Team", "team", "Boston Celtics"), field("need", "Roster need", "select", "Choose need", ["rim protector", "3-and-D wing", "primary creator", "backup point guard", "stretch big"]), field("salary", "Maximum 2026-27 salary", "text", "$20 million", undefined, false)] }),
  defineWorkflow({ id: "player-evaluation", title: "Player evaluation", summary: "Understand a player’s production, role and limitations.", category: "Player evaluation", deliverable: ["Player profile", "Offensive impact", "Defensive impact", "Role and recommendation", "Data gaps"], fields: [field("player", "Player", "player", "Jayson Tatum")] }),
  defineWorkflow({ id: "player-comparison", title: "Player comparison", summary: "Compare two players for the same roster decision.", category: "Player evaluation", deliverable: ["Side-by-side overview", "Offensive comparison", "Defensive comparison", "Role and fit", "Recommendation", "Data gaps"], fields: [field("playerA", "Player A", "player", "Jayson Tatum"), field("playerB", "Player B", "player", "Jaylen Brown")] }),
];

export interface WorkflowValidationIssue {
  field: WorkflowField;
  kind: "required" | "same-team";
  message: string;
}

export function validateWorkflow(workflow: Workflow, values: WorkflowValues): WorkflowValidationIssue[] {
  const issues: WorkflowValidationIssue[] = workflow.fields.filter((f) => f.required && !values[f.id]?.trim())
    .map(field => ({ field, kind: "required", message: `${field.label} is required.` }));
  const teams = workflow.fields.filter(field => field.kind === "team");
  teams.forEach((field, index) => {
    const team = values[field.id]?.trim().toUpperCase();
    const duplicate = team && teams.slice(0, index).find(other => values[other.id]?.trim().toUpperCase() === team);
    if (duplicate) issues.push({ field, kind: "same-team", message: `${field.label} must differ from ${duplicate.label}.` });
  });
  return issues;
}
