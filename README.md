<p align="center">
  <img src="media/banner.png" alt="Lookout: a lighthouse whose beam sweeps over coding sessions floating on a dark sea" width="100%">
</p>

<p align="center">
  <a href="https://marketplace.visualstudio.com/items?itemName=nimrod-teich.lookout"><img src="https://badgen.net/vs-marketplace/v/nimrod-teich.lookout?label=Marketplace&color=FFB000&labelColor=0A2436&cache=300" alt="Version on the Visual Studio Marketplace"></a>
  <a href="https://open-vsx.org/extension/nimrod-teich/lookout"><img src="https://img.shields.io/open-vsx/v/nimrod-teich/lookout?style=flat-square&labelColor=0A2436&color=FFB000&label=Open%20VSX&cacheSeconds=300" alt="Version on Open VSX"></a>
  <img src="https://img.shields.io/badge/VS%20Code-1.94%2B-17607F?style=flat-square&labelColor=0A2436" alt="VS Code 1.94 or newer">
  <img src="https://img.shields.io/badge/works%20with-Claude%20Code%20%7C%20Codex%20%7C%20Copilot%20%7C%20opencode%20%7C%20Antigravity%20%7C%20Hermes-17607F?style=flat-square&labelColor=0A2436" alt="Works with Claude Code, Codex, Copilot, opencode, Antigravity and Hermes">
  <img src="https://img.shields.io/badge/runs%20on-Linux%20%7C%20macOS%20%7C%20Windows%20%7C%20WSL%20%7C%20remotes-17607F?style=flat-square&labelColor=0A2436" alt="Runs on Linux, macOS, Windows, WSL and remote hosts">
  <img src="https://img.shields.io/badge/telemetry-none-17607F?style=flat-square&labelColor=0A2436" alt="No telemetry">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-17607F?style=flat-square&labelColor=0A2436" alt="MIT license"></a>
</p>

<p align="center"><b>Every AI coding agent session at a glance: what is working, what needs you, and where.</b><br>Works with Claude Code, Codex and Copilot CLI.</p>

<p align="center">
  <a href="#what-it-does">What it does</a> &nbsp;|&nbsp;
  <a href="#supported-agents">Supported agents</a> &nbsp;|&nbsp;
  <a href="#install">Install</a> &nbsp;|&nbsp;
  <a href="#commands">Commands</a> &nbsp;|&nbsp;
  <a href="#documentation">Documentation</a>
</p>

<p align="center">
  <img src="media/readme/window.png" width="100%" alt="VS Code with the Lookout board in the side bar: the harbour with one boat per session, the legend, the search box with its Group by, Sort by and Notes chips, each agent's usage limits, and the cards: a starred earlier session with its newest note and +2 for two more, one Claude session waiting on a permission to write a file, and a finished Claude session whose clock chip says its scheduled check runs at 09:43 tomorrow; the terminal below shows the prompt it waits on">
</p>

Running several AI coding agents at once means clicking through tabs and terminals to find out which one finished and which one is stuck on a question. Lookout keeps that answer on one board in the side bar, takes you to the right tab or terminal with one keystroke, and finds any conversation, running or not, by a word you remember from it. Claude Code in its VS Code panel or a terminal, Codex in its extension's panel, VS Code's Chat or a terminal, Copilot in VS Code's Chat or a terminal: one board, one jump key, one search, each agent with its own colour and boat once more than one is on the board. It reads only what the agents already write on disk.

## What it does

