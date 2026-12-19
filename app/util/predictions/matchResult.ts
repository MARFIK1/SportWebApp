import type {
    ConsensusPrediction,
    MatchResult,
    ModelPrediction,
    PredictionMatch,
    PredictionVariant,
} from "@/types/predictions";
import type { SofascoreMatch } from "@/types/sofascore";
import {
    isFinishedMatchStatus,
    isInactiveMatchStatus,
    isLiveMatchStatus,
    normalizeMatchStatus,
} from "@/app/util/data/matchStatus";

export interface ScorePair {
    home: number;
    away: number;
}

export interface ResolvedMatchResult {
    displayStatus: string;
    regularScore: ScorePair | null;
    normalTimeScore: ScorePair | null;
    extraTimeScore: ScorePair | null;
    penaltyScore: ScorePair | null;
    wentToExtraTime: boolean;
    decidedByPenalties: boolean;
    predictionResult: MatchResult | null;
    actualResult: MatchResult | null;
    isFinished: boolean;
}

function scoreNumber(value: number | string | null | undefined): number | null {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() !== "") {
        const parsed = Number(value);
        if (Number.isFinite(parsed)) return parsed;
    }
    return null;
}

export function scorePairFromValues(
    home: number | string | null | undefined,
    away: number | string | null | undefined,
): ScorePair | null {
    const homeScore = scoreNumber(home);
    const awayScore = scoreNumber(away);
    if (homeScore == null || awayScore == null) return null;
    return { home: homeScore, away: awayScore };
}

export function parseScorePair(score: string | null | undefined): ScorePair | null {
    const match = score?.match(/^\s*(\d+)\s*[-:]\s*(\d+)\s*$/);
    if (!match) return null;
    return { home: Number(match[1]), away: Number(match[2]) };
}

export function formatScorePair(score: ScorePair): string {
    return `${score.home}-${score.away}`;
}

function subtractScorePair(score: ScorePair | null, subtract: ScorePair | null): ScorePair | null {
    if (!score || !subtract) return null;
    if (score.home < subtract.home || score.away < subtract.away) return null;
    return { home: score.home - subtract.home, away: score.away - subtract.away };
}

function sameScore(a: ScorePair | null, b: ScorePair): boolean {
    return a?.home === b.home && a.away === b.away;
}

function goalsPair(...values: Parameters<typeof scorePairFromValues>): ScorePair | null {
    const pair = scorePairFromValues(...values);
    return pair && [pair.home, pair.away].every((goals) => Number.isInteger(goals) && goals >= 0) ? pair : null;
}

const hasValue = (value: unknown) => value != null && value !== "";

export function resultFromScorePair(score: ScorePair | null): MatchResult | null {
    if (!score) return null;
    if (score.home > score.away) return "HOME";
    if (score.away > score.home) return "AWAY";
    return "DRAW";
}

function hasPenaltyShootoutScore(score: ScorePair | null): boolean {
    return Boolean(score && (score.home !== 0 || score.away !== 0));
}

function penaltyWinner(score: ScorePair | null): MatchResult | null {
    if (!hasPenaltyShootoutScore(score)) return null;
    const result = resultFromScorePair(score);
    return result === "DRAW" ? null : result;
}

/** A shootout never ends level, so only an uneven score can include it, and the goals left must be level. */
export function deriveRegularScore(score: ScorePair | null, penaltyScore: ScorePair | null): ScorePair | null {
    const goals = subtractScorePair(score, penaltyScore);
    return goals && score?.home !== score?.away && goals.home === goals.away ? goals : score;
}

// The same rules are in SofascoreData/sofascore/forecast_history.py and scripts/lib/prematch-accuracy.cjs.
// normalTimeScore stays null when extra time was played but the 90-minute score is unknown or contradictory.
function splitExtraTime(
    finalScore: ScorePair | null,
    reportedNormalTime: ScorePair | null,
    extraTimeScore: ScorePair | null,
    extraTimePlayed: boolean,
): Pick<ResolvedMatchResult, "normalTimeScore" | "wentToExtraTime"> {
    if (!reportedNormalTime) {
        return { normalTimeScore: subtractScorePair(finalScore, extraTimeScore), wentToExtraTime: extraTimePlayed };
    }
    const laterGoals = subtractScorePair(finalScore, reportedNormalTime);
    const matches = laterGoals !== null && (!extraTimeScore || sameScore(laterGoals, extraTimeScore));
    return {
        normalTimeScore: matches ? reportedNormalTime : null,
        wentToExtraTime: extraTimePlayed || !sameScore(finalScore, reportedNormalTime),
    };
}

