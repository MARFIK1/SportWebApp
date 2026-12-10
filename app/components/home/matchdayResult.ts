import type { ConsensusPrediction, MatchResult, PredictionMatch, PrematchForecast } from "@/types/predictions";
import { latestRecordMarkets } from "@/app/match/[id]/prematchSummary";

export type RecordedResult = PrematchForecast["markets"]["result"];
export interface MatchdayResult {
    pick: MatchResult;
    probabilities: Partial<Record<MatchResult, number>> | undefined;
    fromRecord: boolean;
}

const isOutcome = (value: unknown): value is MatchResult => value === "HOME" || value === "DRAW" || value === "AWAY";

export function resolveMatchdayResult(consensus: ConsensusPrediction | null | undefined, recorded: RecordedResult | undefined): MatchdayResult | null {
    if (recorded && isOutcome(recorded.prediction)) {
        return { pick: recorded.prediction, probabilities: recorded.probabilities_pct ?? undefined, fromRecord: true };
    }
    return consensus?.prediction ? { pick: consensus.prediction, probabilities: consensus.avg_probabilities, fromRecord: false } : null;
}

export function matchdayResult(match: PredictionMatch): MatchdayResult | null {
    return resolveMatchdayResult(match.predictions.consensus, latestRecordMarkets(match)?.result ?? null);
}
