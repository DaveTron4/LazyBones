import { randomBytes } from 'node:crypto';
import {
  MINECRAFT_JAVA,
  PlayitApiError,
  type ClaimSetupState,
  type PlayitClient,
  type PlayitTunnel,
} from './playit-api.js';

/** Progress reports for the control plane (the connection adds ids). */
export type TunnelUpdate =
  | { type: 'tunnel'; status: 'needs_claim'; claimUrl: string }
  | { type: 'tunnel'; status: 'connecting' }
  | { type: 'tunnel'; status: 'ready'; address: string }
  | { type: 'tunnel'; status: 'error'; message: string };

/** Where the playit agent secret is kept (the agent's state file). */
export interface SecretStore {
  get(): string | undefined;
  set(secret: string | undefined): Promise<void>;
}

export type PlayitApi = Pick<
  PlayitClient,
  'claimSetup' | 'claimExchange' | 'agentId' | 'listTunnels' | 'createMinecraftTunnel'
>;

export interface PlayitLinkerOptions {
  api: PlayitApi;
  secrets: SecretStore;
  /** Name of the tunnel this agent creates and looks for, e.g. "lazybones-<hostId>". */
  tunnelName: string;
  /** Port Minecraft listens on inside its container. */
  localPort: number;
  emit: (update: TunnelUpdate) => void;
  /** Called once a working secret is known, so the playit container can start. */
  onSecret: (secret: string) => Promise<void>;
  log?: (message: string) => void;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  newClaimCode?: () => string;
  /** A sign-in link is replaced by a fresh one after this long. */
  claimTimeoutMs?: number;
  /** How often to ask playit whether the link was approved. */
  claimPollMs?: number;
  /** Pause after an error before trying again. */
  retryMs?: number;
  /** How often to look for the tunnel's address while playit allocates it. */
  addressPollMs?: number;
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

export const claimUrl = (code: string): string => `https://playit.gg/claim/${code}`;

class Stopped extends Error {}

/**
 * Links this agent to a playit.gg account and makes sure a Minecraft Java
 * tunnel exists, so players get a public address without touching a router:
 *
 * 1. No secret yet: post a sign-in link (shown to admins in /setup status) and
 *    wait for someone to approve it on playit.gg, then store the secret.
 * 2. Find this agent's Minecraft tunnel, or create one to 127.0.0.1:<port>
 *    (the playit container shares Minecraft's network).
 * 3. Report the address once playit has allocated it.
 */
export class PlayitLinker {
  private last: TunnelUpdate | null = null;
  private stopped = false;
  private readonly log: (message: string) => void;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly newClaimCode: () => string;
  private readonly claimTimeoutMs: number;
  private readonly claimPollMs: number;
  private readonly retryMs: number;
  private readonly addressPollMs: number;

  constructor(private readonly options: PlayitLinkerOptions) {
    this.log = options.log ?? (() => undefined);
    this.sleep = options.sleep ?? defaultSleep;
    this.now = options.now ?? Date.now;
    // Same shape as the official client: 5 random bytes, hex encoded
    this.newClaimCode = options.newClaimCode ?? (() => randomBytes(5).toString('hex'));
    this.claimTimeoutMs = options.claimTimeoutMs ?? 30 * 60_000;
    this.claimPollMs = options.claimPollMs ?? 2000;
    this.retryMs = options.retryMs ?? 30_000;
    this.addressPollMs = options.addressPollMs ?? 5000;
  }

  /** The latest report, re-sent after the agent reconnects to the control plane. */
  lastUpdate(): TunnelUpdate | null {
    return this.last;
  }

  stop(): void {
    this.stopped = true;
  }

  /** Runs until the tunnel is ready or stop() is called. Never rejects. */
  async run(): Promise<void> {
    while (!this.stopped) {
      try {
        await this.link();
        return;
      } catch (error) {
        if (error instanceof Stopped) return;
        if (error instanceof PlayitApiError && error.isAuth) {
          this.log('playit rejected the saved secret; asking to link playit again');
          await this.options.secrets.set(undefined);
          continue;
        }
        this.log(`playit setup failed: ${String(error)}`);
        this.update({
          type: 'tunnel',
          status: 'error',
          message: 'Could not reach playit.gg. Retrying in a moment.',
        });
        await this.pause(this.retryMs);
      }
    }
  }

