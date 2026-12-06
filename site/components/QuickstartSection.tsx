"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";

type StepId = "fetch" | "backend" | "frontend";

const STEPS: Record<StepId, { label: string; lines: string[] }> = {
  fetch: {
    label: "1. Clone & fetch",
    lines: [
      "git clone --branch v1.0-beta --depth 1 https://github.com/mythiipanda/dime.git",
      "cd dime",
      "export HF_TOKEN=hf_your_beta_read_token",
      "./scripts/fetch-data.sh",
    ],
  },
  backend: {
    label: "2. Analyst host",
    lines: [
      "cd backend && uv venv --python 3.12 && uv pip install -r requirements.txt",
      "cp .env.example .env",
      "cd analyst && npm ci --ignore-scripts && npm run build && cd ..",
      "node --env-file=.env analyst/dist/host.js manifest manifest/expected_asset_manifest.json",
      "DIME_EXPECTED_ASSET_MANIFEST=$PWD/manifest/expected_asset_manifest.json PORT=8010 node --env-file=.env analyst/dist/host.js",
    ],
  },
  frontend: {
    label: "3. Frontend",
    lines: [
      "cd frontend",
      "npm install",
      "NEXT_PUBLIC_BACKEND_URL=http://127.0.0.1:8010 npm run dev",
    ],
  },
};

export function QuickstartSection() {
  const [step, setStep] = useState<StepId>("fetch");
  const [copied, setCopied] = useState(false);

  const current = STEPS[step];

  function copyCommands() {
    const text = current.lines.join("\n");
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  }

  return (
    <section id="quickstart" className="border-t border-line py-16 sm:py-24">
      <div className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:gap-12">
        <div>
          <h2 className="text-3xl font-semibold tracking-tight text-ink sm:text-4xl sm:leading-[1.12]">
            Run it locally in three minutes.
          </h2>
          <p className="mt-4 text-[15px] leading-relaxed text-ink-2">
            Dime is open source (MIT) and self-hosted. Bring your own LLM provider key for chat answers, or boot with zero keys to use the trade checker, cap sheet, draft board, notebooks, and data explorer.
          </p>

          <dl className="mt-6 space-y-3 border-t border-line pt-5 text-sm">
            <div className="flex justify-between gap-4">
              <dt className="text-ink-2">Runtime</dt>
              <dd className="font-semibold text-ink tabular-nums">Node 22.19+ · Python 3.12 · uv</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-ink-2">Warehouse</dt>
              <dd className="font-semibold text-ink tabular-nums">1.54 GB checksum-verified DuckDB</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-ink-2">Model keys</dt>
              <dd className="font-semibold text-ink">BYOK (free tiers + OpenAI-compatible)</dd>
            </div>
          </dl>
        </div>

        <div className="rounded-2xl border border-line bg-surface overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-inset/70 px-4 py-3">
            <div className="flex flex-wrap items-center gap-1">
              {(Object.keys(STEPS) as StepId[]).map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setStep(id);
                    setCopied(false);
                  }}
                  className={`press-scale rounded-full px-3 py-1 text-xs font-semibold ${
                    step === id
                      ? "bg-ink text-page"
                      : "text-ink-2 hover:bg-hover hover:text-ink"
                  }`}
                >
                  {STEPS[id].label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={copyCommands}
              className="press-scale inline-flex h-8 items-center gap-1.5 rounded-full border border-line-strong bg-surface px-3 text-xs font-semibold text-ink hover:bg-hover"
            >
              {copied ? (
                <>
                  <Check className="size-3.5 text-green" aria-hidden="true" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="size-3.5" aria-hidden="true" />
                  <span>Copy commands</span>
                </>
              )}
            </button>
          </div>

          <div className="overflow-x-auto p-5">
            <ol className="space-y-2 text-xs leading-relaxed sm:text-[13px]">
              {current.lines.map((line, index) => (
                <li key={line} className="flex gap-4">
                  <span className="w-4 shrink-0 select-none text-right text-ink-3 tabular-nums">
                    {index + 1}
                  </span>
                  <code className="whitespace-pre text-ink">{line}</code>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </div>
    </section>
  );
}
