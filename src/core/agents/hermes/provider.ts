import * as fs from "node:fs";
import * as os from "node:os";
import { within } from "../../folders";
import { branchAt } from "../../git";
import { openReadOnly } from "../../sqlite";
import type { ProcessTable } from "../../proc";
import type { AgentProvider, AgentSession, AgentStatus, PastList, PastScope, PastSession, ResumeCommand } from "../agent";
import { HERMES, hermesSources, type HermesSource } from "./paths";

/** A session row of Hermes's state database, as far as Lookout reads it. */
interface Row {
  id: string;
  source: string;
  title: string | null;
  display_name: string | null;
  cwd: string | null;
  model: string | null;
  started_at: number;
  ended_at: number | null;
  last_activity_at: number | null;
  last_activity_description: string | null;
  archived: number;
  hidden: number;
  profile_name: string | null;
}

interface ActiveEntry {
  session_id?: unknown;
  pid?: unknown;
  /** When the process started, epoch seconds; a pid can be reused. */
  process_start_time?: unknown;
  surface?: unknown;
}

const COLUMNS = "id, source, title, display_name, cwd, model, started_at, ended_at, last_activity_at, last_activity_description, archived, hidden, profile_name";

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

/** The gateway's live entries, one per session; unreadable ones count as none. */
function activeEntries(file: string): ActiveEntry[] {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as { entries?: unknown };
    return Array.isArray(parsed.entries) ? (parsed.entries as ActiveEntry[]) : [];
  } catch {
    return [];
  }
}

function titleOf(row: Row): string {
  return row.title?.trim() || row.display_name?.trim() || row.id;
}

function msOf(seconds: number | null | undefined): number | undefined {
  return typeof seconds === "number" && Number.isFinite(seconds) ? Math.round(seconds * 1_000) : undefined;
}

/**
 * Hermes writes both the user's waits and its own model waits into
 * `last_activity_description` ("waiting for provider response"). Only a wait
 * that names the user, input, clarification, approval or permission means the
 * user owes something.
 */
const WAITING = /wait(?:ing)?\s+(?:for\s+)?(?:the\s+)?(?:user|you|input|clarif\w*|approval|permission)|needs?\s+(?:you|input|approval|permission)|(?:approval|permission)\s+(?:needed|required|requested)/i;

function statusOf(row: Row, lease: boolean): AgentStatus {
  const activity = row.last_activity_description ?? "";
  if (WAITING.test(activity)) return "waiting";
  if (lease || /running|working|in progress|command/i.test(activity)) return "working";
  return "idle";
}

function modifiedOf(row: Row): number {
  return msOf(row.last_activity_at) ?? msOf(row.ended_at) ?? msOf(row.started_at) ?? 0;
}

/**
 * Nous Research's Hermes Agent: every session, CLI, desktop, gateway and
 * subagent, in one SQLite database per profile; the live ones are the
 * gateway's `active_sessions.json` and the turns held in
 * `session_turn_leases`. Cron runs are left out of the earlier list: Hermes
 * records thousands of them, and they are not conversations the user opens.
 */
export class HermesProvider implements AgentProvider {
  readonly id = HERMES;
  readonly label = "Hermes";

  constructor(
    private readonly home: string,
    private readonly proc: ProcessTable,
  ) {}

  poll(now: number): AgentSession[] {
    const sessions: AgentSession[] = [];
    const seen = new Set<string>();
    for (const source of hermesSources(this.home)) {
      for (const entry of activeEntries(source.active)) {
        if (typeof entry.session_id !== "string" || entry.session_id === "" || seen.has(entry.session_id)) continue;
        const pid = typeof entry.pid === "number" ? entry.pid : 0;
        if (pid > 0 && !this.isLive(pid, entry.process_start_time)) continue;
        const row = query<Row>(source.db, `SELECT ${COLUMNS} FROM sessions WHERE id = ?`, [entry.session_id])[0];
        if (!row || row.source === "cron") continue;
        seen.add(row.id);
        const lease = query<{ conversation_id: string }>(source.db, `SELECT conversation_id FROM session_turn_leases WHERE conversation_id = ? AND expires_at > ?`, [row.id, now / 1_000]).length > 0;
        const at = msOf(row.last_activity_at) ?? msOf(row.started_at) ?? now;
        sessions.push({
          agent: this.id,
          id: row.id,
          pid,
          status: statusOf(row, lease),
          evidence: { source: "session file", at, note: "Hermes's session database and active-session list" },
          lastWriteAt: at,
          since: at,
          title: titleOf(row),
          cwd: row.cwd ?? "",
          // The desktop app is not a VS Code panel; the panel adapter opens it.
          panel: true,
          external: true,
          branch: row.cwd ? branchAt(row.cwd) : undefined,
          model: row.model ?? undefined,
        } satisfies AgentSession);
      }
    }
    return sessions;
  }

