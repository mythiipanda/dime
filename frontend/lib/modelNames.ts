








const OVERRIDES: Record<string, string> = {
  "gemini-3.5-flash-lite": "Gemini 3.5 Flash Lite",
  "gemini-3.5-flash": "Gemini 3.5 Flash",
  "gemini-4-hydrogen": "Gemini 4 Hydrogen",
  "minimaxai/minimax-m3.1-flash": "MiniMax M3.1 Flash",
  "nvidia/nemotron-3-super-120b-a12b": "Nemotron 3 Super 120B",
  "nvidia/nemotron-3-ultra-550b-a55b": "Nemotron 3 Ultra 550B",
  "deepseek-ai/deepseek-r1": "DeepSeek R1",
  "openrouter/free": "OpenRouter Auto",
  "ministral-8b-2512": "Ministral 8B",
  "openai/gpt-oss-20b": "GPT-OSS 20B",
  "mercury-2.5": "Mercury 2.5",
};

const PROPER_TOKENS: Record<string, string> = {
  deepseek: "DeepSeek",
  nemotron: "Nemotron",
  gemini: "Gemini",
  qwen: "Qwen",
  glm: "GLM",
  minimax: "MiniMax",
  gemma: "Gemma",
  kimi: "Kimi",
  llama: "Llama",
  mistral: "Mistral",
  ministral: "Ministral",
  agnes: "Agnes",
  mercury: "Mercury",
  gpt: "GPT",
  oss: "OSS",
};

function isNoiseToken(token: string): boolean {
  return (
    /^a\d+b?$/i.test(token) ||
    /^\d{4,}$/.test(token) ||
    /^(nvfp4|fp8|fp16|free|it|instruct|preview)$/.test(token)
  );
}




function modelSlug(id: string): string {
  const i = id.indexOf(":");
  const slug = i >= 0 ? id.slice(i + 1) : id;
  return slug.replace(/:free$/, "");
}






export function modelDisplayName(id: string): string {
  const slug = modelSlug(id);
  const hit = OVERRIDES[slug];
  if (hit) return hit;
  const base = slug.split("/").pop() || slug;
  const tokens = base.split("-").filter((tok) => tok && !isNoiseToken(tok));
  const kept = tokens.length ? tokens : base.split("-");
  return kept
    .map((tok) => {
      const proper = PROPER_TOKENS[tok.toLowerCase()];
      if (proper) return proper;
      if (/^[0-9]/.test(tok)) return tok.toUpperCase();
      if (/^[a-z]{2,3}$/.test(tok)) return tok.toUpperCase();
      if (/[0-9]/.test(tok)) return tok.toUpperCase();
      return tok.charAt(0).toUpperCase() + tok.slice(1);
    })
    .join(" ");
}
