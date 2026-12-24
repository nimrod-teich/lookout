import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { AntigravityProvider } from "../../../../src/core/agents/antigravity/provider";
import type { NamedProcess, ProcessFinder } from "../../../../src/core/proc";

const NOW = Date.parse("2026-12-09T00:00:00.000Z");
const homes: string[] = [];

function home(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lookout-antigravity-"));
  homes.push(dir);
  return dir;
}

function finder(pids: number[] = [7101], args: string[] = ["agy", "--hub"]): ProcessFinder {
  return { find: (): NamedProcess[] => pids.map((pid) => ({ pid, args, startedMs: NOW - 60_000 })) };
}

function database(dir: string): DatabaseSync {
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, "conversation_summaries.db"));
  db.exec(`CREATE TABLE conversation_summaries (
    conversation_id TEXT PRIMARY KEY, title TEXT, preview TEXT, step_count INTEGER,
    last_modified_time TEXT, workspace_uris TEXT, status TEXT, source TEXT, project_id TEXT,
    agent_name TEXT, parent_conversation_id TEXT, nesting_depth INTEGER, battle_id TEXT,
    winning_conversation_id TEXT, not_fully_idle NUMERIC, killed NUMERIC,
    last_user_input_time TEXT, last_user_input_step_index INTEGER, app_data_dir TEXT,
    raw_summary BLOB, group_id TEXT
  )`);
  return db;
}

function insert(db: DatabaseSync, row: { id: string; title: string; time: string; workspace: string; status: string; running?: boolean; depth?: number }): void {
  db.prepare(`INSERT INTO conversation_summaries (conversation_id, title, preview, last_modified_time, workspace_uris, status, agent_name, not_fully_idle, killed, nesting_depth)
    VALUES (?, ?, '', ?, ?, ?, 'antigravity', ?, 0, ?)`).run(
    row.id,
    row.title,
    row.time,
    JSON.stringify([row.workspace]),
    row.status,
    row.running ? 1 : 0,
    row.depth ?? 0,
  );
}

afterEach(() => {
  for (const dir of homes.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("AntigravityProvider", () => {
  it("is Antigravity", () => {
    const provider = new AntigravityProvider(home(), finder([]));
    expect([provider.id, provider.label]).toEqual(["antigravity", "Antigravity"]);
  });

  it("lists a running conversation, and keeps idle ones for the earlier list", () => {
    const dir = home();
    const db = database(dir);
    insert(db, { id: "c-running", title: "Refactor the parser", time: "2026-12-08T23:55:00.000000+00:00", workspace: "file:///work/parser", status: "CASCADE_RUN_STATUS_RUNNING", running: true });
    insert(db, { id: "c-idle", title: "Write the report", time: "2026-12-08T20:00:00.000000+00:00", workspace: "file:///work/report", status: "CASCADE_RUN_STATUS_IDLE" });
    db.close();
    const provider = new AntigravityProvider(dir, finder());
    expect(provider.poll(NOW)).toEqual([
      expect.objectContaining({ agent: "antigravity", id: "c-running", pid: 7101, status: "working", title: "Refactor the parser", cwd: "/work/parser", panel: true, external: true }),
    ]);
    const past = provider.past({ folders: [], all: true, limit: 20 }, new Set());
    expect(past.sessions.map((session) => session.id)).toEqual(["c-running", "c-idle"]);
    expect(past.sessions[0]).toMatchObject({ resumesIn: "terminal", resumable: true });
  });

  it("leaves an unspecified status out of the running ones", () => {
    const dir = home();
    const db = database(dir);
    insert(db, { id: "c-unset", title: "Never started", time: "2026-12-08T20:00:00.000000+00:00", workspace: "file:///work/unset", status: "CASCADE_RUN_STATUS_UNSPECIFIED" });
    db.close();
    const provider = new AntigravityProvider(dir, finder());
    expect(provider.poll(NOW)).toEqual([]);
    expect(provider.past({ folders: [], all: true, limit: 20 }, new Set()).sessions.map((session) => session.id)).toEqual(["c-unset"]);
  });

  it("leaves a subagent's nested conversation out", () => {
    const dir = home();
    const db = database(dir);
    insert(db, { id: "c-root", title: "Root", time: "2026-12-08T23:56:00.000000+00:00", workspace: "file:///work/root", status: "CASCADE_RUN_STATUS_RUNNING", running: true });
    insert(db, { id: "c-nested", title: "Nested", time: "2026-12-08T23:57:00.000000+00:00", workspace: "file:///work/nested", status: "CASCADE_RUN_STATUS_RUNNING", running: true, depth: 1 });
    db.close();
    const provider = new AntigravityProvider(dir, finder());
    expect(provider.poll(NOW).map((session) => session.id)).toEqual(["c-root"]);
    expect(provider.past({ folders: [], all: true, limit: 20 }, new Set()).sessions.map((session) => session.id)).toEqual(["c-root"]);
  });

  it("finds nothing while no hub process runs, whatever the database still says", () => {
    const dir = home();
    const db = database(dir);
    insert(db, { id: "c-stale", title: "Stale", time: "2026-12-08T20:00:00.000000+00:00", workspace: "file:///work/stale", status: "CASCADE_RUN_STATUS_RUNNING", running: true });
    db.close();
    expect(new AntigravityProvider(dir, finder([])).poll(NOW)).toEqual([]);
  });

  it("does not trust a run status the conversation stopped writing long ago", () => {
    const dir = home();
    const db = database(dir);
    insert(db, { id: "c-stale", title: "Crashed mid-run", time: "2026-12-08T20:00:00.000000+00:00", workspace: "file:///work/stale", status: "CASCADE_RUN_STATUS_RUNNING", running: true });
    db.close();
    expect(new AntigravityProvider(dir, finder()).poll(NOW)).toEqual([]);
  });

  it("does not count a resume process as the hub", () => {
    const dir = home();
    const db = database(dir);
    insert(db, { id: "c-run", title: "Run", time: "2026-12-08T23:55:00.000000+00:00", workspace: "file:///work/run", status: "CASCADE_RUN_STATUS_RUNNING", running: true });
    db.close();
    const resume = finder([7102], ["agy", "--conversation", "c-run"]);
    expect(new AntigravityProvider(dir, resume).poll(NOW)).toEqual([]);
  });

  it("resumes with agy --conversation in the workspace", () => {
    const dir = home();
    const db = database(dir);
    insert(db, { id: "c-one", title: "One", time: "2026-12-08T20:00:00.000000+00:00", workspace: "file:///work/one", status: "CASCADE_RUN_STATUS_IDLE" });
    db.close();
    expect(new AntigravityProvider(dir, finder([])).resumeCommand("c-one")).toEqual({ args: ["agy", "--conversation", "c-one"], cwd: "/work/one" });
  });

  it("leaves a killed conversation out", () => {
    const dir = home();
    const db = database(dir);
    insert(db, { id: "c-dead", title: "Dead", time: "2026-12-08T20:00:00.000000+00:00", workspace: "file:///work/dead", status: "CASCADE_RUN_STATUS_RUNNING", running: true });
    db.prepare("UPDATE conversation_summaries SET killed = 1 WHERE conversation_id = 'c-dead'").run();
    db.close();
    const provider = new AntigravityProvider(dir, finder());
    expect(provider.poll(NOW)).toEqual([]);
    expect(provider.past({ folders: [], all: true, limit: 20 }, new Set()).sessions).toEqual([]);
  });
});
