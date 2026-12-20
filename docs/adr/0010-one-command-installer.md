# 10. One-command installer for the customer's computer

- **Status:** Accepted
- **Date:** 2026-12-21

## Context

Pairing a home computer meant installing Docker Desktop, creating a folder, saving `compose.yaml` there, opening a terminal in it and running `docker compose up -d`. Each step loses non-technical users. We keep Docker: the agent and the `itzg/minecraft-server` image already handle every loader and modpack, and a Docker-free native agent would mean rebuilding that.

## Decision

1. **`/setup start` shows one command per platform:**
   - Windows: `irm <url>/install/<code>.ps1 | iex`
   - macOS and Linux: `curl -fsSL <url>/install/<code>.sh | sh`

   It still attaches `compose.yaml` for setting up by hand.

2. **The control plane serves the scripts at `GET /install/<code>.(ps1|sh)`.**
   - They're rendered on the fly with the same `renderAgentCompose` output embedded.
   - The code is only checked for its shape (the pairing alphabet), never looked up. A malformed code gets 404, and requests are rate-limited per IP.
   - Responses are `no-store`. Values are quoted onto one line, so they can't end the embedded file early.
3. **The Windows script:**
   - Runs inside a script block, so nothing closes the user's window.
   - Installs Docker Desktop with `winget` (one admin prompt) and turns on Docker Desktop's start-at-sign-in setting.
   - Writes `Documents\Lazybones\compose.yaml` (UTF-8 without BOM).
   - Waits for the engine, then runs `docker compose up -d`.
   - When Docker needs a restart first, it registers a one-time `RunOnce` entry that runs `finish-setup.ps1` after the next sign-in.
4. **The sh script:**
   - Installs Docker with `get.docker.com` on Linux, falling back to `sudo docker` until the user is in the `docker` group.
   - On macOS it asks the user to install Docker Desktop first.
5. **Pairing codes now last 60 minutes instead of 15,** which covers a Docker install with a restart. Codes stay single-use and hashed, and `/pair` stays rate-limited.

## Consequences

- People paste a command that downloads and runs a script. That's normal for developer tools, but it asks for trust, so the scripts are short, commented, and readable at the same URL before running.
- The script is only as trustworthy as the control plane's HTTPS endpoint (Cloudflare Tunnel in production, ADR-0007).
- Code guessing gets a longer window. With 31⁸ possible codes and `/pair` limited to 10 attempts per minute per IP, the odds per hour stay negligible.
- Docker Desktop's first-run agreement and Windows restarts can't be automated away. The scripts say what to click.
