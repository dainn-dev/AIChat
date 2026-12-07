import { ConfigService } from '@nestjs/config';
import { GoogleIdTokenVerifier } from './google-id-token.verifier';

describe('GoogleIdTokenVerifier', () => {
  const now = 1_800_000_000_000;
  const verifier = (ids: string[]) =>
    new GoogleIdTokenVerifier({
      getOrThrow: () => ({ googleClientIds: ids }),
    } as unknown as ConfigService);
  const info = (over: Record<string, string> = {}) => ({
    sub: '1234',
    email: 'An@Example.com',
    email_verified: 'true',
    aud: 'web-client',
    iss: 'https://accounts.google.com',
    exp: String(now / 1000 + 600),
    name: 'An',
    ...over,
  });
  const mockFetch = (status: number, body: unknown) => {
    const fn = jest
      .fn()
      .mockResolvedValue({ ok: status === 200, json: async () => body });
    global.fetch = fn as unknown as typeof fetch;
    return fn;
  };
  afterEach(() => jest.restoreAllMocks());

  it('accepts a valid token for a configured client', async () => {
    const fetchMock = mockFetch(200, info());
    expect(await verifier(['web-client']).verify('tok', now)).toEqual({
      sub: '1234',
      email: 'an@example.com',
      emailVerified: true,
      name: 'An',
    });
    expect(fetchMock.mock.calls[0][0]).toContain('id_token=tok');
  });

  it.each([
    ['another audience', { aud: 'someone-else' }],
    ['another issuer', { iss: 'https://evil.example' }],
    ['an expired token', { exp: String(now / 1000 - 1) }],
  ])('rejects %s', async (_name, over) => {
    mockFetch(200, info(over));
    expect(await verifier(['web-client']).verify('tok', now)).toBeNull();
  });

  it('rejects what Google rejects, and is off without client ids', async () => {
    mockFetch(400, { error: 'invalid_token' });
    expect(await verifier(['web-client']).verify('tok', now)).toBeNull();
    const fetchMock = mockFetch(200, info());
    expect(await verifier([]).verify('tok', now)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
