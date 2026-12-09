const SCAFFOLD_HEADING_START = /(?:^|\n)[ \t]*#{1,6}[ \t]*\*{0,3}\s*(?:uncovered[ \t]+sub-?questions?|omitted)\b/gi;
const SCAFFOLD_BOLD_START = /\*{2,3}(?:uncovered[ \t]+sub-?questions?|omitted)\b/gi;
const SCAFFOLD_BARE_LINE_START = /(?:^|\n)[ \t]*uncovered[ \t]+sub-?questions?\b/gi;
const SECTION_BOUNDARY = /\n[ \t]*#{1,6}[ \t]|\n[ \t]*-{3,}[ \t]*(?=\n|$)/g;

function scaffoldRanges(text: string): Array<[number, number]> {
    const ranges: Array<[number, number]> = [];
    const collect = (re: RegExp) => {
        re.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = re.exec(text))) {
            let start = match.index + (match[0].startsWith("\n") ? 1 : 0);
            const before = text.slice(0, start);
            const ruleBefore = before.match(/\n[ \t]*-{3,}[ \t]*\n+$/);
            if (ruleBefore)
                start = before.length - ruleBefore[0].length + 1;
            const lineEnd = text.indexOf("\n", start);
            const lineStop = lineEnd === -1 ? text.length : lineEnd;
            const lineStart = text.lastIndexOf("\n", start - 1) + 1;
            const linePrefix = text.slice(lineStart, start + match[0].length);
            const isBullet = /^[ \t]*[-*][ \t]/.test(linePrefix) && !/^[ \t]*#{1,6}/.test(linePrefix);
            let end: number;
            if (isBullet) {
                end = lineStop;
            } else {
                SECTION_BOUNDARY.lastIndex = start + match[0].length;
                const boundary = SECTION_BOUNDARY.exec(text);
                end = boundary ? boundary.index : text.length;
            }
            ranges.push([start, end]);
            re.lastIndex = end;
        }
    };
    collect(SCAFFOLD_HEADING_START);
    collect(SCAFFOLD_BOLD_START);
    collect(SCAFFOLD_BARE_LINE_START);
    return ranges;
}

function newlineSentenceBoundary(text: string, index: number): boolean {
    if (text[index - 1] === "\n" || text[index + 1] === "\n")
        return true;
    return /^\s*(?:#{1,6}\s|[-*+]\s|\d+[.)]\s|\|)/.test(text.slice(index + 1, index + 100));
}

function sentenceBoundaryChar(text: string, index: number): boolean {
    const char = text[index];
    if (char === "\n")
        return newlineSentenceBoundary(text, index);
    if (char === "!" || char === "?")
        return true;
    if (char !== ".")
        return false;
    if (/[\dA-Za-z]/.test(text[index - 1] ?? "") && /[\dA-Za-z]/.test(text[index + 1] ?? ""))
        return false;
    return !/\b(?:e\.g|i\.e|vs|etc|inc|fig|approx|ca)$\./i.test(text.slice(Math.max(0, index - 8), index + 1));
}

function sentenceClosingChar(char: string | undefined): boolean {
    return char !== undefined && /[\)\]\}"'”’]/.test(char);
}

function stripSentenceAt(text: string, index: number): [number, number] {
    let start = index;
    while (start > 0 && !sentenceBoundaryChar(text, start - 1))
        start -= 1;
    while (start < index && /\s/.test(text.charAt(start)))
        start += 1;
    let end = index;
    while (end < text.length && !sentenceBoundaryChar(text, end))
        end += 1;
    if (end < text.length && ".!?".includes(text.charAt(end))) {
        end += 1;
        const closersStart = end;
        while (end < text.length && sentenceClosingChar(text[end]))
            end += 1;
        if (end > closersStart && end < text.length && ".!?".includes(text.charAt(end))) {
            end += 1;
            while (end < text.length && sentenceClosingChar(text[end]))
                end += 1;
        }
    }
    return [start, end];
}

function prefixCarriesSubstance(text: string): boolean {
    const trimmed = text.trim();
    if (/^(?:i\b|let\s+me\b|now\b|then\b|next\b)/i.test(trimmed))
        return false;
    return clauseCarriesSubstance(trimmed) && !EMBEDDED_MACHINERY_RE.test(trimmed);
}

