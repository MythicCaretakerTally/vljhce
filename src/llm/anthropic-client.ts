// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Minimal Anthropic Messages API adapter for the injectable LlmClient port.
 *
 * The key comes from the environment ONLY (C9: secrets never enter git) and
 * the constructor fails closed when it is missing. Tests never touch this —
 * they inject a scripted stub; this adapter exists so model selection is
 * real, not theoretical.
 */
import type { LlmClient } from "../debate/debate-desk";

const API_URL = "https://api.anthropic.com/v1/messages";
const API_VERSION = "2023-06-01";
const DEFAULT_MAX_TOKENS = 4096;

export class AnthropicClient implements LlmClient {
  private readonly apiKey: string;

  constructor(env: NodeJS.ProcessEnv = process.env) {
    const key = env.ANTHROPIC_API_KEY;
    if (!key || key.trim().length === 0) {
      throw new Error("ANTHROPIC_API_KEY is not set — the ND layer fails closed without it");
    }
    this.apiKey = key;
  }

  async complete(input: { model: string; prompt: string }): Promise<string> {
    const res = await fetch(API_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": this.apiKey,
        "anthropic-version": API_VERSION,
      },
      body: JSON.stringify({
        model: input.model,
        max_tokens: DEFAULT_MAX_TOKENS,
        messages: [{ role: "user", content: input.prompt }],
      }),
    });
    if (!res.ok) {
      throw new Error(`Anthropic API ${res.status}: ${(await res.text()).slice(0, 300)}`);
    }
    const body = (await res.json()) as { content: { type: string; text?: string }[] };
    const text = body.content
      .filter((block) => block.type === "text" && typeof block.text === "string")
      .map((block) => block.text)
      .join("");
    if (text.length === 0) throw new Error("Anthropic API returned no text content");
    return text;
  }
}
