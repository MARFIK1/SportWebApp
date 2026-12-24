import fs from "fs";
import path from "path";
import { cache } from "../serverCache";
import { readJson } from "./fileUtils";
import { filterReportDatesByWindow } from "./reportWindow";
import { isValidYmdDate, isWithinAppDataCutoff, normalizeReportDate, todayYmd } from "./dateUtils";
import { PredictionReport, AnalysisReport, PredictionMatch, ModelAccuracy, ModelPrediction, ConsensusPrediction, MatchResult } from "@/types/predictions";
import type { MatchEventSnapshot, MatchEventsArtifact, MatchTimelineEvent } from "@/types/matchEvents";
import type { MatchLineupPlayer, MatchLineupSide, MatchLineupSnapshot, MatchLineupsArtifact, MatchPlayerOfTheMatch, MatchTopRatedPlayer } from "@/types/matchLineups";
import { normalizePredictionMatchResult } from "@/app/util/predictions/matchResult";
import { consensusSkipReason, settleConsensusResult, settleSavedResultPicks, type AccuracySkipReason } from "@/app/util/predictions/marketSettlement";

type RawPredictionMatch = Omit<PredictionMatch, "predictions"> & {
    predictions: Record<string, ModelPrediction>;
    consensus?: ConsensusPrediction;
};

type RawPredictionReport = Omit<PredictionReport, "matches"> & {
    matches: RawPredictionMatch[];
};

interface AccuracyHistoryModelStats {
    correct: number;
    incorrect: number;
    total: number;
}

interface AccuracyHistoryDate {
    date: string;
    models: Record<string, AccuracyHistoryModelStats>;
    skipped?: Partial<Record<AccuracySkipReason, number>>;
}

const ACCURACY_HISTORY_SCHEMA = 2;

interface AccuracyHistoryArtifact {
    schema_version?: number;
    generated_at?: string;
    dates: AccuracyHistoryDate[];
}

interface DiagnosticClassStats {
    support: number;
    predicted: number;
    correct: number;
    precision_pct: number;
    recall_pct: number;
    f1_pct: number;
}

export interface DiagnosticConfidenceBucket {
    label: string;
    min: number;
    max: number | null;
    total: number;
    correct: number;
    accuracy_pct: number;
    avg_confidence_pct: number;
}

export interface DiagnosticLeagueAccuracy {
    correct: number;
    total: number;
    accuracy_pct: number;
}


export interface CompetitionReliabilityRow {
    competitionKey: string;
    total: number;
    correct: number;
    incorrect: number;
    accuracy_pct: number;
    avg_confidence_pct: number | null;
}

export interface ConsensusConfidenceBucketRow {
    label: string;
    min: number;
    max: number | null;
    total: number;
    correct: number;
    incorrect: number;
    accuracy_pct: number;
    avg_confidence_pct: number;
}
export interface DiagnosticDrawThresholdRow {
    threshold_pct: number;
    max_gap_to_best_pct: number;
    total: number;
    correct: number;
    draw_support: number;
    draw_predicted: number;
    draw_correct: number;
    accuracy_pct: number;
    accuracy_delta_pct: number;
    accuracy_loss_pct: number;
    draw_precision_pct: number;
    draw_recall_pct: number;
    draw_recall_delta_pct: number;
    draw_f1_pct: number;
}

export interface DiagnosticDrawWatchMatch {
    report_date: string;
    event_id: number | string;
    league: string;
    home_team: string;
    away_team: string;
    actual_result: MatchResult;
    base_prediction: MatchResult;
    adjusted_prediction: MatchResult;
    base_correct: boolean;
    adjusted_correct: boolean;
    would_change_prediction: boolean;
    effect: string;
    draw_probability_pct: number;
    draw_gap_to_best_pct: number;
    rule_threshold_pct: number;
    rule_max_gap_to_best_pct: number;
}

export interface ModelDiagnosticStats {
    total: number;
    correct: number;
    incorrect: number;
    accuracy_pct: number;
    avg_confidence_pct: number;
    brier_score: number | null;
    per_class: Record<MatchResult, DiagnosticClassStats>;
    confidence_buckets: DiagnosticConfidenceBucket[];
    league_accuracy: Record<string, DiagnosticLeagueAccuracy>;
    draw_threshold_sweep: DiagnosticDrawThresholdRow[];
    draw_watch_matches: DiagnosticDrawWatchMatch[];
}

export interface ModelDiagnosticsArtifact {
    generated_at: string;
    model_release?: {
        schema_version: number;
        reports: Record<"consistent" | "mixed" | "legacy", number>;
        variants: Record<string, { reports: number; artifact_ids: string[] }>;
        homogeneous: boolean;
        warning: string | null;
    };
    date_range: {
        first: string | null;
        last: string | null;
    };
    reports_read: number;
    finished_matches: number;
    models: Record<string, ModelDiagnosticStats>;
    csv_exports?: string;
}

export type OperationalLogStatus = "success" | "partial" | "failed" | "unknown";

export interface SofascoreAccessStatus {
    status: "blocked";
    endpoint: string;
    code: string | number;
    reason: string;
}

export interface OperationalLogEntry {
    kind: "daily" | "weekly" | "lineup";
    file_name: string;
    started_at: string | null;
    last_modified: string;
    size_bytes: number;
    status: OperationalLogStatus;
    summary: string;
    tail: string[];
    sofascore_access?: SofascoreAccessStatus | null;
}

export interface SourceHealth {
    checked_at: string | null;
    first_attempt_at: string | null;
    last_confirmed_at: string | null;
    last_blocked_at: string | null;
    history_lost_at: string | null;
    currently_blocked: boolean;
    blocked_daily_runs: string[];
    backlog: Array<{ date: string; kind: "schedule" | "results"; open_matches: number | null }>;
}

export interface OperationalStatusArtifact {
    generated_at: string;
    source_logs: string;
    daily: OperationalLogEntry | null;
    weekly: OperationalLogEntry | null;
    lineup?: OperationalLogEntry | null;
    source_health?: SourceHealth | null;
}

const BLOCKED_RUNS_ALERT = 3;
const UNCONFIRMED_ALERT_MS = 24 * 60 * 60 * 1000;
const HISTORY_LOST_ALERT_MS = 7 * 24 * 60 * 60 * 1000;
const BACKLOG_LOOKBACK_DAYS = 30;
// One daily refresh plus 12 hours for a late run.
const PUBLIC_STALE_MS = 36 * 60 * 60 * 1000;

// Same rules and wording as alerts() in SofascoreData/refresh_backlog.py.

