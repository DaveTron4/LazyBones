import type { Repository } from '@craftctl/db';
import type { TunnelInfo } from '../hub/agent-hub.js';
import type { Notifier } from './notifications.js';

export const PLAYIT_LINK_NOTICE =
  '🔗 Almost done: an admin needs to link playit.gg so friends can join from anywhere. Run `/setup status` for the link.';

export const playitReadyNotice = (address: string) =>
  `🌍 Friends can now join from anywhere at \`${address}\``;

/**
 * Tells the guild's notification channel about the automatic playit tunnel,
 * without spamming it: the sign-in request once until the tunnel is ready,
 * and each new address once. The claim link itself is never posted, since
 * whoever approves it controls the tunnel; admins see it in /setup status.
 * Agents re-send their tunnel status on every reconnect, so state is kept
 * per host across connections (in memory; a bot restart may repeat a notice once).
 */
export function createTunnelNoticeHandler(repo: Repository, notifier: Notifier) {
  const announcedClaim = new Set<string>();
  const announcedAddress = new Map<string, string>();

  const post = async (hostId: string, text: string): Promise<boolean> => {
    const server = await repo.getServerByHost(hostId);
    if (!server) return false;
    const channelId = await repo.getNotificationChannel(server.guildId);
    if (!channelId) return false;
    await notifier.notify(channelId, text);
    return true;
  };

  return async (hostId: string, tunnel: TunnelInfo): Promise<boolean> => {
    if (tunnel.status === 'needs_claim') {
      if (announcedClaim.has(hostId)) return false;
      announcedClaim.add(hostId);
      announcedAddress.delete(hostId);
      return post(hostId, PLAYIT_LINK_NOTICE);
    }
    if (tunnel.status === 'ready') {
      announcedClaim.delete(hostId);
      if (announcedAddress.get(hostId) === tunnel.address) return false;
      announcedAddress.set(hostId, tunnel.address);
      // The address passed JoinAddressSchema (letters, digits, dots, dashes, colon), so it can't break out of the code span
      return post(hostId, playitReadyNotice(tunnel.address));
    }
    return false;
  };
}
