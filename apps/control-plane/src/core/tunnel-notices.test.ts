import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHarness, GUILD, type Harness } from '../testing/harness.js';
import type { Notifier } from './notifications.js';
import {
  createTunnelNoticeHandler,
  PLAYIT_LINK_NOTICE,
  playitReadyNotice,
} from './tunnel-notices.js';

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
});
afterEach(async () => {
  await h.close();
});

const claim = { status: 'needs_claim', claimUrl: 'https://playit.gg/claim/0a1b2c3d4e' } as const;
const ready = (address: string) => ({ status: 'ready', address }) as const;

describe('createTunnelNoticeHandler', () => {
  it('asks once for the link, never posts it, and announces each new address once', async () => {
    const notify = vi.fn<Notifier['notify']>(() => Promise.resolve());
    const handle = createTunnelNoticeHandler(h.repo, { notify });
    const { hostId } = await h.pairAgent();
    await h.repo.setNotificationChannel(GUILD, 'chan-1');

    expect(await handle(hostId, claim)).toBe(true);
    expect(await handle(hostId, { ...claim, claimUrl: 'https://playit.gg/claim/ffffffffff' })).toBe(
      false,
    );
    expect(await handle(hostId, { status: 'connecting' })).toBe(false);
    expect(await handle(hostId, ready('fun.joinmc.link'))).toBe(true);
    // The agent re-sends its status after every reconnect
    expect(await handle(hostId, ready('fun.joinmc.link'))).toBe(false);
    expect(await handle(hostId, ready('new.joinmc.link'))).toBe(true);
    expect(await handle(hostId, { status: 'error', message: 'x' })).toBe(false);

    expect(notify.mock.calls).toEqual([
      ['chan-1', PLAYIT_LINK_NOTICE],
      ['chan-1', playitReadyNotice('fun.joinmc.link')],
      ['chan-1', playitReadyNotice('new.joinmc.link')],
    ]);
    expect(JSON.stringify(notify.mock.calls)).not.toContain('playit.gg/claim');
  });

  it('asks again after the tunnel was ready and playit needs linking anew', async () => {
    const notify = vi.fn<Notifier['notify']>(() => Promise.resolve());
    const handle = createTunnelNoticeHandler(h.repo, { notify });
    const { hostId } = await h.pairAgent();
    await h.repo.setNotificationChannel(GUILD, 'chan-1');

    await handle(hostId, claim);
    await handle(hostId, ready('fun.joinmc.link'));
    expect(await handle(hostId, claim)).toBe(true);
    expect(await handle(hostId, ready('fun.joinmc.link'))).toBe(true);
  });

  it('stays quiet without a channel or a server', async () => {
    const notify = vi.fn<Notifier['notify']>(() => Promise.resolve());
    const handle = createTunnelNoticeHandler(h.repo, { notify });
    const { hostId } = await h.pairAgent();
    expect(await handle(hostId, claim)).toBe(false);
    expect(await handle('00000000-0000-4000-8000-000000000000', ready('a.joinmc.link'))).toBe(
      false,
    );
    expect(notify).not.toHaveBeenCalled();
  });
});
