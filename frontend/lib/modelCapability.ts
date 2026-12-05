export const AUTO_MODEL_ID = "auto";

export type ModelCapability = {
  descriptor: string;
  tier: 1 | 2 | 3;
};

const TIER_LABELS: Record<1 | 2 | 3, string> = {
  1: "Fast and cheap",
  2: "Balanced cost",
  3: "Deep and expensive",
};

const TIER_DESCRIPTORS: Record<1 | 2 | 3, string> = {
  1: "Fast, light reasoning",
  2: "Balanced speed and depth",
  3: "Deep multi-step analysis",
};

const DEEP_SLUGS = [
  "nemotron-3-ultra-550b-a55b",
  "nemotron-3-super-120b-a12b",
  "nemotron-3.5-super-vl-120b-a12b",
  "gemini-4-hydrogen",
  "gemini-4-neon",
  "beam-1.0-501b-a23b",
  "kimi k2.5",
  "gpt-6.2-sol",
];

const LIGHT_SLUGS = [
  "gemini-3.5-flash-lite",
  "gemma-4-31b-it",
  "ministral-8b-2512",
  "mercury-2.5",
  "nemotron-3.5-lightning-30b-a3b",
  "nemotron-3.5-lightning",
  "nemotron-3.5-bolt-e4b",
  "openai/gpt-oss-20b",
];

const BALANCED_SLUGS = [
  "deepseek-v4-flash",
  "deepseek-v4.1-flash",
  "deepseek-v4-1-flash-1017",
  "nvidia-deepseek-v4-1-flash-nvfp4",
  "deepseek/deepseek-v4.1-flash",
  "deepseek-v4.1-flash-free",
  "openai/gpt-oss-120b",
  "gpt-oss-120b",
  "qwen-3.8-27b",
  "gemini-3.5-flash",
  "gemini-3.8-flash",
  "glm-4.7-flash",
  "glm-4.5-flash",
  "glm-5.3-flash",
  "agnes-3.0-flash",
  "agnes-2.5-flash",
  "minimaxai/minimax-m3.1-flash",
  "minimaxai-minimax-m3-1-flash",
  "dots-studio/dots-3-note-preview",
];

function slug(id: string): string {
  const value = (id.includes(":") ? id.slice(id.indexOf(":") + 1) : id).toLowerCase().replace(/:free$/, "");
  return value;
}

function matches(name: string, tail: string, entry: string): boolean {
  return name === entry || tail === entry || name.startsWith(entry) || tail.startsWith(entry);
}

export function modelCapability(id: string): ModelCapability {
  const name = slug(id);
  const tail = name.slice(name.lastIndexOf("/") + 1);
  if (DEEP_SLUGS.some(entry => matches(name, tail, entry))) return { descriptor: TIER_DESCRIPTORS[3], tier: 3 };
  if (LIGHT_SLUGS.some(entry => matches(name, tail, entry))) return { descriptor: TIER_DESCRIPTORS[1], tier: 1 };
  if (BALANCED_SLUGS.some(entry => matches(name, tail, entry))) return { descriptor: TIER_DESCRIPTORS[2], tier: 2 };
  return { descriptor: TIER_DESCRIPTORS[2], tier: 2 };
}

export function tierLabel(tier: 1 | 2 | 3): string {
  return TIER_LABELS[tier];
}
