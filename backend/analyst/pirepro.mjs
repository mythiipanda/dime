import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { InMemoryCredentialStore } from "@earendil-works/pi-ai";
const key = process.env.CBKEY;
const runtime = await ModelRuntime.create({ credentials: new InMemoryCredentialStore(), modelsPath: null, allowModelNetwork: false, refreshOnCreate: false });
runtime.registerProvider("cerebras", {
  api: "openai-completions", baseUrl: "https://api.cerebras.ai/v1", apiKey: key,
  headers: { "User-Agent": "dime-agent/1.0" },
  models: [{ id: "gpt-oss-120b", name: "gpt-oss-120b", input: ["text"], reasoning: false, contextWindow: 131072, maxTokens: 40960, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }]
});
const model = runtime.getModel("cerebras", "gpt-oss-120b");
const tools = [{ name: "get_team_info", description: "Get NBA team info", parameters: { type: "object", properties: { team: { type: "string" } }, required: ["team"] } }];
async function turn(messages) {
  const stream = await runtime.stream(model, { messages, tools });
  let final = null;
  for await (const ev of stream) if (ev.type === "done" || ev.type === "message") final = ev.message ?? ev;
  return final;
}
const m1 = await turn([{ role: "user", content: "Use the get_team_info tool to look up the Lakers, then tell me their city." }]);
console.log("turn1 stopReason:", m1?.stopReason, "| content types:", m1?.content?.map(c => c.type).join(","));
const tc = m1?.content?.find(c => c.type === "toolCall");
if (tc) {
  const msgs = [
    { role: "user", content: "Use the get_team_info tool to look up the Lakers, then tell me their city." },
    m1,
    { role: "toolResult", toolCallId: tc.id, toolName: "get_team_info", content: [{ type: "text", text: JSON.stringify({ city: "Los Angeles", team: "Lakers" }) }], isError: false },
  ];
  const m2 = await turn(msgs);
  console.log("turn2 stopReason:", m2?.stopReason, "| content types:", m2?.content?.map(c => c.type).join(","));
  console.log("turn2 text:", JSON.stringify(m2?.content?.filter(c => c.type === "text").map(c => c.text).join("").slice(0, 150)));
  if (m2?.errorMessage) console.log("turn2 error:", String(m2.errorMessage).slice(0, 300));
} else {
  console.log("turn1 text:", JSON.stringify(m1?.content?.filter(c => c.type === "text").map(c => c.text).join("").slice(0, 150)));
}
