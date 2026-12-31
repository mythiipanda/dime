import { Type } from "typebox";

export const OBJECT_KINDS = ["cap_scenario", "trade_scenario", "thread_grant", "board", "artifact_ref", "report", "ranked_board", "workflow_template", "notebook", "comparison_board", "matchup_dossier", "custom_workflow"] as const;
export type ObjectKind = (typeof OBJECT_KINDS)[number];

export const signingExceptionStateSchema = Type.Object({
    ntmle_used: Type.Optional(Type.Number()),
    tmle_used: Type.Optional(Type.Number()),
    bae_used: Type.Optional(Type.Number()),
    room_used: Type.Optional(Type.Number()),
    bae_used_prior_cap_year: Type.Optional(Type.Boolean()),
    operating_mode: Type.Optional(Type.String())
}, { additionalProperties: false });

export const capScenarioMoveSchema = Type.Object({
    kind: Type.String(),
    label: Type.Optional(Type.String()),
    amount: Type.Optional(Type.Number()),
    player: Type.Optional(Type.String()),
    exercise: Type.Optional(Type.Boolean()),
    stretch: Type.Optional(Type.Boolean()),
    season: Type.Optional(Type.String()),
    exception: Type.Optional(Type.String({ maxLength: 24 })),
    years: Type.Optional(Type.Number()),
    first_year_amount: Type.Optional(Type.Number()),
    mechanism: Type.Optional(Type.String()),
    unlikely_bonus: Type.Optional(Type.Number()),
    years_of_service: Type.Optional(Type.Number()),
    protection_schedule: Type.Optional(Type.Record(Type.String(), Type.Number())),
    subsequent_compensation: Type.Optional(Type.Number()),
    subsequent_compensation_by_season: Type.Optional(Type.Record(Type.String(), Type.Number())),
    subsequent_contract_years: Type.Optional(Type.Number()),
    years_of_service_at_termination: Type.Optional(Type.Number()),
    termination_season: Type.Optional(Type.String()),
    extension_type: Type.Optional(Type.String()),
    higher_max_criteria_met: Type.Optional(Type.Boolean()),
    max_percentage: Type.Optional(Type.Number()),
    waiver_date: Type.Optional(Type.String()),
    date: Type.Optional(Type.String()),
    original_contract_end: Type.Optional(Type.String()),
    prior_salary: Type.Optional(Type.Number()),
    signing_date: Type.Optional(Type.String()),
    prior_team: Type.Optional(Type.String()),
    free_agent_status: Type.Optional(Type.String()),
    replaces_cap_hold: Type.Optional(Type.Boolean()),
    salary_schedule: Type.Optional(Type.Array(Type.Number(), { maxItems: 8 })),
    exception_state: Type.Optional(signingExceptionStateSchema),
    group: Type.Optional(Type.String({ maxLength: 48 }))
}, { additionalProperties: false });

const evaluationBasisSchema = Type.Object({
    warehouse_revision: Type.Optional(Type.String({ maxLength: 60 })),
    evaluated_at: Type.Optional(Type.String({ maxLength: 40 }))
}, { additionalProperties: false });

export const capScenarioPayloadSchema = Type.Object({
    team: Type.String({ minLength: 1, maxLength: 12 }),
    season: Type.String({ minLength: 1, maxLength: 12 }),
    basis: Type.Optional(evaluationBasisSchema),
    waiver_date: Type.Optional(Type.String({ maxLength: 16 })),
    evaluation_date: Type.Optional(Type.String({ format: "date" })),
    exception_state: Type.Optional(signingExceptionStateSchema),
    surface: Type.Optional(Type.Literal("scenario_simulator")),
    moves: Type.Array(capScenarioMoveSchema, { minItems: 1, maxItems: 40 }),
    groups: Type.Optional(Type.Record(Type.String(), Type.Object({
        partner: Type.Optional(Type.String({ maxLength: 120 })),
        verdict: Type.Optional(Type.Union([Type.Boolean(), Type.Null()])),
        evaluated_at: Type.Optional(Type.String({ maxLength: 40 }))
    }, { additionalProperties: false }), { maxProperties: 20 })),
    tpes: Type.Optional(Type.Array(Type.Object({
        team: Type.String({ minLength: 2, maxLength: 4 }),
        amount: Type.Integer({ minimum: 1 }),
        kind: Type.Optional(Type.String({ maxLength: 24 })),
        origin_year: Type.Optional(Type.Integer({ minimum: 2000, maximum: 2100 })),
        exactness: Type.Optional(Type.String({ maxLength: 32 }))
    }, { additionalProperties: false }), { maxItems: 30 }))
}, { additionalProperties: false });