  private async link(): Promise<void> {
    const secret = this.options.secrets.get() ?? (await this.claim());
    this.update({ type: 'tunnel', status: 'connecting' });
    const agentId = await this.options.api.agentId(secret);
    await this.options.onSecret(secret);
    const address = await this.ensureTunnel(secret, agentId);
    this.log(`playit tunnel ready: ${address}`);
    this.update({ type: 'tunnel', status: 'ready', address });
  }

  /** Ask for sign-in links until one is approved; resolves to the stored secret. */
  private async claim(): Promise<string> {
    for (;;) {
      const code = this.newClaimCode();
      this.log('Waiting for an admin to link playit.gg (the link is in /setup status)');
      this.update({ type: 'tunnel', status: 'needs_claim', claimUrl: claimUrl(code) });

      const outcome = await this.waitForApproval(code);
      if (outcome === 'UserAccepted') {
        const secret = await this.exchange(code);
        await this.options.secrets.set(secret);
        this.log('playit.gg linked');
        return secret;
      }
      if (outcome === 'UserRejected') {
        this.update({
          type: 'tunnel',
          status: 'error',
          message: 'The playit.gg link was declined. A new link is in /setup status.',
        });
        await this.pause(this.claimPollMs);
      }
      // Expired or declined: start over with a fresh link
    }
  }

  private async waitForApproval(code: string): Promise<ClaimSetupState | 'expired'> {
    const deadline = this.now() + this.claimTimeoutMs;
    for (;;) {
      try {
        const state = await this.options.api.claimSetup(code);
        if (state === 'UserAccepted' || state === 'UserRejected') return state;
      } catch (error) {
        if (error instanceof PlayitApiError && error.kind === 'fail') return 'expired';
        this.log(`playit claim check failed: ${String(error)}`);
      }
      if (this.now() >= deadline) return 'expired';
      await this.pause(this.claimPollMs);
    }
  }

  private async exchange(code: string): Promise<string> {
    const deadline = this.now() + 5 * 60_000;
    for (;;) {
      try {
        return await this.options.api.claimExchange(code);
      } catch (error) {
        const waiting =
          error instanceof PlayitApiError &&
          error.kind === 'fail' &&
          (error.reason === 'NotAccepted' || error.reason === 'NotSetup');
        if (!waiting || this.now() >= deadline) throw error;
      }
      await this.pause(this.claimPollMs);
    }
  }

  private pick(tunnels: PlayitTunnel[]): PlayitTunnel | undefined {
    return (
      tunnels.find((tunnel) => tunnel.name === this.options.tunnelName) ??
      tunnels.find((tunnel) => tunnel.type === MINECRAFT_JAVA)
    );
  }

  private async ensureTunnel(secret: string, agentId: string): Promise<string> {
    const { api } = this.options;
    if (!this.pick(await api.listTunnels(secret, agentId))) {
      try {
        await api.createMinecraftTunnel(secret, {
          name: this.options.tunnelName,
          agentId,
          localPort: this.options.localPort,
        });
        this.log('Created a playit Minecraft tunnel');
      } catch (error) {
        if (!(error instanceof PlayitApiError) || error.kind !== 'fail') throw error;
        this.log(`playit would not create the tunnel: ${error.reason}`);
        this.update({
          type: 'tunnel',
          status: 'error',
          message: `playit.gg would not create the tunnel (${error.reason}). In the playit dashboard, add a Minecraft Java tunnel to 127.0.0.1:${this.options.localPort} on this agent; it is picked up automatically.`,
        });
      }
    }

    // A new tunnel takes a moment to get its address; a manual one may take longer
    for (;;) {
      const address = this.pick(await api.listTunnels(secret, agentId))?.address;
      if (address) return address;
      await this.pause(this.addressPollMs);
    }
  }

  private async pause(ms: number): Promise<void> {
    this.throwIfStopped();
    await this.sleep(ms);
    this.throwIfStopped();
  }

  /** A method, so TypeScript re-reads the flag after an await. */
  private throwIfStopped(): void {
    if (this.stopped) throw new Stopped();
  }

  private update(update: TunnelUpdate): void {
    this.last = update;
    this.options.emit(update);
  }
}
