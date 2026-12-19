import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../", import.meta.url));
const pack = process.env.SPORTWEBAPP_FIXTURES_DIR;
const workspace = path.join(os.tmpdir(), "sportwebapp-replay-" + createHash("sha256").update(repo).digest("hex").slice(0, 12));
const data = path.join(workspace, "data");
const reports = path.join(workspace, "reports");
const serveLock = path.join(workspace, "serve.lock");
const nextDevLock = path.join(repo, ".next", "dev", "lock");
const emptyDay = "2026-11-27";
const matchday = "2026-11-28";
const stages = ["morning", "lineups", "settled"];
const usage = "Usage: offline-matchday.mjs serve [next dev options] | morning | lineups | settled | generate <empty directory>";

const forecasts = {
    morning: {
        result: { HOME: 49, DRAW: 28, AWAY: 23 }, btts: 64, goals: 2.8, context: "baseline", artifact: "fixture-baseline",
        stage: "before_lineups", generated: "2026-11-28T08:00:00Z", recorded: "2026-11-28T08:00:02Z",
    },
    lineups: {
        result: { HOME: 42, DRAW: 32, AWAY: 26 }, btts: 55, goals: 2.4, context: "confirmed_lineup", artifact: "fixture-lineup",
        stage: "confirmed_lineups", generated: "2026-11-28T14:05:00Z", recorded: "2026-11-28T14:05:02Z",
    },
};
const updatedAt = { morning: "2026-11-28 09:00:03", lineups: "2026-11-28 15:05:03", settled: "2026-11-28 20:45:00" };
const profile = "yellow_only_v1";
const missedPick = { correct: 0, incorrect: 1, total: 1, accuracy_pct: 0 };

const artifactRef = (id) => ({ schema_version: 1, artifact_id: id, release_id: "fixture-v1", variant: "without_odds" });
const byTarget = (value) => ({ result: value(), btts: value(), total_goals: value() });

function resultModel(f, correct) {
    return { prediction: "HOME", confidence: f.result.HOME, probabilities: { ...f.result }, decision_policy_applied: false, correct };
}

function resultConsensus(f, correct) {
    return {
        prediction: f ? "HOME" : null,
        agreement: f ? "1/1" : null,
        agreement_pct: f ? 100 : null,
        votes: f ? { HOME: 1, DRAW: 0, AWAY: 0 } : {},
        avg_probabilities: f ? { ...f.result } : {},
        correct,
        decision_policy_applied: false,
        input_quality: null,
    };
}

function marketPredictions(f) {
    const btts = { YES: f.btts, NO: 100 - f.btts };
    return {
        btts: {
            models: { "Fixture model": { prediction: "YES", card_settlement_profile: profile, confidence: f.btts, probabilities: { ...btts } } },
            consensus: {
                prediction: "YES", card_settlement_profile: profile, agreement: "1/1", agreement_pct: 100,
                avg_probabilities: { ...btts }, consistency_adjusted: false, input_quality: null,
            },
        },
        total_goals: {
            models: { "Fixture model": { prediction: f.goals, card_settlement_profile: profile, confidence: null, probabilities: {} } },
            consensus: {
                prediction: f.goals, card_settlement_profile: profile, agreement: null, agreement_pct: null,
                avg_probabilities: {}, consistency_adjusted: false, input_quality: null,
            },
        },
    };
}

function prematchRecord(f) {
    const market = (prediction, probabilities_pct) => ({
        prediction, probabilities_pct, artifact_id: f.artifact, release_id: "fixture-v1", model_context: f.context,
        models: { "Fixture model": prediction },
    });
    return {
        schema_version: 1,
        event_id: 990000001,
        stage: f.stage,
        variant: "without_odds",
        generated_at: f.generated,
        recorded_at: f.recorded,
        kickoff_at: "2026-11-28T15:00:00Z",
        markets: {
            result: market("HOME", { ...f.result }),
            btts: market("YES", { YES: f.btts, NO: 100 - f.btts }),
            total_goals: market(f.goals, null),
        },
    };
}

function baseMatch(id, home, away, time, timestamp, settled, result, score) {
    return {
        id: String(id),
        event_id: id,
        league: "england/premier_league",
        comp_type: "league",
        season: "2026/27",
        home_team: home,
        away_team: away,
        start_time: time,
        start_timestamp: timestamp,
        status: settled ? "finished" : "upcoming",
        actual_result: settled ? result : null,
        actual_score: settled ? score : null,
        actual_cards: null,
        actual_corners: null,
        referee_name: null,
    };
}

