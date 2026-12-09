import * as fs from "node:fs";
import * as os from "node:os";
import { fileURLToPath } from "node:url";
import { within } from "../../folders";
import { branchAt } from "../../git";
import type { ProcessFinder } from "../../proc";
import { openReadOnly } from "../../sqlite";
import type { AgentProvider, AgentSession, AgentStatus, PastList, PastScope, PastSession, ResumeCommand } from "../agent";
import { agyBinary, ANTIGRAVITY, summariesDb } from "./paths";

/** A conversation row of Antigravity's summaries database, as far as Lookout reads it. */
interface Row {
  conversation_id: string;
  title: string | null;
  last_modified_time: string | null;
  workspace_uris: string | null;
  status: string;
  not_fully_idle: number;
  killed: number;
  last_user_input_time: string | null;
  agent_name: string | null;
}

const COLUMNS = "conversation_id, title, last_modified_time, workspace_uris, status, not_fully_idle, killed, last_user_input_time, agent_name";

function query<T>(file: string, sql: string, params: readonly unknown[] = []): T[] {
  const db = openReadOnly(file);
  if (!db) return [];
  try {
    return db.prepare(sql).all(...params) as T[];
  } catch {
    return [];
  } finally {
    db.close();
  }
}

/** A SQLite datetime (`2026-12-07 06:50:55.359207+00:00`) as epoch ms. */
function timeOf(value: string | null | undefined): number | undefined {
  if (!value) return undefined;
  const text = value.includes("T") ? value : value.replace(" ", "T");
  const ms = Date.parse(text);
  return Number.isFinite(ms) ? ms : undefined;
}

/** The first `file://` workspace of a conversation, as a path. */
function cwdOf(raw: string | null): string {
  if (!raw) return "";
  try {
    const uris = JSON.parse(raw) as unknown;
    if (!Array.isArray(uris)) return "";
    for (const uri of uris) {
      if (typeof uri !== "string" || !uri.startsWith("file://")) continue;
      try {
        return fileURLToPath(uri);
      } catch {
        // Not a file URI: the next one may be.
      }
    }
  } catch {
    // No workspace recorded.
  }
  return "";
}

function titleOf(row: Row): string {
  return row.title?.trim() || row.conversation_id;
}

/** Only a conversation with no parent is one the user opened; deeper ones are subagents' runs. */
function rootOnly(file: string): string {
  const db = openReadOnly(file);
  if (!db) return "";
  try {
    const columns = db.prepare("PRAGMA table_info(conversation_summaries)").all() as { name?: unknown }[];
    return columns.some((column) => column.name === "nesting_depth") ? " AND COALESCE(nesting_depth, 0) = 0" : "";
  } catch {
    return "";
  } finally {
    db.close();
  }
}

/** A run status is trusted only while the conversation is still being written: an app killed mid-run leaves the last status behind. */
const RECENT_MS = 60 * 60_000;

/** A run status that means work is under way; `UNSPECIFIED` is only a default, not a run. */
function runningStatus(status: string | null | undefined): boolean {
  return /RUNNING|BUSY|CANCELING/i.test(status ?? "");
}

function activeStatus(row: Row): AgentStatus {
  return /WAIT|PERMISSION|APPROVAL|QUESTION/i.test(row.status || "") ? "waiting" : "working";
}

function fresh(row: Row, now: number): boolean {
  const at = timeOf(row.last_modified_time) ?? timeOf(row.last_user_input_time);
  return at !== undefined && now - at <= RECENT_MS;
}

/**
 * Google Antigravity: the conversations the IDE records in its summaries
 * database, with the run status it writes there. A conversation that is not
 * running is resumed with `agy --conversation <id>` in its workspace.
 */
export class AntigravityProvider implements AgentProvider {
  readonly id = ANTIGRAVITY;
  readonly label = "Antigravity";

  constructor(
    private readonly home: string,
    private readonly finder: ProcessFinder,
  ) {}

