import type { ConsensusPrediction, PredictionMatch } from "@/types/predictions";
import { latestRecordMarkets } from "@/app/match/[id]/prematchSummary";
import { getDrawWatchSignalFromPredictions } from "@/app/util/predictions/drawWatch";

export function consensusRowDisplay(match: PredictionMatch, isFinished: boolean) {
    const recorded = isFinished ? latestRecordMarkets(match)?.result : null;
    if (recorded?.prediction) {
        return {
            consensus: {
                prediction: recorded.prediction,
                agreement: null,
                agreement_pct: null,
                votes: {},
                avg_probabilities: recorded.probabilities_pct ?? {},
                correct: null,
            } as unknown as ConsensusPrediction,
            drawWatch: null,
        };
    }
    return {
        consensus: match.predictions.consensus as ConsensusPrediction | undefined,
        drawWatch: getDrawWatchSignalFromPredictions(match.predictions),
    };
}
