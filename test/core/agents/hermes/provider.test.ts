import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { HermesProvider } from "../../../../src/core/agents/hermes/provider";
import type { ProcessTable } from "../../../../src/core/proc";

const NOW = Date.parse("2026-12-09T00:00:00.000Z");
const homes: string[] = [];

function home(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lookout-hermes-"));
  homes.push(dir);
  return dir;
}

function database(dir: string, name = "state.db"): DatabaseSync {
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, name));
  db.exec(`CREATE TABLE sessions (
    id TEXT PRIMARY KEY, source TEXT NOT NULL, title TEXT, display_name TEXT, cwd TEXT, model TEXT,
    started_at REAL NOT NULL, ended_at REAL, last_activity_at REAL, last_activity_description TEXT,
    archived INTEGER DEFAULT 0, hidden INTEGER DEFAULT 0, profile_name TEXT
  )`);
  db.exec("CREATE TABLE session_turn_leases (conversation_id TEXT PRIMARY KEY, expires_at REAL NOT NULL)");
  return db;
}

function insert(db: DatabaseSync, row: { id: string; source?: string; title?: string; cwd?: string; started: number; updated?: number; ended?: number | null; activity?: string; archived?: number; hidden?: number; profile?: string | null }): void {
  db.prepare(`INSERT INTO sessions (id, source, title, display_name, cwd, model, started_at, ended_at, last_activity_at, last_activity_description, archived, hidden, profile_name)
    VALUES (?, ?, ?, NULL, ?, 'deepseek-v4', ?, ?, ?, ?, ?, ?, ?)`).run(
    row.id,
    row.source ?? "desktop",
    row.title ?? null,
    row.cwd ?? null,
    row.started,
    row.ended === undefined ? null : row.ended,
    row.updated === undefined ? null : row.updated,
    row.activity ?? null,
    row.archived ?? 0,
    row.hidden ?? 0,
    row.profile ?? null,
  );
}

function active(dir: string, entries: unknown[]): void {
  fs.mkdirSync(path.join(dir, "runtime"), { recursive: true });
  fs.writeFileSync(path.join(dir, "runtime", "active_sessions.json"), JSON.stringify({ entries }));
}

/** A process table: a pid present here is alive, with the start time given. */
function table(live: Record<number, { startedMs?: number }> = {}): ProcessTable {
  return { get: (pid) => live[pid] ?? null, pidDomain: () => undefined };
}

afterEach(() => {
  for (const dir of homes.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("HermesProvider", () => {
  it("is Hermes", () => {
    const provider = new HermesProvider(home(), table());
    expect([provider.id, provider.label]).toEqual(["hermes", "Hermes"]);
  });

  it("lists a live session whose turn lease is held, and does not list cron runs", () => {
    const dir = home();
    const db = database(dir);
    insert(db, { id: "live-1", title: "Fix the deploy", cwd: "/work/deploy", started: 1_796_000_000, updated: 1_796_000_100, activity: "terminal command running" });
    insert(db, { id: "cron-1", source: "cron", title: "Nightly", started: 1_796_000_000, updated: 1_796_000_100 });
    db.prepare("INSERT INTO session_turn_leases (conversation_id, expires_at) VALUES ('live-1', ?)").run(NOW / 1_000 + 60);
    db.close();
    active(dir, [{ session_id: "live-1", pid: 4242, process_start_time: 1_796_000_000 }]);
    const provider = new HermesProvider(dir, table({ 4242: { startedMs: 1_796_000_000_000 } }));
    expect(provider.poll(NOW)).toEqual([
      expect.objectContaining({ agent: "hermes", id: "live-1", pid: 4242, status: "working", title: "Fix the deploy", cwd: "/work/deploy", panel: true, external: true }),
    ]);
    const past = provider.past({ folders: [], all: true, limit: 20 }, new Set(["live-1"]));
    expect(past.sessions.map((session) => session.id)).toEqual([]);
  });

  it("calls a live session waiting only when its activity waits on the user", () => {
    const dir = home();
    const db = database(dir);
    insert(db, { id: "live-2", title: "Ask", started: 1_796_000_000, updated: 1_796_000_100, activity: "waiting for user clarify response" });
    db.close();
    active(dir, [{ session_id: "live-2", pid: 4243, process_start_time: 1_796_000_000 }]);
    expect(new HermesProvider(dir, table({ 4243: { startedMs: 1_796_000_000_000 } })).poll(NOW)[0]).toMatchObject({ status: "waiting" });
  });

  it("does not call a wait on the model a wait on the user", () => {
    const dir = home();
    const db = database(dir);
    insert(db, { id: "live-3", title: "Thinking", started: 1_796_000_000, updated: 1_796_000_100, activity: "⏳ waiting on the model for 60s" });
    db.prepare("INSERT INTO session_turn_leases (conversation_id, expires_at) VALUES ('live-3', ?)").run(NOW / 1_000 + 60);
    db.close();
    active(dir, [{ session_id: "live-3", pid: 4244, process_start_time: 1_796_000_000 }]);
    expect(new HermesProvider(dir, table({ 4244: { startedMs: 1_796_000_000_000 } })).poll(NOW)[0]).toMatchObject({ status: "working" });
  });

  it("leaves out an entry whose process is gone, or whose pid now starts a different process", () => {
    const dir = home();
    const db = database(dir);
    insert(db, { id: "live-dead", title: "Gone", started: 1_796_000_000, updated: 1_796_000_100 });
    insert(db, { id: "live-reused", title: "Reused", started: 1_796_000_000, updated: 1_796_000_100 });
    db.close();
    active(dir, [
      { session_id: "live-dead", pid: 5000, process_start_time: 1_796_000_000 },
      { session_id: "live-reused", pid: 5001, process_start_time: 1_796_000_000 },
    ]);
    const provider = new HermesProvider(dir, table({ 5001: { startedMs: 1_799_000_000_000 } }));
    expect(provider.poll(NOW)).toEqual([]);
  });

  it("unions profiles for the earlier list and resumes a profile's session with -p", () => {
    const dir = home();
    const main = database(dir);
    insert(main, { id: "main-1", title: "Main session", cwd: "/work/main", started: 1_796_000_000, updated: 1_796_000_100 });
    main.close();
    const profile = database(path.join(dir, "profiles", "engineer"));
    insert(profile, { id: "eng-1", title: "Engineer session", cwd: "/work/eng", started: 1_796_000_200, updated: 1_796_000_300, profile: "engineer" });
    profile.close();
    const provider = new HermesProvider(dir, table());
    expect(provider.past({ folders: [], all: true, limit: 20 }, new Set()).sessions.map((session) => session.id)).toEqual(["eng-1", "main-1"]);
    expect(provider.resumeCommand("eng-1")).toEqual({ args: ["hermes", "-p", "engineer", "--tui", "--resume", "eng-1"], cwd: "/work/eng" });
    expect(provider.resumeCommand("main-1")).toEqual({ args: ["hermes", "--tui", "--resume", "main-1"], cwd: "/work/main" });
  });
});