  poll(now: number): AgentSession[] {
    // Only the hub runs conversations; `agy --conversation` (which Lookout itself starts) does not.
    const processes = this.finder.find().filter((process) => process.args.includes("--hub"));
    // No hub is running: whatever status the database still holds is a leftover, not a run.
    if (processes.length === 0) return [];
    const process = [...processes].sort((a, b) => (b.startedMs ?? 0) - (a.startedMs ?? 0))[0];
    const db = summariesDb(this.home);
    const rows = query<Row>(
      db,
      `SELECT ${COLUMNS} FROM conversation_summaries WHERE killed = 0${rootOnly(db)} AND (not_fully_idle = 1 OR status LIKE '%RUNNING%' OR status LIKE '%BUSY%' OR status LIKE '%CANCELING%') ORDER BY last_modified_time DESC LIMIT 20`,
    );
    if (rows.length === 0) return [];
    return rows
      .filter((row) => (row.not_fully_idle === 1 || runningStatus(row.status)) && fresh(row, now))
      .map((row) => {
      const at = timeOf(row.last_modified_time) ?? timeOf(row.last_user_input_time) ?? now;
      return {
        agent: this.id,
        id: row.conversation_id,
        pid: process?.pid ?? 0,
        status: activeStatus(row),
        evidence: { source: "session file", at, note: "Antigravity's conversation database" },
        lastWriteAt: at,
        since: at,
        title: titleOf(row),
        cwd: cwdOf(row.workspace_uris),
        // The IDE is not a VS Code panel Lookout can reach; the panel adapter opens the app.
        panel: true,
        external: true,
        branch: cwdOf(row.workspace_uris) ? branchAt(cwdOf(row.workspace_uris)) : undefined,
      } satisfies AgentSession;
    });
  }

  past(scope: PastScope, exclude: ReadonlySet<string>): PastList {
    const limit = Math.min(2_000, Math.max(scope.limit * 20, 200));
    const db = summariesDb(this.home);
    const rows = query<Row>(db, `SELECT ${COLUMNS} FROM conversation_summaries WHERE killed = 0${rootOnly(db)} ORDER BY last_modified_time DESC LIMIT ?`, [limit]);
    const selected = rows.filter((row) => !exclude.has(row.conversation_id) && (scope.all || within(cwdOf(row.workspace_uris), scope.folders)));
    const sessions = selected.slice(0, scope.limit).map((row) => this.pastSession(row));
    const also = scope.also?.length
      ? query<Row>(summariesDb(this.home), `SELECT ${COLUMNS} FROM conversation_summaries WHERE conversation_id IN (${scope.also.map(() => "?").join(",")})`, scope.also)
          .filter((row) => !exclude.has(row.conversation_id) && !sessions.some((picked) => picked.id === row.conversation_id))
          .map((row) => this.pastSession(row))
      : [];
    return { sessions, capped: selected.length > sessions.length || rows.length >= limit, incomplete: false, also };
  }

  /** `agy --conversation <id>`, in the conversation's workspace. */
  resumeCommand(id: string): ResumeCommand | undefined {
    const row = query<Row>(summariesDb(this.home), `SELECT ${COLUMNS} FROM conversation_summaries WHERE conversation_id = ?`, [id])[0];
    if (!row) return undefined;
    const binary = fs.existsSync(agyBinary(this.home)) ? agyBinary(this.home) : "agy";
    return { args: [binary, "--conversation", id], cwd: cwdOf(row.workspace_uris) || os.homedir() };
  }

  watch(listener: () => void): { dispose(): void } | undefined {
    try {
      const watcher = fs.watch(this.home, { persistent: false }, () => listener());
      watcher.on("error", () => watcher.close());
      return { dispose: () => watcher.close() };
    } catch {
      return undefined;
    }
  }

  private pastSession(row: Row): PastSession {
    const cwd = cwdOf(row.workspace_uris);
    return {
      agent: this.id,
      id: row.conversation_id,
      cwd,
      title: titleOf(row),
      resumable: true,
      modifiedAt: timeOf(row.last_modified_time) ?? timeOf(row.last_user_input_time) ?? 0,
      resumesIn: "terminal",
    };
  }
}
