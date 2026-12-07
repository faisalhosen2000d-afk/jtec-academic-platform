export type GeminiPart =
  | { text: string }
  | { inlineData: { mimeType: string; data: string } };

export type AiWorkloadTier =
  | "light_text"
  | "heavy_text"
  | "light_vision"
  | "heavy_multimodal";

const FALLBACK_GEMINI_MODELS = [
  "gemini-flash-latest",
  "gemini-flash-lite-latest",
  "gemini-3.5-flash",
  "gemini-3.5-flash-lite",
  
] as const;

const GROQ_LIGHT_MODELS = ["openai/gpt-oss-20b"] as const;
const GROQ_HEAVY_MODELS = ["openai/gpt-oss-120b", "openai/gpt-oss-20b"] as const;

const GITHUB_HEAVY_MODELS = ["openai/gpt-4.1-mini", "openai/gpt-4o-mini"] as const;
const GITHUB_LIGHT_MODELS = ["openai/gpt-4o-mini", "openai/gpt-4.1-mini"] as const;

const OPENROUTER_MODELS = [
  
  "openrouter/free",
] as const;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let discoveredGeminiCache: { models: string[]; expiresAt: number } | null = null;

export function getGeminiApiKeys(): string[] {
  const multi = (process.env.GEMINI_API_KEYS || "")
    .split(/[\s,;]+/)
    .map((k) => k.trim())
    .filter(Boolean);
  const single = (process.env.GEMINI_API_KEY || "").trim();
  const all = single ? [...multi, single] : multi;
  return Array.from(new Set(all));
}

function getKeys(envMulti: string | undefined, envSingle: string | undefined): string[] {
  const multi = (envMulti || "")
    .split(/[\s,;]+/)
    .map((k) => k.trim())
    .filter(Boolean);
  const single = (envSingle || "").trim();
  const all = single ? [...multi, single] : multi;
  return Array.from(new Set(all));
}

async function getLiveGeminiModels(apiKey: string, preferLite: boolean): Promise<string[]> {
  if (discoveredGeminiCache && Date.now() < discoveredGeminiCache.expiresAt) {
    const cached = discoveredGeminiCache.models;
    if (preferLite) {
      const liteFirst = [
        ...cached.filter((m) => m.includes("lite")),
        ...cached.filter((m) => !m.includes("lite")),
      ];
      return liteFirst;
    }
    return cached;
  }

  try {
    const res = await fetch("https://generativelanguage.googleapis.com/v1beta/models", {
      headers: { "x-goog-api-key": apiKey },
      signal: AbortSignal.timeout(4500),
    });
    if (res.ok) {
      const data = (await res.json()) as {
        models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
      };
      const flashModels = (data.models ?? [])
        .filter(
          (m) =>
            m.supportedGenerationMethods?.includes("generateContent") &&
            typeof m.name === "string" &&
            m.name.includes("flash") &&
            !m.name.includes("tts") &&
            !m.name.includes("image") &&
            !m.name.includes("audio") && !m.name.includes("2.5") && !m.name.includes("2.0")
        )
        .map((m) => m.name!.replace(/^models\//, ""));

      if (flashModels.length > 0) {
        const sorted = Array.from(new Set(flashModels)).sort((a, b) => {
          const score = (name: string) => {
            if (name === "gemini-flash-latest") return 95;
            if (name.includes("3.5-flash") && !name.includes("lite")) return 100;
            if (name.includes("3.0-flash") || name.includes("3-flash")) return 90;
            if (name.includes("flash") && !name.includes("lite")) return 80;
            if (name.includes("lite")) return 70;
            return 50;
          };
          return score(b) - score(a);
        });

        discoveredGeminiCache = {
          models: sorted,
          expiresAt: Date.now() + 30 * 60 * 1000,
        };

        if (preferLite) {
          return [
            ...sorted.filter((m) => m.includes("lite")),
            ...sorted.filter((m) => !m.includes("lite")),
          ];
        }
        return sorted;
      }
    }
  } catch {
    // Fall back to default candidates
  }

  return [...FALLBACK_GEMINI_MODELS];
}

function cleanJsonString(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) return fenced[1].trim();
  const firstBrace = trimmed.indexOf("{");
  const firstBracket = trimmed.indexOf("[");
  const start =
    firstBrace !== -1 && (firstBracket === -1 || firstBrace < firstBracket)
      ? firstBrace
      : firstBracket;
  if (start !== -1) {
    const closeChar = start === firstBrace ? "}" : "]";
    const end = trimmed.lastIndexOf(closeChar);
    if (end > start) return trimmed.slice(start, end + 1);
  }
  return trimmed;
}

async function callGroqModels(
  promptText: string,
  models: readonly string[],
  options?: { jsonMode?: boolean; timeoutMs?: number }
): Promise<{ text: string | null; error?: string }> {
  const groqKeys = getKeys(process.env.GROQ_API_KEYS, process.env.GROQ_API_KEY);
  if (groqKeys.length === 0 || !promptText.trim()) return { text: null };

  const startIdx = Math.floor(Math.random() * groqKeys.length);
  let lastErr = "";

  for (const model of models) {
    for (let k = 0; k < Math.min(groqKeys.length, 2); k++) {
      const apiKey = groqKeys[(startIdx + k) % groqKeys.length];
      if (!apiKey) continue;
      try {
        const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
          },
          signal: AbortSignal.timeout(Math.min(options?.timeoutMs ?? 14000, 18000)),
          body: JSON.stringify({
            model,
            temperature: 0.25,
            max_tokens: 4096,
            reasoning_effort: "low",
            messages: [
              ...(options?.jsonMode
                ? [{ role: "system", content: "Return ONLY valid JSON. No markdown, no extra text." }]
                : []),
              { role: "user", content: promptText },
            ],
          }),
        });
        const data = (await res.json().catch(() => null)) as {
          choices?: Array<{ message?: { content?: string } }>;
          error?: { message?: string };
        } | null;

        if (!res.ok) {
          lastErr = `Groq(${model} ${res.status}): ${data?.error?.message || "request failed"}`;
          if (res.status === 429 || res.status === 503) await sleep(120);
          continue;
        }
        const content = data?.choices?.[0]?.message?.content?.trim();
        if (content) {
          return { text: options?.jsonMode ? cleanJsonString(content) : content };
        }
      } catch (err) {
        lastErr = err instanceof Error ? `Groq(${model}): ${err.message}` : "Groq timeout";
        continue;
      }
    }
  }
  return { text: null, error: lastErr };
}

