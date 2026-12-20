import { describe, expect, it } from 'vitest';
import { PlayitApiError, PlayitClient, tunnelAddress, type PlayitTransport } from './playit-api.js';

interface Call {
  path: string;
  body: unknown;
  secret: string | undefined;
}

function clientAnswering(...answers: unknown[]): { client: PlayitClient; calls: Call[] } {
  const calls: Call[] = [];
  const transport: PlayitTransport = (path, body, secret) => {
    calls.push({ path, body, secret });
    return Promise.resolve(answers.shift());
  };
  return { client: new PlayitClient(transport, 'lazybones-agent 1.0.0'), calls };
}

const success = (data: unknown) => ({ status: 'success', data });

const allocated = {
  status: 'allocated',
  data: {
    id: 'a1',
    assigned_domain: 'fun.joinmc.link',
    assigned_srv: 'fun.joinmc.link',
    port_start: 41234,
    ip_hostname: 'x',
  },
};

describe('PlayitClient', () => {
  it('checks a claim as a self-managed agent', async () => {
    const { client, calls } = clientAnswering(success('WaitingForUser'));
    expect(await client.claimSetup('abc123')).toBe('WaitingForUser');
    expect(calls).toEqual([
      {
        path: '/claim/setup',
        body: { code: 'abc123', agent_type: 'self-managed', version: 'lazybones-agent 1.0.0' },
        secret: undefined,
      },
    ]);
  });

  it('exchanges an approved code for the secret', async () => {
    const { client } = clientAnswering(success({ secret_key: 'long-secret-key' }));
    expect(await client.claimExchange('abc123')).toBe('long-secret-key');
  });

  it('turns fail answers into errors with the reason', async () => {
    const { client } = clientAnswering({ status: 'fail', data: 'NotAccepted' });
    const error = await client.claimExchange('abc123').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PlayitApiError);
    expect(error).toMatchObject({ kind: 'fail', reason: 'NotAccepted', isAuth: false });
  });

  it('recognises a revoked secret', async () => {
    const { client } = clientAnswering({
      status: 'error',
      data: { type: 'auth', message: 'InvalidAgentKey' },
    });
    const error = await client.agentId('old').catch((e: unknown) => e);
    expect(error).toMatchObject({ kind: 'error', reason: 'auth: InvalidAgentKey', isAuth: true });
  });

  it('describes errors without a message', async () => {
    const { client } = clientAnswering(
      { status: 'error', data: { type: 'internal' } },
      { status: 'error', data: { 'path-not-found': {} } },
      { status: 'error', data: 42 },
    );
    await expect(client.agentId('s')).rejects.toMatchObject({ reason: 'internal' });
    await expect(client.agentId('s')).rejects.toMatchObject({ reason: 'path-not-found' });
    await expect(client.agentId('s')).rejects.toMatchObject({ reason: 'unknown' });
  });

  it('rejects answers it does not understand', async () => {
    const { client } = clientAnswering('<html>', success('Maybe'), success({}));
    await expect(client.claimSetup('a')).rejects.toThrow(/unexpected response/);
    await expect(client.claimSetup('a')).rejects.toThrow(/unexpected response/);
    await expect(client.agentId('s')).rejects.toThrow(/unexpected response/);
  });

  it('reads the agent id with the secret', async () => {
    const { client, calls } = clientAnswering(success({ agent_id: 'agent-1', tunnels: [] }));
    expect(await client.agentId('secret')).toBe('agent-1');
    expect(calls[0]).toMatchObject({ path: '/agents/rundata', secret: 'secret' });
  });

  it('lists tunnels with their address and skips unknown shapes', async () => {
    const { client, calls } = clientAnswering(
      success({
        tunnels: [
          {
            id: 't1',
            name: 'lazybones-minecraft',
            tunnel_type: 'minecraft-java',
            alloc: allocated,
          },
          { id: 't2', name: null, tunnel_type: null, alloc: { status: 'pending' } },
          { something: 'else' },
        ],
      }),
    );
    expect(await client.listTunnels('secret', 'agent-1')).toEqual([
      { id: 't1', name: 'lazybones-minecraft', type: 'minecraft-java', address: 'fun.joinmc.link' },
      { id: 't2', name: null, type: null, address: null },
    ]);
    expect(calls[0]).toMatchObject({
      path: '/tunnels/list',
      body: { tunnel_id: null, agent_id: 'agent-1' },
    });
  });

  it('creates a Minecraft Java tunnel to localhost on this agent', async () => {
    const { client, calls } = clientAnswering(success({ id: 'new-tunnel' }));
    const id = await client.createMinecraftTunnel('secret', {
      name: 'lazybones-minecraft',
      agentId: 'agent-1',
      localPort: 25565,
    });
    expect(id).toBe('new-tunnel');
    expect(calls[0]).toMatchObject({
      path: '/tunnels/create',
      secret: 'secret',
      body: {
        tunnel_type: 'minecraft-java',
        port_type: 'tcp',
        port_count: 1,
        enabled: true,
        origin: {
          type: 'agent',
          data: { agent_id: 'agent-1', local_ip: '127.0.0.1', local_port: 25565 },
        },
      },
    });
  });
});

describe('tunnelAddress', () => {
  it('uses the bare domain when playit publishes an SRV record', () => {
    expect(tunnelAddress(allocated)).toBe('fun.joinmc.link');
  });

  it('adds the port otherwise', () => {
    expect(
      tunnelAddress({
        status: 'allocated',
        data: { assigned_domain: 'x.at.ply.gg', assigned_srv: null, port_start: 5000 },
      }),
    ).toBe('x.at.ply.gg:5000');
  });

  it('has no address while pending or disabled', () => {
    expect(tunnelAddress({ status: 'pending' })).toBeNull();
    expect(tunnelAddress({ status: 'disabled', data: undefined })).toBeNull();
  });
});