export const tradeScenarioPayloadSchema = Type.Object({
    legs: Type.Array(Type.Object({
        from: Type.String({ minLength: 2, maxLength: 4 }),
        to: Type.String({ minLength: 2, maxLength: 4 }),
        players: Type.Optional(Type.Union([Type.String({ maxLength: 600 }), Type.Array(Type.String({ minLength: 1, maxLength: 120 }), { maxItems: 12 })])),
        picks: Type.Optional(Type.Array(Type.Record(Type.String(), Type.Unknown()), { maxItems: 12 }))
    }, { additionalProperties: false }), { minItems: 1, maxItems: 8 }),
    season: Type.String({ minLength: 1, maxLength: 12 }),
    basis: Type.Optional(evaluationBasisSchema),
    tpes: Type.Optional(Type.Array(Type.Object({
        team: Type.String({ minLength: 2, maxLength: 4 }),
        amount: Type.Integer({ minimum: 1 }),
        kind: Type.Optional(Type.String({ maxLength: 24 })),
        origin_year: Type.Optional(Type.Integer({ minimum: 2000, maximum: 2100 })),
        exactness: Type.Optional(Type.String({ maxLength: 32 }))
    }, { additionalProperties: false }), { maxItems: 30 }))
}, { additionalProperties: false });

export const artifactRefPayloadSchema = Type.Object({
    run_id: Type.String({ minLength: 1, maxLength: 60 }),
    artifact_index: Type.Integer({ minimum: 0 }),
    thread: Type.String({ minLength: 1, maxLength: 120 }),
    owner: Type.String({ minLength: 1, maxLength: 80 })
}, { additionalProperties: false });

export const threadGrantPayloadSchema = Type.Object({
    thread: Type.String({ minLength: 1, maxLength: 120 }),
    owner: Type.String({ minLength: 1, maxLength: 80 }),
    granted_before: Type.String({ minLength: 10, maxLength: 40 })
}, { additionalProperties: false });

export const workflowTemplatePayloadSchema = Type.Object({
    workflow_id: Type.String({ minLength: 1, maxLength: 110, pattern: "^([a-z0-9]+(?:-[a-z0-9]+)*|custom:[a-z0-9-]+)$" }),
    values: Type.Record(Type.String({ minLength: 1, maxLength: 64 }), Type.String({ maxLength: 600 }), { maxProperties: 20 })
}, { additionalProperties: false });

const customWorkflowFieldSchema = Type.Object({
    id: Type.String({ pattern: "^[a-z][a-z0-9_]{0,40}$" }),
    label: Type.String({ minLength: 1, maxLength: 80 }),
    kind: Type.Union([Type.Literal("team"), Type.Literal("player"), Type.Literal("text"), Type.Literal("select")]),
    placeholder: Type.String({ maxLength: 160 }),
    required: Type.Optional(Type.Boolean()),
    options: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 80 }), { minItems: 1, maxItems: 12 }))
}, { additionalProperties: false });

export const customWorkflowPayloadSchema = Type.Object({
    summary: Type.String({ maxLength: 400 }),
    category: Type.String({ minLength: 1, maxLength: 60 }),
    deliverable: Type.Array(Type.String({ minLength: 1, maxLength: 160 }), { minItems: 1, maxItems: 12 }),
    fields: Type.Array(customWorkflowFieldSchema, { maxItems: 10 })
}, { additionalProperties: false });

