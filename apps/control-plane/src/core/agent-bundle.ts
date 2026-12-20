export interface AgentComposeOptions {
  /** How the agent reaches this control plane, e.g. https://api.example.com */
  controlPlaneUrl: string;
  /** One-time code from /setup start. Ignored once the agent has saved its token. */
  pairCode: string;
  /** e.g. ghcr.io/owner/craftctl-agent:stable */
  image: string;
}

/** A YAML scalar that is always parsed back as this exact string. */
const quote = (value: string): string => JSON.stringify(value);

/**
 * The compose.yaml that /setup start hands out: everything the machine running
 * Minecraft needs, with the control plane URL and pairing code filled in.
 * Keep it in step with deploy/agent/compose.yaml (a test compares them).
 */
export function renderAgentCompose(options: AgentComposeOptions): string {
  return `# Lazybones agent: runs Minecraft on this machine for your Discord server.
# Save this file in its own folder, then run in that folder:
#   docker compose up -d
# Check in Discord with /setup status. Guide: docs/getting-started.md
name: craftctl-agent

services:
  agent:
    image: ${quote(options.image)}
    environment:
      CONTROL_PLANE_URL: ${quote(options.controlPlaneUrl)}
      # One-time code; it does nothing after the first successful start.
      PAIR_CODE: ${quote(options.pairCode)}
      # Friends get a public address from playit.gg automatically: after the
      # first start, an admin links playit from /setup status in Discord.
      # To use your own address instead (port forwarding, a VPN, a domain),
      # put it here and run "docker compose up -d" again; that turns playit off.
      PLAYIT: "auto"
      MC_PUBLIC_ADDRESS: ""
      MC_DATA_VOLUME: craftctl-agent_mc-data
      MC_NETWORK: craftctl-agent_default
      MC_HOST_PORT: "25565"
    volumes:
      # Lets the agent create and control the Minecraft container
      - /var/run/docker.sock:/var/run/docker.sock
      # The world, mounted here too so the agent can back it up
      - mc-data:/data
      # Pairing token, RCON password and backups
      - agent-state:/state
    # Exits 0 when it is not paired yet, so it isn't restarted in a loop
    restart: on-failure

volumes:
  mc-data:
  agent-state:
`;
}
