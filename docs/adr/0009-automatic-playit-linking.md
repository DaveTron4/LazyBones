# 9. Automatic playit.gg linking from Discord

- **Status:** Accepted
- **Date:** 2026-12-21

## Context

Friends outside the host's home need a public address for the Minecraft server. Until now the customer guide asked people to install the playit app, create an account, add a Minecraft tunnel to the right local address and paste its address into `compose.yaml`. Each of those steps is a place where non-technical groups give up.

playit's own open-source client (`playit-cloud/playit-agent`) links itself to an account with a claim flow:

1. The program generates a random hex code.
2. The user approves it at `https://playit.gg/claim/<code>`.
3. The program polls `POST /claim/setup` and then `POST /claim/exchange` on `api.playit.gg` to receive an agent secret.

With that secret (`Authorization: Agent-Key …`) it can list and create tunnels. The official Docker image `ghcr.io/playit-cloud/playit-agent` runs the tunnel from `SECRET_KEY`.

## Decision

1. **The agent links playit itself** when `MC_PUBLIC_ADDRESS` is empty and `PLAYIT=auto` (the default). It runs the claim flow, stores the secret in its state file, finds or creates a Minecraft Java tunnel named `lazybones-minecraft` to `127.0.0.1:25565`, and reports the address.
2. **The playit container is a sidecar of the Minecraft container.** It joins Minecraft's network namespace (`network_mode: container:craftctl-mc`), so the tunnel can target `127.0.0.1` however Docker assigns IPs. The agent starts it after Minecraft and stops it before Minecraft. A failing sidecar is logged and never blocks the server.
3. **The protocol gets an additive `tunnel` message** (`needs_claim`, `connecting`, `ready`, `error`), so protocol v1 stays. A `ready` address replaces `hello.joinAddress`.
4. **The claim link is shown only to admins**, in ephemeral `/setup status`. Whoever approves it attaches the agent to their own playit account and controls the address, so it never goes to a channel. The channel only gets "an admin needs to link playit" (once) and each new address (once).
5. **The secret never leaves the host.** The control plane sees only the link and the address.
6. **All playit HTTP calls sit behind one adapter** (`playit-api.adapter.ts`). Responses are validated with Zod in `playit-api.ts`.

## Consequences

- Setup on the customer's side shrinks to "approve this link" when tunnel creation works.
- The claim and tunnel endpoints aren't documented for third parties and could change. Fallbacks:
  - If tunnel creation is refused, `/setup status` explains how to add the tunnel by hand, and the agent adopts any Minecraft Java tunnel on its playit agent.
  - `PLAYIT=off` or a manual `MC_PUBLIC_ADDRESS` bypasses all of it.
- The address survives restarts: the tunnel and secret are reused, and only the sidecar container is recreated.
- A revoked secret (agent deleted in the playit dashboard) makes the agent ask for a new link.