async function callGitHubModels(
  promptText: string,
  models: readonly string[],
  options?: { jsonMode?: boolean; timeoutMs?: number }
): Promise<{ text: string | null; error?: string }> {
  const ghKeys = getKeys(process.env.GITHUB_MODELS_TOKENS, process.env.GITHUB_MODELS_TOKEN);
  if (ghKeys.length === 0 || !promptText.trim()) return { text: null };

  const startIdx = Math.floor(Math.random() * ghKeys.length);
  let lastErr = "";

  for (const model of models) {
    for (let k = 0; k < Math.min(ghKeys.length, 2); k++) {
      const token = ghKeys[(startIdx + k) % ghKeys.length];
      if (!token) continue;
      try {
        const res = await fetch("https://models.github.ai/inference/chat/completions", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/vnd.github+json",
            "Content-Type": "application/json",
          },
          signal: AbortSignal.timeout(Math.min(options?.timeoutMs ?? 15000, 18000)),
          body: JSON.stringify({
            model,
            temperature: 0.25,
            max_tokens: 3500,
            messages: [
              ...(options?.jsonMode
                ? [{ role: "system", content: "Return ONLY valid JSON. No markdown, no extra text." }]
                : []),
              { role: "user", content: promptText },
            ],
          }),
        });
        const data = (await res.json().catch(() => null)) as {
          choices?: Array<{ message?: { content?: string } }>;
          error?: { message?: string };
        } | null;

        if (!res.ok) {
          lastErr = `GitHub(${model} ${res.status}): ${data?.error?.message || "request failed"}`;
          if (res.status === 429 || res.status === 503) await sleep(120);
          continue;
        }
        const content = data?.choices?.[0]?.message?.content?.trim();
        if (content) {
          return { text: options?.jsonMode ? cleanJsonString(content) : content };
        }
      } catch (err) {
        lastErr = err instanceof Error ? `GitHub(${model}): ${err.message}` : "GitHub Models timeout";
        continue;
      }
    }
  }
  return { text: null, error: lastErr };
}

async function callOpenRouterModels(
  promptText: string,
  options?: { jsonMode?: boolean; timeoutMs?: number }
): Promise<{ text: string | null; error?: string }> {
  const orKeys = getKeys(process.env.OPENROUTER_API_KEYS, process.env.OPENROUTER_API_KEY);
  if (orKeys.length === 0 || !promptText.trim()) return { text: null };

  const startIdx = Math.floor(Math.random() * orKeys.length);
  let lastErr = "";

  for (const model of OPENROUTER_MODELS) {
    for (let k = 0; k < Math.min(orKeys.length, 2); k++) {
      const apiKey = orKeys[(startIdx + k) % orKeys.length];
      if (!apiKey) continue;
      try {
        const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
            "HTTP-Referer": "https://jtec-academic-platform.vercel.app",
            "X-Title": "JTEC Academic Platform",
          },
          signal: AbortSignal.timeout(Math.min(options?.timeoutMs ?? 14000, 18000)),
          body: JSON.stringify({
            model,
            temperature: 0.25,
            max_tokens: 3000,
            messages: [
              ...(options?.jsonMode
                ? [{ role: "system", content: "Return ONLY valid JSON. No markdown, no extra text." }]
                : []),
              { role: "user", content: promptText },
            ],
          }),
        });
        const data = (await res.json().catch(() => null)) as {
          choices?: Array<{ message?: { content?: string } }>;
          error?: { message?: string };
        } | null;

        if (!res.ok) {
          lastErr = `OpenRouter(${model} ${res.status}): ${data?.error?.message || "request failed"}`;
          if (res.status === 429 || res.status === 503) await sleep(120);
          continue;
        }
        const content = data?.choices?.[0]?.message?.content?.trim();
        if (content) {
          return { text: options?.jsonMode ? cleanJsonString(content) : content };
        }
      } catch (err) {
        lastErr = err instanceof Error ? `OpenRouter(${model}): ${err.message}` : "OpenRouter timeout";
        continue;
      }
    }
  }
  return { text: null, error: lastErr };
}

