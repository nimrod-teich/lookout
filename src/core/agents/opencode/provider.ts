import * as fs from "node:fs";
import { within } from "../../folders";
import { branchAt } from "../../git";
import type { NamedProcess, ProcessFinder } from "../../proc";
import { openReadOnly } from "../../sqlite";
import type { AgentProvider, AgentSession, PastList, PastScope, PastSession, ResumeCommand } from "../agent";
import { OPENCODE, opencodeDb } from "./paths";

/** A session row of opencode's database, as far as Lookout reads it. */
interface SessionRow {
  id: string;
  title: string | null;
  slug: string | null;
  directory: string;
  time_created: number;
  time_updated: number;
  time_idle: number | null;
  time_archived: number | null;
  time_suspended: number | null;
  idle_outcome: string | null;
  model: string | null;
  /** Added by opencode 2.3 and later: set while a turn runs. */
  time_busy?: number | null;
  /** Set while the session compacts its history, which is work too. */
  time_compacting?: number | null;
  /** Set on a subagent's session; only root sessions are conversations. */
  parent_id?: string | null;
}

const BASE_COLUMNS = "id, title, slug, directory, time_created, time_updated, time_idle, time_archived, time_suspended, idle_outcome, model";

interface Schema {
  columns: string;
  hasBusy: boolean;
  hasCompacting: boolean;
  hasParent: boolean;
}

/** Runs one read-only query and closes the database again; none when it cannot be opened. */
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

/** The session table's columns, probed because opencode migrates its schema between releases. */
function schemaOf(file: string): Schema {
  const db = openReadOnly(file);
  if (!db) return { columns: BASE_COLUMNS, hasBusy: false, hasCompacting: false, hasParent: false };
  try {
    const names = new Set(
      (db.prepare("PRAGMA table_info(session_v2)").all() as { name?: unknown }[])
        .map((row) => row.name)
        .filter((name): name is string => typeof name === "string"),
    );
    const optional = ["time_busy", "time_compacting"].filter((name) => names.has(name));
    return {
      columns: optional.length ? `${BASE_COLUMNS}, ${optional.join(", ")}` : BASE_COLUMNS,
      hasBusy: names.has("time_busy"),
      hasCompacting: names.has("time_compacting"),
      hasParent: names.has("parent_id"),
    };
  } catch {
    return { columns: BASE_COLUMNS, hasBusy: false, hasCompacting: false, hasParent: false };
  } finally {
    db.close();
  }
}

/** Only a session with no parent is a conversation: a child is a subagent's run. */
function rootOnly(schema: Schema): string {
  return schema.hasParent ? " AND parent_id IS NULL" : "";
}

function modelOf(raw: string | null): string | undefined {  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as { id?: unknown };
    return typeof parsed.id === "string" && parsed.id ? parsed.id : undefined;
  } catch {
    return undefined;
  }
}

function titleOf(row: SessionRow): string {
  return row.title?.trim() || row.slug?.trim() || `opencode ${row.id.slice(-6)}`;
}

/**
 * opencode: its sessions live in one SQLite database, written by the
 * background service or a standalone run. A session is working while its
 * newest write is newer than the moment it last went idle; pending messages
 * count as work. The `opencode` program in a terminal is the live process a
 * session is placed with.
 */
export class OpencodeProvider implements AgentProvider {
  readonly id = OPENCODE;
  readonly label = "opencode";

  constructor(
    private readonly home: string,
    private readonly finder: ProcessFinder,
  ) {}

