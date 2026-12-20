import type { SidecarSpec } from '../docker/runtime.js';

/** Name of the tunnel the agent creates in the linked playit account. */
export const PLAYIT_TUNNEL_NAME = 'lazybones-minecraft';

/**
 * The playit agent runs as a sidecar in the Minecraft container's network, so
 * the tunnel can point at 127.0.0.1:25565 whatever IP Docker hands out.
 */
export function playitSidecar(options: {
  secret: string;
  image: string;
  minecraftContainer: string;
}): SidecarSpec {
  return {
    name: `${options.minecraftContainer}-playit`,
    image: options.image,
    env: { SECRET_KEY: options.secret },
    networkOf: options.minecraftContainer,
  };
}
