import * as fs from "node:fs";
// A stand-in for the `vscode` module that records what the extension does to
// the UI. vitest.config.ts aliases `vscode` to this file.

export type Op = [target: string, action: string, value?: unknown];

interface StubTab {
  label: string;
  input: unknown;
  group: StubGroup;
}

interface StubGroup {
  viewColumn: number;
  tabs: StubTab[];
  activeTab?: StubTab;
}

export interface StubTerminal {
  name: string;
  processId: Promise<number | undefined>;
  exitStatus: undefined | { code: number };
  show(preserveFocus?: boolean): void;
  sendText(text: string, shouldExecute?: boolean): void;
}

export class EventEmitter<T> {
  private listeners: ((value: T) => void)[] = [];
  event = (listener: (value: T) => void) => {
    this.listeners.push(listener);
    return { dispose: () => void (this.listeners = this.listeners.filter((l) => l !== listener)) };
  };
  fire(value: T): void {
    for (const listener of [...this.listeners]) listener(value);
  }
  dispose(): void {
    this.listeners = [];
  }
}

export const stub = {
  ops: [] as Op[],
  config: {} as Record<string, unknown>,
  /** Commands the fake workbench knows; anything else rejects like VS Code does. */
  commands: new Map<string, (...args: unknown[]) => unknown>(),
  groups: [] as StubGroup[],
  activeGroup: undefined as StubGroup | undefined,
  terminals: [] as StubTerminal[],
  activeTerminal: undefined as StubTerminal | undefined,
  activeTextEditor: undefined as { selection: { isEmpty: boolean } } | undefined,
  focused: true,
  /** Picks an item from the open quick pick; undefined dismisses it. */
  quickPick: undefined as ((items: readonly unknown[]) => unknown) | undefined,
  /** Answers the input box with the text typed; undefined dismisses it. */
  inputBox: undefined as ((options: unknown) => string | undefined) | undefined,
  /** Answers the save dialog with the file picked; undefined dismisses it. */
  saveDialog: undefined as ((options: unknown) => { scheme: string; fsPath: string } | undefined) | undefined,
  /** The quick pick that is open, if any. */
  openPicker: undefined as StubQuickPick | undefined,
  webviewProviders: new Map<string, unknown>(),
  /** Every webview panel created, in order. */
  panels: [] as StubWebviewPanel[],
  /** What `extensions.getExtension` returns for any id. */
  extension: undefined as { extensionPath: string } | undefined,
  /** What the user presses on the next notification. */
  notificationAnswer: undefined as string | undefined,
  /** Every notification shown, with its detail and buttons. */
  notices: [] as StubNotice[],
  /** Answers a notification from what it says; `notificationAnswer` when not set. */
  answerNotice: undefined as ((notice: StubNotice) => string | undefined) | undefined,
  /** Answers the open dialog with the paths picked; undefined dismisses it. */
  openDialog: undefined as ((options: unknown) => string[] | undefined) | undefined,
  openTerminal: new EventEmitter<StubTerminal>(),
  closeTerminal: new EventEmitter<StubTerminal>(),
  /** Fired for any change of the front tab, or window focus. */
  focusChange: new EventEmitter<void>(),
  /** Fired by tests after they change `activeTerminal`. */
  activeTerminalChange: new EventEmitter<StubTerminal | undefined>(),
  /** Fired by tests for a change of selection in a text editor. */
  selectionChange: new EventEmitter<{ kind: number | undefined }>(),
  /** Fired by tests after they change `config`. */
  configChange: new EventEmitter<{ affectsConfiguration(section: string): boolean }>(),
  /** Fired by tests: Cancel pressed on the progress shown. */
  cancelProgress: new EventEmitter<void>(),
  /** Fired by tests after they change `workspace.workspaceFolders`. */
  foldersChange: new EventEmitter<void>(),
  reset(): void {
    this.ops.length = 0;
    // Agents found by their running processes stay off unless a test turns them on, and so does the search for config directories: tests never read the real agent homes.
    this.config = {
      "lookout.agents.codex": false,
      "lookout.agents.copilot": false,
      "lookout.agents.opencode": false,
      "lookout.agents.antigravity": false,
      "lookout.agents.hermes": false,
      "lookout.claudeDiscoverDirs": false,
    };
    this.commands.clear();
    this.groups = [];
    this.activeGroup = undefined;
    this.terminals = [];
    this.activeTerminal = undefined;
    this.activeTextEditor = undefined;
    this.focused = true;
    this.quickPick = undefined;
    this.inputBox = undefined;
    this.saveDialog = undefined;
    this.openPicker = undefined;
    this.webviewProviders.clear();
    this.panels = [];
    this.extension = undefined;
    this.notificationAnswer = undefined;
    this.notices = [];
    this.answerNotice = undefined;
    this.openDialog = undefined;
    this.openTerminal.dispose();
    this.closeTerminal.dispose();
    this.focusChange.dispose();
    this.activeTerminalChange.dispose();
    this.selectionChange.dispose();
    this.configChange.dispose();
    this.cancelProgress.dispose();
    this.foldersChange.dispose();
  },
  /** Adds an editor group whose tabs are Claude Code panels with these labels. */
  addClaudeGroup(labels: string[]): StubGroup {
    const group: StubGroup = { viewColumn: this.groups.length + 1, tabs: [] };
    group.tabs = labels.map((label) => ({ label, input: new TabInputWebview("mainThreadWebview-claudeVSCodePanel"), group }));
    this.groups.push(group);
    return group;
  },
  /** Makes a tab the one in front. */
  activate(tab: StubTab): void {
    tab.group.activeTab = tab;
    this.activeGroup = tab.group;
  },
  addTerminal(name: string, pid: number | undefined): StubTerminal {
    const terminal: StubTerminal = {
      name,
      processId: Promise.resolve(pid),
      exitStatus: undefined,
      show: (preserveFocus) => void this.ops.push([`terminal:${name}`, "show", preserveFocus]),
      sendText: (text, shouldExecute) => void this.ops.push([`terminal:${name}`, "sendText", { text, shouldExecute }]),
    };
    this.terminals.push(terminal);
    return terminal;
  },
};