export function sourceHealthAlerts(health: SourceHealth | null | undefined, now: Date = new Date()): string[] {
    if (!health) return [];
    const alerts: string[] = [];
    const runs = health.blocked_daily_runs;
    if (runs.length >= BLOCKED_RUNS_ALERT) {
        alerts.push(`Sofascore blocked ${runs.length} daily runs in a row since ${runs[0]}.`);
    }
    const since = health.last_confirmed_at ?? health.first_attempt_at;
    if (since && now.getTime() - Date.parse(since) >= UNCONFIRMED_ALERT_MS) {
        alerts.push("No confirmed Sofascore answer for at least 24 hours.");
    }
    const lost = health.history_lost_at;
    if (lost && now.getTime() - Date.parse(lost) < HISTORY_LOST_ALERT_MS) {
        alerts.push(
            `The saved backlog was damaged on ${new Date(lost).toISOString().slice(0, 10)}. `
            + `Open days older than ${BACKLOG_LOOKBACK_DAYS} days may be missing from it.`,
        );
    }
    return alerts;
}

/** When the published data was last up to date, or null while it is recent enough or the time is unknown. */
export function staleDataSince(status: OperationalStatusArtifact | null, now: Date = new Date()): string | null {
    const updated = [status?.source_health?.last_confirmed_at, status?.generated_at]
        .find((value) => value && Number.isFinite(Date.parse(value)));
    return updated && now.getTime() - Date.parse(updated) > PUBLIC_STALE_MS ? updated : null;
}

export type ReportFreshnessStatus = "current" | "lagging" | "stale" | "missing";

