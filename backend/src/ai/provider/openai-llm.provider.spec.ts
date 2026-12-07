import { LlmConfig } from '../../config/configuration';
import { AiRequestType } from '../enums/source.enum';
import { OpenAiProvider } from './openai-llm.provider';

const baseCfg: LlmConfig = {
  provider: 'openai',
  apiKey: 'sk-test',
  requestTimeoutMs: 30000,
  maxRepairRetries: 1,
  tierModels: {},
  prices: {},
};

function mockFetchOnce(payload: unknown, ok = true, status = 200) {
  const fetchMock = jest.fn().mockResolvedValue({
    ok,
    status,
    statusText: ok ? 'OK' : 'Error',
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  });
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

const reply = (type = AiRequestType.Reply) => ({
  prompt: { system: 'sys', user: 'usr' },
  type,
  expectJson: type !== AiRequestType.Rewrite,
});

describe('OpenAiProvider', () => {
  afterEach(() => jest.restoreAllMocks());

  it('throws when constructed without an API key', () => {
    expect(() => new OpenAiProvider({ ...baseCfg, apiKey: undefined })).toThrow(
      /LLM_API_KEY/,
    );
  });

  it('calls the default OpenAI endpoint and maps the response + usage', async () => {
    const fetchMock = mockFetchOnce({
      choices: [{ message: { content: '{"ok":true}' } }],
      usage: { prompt_tokens: 11, completion_tokens: 7 },
      model: 'gpt-4o-mini',
    });

    const provider = new OpenAiProvider(baseCfg);
    const result = await provider.complete(reply());

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    expect(init.headers.authorization).toBe('Bearer sk-test');
    expect(result).toMatchObject({
      text: '{"ok":true}',
      provider: 'openai',
      model: 'gpt-4o-mini',
      tokensIn: 11,
      tokensOut: 7,
    });
  });

  it.each([
    [undefined, undefined],
    [{ completion_tokens: 5 }, undefined],
    [{ prompt_tokens: 0, completion_tokens: 5 }, 0],
  ])(
    'distinguishes missing and zero input tokens in %j',
    async (usage, tokensIn) => {
      mockFetchOnce({ usage });
      const provider = new OpenAiProvider(baseCfg);
      const result = await provider.complete(reply());
      expect(result.tokensIn).toBe(tokensIn);
    },
  );

  it('points the client at LLM_BASE_URL when set (proxy/gateway)', async () => {
    const fetchMock = mockFetchOnce({
      choices: [{ message: { content: 'hi' } }],
    });

    const provider = new OpenAiProvider({
      ...baseCfg,
      baseUrl: 'https://proxy.example.com/v1/',
    });
    await provider.complete(reply(AiRequestType.Rewrite));

    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://proxy.example.com/v1/chat/completions',
    );
    // Rewrite is free-text → no strict JSON mode requested.
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.response_format).toBeUndefined();
  });

  it('requests JSON mode and routes analysis to the analysis model', async () => {
    const fetchMock = mockFetchOnce({
      choices: [{ message: { content: '{}' } }],
    });

    const provider = new OpenAiProvider({
      ...baseCfg,
      replyModel: 'gpt-reply',
      analysisModel: 'gpt-analysis',
    });
    await provider.complete(reply(AiRequestType.Analysis));

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.model).toBe('gpt-analysis');
    expect(body.response_format).toEqual({ type: 'json_object' });
  });

  it('throws a descriptive error on a non-2xx response', async () => {
    mockFetchOnce({ error: 'bad key' }, false, 401);
    const provider = new OpenAiProvider(baseCfg);
    await expect(provider.complete(reply())).rejects.toThrow(/401/);
  });
});

describe('OpenAiProvider images and streaming', () => {
  afterEach(() => jest.restoreAllMocks());

  const sse = (chunks: string[]) =>
    chunks.map((c) => `data: ${c}\n\n`).join('') + 'data: [DONE]\n\n';
  const chunk = (content: string) =>
    JSON.stringify({ choices: [{ delta: { content } }], model: 'm1' });
  const usage = JSON.stringify({
    choices: [],
    usage: { prompt_tokens: 5, completion_tokens: 2 },
  });

  function mockBody(body: string) {
    const bytes = new TextEncoder().encode(body);
    // Split mid-line so the parser has to buffer.
    const parts = [bytes.slice(0, 17), bytes.slice(17)];
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => body,
      body: {
        getReader: () => ({
          read: async () =>
            parts.length
              ? { done: false, value: parts.shift() }
              : { done: true, value: undefined },
        }),
      },
    });
    global.fetch = fetchMock as unknown as typeof fetch;
    return fetchMock;
  }

  it('sends images as content parts', async () => {
    const fetchMock = mockFetchOnce({
      choices: [{ message: { content: 'x' } }],
    });
    await new OpenAiProvider(baseCfg).complete({
      prompt: {
        system: 's',
        user: 'read',
        images: ['data:image/png;base64,AA=='],
      },
      type: AiRequestType.Vision,
      temperature: 0.2,
    });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.temperature).toBe(0.2);
    expect(body.messages[1].content).toEqual([
      { type: 'text', text: 'read' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,AA==' } },
    ]);
  });

  it('streams deltas with usage', async () => {
    const fetchMock = mockBody(sse([chunk('Hel'), chunk('lo'), usage]));
    const deltas: string[] = [];
    const result = await new OpenAiProvider(baseCfg).stream(
      { prompt: { system: 's', user: 'u' }, type: AiRequestType.Copilot },
      (d) => deltas.push(d),
    );
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
      stream: true,
      stream_options: { include_usage: true },
    });
    expect(deltas).toEqual(['Hel', 'lo']);
    expect(result).toMatchObject({
      text: 'Hello',
      model: 'm1',
      tokensIn: 5,
      tokensOut: 2,
    });
  });

  it('reads an SSE body when the gateway streams unasked', async () => {
    mockBody(sse([chunk('Xin '), chunk('chào'), usage]));
    const result = await new OpenAiProvider(baseCfg).complete({
      prompt: { system: 's', user: 'u' },
      type: AiRequestType.Translate,
    });
    expect(result).toMatchObject({ text: 'Xin chào', tokensIn: 5 });
  });

  it('fails on an in-stream error', async () => {
    mockBody(
      sse([chunk('a'), JSON.stringify({ error: { message: 'overloaded' } })]),
    );
    await expect(
      new OpenAiProvider(baseCfg).stream(
        { prompt: { system: 's', user: 'u' }, type: AiRequestType.Copilot },
        () => undefined,
      ),
    ).rejects.toThrow(/overloaded/);
  });
});