- **Board.** The Lookout view in the activity bar. At the top, the harbour: a night scene where every session is a boat, placed by its state and by how long it has been there. Below, one card per session, grouped into Needs you, Finished, Working and Idle, or by project, branch, model, agent, account or window; a click on a group's heading folds it, and in your own order a drag puts a card where you want it in its group.
- **Cards.** Each card shows the session's title, its time in state, what it asks you when it waits (the permission with its command or file, the question with its answers, the plan to approve), its tool calls per minute, how full its context window is, its tokens and their price, its project, worktree and git branch, where it runs, its model with the reasoning effort of its last reply, and, when a Claude Code session has scheduled a task for itself (a wakeup, or a cron job of its own), a clock chip with the time of the next one. An eye marks the session you are in, and a grey one the others in front while you are elsewhere. A click jumps to the session; a click on its title renames it.
- **Jump.** `Ctrl+Alt+J` lists the sessions, the ones that need you first, and brings the chosen one's tab or terminal to the front, in this VS Code window or in another on the same machine. `Ctrl+Alt+Shift+J` goes straight to the session that has waited longest.
- **Answer.** A Claude Code session in a terminal of this window that waits on a permission or a question is answered from its card: **Yes** or **No** when the card shows all the call would do (a whole command, an address, a file to read; not a file to write or edit, whose content the card leaves out), or one of a single question's options. Lookout reads the session again first and types the answer's key into its terminal only while it still shows that prompt, without bringing the terminal forward. A session in this window's Claude Code panel is answered the same way once you turn it on: the panel takes no keys from outside, so the first click asks to add a Claude Code hook for it. Anything else waits for a jump.
- **Notify.** A notification with a Jump button when a session starts to wait for you, saying why, and optionally when one finishes. While VS Code is not in front, the same notification shows on your desktop, with a sound if you want one.
- **Search.** A box above the cards looks through every conversation, live and earlier, for the words you remember, with `since:`, `before:`, `project:`, `branch:` and `file:` to narrow it. A search page gives the matches room to read, and a conversation tab shows any session whole, scrolled to the match. The search survives the agents' purge: Lookout keeps what was said in a database of its own, so a session whose transcript the agent deleted stays under Purged, readable and searchable, and a word matches at a word's start.
- **Earlier, favourites and archive.** Under the live sessions, the ones that are not running, of this window's folders or of every project on the machine, 20 to a page; a click resumes one. A star keeps a session at the top of the board; an archive button puts one away, and a running session you are done with can be parked, out of the way until it works again.
- **Notes.** Notes on any session, running or not, like comments: as many as you like, each with its time, to remember it by: why it is starred, what it holds, what is still to do. They open as a thread in a tab of their own from the card; the newest shows on the card with a count, the search finds them, and a **Notes** chip beside the search box shows only the sessions with notes.
- **Worktrees.** `Lookout: Clean Up Worktrees` checks every git worktree of your repositories, wherever it lives, and says what removing each would lose. The ones whose change is already on the default branch, a squash merge included, or whose every commit is on a remote, and which hold only files a tool builds again, are ticked; one with commits on no remote, an ignored `.env` or a commit from the last day waits for you to look; one a session, window or process uses, or with changes, is kept. It removes what you tick with git (2.17 or newer, VS Code's `git.path` when set), says how much room came back, and can put each back for two weeks.
- **Back up and restore.** `Lookout: Back Up…` writes one encrypted file with everything Lookout keeps and the conversations it reads: Claude Code's transcripts with their subagents and tool outputs, the history, notes, stars, archive, parked sessions, the board's order and the Claude tabs open in every window. Each part can be left out, transcripts cut by age or repository, the size shown as you choose. `Lookout: Restore from Backup…` puts it all back on another machine, under the folders Claude Code expects there, finding a repository you moved or renamed by its git remote, merging with what is there and losing nothing, and each window offers to reopen its tabs. Stars, archive, parked sessions and notes also follow you through VS Code's Settings Sync, where it is on and Lookout is installed in VS Code itself; `lookout.settingsSync.enabled` turns that off. A starred or noted session whose conversation is on another machine shows under **On other machines**, with the machine's name, and a click on it offers the restore that brings it. `Lookout: Settings Sync Status` says what this machine syncs, when another machine's copy last arrived and from which, and what the size limit leaves out.
- **Usage.** Every limit of the account, named as the agent's own panel names it, and Claude's usage credits while extra usage is on, on the board and in the status bar: the 5-hour window as a coloured bar with the time to its reset (the weekly limit on an account without a 5-hour one, a verified Ultra account). Lookout says so once per window when the 5-hour window reaches 70% and 90%, and a week 90%, the all-models one or a model's own such as Fable's. Several Claude accounts, each in a config directory of its own or switched in one, each get their own usage and their name on their cards: see [Several Claude accounts](docs/accounts.md).
- **No setup.** Lookout reads the state the agents already record on disk. It reads no credentials. The one thing that leaves the machine is what VS Code's Settings Sync carries when you use it: your stars, lists and notes, with the titles of the starred and noted sessions and the name of the machine each is on (`lookout.settingsSync.enabled` turns that off). It installs no hooks unless you turn on answering the Claude Code panel's prompts from the cards, which adds one `PermissionRequest` hook to Claude Code's user settings file, with a copy of the file as it was beside it, and takes it out again when you turn it off. Besides the answers you click on a card, which it types into the session's own terminal or hands to that hook, the other thing it writes for an agent is Claude Code's transcript retention, when `lookout.retention.days` asks for it: Claude Code deletes transcripts after 30 days by default, and the setting has Lookout keep `cleanupPeriodDays` in Claude Code's user settings file at the number you choose, every other key kept and a copy of the file as it was beside it.

[What Lookout shows](docs/features.md) describes each of these in full, and the session states.

## Supported agents

| Agent | Live sessions | Jump to terminal | Jump to tab | Rename | Resume | Search | Usage | Answer |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| [Claude Code](https://claude.com/claude-code) | ✓ in the VS Code panel and in terminals | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ in terminals |
| [Codex](https://github.com/openai/codex) | ✓ the Codex extension's panel, VS Code's Chat (its **Codex** sessions), the `codex` program in terminals, and `codex exec` runs | ✓ | ✓ | — | ✓ in the panel, VS Code's Chat or a terminal | ✓ | ✓ | — |
| Copilot ([CLI](https://github.com/github/copilot-cli), and VS Code's Chat) | ✓ VS Code's Chat (its **Copilot**, **Copilot CLI** and **Local** sessions), and the `copilot` program in terminals | ✓ | ✓ | — | ✓ in VS Code's Chat or a terminal | ✓ | — | — |
| [opencode](https://opencode.ai) | ✓ the `opencode` program in a terminal, and the sessions its background service writes | ✓ | — | — | ✓ in a terminal | — | — | — |
| [Antigravity](https://antigravity.google) | ✓ the Antigravity IDE's conversations, with the run status it records | — | ✓ opens the app | — | ✓ with `agy --conversation` | — | — | — |
| [Hermes Agent](https://github.com/NousResearch/hermes-agent) | ✓ Hermes's desktop, gateway and subagent sessions; cron runs are left out | — | ✓ opens the app | — | ✓ with `hermes --resume` | — | — | — |

Each agent has its own colour and boat once more than one is on the board. Where an agent lacks an action, Lookout leaves it out rather than offering one that fails. [Supported agents](docs/agents.md) says what each column means, where each agent runs (its panel, VS Code's Chat, a terminal, a script, the desktop app, the cloud) and what a click does there, and what applies to some agents only.

## Install

Install from the Visual Studio Marketplace, or from Open VSX, the registry that Cursor, Kiro, Antigravity, VSCodium and other VS Code forks read:

| Where | How |
| --- | --- |
| VS Code | The [Marketplace listing](https://marketplace.visualstudio.com/items?itemName=nimrod-teich.lookout), or `ext install nimrod-teich.lookout` in the Quick Open box (`Ctrl+P`) |
| Cursor | `cursor --install-extension nimrod-teich.lookout`, or search the Extensions view for Lookout |
| Kiro, Antigravity, VSCodium and other forks | The [Open VSX listing](https://open-vsx.org/extension/nimrod-teich/lookout), or search the Extensions view for Lookout |
| Any of them, by hand | Download `lookout-<version>.vsix` from the [Releases page](https://github.com/nimrod-teich/lookout/releases), then `code --install-extension lookout-<version>.vsix` |

Or build it from source:

```bash
git clone https://github.com/nimrod-teich/lookout.git
cd lookout
npm install
npm run package
code --install-extension lookout-*.vsix
```

Updating an installed copy restarts the extension host, which ends the agent sessions that window hosts. Update when they are idle.

### Requirements

- VS Code 1.94 or newer.
- The extension runs where the agent runs: Linux, macOS or Windows, including WSL and remote hosts (SSH, containers), since it lives on the remote side there.
- A recent version of a [supported agent](#supported-agents).

On SSH and container remotes Lookout runs on the remote machine, where none of your desktop is, so desktop notifications are off there; the notification inside the VS Code window still comes. Under WSL they reach the Windows desktop.

## Commands

| Command | Key | What it does |
| --- | --- | --- |
| `Lookout: Jump to Session` | `Ctrl+Alt+J` | Lists the sessions and brings the chosen one's tab or terminal to the front. |
| `Lookout: Jump to Next Session That Needs You` | `Ctrl+Alt+Shift+J` | Jumps to the session that has waited longest for you, then to the finished ones. Each press moves to the next. |
| `Lookout: Mark All Sessions as Seen` | | Clears every "finished" mark. |
| `Lookout: Show Sessions` | | Opens the board. Clicking the status bar item runs it too. |
| `Lookout: Refresh Usage` | | Has Claude Code fetch the account's usage again. |
| `Lookout: Search All Sessions` | | Opens the search page: every conversation's matches in an editor tab. |
| `Lookout: Show Session Notes` | | Opens the search page on every session with a note. |
| `Lookout: Back Up…` | | Opens the page that writes a backup file: transcripts, history, notes, stars, open tabs. |
| `Lookout: Restore from Backup…` | | Reads a backup file and puts what it holds back on this machine. |
| `Lookout: Reopen Tabs from Backup…` | | Lists the Claude tabs a restore has yet to reopen. |
| `Lookout: Settings Sync Status` | | Says what this machine syncs, when another machine's copy last arrived and from which, and which starred and noted sessions are on other machines. |

Every setting, with its default, is in [Settings](docs/settings.md).

## Documentation

| Page | What it covers |
| --- | --- |
| [What Lookout shows](docs/features.md) | Every part of the board, the search, the usage, the status bar, jump and notifications, and the session states. |
| [Supported agents](docs/agents.md) | What the table above means, where each agent runs and what a click does there, and the limitations that apply to some agents only. |
| [Several Claude accounts](docs/accounts.md) | Setting up a config directory per account, or naming accounts switched in one, and what the board shows of each. |
| [Settings](docs/settings.md) | Every `lookout.*` setting with its default. |
| [How it works](docs/how-it-works.md) | Which processes, files and commands Lookout reads, for every agent and for each one. |
| [Development](docs/development.md) | Building and testing, the board's preview page, adding an agent, releasing. |
| [Changelog](CHANGELOG.md) | What each version brought. |

## Development

Node 22 or newer. `npm run check`, `npm run lint` and `npm test` are what CI runs; `npm run build` bundles to `dist/`, and F5 in VS Code runs the extension in an Extension Development Host. [Development](docs/development.md) has the rest: the layout of the source, the board's preview page and its fixtures, how to add an agent, and how to release.

## License

[MIT](LICENSE)

---

<p align="center"><sub>Lookout is an independent project, free and MIT. It is not affiliated with or endorsed by Anthropic or any other agent vendor. If it saves you a tab hunt a day, <a href="https://github.com/sponsors/nimrod-teich">sponsor it ♥</a>.</sub></p>
