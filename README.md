# Deltacord for PC

Deltacord is a Discord desktop client mod, built on [Equicord](https://github.com/Equicord/Equicord) (itself a fork of [Vencord](https://github.com/Vendicated/Vencord)). It is the PC counterpart of the Deltacord Android mod, and it plays the same startup animation while Discord loads: DEL, then TA, then CORD, glowing in on black.

## Download

**[Download DeltacordInstaller.exe](https://github.com/Narehatechi/deltacord-pc/releases/download/latest/DeltacordInstaller.exe)** (Windows) · Linux: see below

1. Double-click `DeltacordInstaller.exe`. If Windows says it protected your PC, click **More info**, then **Run anyway** (the installer isn't code-signed yet).
2. Press Enter. It closes Discord, installs Deltacord and opens Discord again.

That's it. Deltacord keeps itself up to date. To remove it, run the installer again, type `U` and press Enter.

**Linux:** open a terminal and run

```sh
curl -fsSL https://github.com/Narehatechi/deltacord-pc/releases/download/latest/install-linux.sh | sh
```

Press Enter, and type your password if it asks (it needs it when Discord is installed in `/opt` or `/usr`). Run it as yourself, not with `sudo`. It works with the deb, rpm, tar, AUR and Flatpak versions of Discord, on x64 and ARM. You can also download [DeltacordInstaller-linux](https://github.com/Narehatechi/deltacord-pc/releases/download/latest/DeltacordInstaller-linux) yourself, `chmod +x` it and run it. Run it again to update or uninstall. On Linux, Deltacord keeps its files in `~/.config/Deltacord`. The Jukebox plays for you on Linux too, but sending it into calls needs VB-CABLE, which is Windows-only for now.

It keeps all of Equicord's plugins and settings. Deltacord stores its own data in a `Deltacord` folder next to Discord's, so it won't touch an existing Equicord setup.

## Startup animation

- White Determination Mono on black. The three parts glow in one after the other, the whole word pulses, then breathes.
- "by Narehatechi" spins in near the bottom edge and wobbles.
- A progress bar under the word fills as Deltacord and Discord start, with the current step written underneath.
- It can't be skipped. It fades away once Discord has drawn its first screen (logged in, or the login screen), or after 28 seconds at most.
- Turn it off in Deltacord Settings with "Show the startup animation". The change applies after a restart.

The animation lives in `src/splash`. `splashProgress(progress, text)` moves the bar and `splashReadyWhen(check)` says when Discord is ready; both are called from `src/Vencord.ts`.

## Coming from Narecord

On first launch, if Deltacord has no settings yet and a `Narecord` folder sits next to Deltacord's data folder, it copies your settings (including which plugins are on), QuickCSS, themes and message logs over. Nothing in the Narecord folder is changed or deleted. Narecord's own plugins (Abyss, Hideout, Incinerator, NareMotion, NareNotes, NarehateBadge, Narelogs, Nnaa and narePerf) are built into Deltacord from `src/userplugins`.

## Deltacord plugins

Deltacord's own plugins live in `src/deltacordplugins`:

- **Deltavoice** makes new messages type themselves out letter by letter like Deltarune's dialogue, the same as on Android: a text sound for each letter (Deltacord's blip, your own sound, or a mix), pitch wobble, "* " before each message and a flash as each one starts. Everyone starts with no voice: give someone one (a sound and/or a pitch) by right-clicking them or with `/voice`, or use your text sound for everyone in Deltavoice's settings. `/voices` lists them, and `/deltavoice` opens your sounds and everyone's voices.
- **DeltaText** adds `/star` and `/dialogue` to write messages as game dialogue, and can star every message you send.
- **SavePoint** adds "Save Point" to the message menu; `/savepoint` lists your saves with jump links.
- **ActMenu** adds `/act` to check, spare, fight or hug someone like a Deltarune battle.
- **TensionBar** puts a TP gauge in the chat bar that fills as your message nears the length limit.
- **DeltacordTheme** is on by default: Deltacord's look (black, white and Dark World purple) in the Determination Mono font. You can switch to orange, crimson or a color of your own, keep Discord's colors, or turn the font off in its settings.
- **DeltaruneMenus** is on by default: every right-click menu becomes a Deltarune menu, a black box with a white border, the pixel font, and the SOUL beside the entry you're on.
- **BattleBox** makes Discord look like a Deltarune battle box: square corners, black boxes with white borders, and menus that light up in your accent color.
- **Jukebox** plays music and sound effects into voice calls, like on Deltacord for Android: a button next to the soundboard (or Ctrl+Alt+J) opens it. Songs with repeat and shuffle, an effects pad, your voice mixed in, and fun effects like 8-bit, robot, echo and chipmunk. For others to hear it, install the free [VB-CABLE](https://vb-audio.com/Cable/) once; Deltacord switches Discord's mic to it while the Jukebox plays and puts your real mic back afterwards. Your voice can go backwards (whole sentences or short chunks), and "Hear my mic" (Ctrl+Alt+M) lets you hear yourself the way the call does.
- **Gaster** turns Gaster's hand symbols (Wingdings) into a language: Gaster mode (the hand by the chat box, or Ctrl+Alt+G) writes everything you send in symbols, and messages written in symbols are translated underneath. `/gaster` sends one message in symbols and `/ungaster` reads some for you alone.
- **Keywords** boxes KEYWORDS like in Deltarune: words you write in capitals, or that are on your list, go out in a little box (`I am sorry` is sent as I am `SORRY`). Toggle it with the box by the chat box or Ctrl+Alt+K; `/keyword`, `/unkeyword` and `/keywords` edit the list.
- **PartyHUD** is Deltacord's own in-game overlay, and it takes over from Discord's while it's on (Discord's is switched off, and back on after). Over any game in windowed or borderless mode (Roblox too), it shows everyone in your call as a small list in the corner with bars that fill as they talk, "* Tulip joins the party!" lines, DMs and mentions popping up (and always your call's chat, even on Do Not Disturb), a call menu on Shift+` (mute, deafen, the Jukebox, chat, leave), and your call's chat to read and reply to. `/partyhud-edit` changes everything about how it looks, with a live preview and ready-made looks; `/partyhud-menu`, `/partyhud-chat` and `/partyhud-size` do the rest.
- **LetThrough** lets the people you pick reach you on Do Not Disturb: right-click someone and pick "Let through Do Not Disturb", and their messages still show as a Deltarune text box (in Discord and over your game), a system notification and a sound. It can also let through every DM or every mention. `/letthrough` shows who's on the list.
- **DeltacordProfiles** saves your whole profile (name, avatar, banner, bio, pronouns, colors, decoration, effect, status and server tag) and switches between saved ones from the top bar, your account menu, `/profile` or Ctrl+Alt+P. Saved profiles also show in Discord's own profile settings, and can be exported and imported.
- **Deltalogger** keeps deleted messages, every edit, ghost pings, reactions people take back, old usernames, display names, nicknames and avatars, and who left your servers, group DMs or friends list, even after a restart. It reads Discord's own copy of a message just before it's deleted, so it catches messages it never saw arrive. Deleted messages stay in the chat in a Deltarune text box ("* This message was erased."), and their pictures open in Discord's viewer like normal. Edits and taken-back reactions show under their message. Right-click a message for its whole history; the button in a channel's top bar shows what happened there; Ctrl+Alt+L, the top bar or `/deltalogger` opens the full log, with search and filters by kind, person, server, channel and date.
- **DeltacordPacks** saves your plugins, their settings, QuickCSS and theme links as one `.deltapack` file to share or back up, and loads other people's.

## Syncing with Equicord

Deltacord follows upstream Equicord so it keeps working when Discord changes. After merging a new Equicord, run `python3 scripts/rebrand.py`: it renames Equicord to Deltacord in the text you see (settings, menus, messages, logs) and leaves code names, links, credits and Equicord's own badges alone.

## Building

You need Node.js and [pnpm](https://pnpm.io).

```sh
pnpm install --frozen-lockfile
pnpm build
```

Output goes to `dist/desktop`.

## Installing a local build

The installer in `installer/` (Go) downloads the latest release and patches Discord with Equicord's installer in dev-install mode, pointed at Deltacord's `desktop.asar`. To try a build of your own instead, run `pnpm inject` after building, and `pnpm uninject` to remove it.

Every push to `main` builds Deltacord and publishes it to the `latest` release, which is also where the in-app updater looks for new versions.

## Credits and license

Deltacord is free software under the GNU General Public License v3.0 or later, the same as Equicord and Vencord. See `LICENSE`.

- [Equicord](https://github.com/Equicord/Equicord) and [Vencord](https://github.com/Vendicated/Vencord), and their contributors, wrote almost all of the code here.
- The startup font is Determination Mono Web by Abacadaba, included unmodified under CC BY-NC-ND (see `src/splash/DeterminationMono-LICENSE.txt`). Deltacord is free and non-commercial.
- Deltacord is not affiliated with Discord, Equicord or Vencord. Using client mods is against Discord's Terms of Service, so use it at your own risk.