const SUBSTANTIVE_CLAUSE_VERB_RE = /\b(?:is|are|was|were|has|have|had|holds?|held|allows?|allowed|leads?|led|posts?|posted|records?|recorded|shows?|showed|outpaces?|outpaced|ranks?|ranked|wins?|won|loses?|lost|scores?|scored|averages?|averaged|generates?|generated|produces?|produced|remains?|remained|sits?|sat|stands?|stood|finish(?:es|ed)?|tall(?:y|ies|ied)|notch(?:es|ed)?|paces?|paced)\b/i;
const EMBEDDED_MACHINERY_RE = /\b(?:(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+omitted\s+part(?:\(s\)|s)?\s+recorded|submit_answer|(?:structured|table|visual|submission)\s+(?:table\s+)?artifacts?)\b/i;

function clauseCarriesSubstance(text: string): boolean {
    const trimmed = text.trim();
    if (!SUBSTANTIVE_CLAUSE_VERB_RE.test(trimmed))
        return false;
    return /\b\d[\d,]*(?:\.\d+)?%?\b/.test(trimmed) || (trimmed.length >= 40 && trimmed.split(/\s+/).length >= 6);
}

function trailingClauseCarriesSubstance(text: string): boolean {
    return clauseCarriesSubstance(text) && !EMBEDDED_MACHINERY_RE.test(text);
}

const SECTION_LABEL_NOUN_RE = /(?:position|tiers?|options?|consequences?|verdict|breakdown|summary|analysis|situation|impacts?|implications?|outlook|context|constraints?|framework|landscape|mechanics|overview|scenarios?|packages?|targets?)\s*$/i;

function topicLabelBulletLine(line: string): boolean {
    const match = /^\s*(?:[-*+]|\d+[.)])\s+(.+?)\s*$/.exec(line);
    if (!match)
        return false;
    const body = (match[1] ?? "").replace(/^\[[ xX]\]\s+/, "").replace(/[*_`]/g, "").trim();
    if (!body || /[.!?]["'”’\)\]\}]*$/.test(body))
        return false;
    if (SUBSTANTIVE_CLAUSE_VERB_RE.test(body))
        return false;
    const label = body.replace(/\s*\([^()]*\)\s*$/, "").trim();
    return SECTION_LABEL_NOUN_RE.test(label);
}

function stripTopicLabelBullets(text: string): string {
    let removed = false;
    const kept = text.split("\n").filter(line => {
        if (!topicLabelBulletLine(line))
            return true;
        removed = true;
        return false;
    });
    return removed ? kept.join("\n").replace(/\n{3,}/g, "\n\n").trim() : text;
}

function substantiveRemainder(text: string): boolean {
    const cleaned = text.replace(/[\s,.;:!?()\[\]{}"'”’—–-]+/g, " ").trim();
    return cleaned.length > 0 && clauseCarriesSubstance(cleaned) && !EMBEDDED_MACHINERY_RE.test(cleaned);
}

function parentheticalClauseCut(text: string, index: number, start: number, end: number): [number, number] | null {
    let open = -1;
    let backwardDepth = 0;
    for (let position = index - 1; position >= start; position--) {
        if (text[position] === ")")
            backwardDepth += 1;
        else if (text[position] === "(") {
            if (backwardDepth === 0) {
                open = position;
                break;
            }
            backwardDepth -= 1;
        }
    }
    if (open < start)
        return null;
    let close = -1;
    let forwardDepth = 1;
    for (let position = open + 1; position < end; position++) {
        if (text[position] === "(")
            forwardDepth += 1;
        else if (text[position] === ")") {
            forwardDepth -= 1;
            if (forwardDepth === 0) {
                close = position;
                break;
            }
        }
    }
    if (close === -1 || close < index)
        return null;
    const before = text.slice(start, open);
    const after = text.slice(close + 1, end);
    if (!substantiveRemainder(`${before} ${after}`))
        return null;
    let cutStart = open;
    let cutEnd = close + 1;
    if (!before.trim()) {
        while (cutEnd < end && /\s/.test(text.charAt(cutEnd)))
            cutEnd += 1;
        if (cutEnd < end && /[,.;:!?]/.test(text.charAt(cutEnd))) {
            cutEnd += 1;
            while (cutEnd < end && /\s/.test(text.charAt(cutEnd)))
                cutEnd += 1;
        }
    }
    else if (!after.replace(/[\s.!?\)\]\}"'”’]+/g, "")) {
        while (cutStart > start && /\s/.test(text.charAt(cutStart - 1)))
            cutStart -= 1;
    }
    return [cutStart, cutEnd];
}

function stripMachineryAt(text: string, index: number, frameEnd?: number): [number, number] {
    const [start, end] = stripSentenceAt(text, index);
    const parenthetical = parentheticalClauseCut(text, index, start, end);
    if (parenthetical)
        return parenthetical;
    const frameText = text.slice(index, frameEnd);
    const coverageFrame = /^\s*(?:the\s+)?(?:analysis|breakdown|review|workup|evaluation)\s+(?:covered|covers|included|includes|examined|examines|reviewed|reviews|summarized|summarizes|documented|documents)$/i.test(frameText);
    const submissionFrame = /^\s*(?:the\s+)?(?:final\s+)?(?:answer|response|submission)\s+.+\b(?:submitted|delivered|sent|filed|finalized|finalised|completed)(?:\s+successfully)?$/i.test(frameText);
    const deliveryCoverageFrame = /^\s*(?:the\s+)?(?:[\w-]+\s+){0,3}(?:analysis|breakdown|review|workup|evaluation)\s*(?:,?\s*(?:with|including|covering|spanning)\s+[^.!?\n]{0,160}?)?\s*,?\s*(?:has|have|had|was|is)\s+(?:(?:now|already|successfully|fully)\s+)?(?:been\s+)?(?:delivered|completed|complete|submitted|sent|finalized|finalised|finished)$/i.test(frameText);
    if ((coverageFrame || submissionFrame || deliveryCoverageFrame) && frameEnd !== undefined && frameEnd > start && frameEnd < end) {
        const trailing = text.slice(frameEnd, end);
        const leadLength = (trailing.match(/^\s*[:—–,]?\s*(?:(?:showing|noting|demonstrating)\s+)?/) ?? [""])[0].length;
        const contentStart = frameEnd + leadLength;
        if (trailingClauseCarriesSubstance(text.slice(contentStart, end)))
            return [start, contentStart];
    }
    const intentFrame = /^(?:i\b|let\s+me\b)/i.test(frameText);
    if (intentFrame && frameEnd !== undefined && frameEnd > start && frameEnd < end) {
        const trailing = text.slice(frameEnd, end);
        for (const boundary of trailing.matchAll(/[:;]\s*|[—–]\s*|,\s+(?=which\b|because\b|so\b|and\b|but\b)/gi)) {
            const contentStart = frameEnd + boundary.index + boundary[0].length;
            if (trailingClauseCarriesSubstance(text.slice(contentStart, end)))
                return [start, contentStart];
        }
    }
    const prefix = text.slice(start, index);
    let cut = -1;
    for (const match of prefix.matchAll(/[,;]\s+|[—–]\s*/g)) {
        const boundary = start + match.index;
        if (prefixCarriesSubstance(text.slice(start, boundary)))
            cut = boundary;
    }
    if (cut >= 0)
        return [cut, end];
    const subordinate = prefix.search(/\b(?:because|since|which)\b/i);
    if (subordinate > 0 && prefixCarriesSubstance(prefix.slice(0, subordinate)))
        return [start + subordinate, end];
    return [start, end];
}

const META_NARRATION_TRIGGERS = [
    /\brun_status\s+confirms\b/gi,
    /\bsubmitted\s*:\s*true\b/gi,
    /\b\d+\s+tool\s+calls?\s+made\b/gi,
    /\b\d+\s+sources?\s+referenced\b/gi,
    /\b\d+\s+seconds?\s+remaining\s+on\s+budget\b/gi,
    /\bsubmit_answer\b/g,
    /`(?:omitted|artifacts|blocks)`/g,
    /(?:^|\s)(?:no|all)\s+(?:remaining\s+)?sub-questions?\s+(?:remain|are)\s+uncovered/gi,
    /\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+omitted\s+part(?:\(s\)|s)?\s+recorded\b/gi,
    /\bi(?:\s+(?:need|want|have|must|should|will|am|can)\s+to|\s+will|'ll|(?:\s+am)?\s+going\s+to)?\s+(?:now\s+)?(?:submit|finalize|finalise|wrap\s+up)\b/gi,
    /\bi\s+(?:successfully\s+)?(?:submitted|delivered|finalized|finalised)\b/gi,
    /\blet\s+me\s+(?:now\s+)?(?:submit|finalize|finalise|wrap\s+up)\b/gi,
    /(?:^|\s)(?:the\s+)?(?:final\s+)?(?:answer|response|submission)\s+(?:was|is|has(?:\s+already)?\s+been|had(?:\s+already)?\s+been)\s+(?:already\s+)?(?:successfully\s+)?(?:submitted|delivered|sent|filed|finalized|finalised|completed)(?:\s+successfully)?\b/gi,
    /\b(?:answer|response|submission)\s+submitted\s+successfully\b/gi,
    /(?:^|\s)(?:the\s+)?answer\s+submitted\s+with\s+\d+\s+block(?:\(s\)|s)?\b/gi,
    /(?:^|\s)(?:the\s+)?(?:analysis|breakdown|review|workup|evaluation)\s+(?:covered|covers|included|includes|examined|examines|reviewed|reviews|summarized|summarizes|documented|documents)\b/gi,
    /(?:^|\s)(?:the\s+)?(?:[\w-]+\s+){0,3}(?:analysis|breakdown|review|workup|evaluation)\s*(?:,?\s*(?:with|including|covering|spanning)\s+[^.!?\n]{0,160}?)?\s*,?\s*(?:has|have|had|was|is)\s+(?:(?:now|already|successfully|fully)\s+)?(?:been\s+)?(?:delivered|completed|complete|submitted|sent|finalized|finalised|finished)\b/gi,
    /\bi(?:'ll|\s+will|\s+(?:need|want|have)\s+to|\s+(?:should|must|can)|(?:\s+am|'m)\s+going\s+to)\s+(?:first\s+|now\s+|quickly\s+|also\s+|next\s+)?(?:walk\s+through|load|pull|check|examine|gather|fetch|compile|dig\s+into|look\s+(?:at|into)|break\s+down|go\s+through|grab|start\s+(?:by|with)|verify|compare|trace|map\s+out|explore|inspect|analyze|analyse|evaluate)\b/gi,
    /\blet\s+me\s+(?:first\s+|now\s+|quickly\s+|also\s+|next\s+)?(?:walk\s+through|load|pull|check|examine|gather|fetch|compile|dig\s+into|look\s+(?:at|into)|break\s+down|go\s+through|grab|start\s+(?:by|with)|verify|compare|trace|map\s+out|explore|inspect|analyze|analyse|evaluate)\b/gi,
];

function delimitersBalanced(text: string): boolean {
    const pairs: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
    const closers = new Set(Object.values(pairs));
    const stack: string[] = [];
    let straightQuotes = 0;
    let smartOpen = 0;
    let smartClose = 0;
    for (let index = 0; index < text.length; index++) {
        const char = text.charAt(index);
        const pair = pairs[char];
        if (pair) {
            stack.push(pair);
            continue;
        }
        if (closers.has(char)) {
            if (stack.pop() !== char)
                return false;
            continue;
        }
        if (char === "\"") {
            if (!(/\d/.test(text[index - 1] ?? "") && /[\s,.;:!?)]/.test(text[index + 1] ?? " ")))
                straightQuotes += 1;
        }
        else if (char === "“")
            smartOpen += 1;
        else if (char === "”")
            smartClose += 1;
    }
    return stack.length === 0 && straightQuotes % 2 === 0 && smartOpen === smartClose;
}

function structuralMarkdownLine(line: string): boolean {
    return /^\s*(?:#{1,6}\s|\||-{3,}\s*$)/.test(line);
}

function fragmentLineStart(line: string, continuation: boolean): boolean {
    let rest = line.trimStart();
    const bullet = /^(?:>\s*)?(?:(?:[-*+]|\d+[.)])\s+)/.test(rest);
    rest = rest.replace(/^(?:>\s*)?(?:(?:[-*+]|\d+[.)])\s+)/, "");
    rest = rest.replace(/^(?:\*+|_+|`)+/, "");
    if (!rest)
        return false;
    if (/^[,.;:!?)\]}—–]/.test(rest))
        return true;
    if (bullet || continuation)
        return false;
    if (/^(?:and|but|or|nor|so|yet|because|since|which|that)\b/.test(rest))
        return true;
    return /^[a-z]/.test(rest) && !/^(?:e\.g\.|i\.e\.)/.test(rest);
}

