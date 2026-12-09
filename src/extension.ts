import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { agentInfo, boardAgents, canJump, canRename, canResume, markersShown, unreachable } from "./core/agents/catalog";
import { sameDirs } from "./core/agents/claude/paths";
import { CODEX, sessionsDir as codexSessionsDir } from "./core/agents/codex/paths";
import { COPILOT, sessionStateDir } from "./core/agents/copilot/paths";
import { clockTime, describeAlert, noticeBody } from "./core/format";
import { PAGE_SNIPPET } from "./core/history";
import { plainText } from "./core/plainText";
import { nextAttention } from "./core/model";
import { RemovedWorktrees } from "./core/removedWorktrees";
import { WorktreeWorker } from "./core/worktreeWorker";
import { mainCheckoutOf, pickGit } from "./core/worktrees";
import { NotifyGate, type NoticeKind } from "./core/notifyGate";
import { desktopOf, jumpKeyLabel } from "./core/osNotify";
import { GROUPINGS, readGroupBy, type GroupBy } from "./core/grouping";
import { readSort, SORTS, type SessionSort } from "./core/sorting";
import type { PastView, SessionView } from "./core/types";
import { groupKey, pickBar } from "./core/usageGroups";
import type { Choice } from "./core/answers";
import { Answerer, type AnswerResult } from "./vscode/answer";
import { Board, BOARD_VIEW } from "./vscode/board";
import { findClaudeBinary } from "./vscode/claudeBinary";
import { readConfig } from "./vscode/config";
import { ConfigDiscovery } from "./vscode/discovery";
import { panelAdapter } from "./vscode/agents";
import { claudeTabLabel, claudeTabLabels } from "./vscode/agents/claudePanel";
import { Findings } from "./vscode/findings";
import { NotePage } from "./vscode/notePage";
import { WorktreesPage } from "./vscode/worktreesPage";
import { registerBackUp } from "./vscode/backupPage";
import { registerPendingTabs } from "./vscode/pendingTabs";
import { registerRestore } from "./vscode/restore";
import { registerSettingsSync } from "./vscode/settingsSync";
import { Controller } from "./vscode/controller";
import { CrossWindowJumps, raiseWindow } from "./vscode/crossWindow";
import { jumpToSession, renameSession, revealed } from "./vscode/jump";
import { createLog } from "./vscode/log";
import { notifyFinished, notifyWaiting } from "./vscode/notifications";
import { OsNotifier } from "./vscode/osNotifier";
import { pickSession } from "./vscode/quickPick";
import { resumeInTerminal } from "./vscode/resume";
import { PAGE_HITS, SearchPage } from "./vscode/searchPage";
import { StatusBar } from "./vscode/statusBar";
import { Terminals } from "./vscode/terminals";

const JUMP = "lookout.jump";
const JUMP_NEXT_ATTENTION = "lookout.jumpNextAttention";
const MARK_ALL_SEEN = "lookout.markAllSeen";
const SHOW_BOARD = "lookout.showBoard";
const REFRESH_USAGE = "lookout.refreshUsage";
const SEARCH = "lookout.search";
const SORT = "lookout.sortSessions";
const GROUP = "lookout.groupSessions";
const SHOW_NOTES = "lookout.showNotes";
const FORGET_PURGED = "lookout.forgetPurged";
const OPEN_KEPT = "lookout.openKeptTranscripts";
const CLEAN_UP_WORKTREES = "lookout.cleanUpWorktrees";
/** How the board makes its sections; kept for every window. */
const GROUP_KEY = "lookout.group";
/** How the board orders the sessions in each group, and the user's own order; kept for every window. */
const SORT_KEY = "lookout.sort";

/** WSL reports itself as Linux; its kernel says otherwise. */
function insideWsl(): boolean {
  try {
    return /microsoft/i.test(fs.readFileSync("/proc/version", "utf8"));
  } catch {
    return false;
  }
}

