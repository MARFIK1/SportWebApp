import { parseScorePair, resolvePredictionMatchResult, resultFromScorePair, scoreAfter90, type ScorePair } from "@/app/util/predictions/matchResult";
import { latestRecordMarkets, missingRecordReason, unconfirmedReportMarkets, type RecordIssue } from "@/app/match/[id]/prematchSummary";
import { isFinishedMatchStatus } from "@/app/util/data/matchStatus";
import type {
    ConsensusPrediction,
    MarketPrediction,
    MatchResult,
    PredictionMatch,
    PrematchForecast,
} from "@/types/predictions";

export type MarketSettlementKey =
    | "result"
    | "btts"
    | "over_1_5"
    | "over_2_5"
    | "corners_over_8_5"
    | "cards_over_3_5";

export type MarketSettlementStatus = "correct" | "incorrect" | "unavailable";

export interface MarketSettlement {
    key: MarketSettlementKey;
    prediction: string | null;
    probability: number | null;
    actualOutcome: string | null;
    actualValue: string | number | null;
    status: MarketSettlementStatus;
}

interface MarketSettlementInput {
    match: PredictionMatch;
    consensus?: ConsensusPrediction;
    marketPredictions?: PredictionMatch["market_predictions"];
}

function normalizedLabel(value: string | number | null | undefined): string | null {
    if (value == null) return null;
    const label = String(value).trim().toUpperCase();
    return label || null;
}

