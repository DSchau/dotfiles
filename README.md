# Dustin's dotfiles (fork of mathias')

![Screenshot of my shell prompt](https://i.imgur.com/xEPOKcF.png)

## Installation

_Note: this is a fork of [mathiasbyrnes/dotfiles](https://github.com/mathiasbynens/dotfiles). Check out the original for the latest and greatest._

**Warning:** If you want to give these dotfiles a try, you should first fork this repository, review the code, and remove things you don’t want or need. Don’t blindly use my settings unless you know what that entails. Use at your own risk!

1. Clone: `git clone https://github.com/DSchau/dotfiles.git`
1. `./init/init.sh`: creates `~/Projects/{Personal,Work,Scripts}`, copies scripts and Ghostty config, creates an SSH key and `~/.ssh/config`, and installs oh-my-zsh, nvm and bun
1. `./bootstrap.sh`: copies the dotfiles (`.zshrc`, `.bash_profile`, `.aliases`, …) into `~`, copies Claude Code commands to `~/.claude/commands`, installs nvm and node (if missing), sets up [pi](#pi) and syncs [Zed](#zed)
1. `./brew.sh`: installs Homebrew, CLI tools and apps (casks)
1. `./init/mas.sh`: installs the Mac App Store apps listed in `init/mas_apps.txt` (sign in to the App Store first)
1. `./.macos`: sets macOS defaults
1. Optional: `./git.sh` clones the repos in `git_repos.txt` into `~/Projects/{Personal,Work/<Org>}`

`./init/doctor.sh` lists missing brew casks / App Store apps and checks global dependencies.

To update, from this repo: `source bootstrap.sh` (use `set -- -f; source bootstrap.sh` to skip the prompt).

### pi

`bootstrap.sh` installs [pi](https://pi.dev) if it's missing (to `~/.pi/agent`, added to `$PATH` in `.bash_profile`). It then merges `pi/settings.json` into `~/.pi/agent/settings.json` and installs the packages listed there (e.g. [`pi-open-tui`](https://pi.dev/packages/pi-open-tui)). The repo's `packages` list replaces your local one.

#### Memory

[`pi-memory`](https://pi.dev/packages?name=pi-memory) gives pi memory that carries across sessions. It's stored as markdown in `~/.pi/agent/memory/`, which is **not** committed because it's personal.

- `pi/AGENTS.md` → `~/.pi/agent/AGENTS.md`: tells the agent to save preferences, decisions, lessons and deferred work without being asked to "remember"
- `pi/prompts/memory-promote.md` → `/memory-promote [days]`: moves durable facts from recent daily logs into `MEMORY.md` and prunes stale entries. Run it about once a week
- `bootstrap.sh` installs [`qmd`](https://github.com/tobi/qmd) globally so `memory_search` works (keyword search immediately; semantic search after the first embed downloads its model)
- `.exports` sets `PI_CACHE_RETENTION=long`, sends exit summaries to Haiku instead of Opus (with a 30s timeout instead of 10s), and also writes summaries on `/new`, `/resume`, `/fork` and `/reload`
- `pi/patches/pi-memory@0.4.2.patch` is a local patch, applied by `pi/patch-packages.sh` (which `bootstrap.sh` runs). It does two things:
  - Exit summaries become short index entries (Topic/Outcome/Files/Open) instead of long Decisions/Lessons write-ups
  - The summary is written by a detached background process, so Ctrl+D and `/quit` exit immediately. Set `PI_MEMORY_EXIT_SUMMARY_BACKGROUND=0` to go back to waiting. Worker errors go to `$TMPDIR/pi-memory-exit-summary.log`

  `pi update` reinstalls packages without the patch, so run `~/dotfiles/pi/patch-packages.sh` afterwards. pi-memory is pinned to 0.4.2 in `pi/settings.json` so the patch keeps applying. To upgrade, bump the pin, rebase the patch, and rename the patch file to match the new version
- `pi/extensions/stale-session-compact.ts` → `~/.pi/agent/extensions/`: if you send a prompt after 60+ minutes idle and the context is over 30k tokens, it first compacts the session with a cheap/fast model from the same provider as the active model (pi-memory already has the durable facts): local Glimmer (free), Anthropic Haiku, OpenAI GPT mini, or Google Gemini Flash-Lite, then sends your prompt. `/model` switches the pack and summarizer together; `PI_STALE_COMPACT_MODEL` overrides the summarizer. Tune with `PI_STALE_COMPACT_IDLE_MIN`, `PI_STALE_COMPACT_MIN_TOKENS`, `PI_STALE_COMPACT_MODEL`; disable with `PI_STALE_COMPACT=0`
- `showCacheMissNotices` in `pi/settings.json` shows prompt-cache misses, which are where tokens get wasted

#### Default model

The default is `claude-code/default` (same as `pi --model claude-code/default`), from the [`pi-claude-code`](https://github.com/earendil-works/pi-claude-code) package. It sends requests through the Claude Code CLI (`claude -p`, installed by `brew.sh`), so they use your Claude Pro/Max subscription instead of API credits. Log in once with `claude auth login`, then check it with `/claude-code-status` in pi.

#### Exa (web search)

`bootstrap.sh` merges `pi/mcp.json` into `~/.pi/agent/mcp.json` (preserving other servers like figma/notion). The Exa entry sends an `Authorization: Bearer` header resolved at runtime by pi's `!command` header support: macOS Keychain service `exa-api-key` first, falling back to `op read op://Personal/Exa/credential`. The key is never committed. Without a key the server still connects, but only with `web_search_exa`/`web_fetch_exa`; a key also unlocks `agent_run`. To add it on a Mac: create a key at [exa.ai](https://exa.ai), save it in the 1Password Personal vault as `Exa`, then `security add-generic-password -a "$USER" -s exa-api-key -U -w` and paste it, then `source bootstrap.sh` and `pi mcp list`.

`default` is whatever Claude Code currently recommends. It's **Opus 5.5 with 1M context** (`claude-opus-5-5[1m]`, Claude Code 2.1.311, November 2026). Thinking defaults to `medium`. Run `pi --list-models | grep claude-code` to see what it resolves to now. To pin a specific model, use its ID instead, e.g. `pi --model claude-code/claude-opus-5-5`.

#### OpenRouter

OpenRouter models are still enabled (`/model` or `pi --model openrouter/anthropic/claude-opus-5.5`). The API key is **not** committed. `bootstrap.sh` merges `pi/auth.json` into `~/.pi/agent/auth.json`. That entry tells pi to read the key from the macOS Keychain (service `openrouter-api-key`) the first time it needs it, and to fall back to `op read op://Personal/OpenRouter/credential` if the Keychain doesn't have it. pi keeps the key in memory only, so it's never written to a file or exported to your shell, where the agent's own commands could read it with `env`.

The Keychain comes first because the 1Password CLI has to be approved separately in each terminal, and pi hides the lookup's errors. A new tab then shows "No models available" with no explanation. To copy the key into the Keychain once on each Mac, run `security add-generic-password -a "$USER" -s openrouter-api-key -U -w` and paste the key from the `OpenRouter` item in your 1Password Personal vault. Create the key at [openrouter.ai/keys](https://openrouter.ai/keys) with a credit limit.

### Zed

`init/Zed` is the source of truth. `bootstrap.sh` overwrites `~/.config/zed/settings.json` and `keymap.json`. Extensions are installed by Zed itself from `auto_install_extensions`. It also links the `zed` CLI into `~/.local/bin`.

- Dracula Pro is paid and not committed: `bootstrap.sh` copies the Zed theme from iCloud if it's there
- The editor font (Fira Code) is installed by `brew.sh`

### Camera ingest (`scripts/`)

Copies photos and videos from the camera's SD card (`/Volumes/Videos`) to the NAS through the HTPC, then starts the HTPC's `photo-backup` (R2 + Google Photos). The full flow is in [htpc-knowledge PHOTOS.md](https://github.com/DSchau/htpc-knowledge/blob/main/PHOTOS.md).

- `media` (`scripts/media.sh`): runs `videos.sh` and `pictures.sh`, then starts `photo-backup` on the HTPC only if both succeeded. Logs to `~/logs/media.log`. It refuses to run off the home network (`ALLOW_REMOTE=1` overrides)
- `media status`: the last `photo-backup` run. Card files are deleted once they're on the NAS (`REMOVE_FROM_CARD=0` keeps them; then reformat once all four jobs end with `exit 0`)
- `media-on-mount.sh`: runs `media` automatically when the camera (USB-C, Mass Storage mode) or its SD card mounts. `bootstrap.sh` installs it as the LaunchAgent `com.dschau.media-on-mount` (`StartOnMount`); once per mount, only for volumes with `DCIM/` or `PRIVATE/M4ROOT/`, and not while `media` is already running. Notifications say when the card is seen, and when the copy finishes or fails (a failed run is retried by plugging it in again); output goes to `~/logs/media-on-mount.log`. The first run may ask to let `bash` access removable volumes. Off: `launchctl bootout gui/$(id -u)/com.dschau.media-on-mount`
- `pictures.sh`: copies the originals first, then converts only the files rsync sent: one `exiftool` call for the years, `sips` in parallel
- `drop.sh`: `~/Movies/Drop/*.mov` → `~/Movies/Home/*.mp4`, remuxed when possible, otherwise re-encoded with VideoToolbox HEVC

### Local overrides

- `~/.path`: sourced first; use it to extend `$PATH`, e.g. `export PATH="/usr/local/bin:$PATH"`
- `~/.extra`: extra settings (git name/email); tracked and copied by `bootstrap.sh`

## Feedback

Suggestions/improvements [welcome](https://github.com/mathiasbynens/dotfiles/issues)!

If specific to this repository, feel free to use [these issues](https://github.com/dschau/dotfiles/issues).

## Author

Original author

| [![twitter/mathias](http://gravatar.com/avatar/24e08a9ea84deb17ae121074d0f17125?s=70)](http://twitter.com/mathias "Follow @mathias on Twitter") |
|---|
| [Mathias Bynens](https://mathiasbynens.be/) |

## Thanks to…

* @ptb and [his _macOS Setup_ repository](https://github.com/ptb/mac-setup)
* [Ben Alman](http://benalman.com/) and his [dotfiles repository](https://github.com/cowboy/dotfiles)
* [Cătălin Mariș](https://github.com/alrra) and his [dotfiles repository](https://github.com/alrra/dotfiles)
* [Gianni Chiappetta](https://butt.zone/) for sharing his [amazing collection of dotfiles](https://github.com/gf3/dotfiles)
* [Jan Moesen](http://jan.moesen.nu/) and his [ancient `.bash_profile`](https://gist.github.com/1156154) + [shiny _tilde_ repository](https://github.com/janmoesen/tilde)
* Lauri ‘Lri’ Ranta for sharing [loads of hidden preferences](https://web.archive.org/web/20161104144204/http://osxnotes.net/defaults.html)
* [Matijs Brinkhuis](https://matijs.brinkhu.is/) and his [dotfiles repository](https://github.com/matijs/dotfiles)
* [Nicolas Gallagher](http://nicolasgallagher.com/) and his [dotfiles repository](https://github.com/necolas/dotfiles)
* [Sindre Sorhus](https://sindresorhus.com/)
* [Tom Ryder](https://sanctum.geek.nz/) and his [dotfiles repository](https://sanctum.geek.nz/cgit/dotfiles.git/about)
* [Kevin Suttle](http://kevinsuttle.com/) and his [dotfiles repository](https://github.com/kevinSuttle/dotfiles) and [macOS-Defaults project](https://github.com/kevinSuttle/macOS-Defaults), which aims to provide better documentation for [`~/.macos`](https://mths.be/macos)
* [Haralan Dobrev](https://hkdobrev.com/)
* Anyone who [contributed a patch](https://github.com/mathiasbynens/dotfiles/contributors) or [made a helpful suggestion](https://github.com/mathiasbynens/dotfiles/issues)
