import type { Exercise, GeneratePlanRequest, Progression } from "./schemas.js";

export interface LlmPlanGenerationInput {
  readonly request: GeneratePlanRequest;
  readonly safeExercises: readonly Exercise[];
  readonly progressions: readonly Progression[];
  readonly systemPrompt: string;
  readonly userPrompt: string;
}

export interface LlmClient {
  readonly providerName: string;
  generatePlanJson(input: LlmPlanGenerationInput): Promise<unknown>;
}

export type SupportedLlmProvider = "gemini" | "openai";

export interface HttpLlmClientConfig {
  readonly apiKey: string;
  readonly provider: SupportedLlmProvider;
  readonly model?: string;
  readonly baseUrl?: string;
  readonly fetchImpl?: typeof fetch;
}

const DEFAULT_MODELS: Record<SupportedLlmProvider, string> = {
  gemini: "gemini-2.5-flash",
  openai: "gpt-4o-mini",
};

/**
 * Extrahiert ein JSON-Objekt robust aus einer LLM-Textantwort (auch wenn
 * ein Modell Markdown-Codefences wie ```json ... ``` zurückgibt).
 */
export function extractJsonFromLlmText(rawText: string): unknown {
  const trimmed = rawText.trim();
  const fencedMatch = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  const candidate = fencedMatch?.[1]?.trim() ?? trimmed;
  return JSON.parse(candidate);
}

/**
 * Schlanker HTTP-Client für Gemini oder OpenAI-kompatible Endpunkte.
 * Nutzt ausschließlich den über Umgebungsvariablen übergebenen `apiKey`
 * (niemals im Code hartcodiert).
 */
export class HttpLlmClient implements LlmClient {
  public readonly providerName: string;
  private readonly apiKey: string;
  private readonly provider: SupportedLlmProvider;
  private readonly model: string;
  private readonly baseUrl?: string;
  private readonly fetchImpl: typeof fetch;

  constructor(config: HttpLlmClientConfig) {
    if (!config.apiKey.trim()) {
      throw new Error("LLM_API_KEY darf nicht leer sein.");
    }
    this.apiKey = config.apiKey.trim();
    this.provider = config.provider;
    this.model = config.model?.trim() || DEFAULT_MODELS[config.provider];
    this.baseUrl = config.baseUrl?.trim() || undefined;
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.providerName = `${this.provider}:${this.model}`;
  }

  public async generatePlanJson(
    input: LlmPlanGenerationInput
  ): Promise<unknown> {
    if (this.provider === "gemini") {
      return this.callGemini(input);
    }
    return this.callOpenAi(input);
  }

  private async callGemini(input: LlmPlanGenerationInput): Promise<unknown> {
    const base =
      this.baseUrl ?? "https://generativelanguage.googleapis.com/v1beta";
    const url = `${base}/models/${encodeURIComponent(this.model)}:generateContent`;

    const response = await this.fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": this.apiKey,
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: input.systemPrompt }],
        },
        contents: [
          {
            role: "user",
            parts: [{ text: input.userPrompt }],
          },
        ],
        generationConfig: {
          temperature: 0.3,
          responseMimeType: "application/json",
        },
      }),
    });

    if (!response.ok) {
      throw new Error(
        `LLM-Provider (Gemini) antwortete mit HTTP ${response.status}.`
      );
    }

    const payload = (await response.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{ text?: string }>;
        };
      }>;
    };

    const rawText = payload.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      throw new Error("LLM-Provider (Gemini) lieferte keinen Text-Inhalt.");
    }

    return extractJsonFromLlmText(rawText);
  }

  private async callOpenAi(input: LlmPlanGenerationInput): Promise<unknown> {
    const base = this.baseUrl ?? "https://api.openai.com/v1";
    const url = `${base}/chat/completions`;

    const response = await this.fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        temperature: 0.3,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: input.systemPrompt },
          { role: "user", content: input.userPrompt },
        ],
      }),
    });

    if (!response.ok) {
      throw new Error(
        `LLM-Provider (OpenAI) antwortete mit HTTP ${response.status}.`
      );
    }

    const payload = (await response.json()) as {
      choices?: Array<{
        message?: {
          content?: string;
        };
      }>;
    };

    const rawText = payload.choices?.[0]?.message?.content;
    if (!rawText) {
      throw new Error("LLM-Provider (OpenAI) lieferte keinen Text-Inhalt.");
    }

    return extractJsonFromLlmText(rawText);
  }
}

/**
 * Erzeugt einen `HttpLlmClient` aus Umgebungsvariablen (`LLM_API_KEY`,
 * `LLM_PROVIDER`, `LLM_MODEL`, `LLM_BASE_URL`).
 * Gibt `null` zurück, wenn kein `LLM_API_KEY` gesetzt ist — dann greift der
 * deterministische Offline-/Dev-Fallback-Generator.
 */
export function createLlmClientFromEnv(
  env: Readonly<Record<string, string | undefined>> = process.env
): LlmClient | null {
  const apiKey = env.LLM_API_KEY?.trim();
  if (!apiKey) {
    return null;
  }

  const rawProvider = env.LLM_PROVIDER?.trim().toLowerCase();
  const provider: SupportedLlmProvider =
    rawProvider === "openai" ? "openai" : "gemini";

  return new HttpLlmClient({
    apiKey,
    provider,
    model: env.LLM_MODEL,
    baseUrl: env.LLM_BASE_URL,
  });
}
