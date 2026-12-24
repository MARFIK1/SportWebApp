import { sameForecast } from "@/app/predictions/predictionBoard";
import { getConsensusDecisionPolicyOverride, getProbabilityScale, OUTCOMES } from "@/app/util/predictions/confidence";
import { settlePrematchForecast } from "@/app/util/predictions/marketSettlement";
import { resultFromScorePair, type ScorePair } from "@/app/util/predictions/matchResult";
import type { ConsensusPrediction, MatchResult, ModelPrediction, PredictionMatch } from "@/types/predictions";
import { latestRecordMarkets } from "./prematchSummary";

export interface StageForecast {
    pick: MatchResult;
    probabilities: Record<MatchResult, number | null>;
    /** Empty when the single models belong to another version of the forecast. */
    models: [string, ModelPrediction][];
    votes: Record<MatchResult, number>;
    /** The result with more votes than the pick; the pick follows the average chances, not the votes. */
    votedMore: MatchResult | null;
    /** The draw was picked by the decision rule although another result has a higher chance. */
    drawByRule: boolean;
    /** The forecast shown was saved before kickoff. */
    recorded: boolean;
    verdict: "correct" | "incorrect" | null;
    actual: MatchResult | null;
}

const SHORT_NAMES: Record<string, string> = {
    "Logistic Regression": "LR", "Random Forest": "RF", KNN: "KNN", MLP: "MLP",
    XGBoost: "XGB", LightGBM: "LGB", Ensemble: "ENS", Stacking: "STA",
};

export function modelShortName(name: string): string {
    if (SHORT_NAMES[name]) return SHORT_NAMES[name];
    const words = name.split(/[\s_-]+/).filter(Boolean);
    return (words.length > 1 ? words.map(word => word[0]).join("") : name).slice(0, 3).toUpperCase();
}

export function modelsWithPick(models: [string, ModelPrediction][]): [string, ModelPrediction][] {
    return models.filter(([, model]) => model?.prediction && OUTCOMES.includes(model.prediction));
}

/** The model picked a result that does not have its highest chance, which some models do by a separate rule. */
export function picksByRule(models: [string, ModelPrediction][]): boolean {
    return models.some(([, { prediction, probabilities }]) => prediction && probabilities
        && OUTCOMES.some(outcome => (probabilities[outcome] ?? 0) > (probabilities[prediction] ?? 0)));
}

export function buildStageForecast({ match, consensus, models, withOdds, upcoming, score90 }: {
    match: PredictionMatch;
    consensus: ConsensusPrediction | undefined;
    models: [string, ModelPrediction][];
    withOdds: boolean;
    upcoming: boolean;
    score90: ScorePair | null;
}): StageForecast | null {
    // Only the version without odds is saved before kickoff.
    const markets = withOdds ? null : latestRecordMarkets(match);
    const saved = markets?.result?.prediction
        ? { prediction: markets.result.prediction, avg_probabilities: markets.result.probabilities_pct ?? {} } as unknown as ConsensusPrediction
        : null;
    const report = consensus?.prediction ? consensus : null;
    const same = Boolean(saved && report && sameForecast(report, saved));
    const shown = report && (upcoming || !saved || same) ? report : saved;
    if (!shown?.prediction) return null;

    const pick = shown.prediction;
    const scale = getProbabilityScale(shown.avg_probabilities);
    const probability = (outcome: MatchResult) => {
        const value = shown.avg_probabilities?.[outcome];
        return typeof value === "number" && Number.isFinite(value) ? value * scale : null;
    };
    const voters = shown === report ? modelsWithPick(models) : [];
    const count = (outcome: MatchResult) => voters.filter(([, model]) => model.prediction === outcome).length;
    const votes = { HOME: count("HOME"), DRAW: count("DRAW"), AWAY: count("AWAY") };
    const probabilities = { HOME: probability("HOME"), DRAW: probability("DRAW"), AWAY: probability("AWAY") };
    const mostLikely = OUTCOMES.every(outcome => (probabilities[outcome] ?? 0) <= (probabilities[pick] ?? 0));
    const leader = OUTCOMES.reduce((best, outcome) => votes[outcome] > votes[best] ? outcome : best, pick);
    const recorded = saved !== null && (same || shown === saved);
    const settled = recorded && score90 ? settlePrematchForecast(markets, score90).result.status : "unavailable";
    return {
        pick,
        probabilities,
        models: voters,
        votes,
        votedMore: mostLikely && leader !== pick ? leader : null,
        drawByRule: pick === "DRAW" && getConsensusDecisionPolicyOverride(shown) !== null,
        recorded,
        verdict: settled === "unavailable" ? null : settled,
        actual: resultFromScorePair(score90),
    };
}