export function resolvePredictionMatchResult(match: PredictionMatch): ResolvedMatchResult {
    const displayStatus = normalizeMatchStatus(match.status);
    if (isInactiveMatchStatus(displayStatus)) {
        return {
            displayStatus,
            regularScore: null,
            normalTimeScore: null,
            extraTimeScore: null,
            penaltyScore: null,
            wentToExtraTime: false,
            decidedByPenalties: false,
            predictionResult: null,
            actualResult: null,
            isFinished: false,
        };
    }

    const penaltyScore = parseScorePair(match.actual_penalty_score);
    const regularScore = deriveRegularScore(parseScorePair(match.actual_score), penaltyScore);
    const extraTimeScore = parseScorePair(match.actual_extra_time_score)
        ?? goalsPair(match.home_score_et, match.away_score_et);
    const { normalTimeScore, wentToExtraTime } = splitExtraTime(
        regularScore,
        parseScorePair(match.actual_normal_time_score),
        extraTimeScore,
        [match.actual_extra_time_score, match.home_score_et, match.away_score_et].some(hasValue),
    );
    const decidedByPenalties = Boolean(match.decided_by_penalties || penaltyWinner(penaltyScore));
    const scoreResult = resultFromScorePair(regularScore);
    const predictionResult = regularScore
        ? decidedByPenalties
            ? scoreResult ?? match.actual_result
            : match.actual_result ?? scoreResult
        : null;
    const actualResult = (decidedByPenalties ? penaltyWinner(penaltyScore) : null)
        ?? predictionResult;
    const isFinished = isFinishedMatchStatus(displayStatus) && predictionResult !== null;

    return {
        displayStatus,
        regularScore,
        normalTimeScore,
        extraTimeScore,
        penaltyScore,
        wentToExtraTime,
        decidedByPenalties,
        predictionResult,
        actualResult,
        isFinished,
    };
}

export function scoreAfter90(
    state: Pick<ResolvedMatchResult, "isFinished" | "normalTimeScore" | "wentToExtraTime" | "decidedByPenalties">,
    finalScore: ScorePair | null,
): ScorePair | null {
    if (!state.isFinished) return null;
    return state.normalTimeScore ?? (!state.wentToExtraTime && !state.decidedByPenalties ? finalScore : null);
}

export function resolveSofascoreMatchResult(
    match: SofascoreMatch,
    predictionMatch: PredictionMatch | null | undefined,
): ResolvedMatchResult {
    const rawStatus = normalizeMatchStatus(match.status);
    const reportStatus = predictionMatch ? normalizeMatchStatus(predictionMatch.status) : null;
    const inactiveStatus = reportStatus && isInactiveMatchStatus(reportStatus)
        ? reportStatus
        : isInactiveMatchStatus(rawStatus)
            ? rawStatus
            : null;

    if (inactiveStatus) {
        return {
            displayStatus: inactiveStatus,
            regularScore: null,
            normalTimeScore: null,
            extraTimeScore: null,
            penaltyScore: null,
            wentToExtraTime: false,
            decidedByPenalties: false,
            predictionResult: null,
            actualResult: null,
            isFinished: false,
        };
    }

    const predictionState = predictionMatch ? resolvePredictionMatchResult(predictionMatch) : null;
    const rawPenaltyScore = scorePairFromValues(match.home_score_pen, match.away_score_pen);
    const penaltyScore = predictionState?.penaltyScore ?? rawPenaltyScore;
    const rawExtraTimeScore = goalsPair(match.home_score_et, match.away_score_et);
    const extraTimeScore = predictionState?.extraTimeScore ?? rawExtraTimeScore;
    const rawScore = scorePairFromValues(match.home_score, match.away_score);
    const preferredScore = isFinishedMatchStatus(rawStatus) && rawScore
        ? rawScore
        : predictionState?.regularScore ?? rawScore;
    const regularScore = deriveRegularScore(preferredScore, penaltyScore);
    const { normalTimeScore, wentToExtraTime } = splitExtraTime(
        regularScore,
        (isFinishedMatchStatus(rawStatus) ? goalsPair(match.home_score_normaltime, match.away_score_normaltime) : null)
            ?? parseScorePair(predictionMatch?.actual_normal_time_score),
        extraTimeScore,
        Boolean(predictionState?.wentToExtraTime) || [match.home_score_et, match.away_score_et].some(hasValue),
    );
    const reportFinished = isFinishedMatchStatus(reportStatus) && regularScore !== null;
    const rawFinished = isFinishedMatchStatus(rawStatus) && regularScore !== null;
    const displayStatus = reportFinished || rawFinished
        ? "finished"
        : isLiveMatchStatus(reportStatus) || isLiveMatchStatus(rawStatus)
            ? "inprogress"
            : reportStatus && reportStatus !== "unknown" && reportStatus !== "finished"
                ? reportStatus
                : rawStatus;
    const decidedByPenalties = Boolean(
        predictionMatch?.decided_by_penalties ||
        penaltyWinner(penaltyScore),
    );
    const scoreResult = resultFromScorePair(regularScore);
    const predictionResult = decidedByPenalties
        ? scoreResult ?? predictionState?.predictionResult ?? null
        : rawFinished
            ? scoreResult
            : predictionState?.predictionResult ?? scoreResult;
    const actualResult = (decidedByPenalties ? penaltyWinner(penaltyScore) : null)
        ?? (rawFinished ? predictionResult : predictionState?.actualResult)
        ?? predictionResult;
    const isFinished = displayStatus === "finished" && predictionResult !== null;

    return {
        displayStatus,
        regularScore,
        normalTimeScore,
        extraTimeScore,
        penaltyScore,
        wentToExtraTime,
        decidedByPenalties,
        predictionResult,
        actualResult,
        isFinished,
    };
}

