import { AddressInfo } from 'net';
import { IncomingMessage } from 'http';
import WebSocket, { WebSocketServer } from 'ws';
import {
  DeepgramSegmenter,
  deepgramQuery,
  DeepgramUpstream,
} from './deepgram.upstream';
import { parseTokens, sonioxConfig, SonioxUpstream } from './soniox.upstream';
import { StubUpstream } from './stub.upstream';
import {
  BYTES_PER_SECOND,
  SttStreamConfig,
  SttUpstreamEvents,
} from './stt-upstream';

const cfg: SttStreamConfig = {
  from: 'en',
  to: 'vi',
  mode: 'translate',
  twoWay: false,
  terms: ['Kafka'],
  translationTerms: [{ source: 'deploy', target: 'triển khai' }],
  endpointDelayMs: 1500,
};

function recorder() {
  const log: unknown[][] = [];
  const events: SttUpstreamEvents = {
    original: (text, meta) =>
      log.push(['original', text, meta.language, meta.speaker]),
    translation: (text) => log.push(['translation', text]),
    provisional: (text) => log.push(['provisional', text]),
    endpoint: () => log.push(['endpoint']),
    failed: (detail) => log.push(['failed', detail]),
  };
  return { log, events };
}

/** A local stand-in for the provider's WebSocket API. */
async function fakeProvider(
  onConnection: (ws: WebSocket, req: IncomingMessage) => void,
) {
  const wss = new WebSocketServer({ port: 0 });
  wss.on('connection', onConnection);
  await new Promise((r) => wss.once('listening', r));
  return {
    url: `ws://127.0.0.1:${(wss.address() as AddressInfo).port}`,
    close: () => wss.close(),
  };
}

const until = async (cond: () => boolean) => {
  for (let i = 0; i < 100 && !cond(); i++)
    await new Promise((r) => setTimeout(r, 10));
};

describe('Soniox', () => {
  it('configures translation, hints and glossary', () => {
    expect(sonioxConfig(cfg, 'k', 'stt-rt-v4')).toMatchObject({
      api_key: 'k',
      model: 'stt-rt-v4',
      language_hints: ['en'],
      translation: { type: 'one_way', target_language: 'vi' },
      max_endpoint_delay_ms: 1500,
      context: {
        terms: ['Kafka'],
        translation_terms: [{ source: 'deploy', target: 'triển khai' }],
      },
    });
    expect(
      sonioxConfig(
        { ...cfg, twoWay: true, terms: [], translationTerms: [] },
        'k',
        'm',
      ),
    ).toMatchObject({
      language_hints: ['en', 'vi'],
      translation: { type: 'two_way', language_a: 'en', language_b: 'vi' },
    });
    expect(
      sonioxConfig({ ...cfg, mode: 'transcribe' }, 'k', 'm'),
    ).not.toHaveProperty('translation');
    expect(sonioxConfig({ ...cfg, from: 'auto' }, 'k', 'm')).not.toHaveProperty(
      'language_hints',
    );
  });

  it('groups tokens into originals, translations and endpoints', () => {
    const { events, provisional } = parseTokens([
      { text: 'Hel', is_final: true, speaker: 1, language: 'en' },
      { text: 'lo', is_final: true, speaker: 1, language: 'en' },
      { text: '<end>', is_final: true },
      { text: 'Xin chào', is_final: true, translation_status: 'translation' },
      { text: ' wor', is_final: false },
    ]);
    expect(events).toEqual([
      { kind: 'original', text: 'Hello', speaker: '1', language: 'en' },
      { kind: 'end' },
      { kind: 'translation', text: 'Xin chào', speaker: null, language: null },
    ]);
    expect(provisional).toBe(' wor');
  });

  it('streams over the socket and flushes on finish', async () => {
    let config: Record<string, unknown> | undefined;
    const audio: number[] = [];
    const provider = await fakeProvider((ws) => {
      ws.on('message', (data, binary) => {
        if (!binary && !config) {
          config = JSON.parse(String(data));
          return;
        }
        // End of audio is an empty frame, as the browser client sends it.
        if (!binary && String(data) === '') {
          ws.send(
            JSON.stringify({
              tokens: [
                { text: 'Bye', is_final: true },
                { text: '<fin>', is_final: true },
              ],
            }),
          );
          ws.close();
          return;
        }
        if (binary) {
          audio.push((data as Buffer).length);
          ws.send(
            JSON.stringify({
              tokens: [
                { text: 'Hi', is_final: true, language: 'en' },
                { text: '<end>', is_final: true },
                {
                  text: 'Chào',
                  is_final: true,
                  translation_status: 'translation',
                },
              ],
            }),
          );
        }
      });
    });
    const { log, events } = recorder();
    const up = new SonioxUpstream(
      cfg,
      events,
      'secret',
      'stt-rt-v4',
      provider.url,
    );
    await up.open();
    up.send(Buffer.alloc(3200));
    await until(() => log.length >= 3);
    await up.finish();
    provider.close();

    expect(config).toMatchObject({
      api_key: 'secret',
      audio_format: 'pcm_s16le',
    });
    expect(audio).toEqual([3200]);
    expect(log).toEqual(
      expect.arrayContaining([
        ['original', 'Hi', 'en', null],
        ['endpoint'],
        ['translation', 'Chào'],
        ['original', 'Bye', null, null],
      ]),
    );
    expect(log.find((e) => e[0] === 'failed')).toBeUndefined();
  });

  it('reports a provider error once the socket closes', async () => {
    const provider = await fakeProvider((ws) => {
      ws.once('message', () => {
        ws.send(
          JSON.stringify({ error_code: 402, error_message: 'out of credits' }),
        );
        ws.close();
      });
    });
    const { log, events } = recorder();
    await new SonioxUpstream(cfg, events, 'k', 'm', provider.url).open();
    await until(() => log.some((e) => e[0] === 'failed'));
    provider.close();
    expect(log.find((e) => e[0] === 'failed')).toEqual([
      'failed',
      'soniox 402: out of credits',
    ]);
  });
});

