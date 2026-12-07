import { Logger } from '@nestjs/common';
import { LlmConfig } from '../../config/configuration';
import { AiRequestType } from '../enums/source.enum';
import {
  LlmCompletionRequest,
  LlmCompletionResult,
  LlmProvider,
} from './llm-provider.interface';

/** Default OpenAI Chat Completions endpoint when no proxy override is set. */
const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com/v1';
/** Sensible, low-cost defaults when no per-call model override is configured. */
const DEFAULT_REPLY_MODEL = 'gpt-4o-mini';
const DEFAULT_ANALYSIS_MODEL = 'gpt-4o-mini';

/** Minimal shape of the OpenAI Chat Completions response we consume. */
interface ChatCompletionResponse {
  choices?: Array<{ message?: { content?: string | null } }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  model?: string;
}

/**
 * OpenAI-compatible LLM provider (epic Decision #1 default). Talks to the
 * standard `/chat/completions` API over `fetch`, so it works against OpenAI
 * directly or any OpenAI-compatible gateway/proxy when `LLM_BASE_URL` is set —
 * no SDK dependency, no endpoint changes in the pipeline.
 *
 * Constructed from `LlmConfig` by the provider factory in `ai.module.ts`. A
 * missing `apiKey` is a misconfiguration for this provider; the factory only
 * selects it once a key is present, falling back to the keyless stub otherwise.
 */
export class OpenAiProvider implements LlmProvider {
  readonly name = 'openai';

  private readonly logger = new Logger(OpenAiProvider.name);
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly replyModel: string;
  private readonly analysisModel: string;
  private readonly requestTimeoutMs: number;

  constructor(cfg: LlmConfig) {
    if (!cfg.apiKey) {
      // Defensive: the factory guards against this, but fail loudly if the
      // provider is ever constructed without a key rather than 401-ing later.
      throw new Error('OpenAiProvider requires LLM_API_KEY to be set.');
    }
    this.apiKey = cfg.apiKey;
    // Strip any trailing slash so we can join paths predictably.
    this.baseUrl = (cfg.baseUrl?.trim() || DEFAULT_OPENAI_BASE_URL).replace(
      /\/+$/,
      '',
    );
    this.replyModel = cfg.replyModel?.trim() || DEFAULT_REPLY_MODEL;
    this.analysisModel = cfg.analysisModel?.trim() || DEFAULT_ANALYSIS_MODEL;
    this.requestTimeoutMs = cfg.requestTimeoutMs;
  }

  async complete(request: LlmCompletionRequest): Promise<LlmCompletionResult> {
    const { body, model } = this.body(request);
    const res = await this.post(body, request);
    const raw = await res.text();
    // Some gateways stream (SSE) even when `stream` is not requested.
    const data: ChatCompletionResponse = /^\s*(data|event|:)/.test(raw)
      ? fromSse(raw)
      : (JSON.parse(raw) as ChatCompletionResponse);
    return this.result(data, model);
  }