const notebookCellValueSchema = Type.Union([
    Type.String({ maxLength: 32000 }),
    Type.Number(),
    Type.Boolean(),
    Type.Null()
]);
const notebookResultSchema = Type.Object({
    tables: Type.Optional(Type.Array(Type.String({ pattern: "^[a-zA-Z_][a-zA-Z0-9_]*$", maxLength: 120 }),
        { maxItems: 128, uniqueItems: true })),
    sources: Type.Optional(Type.Array(Type.Object({
        table: Type.String({ maxLength: 80 }), id: Type.String({ pattern: "^[a-f0-9]{32}$" }),
        title: Type.String({ maxLength: 160 }), project_id: Type.String({ maxLength: 80 }),
        row_count: Type.Integer({ minimum: 0 }), revision: Type.Integer({ minimum: 1 }),
        updated_at: Type.String({ maxLength: 40 })
    }, { additionalProperties: false }), { maxItems: 4 })),
    columns: Type.Optional(Type.Array(Type.String({ maxLength: 120 }), { maxItems: 60 })),
    rows: Type.Optional(Type.Array(Type.Array(notebookCellValueSchema, { maxItems: 60 }), { maxItems: 25 })),
    ms: Type.Optional(Type.Number()),
    capped: Type.Optional(Type.Boolean()),
    bytes_capped: Type.Optional(Type.Boolean()),
    total_rows: Type.Optional(Type.Integer({ minimum: 0 })),
    offset: Type.Optional(Type.Integer({ minimum: 0 })),
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 200 })),
    answer: Type.Optional(Type.String({ maxLength: 12000 }))
}, { additionalProperties: false });
export const dashboardPinSchema = Type.Object({
    title: Type.String({ minLength: 1, maxLength: 120, pattern: "\\S" }),
    display: Type.Union([Type.Literal("auto"), Type.Literal("table"), Type.Literal("bar"), Type.Literal("metric")]),
    label_column: Type.Optional(Type.String({ maxLength: 120 })),
    value_column: Type.Optional(Type.String({ maxLength: 120 })),
    wide: Type.Optional(Type.Boolean())
}, { additionalProperties: false });
const analysisField = Type.String({ minLength: 1, maxLength: 160, pattern: "\\S" });
const analysisGroup = Type.String({ minLength: 1, maxLength: 80, pattern: "^[A-Za-z0-9_-]+$" });
const selectedName = Type.String({ minLength: 1, maxLength: 8000, pattern: "\\S" });
const payrollLinkSchema = Type.Object({
    kind: Type.Literal("payroll"),
    group: analysisGroup,
    output: Type.Union([Type.Literal("total"), Type.Literal("room"), Type.Literal("largest"), Type.Literal("contracts")]),
    player: analysisField,
    salary: analysisField,
    units: Type.Union([Type.Literal("dollars"), Type.Literal("thousands"), Type.Literal("millions")]),
    filters: Type.Record(Type.String(), Type.String({ maxLength: 8000 }), { maxProperties: 60 }),
    threshold: Type.Optional(Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER })),
    included: Type.Optional(Type.Array(selectedName, { minItems: 1, maxItems: 1000, uniqueItems: true })),
    example: Type.Optional(Type.Union([Type.Literal("signed"), Type.Literal("all")]))
}, { additionalProperties: false });

