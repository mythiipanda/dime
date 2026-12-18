import type { AnswerSubmission } from "./submit-tool.js";

const ASK_ANCHOR_RE = /\b[A-Z][A-Z0-9]{1,}\b|\b[a-z]+[A-Z][\w%]*|\b\d+(?:[.,]\d+)*%?\b|\b[A-Z][a-z]{2,}\b/g;
const ASK_SUBSTANCE_RE = /\b[a-z]{4,}\b/g;
const ASK_NUMERIC_RE = /\b\d+(?:[.,]\d+)*%?\b/g;
const ASK_STOPWORDS = new Set([
    "the", "and", "for", "with", "which", "what", "each", "both", "using", "across",
    "compare", "comparison", "comparisons", "show", "shows", "shown", "include", "includes", "including", "provide", "provides", "provided",
    "compute", "computes", "computed", "analyze", "analyse", "analyzed", "analysed", "analyzing", "analysing", "analysis", "analyses",
    "summarize", "summarise", "summarized", "summarised", "summarizing", "summarising", "summary", "summaries", "report", "reports", "reported",
    "build", "builds", "built", "create", "creates", "created", "give", "gives", "given", "list", "lists", "listed", "make", "makes", "made",
    "then", "also", "use", "uses", "used", "submit", "hang", "answer", "answers", "answered", "response", "responses",
    "who", "when", "where", "why", "how", "did", "does", "do", "is", "are", "was", "were", "has", "have", "had",
    "many", "much", "most", "least", "best", "worst", "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "last", "all", "any", "every", "from", "into",
    "over", "under", "between", "against", "versus", "vs", "per", "during",
    "walk", "walks", "walked", "walking", "walkthrough", "walkthroughs", "tell", "tells", "told", "telling",
    "run", "runs", "running", "take", "takes", "took", "taking", "talk", "talks", "talked", "talking",
    "guide", "guides", "guided", "guiding", "narrate", "narrates", "narrated", "recap", "recaps", "recapped",
    "elaborate", "elaborates", "elaborated", "expand", "expands", "expanded", "expanding", "say", "says", "said", "state", "states", "stated",
    "explain", "explains", "explained", "explaining", "explanation", "explanations",
    "describe", "describes", "described", "describing", "description", "descriptions",
    "break", "breaks", "breaking", "breakdown", "breakdowns", "down", "step", "steps",
    "exact", "exactly", "situation", "situations", "me", "us", "their", "theirs", "its", "this", "that", "these", "those",
    "please", "through", "throughout", "thorough", "thoroughly", "detail", "details", "detailed", "delve", "delves", "delving",
    "dive", "dives", "diving", "unpack", "unpacks", "unpacking", "outline", "outlines", "outlined",
    "present", "presents", "presented", "presentation", "presentations", "format", "formats", "formatted",
    "result", "results", "output", "outputs", "assess", "assesses", "assessed", "assessment", "evaluate", "evaluates", "evaluated", "evaluating", "evaluation",
    "rank", "ranks", "ranked", "ranking", "rankings", "calculate", "calculates", "calculated", "calculating", "determine", "determines", "determined", "determining",
    "identify", "identifies", "identified", "identifying", "examine", "examines", "examined", "discuss", "discusses", "discussed",
    "review", "reviews", "reviewed", "clarify", "clarifies", "clarified", "illustrate", "illustrates", "illustrated",
    "demonstrate", "demonstrates", "demonstrated", "highlight", "highlights", "highlighted",
    "table", "tables", "chart", "charts", "graph", "graphs", "memo", "memos", "card", "cards",
    "artifact", "artifacts", "artefact", "artefacts", "visual", "visuals", "visualization", "visualizations", "visualisation", "visualisations",
    "dashboard", "dashboards", "deliverable", "deliverables", "sentence", "sentences", "paragraph", "paragraphs", "bullet", "bullets",
    "takeaway", "takeaways", "headline", "headlines",
    "they", "them", "he", "she", "we", "you", "your", "yours", "our", "ours", "his", "her", "hers",
    "himself", "herself", "itself", "themselves", "anyone", "everyone", "someone", "anybody", "everybody", "somebody",
    "anything", "everything", "something", "nothing",
    "can", "could", "would", "should", "might", "shall", "will", "may", "must", "being", "been", "become", "becomes", "became",
    "seem", "seems", "seemed", "appear", "appears", "appeared", "remain", "remains", "remained",
    "happen", "happens", "happened", "mean", "means", "meant",
    "about", "above", "after", "again", "along", "among", "before", "behind", "below", "beneath", "beside", "besides", "beyond",
    "inside", "outside", "toward", "towards", "within", "without", "around", "since", "until", "unless", "despite", "except",
    "regarding", "concerning", "onto", "upon", "amid", "amidst", "amongst",
    "there", "other", "others", "another", "either", "neither", "because", "though", "although", "while", "whilst",
    "however", "therefore", "thus", "hence", "moreover", "furthermore", "otherwise", "instead", "rather", "whether", "whose",
    "really", "actually", "precisely", "specifically", "accurate", "precise", "careful", "full", "fully", "clear", "clearly", "concise", "concisely",
    "simple", "simply", "just", "merely", "only", "even", "still", "very", "more", "less",
    "large", "larger", "largest", "small", "smaller", "smallest", "short", "shorter", "shortest", "brief", "briefly", "long", "longer", "longest",
    "broad", "narrow", "comprehensive", "complex", "complicated",
    "here", "than", "some", "same", "such", "own", "else", "once", "ever", "never", "often", "always", "maybe", "already", "sometimes", "usually",
    "half", "halftime", "quarter", "quarters",
    "math", "maths", "number", "numbers", "figure", "figures", "calculation", "calculations",
    "note", "notes", "question", "questions", "ask", "asks", "asked", "asking", "clause", "clauses", "part", "parts", "portion", "portions",
    "subquestion", "subquestions", "thing", "things", "way", "ways", "kind", "kinds", "type", "types", "sort", "sorts", "example", "examples"
]);
const ASK_SKIP_RE = /\b(?:cite|source|verify_answer|submit_answer|footnote|provenance)\b/i;
const ASK_TIEBREAK_RE = /\bties\s+(?:go|goes|by|to|in|are\s+broken)|\btie-?breaks?\b|\btied\b[^.?!]*\branks?\s+ahead|\bascending\s+ties|\bties\s+(?:person_id|player_id|alphabetically)|\bties\s+on\s+\w+\s+go\b|\blexicographic\s+ties\b/i;
const ASK_FORMAT_DIRECTIVE_RE = /\bkeep\s+(?:it|this|the\s+(?:answer|response))\s+(?:short|brief|concise|simple\b)\b|\bin\s+plain\s+english\b|\bexplain\s+like\s+i\b|\beli5\b|\bin\s+bullet\s+points?\b|\bquick\s+(?:answer|summary|recap)\b|\bfor\s+a\s+beginner\b|\bthanks?\s+in\s+advance\b|\bmuch\s+appreciated\b|\basking\s+for\s+a\s+friend\b|^i\s+(?:need|want|require)\s+(?:this|these|it)\s+for\b|^it\s+is\s+for\s+(?:a|an|the|my)\b|\bone[- ]line\b|\bbottom[ -]line\b|\bsingle\s+sentence\b|\bin\s+one\s+sentence\b|\bone-liner\b|\bto\s+(?:one|two|three|\d)\s+decimals?\b|\bdecimals?\s+places?\b|\bround(?:ed)?\s+to\b/i;
const ASK_CONSTRAINT_RE = /^(?:treat|assume|assuming|ignore|ignoring|apply|applying|use|using|exclude|excluding|include|including|count|counting|weight|weighting|prorate|prorating|blend|blending|cap|capping|limit|limiting|restrict|restricting|filter|filtering|normalize|normalizing|scale|scaling|regress|shrink|smooth|project|projecting|stipulate|stipulating)\b/i;
const ASK_STIPULATION_RE = /^(?:don\'t|do not)\b|^(?:pool|cohort|population|sample|denominator|scope)\s*:|\bis\s+(?:projected|assumed|given|stipulated|fixed|held)\s+(?:at|to|as)\b/i;
const ASK_FORMAT_DIRECTIVE_MAX_CHARS = 70;
const EVIDENCE_ANCHOR_RE = /\b[A-Z][A-Z0-9]{1,}\b|\b\d+(?:[.,]\d+)*%?\b/g;
const ASK_MANNER_IMPERATIVE_RE = /^(?:please\s+)?(?:confirm|ensure|double[- ]check|make\s+sure|be\s+(?:precise|exact|accurate|careful|thorough)|remember\s+to|verify|validate|cross[- ]check)\b/i;
const ASK_ENTITY_TOKEN_RE = /\b[A-Z][A-Za-z0-9]+\b|\b[a-z]+[A-Z][\w%]*\b/g;

function mannerOnlyClause(clause: string): boolean {
    if (!ASK_MANNER_IMPERATIVE_RE.test(clause))
        return false;
    if (numericAskAnchors(clause).size > 0 || askSubstanceAnchors(clause).size > 0)
        return false;
    const rest = clause.replace(ASK_MANNER_IMPERATIVE_RE, "");
    return (rest.match(ASK_ENTITY_TOKEN_RE) ?? []).length === 0;
}

export function askClauses(question: string): string[] {
    return question
        .split(/[?;!\n]+|(?<=\.)\s+(?=[A-Z])/)
        .map(clause => clause.trim())
        .filter(clause => clause.length >= 12 && !ASK_SKIP_RE.test(clause) && !ASK_TIEBREAK_RE.test(clause) && !ASK_CONSTRAINT_RE.test(clause) && !ASK_STIPULATION_RE.test(clause)
            && !(clause.length <= ASK_FORMAT_DIRECTIVE_MAX_CHARS && ASK_FORMAT_DIRECTIVE_RE.test(clause))
            && !mannerOnlyClause(clause));
}

function legacyAskAnchors(clause: string): Set<string> {
    return new Set(
        (clause.match(ASK_ANCHOR_RE) ?? [])
            .map(token => token.toLowerCase())
            .filter(token => !ASK_STOPWORDS.has(token))
    );
}

function askSubstanceAnchors(clause: string): Set<string> {
    return new Set(
        (clause.match(ASK_SUBSTANCE_RE) ?? [])
            .filter(token => !ASK_STOPWORDS.has(token))
    );
}

function numericAskAnchors(clause: string): Set<string> {
    return new Set(
        (clause.match(ASK_NUMERIC_RE) ?? [])
            .map(token => token.toLowerCase())
            .filter(token => !ASK_STOPWORDS.has(token))
    );
}

function askAnchors(clause: string): Set<string> {
    const substance = askSubstanceAnchors(clause);
    return substance.size > 0 ? substance : legacyAskAnchors(clause);
}

function substanceForms(token: string): Set<string> {
    const forms = new Set([token]);
    if (token.length > 6 && token.endsWith("ies"))
        forms.add(`${token.slice(0, -3)}y`);
    if (token.length > 5 && token.endsWith("s") && !token.endsWith("ss"))
        forms.add(token.slice(0, -1));
    if (!token.endsWith("s")) {
        forms.add(`${token}s`);
        if (token.endsWith("y") && token.length > 5)
            forms.add(`${token.slice(0, -1)}ies`);
    }
    if (!token.endsWith("ing"))
        forms.add(token.endsWith("e") && token.length > 4 ? `${token.slice(0, -1)}ing` : `${token}ing`);
    if (token.length > 6 && token.endsWith("ing")) {
        let base = token.slice(0, -3);
        if (/([bcdfgkmnprstz])\1$/.test(base))
            base = base.slice(0, -1);
        forms.add(base);
        forms.add(`${base}e`);
        forms.add(`${base}er`);
        forms.add(`${base}ers`);
        forms.add(`${base}ed`);
        forms.add(`${base}es`);
        forms.add(`${base}s`);
    }
    return forms;
}

function substanceCovered(anchor: string, tokens: ReadonlySet<string>): boolean {
    return [...substanceForms(anchor)].some(form => tokens.has(form));
}

function temporalSubstanceCovered(anchor: string, numeric: ReadonlySet<string>, haystack: string): boolean {
    if (!/^(?:season|seasons|year|years)$/.test(anchor))
        return false;
    return [...numeric].some(token => /^(?:19|20)\d\d$/.test(token) && haystack.includes(token));
}

function evidenceAnchors(clause: string): Set<string> {
    return new Set(
        (clause.match(EVIDENCE_ANCHOR_RE) ?? [])
            .map(token => token.toLowerCase())
            .filter(token => !ASK_STOPWORDS.has(token))
    );
}

export function hasNonStopwordEvidenceAnchor(text: string): boolean {
    return (text.match(EVIDENCE_ANCHOR_RE) ?? [])
        .some(token => !ASK_STOPWORDS.has(token.toLowerCase()) && token.toLowerCase() !== "nba");
}

function submissionHaystack(input: Pick<AnswerSubmission, "blocks" | "artifacts">): string {
    return (
        input.blocks.map(block => block.text).join(" ") + " " +
        JSON.stringify(input.artifacts ?? [])
    ).toLowerCase();
}

export function auditEvidenceCoverage(
    question: string,
    input: Pick<AnswerSubmission, "blocks" | "artifacts">,
    evidenceText: string
): string[] {
    const haystack = submissionHaystack(input);
    const unevidenced: string[] = [];
    for (const clause of askClauses(question)) {
        const anchors = evidenceAnchors(clause);
        if (anchors.size === 0)
            continue;
        if (![...anchors].some(token => haystack.includes(token)))
            continue;
        if (![...anchors].some(token => evidenceText.includes(token)))
            unevidenced.push(clause);
    }
    return unevidenced;
}

export function auditAskCoverage(
    question: string,
    input: Pick<AnswerSubmission, "blocks" | "artifacts">
): string[] {
    const haystack = submissionHaystack(input);
    const haystackTokens = new Set(haystack.match(/[a-z]+/g) ?? []);
    const uncovered: string[] = [];
    for (const clause of askClauses(question)) {
        const substance = askSubstanceAnchors(clause);
        if (substance.size > 0) {
            const numeric = numericAskAnchors(clause);
            const numericCovered = numeric.size === 0 || [...numeric].some(token => haystack.includes(token));
            if (!numericCovered || ![...substance].some(token => substanceCovered(token, haystackTokens) || temporalSubstanceCovered(token, numeric, haystack)))
                uncovered.push(clause);
            continue;
        }
        const anchors = askAnchors(clause);
        if (anchors.size === 0)
            continue;
        const covered = [...anchors].some(token => haystack.includes(token));
        if (!covered)
            uncovered.push(clause);
    }
    return uncovered;
}
