import type { PredictionMatch, PrematchForecast } from "@/types/predictions";
import { getProbabilityScale } from "@/app/util/predictions/confidence";

type History = PredictionMatch["prematch_forecasts"];

export function forecastRecords(history: History) {
    return (["before_lineups", "confirmed_lineups"] as const).flatMap(stage => {
        const record = history?.[stage];
        if (!record?.markets || record.variant !== "without_odds") return [];
        const recorded = Date.parse(record.recorded_at);
        const generated = Date.parse(record.generated_at ?? record.recorded_at);
        if (!Number.isFinite(recorded) || !Number.isFinite(generated) || generated > recorded ||
            (record.kickoff_at && !(recorded < Date.parse(record.kickoff_at)))) return [];
        return [{ stage, record }];
    }).sort((a, b) => Date.parse(a.record.recorded_at) - Date.parse(b.record.recorded_at));
}

export function latestRecordMarkets(match: PredictionMatch | null | undefined): PrematchForecast["markets"] | null {
    return forecastRecords(match?.prematch_forecasts).at(-1)?.record.markets ?? null;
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
