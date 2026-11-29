export const NONDELIVERY_INTERCEPTION_PROMPT = `Nothing was delivered — the reader only receives answers sent through the submit_answer tool; text written into the transcript is invisible to them. Call submit_answer now as a real tool call, exactly the way you called sql_exec: not as answer text, not inside a markdown code block, not inside a codemode script. Minimal shape:
{"blocks": [{"text": "<the answer text you just wrote, copied verbatim>"}]}
Split a long answer into several short blocks instead of one long one. Do not rewrite or extend the answer — move the text you already wrote into the blocks.`;

export const TURN_END_STEER_PROMPT = `Your answer never reached the reader: writing it as text delivers nothing. Call submit_answer now as a real tool call — the same kind of direct tool call you made to sql_exec — with this shape:
{"blocks": [{"text": "<your answer text>"}]}
Move the answer into the text field verbatim, split into several short blocks if it is long, and list anything left out in omitted. Do not rewrite it.`;

export const GIVE_UP_CORRECTION_PROMPT = `submit_answer exists and is working — it is a direct tool you call exactly the way you successfully called sql_exec in this run: as a real tool call by its bare name. What never works is writing the call as answer text, inside a markdown code block, or inside a codemode script — those produce words the reader never sees, not a submission. Any earlier rejection was a content audit of what you submitted, not a missing tool. Make the real tool call now: submit_answer({"blocks": [{"text": "<your answer text>"}]}), moving your drafted answer into the text field verbatim and naming anything left out in omitted.`;

export const ZERO_EVIDENCE_REPROMPT_PROMPT = `This is a data question and no data tool has been called yet. Nothing is broken: submit_answer, sql_exec and verify_answer_numbers are available and working right now, the warehouse is up, and there is no tools.xxx invocation form — these are direct tools you call by bare name. Do not answer from memory. Do this:
1. Call sql_exec with {"sql": "SELECT count(*) FROM <the silver table the ask names>"} — or, if unsure which table, {"sql": "SELECT table_name, estimated_size FROM duckdb_tables() WHERE table_name LIKE 'silver%' ORDER BY table_name"} to list the real populated tables.
2. Run the sql_exec queries your figures rely on.
3. Deliver through submit_answer as a real direct tool call: {"blocks": [{"text": "<your answer>"}]} — never as plain transcript text.`;