function classifyWorkload(
  parts: GeminiPart[],
  options?: { jsonMode?: boolean; workload?: AiWorkloadTier }
): AiWorkloadTier {
  if (options?.workload) return options.workload;

  const binaryParts = parts.filter(
    (p): p is { inlineData: { mimeType: string; data: string } } => "inlineData" in p
  );

  if (binaryParts.length > 0) {
    const approxBytes = binaryParts.reduce(
      (sum, p) => sum + Math.floor(p.inlineData.data.length * 0.75),
      0
    );
    return approxBytes >= 900 * 1024 || binaryParts.length > 1
      ? "heavy_multimodal"
      : "light_vision";
  }

  const textLength = parts.reduce(
    (sum, p) => sum + ("text" in p ? p.text.length : 0),
    0
  );

  return options?.jsonMode || textLength >= 1600 ? "heavy_text" : "light_text";
}

export async function callGemini(
  parts: GeminiPart[],
  options?: { jsonMode?: boolean; timeoutMs?: number; workload?: AiWorkloadTier }
): Promise<string> {
  const tier = classifyWorkload(parts, options);
  const fallbackErrors: string[] = [];

  if (tier === "light_text" || tier === "heavy_text") {
    const combinedText = parts
      .map((p) => ("text" in p ? p.text : ""))
      .filter(Boolean)
      .join("\n\n");

    const textPipeline =
      tier === "heavy_text"
        ? [
            () => callGroqModels(combinedText, GROQ_HEAVY_MODELS, options),
            () => callGitHubModels(combinedText, GITHUB_HEAVY_MODELS, options),
            () => callOpenRouterModels(combinedText, options),
          ]
        : [
            () => callGroqModels(combinedText, GROQ_LIGHT_MODELS, options),
            () => callOpenRouterModels(combinedText, options),
            () => callGitHubModels(combinedText, GITHUB_LIGHT_MODELS, options),
          ];

    for (const runStep of textPipeline) {
      const res = await runStep();
      if (res.text) return res.text;
      if (res.error) fallbackErrors.push(res.error);
    }
  }

  const keys = getGeminiApiKeys();
  if (keys.length === 0) {
    throw new Error(fallbackErrors.join(" | ") || "AI API key is not configured on the server.");
  }

  const startKeyIdx = Math.floor(Math.random() * keys.length);
  const primaryKey = keys[startKeyIdx]!;
  const candidateModels = await getLiveGeminiModels(primaryKey, tier === "light_vision");

  const defaultPerAttempt =
    tier === "heavy_multimodal"
      ? 35000
      : tier === "light_vision"
        ? 22000
        : 15000;

  const perAttemptMs = Math.min(options?.timeoutMs ?? defaultPerAttempt, 40000);
  const deadline = Date.now() + (tier === "heavy_multimodal" ? 52000 : 40000);
  const maxKeysPerModel = Math.min(keys.length, 2);
  let lastError = "AI service is temporarily unavailable.";

  for (const model of candidateModels.slice(0, 4)) {
    for (let k = 0; k < maxKeysPerModel; k++) {
      const remainingMs = deadline - Date.now();
      if (remainingMs < 3500) {
        throw new Error([...fallbackErrors, lastError].filter(Boolean).join(" | "));
      }

      const apiKey = keys[(startKeyIdx + k) % keys.length];
      if (!apiKey) continue;

      try {
        const response = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
          {
            method: "POST",
            headers: {
              "x-goog-api-key": apiKey,
              "Content-Type": "application/json",
            },
            signal: AbortSignal.timeout(Math.min(perAttemptMs, remainingMs - 1000)),
            body: JSON.stringify({
              contents: [{ parts }],
              generationConfig: {
                temperature: 0.3,
                ...(options?.jsonMode ? { responseMimeType: "application/json" } : {}),
              },
            }),
          }
        );

        if (response.status === 429 || response.status === 503) {
          lastError = `Gemini(${model} ${response.status})`;
          await sleep(150);
          continue;
        }

        if (response.status === 404) {
          discoveredGeminiCache = null;
          lastError = `Gemini(${model} 404)`;
          break;
        }

        const data = await response.json().catch(() => null);

        if (!response.ok) {
          lastError = data?.error?.message || `Gemini API error (${response.status})`;
          continue;
        }

        const text = data?.candidates?.[0]?.content?.parts
          ?.map((p: { text?: string }) => p.text ?? "")
          .join("")
          .trim();

        if (text) {
          return options?.jsonMode ? cleanJsonString(text) : text;
        }
      } catch (err) {
        lastError = err instanceof Error ? err.message : "AI request timed out.";
        continue;
      }
    }
  }

  throw new Error([...fallbackErrors, lastError].filter(Boolean).join(" | "));
}