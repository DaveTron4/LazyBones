import { join } from 'node:path';
import { CLOSE_UNAUTHORIZED } from '@craftctl/protocol';
import { createBackup } from './backup/backup.js';
import { ensureToken } from './bootstrap.js';
import { AgentConnection } from './connection/agent-connection.js';
import { pair, PairingError } from './connection/pairing.js';
import { DockerRuntime } from './docker/docker.adapter.js';
import { agentSocketUrl, loadEnv, playitEnabled } from './env.js';
import { RconClient } from './rcon/client.js';
import { RCON_PORT } from './docker/minecraft.js';
import { PlayitClient } from './playit/playit-api.js';
import { httpPlayitTransport } from './playit/playit-api.adapter.js';
import { PLAYIT_TUNNEL_NAME, playitSidecar } from './playit/playit-container.js';
import { PlayitLinker } from './playit/playit-linker.js';
import { ServerController } from './server/controller.js';
import { StateStore } from './state/state-store.js';
import { AGENT_VERSION } from './version.js';

const log = (message: string) => {
  console.log(`[agent] ${message}`);
};

async function main(): Promise<void> {
  const env = loadEnv();
  const store = await StateStore.open(join(env.STATE_DIR, 'agent.json'));

  let token: string | null;
  try {
    token = await ensureToken({
      store,
      controlPlaneUrl: env.CONTROL_PLANE_URL,
      pairCode: env.PAIR_CODE,
      agentVersion: AGENT_VERSION,
      pair: (url, request) => pair(url, request),
    });
  } catch (error) {
    if (error instanceof PairingError) {
      log(error.message);
      // Exit 0 so `restart: on-failure` doesn't retry a code that will never work
      process.exit(0);
    }
    throw error;
  }
  if (!token) {
    log(
      'This agent is not paired yet. Run /setup in Discord, put the code in PAIR_CODE, and start the agent again.',
    );
    process.exit(0);
  }

  let connection: AgentConnection | null = null;
  const usePlayit = playitEnabled(env);
  const controller = new ServerController({
    runtime: new DockerRuntime(),
    rcon: () =>
      RconClient.connect({
        host: env.MC_RCON_HOST,
        port: RCON_PORT,
        password: store.get().rconPassword,
      }),
    store,
    container: {
      name: env.MC_CONTAINER_NAME,
      dataVolume: env.MC_DATA_VOLUME,
      network: env.MC_NETWORK,
      hostPort: env.MC_HOST_PORT,
    },
    backup: () =>
      createBackup({
        dataDir: env.DATA_DIR,
        backupDir: join(env.STATE_DIR, 'backups'),
        keep: env.BACKUP_KEEP,
      }),
    emit: (message) => connection?.send(message),
    sidecar: () => {
      const secret = store.get().playitSecret;
      return usePlayit && secret
        ? playitSidecar({
            secret,
            image: env.PLAYIT_IMAGE,
            minecraftContainer: env.MC_CONTAINER_NAME,
          })
        : null;
    },
    log,
  });

  const linker = usePlayit
    ? new PlayitLinker({
        api: new PlayitClient(httpPlayitTransport(), `lazybones-agent ${AGENT_VERSION}`),
        secrets: {
          get: () => store.get().playitSecret,
          set: (secret) => store.update({ playitSecret: secret }),
        },
        tunnelName: PLAYIT_TUNNEL_NAME,
        localPort: 25565,
        emit: (update) => connection?.send(update),
        onSecret: () => controller.refreshSidecar(),
        log,
      })
    : null;

  connection = new AgentConnection({
    url: agentSocketUrl(env.CONTROL_PLANE_URL),
    token,
    agentVersion: AGENT_VERSION,
    capabilities: ['backup', 'logs'],
    joinAddress: env.MC_PUBLIC_ADDRESS,
    onCommand: (command) => controller.handle(command),
    onConnected: () => {
      controller.emitState();
      const tunnel = linker?.lastUpdate();
      if (tunnel) connection?.send(tunnel);
    },
    onFatal: (code, reason) => {
      log(`The control plane closed the connection for good (${code}: ${reason || 'no reason'}).`);
      if (code === CLOSE_UNAUTHORIZED) {
        log(
          'The saved token was rejected. Run /setup in Discord again and pair with the new code.',
        );
        void store.clearToken().finally(() => process.exit(0));
        return;
      }
      process.exit(1);
    },
    log,
  });

  await controller.recover();
  connection.start();
  void linker?.run();

  const poller = setInterval(() => {
    controller.poll().catch((error: unknown) => {
      log(`Poll failed: ${String(error)}`);
    });
  }, env.POLL_INTERVAL_SECONDS * 1000);

  const shutdown = () => {
    log('Shutting down (the Minecraft server keeps running)');
    clearInterval(poller);
    linker?.stop();
    connection.stop();
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((error: unknown) => {
  console.error('[agent] fatal:', error);
  process.exit(1);
});
