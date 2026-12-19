import { spawnSync } from "child_process";
import fs from "fs";
import path from "path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import SystemStatusPanel from "@/app/admin/SystemStatusPanel";
import { sourceHealthAlerts, type SourceHealth } from "@/app/util/data/predictionService";

const NOW = new Date("2026-12-18T22:00:00Z");

const shared = JSON.parse(fs.readFileSync(
    path.join(process.cwd(), "SofascoreData", "tests", "fixtures", "source_health_cases.json"), "utf-8",
)) as { now: string; cases: Array<{ name: string; state: object; alerts: string[] }> };

const health = (overrides: Partial<SourceHealth> = {}): SourceHealth => ({
    checked_at: "2026-12-18T21:59:00Z",
    first_attempt_at: "2026-12-10T22:00:00Z",
    last_confirmed_at: "2026-12-18T11:50:00Z",
    last_blocked_at: "2026-12-18T17:45:00Z",
    history_lost_at: null,
    currently_blocked: true,
    blocked_daily_runs: [],
    backlog: [],
    ...overrides,
});

function panel(source_health: SourceHealth | null): string {
    return renderToStaticMarkup(createElement(SystemStatusPanel, {
        status: { generated_at: NOW.toISOString(), source_logs: "", daily: null, weekly: null, lineup: null, source_health },
        reportDates: [],
        diagnostics: null,
        lineupUsage: null,
        reportFreshness: {
            status: "current", referenceDate: "2026-12-18", latestReportDate: "2026-12-20", expectedThrough: "2026-12-20",
            coverageDaysAhead: 2, daysShortOfExpected: 0,
        },
    }));
}

function prebuildStatus(state: string | null, backup: string | null = null) {
    const root = path.join(process.cwd(), ".tmp");
    fs.mkdirSync(root, { recursive: true });
    const tmp = fs.mkdtempSync(path.join(root, "source-health-"));
    try {
        for (const dir of ["data", "reports", "logs", "models"]) fs.mkdirSync(path.join(tmp, dir));
        fs.mkdirSync(path.join(tmp, "data", "league"));
        if (state !== null) fs.writeFileSync(path.join(tmp, "reports", ".refresh-state.json"), state);
        if (backup !== null) fs.writeFileSync(path.join(tmp, "reports", ".refresh-state.backup.json"), backup);
        const env = { ...process.env };
        for (const key of Object.keys(env)) if (key.startsWith("PREBUILD_")) delete env[key];
        const run = spawnSync(process.execPath, [path.join(process.cwd(), "scripts", "prebuild.mjs")], {
            encoding: "utf-8",
            env: {
                ...env,
                PREBUILD_SOURCE_DATA_DIR: path.join(tmp, "data"),
                PREBUILD_SOURCE_REPORTS_DIR: path.join(tmp, "reports"),
                PREBUILD_SOURCE_MODELS_DIR: path.join(tmp, "models"),
                PREBUILD_LOGS_DIR: path.join(tmp, "logs"),
                PREBUILD_OUT_DIR: path.join(tmp, "out"),
            },
        });
        const statusPath = path.join(tmp, "out", "admin", "operational_status.json");
        return {
            code: run.status,
            output: run.stdout + run.stderr,
            status: fs.existsSync(statusPath) ? JSON.parse(fs.readFileSync(statusPath, "utf-8")) : null,
            stateCopied: [".refresh-state.json", ".refresh-state.backup.json"]
                .some((name) => fs.existsSync(path.join(tmp, "out", "reports", name))),
        };
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
}

describe("source health alerts", () => {
    it("warns after three blocked daily runs or a day without a confirmed answer", () => {
        expect(sourceHealthAlerts(health(), NOW)).toEqual([]);
        expect(sourceHealthAlerts(health({ blocked_daily_runs: ["2026-12-16", "2026-12-17"] }), NOW)).toEqual([]);
        expect(sourceHealthAlerts(health({ blocked_daily_runs: ["2026-12-16", "2026-12-17", "2026-12-18"] }), NOW))
            .toEqual([expect.stringContaining("3 daily runs in a row since 2026-12-16")]);
        expect(sourceHealthAlerts(health({ last_confirmed_at: "2026-12-17T11:00:00Z" }), NOW)).toHaveLength(1);
        expect(sourceHealthAlerts(health({ last_confirmed_at: null }), NOW)).toHaveLength(1);
        expect(sourceHealthAlerts(health({ last_confirmed_at: null, first_attempt_at: "2026-12-18T21:45:00Z" }), NOW)).toEqual([]);
    });

    it("has nothing to say without source data", () => {
        expect(sourceHealthAlerts(null, NOW)).toEqual([]);
    });

    it.each(shared.cases.map((item) => [item.name, item] as const))("agrees with Python: %s", (_name, item) => {
        const run = prebuildStatus(JSON.stringify(item.state));
        expect(sourceHealthAlerts(run.status.source_health, new Date(shared.now))).toEqual(item.alerts);
    });
});

describe("admin source panel", () => {
    it("lists matches without results separately from days without a schedule", () => {
        const html = panel(health({
            backlog: [
                { date: "2026-12-17", kind: "results", open_matches: 22 },
                { date: "2026-12-15", kind: "schedule", open_matches: null },
            ],
        }));
        expect(html).toContain("Waiting for results: 22 matches (2026-12-17)");
        expect(html).toContain("Days without a schedule: 2026-12-15");
    });

    it("stays hidden for snapshots without source data", () => {
        expect(panel(null)).not.toContain("Sofascore source");
    });
});

describe("prebuild source health", () => {
    it("publishes the state saved by Python without copying the state file", () => {
        const run = prebuildStatus(JSON.stringify({
            days: {},
            checked_at: "2026-12-18T21:59:00+00:00",
            first_attempt_at: "2026-12-17T22:00:00+00:00",
            last_confirmed_at: "2026-12-18T11:50:00+00:00",
            last_blocked_at: "2026-12-18T17:45:00+00:00",
            blocked_streak: 2,
            blocked_daily_runs: ["2026-12-17"],
            backlog: [{ date: "2026-12-17", kind: "results", open_matches: 22, attempts: 1 }, { date: "broken" }],
        }), "{}");
        expect(run.output).not.toMatch(/Error:/);
        expect(run.code).toBe(0);
        expect(run.status.source_health).toEqual({
            checked_at: "2026-12-18T21:59:00+00:00",
            first_attempt_at: "2026-12-17T22:00:00+00:00",
            last_confirmed_at: "2026-12-18T11:50:00+00:00",
            last_blocked_at: "2026-12-18T17:45:00+00:00",
            history_lost_at: null,
            currently_blocked: true,
            blocked_daily_runs: ["2026-12-17"],
            backlog: [{ date: "2026-12-17", kind: "results", open_matches: 22 }],
        });
        expect(run.stateCopied).toBe(false);
    });

    it("uses the second copy when the first one is damaged", () => {
        const run = prebuildStatus("{", JSON.stringify({ days: {}, last_confirmed_at: "2026-12-18T11:50:00+00:00" }));
        expect(run.status.source_health.last_confirmed_at).toBe("2026-12-18T11:50:00+00:00");
        expect(run.stateCopied).toBe(false);
    });

    it.each([["missing", null], ["damaged", "{\"days\""], ["not an object", "[]"]])("builds with a %s state file", (_name, state) => {
        const run = prebuildStatus(state);
        expect(run.code).toBe(0);
        expect(run.status.source_health).toBeNull();
    });
});
