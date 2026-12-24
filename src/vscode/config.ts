import * as vscode from "vscode";
import { markerSetting, type MarkerSetting } from "../core/agents/catalog";
import { accountNames } from "../core/agents/claude/account";
import { resolveConfigDirs, type ClaudeDir } from "../core/agents/claude/paths";
import { codexHome } from "../core/agents/codex/paths";
import { copilotHome } from "../core/agents/copilot/paths";
import { opencodeHome } from "../core/agents/opencode/paths";
import { antigravityHome } from "../core/agents/antigravity/paths";
import { hermesHome } from "../core/agents/hermes/paths";
import { envFlag, NONESSENTIAL_TRAFFIC, type RefreshMode } from "../core/usage";
import { parsePin } from "../core/usageGroups";
import { REBUILDABLE } from "../core/worktrees";

export interface Config {
  statusBarEnabled: boolean;
  statusBarUsage: boolean;
  /** Show when the 5-hour window resets, after the bar. */
  statusBarUsageReset: boolean;
  /** Announce usage thresholds. */
  usageAlerts: boolean;
  /** Claude Code is told not to make nonessential network calls, which fetching usage is, in the environment or the Claude Code extension's settings. */
  usageRefreshDisabled: boolean;
  usageRefresh: RefreshMode;
  notifyWaiting: boolean;
  notifyDone: boolean;
  /** Also notify on the desktop while VS Code is not in front. */
  notifyOs: boolean;
  notifySound: boolean;
  /** Desktop notifications per session and event come at most this often. */
  notifyCooldownMs: number;
  /** An idle session whose last message asks the user something counts as needing them. */
  typedQuestions: boolean;
  /** The cards answer prompts of sessions in this window's terminals. */
  answers: boolean;
  /** `lookout.answers.panelSessions`: answer the prompts of sessions in the Claude Code panel through Lookout's hook; ask on the first click; or never. */
  panelAnswers: "ask" | "on" | "off";
  /** A session idle or finished this long goes under Parked; 0: never on its own. */
  parkAfterMs: number;
  /** Keep what was said in a conversation after the agent deletes its transcript, under Purged. */
  historyKeep: boolean;
  /** The search keeps what the tool calls ran and returned too: off by default. */
  searchToolOutput: boolean;
  /** Keep a copy of every starred session's transcript, as if Keep Transcript were chosen for it. */
  keepFavourites: boolean;
  /** Keep Claude Code's transcripts this many days, written into its user settings file; 0 leaves Claude Code's own. */
  retentionDays: number;
  /** Folders that hold git repositories, for the worktrees page; none: the folders holding the repositories sessions ran in. */
  worktreeFolders: string[];
  /** Ignored files and folders a tool builds again, by name or `*.ext`. */
  worktreeRebuildable: string[];
  /** Watch Claude Code: its sessions and its usage. */
  claudeEnabled: boolean;
  /** The Claude Code config directory to read sessions and transcripts from: the first of `claudeDirs`, resolved. */
  claudeConfigDir: string;
  /** Every Claude Code config directory watched, one per account: the primary first, then `lookout.claudeConfigDirs`, then the ones found. */
  claudeDirs: ClaudeDir[];
  /** Find Claude Code's config directories in running processes and the home directory. */
  claudeDiscoverDirs: boolean;
  /** `lookout.claudeAccountNames`: the names the user gave Claude accounts, by their e-mail address's `emailKey`. */
  claudeAccountNames: Map<string, string>;
  /** When to tell agents apart by hue and silhouette. */
  agentMarkers: MarkerSetting;
  /** Whose usage the status bar's bar shows: `auto`, an agent's key, or one account's (`claude:personal`). */
  usageAgent: string;
  /** Watch Codex's sessions. */
  codexEnabled: boolean;
  /** Codex's home, where its sessions are: the setting, `CODEX_HOME`, or `~/.codex`. */
  codexHome: string;
  /** Watch Copilot's sessions. */
  copilotEnabled: boolean;
  /** Copilot's home: the setting, `COPILOT_HOME`, or `~/.copilot`. */
  copilotHome: string;
  /** Watch opencode's sessions. */
  opencodeEnabled: boolean;
  /** opencode's data home: the setting, `XDG_DATA_HOME/opencode`, or `~/.local/share/opencode`. */
  opencodeHome: string;
  /** Watch Antigravity's conversations. */
  antigravityEnabled: boolean;
  /** Antigravity's data home: the setting, `ANTIGRAVITY_HOME`, or `~/.gemini/antigravity`. */
  antigravityHome: string;
  /** Watch Hermes Agent's sessions. */
  hermesEnabled: boolean;
  /** Hermes's home: the setting, `HERMES_HOME`, or `~/.hermes`. */
  hermesHome: string;
}

interface EnvVar {
  name?: unknown;
  value?: unknown;
}

/** A variable as the Claude Code extension passes it to the sessions it hosts. */
function claudeExtensionEnv(name: string): string | undefined {
  const vars = vscode.workspace.getConfiguration("claudeCode").get<EnvVar[]>("environmentVariables");
  if (!Array.isArray(vars)) return undefined;
  const entry = vars.find((v) => v?.name === name);
  return typeof entry?.value === "string" ? entry.value : undefined;
}

