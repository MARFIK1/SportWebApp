import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import PredictionsDashboard from "@/app/predictions/PredictionsDashboard";
import {
    aggregateAccuracy,
    computeAccuracyOverTime,
    computeConsensusAccuracy,
    computeConsensusConfidenceBuckets,
    computeResultTypeAccuracy,
    getModelAccuracySummary,
    loadAccuracyHistory,
    loadConsensusConfidenceBuckets,
    loadPredictionReport,
    summarizeAccuracySkips,
} from "@/app/util/data/predictionService";
import { consensusSkipReason, settleConsensusResult, settleSavedResultPicks, type AccuracySkipReason } from "@/app/util/predictions/marketSettlement";
import { formatScorePair, resolveSofascoreMatchResult, resultFromScorePair, scoreAfter90 } from "@/app/util/predictions/matchResult";
import type { PredictionMatch, PredictionReport } from "@/types/predictions";
import type { SofascoreMatch } from "@/types/sofascore";
import rawPrematchAccuracy from "../scripts/lib/prematch-accuracy.cjs";

jest.mock("@/app/util/i18n/getLocale", () => ({ getServerLocale: async () => "en" }));
jest.mock("@/app/util/i18n/translations", () => ({ getTranslations: () => (key: string) => key }));
jest.mock("@/app/util/data/dataService", () => ({ buildMatchLookupMaps: () => ({ teamIds: {} }) }));
jest.mock("@/app/predictions/PredictionsClient", () => ({ children }: { children: unknown }) => children);
jest.mock("@/app/predictions/ModelComparisonCharts", () => () => null);

interface SharedCase {
    name: string;
    outcome: "correct" | "incorrect" | null;
    skip_reason: AccuracySkipReason | null;
    models?: Record<string, "correct" | "incorrect">;
    raw?: Record<"homeScore" | "awayScore", Record<string, number>>;
    match: Record<string, unknown>;
}

const { dayAccuracy } = rawPrematchAccuracy as unknown as {
    dayAccuracy: (matches: unknown[]) => { models: Record<string, Record<string, number>>; skipped: Record<string, number> };
};
const ROOT = process.cwd();
const shared: {
    date: string;
    stale_model_accuracy: Record<string, unknown>;
    defaults: Record<string, unknown>;
    cases: SharedCase[];
} = JSON.parse(
    fs.readFileSync(path.join(ROOT, "SofascoreData", "tests", "fixtures", "prematch_accuracy_cases.json"), "utf-8"),
);
const LATE_DAY = "2026-12-15";
const ENV = ["SOFASCORE_DATA_DIR", "SOFASCORE_REPORTS_DIR", "APP_DATA_CUTOFF"] as const;
const savedEnv = ENV.map((key) => [key, process.env[key]] as const);

const entry = (item: SharedCase, index: number) => ({
    ...shared.defaults,
    id: "case-" + index,
    event_id: 1000 + index,
    ...item.match,
});
const report = (date: string, cases: SharedCase[]) => ({
    date,
    status: "finished",
    generated_at: "2026-12-16 23:12:35",
    updated_at: "2026-12-16 23:12:35",
    summary: { total_matches: cases.length, model_accuracy: shared.stale_model_accuracy },
    matches: cases.map(entry),
});
const lateCases = shared.cases.filter((item) => item.skip_reason === "late_record");

function tally(outcomes: Array<string | null | undefined>) {
    const correct = outcomes.filter((outcome) => outcome === "correct").length;
    const total = correct + outcomes.filter((outcome) => outcome === "incorrect").length;
    return { correct, incorrect: total - correct, total, accuracy_pct: Math.round((correct / total) * 1000) / 10 };
}

const expected = tally(shared.cases.map((item) => item.outcome));
const expectedModels = {
    KNN: tally(shared.cases.map((item) => item.models?.KNN)),
    XGBoost: tally(shared.cases.map((item) => item.models?.XGBoost)),
    consensus: expected,
};
const perModel = (value: (stats: typeof expected) => unknown) =>
    Object.fromEntries(Object.entries(expectedModels).map(([name, stats]) => [name, value(stats)]));
const expectedSkips = shared.cases.reduce<Record<string, number>>((all, item) => {
    if (item.skip_reason) all[item.skip_reason] = (all[item.skip_reason] ?? 0) + 1;
    return all;
}, {});

let tmp: string;
let sourceReports: string;
let snapshot: string;

