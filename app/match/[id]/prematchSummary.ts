import type { PredictionMatch, PrematchForecast } from "@/types/predictions";
import { getProbabilityScale } from "@/app/util/predictions/confidence";

export type ForecastedMatch = Pick<PredictionMatch, "prematch_forecasts" | "start_timestamp">;
export type RecordIssue = "late_record" | "unverified_record";

const STAGES = ["before_lineups", "confirmed_lineups"] as const;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3}|\.\d{6})?(?:Z|[+-]\d{2}:\d{2})$/;
const instant = (value: unknown) => typeof value === "string" && INSTANT.test(value) ? Date.parse(value) : NaN;

// The same rules are in SofascoreData/sofascore/forecast_history.py and scripts/lib/prematch-accuracy.cjs.
// SofascoreData/tests/fixtures/prematch_accuracy_cases.json checks all three.
function recordIssue(record: PrematchForecast, startTimestamp: unknown): RecordIssue | null {
    if (!record.markets || record.variant !== "without_odds") return "unverified_record";
    const recorded = instant(record.recorded_at);
    const generated = record.generated_at ? instant(record.generated_at) : recorded;
    const kickoffs = record.kickoff_at ? [instant(record.kickoff_at)] : [];
    if (startTimestamp != null && startTimestamp !== "") kickoffs.push(Number(startTimestamp) * 1000 || NaN);
    if (!kickoffs.length || ![recorded, generated, ...kickoffs].every(Number.isFinite) || generated > recorded) {
        return "unverified_record";
    }
    return recorded < Math.min(...kickoffs) ? null : "late_record";
}

function checkedRecords(match: ForecastedMatch | null | undefined) {
    return STAGES.flatMap(stage => {
        const record = match?.prematch_forecasts?.[stage];
        return record ? [{ stage, record, issue: recordIssue(record, match.start_timestamp) }] : [];
    });
}

export function forecastRecords(match: ForecastedMatch | null | undefined) {
    return checkedRecords(match)
        .flatMap(({ stage, record, issue }) => issue ? [] : [{ stage, record }])
        .sort((a, b) => Date.parse(a.record.recorded_at) - Date.parse(b.record.recorded_at));
}

export function missingRecordReason(match: ForecastedMatch): RecordIssue | "no_record" | null {
    const issues = checkedRecords(match).map(({ issue }) => issue);
    if (!issues.length) return "no_record";
    if (issues.includes(null)) return null;
    return issues.includes("late_record") ? "late_record" : "unverified_record";
}

export function latestRecordMarkets(match: ForecastedMatch | null | undefined): PrematchForecast["markets"] | null {
    return forecastRecords(match).at(-1)?.record.markets ?? null;
}

export function reportMarkets(match: PredictionMatch | null, status: string): PrematchForecast["markets"] | null {
    return match && status === "upcoming" ? marketsFromReport(match) : null;
}

export function unconfirmedReportMarkets(match: PredictionMatch | null | undefined): PrematchForecast["markets"] | null {
    return match ? marketsFromReport(match) : null;
}

function marketsFromReport(match: PredictionMatch): PrematchForecast["markets"] | null {
    const variant = match.prediction_variants?.without_odds;
    if (!variant && (match.default_prediction_variant === "with_odds" || match.prediction_variants?.with_odds)) return null;
    const consensus = variant ? variant.consensus : match.predictions.consensus;
    const markets = variant ? variant.market_predictions : match.market_predictions;
    const btts = markets?.btts?.consensus;
    const goals = markets?.total_goals?.consensus.prediction;
    if (!consensus?.prediction && btts?.prediction == null && typeof goals !== "number") return null;
    const probabilities = consensus?.avg_probabilities;
    const scale = getProbabilityScale(probabilities);
    return {
        result: consensus?.prediction ? {
            prediction: consensus.prediction,
            probabilities_pct: probabilities ? Object.fromEntries(Object.entries(probabilities).map(([k, v]) => [k, v * scale])) : null,
        } : null,
        btts: btts?.prediction != null ? { prediction: btts.prediction, probabilities_pct: btts.avg_probabilities } : null,
        total_goals: typeof goals === "number" ? { prediction: goals, probabilities_pct: null } : null,
    };
}
