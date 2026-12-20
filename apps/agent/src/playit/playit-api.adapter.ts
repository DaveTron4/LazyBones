// Thin adapter over the playit.gg HTTP API. All parsing and decisions live in
// playit-api.ts and playit-linker.ts; *.adapter.ts files are excluded from coverage.
import type { PlayitTransport } from './playit-api.js';

export const PLAYIT_API_BASE = 'https://api.playit.gg';

export function httpPlayitTransport(base = PLAYIT_API_BASE): PlayitTransport {
  return async (path, body, secret) => {
    const response = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(secret ? { authorization: `Agent-Key ${secret.trim()}` } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status === 429) throw new Error('playit rate limit; retrying later');
    const json: unknown = await response.json();
    return json;
  };
}
