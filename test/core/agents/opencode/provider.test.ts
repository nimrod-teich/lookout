import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { OpencodeProvider } from "../../../../src/core/agents/opencode/provider";
import type { NamedProcess, ProcessFinder } from "../../../../src/core/proc";

const NOW = Date.parse("2026-12-09T00:00:00.000Z");
const homes: string[] = [];

function home(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lookout-opencode-"));
  homes.push(dir);
  return dir;
}

function finder(pids: number[] = [7001]): ProcessFinder {
  return { find: (): NamedProcess[] => pids.map((pid) => ({ pid, args: ["opencode"], cwd: "/work/opencode", startedMs: NOW - 60_000 })) };
}

function database(dir: string): DatabaseSync {
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, "opencode.db"));
  db.exec(`CREATE TABLE session_v2 (
    id TEXT PRIMARY KEY, title TEXT, slug TEXT, directory TEXT NOT NULL,
    time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, time_idle INTEGER,
    time_archived INTEGER, time_suspended INTEGER, idle_outcome TEXT, model TEXT,
    parent_id TEXT, time_compacting INTEGER, time_busy INTEGER
  )`);
  return db;
}

function insert(db: DatabaseSync, row: { id: string; title?: string; directory?: string; updated: number; idle?: number | null; archived?: number | null; outcome?: string | null; model?: string; parent?: string; compacting?: number | null; busy?: number | null }): void {
  db.prepare("INSERT INTO session_v2 (id, title, slug, directory, time_created, time_updated, time_idle, time_archived, time_suspended, idle_outcome, model, parent_id, time_compacting, time_busy) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)").run(
    row.id,
    row.title ?? null,
    row.id,
    row.directory ?? "/work/opencode",
    row.updated - 1_000,
    row.updated,
    row.idle === undefined ? null : row.idle,
    row.archived ?? null,
    row.outcome ?? null,
    row.model ?? JSON.stringify({ id: "deepseek-v4", providerID: "opencode-go" }),
    row.parent ?? null,
    row.compacting ?? null,
    row.busy ?? null,
  );
}

afterEach(() => {
  for (const dir of homes.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("OpencodeProvider", () => {
  it("is opencode", () => {
    const provider = new OpencodeProvider(home(), finder([]));
    expect([provider.id, provider.label]).toEqual(["opencode", "opencode"]);
  });

  it("lists a session whose newest write is newer than its idle moment, and leaves idle ones to the earlier list", () => {
    const dir = home();
    const db = database(dir);
    insert(db, { id: "ses_working", title: "Fix the router", updated: NOW - 10_000, idle: NOW - 60_000 });
    insert(db, { id: "ses_idle", title: "Read the logs", updated: NOW - 120_000, idle: NOW - 100_000, outcome: "succeeded" });
    insert(db, { id: "ses_child", title: "A subagent's run", updated: NOW - 5_000, idle: NOW - 50_000, parent: "ses_working" });
    db.close();
    const provider = new OpencodeProvider(dir, finder());
    expect(provider.poll(NOW)).toEqual([
      expect.objectContaining({ agent: "opencode", id: "ses_working", pid: 7001, status: "working", title: "Fix the router", cwd: "/work/opencode", panel: false, model: "deepseek-v4" }),
    ]);
    const past = provider.past({ folders: [], all: true, limit: 20 }, new Set());
    expect(past.sessions.map((session) => [session.id, session.resumesIn])).toEqual([
      ["ses_working", "terminal"],
      ["ses_idle", "terminal"],
    ]);
  });

  it("leaves a finished turn alone even though opencode keeps its time_busy", () => {
    const dir = home();
    const db = database(dir);
    insert(db, { id: "ses_done", updated: NOW - 120_000, idle: NOW - 100_000, busy: NOW - 150_000, outcome: "succeeded" });
    db.close();
    const provider = new OpencodeProvider(dir, finder());
    expect(provider.poll(NOW)).toEqual([]);
    expect(provider.past({ folders: [], all: true, limit: 20 }, new Set()).sessions.map((session) => session.id)).toEqual(["ses_done"]);
  });

  it("counts a turn whose start is newer than its last idle moment", () => {
    const dir = home();
    const db = database(dir);
    insert(db, { id: "ses_turn", updated: NOW - 10_000, idle: NOW - 60_000, busy: NOW - 5_000 });
    db.close();
    expect(new OpencodeProvider(dir, finder()).poll(NOW)).toEqual([expect.objectContaining({ id: "ses_turn", status: "working" })]);
  });

  it("counts a compacting session as working", () => {
    const dir = home();
    const db = database(dir);
    insert(db, { id: "ses_compact", title: "Compacting", updated: NOW - 60_000, idle: NOW - 50_000, compacting: NOW - 10_000 });
    db.close();
    expect(new OpencodeProvider(dir, finder()).poll(NOW)).toEqual([expect.objectContaining({ id: "ses_compact", status: "working" })]);
  });

  it("resumes with the session id in its own folder", () => {
    const dir = home();
    const db = database(dir);
    insert(db, { id: "ses_one", updated: NOW - 1_000, directory: "/work/one" });
    db.close();
    expect(new OpencodeProvider(dir, finder([])).resumeCommand("ses_one")).toEqual({ args: ["opencode", "--session", "ses_one"], cwd: "/work/one" });
  });

  it("finds nothing while no opencode process runs", () => {
    const dir = home();
    const db = database(dir);
    insert(db, { id: "ses_one", updated: NOW - 1_000 });
    db.close();
    expect(new OpencodeProvider(dir, finder([])).poll(NOW)).toEqual([]);
  });
});
