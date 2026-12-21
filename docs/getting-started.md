# Getting started: your own Minecraft server, controlled from Discord

Lazybones lets your Discord server start, stop and manage a Minecraft Java server. The Minecraft server runs on **a computer you own** (a gaming PC, laptop or home server) or a cloud server you rent. It shuts itself down when nobody is playing, and friends control it with slash commands like `/server start`.

It takes about 10 minutes:

1. Add the bot to your Discord server.
2. Run `/setup start` and paste one command on the computer that will run Minecraft.
3. Approve playit.gg so friends can join from anywhere.

The computer has to be on while people play. Plan on at least 4 GB of free memory for a few players.

## 1. Add the bot

Open the invite link and choose your Discord server. You need the **Manage Server** permission there.

> **[Add Lazybones to your Discord server](https://discord.com/oauth2/authorize?client_id=1489669960954548245&scope=bot+applications.commands&permissions=51200)**
>
> The bot asks for View Channels, Send Messages, Embed Links and Attach Files (permissions 51200) and nothing else.

## 2. Connect the Minecraft computer

1. In Discord, in the channel where the bot should post updates, run **`/setup start`** and accept the Minecraft EULA.
2. The bot replies (only you can see it) with a pairing code and one command for each system.
3. On the computer that will run Minecraft, paste the command:
   - **Windows:** open **PowerShell** (Start menu → type `PowerShell`) and paste the line that starts with `irm`.
   - **macOS or Linux:** open a terminal and paste the line that starts with `curl`.
4. Follow what it says:
   - If Docker isn't installed, it installs it. Windows asks for permission: click **Yes**.
   - Docker Desktop may show an agreement the first time: click **Accept**.
   - If Windows needs a **restart**, restart and sign in. Setup finishes by itself a few minutes later.
   - On macOS without Docker, it tells you to install [Docker Desktop](https://docs.docker.com/get-started/get-docker/) first. Then paste the command again.
5. In Discord, run **`/setup status`**. **Agent online** should be ✅.

Everything is saved in a `Lazybones` folder (`Documents\Lazybones` on Windows, `~/lazybones` on macOS and Linux). The code works once and expires after 60 minutes. If it expires, run `/setup start` again and use the new command.

### Setting it up by hand

Prefer to see every step? Install [Docker](https://docs.docker.com/get-started/get-docker/) (on Linux: `curl -fsSL https://get.docker.com | sh`), save the `compose.yaml` attached to the `/setup start` reply in a new folder, and run this in that folder:

```bash
docker compose up -d
```

## 3. Let friends join from anywhere

Your server needs an address that works outside your home. Lazybones gets one from [playit.gg](https://playit.gg) for free, without touching your router:

1. Shortly after the computer connects, the bot posts **"an admin needs to link playit.gg"** in your channel.
2. Run **`/setup status`**. Click **Link playit.gg** (only you can see it), sign in or create a free playit account, and click **Approve**.
3. Within a minute the bot posts the address, like `something.joinmc.link`.

Only share that link with people you trust: whoever approves it owns the address.

Already have an address (your own playit tunnel, port forwarding, a domain)? Open `compose.yaml` in a text editor, put it on the `MC_PUBLIC_ADDRESS` line, save, and run `docker compose up -d` again in the folder. That turns the automatic playit setup off.

## 4. Play

- Add players: `/players whitelist add <Minecraft name>`
- Start: `/server start`. The first start downloads Minecraft and takes a few minutes. The bot posts the address when it's ready.
- Friends join in **Minecraft Java → Multiplayer → Add Server** with that address.
- When everyone leaves, the server saves, backs up and stops by itself. Change the delay with `/settings idle-timeout`.

See `/help` for everything else, such as the version, server type, memory and who may start or stop the server (`/permissions`).

## Day to day

| Task                            | What to do                                                                                           |
| ------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Update the agent                | In the folder: `docker compose pull`, then `docker compose up -d`                                    |
| Move to another computer        | `/setup reset`, then follow step 2 on the new computer (copy the world first if you want to keep it) |
| See what the agent is doing     | In the folder: `docker compose logs -f agent`                                                        |
| Stop Lazybones on this computer | `/server stop`, then in the folder: `docker compose down`                                            |

## Troubleshooting

| Problem                                  | Fix                                                                                                                                          |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `docker` isn't recognised                | Docker Desktop isn't installed or isn't running. Start it, open a new terminal, and paste the command again.                                 |
| `/setup status` says Agent online ❌     | Run `docker compose logs agent` in the folder. "not paired yet" or "token was rejected" means run `/setup start` again and use the new file. |
| "The host is offline" in Discord         | The computer is off, asleep, or Docker isn't running. Start Docker, then `docker compose up -d` in the folder.                               |
| Discord shows `localhost` as the address | Run `/setup status` and approve the playit.gg link, or fill in `MC_PUBLIC_ADDRESS` in `compose.yaml` and run `docker compose up -d` again.   |
| Friends get "Connection refused"         | Is the server running (`/server status`)? Does `/setup status` show a ✅ playit address?                                                     |
| Friends get "You are not whitelisted"    | `/players whitelist add <name>`                                                                                                              |