function matchdayReport(stage) {
    const settled = stage === "settled";
    const f = stage === "morning" ? forecasts.morning : forecasts.lineups;
    const correct = settled ? false : null;
    const records = stage === "morning" ? [forecasts.morning] : [forecasts.morning, forecasts.lineups];
    const northQuay = {
        ...baseMatch(990000001, "North Quay FC", "Millbrook Vale FC", "16:00", 1795878000, settled, "DRAW", "1-1"),
        predictions: { "Fixture model": resultModel(f, correct) },
        consensus: resultConsensus(f, correct),
        market_predictions: marketPredictions(f),
        default_prediction_variant: "without_odds",
        prediction_variants: {
            without_odds: {
                predictions: { "Fixture model": resultModel(f, correct) },
                consensus: resultConsensus(f, correct),
                market_predictions: marketPredictions(f),
                odds_used: false,
                artifact: artifactRef("fixture-baseline"),
                model_context_by_target: byTarget(() => f.context),
                model_artifacts_by_target: byTarget(() => artifactRef(f.artifact)),
                lineup_model_used: f === forecasts.lineups,
            },
        },
        prematch_forecasts: Object.fromEntries(records.map((record) => [record.stage, prematchRecord(record)])),
    };
    const eastmere = {
        ...baseMatch(990000002, "Eastmere Town", "Copperbridge FC", "18:30", 1795887000, settled, "AWAY", "0-1"),
        predictions: {},
        consensus: resultConsensus(null, null),
        default_prediction_variant: "without_odds",
    };
    return {
        fixture: "synthetic-premier-league-offline",
        date: matchday,
        generated_at: "2026-11-28 09:00:03",
        updated_at: updatedAt[stage],
        matches: [northQuay, eastmere],
        summary: {
            total_matches: 2,
            finished_matches: settled ? 2 : 0,
            postponed_matches: 0,
            inprogress_matches: 0,
            unknown_matches: 0,
            pending_matches: settled ? 0 : 2,
            model_accuracy: settled ? { "Fixture model": { ...missedPick }, consensus: { ...missedPick } } : {},
        },
        status: settled ? "finished" : "unfinished",
        schema_version: 2,
        model_release: {
            schema_version: 1,
            status: "consistent",
            snapshot_id: "snapshot-d6adff10ee495a955f59",
            variants: {
                without_odds: {
                    status: "consistent",
                    artifact: artifactRef("fixture-baseline"),
                    artifact_ids: ["fixture-baseline"],
                    matches: 1,
                    missing_contracts: 0,
                    invalid_contracts: 0,
                },
            },
        },
        prediction_quality: {
            schema_version: 1,
            status: "legacy",
            variants: {
                without_odds: {
                    status: "legacy",
                    matches_evaluated: 2,
                    targets_evaluated: 4,
                    complete_targets: 0,
                    degraded_targets: 0,
                    drift_warning_targets: 0,
                    missing_quality_targets: 4,
                    feature_count: 0,
                    usable_feature_count: 0,
                    defaulted_feature_count: 0,
                    coverage_pct: null,
                    target_counts: { btts: 1, result: 2, total_goals: 1 },
                    missing_feature_counts: {},
                    invalid_feature_counts: {},
                    drifted_feature_counts: {},
                },
            },
        },
    };
}

function emptyDayReport() {
    return {
        fixture: "synthetic-premier-league-offline",
        date: emptyDay,
        generated_at: "2026-11-27 09:00:00",
        updated_at: "2026-11-27 09:00:00",
        matches: [],
        summary: {
            total_matches: 0,
            finished_matches: 0,
            postponed_matches: 0,
            inprogress_matches: 0,
            unknown_matches: 0,
            pending_matches: 0,
            model_accuracy: {},
        },
        status: "unfinished",
        schema_version: 2,
        model_release: { schema_version: 1, status: "legacy", snapshot_id: null, variants: {} },
        prediction_quality: { schema_version: 1, status: "legacy", variants: {} },
    };
}

