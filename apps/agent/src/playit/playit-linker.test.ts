import { beforeEach, describe, expect, it } from 'vitest';
import { PlayitApiError, type ClaimSetupState, type PlayitTunnel } from './playit-api.js';
import { claimUrl, PlayitLinker, type PlayitApi, type TunnelUpdate } from './playit-linker.js';

/** Scriptable stand-in for the playit.gg API. */
class FakePlayitApi implements PlayitApi {
  setupStates: (ClaimSetupState | Error)[] = [];
  exchangeResults: (string | Error)[] = [];
  agentIdResult: string | Error = 'agent-1';
  tunnelLists: (PlayitTunnel[] | Error)[] = [];
  createResult: string | Error = 'tunnel-1';
  readonly created: { name: string; agentId: string; localPort: number }[] = [];
  readonly codes: string[] = [];

  private static next<T>(queue: (T | Error)[], fallback: T | Error): Promise<T> {
    const value = queue.length > 1 ? queue.shift() : (queue[0] ?? fallback);
    return value instanceof Error ? Promise.reject(value) : Promise.resolve(value as T);
  }

  claimSetup(code: string): Promise<ClaimSetupState> {
    this.codes.push(code);
    return FakePlayitApi.next(this.setupStates, 'WaitingForUserVisit');
  }

  claimExchange(): Promise<string> {
    return FakePlayitApi.next(this.exchangeResults, 'secret-1');
  }

  agentId(): Promise<string> {
    const value = this.agentIdResult;
    return value instanceof Error ? Promise.reject(value) : Promise.resolve(value);
  }

  listTunnels(): Promise<PlayitTunnel[]> {
    return FakePlayitApi.next(this.tunnelLists, []);
  }

  createMinecraftTunnel(
    _secret: string,
    options: { name: string; agentId: string; localPort: number },
  ): Promise<string> {
    this.created.push(options);
    const value = this.createResult;
    return value instanceof Error ? Promise.reject(value) : Promise.resolve(value);
  }
}

const ready = (address: string, name = 'lazybones-minecraft'): PlayitTunnel => ({
  id: 't1',
  name,
  type: 'minecraft-java',
  address,
});

let api: FakePlayitApi;
let secret: string | undefined;
let updates: TunnelUpdate[];
let linkedWith: string[];
let clock: number;
let codeCounter: number;

function makeLinker(overrides: { maxSleeps?: number } = {}) {
  let sleeps = 0;
  const linker: PlayitLinker = new PlayitLinker({
    api,
    secrets: {
      get: () => secret,
      set: (value) => {
        secret = value;
        return Promise.resolve();
      },
    },
    tunnelName: 'lazybones-minecraft',
    localPort: 25565,
    emit: (update) => updates.push(update),
    onSecret: (value) => {
      linkedWith.push(value);
      return Promise.resolve();
    },
    sleep: (ms) => {
      clock += ms;
      sleeps += 1;
      // Safety net so a broken loop fails the test instead of hanging it
      if (sleeps > (overrides.maxSleeps ?? 200)) linker.stop();
      return Promise.resolve();
    },
    now: () => clock,
    newClaimCode: () => `c0de${String(codeCounter++).padStart(2, '0')}`,
    claimTimeoutMs: 60_000,
    claimPollMs: 2000,
    retryMs: 30_000,
    addressPollMs: 5000,
  });
  return linker;
}

const statuses = () => updates.map((update) => update.status);
const fail = (path: string, reason: string) => new PlayitApiError(path, 'fail', reason);

beforeEach(() => {
  api = new FakePlayitApi();
  secret = undefined;
  updates = [];
  linkedWith = [];
  clock = 0;
  codeCounter = 0;
});

