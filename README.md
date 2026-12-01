# Quip Dial

A comedy party game for 3 to 8 players. Write punchlines on your phone, vote for your favorites, and watch the results on the TV.

## Quick start

Install Node.js 22 or newer. Run these commands on the computer you'll use to host:

```bash
git clone https://github.com/dr-baker/quip-dial.git
cd quip-dial
./play.sh
```

The host screen opens at `http://localhost:3456/host`. Put it on the TV, then have everyone scan the lobby QR code with their phone. Phones on the same Wi-Fi can join in a browser without installing anything.

On Windows, or to start without the shell script, run:

```bash
npm ci
npm run play
```

## Put the game on a TV

- **AirPlay.** On a Mac, open Control Center, choose Screen Mirroring, and select your TV.
- **Chromecast or Google TV.** Use Chrome's Cast menu to cast the host tab.
- **HDMI.** Move the browser window onto the TV and press `F` for fullscreen.

For friends outside your Wi-Fi network, choose **Enable Public Link** in TV setup or start with `./play.sh --tunnel`. This uses OpenSSH and localhost.run to create a temporary HTTPS join link.

## How to play

In the first two rounds, everyone answers two prompts. The TV shows two answers per prompt, and everyone who didn't write either answer votes. An answer that sweeps the vote can earn bonus points.

Pick the last round in the lobby. In **Ranked Finale**, everyone answers the same prompt and ranks their favorites with medals. In **Three-Line Duel**, players write three-part answers and vote head-to-head.

The lobby includes the **House Pack**, **Reddit Community Pack**, **Extended: Neon**, and **Extended: Sol**, with 260 prompts total. You can enable packs individually or use the PG-13 filter.

The Reddit Community Pack adapts u/Acallaris's prompt previews and adds finale prompts and backup answers. [Original r/northernlion post](https://www.reddit.com/r/northernlion/comments/duhk4u/)

## Development checks

```bash
npm run check
npm run build
```