const researchLinkSchema = Type.Object({
    kind: Type.Literal("research"),
    group: analysisGroup,
    output: Type.Union([Type.Literal("ranking"), Type.Literal("difference"), Type.Literal("rows")]),
    unit: Type.Union([Type.Literal(""), Type.Literal("$"), Type.Literal("%")]),
    selected: Type.Array(selectedName, { maxItems: 4, uniqueItems: true }),
    view: Type.Object({
        label: analysisField,
        metric: analysisField,
        order: Type.Union([Type.Literal("Highest"), Type.Literal("Lowest")]),
        limit: Type.Union([Type.Literal(5), Type.Literal(10), Type.Literal(25)]),
        page: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
        search: Type.String({ maxLength: 100 }),
        filters: Type.Array(Type.Object({
            column: analysisField,
            value: Type.Union([Type.Number(), Type.String({ maxLength: 8000 })])
        }, { additionalProperties: false }), { maxItems: 60 }),
        percentage: Type.Optional(Type.Union([Type.Literal("fraction"), Type.Literal("points")]))
    }, { additionalProperties: false })
}, { additionalProperties: false });
export const notebookAnalysisSchema = Type.Union([payrollLinkSchema, researchLinkSchema]);

const notebookCellSchema = Type.Object({
    analysis: Type.Optional(notebookAnalysisSchema),
    dashboard: Type.Optional(dashboardPinSchema),
    id: Type.String({ minLength: 1, maxLength: 80 }),
    kind: Type.Union([Type.Literal("sql"), Type.Literal("ask"), Type.Literal("markdown")]),
    source: Type.String({ maxLength: 8000 }),
    result: Type.Optional(notebookResultSchema),
    error: Type.Optional(Type.String({ maxLength: 2000 })),
    error_kind: Type.Optional(Type.Union([Type.Literal("read_only"), Type.Literal("validation"), Type.Literal("execution"), Type.Literal("cancelled"), Type.Literal("unavailable")])),
    error_line: Type.Optional(Type.Integer({ minimum: 1, maximum: 1000 })),
    error_column: Type.Optional(Type.Integer({ minimum: 1, maximum: 1000 })),
    ran_at: Type.Optional(Type.String({ maxLength: 40 }))
}, { additionalProperties: false });
export const notebookPayloadSchema = Type.Object({
    cells: Type.Array(notebookCellSchema, { maxItems: 40 })
}, { additionalProperties: false });

const boardPinSchema = Type.Object({
    kind: Type.Union([Type.Literal("cap_scenario"), Type.Literal("trade_scenario"), Type.Literal("artifact_ref")]),
    object_id: Type.String({ minLength: 1, maxLength: 120 }),
    note: Type.Optional(Type.String({ maxLength: 120 }))
}, { additionalProperties: false });

const boardRowSchema = Type.Array(Type.Object({
    player_id: Type.Integer({ minimum: 1 })
}, { additionalProperties: false }), { maxItems: 50 });
const boardColumnSchema = Type.Array(Type.Object({
    metric_id: Type.String({ minLength: 1, maxLength: 64 })
}, { additionalProperties: false }), { maxItems: 30 });
const boardSeasonSchema = Type.String({ minLength: 1, maxLength: 12 });
const boardTemplateSchema = Type.Optional(Type.String({ maxLength: 64 }));
export const boardPayloadSchema = Type.Union([
    Type.Object({
        season: boardSeasonSchema,
        pins: Type.Optional(Type.Array(boardPinSchema, { maxItems: 20 })),
        rows: Type.Array(Type.Object({
            player_id: Type.Integer({ minimum: 1 })
        }, { additionalProperties: false }), { minItems: 1, maxItems: 50 }),
        columns: Type.Array(Type.Object({
            metric_id: Type.String({ minLength: 1, maxLength: 64 })
        }, { additionalProperties: false }), { minItems: 1, maxItems: 30 }),
        template_id: boardTemplateSchema
    }, { additionalProperties: false }),
    Type.Object({
        season: boardSeasonSchema,
        pins: Type.Array(boardPinSchema, { minItems: 1, maxItems: 20 }),
        rows: boardRowSchema,
        columns: boardColumnSchema,
        template_id: boardTemplateSchema
    }, { additionalProperties: false })
]);