/** Set for Claude Code in this process's environment or in the Claude Code extension's settings; its own settings file is asked before each refresh. */
function nonessentialTrafficDisabled(): boolean {
  return envFlag(process.env[NONESSENTIAL_TRAFFIC]) || envFlag(claudeExtensionEnv(NONESSENTIAL_TRAFFIC));
}

/** `auto`, the key of an agent the catalog lists, or that key and an account's label: `claude:personal`. */
function usageAgent(value: string | undefined): string {
  const trimmed = value?.trim();
  return trimmed && parsePin(trimmed) ? trimmed : "auto";
}

function refreshMode(value: string | undefined): RefreshMode {
  return value === "manual" || value === "off" ? value : "auto";
}

/** `found`: the config directories found on this machine, watched after the listed ones while `lookout.claudeDiscoverDirs` is on. */
export function readConfig(found: readonly string[] = []): Config {
  const lookout = vscode.workspace.getConfiguration("lookout");
  const claudeDiscoverDirs = lookout.get<boolean>("claudeDiscoverDirs", true);
  const listed = lookout.get<unknown>("claudeConfigDirs");
  const claudeDirs = resolveConfigDirs({
    setting: lookout.get<string>("claudeConfigDir"),
    claudeExtensionEnv: claudeExtensionEnv("CLAUDE_CONFIG_DIR"),
    extra: [...(Array.isArray(listed) ? listed : []), ...(claudeDiscoverDirs ? found : [])],
  });
  return {
    statusBarEnabled: lookout.get<boolean>("statusBar.enabled", true),
    statusBarUsage: lookout.get<boolean>("statusBar.showUsage", true),
    statusBarUsageReset: lookout.get<boolean>("statusBar.usageReset", true),
    usageAlerts: lookout.get<boolean>("usage.alerts", true),
    usageRefreshDisabled: nonessentialTrafficDisabled(),
    usageRefresh: refreshMode(lookout.get<string>("usage.refresh")),
    notifyWaiting: lookout.get<boolean>("notifications.waiting", true),
    notifyDone: lookout.get<boolean>("notifications.done", false),
    notifyOs: lookout.get<boolean>("notifications.os", true),
    notifySound: lookout.get<boolean>("notifications.sound", false),
    notifyCooldownMs: Math.max(0, lookout.get<number>("notifications.cooldownSeconds", 30)) * 1000,
    typedQuestions: lookout.get<boolean>("state.typedQuestions", true),
    answers: lookout.get<boolean>("answers.enabled", true),
    panelAnswers: panelAnswersOf(lookout.get<string>("answers.panelSessions")),
    parkAfterMs: Math.max(0, lookout.get<number>("parkAfterHours", 24)) * 3_600_000,
    historyKeep: lookout.get<boolean>("history.keep", true),
    searchToolOutput: lookout.get<boolean>("search.toolOutput", false),
    keepFavourites: lookout.get<boolean>("keepTranscripts.favourites", false),
    retentionDays: retentionDaysOf(lookout.get<unknown>("retention.days", 0)),
    worktreeFolders: strings(lookout.get<unknown>("worktrees.folders")) ?? [],
    worktreeRebuildable: strings(lookout.get<unknown>("worktrees.rebuildable")) ?? [...REBUILDABLE],
    claudeEnabled: lookout.get<boolean>("agents.claude", true),
    claudeConfigDir: claudeDirs[0]!.resolved,
    claudeDirs,
    claudeDiscoverDirs,
    claudeAccountNames: accountNames(lookout.get<unknown>("claudeAccountNames")),
    agentMarkers: markerSetting(lookout.get<string>("agentMarkers")),
    usageAgent: usageAgent(lookout.get<string>("statusBar.usageAgent")),
    codexEnabled: lookout.get<boolean>("agents.codex", true),
    codexHome: codexHome(lookout.get<string>("codexHome")),
    copilotEnabled: lookout.get<boolean>("agents.copilot", true),
    copilotHome: copilotHome(lookout.get<string>("copilotHome")),
    opencodeEnabled: lookout.get<boolean>("agents.opencode", true),
    opencodeHome: opencodeHome(lookout.get<string>("opencodeHome")),
    antigravityEnabled: lookout.get<boolean>("agents.antigravity", true),
    antigravityHome: antigravityHome(lookout.get<string>("antigravityHome")),
    hermesEnabled: lookout.get<boolean>("agents.hermes", true),
    hermesHome: hermesHome(lookout.get<string>("hermesHome")),
  };
}

/** A setting's list of strings, blanks and anything else left out; undefined when it is not a list. */
function strings(value: unknown): string[] | undefined {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.trim() !== "").map((item) => item.trim()) : undefined;
}

function panelAnswersOf(value: string | undefined): "ask" | "on" | "off" {
  return value === "on" || value === "off" ? value : "ask";
}

/** The retention setting as a whole number of days, 0 to a hundred years; anything else counts as 0, which leaves Claude Code's own. */
function retentionDaysOf(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 36_500 ? value : 0;
}