function stageReports(stage) {
    return [emptyDay, matchday].map((date) => {
        const finished = stage === "settled" && date === matchday;
        const name = `predictions_${finished ? "finished" : "unfinished"}.json`;
        const other = `predictions_${finished ? "unfinished" : "finished"}.json`;
        let bytes;
        if (pack) {
            const source = path.join(pack, stage, date, name);
            if (!fs.existsSync(source)) throw new Error(`Missing offline fixture: ${source}`);
            bytes = fs.readFileSync(source);
        } else {
            bytes = Buffer.from(JSON.stringify(date === matchday ? matchdayReport(stage) : emptyDayReport(), null, 2) + "\n");
        }
        const report = JSON.parse(bytes);
        if (report.fixture !== "synthetic-premier-league-offline" || report.date !== date ||
            report.status !== (finished ? "finished" : "unfinished") || !Array.isArray(report.matches)) {
            throw new Error(`Unexpected offline fixture: ${stage}/${date}/${name}`);
        }
        return { date, name, bytes, other };
    });
}

function writeAtomically(dir, name, bytes) {
    fs.mkdirSync(dir, { recursive: true });
    const temp = path.join(dir, randomUUID() + ".tmp");
    try {
        fs.writeFileSync(temp, bytes);
        fs.renameSync(temp, path.join(dir, name));
    } finally {
        fs.rmSync(temp, { force: true });
    }
}

function isRunning(pid) {
    if (!Number.isInteger(pid) || pid <= 0) return false;
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return error.code === "EPERM";
    }
}

function readLock(file) {
    try {
        const info = JSON.parse(fs.readFileSync(file, "utf-8"));
        return isRunning(info.pid) ? info : null;
    } catch {
        return null;
    }
}

function serverAlreadyRunning(info) {
    const where = info.port ? `, http://127.0.0.1:${info.port}` : "";
    return new Error(
        `A dev server is already running for this checkout (pid ${info.pid}${where}). ` +
        "The current stage was not changed. Switch stages with `npm run offline:stage -- <stage>`, " +
        "or stop that server before starting `npm run dev:offline` again.",
    );
}

function acquireServeLock() {
    const running = readLock(nextDevLock);
    if (running) throw serverAlreadyRunning(running);
    fs.mkdirSync(workspace, { recursive: true });
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            fs.writeFileSync(serveLock, JSON.stringify({ pid: process.pid }), { flag: "wx" });
            process.on("exit", () => {
                if (readLock(serveLock)?.pid === process.pid) fs.rmSync(serveLock, { force: true });
            });
            return;
        } catch (error) {
            if (error.code !== "EEXIST") throw error;
            const owner = readLock(serveLock);
            if (owner) throw serverAlreadyRunning(owner);
            fs.rmSync(serveLock, { force: true });
        }
    }
    throw new Error(`Could not lock ${serveLock}`);
}

const [action, ...args] = process.argv.slice(2);

if (action === "generate") {
    if (args.length !== 1 || pack) throw new Error(usage + " (generate ignores SPORTWEBAPP_FIXTURES_DIR; unset it)");
    const target = path.resolve(args[0]);
    if (fs.existsSync(target) && fs.readdirSync(target).length) throw new Error(`Not empty: ${target}`);
    for (const stage of stages) {
        for (const { date, name, bytes } of stageReports(stage)) writeAtomically(path.join(target, stage, date), name, bytes);
    }
    console.log(`Offline pack -> ${target}`);
} else {
    const serving = action === "serve";
    const stage = serving ? "morning" : action;
    if (!stages.includes(stage) || (!serving && args.length)) throw new Error(usage);
    if (serving) acquireServeLock();

    for (const { date, name, bytes, other } of stageReports(stage)) {
        const dir = path.join(reports, date);
        writeAtomically(dir, name, bytes);
        fs.rmSync(path.join(dir, other), { force: true });
    }
    console.log(`Offline: ${stage} (${pack ? pack : "built-in pack"}) -> ${reports}`);

    if (serving) {
        fs.mkdirSync(data, { recursive: true });
        const next = path.join(repo, "node_modules/next/dist/bin/next");
        const child = spawn(process.execPath, [next, "dev", "--webpack", "--hostname", "127.0.0.1", ...args], {
            cwd: repo,
            stdio: "inherit",
            env: {
                ...process.env,
                SOFASCORE_DATA_DIR: data,
                SOFASCORE_REPORTS_DIR: reports,
                APP_REFERENCE_DATE: matchday,
                APP_DATA_CUTOFF: matchday,
                NEXT_TELEMETRY_DISABLED: "1",
                NEXT_PUBLIC_DISABLE_REMOTE_LOGOS: "1",
            },
        });
        child.on("exit", (code) => { process.exitCode = code ?? 1; });
        for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
    }
}