export function resolvedWinnerName(
    state: ResolvedMatchResult,
    homeTeam: string,
    awayTeam: string,
): string | null {
    if (!state.actualResult) return null;
    if (state.actualResult === "HOME") return homeTeam;
    if (state.actualResult === "AWAY") return awayTeam;
    return null;
}

export function penaltyAdvancer(
    state: ResolvedMatchResult,
    homeTeam: string,
    awayTeam: string,
): string | null {
    if (!state.decidedByPenalties) return null;
    return resolvedWinnerName(state, homeTeam, awayTeam);
}

function resolvedCorrectness(
    prediction: MatchResult | null | undefined,
    state: ResolvedMatchResult,
): boolean | null {
    if (!state.isFinished || !state.predictionResult || !prediction) return null;
    return prediction === state.predictionResult;
}

function normalizeModelPrediction(prediction: ModelPrediction, state: ResolvedMatchResult): ModelPrediction {
    return {
        ...prediction,
        correct: resolvedCorrectness(prediction.prediction, state),
    };
}

function normalizeConsensusPrediction(
    prediction: ConsensusPrediction,
    state: ResolvedMatchResult,
): ConsensusPrediction {
    return {
        ...prediction,
        correct: resolvedCorrectness(prediction.prediction, state),
    };
}

function normalizePredictionVariant(variant: PredictionVariant, state: ResolvedMatchResult): PredictionVariant {
    const predictions = Object.fromEntries(
        Object.entries(variant.predictions).map(([model, prediction]) => [
            model,
            normalizeModelPrediction(prediction, state),
        ]),
    ) as PredictionVariant["predictions"];

    return {
        ...variant,
        predictions,
        consensus: normalizeConsensusPrediction(variant.consensus, state),
    };
}

export function normalizePredictionMatchResult(match: PredictionMatch): PredictionMatch {
    const state = resolvePredictionMatchResult(match);
    const inactive = isInactiveMatchStatus(state.displayStatus);
    const predictions = { ...match.predictions } as PredictionMatch["predictions"];

    for (const [model, prediction] of Object.entries(match.predictions)) {
        if (model === "consensus") continue;
        predictions[model] = normalizeModelPrediction(prediction as ModelPrediction, state);
    }
    predictions.consensus = normalizeConsensusPrediction(match.predictions.consensus, state);

    const predictionVariants = match.prediction_variants
        ? (Object.fromEntries(
            Object.entries(match.prediction_variants).map(([variant, data]) => [
                variant,
                data ? normalizePredictionVariant(data, state) : data,
            ]),
        ) as PredictionMatch["prediction_variants"])
        : undefined;

    return {
        ...match,
        status: state.displayStatus,
        actual_result: state.predictionResult,
        actual_score: inactive
            ? null
            : state.regularScore
                ? formatScorePair(state.regularScore)
                : match.actual_score,
        actual_penalty_score: inactive
            ? null
            : state.penaltyScore
                ? formatScorePair(state.penaltyScore)
                : match.actual_penalty_score ?? null,
        actual_extra_time_score: inactive
            ? null
            : state.extraTimeScore
                ? formatScorePair(state.extraTimeScore)
                : match.actual_extra_time_score ?? null,
        actual_normal_time_score: inactive
            ? null
            : state.normalTimeScore
                ? formatScorePair(state.normalTimeScore)
                : match.actual_normal_time_score ?? null,
        home_score_et: inactive ? null : match.home_score_et,
        away_score_et: inactive ? null : match.away_score_et,
        actual_cards: inactive ? null : match.actual_cards,
        actual_cards_by_profile: inactive ? null : match.actual_cards_by_profile,
        actual_cards_profile: inactive ? null : match.actual_cards_profile,
        actual_corners: inactive ? null : match.actual_corners,
        decided_by_penalties: state.decidedByPenalties,
        predictions,
        prediction_variants: predictionVariants,
    };
}

export function predictionCorrectness(
    prediction: MatchResult | null | undefined,
    match: PredictionMatch,
): boolean | null {
    return resolvedCorrectness(prediction, resolvePredictionMatchResult(match));
}