export interface StubQuickPick {
  items: readonly unknown[];
  activeItems: readonly unknown[];
  selectedItems: readonly unknown[];
  placeholder?: string;
  matchOnDescription: boolean;
  matchOnDetail: boolean;
  onDidAccept(listener: () => void): { dispose(): void };
  onDidHide(listener: () => void): { dispose(): void };
  show(): void;
  hide(): void;
  dispose(): void;
  /** Test helper: the user picks this item. */
  accept(item: unknown): void;
}

function createQuickPick(): StubQuickPick {
  const accepted = new EventEmitter<void>();
  const hidden = new EventEmitter<void>();
  const picker: StubQuickPick = {
    items: [],
    activeItems: [],
    selectedItems: [],
    matchOnDescription: false,
    matchOnDetail: false,
    onDidAccept: accepted.event,
    onDidHide: hidden.event,
    show() {
      stub.openPicker = picker;
      stub.ops.push(["quickPick", "show"]);
      // A scripted answer picks at once, the way showQuickPick did.
      if (stub.quickPick) picker.accept(stub.quickPick(picker.items));
    },
    hide() {
      if (stub.openPicker === picker) stub.openPicker = undefined;
      hidden.fire();
    },
    dispose() {
      stub.ops.push(["quickPick", "dispose"]);
    },
    accept(item) {
      picker.selectedItems = item === undefined ? [] : [item];
      accepted.fire();
    },
  };
  return picker;
}