describe('Deepgram', () => {
  it('builds the query and sends key terms only to Nova-3', () => {
    const q = new URLSearchParams(deepgramQuery(cfg, 'nova-3'));
    expect(q.get('language')).toBe('en');
    expect(q.getAll('keyterm')).toEqual(['Kafka']);
    expect(
      new URLSearchParams(
        deepgramQuery({ ...cfg, from: 'auto' }, 'nova-2'),
      ).get('language'),
    ).toBe('multi');
    expect(
      new URLSearchParams(deepgramQuery(cfg, 'nova-2')).getAll('keyterm'),
    ).toEqual([]);
  });

  it('joins final pieces into utterances', () => {
    const s = new DeepgramSegmenter();
    const results = (transcript: string, extra: object) => ({
      type: 'Results',
      channel: { alternatives: [{ transcript, languages: ['en'] }] },
      ...extra,
    });
    expect(s.handle(results('Hello', { is_final: false }))).toEqual({
      provisional: 'Hello',
      finalized: null,
    });
    expect(s.handle(results('Hello', { is_final: true })).finalized).toBeNull();
    expect(
      s.handle(results('world', { is_final: true, speech_final: true }))
        .finalized,
    ).toEqual({
      text: 'Hello world',
      language: 'en',
    });
    s.handle(results('東京', { is_final: true }));
    s.handle(results('です', { is_final: true }));
    expect(s.handle({ type: 'UtteranceEnd' }).finalized?.text).toBe('東京です');
  });

  it('authenticates with a header, not the URL', async () => {
    let req: IncomingMessage | undefined;
    const provider = await fakeProvider((ws, r) => {
      req = r;
      ws.on('message', (data, binary) => {
        if (binary) {
          ws.send(
            JSON.stringify({
              type: 'Results',
              is_final: true,
              speech_final: true,
              channel: { alternatives: [{ transcript: 'Hi' }] },
            }),
          );
        } else if (String(data).includes('CloseStream')) {
          ws.close();
        }
      });
    });
    const { log, events } = recorder();
    const up = new DeepgramUpstream(
      cfg,
      events,
      'secret',
      'nova-3',
      provider.url,
    );
    await up.open();
    up.send(Buffer.alloc(3200));
    await until(() => log.some((e) => e[0] === 'original'));
    await up.finish();
    provider.close();
    expect(req?.headers.authorization).toBe('Token secret');
    expect(req?.url).not.toContain('secret');
    expect(log).toEqual(
      expect.arrayContaining([['original', 'Hi', null, null], ['endpoint']]),
    );
  });
});

describe('StubUpstream', () => {
  it('says one utterance per second of audio', async () => {
    const { log, events } = recorder();
    const up = new StubUpstream(cfg, events);
    await up.open();
    up.send(Buffer.alloc(BYTES_PER_SECOND / 2));
    up.send(Buffer.alloc(BYTES_PER_SECOND * 2));
    expect(log.filter((e) => e[0] === 'original')).toEqual([
      ['original', 'speech 1', 'en', null],
      ['original', 'speech 2', 'en', null],
    ]);
  });
});