function runPrebuild() {
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env)) {
        if (value !== undefined && !key.startsWith("PREBUILD_") && !ENV.includes(key as typeof ENV[number])) env[key] = value;
    }
    const result = spawnSync(process.execPath, [path.join(ROOT, "scripts", "prebuild.mjs")], {
        cwd: ROOT,
        encoding: "utf-8",
        env: {
            ...env,
            PREBUILD_SOURCE_DATA_DIR: path.join(tmp, "data"),
            PREBUILD_SOURCE_REPORTS_DIR: sourceReports,
            PREBUILD_SOURCE_MODELS_DIR: path.join(tmp, "data", "models"),
            PREBUILD_LOGS_DIR: path.join(tmp, "logs"),
            PREBUILD_OUT_DIR: snapshot,
            PREBUILD_DATA_CUTOFF: "2026-12-18",
        } as unknown as NodeJS.ProcessEnv,
    });
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    return result.stdout;
}

function readLive() {
    delete process.env.SOFASCORE_DATA_DIR;
    process.env.SOFASCORE_REPORTS_DIR = sourceReports;
}

function readSnapshot() {
    delete process.env.SOFASCORE_REPORTS_DIR;
    process.env.SOFASCORE_DATA_DIR = snapshot;
}

function readings(dates?: string[]) {
    return { totals: aggregateAccuracy(dates), overTime: computeAccuracyOverTime(dates) };
}

beforeAll(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "prematch-accuracy-"));
    sourceReports = path.join(tmp, "reports");
    snapshot = path.join(tmp, "out");
    for (const dir of [path.join(tmp, "data", "models"), path.join(tmp, "logs")]) fs.mkdirSync(dir, { recursive: true });
    for (const [date, cases] of [[shared.date, shared.cases], [LATE_DAY, lateCases]] as const) {
        fs.mkdirSync(path.join(sourceReports, date), { recursive: true });
        fs.writeFileSync(path.join(sourceReports, date, "predictions_finished.json"), JSON.stringify(report(date, cases)));
    }
    runPrebuild();
});

beforeEach(() => {
    delete process.env.APP_DATA_CUTOFF;
});

afterAll(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
    for (const [key, value] of savedEnv) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    }
});