function terminalLineEnd(line: string): boolean {
    return /[.!?]["'”’\)\]\}]*\s*$/.test(line);
}

function coherentStrippedText(text: string): boolean {
    if (!text.trim())
        return true;
    if (!delimitersBalanced(text))
        return false;
    let openLine = false;
    for (const line of text.split("\n")) {
        if (!line.trim())
            continue;
        if (structuralMarkdownLine(line)) {
            openLine = false;
            continue;
        }
        const continuation = openLine && !/^\s*(?:[-*+]|\d+[.)])\s+/.test(line);
        if (fragmentLineStart(line, continuation))
            return false;
        openLine = !terminalLineEnd(line.trim());
    }
    return true;
}

export function stripMachineryNarrationText(text: string): string {
    text = stripTopicLabelBullets(text);
    if (!/(uncovered[ \t]+sub-?questions?|omitted|submit_answer|`(?:artifacts|blocks)`|\bsubmit(?:ted)?\b|\bfinali[sz]e\b|\bwrap\s+up\b|\bdelivered\b|\bcompleted\b|\bfinished\b|\bi'll\b|\bi\s+will\b|\bi\s+(?:need|want|have)\s+to\b|\bi\s+(?:should|must|can)\s+(?=\w)|\bi(?:'m|\s+am)\s+going\s+to\b|\blet\s+me\b|\brun_status\b|\btool\s+calls?\s+made\b|\bsources?\s+referenced\b|\bseconds?\s+remaining\s+on\s+budget\b|\b(?:answer|response|submission|analysis|breakdown|review|workup|evaluation)\b)/i.test(text))
        return text;
    const cuts: Array<[number, number]> = scaffoldRanges(text);
    for (const trigger of META_NARRATION_TRIGGERS) {
        trigger.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = trigger.exec(text))) {
            const leadingWhitespace = (match[0].match(/^\s+/) ?? [""])[0].length;
            const index = match.index + leadingWhitespace;
            cuts.push(stripMachineryAt(text, index, index + match[0].length - leadingWhitespace));
        }
    }
    if (cuts.length === 0)
        return text;
    cuts.sort((a, b) => a[0] - b[0]);
    const merged: Array<[number, number]> = [];
    for (const [start, end] of cuts) {
        const last = merged[merged.length - 1];
        if (last && start <= last[1])
            last[1] = Math.max(last[1], end);
        else
            merged.push([start, end]);
    }
    let out = "";
    let cursor = 0;
    for (const [start, end] of merged) {
        out += text.slice(cursor, start);
        cursor = end;
    }
    out += text.slice(cursor);
    const cleaned = out
        .replace(/([-*][ \t]+)\[[ xX]\][ \t]+/g, "$1")
        .replace(/[ \t]{2,}/g, " ")
        .replace(/\n[ \t]+/g, "\n")
        .replace(/(?:\n[ \t]*-{3,}[ \t]*)+$/, "")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
    return coherentStrippedText(cleaned) ? cleaned : "";
}

export function substantiveSubmissionBlocks<S extends { blocks: Array<{ text: string }> }>(submission: S): S["blocks"] {
    return submission.blocks.flatMap(block => {
        const text = stripMachineryNarrationText(block.text);
        return text.trim().length > 0 ? [{ ...block, text }] : [];
    }) as S["blocks"];
}

export function stripMachineryNarration<S extends { blocks: Array<{ text: string }> }>(submission: S): { submission: S; strippedBlocks: number } {
    let strippedBlocks = 0;
    const blocks = submission.blocks
        .map(block => {
            const text = stripMachineryNarrationText(block.text);
            if (text !== block.text && text.length < block.text.length)
                strippedBlocks += 1;
            return { ...block, text };
        })
        .filter(block => block.text.trim().length > 0);
    if (blocks.length === 0)
        return { submission, strippedBlocks: 0 };
    if (blocks.length === submission.blocks.length && strippedBlocks === 0)
        return { submission, strippedBlocks: 0 };
    return { submission: { ...submission, blocks }, strippedBlocks };
}