export class MarkdownString {
  constructor(
    public value = "",
    public supportThemeIcons = false,
  ) {}
  supportHtml = false;
  appendMarkdown(text: string): this {
    this.value += text;
    return this;
  }
  appendText(text: string): this {
    this.value += text.replace(/[\\`*_{}[\]()#+\-.!|<>]/g, "\\$&");
    return this;
  }
}

export class ThemeColor {
  constructor(public id: string) {}
}

export class TabInputWebview {
  constructor(public viewType: string) {}
}

export class TabInputTerminal {}

export class TabInputText {
  constructor(public uri: unknown) {}
}

export class TabInputCustom {
  constructor(
    public uri: { toString(): string },
    public viewType: string,
  ) {}
}

export const TextEditorSelectionChangeKind = { Keyboard: 1, Mouse: 2, Command: 3 };

export const StatusBarAlignment = { Left: 1, Right: 2 };

export const ViewColumn = { Active: -1, Beside: -2, One: 1 };

export const ProgressLocation = { SourceControl: 1, Window: 10, Notification: 15 };

export interface StubWebviewPanel {
  viewType: string;
  title: string;
  visible: boolean;
  webview: StubWebviewView["webview"];
  reveal(column?: unknown, preserveFocus?: boolean): void;
  onDidDispose(listener: () => void): { dispose(): void };
  dispose(): void;
  /** Test helpers. */
  posted: unknown[];
  receive(message: unknown): void;
}

function createWebviewPanel(viewType: string, title: string): StubWebviewPanel {
  const view = createWebviewView();
  const disposed = new EventEmitter<void>();
  const panel: StubWebviewPanel = {
    viewType,
    title,
    visible: true,
    webview: view.webview,
    reveal: (column, preserveFocus) => void stub.ops.push([`panel:${viewType}`, "reveal", [column, preserveFocus]]),
    onDidDispose: disposed.event,
    dispose: () => {
      stub.ops.push([`panel:${viewType}`, "dispose"]);
      disposed.fire();
    },
    posted: view.posted,
    receive: view.receive,
  };
  stub.panels.push(panel);
  return panel;
}

export const Uri = {
  joinPath: (base: { fsPath: string }, ...parts: string[]) => ({ fsPath: [base.fsPath, ...parts].join("/"), path: [base.fsPath, ...parts].join("/") }),
  parse: (text: string) => ({ toString: () => text }),
  file: (p: string) => ({ scheme: "file", fsPath: p, path: p, toString: () => `file://${p}` }),
  from: (parts: { scheme: string; authority?: string; path?: string }) => {
    const text = `${parts.scheme}://${parts.authority ?? ""}${parts.path ?? ""}`;
    return { ...parts, toString: () => text };
  },
};

export interface StubWebviewView {
  webview: {
    options: unknown;
    html: string;
    cspSource: string;
    asWebviewUri(uri: { path: string }): string;
    postMessage(message: unknown): Promise<boolean>;
    onDidReceiveMessage(listener: (message: unknown) => void): { dispose(): void };
  };
  visible: boolean;
  badge: { value: number; tooltip: string } | undefined;
  onDidChangeVisibility(listener: () => void): { dispose(): void };
  onDidDispose(listener: () => void): { dispose(): void };
  /** Test helpers. */
  posted: unknown[];
  receive(message: unknown): void;
  setVisible(visible: boolean): void;
  dispose(): void;
}

export function createWebviewView(): StubWebviewView {
  const received = new EventEmitter<unknown>();
  const visibility = new EventEmitter<void>();
  const disposed = new EventEmitter<void>();
  const view: StubWebviewView = {
    webview: {
      options: undefined,
      html: "",
      cspSource: "vscode-webview://stub",
      asWebviewUri: (uri) => `https://stub.webview${uri.path}`,
      postMessage: (message) => {
        view.posted.push(message);
        return Promise.resolve(true);
      },
      onDidReceiveMessage: received.event,
    },
    visible: true,
    badge: undefined,
    onDidChangeVisibility: visibility.event,
    onDidDispose: disposed.event,
    posted: [],
    receive: (message) => received.fire(message),
    setVisible: (visible) => {
      view.visible = visible;
      visibility.fire();
    },
    dispose: () => disposed.fire(),
  };
  return view;
}

function recorded<T extends object>(target: string, props: string[], methods: string[]): T {
  const values: Record<string, unknown> = {};
  const obj: Record<string, unknown> = {};
  for (const prop of props) {
    Object.defineProperty(obj, prop, {
      get: () => values[prop],
      set: (value: unknown) => {
        values[prop] = value;
        stub.ops.push([target, `set:${prop}`, value]);
      },
    });
  }
  for (const method of methods) obj[method] = () => void stub.ops.push([target, method]);
  return obj as T;
}

export interface StubNotice {
  kind: string;
  message: string;
  modal: boolean;
  detail?: string;
  actions: string[];
}

function notify(kind: string) {
  return (message: string, ...rest: unknown[]) => {
    stub.ops.push(["window", kind, message]);
    const options = typeof rest[0] === "object" && rest[0] !== null ? (rest[0] as { modal?: boolean; detail?: string }) : undefined;
    const actions = rest.filter((item): item is string => typeof item === "string");
    const notice: StubNotice = { kind, message, modal: options?.modal === true, detail: options?.detail, actions };
    stub.notices.push(notice);
    const answer = stub.answerNotice ? stub.answerNotice(notice) : stub.notificationAnswer;
    return Promise.resolve(answer !== undefined && actions.includes(answer) ? answer : undefined);
  };
}

export const window = {
  /** A terminal a test can see created, written to and shown: each step is an op on `terminal:<name>`. */
  createTerminal: (options: { name?: string; cwd?: string }) => {
    const name = options.name ?? "terminal";
    stub.ops.push([`terminal:${name}`, "create", options]);
    return {
      name,
      sendText: (text: string, addNewLine?: boolean) => void stub.ops.push([`terminal:${name}`, "sendText", { text, addNewLine }]),
      show: (preserveFocus?: boolean) => void stub.ops.push([`terminal:${name}`, "show", preserveFocus]),
    };
  },
  createStatusBarItem: (id: string) =>
    recorded(`statusBar:${id}`, ["text", "tooltip", "backgroundColor", "color", "name", "command", "accessibilityInformation"], ["show", "hide", "dispose"]),
  createOutputChannel: (name: string) => ({
    appendLine: (line: string) => void stub.ops.push([`output:${name}`, "appendLine", line]),
    dispose: () => {},
  }),
  showInformationMessage: notify("info"),
  showWarningMessage: notify("warning"),
  showErrorMessage: notify("error"),
  /** An open dialog: answered by `stub.openDialog`, or dismissed without one; what it was asked is an op. */
  showOpenDialog: async (options: unknown) => {
    stub.ops.push(["window", "showOpenDialog", options]);
    return stub.openDialog?.(options)?.map((p) => ({ scheme: "file", fsPath: p, path: p }));
  },
  createQuickPick,
  /** A menu: answered by `stub.quickPick`, or dismissed without one. */
  showQuickPick: async (items: readonly unknown[] | Promise<readonly unknown[]>) => {
    stub.ops.push(["quickPick", "menu"]);
    return stub.quickPick?.(await items);
  },
  /** An input box: answered by `stub.inputBox`, or dismissed without one; what it was asked is an op. */
  showInputBox: async (options: unknown) => {
    stub.ops.push(["inputBox", "show", options]);
    return stub.inputBox?.(options);
  },
  /** A save dialog: answered by `stub.saveDialog`, or dismissed without one; what it was asked is an op. */
  showSaveDialog: async (options: unknown) => {
    stub.ops.push(["window", "showSaveDialog", options]);
    return stub.saveDialog?.(options);
  },
  /** Progress: each report is an op; `stub.cancelProgress` presses its Cancel. */
  withProgress: async <R>(options: unknown, task: (progress: { report(value: unknown): void }, token: { isCancellationRequested: boolean; onCancellationRequested: EventEmitter<void>["event"] }) => Promise<R>): Promise<R> => {
    stub.ops.push(["window", "withProgress", options]);
    let cancelled = false;
    const listening = stub.cancelProgress.event(() => (cancelled = true));
    const token = {
      get isCancellationRequested() {
        return cancelled;
      },
      onCancellationRequested: stub.cancelProgress.event,
    };
    try {
      return await task({ report: (value) => void stub.ops.push(["progress", "report", value]) }, token);
    } finally {
      listening.dispose();
    }
  },
  /** An editor on a document: an op naming its file. */
  showTextDocument: async (document: { uri?: { fsPath?: string } }) => {
    stub.ops.push(["window", "showTextDocument", document.uri?.fsPath]);
  },
  tabGroups: {
    get all() {
      return stub.groups;
    },
    get activeTabGroup() {
      return stub.activeGroup;
    },
    onDidChangeTabs: stub.focusChange.event,
    onDidChangeTabGroups: stub.focusChange.event,
  },
  get terminals() {
    return stub.terminals;
  },
  get activeTerminal() {
    return stub.activeTerminal;
  },
  get activeTextEditor() {
    return stub.activeTextEditor;
  },
  get state() {
    return { focused: stub.focused };
  },
  onDidOpenTerminal: stub.openTerminal.event,
  onDidCloseTerminal: stub.closeTerminal.event,
  onDidChangeActiveTerminal: stub.activeTerminalChange.event,
  onDidChangeTextEditorSelection: stub.selectionChange.event,
  onDidChangeWindowState: stub.focusChange.event,
  createWebviewPanel,
  registerWebviewViewProvider: (id: string, provider: unknown) => {
    stub.ops.push(["window", "registerWebviewViewProvider", id]);
    stub.webviewProviders.set(id, provider);
    return { dispose: () => void stub.webviewProviders.delete(id) };
  },
};

export const commands = {
  executeCommand: (command: string, ...args: unknown[]) => {
    stub.ops.push(["commands", command, args]);
    const handler = stub.commands.get(command);
    if (!handler) return Promise.reject(new Error(`command '${command}' not found`));
    try {
      return Promise.resolve(handler(...args));
    } catch (err) {
      return Promise.reject(err);
    }
  },
  registerCommand: (command: string, handler: (...args: unknown[]) => unknown) => {
    stub.commands.set(command, handler);
    return { dispose: () => void stub.commands.delete(command) };
  },
};

export const env = {
  remoteName: undefined as string | undefined,
  appName: "Visual Studio Code",
};

export const extensions = {
  getExtension: () => stub.extension,
};

export const workspace = {
  name: "stub-workspace",
  workspaceFolders: undefined as { uri: { fsPath: string; scheme?: string; with?(change: { path: string }): unknown } }[] | undefined,
  onDidChangeWorkspaceFolders: stub.foldersChange.event,
  /** A document for a file: an op naming it; a file that does not exist is refused, as VS Code refuses it. */
  openTextDocument: async (uri: { fsPath: string }) => {
    stub.ops.push(["workspace", "openTextDocument", uri.fsPath]);
    if (!fs.existsSync(uri.fsPath)) throw new Error(`cannot open ${uri.fsPath}`);
    return { uri };
  },
  getConfiguration: (section: string) => ({
    get: (key: string, fallback?: unknown) => stub.config[`${section}.${key}`] ?? fallback,
    /** A write to the settings: kept in `stub.config`, and an op with its target. */
    update: async (key: string, value: unknown, target?: unknown) => {
      stub.config[`${section}.${key}`] = value;
      stub.ops.push([`config:${section}`, "update", { key, value, target }]);
    },
  }),
  onDidChangeConfiguration: stub.configChange.event,
};

export const ConfigurationTarget = { Global: 1, Workspace: 2, WorkspaceFolder: 3 } as const;

/**
 * A globalState: values kept as VS Code keeps them (JSON, undefined
 * removes), each write and each `setKeysForSync` an op on `globalState`.
 */
export class StubMemento {
  readonly values = new Map<string, unknown>();
  /** What the last `setKeysForSync` was given. */
  keysForSync: readonly string[] | undefined;
  get<T>(key: string, fallback?: T): T | undefined {
    return this.values.has(key) ? (this.values.get(key) as T) : fallback;
  }
  keys(): readonly string[] {
    return [...this.values.keys()];
  }
  update(key: string, value: unknown): Promise<void> {
    stub.ops.push(["globalState", "update", key]);
    if (value === undefined) this.values.delete(key);
    else this.values.set(key, JSON.parse(JSON.stringify(value)));
    return Promise.resolve();
  }
  setKeysForSync(keys: readonly string[]): void {
    stub.ops.push(["globalState", "setKeysForSync", [...keys]]);
    this.keysForSync = [...keys];
  }
  /** Test helper: a value Settings Sync brings from another machine, which nothing announces. */
  pull(key: string, value: unknown): void {
    if (value === undefined) this.values.delete(key);
    else this.values.set(key, value);
  }
}