describe('PlayitLinker', () => {
  it('posts a sign-in link, stores the secret and reports the new tunnel', async () => {
    api.setupStates = ['WaitingForUserVisit', 'WaitingForUser', 'UserAccepted'];
    api.exchangeResults = [fail('/claim/exchange', 'NotAccepted'), 'secret-1'];
    api.tunnelLists = [[], [{ ...ready(''), address: null }], [ready('fun.joinmc.link')]];
    const linker = makeLinker();

    await linker.run();

    expect(updates[0]).toEqual({
      type: 'tunnel',
      status: 'needs_claim',
      claimUrl: claimUrl('c0de00'),
    });
    expect(secret).toBe('secret-1');
    expect(linkedWith).toEqual(['secret-1']);
    expect(api.created).toEqual([
      { name: 'lazybones-minecraft', agentId: 'agent-1', localPort: 25565 },
    ]);
    expect(statuses()).toEqual(['needs_claim', 'connecting', 'ready']);
    expect(linker.lastUpdate()).toEqual({
      type: 'tunnel',
      status: 'ready',
      address: 'fun.joinmc.link',
    });
  });

  it('reuses a saved secret and an existing tunnel', async () => {
    secret = 'saved';
    api.tunnelLists = [[ready('old.joinmc.link')]];
    await makeLinker().run();
    expect(api.codes).toEqual([]);
    expect(api.created).toEqual([]);
    expect(linkedWith).toEqual(['saved']);
    expect(statuses()).toEqual(['connecting', 'ready']);
  });

  it('adopts a Minecraft tunnel the admin made by hand', async () => {
    secret = 'saved';
    api.tunnelLists = [[ready('manual.joinmc.link', 'My server')]];
    await makeLinker().run();
    expect(api.created).toEqual([]);
    expect(updates.at(-1)).toMatchObject({ status: 'ready', address: 'manual.joinmc.link' });
  });

  it('replaces an expired sign-in link with a new one', async () => {
    api.setupStates = ['WaitingForUserVisit'];
    const linker = makeLinker({ maxSleeps: 70 });
    await linker.run();
    const links = updates.flatMap((u) => (u.status === 'needs_claim' ? [u.claimUrl] : []));
    expect(links.length).toBeGreaterThan(1);
    expect(new Set(links).size).toBe(links.length);
  });

  it('starts over when playit says the code expired', async () => {
    api.setupStates = [fail('/claim/setup', 'CodeExpired'), 'UserAccepted'];
    api.tunnelLists = [[ready('a.joinmc.link')]];
    await makeLinker().run();
    expect(new Set(api.codes)).toEqual(new Set(['c0de00', 'c0de01']));
    expect(secret).toBe('secret-1');
  });

  it('reports a declined link and offers a new one', async () => {
    api.setupStates = ['UserRejected', 'UserAccepted'];
    api.tunnelLists = [[ready('a.joinmc.link')]];
    await makeLinker().run();
    expect(statuses()).toEqual(['needs_claim', 'error', 'needs_claim', 'connecting', 'ready']);
    expect(updates[1]).toMatchObject({ message: expect.stringMatching(/declined/) as string });
  });

  it('keeps polling through network errors while waiting for approval', async () => {
    api.setupStates = [new Error('socket hang up'), 'UserAccepted'];
    api.tunnelLists = [[ready('a.joinmc.link')]];
    await makeLinker().run();
    expect(api.codes).toEqual(['c0de00', 'c0de00']);
    expect(secret).toBe('secret-1');
  });

  it('asks to link again when the saved secret is revoked', async () => {
    secret = 'revoked';
    api.agentIdResult = new PlayitApiError('/agents/rundata', 'error', 'auth: InvalidAgentKey');
    api.setupStates = ['UserAccepted'];
    const linker = makeLinker({ maxSleeps: 5 });
    // agentId keeps failing with the revoked secret, then succeeds with the new one
    api.exchangeResults = ['fresh'];
    const original = api.agentId.bind(api);
    api.agentId = () => {
      if (secret === 'fresh') api.agentIdResult = 'agent-2';
      return original();
    };
    api.tunnelLists = [[ready('a.joinmc.link')]];
    await linker.run();
    expect(secret).toBe('fresh');
    expect(statuses()).toEqual(['connecting', 'needs_claim', 'connecting', 'ready']);
  });

  it('explains when playit refuses to create the tunnel, then picks up a manual one', async () => {
    secret = 'saved';
    api.createResult = fail('/tunnels/create', 'RequiresVerifiedAccount');
    api.tunnelLists = [[], [], [ready('manual.joinmc.link', 'mine')]];
    await makeLinker().run();
    const error = updates.find((update) => update.status === 'error');
    expect(error).toMatchObject({
      message: expect.stringContaining('RequiresVerifiedAccount') as string,
    });
    expect(error).toMatchObject({ message: expect.stringContaining('127.0.0.1:25565') as string });
    expect(updates.at(-1)).toMatchObject({ status: 'ready', address: 'manual.joinmc.link' });
  });

  it('retries after playit is unreachable', async () => {
    secret = 'saved';
    api.tunnelLists = [new Error('ECONNRESET'), [ready('a.joinmc.link')]];
    await makeLinker().run();
    expect(statuses()).toEqual(['connecting', 'error', 'connecting', 'ready']);
    expect(clock).toBeGreaterThanOrEqual(30_000);
  });

  it('gives up waiting for an exchange that is never approved', async () => {
    api.setupStates = ['UserAccepted'];
    api.exchangeResults = [fail('/claim/exchange', 'NotAccepted')];
    const linker = makeLinker({ maxSleeps: 400 });
    await linker.run();
    expect(statuses()).toContain('error');
    expect(secret).toBeUndefined();
  });

  it('stops when asked', async () => {
    const linker = makeLinker();
    linker.stop();
    await linker.run();
    expect(updates).toEqual([]);
  });
});