function finiteNumber(value: number | null | undefined): number | null {
    return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function cardsForMarket(match: PredictionMatch, market: MarketPrediction | undefined): number | null {
    const profile = market?.consensus.card_settlement_profile ?? "yellow_only_v1";
    if (!["yellow_only_v1", "pl_total_cards_1_2_3_v1"].includes(profile)) return null;
    const byProfile = match.actual_cards_by_profile;
    if (byProfile && Object.prototype.hasOwnProperty.call(byProfile, profile)) {
        return finiteNumber(byProfile[profile]);
    }
    return (match.actual_cards_profile ?? "yellow_only_v1") === profile
        ? finiteNumber(match.actual_cards)
        : null;
}

export function selectedProbability(
    prediction: string | null,
    probabilities: Record<string, number> | undefined,
): number | null {
    if (!prediction || !probabilities) return null;

    const entry = Object.entries(probabilities).find(
        ([key]) => normalizedLabel(key) === prediction,
    );
    const probability = finiteNumber(entry?.[1]);
    if (probability == null) return null;

    const finiteProbabilities = Object.values(probabilities).filter(
        (value): value is number => typeof value === "number" && Number.isFinite(value),
    );
    const scale = finiteProbabilities.length > 0 && Math.max(...finiteProbabilities) <= 1 ? 100 : 1;
    return probability * scale;
}

function settlement(
    key: MarketSettlementKey,
    prediction: string | number | null | undefined,
    probabilities: Record<string, number> | undefined,
    actualOutcome: string | null,
    actualValue: string | number | null,
): MarketSettlement {
    const normalizedPrediction = normalizedLabel(prediction);
    const probability = selectedProbability(normalizedPrediction, probabilities);
    const status = normalizedPrediction == null || actualOutcome == null
        ? "unavailable"
        : normalizedPrediction === actualOutcome
            ? "correct"
            : "incorrect";

    return {
        key,
        prediction: normalizedPrediction,
        probability,
        actualOutcome,
        actualValue,
        status,
    };
}

function marketSettlement(
    key: Exclude<MarketSettlementKey, "result">,
    market: MarketPrediction | undefined,
    actualOutcome: string | null,
    actualValue: string | number | null,
): MarketSettlement {
    return settlement(
        key,
        market?.consensus.prediction,
        market?.consensus.avg_probabilities,
        actualOutcome,
        actualValue,
    );
}

export type ForecastSource = "prematch_record" | "report";
export type SourcedSettlement = MarketSettlement & { source: ForecastSource | null };
type RecordedMarkets = PrematchForecast["markets"];

export function settlePrematchForecast(
    recorded: RecordedMarkets | null | undefined,
    score90: ScorePair | null,
    report?: RecordedMarkets | null,
): Record<"result" | "btts", SourcedSettlement> {
    const actualResult = resultFromScorePair(score90);
    const actualBtts = score90 ? (score90.home > 0 && score90.away > 0 ? "YES" : "NO") : null;
    const settle = (key: "result" | "btts", actual: string | null): SourcedSettlement => {
        const fromRecord = recorded?.[key]?.prediction != null ? recorded[key] : null;
        const fromReport = !fromRecord && report?.[key]?.prediction != null ? report[key] : null;
        const market = fromRecord ?? fromReport;
        const row = settlement(key, market?.prediction, market?.probabilities_pct ?? undefined, actual, actual);
        if (fromRecord) return { ...row, source: "prematch_record" };
        if (fromReport) return { ...row, status: "unavailable", source: "report" };
        return { ...row, source: null };
    };
    return { result: settle("result", actualResult), btts: settle("btts", actualBtts) };
}

export function settleConsensusResult(match: PredictionMatch): SourcedSettlement {
    const state = resolvePredictionMatchResult(match);
    return settlePrematchForecast(
        latestRecordMarkets(match),
        scoreAfter90(state, state.regularScore),
        unconfirmedReportMarkets(match),
    ).result;
}

/** 1X2 picks saved before kickoff, by model name and "consensus"; empty when the match cannot be settled. */
export function settleSavedResultPicks(match: PredictionMatch) {
    const market = latestRecordMarkets(match)?.result;
    const state = resolvePredictionMatchResult(match);
    const actual = resultFromScorePair(scoreAfter90(state, state.regularScore));
    const settled: Record<string, { prediction: string; actual: MatchResult; correct: boolean }> = {};
    if (!market || !actual) return settled;
    for (const [name, pick] of Object.entries({ ...market.models, consensus: market.prediction })) {
        const prediction = normalizedLabel(pick);
        if (prediction) settled[name] = { prediction, actual, correct: prediction === actual };
    }
    return settled;
}

export type AccuracySkipReason = RecordIssue | "no_record" | "no_pick" | "no_score_90";

export function consensusSkipReason(match: PredictionMatch): AccuracySkipReason | null {
    const state = resolvePredictionMatchResult(match);
    if (!state.isFinished) return null;
    const missing = missingRecordReason(match);
    if (missing) return missing;
    if (latestRecordMarkets(match)?.result?.prediction == null) return "no_pick";
    return scoreAfter90(state, state.regularScore) ? null : "no_score_90";
}

export function buildMarketSettlements({
    match,
    consensus,
    marketPredictions,
}: MarketSettlementInput): MarketSettlement[] {
    const isFinished = isFinishedMatchStatus(match.status);
    const score = isFinished ? parseScorePair(match.actual_score) : null;
    const totalGoals = score ? score.home + score.away : null;
    const actualResult: MatchResult | null = isFinished
        ? match.actual_result ?? resultFromScorePair(score)
        : null;
    const actualBtts = score ? (score.home > 0 && score.away > 0 ? "YES" : "NO") : null;
    const actualOver15 = totalGoals == null ? null : totalGoals > 1.5 ? "OVER" : "UNDER";
    const actualOver25 = totalGoals == null ? null : totalGoals > 2.5 ? "OVER" : "UNDER";
    const actualCorners = isFinished ? finiteNumber(match.actual_corners) : null;
    const actualCards = isFinished ? cardsForMarket(match, marketPredictions?.cards_over_3_5) : null;

    return [
        settlement(
            "result",
            consensus?.prediction,
            consensus?.avg_probabilities,
            actualResult,
            actualResult,
        ),
        marketSettlement("btts", marketPredictions?.btts, actualBtts, actualBtts),
        marketSettlement("over_1_5", marketPredictions?.over_1_5, actualOver15, totalGoals),
        marketSettlement("over_2_5", marketPredictions?.over_2_5, actualOver25, totalGoals),
        marketSettlement(
            "corners_over_8_5",
            marketPredictions?.corners_over_8_5,
            actualCorners == null ? null : actualCorners > 8.5 ? "OVER" : "UNDER",
            actualCorners,
        ),
        marketSettlement(
            "cards_over_3_5",
            marketPredictions?.cards_over_3_5,
            actualCards == null ? null : actualCards > 3.5 ? "OVER" : "UNDER",
            actualCards,
        ),
    ];
}