const comparisonEntityBase = {
    id: Type.String({ minLength: 1, maxLength: 80 }),
    label: Type.Optional(Type.String({ maxLength: 160 })),
    season: Type.Optional(Type.String({ minLength: 1, maxLength: 12 }))
};
const comparisonPlayerEntitySchema = Type.Object({
    ...comparisonEntityBase,
    kind: Type.Literal("player"),
    player_id: Type.Integer({ minimum: 1 })
}, { additionalProperties: false });
const comparisonLineupEntitySchema = Type.Object({
    ...comparisonEntityBase,
    kind: Type.Literal("lineup"),
    group_id: Type.String({ minLength: 1, maxLength: 120 }),
    team: Type.Optional(Type.String({ minLength: 2, maxLength: 4 }))
}, { additionalProperties: false });
const comparisonTradeEntitySchema = Type.Object({
    ...comparisonEntityBase,
    kind: Type.Literal("trade"),
    legs: tradeScenarioPayloadSchema.properties.legs,
    tpes: tradeScenarioPayloadSchema.properties.tpes,
}, { additionalProperties: false });
export const comparisonBoardPayloadSchema = Type.Object({
    entity_type: Type.Union([Type.Literal("player"), Type.Literal("lineup"), Type.Literal("trade")]),
    season: Type.String({ minLength: 1, maxLength: 12 }),
    entities: Type.Array(Type.Union([comparisonPlayerEntitySchema, comparisonLineupEntitySchema, comparisonTradeEntitySchema]), { minItems: 0, maxItems: 6 })
}, { additionalProperties: false });

export const matchupDossierPayloadSchema = Type.Object({
    team_a: Type.String({ pattern: "^[A-Z]{2,4}$" }),
    team_b: Type.String({ pattern: "^[A-Z]{2,4}$" }),
    season: Type.String({ pattern: "^\\d{4}-\\d{2}$" })
}, { additionalProperties: false });

const rankedBoardEntrySchema = Type.Object({
    name: Type.String({ minLength: 1, maxLength: 120 }),
    tier: Type.Integer({ minimum: 1, maximum: 12 }),
    note: Type.Optional(Type.String({ maxLength: 280 })),
    player_id: Type.Optional(Type.Integer({ minimum: 1 }))
}, { additionalProperties: false });

export const rankedBoardPayloadSchema = Type.Object({
    population: Type.Union([Type.Literal("draft"), Type.Literal("free_agency")]),
    season: Type.String({ minLength: 1, maxLength: 12 }),
    entries: Type.Array(rankedBoardEntrySchema, { minItems: 1, maxItems: 150 }),
    tiers: Type.Optional(Type.Array(Type.Object({
        label: Type.String({ minLength: 1, maxLength: 60 })
    }, { additionalProperties: false }), { maxItems: 12 }))
}, { additionalProperties: false });

const reportSectionSchema = Type.Union([
    Type.Object({
        kind: Type.Literal("pin"),
        object_id: Type.String({ minLength: 1, maxLength: 120 }),
        note: Type.Optional(Type.String({ maxLength: 280 })),
        since: Type.Optional(Type.String({ maxLength: 40 })),
        captured: Type.Optional(Type.Object({
            object_id: Type.String({ maxLength: 120 }),
            kind: Type.String({ maxLength: 40 }),
            title: Type.String({ maxLength: 300 }),
            payload: Type.Unknown(),
            captured_at: Type.String({ maxLength: 40 }),
            archived: Type.Optional(Type.Boolean())
        }, { additionalProperties: false }))
    }, { additionalProperties: false }),
    Type.Object({
        kind: Type.Literal("text"),
        heading: Type.Optional(Type.String({ maxLength: 200 })),
        body: Type.String({ minLength: 1, maxLength: 4000 }),
        authored: Type.Optional(Type.Literal("agent"))
    }, { additionalProperties: false })
]);
export const reportPayloadSchema = Type.Object({
    season: Type.Optional(Type.String({ minLength: 1, maxLength: 12 })),
    intro: Type.Optional(Type.String({ maxLength: 2000 })),
    sections: Type.Array(reportSectionSchema, { minItems: 1, maxItems: 40 })
}, { additionalProperties: false });