  poll(now: number): AgentSession[] {
    const processes = this.finder.find();
    if (processes.length === 0) return [];
    const newest = [...processes].sort((a, b) => (b.startedMs ?? 0) - (a.startedMs ?? 0))[0] as NamedProcess;
    const schema = schemaOf(opencodeDb(this.home));
    const working = [
      // `time_busy` is when the current or last turn started, and opencode never clears it:
      // it means a turn is running only while it is newer than the last idle moment.
      ...(schema.hasBusy ? ["time_busy > COALESCE(time_idle, 0)"] : []),
      ...(schema.hasCompacting ? ["time_compacting IS NOT NULL"] : []),
      "time_idle IS NULL",
      "time_updated > time_idle",
    ];
    const rows = query<SessionRow>(
      opencodeDb(this.home),
      `SELECT ${schema.columns} FROM session_v2 WHERE time_archived IS NULL AND time_suspended IS NULL${rootOnly(schema)} AND (${working.join(" OR ")}) ORDER BY time_updated DESC LIMIT 50`,
    );
    return rows.map((row) => this.session(row, processes.find((process) => process.cwd === row.directory) ?? newest, now));
  }

  /** The sessions that are not running, newest first: those of the window's folders, or every one. */
  past(scope: PastScope, exclude: ReadonlySet<string>): PastList {
    const limit = Math.min(2_000, Math.max(scope.limit * 20, 200));
    const schema = schemaOf(opencodeDb(this.home));
    const rows = query<SessionRow>(
      opencodeDb(this.home),
      `SELECT ${schema.columns} FROM session_v2 WHERE time_archived IS NULL${rootOnly(schema)} ORDER BY time_updated DESC LIMIT ?`,
      [limit],
    );
    const selected = rows.filter((row) => !exclude.has(row.id) && (scope.all || within(row.directory, scope.folders)));
    const sessions = selected.slice(0, scope.limit).map((row) => this.pastSession(row));
    const also = scope.also?.length
      ? query<SessionRow>(opencodeDb(this.home), `SELECT ${schema.columns} FROM session_v2 WHERE id IN (${scope.also.map(() => "?").join(",")})`, scope.also)
          .filter((row) => !exclude.has(row.id) && !selected.slice(0, scope.limit).some((picked) => picked.id === row.id))
          .map((row) => this.pastSession(row))
      : [];
    return { sessions, capped: selected.length > sessions.length || rows.length >= limit, incomplete: false, also };
  }

  /** `opencode --session <id>`, in the folder the session worked in. */
  resumeCommand(id: string): ResumeCommand | undefined {
    const schema = schemaOf(opencodeDb(this.home));
    const row = query<SessionRow>(opencodeDb(this.home), `SELECT ${schema.columns} FROM session_v2 WHERE id = ?`, [id])[0];
    if (!row) return undefined;
    return { args: ["opencode", "--session", id], cwd: row.directory || this.home };
  }

  /** opencode writes to its database and its WAL; the folder is watched, the files and all. */
  watch(listener: () => void): { dispose(): void } | undefined {
    try {
      const watcher = fs.watch(this.home, { persistent: false }, () => listener());
      watcher.on("error", () => watcher.close());
      return { dispose: () => watcher.close() };
    } catch {
      return undefined;
    }
  }

  private session(row: SessionRow, process: NamedProcess, now: number): AgentSession {
    const working =
      (row.time_busy != null && row.time_busy > (row.time_idle ?? 0)) ||
      row.time_compacting != null ||
      row.time_idle === null ||
      row.time_updated > row.time_idle;
    const since = row.time_updated || row.time_created;
    return {
      agent: this.id,
      id: row.id,
      pid: process.pid,
      status: working ? "working" : "idle",
      evidence: { source: "session file", at: since, note: "opencode's session database" },
      lastWriteAt: since,
      since: Math.min(since, now),
      title: titleOf(row),
      cwd: row.directory,
      panel: false,
      branch: row.directory ? branchAt(row.directory) : undefined,
      model: modelOf(row.model),
    };
  }

  private pastSession(row: SessionRow): PastSession {
    return {
      agent: this.id,
      id: row.id,
      cwd: row.directory,
      title: titleOf(row),
      resumable: true,
      modifiedAt: row.time_updated || row.time_created,
      resumesIn: "terminal",
    };
  }
}
