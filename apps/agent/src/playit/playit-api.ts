import { z } from 'zod';

/**
 * Sends one request to the playit.gg API: POST <base><path> with a JSON body,
 * authenticated with the agent secret when one is given. Resolves to the
 * parsed JSON body. See playit-api.adapter.ts.
 */
export type PlayitTransport = (path: string, body: unknown, secret?: string) => Promise<unknown>;

/** The playit API answered with something other than success. */
export class PlayitApiError extends Error {
  constructor(
    readonly path: string,
    /** `fail` is an expected outcome (e.g. NotAccepted); `error` is auth, validation or internal. */
    readonly kind: 'fail' | 'error',
    readonly reason: string,
  ) {
    super(`playit ${path} returned ${kind}: ${reason}`);
    this.name = 'PlayitApiError';
  }

  /** The secret was revoked or never valid. */
  get isAuth(): boolean {
    return this.kind === 'error' && this.reason.startsWith('auth');
  }
}

// playit wraps every answer as { status, data } (serde tag/content).
const EnvelopeSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('success'), data: z.unknown() }),
  z.object({ status: z.literal('fail'), data: z.unknown() }),
  z.object({ status: z.literal('error'), data: z.unknown() }),
]);

function describe(data: unknown): string {
  if (typeof data === 'string') return data;
  if (typeof data === 'object' && data !== null) {
    // Errors look like { type: "auth", message: "InvalidAgentKey" }
    const record = data as Record<string, unknown>;
    if (typeof record.type === 'string') {
      return typeof record.message === 'string' ? `${record.type}: ${record.message}` : record.type;
    }
    const [first] = Object.keys(record);
    if (first) return first;
  }
  return 'unknown';
}

export const CLAIM_SETUP_STATES = [
  'WaitingForUserVisit',
  'WaitingForUser',
  'UserAccepted',
  'UserRejected',
] as const;
export type ClaimSetupState = (typeof CLAIM_SETUP_STATES)[number];

const ClaimSetupSchema = z.enum(CLAIM_SETUP_STATES);
const SecretSchema = z.object({ secret_key: z.string().min(8) });
const RunDataSchema = z.object({ agent_id: z.string().min(1) });
const CreatedSchema = z.object({ id: z.string().min(1) });

const TunnelSchema = z.object({
  id: z.string(),
  name: z.string().nullable().optional(),
  tunnel_type: z.string().nullable().optional(),
  alloc: z.object({
    status: z.string(),
    data: z
      .object({
        assigned_domain: z.string(),
        assigned_srv: z.string().nullable().optional(),
        port_start: z.number().int(),
      })
      .loose()
      .optional(),
  }),
});
const TunnelListSchema = z.object({ tunnels: z.array(z.unknown()) });

export interface PlayitTunnel {
  id: string;
  name: string | null;
  /** e.g. "minecraft-java"; null for generic TCP/UDP tunnels. */
  type: string | null;
  /** The address players type into Minecraft; null while playit is still allocating it. */
  address: string | null;
}

export const MINECRAFT_JAVA = 'minecraft-java';

/**
 * Minecraft Java tunnels get an SRV record, so the bare domain works without a
 * port. Otherwise players need domain:port.
 */
export function tunnelAddress(alloc: z.infer<typeof TunnelSchema>['alloc']): string | null {
  if (alloc.status !== 'allocated' || !alloc.data) return null;
  const { assigned_domain: domain, assigned_srv: srv, port_start: port } = alloc.data;
  return srv ? domain : `${domain}:${port}`;
}

/** The slice of the playit.gg API the agent needs, with validated answers. */
export class PlayitClient {
  constructor(
    private readonly transport: PlayitTransport,
    private readonly version: string,
  ) {}

  private async call(path: string, body: unknown, secret?: string): Promise<unknown> {
    const raw = await this.transport(path, body, secret);
    const envelope = EnvelopeSchema.safeParse(raw);
    if (!envelope.success) throw new PlayitApiError(path, 'error', 'unexpected response');
    if (envelope.data.status !== 'success') {
      throw new PlayitApiError(path, envelope.data.status, describe(envelope.data.data));
    }
    return envelope.data.data;
  }

  private static parse<T>(path: string, schema: z.ZodType<T>, data: unknown): T {
    const result = schema.safeParse(data);
    if (!result.success) throw new PlayitApiError(path, 'error', 'unexpected response');
    return result.data;
  }

  /** Where the user is in approving this claim code. */
  async claimSetup(code: string): Promise<ClaimSetupState> {
    const data = await this.call('/claim/setup', {
      code,
      agent_type: 'self-managed',
      version: this.version,
    });
    return PlayitClient.parse('/claim/setup', ClaimSetupSchema, data);
  }

  /** The agent secret for an approved claim code. */
  async claimExchange(code: string): Promise<string> {
    const data = await this.call('/claim/exchange', { code });
    return PlayitClient.parse('/claim/exchange', SecretSchema, data).secret_key;
  }

  async agentId(secret: string): Promise<string> {
    const data = await this.call('/agents/rundata', {}, secret);
    return PlayitClient.parse('/agents/rundata', RunDataSchema, data).agent_id;
  }

  async listTunnels(secret: string, agentId: string): Promise<PlayitTunnel[]> {
    const data = await this.call('/tunnels/list', { tunnel_id: null, agent_id: agentId }, secret);
    const { tunnels } = PlayitClient.parse('/tunnels/list', TunnelListSchema, data);
    // Skip tunnel kinds we don't understand rather than failing the whole list
    return tunnels.flatMap((raw) => {
      const tunnel = TunnelSchema.safeParse(raw);
      if (!tunnel.success) return [];
      return [
        {
          id: tunnel.data.id,
          name: tunnel.data.name ?? null,
          type: tunnel.data.tunnel_type ?? null,
          address: tunnelAddress(tunnel.data.alloc),
        },
      ];
    });
  }

  /** A Minecraft Java tunnel to localPort on this agent's network. Resolves to its id. */
  async createMinecraftTunnel(
    secret: string,
    options: { name: string; agentId: string; localPort: number },
  ): Promise<string> {
    const data = await this.call(
      '/tunnels/create',
      {
        name: options.name,
        tunnel_type: MINECRAFT_JAVA,
        port_type: 'tcp',
        port_count: 1,
        origin: {
          type: 'agent',
          data: { agent_id: options.agentId, local_ip: '127.0.0.1', local_port: options.localPort },
        },
        enabled: true,
        alloc: null,
        firewall_id: null,
        proxy_protocol: null,
      },
      secret,
    );
    return PlayitClient.parse('/tunnels/create', CreatedSchema, data).id;
  }
}