describe("accuracy of forecasts saved before kickoff", () => {
    it.each(shared.cases.map((item, index) => [item.name, item, index] as const))("%s", (_name, item, index) => {
        readLive();
        const match = loadPredictionReport(shared.date)?.matches[index] as PredictionMatch;

        expect(consensusSkipReason(match)).toBe(item.skip_reason);
        expect(settleConsensusResult(match).status).toBe(item.outcome ?? "unavailable");
        const picks = Object.entries(settleSavedResultPicks(match)).filter(([name]) => name !== "consensus");
        expect(Object.fromEntries(picks.map(([name, pick]) => [name, pick.correct ? "correct" : "incorrect"])))
            .toEqual(item.models ?? {});

        const prebuild = dayAccuracy([entry(item, index)]);
        expect(prebuild.skipped).toEqual(item.skip_reason ? { [item.skip_reason]: 1 } : {});
        expect(prebuild.models.consensus?.[item.outcome ?? "total"]).toBe(item.outcome ? 1 : undefined);
    });

    it.each(shared.cases.filter((item) => item.raw).map((item) => [item.name, item] as const))(
        "match page reads the same 90-minute score from the source record: %s",
        (_name, item) => {
            const pair = (score: unknown) => String(score ?? "").split("-").map((goals) => goals === "" ? null : Number(goals));
            const [home_score, away_score] = pair(item.match.actual_score);
            const [home_score_pen, away_score_pen = null] = pair(item.match.actual_penalty_score);
            const [home_score_normaltime, away_score_normaltime = null] = pair(item.match.actual_normal_time_score);
            const { home_score_et, away_score_et } = item.match;
            const source = {
                status: "finished", home_score, away_score, home_score_pen, away_score_pen,
                home_score_normaltime, away_score_normaltime, home_score_et, away_score_et,
            } as unknown as SofascoreMatch;

            const state = resolveSofascoreMatchResult(source, null);
            const actual = resultFromScorePair(scoreAfter90(state, state.regularScore));
            const forecasts = item.match.prematch_forecasts as PredictionMatch["prematch_forecasts"];
            const pick = forecasts?.before_lineups?.markets.result?.prediction;
            expect(actual === null ? null : actual === pick ? "correct" : "incorrect").toBe(item.outcome);
            expect(formatScorePair(state.regularScore!)).toBe(item.match.actual_score);
        },
    );

    it("match page takes the 90-minute score from the same source as the final score", () => {
        const source = (status: string, home_score: number) =>
            ({ status, home_score, away_score: 1, home_score_normaltime: home_score, away_score_normaltime: 1 }) as unknown as SofascoreMatch;
        const older = {
            ...shared.defaults, actual_score: "2-1", actual_normal_time_score: "2-1",
        } as unknown as PredictionMatch;

        expect(resolveSofascoreMatchResult(source("finished", 3), older))
            .toMatchObject({ regularScore: { home: 3, away: 1 }, normalTimeScore: { home: 3, away: 1 }, wentToExtraTime: false });
        expect(resolveSofascoreMatchResult(source("inprogress", 1), older))
            .toMatchObject({ regularScore: { home: 2, away: 1 }, normalTimeScore: { home: 2, away: 1 }, wentToExtraTime: false });
    });

    it("gives the same totals and reasons live, in the snapshot and in the day view", () => {
        readLive();
        const live = readings();
        const day = loadPredictionReport(shared.date) as PredictionReport;
        expect(computeConsensusAccuracy(day.matches)).toEqual(expected);
        expect(getModelAccuracySummary(day)).toEqual(expectedModels);
        expect(summarizeAccuracySkips(day.matches)).toEqual(expectedSkips);

        readSnapshot();
        expect(loadAccuracyHistory()?.dates).toEqual([
            { date: LATE_DAY, models: {}, skipped: { late_record: lateCases.length } },
            {
                date: shared.date,
                models: perModel(({ correct, incorrect, total }) => ({ correct, incorrect, total })),
                skipped: expectedSkips,
            },
        ]);
        expect(readings()).toEqual(live);
        expect(live).toEqual({
            totals: expectedModels,
            overTime: [{ date: shared.date, ...perModel((stats) => stats.accuracy_pct) }],
        });
    });

    it("reports no accuracy instead of 0% when nothing qualifies", () => {
        for (const read of [readLive, readSnapshot]) {
            read();
            const day = loadPredictionReport(LATE_DAY) as PredictionReport;
            expect(getModelAccuracySummary(day)).toEqual({});
            expect(readings([LATE_DAY])).toEqual({ totals: {}, overTime: [] });
            expect(computeResultTypeAccuracy([LATE_DAY])).toEqual([]);
        }
    });

    it("shows missing data on the predictions page instead of 0%", async () => {
        readSnapshot();
        const page = async (date: string) => renderToStaticMarkup(
            await PredictionsDashboard({ searchParams: { date }, basePath: "/predictions" }),
        ).replace(/<[^>]+>/g, "|");

        const empty = await page(LATE_DAY);
        expect(empty).toContain("no_settled_forecasts");
        expect(empty).toContain(`accuracy_left_out: ${lateCases.length}`);
        expect(empty).toMatch(/model_performance \(day\)\|+no_model_records/);
        expect(empty.split("(all_time)")[0]).not.toMatch(/(^|[^\d.])0(\.0)?%/);
        const settled = await page(shared.date);
        expect(settled).toContain(`${expected.correct}/${expected.total}`);
        expect(settled).toContain(`${expectedModels.XGBoost.correct}/${expectedModels.XGBoost.total}`);
        expect(settled).not.toContain("no_model_records");
    });

    it("reads the same confidence groups from the days with evaluated picks as from all days", () => {
        readSnapshot();
        const all = computeConsensusConfidenceBuckets();
        expect(all.some(({ total }) => total > 0)).toBe(true);
        expect(loadConsensusConfidenceBuckets()).toEqual(all);
        expect(loadConsensusConfidenceBuckets()).toBe(loadConsensusConfidenceBuckets());
    });

    it("ignores an accuracy history written before this rule", () => {
        readSnapshot();
        const file = path.join(snapshot, "models", "accuracy_history.json");
        const current = fs.readFileSync(file);
        fs.writeFileSync(file, JSON.stringify({ dates: [{ date: shared.date, models: shared.stale_model_accuracy }] }));
        try {
            expect(loadAccuracyHistory()).toBeNull();
            expect(aggregateAccuracy()).toEqual(expectedModels);
        } finally {
            fs.writeFileSync(file, current);
        }
    });

    it("keeps the report files unchanged", () => {
        for (const date of [shared.date, LATE_DAY]) {
            expect(fs.readFileSync(path.join(snapshot, "reports", date, "predictions_finished.json"), "utf-8"))
                .toBe(fs.readFileSync(path.join(sourceReports, date, "predictions_finished.json"), "utf-8"));
        }
    });
});
