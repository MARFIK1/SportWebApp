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
    computeResultTypeAccuracy,
    getModelAccuracySummary,
    loadAccuracyHistory,
    loadPredictionReport,
    summarizeAccuracySkips,
} from "@/app/util/data/predictionService";
import { consensusSkipReason, settleConsensusResult, settleSavedResultPicks, type AccuracySkipReason } from "@/app/util/predictions/marketSettlement";
import type { PredictionMatch, PredictionReport } from "@/types/predictions";

jest.mock("@/app/util/i18n/getLocale", () => ({ getServerT: async () => (key: string) => key }));
jest.mock("@/app/util/data/dataService", () => ({ buildMatchLookupMaps: () => ({ teamIds: {} }) }));
jest.mock("@/app/components/home/DatePicker", () => () => null);
jest.mock("@/app/predictions/PredictionsClient", () => () => null);
jest.mock("@/app/predictions/ModelComparisonCharts", () => () => null);
jest.mock("@/app/predictions/DailyHighlights", () => () => null);

interface SharedCase {
    name: string;
    outcome: "correct" | "incorrect" | null;
    skip_reason: AccuracySkipReason | null;
    models?: Record<string, "correct" | "incorrect">;
    match: Record<string, unknown>;
}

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
        expect(empty).toContain("best_model_day||no_model_records");
        expect(empty.split("(all_time)")[0]).not.toMatch(/(^|[^\d.])0%/);
        const settled = await page(shared.date);
        expect(settled).toContain(`${expected.correct}/${expected.total}`);
        expect(settled).toContain(`${expectedModels.XGBoost.correct}/${expectedModels.XGBoost.total}`);
        expect(settled).not.toContain("no_model_records");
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
