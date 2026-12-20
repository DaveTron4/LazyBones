# 8. Product name Lazybones; code keeps the working name craftctl

- **Status:** Accepted
- **Date:** 2026-12-20

## Context

The project ran under the working name `craftctl`. Before outsiders use it, it needs a public name and a domain for the bot's public address ([ADR-0007](0007-public-control-plane-cloudflare-tunnel.md)). The name must not use Mojang or Discord trademarks ("Minecraft", "Mine", "Craft", "Discord") or the name of an existing Minecraft host.

The working name is baked into identifiers that running installations depend on: GHCR image names, compose project names, Docker volume and container names (`craftctl-agent_mc-data`, `craftctl-mc`), the `dev.craftctl.managed` label, the Postgres user and database, and the `@craftctl/*` workspace packages. Renaming any of these breaks existing hosts (lost world volumes, images that no longer update) for no benefit to users.

## Decision

1. **The product is called Lazybones.** The name says the main benefit: the server sleeps when nobody plays. The domain is `lazybonesbot.com`, and the bot's public address is `https://api.lazybonesbot.com`, which leaves the bare domain free for a website.
2. **Everything people see uses Lazybones:** the Discord app and bot name (set in the Developer Portal), bot replies such as `/help`, the `compose.yaml` that `/setup start` hands out, and the docs.
3. **Internal identifiers keep `craftctl`:** packages, images, compose projects, volumes, containers, labels, database names and environment variables such as `CRAFTCTL_TAG`.

## Consequences

- No migration for existing hosts; the rename ships as a normal update.
- People who read the downloaded `compose.yaml` see `craftctl-agent` as the image and project name. This is acceptable for a beta. If it matters later, new images can be published under a new name alongside the old ones, with a documented migration for volumes.
- The domain is bought at a registrar and its DNS runs on Cloudflare, so the tunnel can create its own records.