  async stream(
    request: LlmCompletionRequest,
    onDelta: (delta: string) => void,
  ): Promise<LlmCompletionResult> {
    const { body, model } = this.body(request);
    body.stream = true;
    body.stream_options = { include_usage: true };
    const res = await this.post(body, request);
    if (!res.body) throw new Error('OpenAI stream has no body.');
    const parser = new SseLines();
    const acc = new SseAccumulator();
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      for (const payload of parser.feed(value)) {
        const delta = acc.add(payload);
        if (delta) onDelta(delta);
      }
      if (acc.done) break;
    }
    return this.result(acc.response(), model);
  }

  private body(request: LlmCompletionRequest): {
    body: Record<string, unknown>;
    model: string;
  } {
    const model = request.model?.trim() || this.modelFor(request.type);
    const { system, user, images } = request.prompt;
    const body: Record<string, unknown> = {
      model,
      messages: [
        { role: 'system', content: system },
        {
          role: 'user',
          content: images?.length
            ? [
                { type: 'text', text: user },
                ...images.map((url) => ({
                  type: 'image_url',
                  image_url: { url },
                })),
              ]
            : user,
        },
      ],
    };
    if (request.expectJson) {
      // Strict JSON mode; the context builder already instructs JSON output.
      body.response_format = { type: 'json_object' };
    }
    if (request.maxOutputTokens && request.maxOutputTokens > 0) {
      body.max_tokens = request.maxOutputTokens;
    }
    if (request.temperature !== undefined) {
      body.temperature = request.temperature;
    }
    return { body, model };
  }

  private result(
    data: ChatCompletionResponse,
    model: string,
  ): LlmCompletionResult {
    const inputTokens = data.usage?.prompt_tokens;
    return {
      text: data.choices?.[0]?.message?.content ?? '',
      provider: this.name,
      model: data.model || model,
      tokensIn:
        typeof inputTokens === 'number' &&
        Number.isSafeInteger(inputTokens) &&
        inputTokens >= 0
          ? inputTokens
          : undefined,
      tokensOut: data.usage?.completion_tokens ?? 0,
    };
  }

  /** Route to the reply or analysis model; rewrite reuses the reply model. */
  private modelFor(type: AiRequestType): string {
    return type === AiRequestType.Analysis
      ? this.analysisModel
      : this.replyModel;
  }

  private async post(
    body: Record<string, unknown>,
    request: LlmCompletionRequest,
  ): Promise<Response> {
    const timeoutMs = Math.max(this.requestTimeoutMs, request.timeoutMs ?? 0);
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = request.signal
      ? AbortSignal.any([request.signal, timeout])
      : timeout;
    try {
      const res = await fetch(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify(body),
        signal,
      });

      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        throw new Error(
          `OpenAI request failed (${res.status} ${res.statusText})${
            detail ? `: ${detail.slice(0, 500)}` : ''
          }`,
        );
      }
      return res;
    } catch (err) {
      if (timeout.aborted) {
        throw new Error(`OpenAI request timed out after ${timeoutMs}ms.`);
      }
      throw err;
    }
  }
}

/** Splits an SSE byte stream into its `data:` payloads. */
export class SseLines {
  private readonly decoder = new TextDecoder();
  private buf = '';

  feed(bytes: Uint8Array): string[] {
    this.buf += this.decoder.decode(bytes, { stream: true });
    const lines = this.buf.split('\n');
    this.buf = lines.pop() ?? '';
    return lines
      .map((l) => l.replace(/\r$/, ''))
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).replace(/^ /, ''));
  }
}

interface ChatCompletionChunk {
  choices?: Array<{
    delta?: { content?: string | null };
    message?: { content?: string | null };
  }>;
  usage?: ChatCompletionResponse['usage'];
  model?: string;
  error?: { message?: string };
}

/** Joins streamed chunks into one response (text, usage, model). */
export class SseAccumulator {
  done = false;
  private text = '';
  private usage: ChatCompletionResponse['usage'];
  private model?: string;

  /** Returns the text this payload adds. Throws on an in-stream error. */
  add(payload: string): string {
    if (payload.trim() === '[DONE]') {
      this.done = true;
      return '';
    }
    let msg: ChatCompletionChunk;
    try {
      msg = JSON.parse(payload) as ChatCompletionChunk;
    } catch {
      return '';
    }
    if (msg.error) {
      throw new Error(`OpenAI stream error: ${msg.error.message ?? ''}`);
    }
    if (msg.usage) this.usage = msg.usage;
    if (msg.model) this.model = msg.model;
    const choice = msg.choices?.[0];
    const delta = choice?.delta?.content ?? choice?.message?.content ?? '';
    this.text += delta;
    return delta;
  }

  response(): ChatCompletionResponse {
    return {
      choices: [{ message: { content: this.text } }],
      usage: this.usage,
      model: this.model,
    };
  }
}

/** A whole SSE body as one response. */
function fromSse(raw: string): ChatCompletionResponse {
  const acc = new SseAccumulator();
  for (const payload of new SseLines().feed(
    new TextEncoder().encode(`${raw}\n`),
  )) {
    acc.add(payload);
    if (acc.done) break;
  }
  return acc.response();
}