export function activate(context: vscode.ExtensionContext): void {
  const log = createLog();
  const terminals = new Terminals();
  const sharedDir = path.join(context.globalStorageUri.fsPath, "windows");
  // The search reads the conversations in a thread of its own; a package without its bundle reads them here instead.
  const readerScript = vscode.Uri.joinPath(context.extensionUri, "dist", "reader.js").fsPath;
  const controller = new Controller(
    {
      pid: process.pid,
      label: vscode.workspace.name ?? "untitled window",
      sharedDir,
      state: context.workspaceState,
      globalState: context.globalState,
      usageDir: path.join(context.globalStorageUri.fsPath, "usage"),
      focused: () => vscode.window.state.focused,
      claudeBinary: findClaudeBinary,
      workspaceFolders: () => vscode.workspace.workspaceFolders?.map((folder) => folder.uri.fsPath) ?? [],
      globalStorageDir: path.dirname(context.globalStorageUri.fsPath),
      restoredTabs: () => ({ labels: claudeTabLabels(), label: claudeTabLabel }),
      readerScript: fs.existsSync(readerScript) ? readerScript : undefined,
      savedPositionsDir: path.join(context.globalStorageUri.fsPath, "search-positions"),
      recordsDir: path.join(context.globalStorageUri.fsPath, "sessions"),
      storeFile: path.join(context.globalStorageUri.fsPath, "history.sqlite"),
      vaultDir: path.join(context.globalStorageUri.fsPath, "vault"),
      // VS Code names a workspace's storage folder after the workspace; the open-tabs capture finds the window's Claude tabs under it.
      workspaceStorageId: context.storageUri ? path.basename(path.dirname(context.storageUri.fsPath)) : undefined,
    },
    terminals,
    log,
  );
  // A click on the status bar opens the board.
  const statusBar = new StatusBar(SHOW_BOARD);
  // Claude Code config directories found in running processes and the home directory: one found starts the watch over with it.
  const discovery = new ConfigDiscovery(context.globalState, (_dirs, added) => {
    for (const dir of added) log.info(`Found a Claude Code config directory: ${dir}`);
    reload();
    render();
  }, {}, () => config.claudeDiscoverDirs);
  let config = readConfig(discovery.dirs);
  /** Reads the settings again; a different place to read, a directory added, removed or renamed, or an agent switched on or off starts the watch over. */
  const reload = () => {
    const next = readConfig(discovery.dirs);
    const moved =
      next.claudeEnabled !== config.claudeEnabled ||
      !sameDirs(next.claudeDirs, config.claudeDirs) ||
      next.codexEnabled !== config.codexEnabled ||
      next.codexHome !== config.codexHome ||
      next.copilotEnabled !== config.copilotEnabled ||
      next.copilotHome !== config.copilotHome ||
      next.opencodeEnabled !== config.opencodeEnabled ||
      next.opencodeHome !== config.opencodeHome ||
      next.antigravityEnabled !== config.antigravityEnabled ||
      next.antigravityHome !== config.antigravityHome ||
      next.hermesEnabled !== config.hermesEnabled ||
      next.hermesHome !== config.hermesHome;
    config = next;
    gate.setCooldown(config.notifyCooldownMs);
    if (moved) controller.start(config);
    else controller.configure(config);
  };
  const desktop = desktopOf(process.platform, vscode.env.remoteName, process.platform === "linux" && insideWsl());
  const osNotifier = new OsNotifier(desktop, log);
  const gate = new NotifyGate(config.notifyCooldownMs);
  /** A desktop notification too, while VS Code is not the window in front. */
  const notifyDesktop = (view: SessionView, kind: NoticeKind) => {
    if (!config.notifyOs || vscode.window.state.focused) return;
    const needYou = controller.sessions.filter((v) => v.state === "waiting").map((v) => v.title);
    const message = gate.decide({ id: view.id, kind, title: view.title, body: noticeBody(view, kind === "finished") }, needYou, `Lookout · ${jumpKeyLabel(desktop)} in VS Code jumps to the next one that needs you`, Date.now());
    if (message) osNotifier.send(message, config.notifySound);
  };
  /** The session the last "next" jump went to, so repeated presses cycle through them. */
  let lastJump: string | undefined;
  /** Tell the agents apart, as `lookout.agentMarkers` says: by default once the board shows two or more, running, earlier or in the usage. */
  const markers = () => markersShown(config.agentMarkers, boardAgents({ sessions: controller.sessions, past: controller.past, usage: controller.usageGroups }));
  /** The agent of a live or a past session. */
  const agentOf = (id: string) => controller.agentOf(id);

  // Sessions hosted by the other windows on this host are jumped to through those windows.
  const crossWindow = new CrossWindowJumps({
    pid: process.pid,
    dir: sharedDir,
    find: (id) => controller.sessions.find((view) => view.id === id),
    reveal: async (view) => {
      const shown = revealed(await jumpToSession(view, terminals, log));
      if (shown) controller.markSeen(view.id);
      return shown;
    },
    // On a Mac the extension host's parent is the application's main process, which AppleScript addresses by pid.
    raise: () => raiseWindow(desktop, { title: vscode.workspace.name ?? "", app: vscode.env.appName, appPid: desktop === "macos" ? process.ppid : undefined }, log),
    registryChanged: () => controller.windowsChanged(),
    seen: (ids) => controller.seenElsewhere(ids),
    log,
  });
  /** The user marked a finished turn seen: another window's session goes to that window, which keeps its marks. */
  const markSeen = (id: string) => {
    const view = controller.sessions.find((v) => v.id === id);
    if (view?.host === "window") crossWindow.markSeen([view]);
    else controller.markSeen(id);
  };
  const markAllSeen = () => {
    crossWindow.markSeen(controller.sessions.filter((view) => view.state === "done" && view.host === "window"));
    controller.markAllSeen();
  };
  // The key that switches between windows of one application: GNOME keeps Alt+Tab for applications.
  const switchKey = desktop === "macos" ? "⌘`" : desktop === "linux" && /gnome/i.test(process.env.XDG_CURRENT_DESKTOP ?? "") ? "Alt+`" : "Alt+Tab";
  const jumpToOtherWindow = async (view: SessionView) => {
    const window = view.windowLabel ? `window "${view.windowLabel}"` : "the other window";
    switch (await crossWindow.request(view)) {
      case "raised":
        return;
      case "opened":
        void vscode.window.showInformationMessage(`Opened "${view.title}" in ${window}; switch with ${switchKey}.`);
        return;
      case "not found":
        void vscode.window.showWarningMessage(`The ${window.replace(/^the /, "")} could not bring "${view.title}" forward.`);
        return;
      case "no answer":
        void vscode.window.showWarningMessage(`The ${window.replace(/^the /, "")} did not answer in time: it may run an older Lookout, or be busy. Switch to it with ${switchKey}.`);
        return;
      case "not sent":
        void vscode.window.showWarningMessage(`Lookout could not reach ${window}.`);
    }
  };

  const jump = async (view: SessionView) => {
    // The UI offers no jump the agent does not allow; this keeps any other way in from failing.
    if (!canJump(view)) return;
    lastJump = view.id;
    if (view.host === "window") return jumpToOtherWindow(view);
    // Nothing here can bring it forward: its conversation, to read what it does.
    if (unreachable(view)) return openHit("", view.id);
    if (revealed(await jumpToSession(view, terminals, log))) controller.markSeen(view.id);
  };
  // A card's answer goes to the prompt the session shows now: the sessions are read again first.
  const answerer = new Answerer({
    refresh: () => {
      controller.poll();
      return controller.sessions;
    },
    send: (pid, keys) => terminals.send(pid, keys),
    reply: (view, choice) => controller.replyToPrompt(view, choice),
    log,
  });
  /**
   * A card of a panel session was answered before Lookout's hook was turned
   * on: asks to turn it on. The prompt the panel shows was asked without the
   * hook, so it is answered in the panel, which is brought forward.
   */
  const askToTurnOnPanelAnswers = async (view: SessionView) => {
    const turnOn = "Turn On";
    const never = "Not for Panel Sessions";
    const pick = await vscode.window.showInformationMessage(
      "Answer the prompts of Claude Code panel sessions from their cards?",
      {
        modal: true,
        detail:
          "The panel takes no keys from outside, so Lookout needs a Claude Code hook for this. It adds one to Claude Code's settings file (settings.json in its config directory), with a copy of the file as it was beside it. The hook runs only for sessions in the panel and only while a Lookout window is open; the panel still takes answers as always. Turn it off with the setting lookout.answers.panelSessions.\n\nThe prompt shown now came before the hook: answer it in the panel.",
      },
      turnOn,
      never,
    );
    if (pick === undefined) return;
    await vscode.workspace.getConfiguration("lookout").update("answers.panelSessions", pick === turnOn ? "on" : "off", vscode.ConfigurationTarget.Global);
    if (pick === turnOn) await jump(view);
  };
  const answer = (view: SessionView, call: string, choice: Choice): AnswerResult | undefined => {
    if (!config.answers) return undefined;
    const result = answerer.answer(view.id, call, choice);
    switch (result) {
      case "moved-on":
        void vscode.window.showInformationMessage(`"${view.title}" no longer shows that prompt, so Lookout typed nothing.`);
        break;
      case "no-terminal":
        void vscode.window.showWarningMessage(`Lookout could not find the terminal of "${view.title}".`);
        break;
      case "hook-off":
        void askToTurnOnPanelAnswers(view);
        break;
    }
    return result;
  };
  /** Has one account's usage fetched, the first's without a key, and says what came of it unless new numbers came. */
  const refreshAccount = async (key: string | undefined): Promise<void> => {
    const account = controller.usageAccounts.find((one) => one.key === key)?.account;
    const whose = account ? ` (${account})` : "";
    const cannot = controller.usageNote(key);
    if (cannot) {
      void vscode.window.showInformationMessage(`Lookout can't fetch usage${whose}: ${cannot}.`);
      return;
    }
    const outcome = await controller.refreshUsage(true, key);
    if (outcome === "failed") void vscode.window.showWarningMessage(`Lookout${whose}: Claude Code gave no new usage numbers. Check the Lookout output log.`);
    else if (outcome === "rate-limited") void vscode.window.showInformationMessage(`Lookout${whose}: Anthropic's usage endpoint asked for no more checks before ${clockTime(controller.refreshHeldUntil(key))}.`);
    else if (outcome === "no plan limits") void vscode.window.showInformationMessage(`Lookout${whose}: Claude Code reports no plan limits for its sign-in (an API key, Bedrock or Vertex, or a long-lived token).`);
  };

  /** Opens a session that is not running: the agent resumes it in its panel, when it belongs to this window's folders. */
  const resume = async (id: string) => {
    const view = controller.pastView(id);
    if (!view) {
      void vscode.window.showWarningMessage("Lookout could not resume that session: it is no longer listed under Earlier.");
      return;
    }
    if (view.purged) {
      void vscode.window.showInformationMessage(`The agent deleted the transcript of "${view.title}". Lookout kept what was said, under Purged on the board, but the session cannot be resumed.`);
      return;
    }
    if (!view.resumable) {
      void vscode.window.showInformationMessage(`"${view.title}" is from ${view.cwd || "another project"}: the agent resumes it from a window whose first folder is that one.`);
      return;
    }
    if (!canResume(view)) return;
    // An agent of the terminal resumes in a new terminal, in the folder the session worked in; a session can say otherwise.
    if ((view.resumesIn ?? agentInfo(view.agent).resumesIn) === "terminal") {
      const command = controller.resumeCommand(id);
      if (command) resumeInTerminal(view.agent, view.title, command);
      else void vscode.window.showWarningMessage(`Lookout could not resume "${view.title}": its folder is not known.`);
      return;
    }
    if (!(await panelAdapter(view.agent)?.resume(id, log, view))) void vscode.window.showWarningMessage(`Lookout could not resume "${view.title}".`);
  };
  /** Forgets a purged session's conversation, after a confirmation: what Lookout kept is the only copy left. */
  const forgetOne = async (id: string) => {
    const title = controller.titleOf(id) ?? id;
    const choice = await vscode.window.showWarningMessage(`Forget the conversation of "${title}"?`, { modal: true, detail: "The agent deleted its transcript; what Lookout kept is the only copy left, and goes for good. A note on it stays." }, "Forget");
    if (choice === "Forget") controller.forget(id);
  };
  /**
   * A click on a session whose conversation is on another machine: says
   * which, as the machine that has it named it, and offers to restore a
   * backup made there. Its title and machine came from that machine: shown
   * as plain text.
   */
  const showElsewhere = async (id: string) => {
    const view = controller.elsewhere.find((other) => other.id === id);
    if (!view) return;
    const where = view.host ? `on ${plainText(view.host, 80)}` : "on another machine";
    const restore = "Restore from Backup…";
    const choice = await vscode.window.showInformationMessage(
      `"${plainText(view.title, 120)}" is ${where}.`,
      {
        modal: true,
        detail: "Its star or notes came through Settings Sync or a restore, but its conversation is not on this machine, so it cannot be read or resumed here. Back Up… on that machine, then Restore from Backup… here, brings the conversation, and the other conversations of that machine.",
      },
      restore,
    );
    if (choice === restore) void vscode.commands.executeCommand("lookout.restore");
  };
  /** Keeps Claude Code's retention of transcripts at `lookout.retention.days`, and says what was written, or why not. */
  function applyRetention(): void {
    const outcome = controller.applyRetention();
    if (!outcome) return;
    switch (outcome.kind) {
      case "written":
        void vscode.window.showInformationMessage(
          `Lookout wrote cleanupPeriodDays ${outcome.days} into ${outcome.file}${outcome.backup ? `, with the file as it was at ${outcome.backup}` : ""}. Claude Code keeps transcripts ${outcome.days} days from its next start.${outcome.overriddenBy ? ` ${outcome.overriddenBy} sets its own for this window's folders.` : ""}`,
        );
        return;
      case "managed":
        void vscode.window.showWarningMessage(`Lookout did not write cleanupPeriodDays ${outcome.days}: managed settings at ${outcome.file} set it, and those win over the user's file.`);
        return;
      case "failed":
        void vscode.window.showWarningMessage(`Lookout did not write cleanupPeriodDays ${outcome.days}: ${outcome.file} ${outcome.why}. Add it to the file yourself.`);
        return;
    }
  }
  /** Keeps Lookout's prompt hook as `lookout.answers.panelSessions` says, and says what was written, or why not. */
  function applyPromptHook(): void {
    const outcome = controller.applyPromptHook();
    switch (outcome.kind) {
      case "written":
        void vscode.window.showInformationMessage(
          outcome.on
            ? `Lookout added its hook to ${outcome.file}${outcome.backup ? `, with the file as it was at ${outcome.backup}` : ""}. The cards answer the prompts panel sessions show from now on.`
            : `Lookout took its hook out of ${outcome.file}${outcome.backup ? `, with the file as it was at ${outcome.backup}` : ""}.`,
        );
        return;
      case "failed":
        void vscode.window.showWarningMessage(
          outcome.on
            ? `Lookout did not add its hook: ${outcome.file} ${outcome.why}. The cards of panel sessions offer no answers.`
            : `Lookout did not take its hook out: ${outcome.file} ${outcome.why}. Its script is gone, so the entry left there does nothing.`,
        );
        return;
    }
  }
  const findings = new Findings(context.extensionUri, {
    titleOf: (id) => controller.titleOf(id) ?? id,
    agentOf,
    markers,
    whereOf: (id) => controller.whereOf(id),
    history: (id) => controller.history(id),
    open: async (id) => {
      const live = controller.sessions.find((view) => view.id === id);
      if (live) await jump(live);
      else await resume(id);
    },
    openable: (id) => {
      const live = controller.sessions.find((view) => view.id === id);
      // A purged session has nothing to bring forward.
      return live ? !unreachable(live) : !controller.purged.some((view) => view.id === id);
    },
  });
  /** The notes on a session, on a page of their own: a thread, each note with its time. */
  const notePage = new NotePage(context.extensionUri, {
    titleOf: (id) => controller.titleOf(id) ?? id,
    agentOf,
    markers,
    whereOf: (id) => controller.whereOf(id),
    notesOf: (id) => controller.notesOf(id),
    addNote: (id, text) => controller.addNote(id, text),
    editNote: (id, noteId, text) => controller.editNote(id, noteId, text),
    removeNote: (id, noteId) => controller.removeNote(id, noteId),
    isLive: (id) => controller.sessions.some((view) => view.id === id),
    open: async (id) => {
      const live = controller.sessions.find((view) => view.id === id);
      if (live) await jump(live);
      else await resume(id);
    },
    openable: (id) => {
      const live = controller.sessions.find((view) => view.id === id);
      return !live || !unreachable(live);
    },
  });
  const editNote = (id: string) => notePage.show(id);
  /** The worktrees page: every worktree of the repositories found, what removing each would lose, and the removal. */
  const worktreeWorker = new WorktreeWorker(vscode.Uri.joinPath(context.extensionUri, "dist", "worktreeThread.js").fsPath);
  const worktreesPage = new WorktreesPage(context.extensionUri, worktreeWorker, new RemovedWorktrees(path.join(context.globalStorageUri.fsPath, "worktrees", "removed.json")), {
    input: () => {
      const uses = controller.worktreeUses();
      const folders = (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.fsPath);
      const repos = [...new Set([...uses.cwds, ...folders].map(mainCheckoutOf).filter((repo): repo is string => repo !== undefined))];
      // Unless the settings say where repositories live, they live beside the ones sessions ran in.
      const where = config.worktreeFolders.length ? config.worktreeFolders : [...new Set(repos.map((repo) => path.dirname(repo)))];
      // The git VS Code's own git runs, when git.path names one that exists; else git from the PATH.
      const git = pickGit(vscode.workspace.getConfiguration("git").get<unknown>("path"));
      return { folders: where, repos, inUse: uses.inUse, rebuildable: config.worktreeRebuildable, ...(git ? { git } : {}) };
    },
    confirm: async (message, detail, action) => (await vscode.window.showWarningMessage(message, { modal: true, detail }, action)) === action,
    reveal: (folder) => void vscode.commands.executeCommand("revealFileInOS", vscode.Uri.file(folder)),
    openSettings: (about) => void vscode.commands.executeCommand("workbench.action.openSettings", about === "git" ? "git.path" : "lookout.worktrees"),
  });
  /** Opens a session's conversation in the conversation tab, at one message or at its newest match. */
  const openHit = (query: string, id: string, index?: number) => {
    if (!findings.show(id, query, index)) void vscode.window.showInformationMessage(`Lookout has not found the transcript of "${controller.titleOf(id) ?? id}" yet.`);
  };
  const searchPage = new SearchPage(context.extensionUri, {
    search: (query, zone) => controller.search(query, zone, { hits: PAGE_HITS, snippet: PAGE_SNIPPET }),
    titleOf: (id) => controller.titleOf(id) ?? id,
    agentOf,
    markers,
    whereOf: (id) => controller.whereOf(id),
    isLive: (id) => controller.sessions.some((view) => view.id === id && !view.restored),
    spansOf: (ids) => controller.spansOf(ids),
    open: openHit,
    editNote: (id) => editNote(id),
    follows: () => controller.follows,
  });
  /**
   * Registers the card menu's commands. VS Code passes the card's context:
   * the session's id, looked up among the running sessions; a session that
   * ended since the menu opened does nothing.
   */
  const cardCommands = (handlers: Record<string, (view: SessionView) => unknown>) =>
    Object.entries(handlers).map(([id, act]) =>
      vscode.commands.registerCommand(id, (arg?: { sessionId?: unknown }) => {
        const view = typeof arg?.sessionId === "string" ? controller.sessions.find((v) => v.id === arg.sessionId) : undefined;
        if (view) return act(view);
      }),
    );
  /** The same, for commands that apply to any card: the session is looked up among the running ones, then the earlier ones. */
  const anyCardCommands = (handlers: Record<string, (view: SessionView | PastView) => unknown>) =>
    Object.entries(handlers).map(([id, act]) =>
      vscode.commands.registerCommand(id, (arg?: { sessionId?: unknown }) => {
        if (typeof arg?.sessionId !== "string") return;
        const view = controller.sessions.find((v) => v.id === arg.sessionId) ?? controller.pastView(arg.sessionId);
        if (view) return act(view);
      }),
    );
  /** Keeps a session's transcript on the user's say-so, or says why not. */
  const keepTranscript = (id: string) => {
    if (controller.keepTranscript(id)) return;
    const title = controller.titleOf(id) ?? id;
    void vscode.window.showWarningMessage(controller.canKeep(id) ? `Lookout could not keep the transcript of "${title}".` : `"${title}" has no transcript to keep yet.`);
  };
  /** Puts a purged session's kept transcript back, and says how it went. */
  const restoreTranscript = (id: string) => {
    const title = controller.titleOf(id) ?? id;
    const outcome = controller.restoreTranscript(id);
    if (outcome.ok) void vscode.window.showInformationMessage(`Lookout put the transcript of "${title}" back at ${outcome.file}. The agent lists it again; a later agent may not resume a transcript in an older format.`);
    else void vscode.window.showWarningMessage(`Lookout could not put the transcript of "${title}" back: it ${outcome.why}.`);
  };
  const sort = () => readSort(context.globalState.get<unknown>(SORT_KEY));
  const setSort = (next: SessionSort) => {
    void context.globalState.update(SORT_KEY, next);
    board.refresh();
  };
  const group = () => readGroupBy(context.globalState.get<unknown>(GROUP_KEY));
  const setGroup = (by: GroupBy) => {
    void context.globalState.update(GROUP_KEY, by);
    board.refresh();
  };
  const board = new Board(context.extensionUri, {
    sessions: () => controller.sessions,
    past: () => controller.past,
    earlier: () => controller.earlier,
    setEarlierScope: (scope) => controller.setEarlierScope(scope),
    favourites: () => controller.favourites,
    toggleFavourite: (id) => controller.toggleFavourite(id),
    archive: () => controller.archive,
    togglePark: (id) => controller.togglePark(id),
    sort,
    setOrder: (ids) => setSort({ by: "custom", order: readSort({ order: ids }).order }),
    setSort: (by) => setSort({ ...sort(), by }),
    group,
    setGroup,
    orderFavourites: (ids) => controller.orderFavourites(ids),
    toggleArchive: (id) => controller.toggleArchive(id),
    editNote: (id) => editNote(id),
    purged: () => controller.purged,
    forget: (id) => void forgetOne(id),
    elsewhere: () => controller.elsewhere,
    showElsewhere: (id) => void showElsewhere(id),
    restore: restoreTranscript,
    resume: (id) => void resume(id),
    usage: () => controller.usageGroups.map((group) => ({ ...group, canRefresh: group.canRefresh ?? false })),
    usageBar: () => {
      const picked = pickBar(controller.usageGroups, config.usageAgent)?.group;
      return picked && groupKey(picked);
    },
    markers,
    jump,
    rename: async (view) => {
      if (canRename(view)) await renameSession(view, terminals, log);
    },
    markSeen,
    markAllSeen,
    dismiss: (id) => controller.dismiss(id),
    answer,
    answers: () => config.answers,
    // The command, so the board's link says what the command says when it cannot fetch; for the account its tab shows.
    refreshUsage: (key) => void vscode.commands.executeCommand(REFRESH_USAGE, key),
    watching: () => controller.watching,
    openAgentSettings: () => void vscode.commands.executeCommand("workbench.action.openSettings", "lookout.agents"),
    search: (query, zone) => controller.search(query, zone),
    follows: () => controller.follows,
    openHit,
    openSearch: (query, hide) => searchPage.show(query, hide),
  });
  const render = () => {
    statusBar.render({
      usage: controller.usage,
      usageGroups: controller.usageGroups,
      usageAgent: config.usageAgent,
      markers: markers(),
      enabled: config.statusBarEnabled,
      showUsage: config.statusBarUsage,
      showReset: config.statusBarUsageReset,
      canRefreshUsage: controller.canRefreshUsage,
    });
    board.refresh();
  };
  const noticeFocus = () => controller.noticeFocus();

  context.subscriptions.push(
    log,
    terminals,
    controller,
    crossWindow,
    statusBar,
    board,
    findings,
    notePage,
    searchPage,
    worktreesPage,
    worktreeWorker,
    controller.onDidChangeUsage(render),
    controller.onDidReachUsageThreshold((alert) => {
      const said = describeAlert(alert.meter);
      void vscode.window.showWarningMessage(`Lookout: ${said.text}`);
      if (config.notifyOs && !vscode.window.state.focused) osNotifier.send({ title: said.title, body: `${said.body}\nLookout`, tag: alert.id }, config.notifySound);
    }),
    vscode.window.registerWebviewViewProvider(BOARD_VIEW, board),
    controller.onDidChange(render),
    controller.onDidChange(() => findings.refresh()),
    controller.onDidChange(() => notePage.refresh()),
    // More conversations read: what is being searched or shown fills in.
    controller.onDidRead(() => {
      board.followSearch();
      searchPage.followSearch();
      findings.refresh();
    }),
    controller.onDidStartWaiting(async (view) => {
      // A turn that ends on a question is a finished turn too.
      if (!config.notifyWaiting && !(view.reason?.kind === "typed" && config.notifyDone)) return;
      notifyDesktop(view, "waiting");
      if (await notifyWaiting(view)) await jump(view);
    }),
    controller.onDidFinish(async (view) => {
      if (!config.notifyDone) return;
      notifyDesktop(view, "finished");
      if (await notifyFinished(view)) await jump(view);
    }),
    terminals.onDidChange(() => controller.poll()),
    terminals.onDidMove(() => controller.refocus()),
    vscode.window.tabGroups.onDidChangeTabs(noticeFocus),
    vscode.window.tabGroups.onDidChangeTabGroups(noticeFocus),
    vscode.window.onDidChangeActiveTerminal(noticeFocus),
    vscode.window.onDidChangeWindowState(noticeFocus),
    vscode.workspace.onDidChangeWorkspaceFolders(() => controller.foldersChanged()),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (!event.affectsConfiguration("lookout") && !event.affectsConfiguration("claudeCode.environmentVariables")) return;
      reload();
      if (event.affectsConfiguration("lookout.claudeDiscoverDirs")) void discovery.scan();
      // The retention is kept after the controller knows the new value.
      if (event.affectsConfiguration("lookout.retention.days")) applyRetention();
      if (["lookout.answers", "lookout.agents.claude", "lookout.claudeConfigDir", "claudeCode.environmentVariables"].some((key) => event.affectsConfiguration(key))) applyPromptHook();
      render();
    }),
    vscode.commands.registerCommand(JUMP, async () => {
      if (controller.sessions.length === 0) {
        void vscode.window.showInformationMessage("Lookout: no agent sessions are running.");
        return;
      }
      // Only the sessions their agent lets Lookout bring forward.
      const view = await pickSession(() => controller.sessions.filter(canJump), controller.onDidChange, markers);
      if (view) await jump(view);
    }),
    vscode.commands.registerCommand(JUMP_NEXT_ATTENTION, async () => {
      const view = nextAttention(controller.sessions, lastJump);
      if (view) await jump(view);
      else void vscode.window.showInformationMessage("Lookout: no session in this window is waiting for you.");
    }),
    vscode.commands.registerCommand(MARK_ALL_SEEN, markAllSeen),
    vscode.commands.registerCommand(SHOW_BOARD, () => vscode.commands.executeCommand(`${BOARD_VIEW}.focus`)),
    vscode.commands.registerCommand(SEARCH, () => searchPage.show("")),
    // Every session with a note, on the search page: the notes first among each one's matches.
    vscode.commands.registerCommand(SHOW_NOTES, () => searchPage.show("has:note")),
    vscode.commands.registerCommand(CLEAN_UP_WORKTREES, () => worktreesPage.show()),
    vscode.commands.registerCommand(FORGET_PURGED, async () => {
      const count = controller.purged.length;
      if (count === 0) {
        void vscode.window.showInformationMessage(controller.keepsConversations ? "Lookout keeps no purged conversation." : "Lookout keeps no conversations on this runtime: it has no node:sqlite.");
        return;
      }
      const choice = await vscode.window.showWarningMessage(`Forget ${count === 1 ? "the purged conversation" : `all ${count} purged conversations`}?`, { modal: true, detail: "What was said in them goes from Lookout's store; the agents deleted their transcripts already. Notes on them stay." }, "Forget");
      if (choice === "Forget") controller.forgetPurged();
    }),
    // The card's context menu: the same acts as its buttons, named in words. Some need a running session; the rest take any card.
    ...cardCommands({
      "lookout.card.jump": (view) => jump(view),
      "lookout.card.rename": async (view) => {
        if (canRename(view)) await renameSession(view, terminals, log);
      },
      "lookout.card.seen": (view) => markSeen(view.id),
      "lookout.card.park": (view) => controller.togglePark(view.id),
      "lookout.card.unpark": (view) => controller.togglePark(view.id),
    }),
    ...anyCardCommands({
      "lookout.card.conversation": (view) => openHit("", view.id),
      "lookout.card.resume": (view) => resume(view.id),
      "lookout.card.star": (view) => controller.toggleFavourite(view.id),
      "lookout.card.unstar": (view) => controller.toggleFavourite(view.id),
      "lookout.card.archive": (view) => controller.toggleArchive(view.id),
      "lookout.card.unarchive": (view) => controller.toggleArchive(view.id),
      "lookout.card.addNote": (view) => editNote(view.id),
      "lookout.card.showNotes": (view) => editNote(view.id),
      "lookout.card.keep": (view) => keepTranscript(view.id),
      "lookout.card.unkeep": (view) => controller.releaseTranscript(view.id),
      "lookout.card.restore": (view) => restoreTranscript(view.id),
      "lookout.card.forget": (view) => controller.forget(view.id),
    }),
    vscode.commands.registerCommand(OPEN_KEPT, async () => {
      const dir = controller.keptTranscriptsDir;
      if (!dir) return;
      if (controller.kept.size === 0) {
        void vscode.window.showInformationMessage("Lookout keeps no transcript yet: Keep Transcript in a card's menu keeps one.");
        return;
      }
      try {
        await vscode.commands.executeCommand("revealFileInOS", vscode.Uri.file(dir));
      } catch {
        void vscode.window.showInformationMessage(`The kept transcripts are under ${dir}.`);
      }
    }),
    vscode.commands.registerCommand(SORT, async () => {
      const current = sort();
      const items = SORTS.map((option) => ({ label: option.key === current.by ? `$(check) ${option.label}` : option.label, description: option.detail, key: option.key }));
      const picked = await vscode.window.showQuickPick(items, { placeHolder: "Order the sessions in each group" });
      if (picked) setSort({ ...current, by: picked.key });
    }),
    vscode.commands.registerCommand(GROUP, async () => {
      const current = group();
      const items = GROUPINGS.map((option) => ({ label: option.key === current ? `$(check) ${option.label}` : option.label, description: option.detail, key: option.key }));
      const picked = await vscode.window.showQuickPick(items, { placeHolder: "Make the board's sections by" });
      if (picked) setGroup(picked.key);
    }),
    vscode.commands.registerCommand(REFRESH_USAGE, async (key?: unknown) => {
      // The board's link names the account its tab shows; from the Command Palette, with several accounts, the user picks.
      const accounts = controller.usageAccounts;
      let keys: (string | undefined)[] = [typeof key === "string" ? key : undefined];
      if (typeof key !== "string" && accounts.length > 1) {
        const items = [{ label: "All accounts", keys: accounts.map((account) => account.key) }, ...accounts.map((account) => ({ label: account.account ?? account.key, keys: [account.key] }))];
        const picked = await vscode.window.showQuickPick(items, { placeHolder: "Fetch the usage of" });
        if (!picked) return;
        keys = picked.keys;
      }
      // One after the other: one fetch runs at a time.
      for (const one of keys) await refreshAccount(one);
    }),
  );

  const storage = context.globalStorageUri.fsPath;
  const transferPaths = {
    storeFile: path.join(storage, "history.sqlite"),
    recordsDir: path.join(storage, "sessions"),
    vaultDir: path.join(storage, "vault"),
    usageDir: path.join(storage, "usage"),
    removedWorktreesFile: path.join(storage, "worktrees", "removed.json"),
  };
  const pendingTabs = registerPendingTabs(context, { log, claudeDirs: () => config.claudeDirs });
  context.subscriptions.push(
    registerBackUp(context, { ...transferPaths, claudeDirs: () => config.claudeDirs, tabs: () => controller.openTabs() }),
    registerRestore(context, {
      ...transferPaths,
      claudeDirs: () => config.claudeDirs,
      // Kept transcripts of other agents go back under their own folders.
      agentRoots: () => ({ [CODEX]: codexSessionsDir(config.codexHome), [COPILOT]: sessionStateDir(config.copilotHome) }),
      // The tabs the restore queued are counted in this window at once, not at its next change of focus.
      restored: () => {
        controller.poll();
        pendingTabs.refresh();
      },
      knownFolders: () => controller.knownFolders(),
      // The setting a restore just raised is read again first: the controller writes what its configuration says.
      applyRetention: () => {
        reload();
        return controller.applyRetention();
      },
    }),
    pendingTabs,
    registerSettingsSync(context, {
      recordsDir: transferPaths.recordsDir,
      changed: () => controller.poll(),
      log,
      // What the stars and notes carry of the sessions on this machine, for a machine that does not have them.
      describe: (id) => controller.sessionHere(id),
      elsewhere: () => controller.elsewhereCounts(),
      version: versionOf(context),
    }),
  );

  controller.start(config);
  applyRetention();
  applyPromptHook();
  render();
  discovery.start();
  context.subscriptions.push({ dispose: () => discovery.stop() });
}

export function deactivate(): void {}

/** This Lookout's version, as its package says it; none when the package names none. */
function versionOf(context: vscode.ExtensionContext): string | undefined {
  const version = (context.extension?.packageJSON as { version?: unknown } | undefined)?.version;
  return typeof version === "string" && version !== "" ? version : undefined;
}