  past(scope: PastScope, exclude: ReadonlySet<string>): PastList {
    const limit = Math.min(2_000, Math.max(scope.limit * 20, 200));
    const rows: Row[] = [];
    for (const source of hermesSources(this.home)) {
      rows.push(...query<Row>(source.db, `SELECT ${COLUMNS} FROM sessions WHERE archived = 0 AND hidden = 0 AND source <> 'cron' ORDER BY COALESCE(last_activity_at, ended_at, started_at) DESC LIMIT ?`, [limit]));
    }
    const unique = [...new Map(rows.map((row) => [row.id, row])).values()].sort((a, b) => modifiedOf(b) - modifiedOf(a));
    const selected = unique.filter((row) => !exclude.has(row.id) && (scope.all || !row.cwd || within(row.cwd, scope.folders)));
    const sessions = selected.slice(0, scope.limit).map((row) => this.pastSession(row));
    const also = scope.also?.length
      ? this.rowsByIds(scope.also).filter((row) => !exclude.has(row.id) && !sessions.some((picked) => picked.id === row.id)).map((row) => this.pastSession(row))
      : [];
    return { sessions, capped: selected.length > sessions.length || unique.length >= limit, incomplete: false, also };
  }

  /** `hermes --tui --resume <id>`, in the session's folder when it recorded one. */
  resumeCommand(id: string): ResumeCommand | undefined {
    const found = this.findRow(id);
    if (!found) return undefined;
    const profile = found.row.profile_name?.trim() || found.source.profile;
    const args = ["hermes", ...(profile && profile !== "default" ? ["-p", profile] : []), "--tui", "--resume", id];
    return { args, cwd: found.row.cwd || os.homedir() };
  }

  /** The live lists and the session databases, all watched. */
  watch(listener: () => void): { dispose(): void } | undefined {
    const watchers: fs.FSWatcher[] = [];
    for (const source of hermesSources(this.home)) {
      for (const file of [source.active, source.db, `${source.db}-wal`]) {
        try {
          const watcher = fs.watch(file, { persistent: false }, () => listener());
          watcher.on("error", () => watcher.close());
          watchers.push(watcher);
        } catch {
          // The file is not there yet, or the platform cannot watch it.
        }
      }
    }
    return watchers.length ? { dispose: () => watchers.forEach((watcher) => watcher.close()) } : undefined;
  }

  /** The entry's process is still the one Hermes started, not a reused pid. */
  private isLive(pid: number, started: unknown): boolean {
    const info = this.proc.get(pid);
    if (!info) return false;
    if (typeof started !== "number" || info.startedMs === undefined) return true;
    // Hermes records the start in epoch seconds; process lists give it to the second.
    return Math.abs(info.startedMs / 1_000 - started) <= 2;
  }

  private rowsByIds(ids: readonly string[]): Row[] {
    const rows: Row[] = [];
    for (const source of hermesSources(this.home)) {
      rows.push(...query<Row>(source.db, `SELECT ${COLUMNS} FROM sessions WHERE id IN (${ids.map(() => "?").join(",")})`, ids));
    }
    return [...new Map(rows.map((row) => [row.id, row])).values()];
  }

  private findRow(id: string): { row: Row; source: HermesSource } | undefined {
    for (const source of hermesSources(this.home)) {
      const row = query<Row>(source.db, `SELECT ${COLUMNS} FROM sessions WHERE id = ?`, [id])[0];
      if (row) return { row, source };
    }
    return undefined;
  }

  private pastSession(row: Row): PastSession {
    return {
      agent: this.id,
      id: row.id,
      cwd: row.cwd ?? "",
      title: titleOf(row),
      resumable: true,
      modifiedAt: modifiedOf(row),
      resumesIn: "terminal",
    };
  }
}