export interface ReportFreshnessSummary {
    status: ReportFreshnessStatus;
    referenceDate: string;
    latestReportDate: string | null;
    expectedThrough: string;
    coverageDaysAhead: number | null;
    daysShortOfExpected: number | null;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function ymdTime(value: string): number {
    return Date.parse(`${value}T12:00:00Z`);
}

function addYmdDays(value: string, days: number): string {
    return new Date(ymdTime(value) + days * MS_PER_DAY).toISOString().slice(0, 10);
}

export function summarizeReportFreshness(
    reportDates: string[],
    referenceDate = todayYmd(),
    expectedDaysAhead = 2,
): ReportFreshnessSummary {
    const safeReferenceDate = isValidYmdDate(referenceDate) ? referenceDate : todayYmd();
    const safeExpectedDaysAhead = Number.isFinite(expectedDaysAhead)
        ? Math.max(0, Math.trunc(expectedDaysAhead))
        : 2;
    const expectedThrough = addYmdDays(safeReferenceDate, safeExpectedDaysAhead);
    const latestReportDate = Array.from(new Set(reportDates.filter(isValidYmdDate))).sort().at(-1) ?? null;

    if (!latestReportDate) {
        return {
            status: "missing",
            referenceDate: safeReferenceDate,
            latestReportDate: null,
            expectedThrough,
            coverageDaysAhead: null,
            daysShortOfExpected: null,
        };
    }

    const coverageDaysAhead = Math.round(
        (ymdTime(latestReportDate) - ymdTime(safeReferenceDate)) / MS_PER_DAY,
    );
    const daysShortOfExpected = Math.max(0, safeExpectedDaysAhead - coverageDaysAhead);
    const status: ReportFreshnessStatus = latestReportDate >= expectedThrough
        ? "current"
        : latestReportDate >= safeReferenceDate
            ? "lagging"
            : "stale";

    return {
        status,
        referenceDate: safeReferenceDate,
        latestReportDate,
        expectedThrough,
        coverageDaysAhead,
        daysShortOfExpected,
    };
}

const LOG_TIME_ZONE = process.env.REPORT_TIME_ZONE || "Europe/Warsaw";
const ACTIVE_LOG_GRACE_MS = Number(process.env.ADMIN_ACTIVE_LOG_GRACE_MINUTES || 360) * 60 * 1000;

function repoPath(...segments: string[]): string {
    return path.join(/*turbopackIgnore: true*/ process.cwd(), ...segments);
}

function allowSourceFallback(): boolean {
    return process.env.NODE_ENV !== "production" &&
        !process.env.SOFASCORE_DATA_DIR &&
        !process.env.SOFASCORE_REPORTS_DIR;
}

function normalizePredictionMatch(match: RawPredictionMatch): PredictionMatch {
    const predictions = match.predictions as PredictionMatch["predictions"];
    if ("consensus" in predictions) {
        return normalizePredictionMatchResult(match as unknown as PredictionMatch);
    }

    if (!match.consensus) {
        return normalizePredictionMatchResult({ ...match, predictions } as PredictionMatch);
    }

    return normalizePredictionMatchResult({
        ...match,
        predictions: {
            ...match.predictions,
            consensus: match.consensus,
        } as PredictionMatch["predictions"],
    });
}

function isDailyReportMatchEnabled(match: RawPredictionMatch): boolean {
    const competitionKey = `${match.comp_type}/${match.league}`.toLowerCase().replace(/\\/g, "/");
    return !competitionKey.includes("/int_friendly_games");
}

function normalizePredictionReport(report: RawPredictionReport | null): PredictionReport | null {
    if (!report) return null;
    return {
        ...report,
        matches: report.matches.filter(isDailyReportMatchEnabled).map(normalizePredictionMatch),
    };
}

function reportDirs(): string[] {
    const env = process.env.SOFASCORE_REPORTS_DIR;
    if (env) return [env];
    const dataDir = process.env.SOFASCORE_DATA_DIR;
    if (dataDir) return [path.join(dataDir, "reports")];
    const prebuilt = repoPath(".data", "reports");
    const dirs: string[] = [];
    if (fs.existsSync(prebuilt)) dirs.push(prebuilt);
    if (allowSourceFallback()) {
        const source = repoPath("SofascoreData", "reports");
        if (fs.existsSync(source)) dirs.push(source);
    }
    return dirs;
}

function collectReportDates(): string[] {
    const dates = new Set<string>();
    for (const dir of reportDirs()) {
        if (!fs.existsSync(dir)) continue;
        let entries: string[];
        try {
            entries = fs.readdirSync(dir);
        } catch {
            continue;
        }
        for (const d of entries) {
            if (!isValidYmdDate(d) || !isWithinAppDataCutoff(d)) continue;
            try {
                if (fs.statSync(path.join(dir, d)).isDirectory()) dates.add(d);
            } catch {
                // skip
            }
        }
    }
    return Array.from(dates).sort();
}

function accuracyHistoryPaths(): string[] {
    if (process.env.SOFASCORE_DATA_DIR) {
        return [path.join(process.env.SOFASCORE_DATA_DIR, "models", "accuracy_history.json")];
    }
    const paths: string[] = [];
    paths.push(repoPath(".data", "models", "accuracy_history.json"));
    if (allowSourceFallback()) {
        paths.push(repoPath("SofascoreData", "data", "models", "accuracy_history.json"));
    }
    return paths;
}

function modelDiagnosticsPaths(): string[] {
    if (process.env.SOFASCORE_DATA_DIR) {
        return [path.join(process.env.SOFASCORE_DATA_DIR, "models", "model_diagnostics.json")];
    }
    const paths: string[] = [];
    paths.push(repoPath(".data", "models", "model_diagnostics.json"));
    if (allowSourceFallback()) {
        paths.push(repoPath("SofascoreData", "data", "models", "model_diagnostics.json"));
    }
    return paths;
}

function siblingStableLogsDirs(): string[] {
    return [
        path.join(path.dirname(process.cwd()), "SportWebApp-daily-stable", "logs"),
        path.join(path.dirname(path.dirname(process.cwd())), "SportWebApp-daily-stable", "logs"),
    ].filter((dir, index, dirs) => dirs.indexOf(dir) === index);
}

function operationalStatusPaths(): string[] {
    if (process.env.SOFASCORE_DATA_DIR) {
        return [path.join(process.env.SOFASCORE_DATA_DIR, "admin", "operational_status.json")];
    }
    const paths = [repoPath(".data", "admin", "operational_status.json")];
    if (allowSourceFallback()) {
        paths.push(repoPath("logs", "operational_status.json"));
        paths.push(...siblingStableLogsDirs().map((dir) => path.join(dir, "operational_status.json")));
    }
    return paths;
}

function timeZoneOffsetMs(utcMs: number, timeZone: string): number {
    const parts = new Intl.DateTimeFormat("en-US", {
        timeZone,
        hourCycle: "h23",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
    }).formatToParts(new Date(utcMs));
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    const zonedAsUtc = Date.UTC(
        Number(values.year),
        Number(values.month) - 1,
        Number(values.day),
        Number(values.hour),
        Number(values.minute),
        Number(values.second),
    );
    return zonedAsUtc - utcMs;
}

function localTimeInZoneToIso(
    year: number,
    month: number,
    day: number,
    hour: number,
    minute: number,
    second: number,
    timeZone = LOG_TIME_ZONE,
): string {
    const localAsUtc = Date.UTC(year, month - 1, day, hour, minute, second);
    let utcMs = localAsUtc - timeZoneOffsetMs(localAsUtc, timeZone);
    utcMs = localAsUtc - timeZoneOffsetMs(utcMs, timeZone);
    return new Date(utcMs).toISOString();
}

function startedAtFromLogName(fileName: string): string | null {
    const match = fileName.match(/(\d{8})-(\d{6})\.log$/);
    if (!match) return null;

    const [, date, time] = match;
    return localTimeInZoneToIso(
        Number(date.slice(0, 4)),
        Number(date.slice(4, 6)),
        Number(date.slice(6, 8)),
        Number(time.slice(0, 2)),
        Number(time.slice(2, 4)),
        Number(time.slice(4, 6)),
    );
}

function isBuildOrDeployLog(raw: string): boolean {
    return /==> Build production bundle|Creating an optimized production build|==> Deploy to Vercel|staging copy for Vercel|done\. production:/i.test(raw);
}

const SOFASCORE_ACCESS_PREFIX = "[SOFASCORE_ACCESS]";
const PARTIAL_RUN_PATTERN = /failed with exit code -?\d+, continuing|Build\/deploy will continue with existing reports|Sofascore API is blocked for this session|\[SOFASCORE_ACCESS\].*"status"\s*:\s*"blocked"/i;
const NOOP_SUCCESS_PATTERN = /did not change; build and deployment are not needed|skipping lineup refresh|deployment skipped by configuration/i;
const FATAL_RUN_PATTERN = /(?:refresh|training) failed: |failed with exit code -?\d+(?!\d|, continuing)/i;
const STALE_FINISH_PATTERN = /finished on stale data/i;
const WRAPPED_CONTINUING_PATTERN = /(failed with exit code -?\d+,)[ \t]*\r?\n[ \t]*(continuing\b)/gi;

function unwrapContinuingLines(raw: string): string {
    return raw.replace(WRAPPED_CONTINUING_PATTERN, "$1 $2");
}

export function parseSofascoreAccessStatus(raw: string): SofascoreAccessStatus | null {
    const markerLines = raw
        .split(/\r?\n/)
        .filter((line) => line.includes(SOFASCORE_ACCESS_PREFIX));

    for (let index = markerLines.length - 1; index >= 0; index -= 1) {
        const line = markerLines[index];
        const payload = line.slice(line.indexOf(SOFASCORE_ACCESS_PREFIX) + SOFASCORE_ACCESS_PREFIX.length).trim();
        try {
            const parsed = JSON.parse(payload) as Partial<SofascoreAccessStatus>;
            if (parsed.status === "blocked") {
                return {
                    status: "blocked",
                    endpoint: String(parsed.endpoint || "unknown endpoint"),
                    code: parsed.code ?? "unknown code",
                    reason: String(parsed.reason || "unknown reason"),
                };
            }
        } catch {
            continue;
        }
    }

    if (!/Sofascore API is blocked for this session/i.test(raw)) return null;

    const endpoint = raw.match(/^Endpoint:\s*(.+)$/im)?.[1]?.trim() || "unknown endpoint";
    const response = raw.match(/^Response:\s*(\S+)(?:\s+(.+))?$/im);
    return {
        status: "blocked",
        endpoint,
        code: response?.[1] || "unknown code",
        reason: response?.[2]?.trim() || "unknown reason",
    };
}

export function classifyOperationalLog(log: string): OperationalLogStatus {
    const raw = unwrapContinuingLines(log);
    const accessBlocked = parseSofascoreAccessStatus(raw) !== null;
    if (FATAL_RUN_PATTERN.test(raw)) return "failed";
    if (STALE_FINISH_PATTERN.test(raw)) return "partial";
    if (/finished successfully/i.test(raw)) {
        return PARTIAL_RUN_PATTERN.test(raw) || accessBlocked ? "partial" : "success";
    }
    if (isBuildOrDeployLog(raw) && (accessBlocked || PARTIAL_RUN_PATTERN.test(raw))) return "partial";
    if (accessBlocked) return "failed";
    if (NOOP_SUCCESS_PATTERN.test(raw)) return "success";
    if (/failed with exit code|TerminatingError(?!\(Stop-Process\))|Jupyter command .* not found|DEV_NOT_READY|error=/i.test(raw)) return "failed";
    if (isBuildOrDeployLog(raw)) return "success";
    return "unknown";
}

function isCompleteLog(raw: string): boolean {
    return /Windows PowerShell transcript end|finished successfully|failed with exit code|TerminatingError/i.test(raw);
}

export function summarizeOperationalLog(log: string, status: OperationalLogStatus): string {
    const raw = unwrapContinuingLines(log);
    const lines = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const access = parseSofascoreAccessStatus(raw);

    if (status === "failed") {
        const fatal = lines.find((line) => FATAL_RUN_PATTERN.test(line));
        if (fatal) return fatal.slice(0, 240);
    }

    if (access && (status === "partial" || status === "failed")) {
        return `Sofascore access blocked: ${access.code} ${access.reason} (${access.endpoint}).`;
    }

    if (status === "partial") {
        const partial = lines.find((line) => PARTIAL_RUN_PATTERN.test(line));
        if (partial) return partial.slice(0, 240);
        const staleFinish = lines.find((line) => STALE_FINISH_PATTERN.test(line));
        if (staleFinish) return staleFinish.slice(0, 240);
    }

    if (status === "success") {
        const successLine = lines.find((line) => /finished successfully/i.test(line));
        if (successLine) return successLine.slice(0, 240);
        const noop = lines.find((line) => NOOP_SUCCESS_PATTERN.test(line));
        if (noop) return noop.slice(0, 240);
    }

    const failure = lines.find((line) => /failed with exit code|TerminatingError(?!\(Stop-Process\))|not found|DEV_NOT_READY|error=/i.test(line));
    if (failure) return failure.slice(0, 240);

    const success = lines.find((line) => /finished successfully/i.test(line));
    if (success) return success.slice(0, 240);

    const deploy = lines.find((line) => /done\. production:/i.test(line));
    if (deploy) return deploy.slice(0, 240);

    if (isBuildOrDeployLog(raw)) {
        return "Daily refresh reached the production build/deploy phase; this snapshot belongs to the current run.";
    }

    return status === "unknown" ? "Log ended without a clear success or failure marker." : status;
}

function shouldUseNewestLog(candidate: { mtimeMs: number }, raw: string): boolean {
    if (isCompleteLog(raw)) return true;
    if (isBuildOrDeployLog(raw)) return true;
    return Date.now() - candidate.mtimeMs <= ACTIVE_LOG_GRACE_MS;
}

function newestLogEntry(logDir: string, prefix: string, kind: OperationalLogEntry["kind"]): OperationalLogEntry | null {
    if (!fs.existsSync(logDir)) return null;
    let files: { fileName: string; filePath: string; mtimeMs: number; mtime: Date; size: number }[] = [];
    try {
        files = fs.readdirSync(logDir, { withFileTypes: true })
            .filter((entry) => entry.isFile() && entry.name.startsWith(prefix) && entry.name.endsWith(".log"))
            .map((entry) => {
                const filePath = path.join(logDir, entry.name);
                const stat = fs.statSync(filePath);
                return {
                    fileName: entry.name,
                    filePath,
                    mtimeMs: stat.mtimeMs,
                    mtime: stat.mtime,
                    size: stat.size,
                };
            })
            .sort((a, b) => b.mtimeMs - a.mtimeMs);
    } catch {
        return null;
    }

    let latest: typeof files[number] | undefined;
    let raw = "";

    for (const candidate of files) {
        let candidateRaw = "";
        try {
            candidateRaw = fs.readFileSync(candidate.filePath, "utf-8");
        } catch {
            continue;
        }

        if (!latest) {
            latest = candidate;
            raw = candidateRaw;
            if (shouldUseNewestLog(candidate, candidateRaw)) break;
            continue;
        }

        if (isCompleteLog(candidateRaw)) {
            latest = candidate;
            raw = candidateRaw;
            break;
        }
    }

    if (!latest) return null;

    try {
        const status = classifyOperationalLog(raw);
        return {
            kind,
            file_name: latest.fileName,
            started_at: startedAtFromLogName(latest.fileName),
            last_modified: latest.mtime.toISOString(),
            size_bytes: latest.size,
            status,
            summary: summarizeOperationalLog(raw, status),
            tail: raw.split(/\r?\n/).slice(-40),
            sofascore_access: parseSofascoreAccessStatus(raw),
        };
    } catch {
        return null;
    }
}

function loadOperationalStatusFromLogs(logDir: string): OperationalStatusArtifact | null {
    if (!fs.existsSync(logDir)) return null;
    const daily = newestLogEntry(logDir, "local-daily-refresh-", "daily");
    const weekly = newestLogEntry(logDir, "local-weekly-training-", "weekly");
    const lineup = newestLogEntry(logDir, "local-lineup-refresh-", "lineup");
    if (!daily && !weekly && !lineup) return null;

    return {
        generated_at: new Date().toISOString(),
        source_logs: logDir,
        daily,
        weekly,
        lineup,
    };
}

function newestOperationalLog(
    entries: Array<OperationalLogEntry | null | undefined>,
): OperationalLogEntry | null {
    return entries
        .filter((entry): entry is OperationalLogEntry => Boolean(entry))
        .sort((a, b) => Date.parse(b.last_modified) - Date.parse(a.last_modified))[0] ?? null;
}

function readPredictionReportInDateDir(dateDir: string): PredictionReport | null {
    return (
        normalizePredictionReport(readJson<RawPredictionReport>(path.join(dateDir, "predictions_finished.json"))) ??
        normalizePredictionReport(readJson<RawPredictionReport>(path.join(dateDir, "predictions_unfinished.json")))
    );
}

function safeReportDate(date: string): string | null {
    const normalized = normalizeReportDate(date);
    return normalized && isWithinAppDataCutoff(normalized) ? normalized : null;
}

function predictionReportMtime(dateDir: string): number {
    let latest = 0;
    for (const fileName of ["predictions_finished.json", "predictions_unfinished.json"]) {
        try {
            const stat = fs.statSync(
                /* turbopackIgnore: true */ path.join(
                    /* turbopackIgnore: true */ dateDir,
                    fileName,
                ),
            );
            latest = Math.max(latest, stat.mtimeMs);
        } catch {
            // Missing report files are expected for dates without predictions.
        }
    }
    return latest;
}

function newestExistingReportDir(dateDirs: string[]): string | null {
    return dateDirs
        .map((dir) => ({ dir, mtime: predictionReportMtime(dir) }))
        .filter(({ mtime }) => mtime > 0)
        .sort((a, b) => b.mtime - a.mtime)[0]?.dir ?? null;
}

const MATCH_EVENT_TYPES = new Set([
    "card",
    "goal",
    "injury_time",
    "period",
    "shootout",
    "substitution",
    "unknown",
    "var",
]);

function isTimelineEvent(value: unknown): value is MatchTimelineEvent {
    if (!value || typeof value !== "object") return false;
    const event = value as Partial<MatchTimelineEvent>;
    return (
        typeof event.id === "string" &&
        typeof event.source_type === "string" &&
        typeof event.type === "string" &&
        MATCH_EVENT_TYPES.has(event.type)
    );
}

function matchEventsFileMtime(filePath: string): number {
    try {
        return fs.existsSync(filePath) ? fs.statSync(filePath).mtimeMs : 0;
    } catch {
        return 0;
    }
}

function newestMatchEventsFile(paths: string[]): string | null {
    return paths
        .map((filePath) => ({ filePath, mtime: matchEventsFileMtime(filePath) }))
        .filter(({ mtime }) => mtime > 0)
        .sort((left, right) => right.mtime - left.mtime)[0]?.filePath ?? null;
}

export const loadMatchEventSnapshot = cache((
    date: string,
    eventId: number | string,
): MatchEventSnapshot | null => {
    const safeDate = safeReportDate(date);
    if (!safeDate || String(eventId).trim() === "") return null;

    const artifactPath = newestMatchEventsFile(
        reportDirs().map((dir) => path.join(dir, safeDate, "match_events.json")),
    );
    if (!artifactPath) return null;

    const artifact = readJson<MatchEventsArtifact>(artifactPath);
    if (artifact?.schema_version !== 1 || !artifact.matches || typeof artifact.matches !== "object") return null;
    const snapshot = artifact.matches[String(eventId)];
    if (!snapshot || !Array.isArray(snapshot.events)) return null;

    return { ...snapshot, events: snapshot.events.filter(isTimelineEvent) };
});


function isLineupPlayer(value: unknown): value is MatchLineupPlayer {
    if (!value || typeof value !== "object") return false;
    const player = value as Partial<MatchLineupPlayer>;
    return (
        typeof player.name === "string" &&
        (player.rating == null || typeof player.rating === "number")
    );
}
function isTopRatedPlayer(value: unknown): value is MatchTopRatedPlayer {
    if (!isLineupPlayer(value)) return false;
    const player = value as Partial<MatchTopRatedPlayer>;
    return (
        (player.team_side === "home" || player.team_side === "away") &&
        player.selection_method === "highest_rating"
    );
}

function isPlayerOfTheMatch(value: unknown): value is MatchPlayerOfTheMatch {
    if (!isLineupPlayer(value)) return false;
    const player = value as Partial<MatchPlayerOfTheMatch>;
    return (
        (player.team_side === "home" || player.team_side === "away") &&
        player.selection_method === "official"
    );
}



function isLineupSide(value: unknown): value is MatchLineupSide {
    if (!value || typeof value !== "object") return false;
    const side = value as Partial<MatchLineupSide>;
    return Array.isArray(side.starters) && Array.isArray(side.substitutes);
}

export interface LineupPlayerProfile {
    player: MatchLineupPlayer;
    teamName: string;
    reportDate: string;
    eventId: number | string;
}

function normalizeMatchLineupSnapshot(snapshot: MatchLineupSnapshot | undefined): MatchLineupSnapshot | null {
    if (!snapshot || !isLineupSide(snapshot.home) || !isLineupSide(snapshot.away)) return null;

    const topRatedPlayer = isTopRatedPlayer(snapshot.top_rated_player)
        ? snapshot.top_rated_player
        : undefined;
    const playerOfTheMatch = isPlayerOfTheMatch(snapshot.player_of_the_match)
        ? snapshot.player_of_the_match
        : undefined;

    return {
        ...snapshot,
        confirmed: Boolean(snapshot.confirmed),
        home: {
            ...snapshot.home,
            starters: snapshot.home.starters.filter(isLineupPlayer),
            substitutes: snapshot.home.substitutes.filter(isLineupPlayer),
        },
        away: {
            ...snapshot.away,
            starters: snapshot.away.starters.filter(isLineupPlayer),
            substitutes: snapshot.away.substitutes.filter(isLineupPlayer),
        },
        player_of_the_match: playerOfTheMatch,
        top_rated_player: topRatedPlayer,
    };
}

export const findPlayerInLineupReports = cache((playerId: number): LineupPlayerProfile | null => {
    if (!Number.isInteger(playerId) || playerId <= 0) return null;

    for (const reportDate of collectReportDates().reverse()) {
        const artifactPath = newestMatchEventsFile(
            reportDirs().map((dir) => path.join(dir, reportDate, "match_lineups.json")),
        );
        if (!artifactPath) continue;

        const artifact = readJson<MatchLineupsArtifact>(artifactPath);
        if (artifact?.schema_version !== 1 || !artifact.matches || typeof artifact.matches !== "object") continue;

        for (const rawSnapshot of Object.values(artifact.matches)) {
            const snapshot = normalizeMatchLineupSnapshot(rawSnapshot);
            if (!snapshot) continue;

            for (const [side, teamName] of [
                [snapshot.home, snapshot.home_team],
                [snapshot.away, snapshot.away_team],
            ] as const) {
                const player = [...side.starters, ...side.substitutes].find((candidate) => candidate.id === playerId);
                if (player) {
                    return { player, teamName: teamName ?? "", reportDate, eventId: snapshot.event_id };
                }
            }
        }
    }

    return null;
});

function readMatchLineupsArtifact(date: string): MatchLineupsArtifact | null {
    const safeDate = safeReportDate(date);
    if (!safeDate) return null;

    const artifactPath = newestMatchEventsFile(
        reportDirs().map((dir) => path.join(dir, safeDate, "match_lineups.json")),
    );
    if (!artifactPath) return null;

    const artifact = readJson<MatchLineupsArtifact>(artifactPath);
    if (artifact?.schema_version !== 1 || !artifact.matches || typeof artifact.matches !== "object") return null;
    return artifact;
}

export const loadMatchLineupSnapshot = cache((
    date: string,
    eventId: number | string,
): MatchLineupSnapshot | null => {
    if (String(eventId).trim() === "") return null;

    const artifact = readMatchLineupsArtifact(date);
    if (!artifact) return null;
    return normalizeMatchLineupSnapshot(artifact.matches[String(eventId)]);
});

export interface LineupTargetContextCounts {
    confirmed_lineup: number;
    baseline: number;
    baseline_fallback: number;
    other: number;
}

export interface LineupUsageDateSummary {
    date: string;
    total_matches: number;
    lineup_model_matches: number;
    target_contexts: LineupTargetContextCounts;
    lineups_collected: number;
    confirmed_lineups: number;
}

export interface LineupUsageSummary {
    dates: LineupUsageDateSummary[];
    totals: Omit<LineupUsageDateSummary, "date">;
}

function emptyLineupUsageCounters(): Omit<LineupUsageDateSummary, "date"> {
    return {
        total_matches: 0,
        lineup_model_matches: 0,
        target_contexts: { confirmed_lineup: 0, baseline: 0, baseline_fallback: 0, other: 0 },
        lineups_collected: 0,
        confirmed_lineups: 0,
    };
}

export function summarizeLineupUsage(
    rows: Array<{ date: string; report: PredictionReport | null; lineups: MatchLineupsArtifact | null }>,
): LineupUsageSummary {
    const totals = emptyLineupUsageCounters();
    const dates: LineupUsageDateSummary[] = [];

    for (const { date, report, lineups } of rows) {
        const counters = emptyLineupUsageCounters();

        for (const match of report?.matches ?? []) {
            counters.total_matches += 1;
            let lineupModelUsed = false;

            for (const variant of Object.values(match.prediction_variants ?? {})) {
                if (!variant) continue;
                if (variant.lineup_model_used) lineupModelUsed = true;

                for (const context of Object.values(variant.model_context_by_target ?? {})) {
                    if (context === "confirmed_lineup") counters.target_contexts.confirmed_lineup += 1;
                    else if (context === "baseline") counters.target_contexts.baseline += 1;
                    else if (context === "baseline_fallback") counters.target_contexts.baseline_fallback += 1;
                    else counters.target_contexts.other += 1;
                }
            }

            if (lineupModelUsed) counters.lineup_model_matches += 1;
        }

        for (const snapshot of Object.values(lineups?.matches ?? {})) {
            if (!snapshot || typeof snapshot !== "object") continue;
            counters.lineups_collected += 1;
            if (snapshot.confirmed) counters.confirmed_lineups += 1;
        }

        totals.total_matches += counters.total_matches;
        totals.lineup_model_matches += counters.lineup_model_matches;
        totals.lineups_collected += counters.lineups_collected;
        totals.confirmed_lineups += counters.confirmed_lineups;
        totals.target_contexts.confirmed_lineup += counters.target_contexts.confirmed_lineup;
        totals.target_contexts.baseline += counters.target_contexts.baseline;
        totals.target_contexts.baseline_fallback += counters.target_contexts.baseline_fallback;
        totals.target_contexts.other += counters.target_contexts.other;

        dates.push({ date, ...counters });
    }

    return { dates, totals };
}

export const loadLineupUsage = cache((limit: number = 7): LineupUsageSummary => {
    const dates = listAllReportDates().slice(-Math.max(1, limit));
    return summarizeLineupUsage(dates.map((date) => ({
        date,
        report: loadPredictionReport(date),
        lineups: readMatchLineupsArtifact(date),
    })));
});

export const loadPredictionReport = cache((date: string): PredictionReport | null => {
    const safeDate = safeReportDate(date);
    if (!safeDate) return null;

    const dateDirs = reportDirs().map((dir) => path.join(dir, safeDate));
    const newestDir = newestExistingReportDir(dateDirs);
    return newestDir ? readPredictionReportInDateDir(newestDir) : null;
});

export const loadAnalysisReport = cache((date: string): AnalysisReport | null => {
    const safeDate = safeReportDate(date);
    if (!safeDate) return null;

    for (const reportDir of reportDirs()) {
        const report = readJson<AnalysisReport>(path.join(reportDir, safeDate, "analysis.json"));
        if (report) return report;
    }
    return null;
});

export const listReportDates = cache((): string[] => {
    return filterReportDatesByWindow(collectReportDates());
});

export const listAllReportDates = cache((): string[] => collectReportDates());

export const loadAccuracyHistory = cache((): AccuracyHistoryArtifact | null => {
    for (const filePath of accuracyHistoryPaths()) {
        const artifact = readJson<AccuracyHistoryArtifact>(filePath);
        if (artifact?.schema_version !== ACCURACY_HISTORY_SCHEMA || !artifact.dates?.length) continue;
        return {
            ...artifact,
            dates: artifact.dates
                .filter((row) => isValidYmdDate(row.date) && row.models && typeof row.models === "object")
                .sort((a, b) => a.date.localeCompare(b.date)),
        };
    }
    return null;
});

export const loadModelDiagnostics = cache((): ModelDiagnosticsArtifact | null => {
    for (const filePath of modelDiagnosticsPaths()) {
        const artifact = readJson<ModelDiagnosticsArtifact>(filePath);
        if (!artifact?.models || typeof artifact.models !== "object") continue;
        return artifact;
    }
    return null;
});

export const loadOperationalStatus = cache((): OperationalStatusArtifact | null => {
    const artifacts: OperationalStatusArtifact[] = [];

    for (const filePath of operationalStatusPaths()) {
        const artifact = readJson<OperationalStatusArtifact>(filePath);
        if (!artifact) continue;
        artifacts.push(artifact);
    }

    if (allowSourceFallback()) {
        for (const logDir of [repoPath("logs"), ...siblingStableLogsDirs()]) {
            const artifact = loadOperationalStatusFromLogs(logDir);
            if (artifact) artifacts.push(artifact);
        }
    }

    if (artifacts.length === 0) return null;

    return {
        generated_at: artifacts
            .map((artifact) => artifact.generated_at)
            .sort()
            .at(-1) ?? new Date().toISOString(),
        source_logs: artifacts.map((artifact) => artifact.source_logs).filter(Boolean).join(" | "),
        daily: newestOperationalLog(artifacts.map((artifact) => artifact.daily)),
        weekly: newestOperationalLog(artifacts.map((artifact) => artifact.weekly)),
        lineup: newestOperationalLog(artifacts.map((artifact) => artifact.lineup)),
        source_health: artifacts
            .filter((artifact) => artifact.source_health)
            .sort((a, b) => Date.parse(b.generated_at) - Date.parse(a.generated_at))[0]?.source_health ?? null,
    };
});

export function getLatestReportDate(): string | null {
    const dates = listReportDates();
    return dates.length > 0 ? dates[dates.length - 1] : null;
}

export function getMatchPrediction(report: PredictionReport, matchId: string | number): PredictionMatch | undefined {
    const numericId = typeof matchId === "number" ? matchId : Number.parseInt(matchId, 10);
    if (Number.isFinite(numericId)) {
        const byEventId = report.matches.find((m) => m.event_id === numericId);
        if (byEventId) return byEventId;
    }

    return report.matches.find((m) => m.id === String(matchId));
}

export function getMatchesByLeague(report: PredictionReport, league: string): PredictionMatch[] {
    return report.matches.filter((m) => m.league === league);
}

export function getModelAccuracySummary(report: PredictionReport): Record<string, ModelAccuracy> {
    const summary: Record<string, ModelAccuracy> = {};
    for (const match of report.matches) {
        for (const [model, { correct }] of Object.entries(settleSavedResultPicks(match))) {
            const row = summary[model] ??= { correct: 0, incorrect: 0, total: 0, accuracy_pct: 0 };
            row[correct ? "correct" : "incorrect"]++;
            row.total++;
        }
    }
    for (const row of Object.values(summary)) row.accuracy_pct = roundPercent(row.correct / row.total);
    return summary;
}

export function summarizeAccuracySkips(matches: PredictionMatch[]): Partial<Record<AccuracySkipReason, number>> {
    const skips: Partial<Record<AccuracySkipReason, number>> = {};
    for (const match of matches) {
        const reason = consensusSkipReason(match);
        if (reason) skips[reason] = (skips[reason] ?? 0) + 1;
    }
    return skips;
}

export function computeConsensusAccuracy(matches: PredictionMatch[]): ModelAccuracy {
    const settled = matches
        .map(settleConsensusResult)
        .filter((settlement) => settlement.status !== "unavailable");
    const correct = settled.filter((settlement) => settlement.status === "correct").length;
    const total = settled.length;
    return {
        correct,
        incorrect: Math.max(0, total - correct),
        total,
        accuracy_pct: total > 0 ? Math.round((correct / total) * 1000) / 10 : 0,
    };
}

export interface ModelComparisonRow {
    model: string;
    testAccuracy: number;
    testF1: number;
    liveAccuracy: number;
    liveMatches: number;
    brierScore: number;
    trainTime: number;
    predictTime: number;
    memory: number;
    modelSize: number;
}

export function loadComparisonSummary(): ModelComparisonRow[] {
    const prebuilt = process.env.SOFASCORE_DATA_DIR
        ? path.join(process.env.SOFASCORE_DATA_DIR, "models", "comparison_summary.csv")
        : repoPath(".data", "models", "comparison_summary.csv");
    const dev = allowSourceFallback() ? repoPath("SofascoreData", "data", "models", "comparison_summary.csv") : "";
    const filePath = fs.existsSync(prebuilt) ? prebuilt : dev;
    if (!fs.existsSync(filePath)) return [];

    const raw = fs.readFileSync(filePath, "utf-8").trim();
    const lines = raw.split(/\r?\n/);
    if (lines.length < 2) return [];

    const num = (s: string): number => {
        const v = parseFloat(s);
        return Number.isFinite(v) ? v : 0;
    };
    const int = (s: string): number => {
        const v = parseInt(s, 10);
        return Number.isFinite(v) ? v : 0;
    };

    const parseCsvLine = (line: string): string[] => {
        const cols: string[] = [];
        let current = "";
        let quoted = false;

        for (let i = 0; i < line.length; i++) {
            const char = line[i];
            const next = line[i + 1];

            if (char === '"' && quoted && next === '"') {
                current += '"';
                i++;
            } else if (char === '"') {
                quoted = !quoted;
            } else if (char === "," && !quoted) {
                cols.push(current);
                current = "";
            } else {
                current += char;
            }
        }

        cols.push(current);
        return cols;
    };

    const rows: ModelComparisonRow[] = [];
    for (let i = 1; i < lines.length; i++) {
        const cols = parseCsvLine(lines[i]);
        if (cols.length < 10) continue;
        rows.push({
            model: cols[0],
            testAccuracy: num(cols[1]),
            testF1: num(cols[2]),
            liveAccuracy: num(cols[3]),
            liveMatches: int(cols[4]),
            brierScore: num(cols[5]),
            trainTime: num(cols[6]),
            predictTime: num(cols[7]),
            memory: num(cols[8]),
            modelSize: num(cols[9]),
        });
    }
    return rows;
}

export interface AccuracyOverTimePoint {
    date: string;
    [model: string]: number | string;
}

function addAccuracyStats(
    running: Record<string, { correct: number; total: number }>,
    model: string,
    acc: AccuracyHistoryModelStats | ModelAccuracy
): void {
    if (!running[model]) running[model] = { correct: 0, total: 0 };
    running[model].correct += Number.isFinite(acc.correct) ? acc.correct : 0;
    running[model].total += Number.isFinite(acc.total) ? acc.total : 0;
}

function accuracyPoint(date: string, running: Record<string, { correct: number; total: number }>): AccuracyOverTimePoint {
    const point: AccuracyOverTimePoint = { date };
    for (const [model, stats] of Object.entries(running)) {
        point[model] = stats.total > 0 ? Math.round((stats.correct / stats.total) * 1000) / 10 : 0;
    }
    return point;
}

export function computeAccuracyOverTime(dates?: string[]): AccuracyOverTimePoint[] {
    const points: AccuracyOverTimePoint[] = [];
    const running: Record<string, { correct: number; total: number }> = {};

    if (!dates) {
        const history = loadAccuracyHistory();
        if (history?.dates?.length) {
            for (const row of history.dates) {
                if (Object.keys(row.models).length === 0) continue;
                for (const [model, acc] of Object.entries(row.models)) {
                    addAccuracyStats(running, model, acc);
                }
                points.push(accuracyPoint(row.date, running));
            }
            return points;
        }
    }

    const reportDates = dates ?? listAllReportDates();

    for (const date of reportDates) {
        const report = loadPredictionReport(date);
        if (!report) continue;

        const accuracy = Object.entries(getModelAccuracySummary(report));
        if (accuracy.length === 0) continue;
        for (const [model, acc] of accuracy) {
            addAccuracyStats(running, model, acc);
        }

        points.push(accuracyPoint(date, running));
    }
    return points;
}

export interface ResultTypeBreakdown {
    model: string;
    HOME: number | null;
    DRAW: number | null;
    AWAY: number | null;
}

export function computeResultTypeAccuracy(dates: string[]): ResultTypeBreakdown[] {
    const byModel: Record<string, Record<MatchResult, { correct: number; total: number }>> = {};

    for (const date of dates) {
        for (const match of loadPredictionReport(date)?.matches ?? []) {
            for (const [model, { actual, correct }] of Object.entries(settleSavedResultPicks(match))) {
                byModel[model] ??= {
                    HOME: { correct: 0, total: 0 },
                    DRAW: { correct: 0, total: 0 },
                    AWAY: { correct: 0, total: 0 },
                };
                byModel[model][actual].total++;
                if (correct) byModel[model][actual].correct++;
            }
        }
    }

    const share = ({ correct, total }: { correct: number; total: number }) => total > 0 ? roundPercent(correct / total) : null;
    return Object.entries(byModel)
        .sort(([a], [b]) => Number(a === "consensus") - Number(b === "consensus") || a.localeCompare(b))
        .map(([model, row]) => ({ model, HOME: share(row.HOME), DRAW: share(row.DRAW), AWAY: share(row.AWAY) }));
}

export function aggregateAccuracy(dates?: string[]): Record<string, ModelAccuracy> {
    const totals = new Map<string, ModelAccuracy>();
    const history = !dates ? loadAccuracyHistory() : null;
    if (history?.dates?.length) {
        for (const row of history.dates) {
            for (const [model, acc] of Object.entries(row.models)) {
                const existing = totals.get(model);
                if (existing) {
                    existing.correct += acc.correct;
                    existing.incorrect += acc.incorrect;
                    existing.total += acc.total;
                } else {
                    totals.set(model, { ...acc, accuracy_pct: 0 });
                }
            }
        }
    } else {
        const reportDates = dates ?? listAllReportDates();
        for (const date of reportDates) {
            const report = loadPredictionReport(date);
            if (!report) continue;

            for (const [model, acc] of Object.entries(getModelAccuracySummary(report))) {
                const existing = totals.get(model);
                if (existing) {
                    existing.correct += acc.correct;
                    existing.incorrect += acc.incorrect;
                    existing.total += acc.total;
                } else {
                    totals.set(model, { ...acc });
                }
            }
        }
    }

    const result: Record<string, ModelAccuracy> = {};
    totals.forEach((acc, model) => {
        acc.accuracy_pct = acc.total > 0 ? Math.round((acc.correct / acc.total) * 1000) / 10 : 0;
        result[model] = acc;
    });

    return result;
}

function roundPercent(value: number): number {
    return Math.round(value * 1000) / 10;
}

type CompetitionStats = CompetitionReliabilityRow & { confidenceSum: number; confidenceCount: number };

function emptyCompetitionStats(): CompetitionStats {
    return {
        competitionKey: "",
        total: 0,
        correct: 0,
        incorrect: 0,
        accuracy_pct: 0,
        avg_confidence_pct: null,
        confidenceSum: 0,
        confidenceCount: 0,
    };
}

export function computeCompetitionReliability(dates?: string[]): CompetitionReliabilityRow[] {
    const reportDates = dates ?? listAllReportDates();
    const stats = new Map<string, CompetitionStats>();

    for (const date of reportDates) {
        const report = loadPredictionReport(date);
        if (!report) continue;

        for (const match of report.matches) {
            const settlement = settleConsensusResult(match);
            if (settlement.status === "unavailable") continue;

            const competitionKey = `${match.comp_type}/${match.league}`.toLowerCase().replace(/\\/g, "/");
            const current = stats.get(competitionKey) ?? { ...emptyCompetitionStats(), competitionKey };
            current.total += 1;
            if (settlement.probability != null) {
                current.confidenceSum += settlement.probability;
                current.confidenceCount += 1;
            }
            if (settlement.status === "correct") current.correct += 1;
            else current.incorrect += 1;
            stats.set(competitionKey, current);
        }
    }

    return Array.from(stats.values())
        .map(({ confidenceSum, confidenceCount, ...row }) => ({
            ...row,
            accuracy_pct: row.total > 0 ? roundPercent(row.correct / row.total) : 0,
            avg_confidence_pct: confidenceCount > 0 ? roundPercent(confidenceSum / confidenceCount / 100) : null,
        }))
        .sort((a, b) => b.total - a.total || b.accuracy_pct - a.accuracy_pct || a.competitionKey.localeCompare(b.competitionKey));
}

const CONSENSUS_CONFIDENCE_BUCKETS: Array<{ label: string; min: number; max: number | null }> = [
    { label: "<40", min: 0, max: 40 },
    { label: "40-45", min: 40, max: 45 },
    { label: "45-50", min: 45, max: 50 },
    { label: "50-55", min: 50, max: 55 },
    { label: "55-60", min: 55, max: 60 },
    { label: "60+", min: 60, max: null },
];

let confidenceBucketsMemo: { key: string; rows: ConsensusConfidenceBucketRow[] } | null = null;

/** The same rows as computeConsensusConfidenceBuckets(), but only days with evaluated picks are read, and only once per publication. */
export function loadConsensusConfidenceBuckets(): ConsensusConfidenceBucketRow[] {
    const settledDays = loadAccuracyHistory()?.dates.filter((row) => (row.models.consensus?.total ?? 0) > 0);
    if (!settledDays) return computeConsensusConfidenceBuckets();
    const key = JSON.stringify(settledDays.map((row) => [row.date, row.models.consensus]));
    if (confidenceBucketsMemo?.key !== key) {
        confidenceBucketsMemo = { key, rows: computeConsensusConfidenceBuckets(settledDays.map((row) => row.date)) };
    }
    return confidenceBucketsMemo.rows;
}

export function computeConsensusConfidenceBuckets(dates?: string[]): ConsensusConfidenceBucketRow[] {
    const reportDates = dates ?? listAllReportDates();
    const stats = CONSENSUS_CONFIDENCE_BUCKETS.map((bucket) => ({
        ...bucket,
        total: 0,
        correct: 0,
        incorrect: 0,
        accuracy_pct: 0,
        avg_confidence_pct: 0,
        confidenceSum: 0,
    }));

    for (const date of reportDates) {
        const report = loadPredictionReport(date);
        if (!report) continue;

        for (const match of report.matches) {
            const settlement = settleConsensusResult(match);
            const confidence = settlement.probability;
            if (settlement.status === "unavailable" || confidence == null) continue;
            const resolved = settlement.status === "correct";

            const bucket = stats.find((row) => confidence >= row.min && (row.max === null || confidence < row.max));
            if (!bucket) continue;

            bucket.total += 1;
            bucket.confidenceSum += confidence;
            if (resolved) bucket.correct += 1;
            else bucket.incorrect += 1;
        }
    }

    return stats.map(({ confidenceSum, ...row }) => ({
        ...row,
        accuracy_pct: row.total > 0 ? roundPercent(row.correct / row.total) : 0,
        avg_confidence_pct: row.total > 0 ? roundPercent(confidenceSum / row.total / 100) : 0,
    }));
}
