import { latestRecordMarkets } from "@/app/match/[id]/prematchSummary";
import { isUpcomingMatchStatus } from "@/app/util/data/matchStatus";
import type { ConsensusConfidenceBucketRow } from "@/app/util/data/predictionService";
import {
    getConsensusConfidence, getConsensusDecisionPolicyOverride, getPredictionStrength, getProbabilityScale, OUTCOMES,
} from "@/app/util/predictions/confidence";
import { getDrawWatchSignalFromPredictions } from "@/app/util/predictions/drawWatch";
import { settleConsensusResult } from "@/app/util/predictions/marketSettlement";
import { resolvePredictionMatchResult, type ResolvedMatchResult } from "@/app/util/predictions/matchResult";
import type { ConsensusPrediction, MatchResult, PredictionMatch } from "@/types/predictions";

export interface BoardRow {
    match: PredictionMatch;
    leagueKey: string;
    result: ResolvedMatchResult;
    upcoming: boolean;
    pick: MatchResult | null;
    probabilities: Record<MatchResult, number | null>;
    confidence: number;
    agreement: { count: number; total: number } | null;
    strong: boolean;
    drawWatch: boolean;
    /** At most half of the models back the pick, or a draw is close. */
    contested: boolean;
    /** The draw was picked by the decision rule although another result has a higher probability. */
    drawByRule: boolean;
    settled: "correct" | "incorrect" | null;
    unconfirmed: boolean;
}

export type BoardFilter = "all" | "highConfidence" | "contested" | "drawWatch" | "favorites" | "finished" | "upcoming";
export type BoardSort = "kickoff" | "confidence" | "agreement" | "drawProbability";

/** The same pick with the same chances, apart from rounding. */
export function sameForecast(a: ConsensusPrediction, b: ConsensusPrediction | null | undefined): boolean {
    if (a.prediction !== b?.prediction) return false;
    const [scaleA, scaleB] = [getProbabilityScale(a.avg_probabilities), getProbabilityScale(b?.avg_probabilities)];
    return OUTCOMES.every((outcome) => {
        const difference = (a.avg_probabilities[outcome] ?? NaN) * scaleA - (b?.avg_probabilities?.[outcome] ?? NaN) * scaleB;
        return Math.abs(difference) < 0.06;
    });
}

/**
 * After the match the forecast saved before kickoff is shown. It has no model votes,
 * so the votes of the daily report are used only when both forecasts are the same.
 */
function shownConsensus(match: PredictionMatch, isFinished: boolean) {
    const report = match.predictions.consensus as ConsensusPrediction | undefined;
    const recorded = isFinished ? latestRecordMarkets(match)?.result : null;
    if (!recorded?.prediction) return { consensus: report, fromReport: true };
    const saved = {
        prediction: recorded.prediction, agreement: null, avg_probabilities: recorded.probabilities_pct ?? {},
    } as unknown as ConsensusPrediction;
    return sameForecast(saved, report) ? { consensus: report, fromReport: true } : { consensus: saved, fromReport: false };
}

function parseAgreement(value: string | null | undefined): BoardRow["agreement"] {
    const [, count, total] = value?.match(/^(\d+)\/(\d+)$/) ?? [];
    return Number(total) > 0 ? { count: Number(count), total: Number(total) } : null;
}

export function toBoardRow(match: PredictionMatch): BoardRow {
    const result = resolvePredictionMatchResult(match);
    const settlement = settleConsensusResult(match);
    const { consensus, fromReport } = shownConsensus(match, result.isFinished);
    const pick = consensus?.prediction ?? null;
    const scale = getProbabilityScale(consensus?.avg_probabilities);
    const probability = (outcome: MatchResult) => {
        const value = consensus?.avg_probabilities?.[outcome];
        return pick && typeof value === "number" && Number.isFinite(value) ? value * scale : null;
    };
    const agreement = pick ? parseAgreement(consensus?.agreement) : null;
    const drawWatch = Boolean(pick && fromReport && getDrawWatchSignalFromPredictions(match.predictions));
    return {
        match,
        leagueKey: `${match.comp_type}/${match.league}`,
        result,
        upcoming: isUpcomingMatchStatus(match.status),
        pick,
        probabilities: { HOME: probability("HOME"), DRAW: probability("DRAW"), AWAY: probability("AWAY") },
        confidence: getConsensusConfidence(consensus),
        agreement,
        strong: getPredictionStrength(consensus).tier === "strong",
        drawWatch,
        contested: drawWatch || Boolean(agreement && agreement.count * 2 <= agreement.total),
        drawByRule: pick === "DRAW" && getConsensusDecisionPolicyOverride(consensus) !== null,
        settled: settlement.status === "unavailable" ? null : settlement.status,
        unconfirmed: result.isFinished && settlement.source !== "prematch_record" && pick !== null,
    };
}

export function matchesFilter(row: BoardRow, filter: BoardFilter, isFavorite: (row: BoardRow) => boolean): boolean {
    switch (filter) {
        case "highConfidence": return row.strong;
        case "contested": return row.contested;
        case "drawWatch": return row.drawWatch;
        case "favorites": return isFavorite(row);
        case "finished": return row.result.isFinished;
        case "upcoming": return row.upcoming;
        default: return true;
    }
}

function kickoffOrder({ match }: BoardRow): number {
    if (match.start_timestamp) return match.start_timestamp;
    const [, hour, minute] = match.start_time?.match(/(?:^|T)(\d{1,2}):(\d{2})/) ?? [];
    return hour ? Number(hour) * 60 + Number(minute) : Infinity;
}

const byConfidence = (a: BoardRow, b: BoardRow) =>
    b.confidence - a.confidence || (b.agreement?.count ?? 0) - (a.agreement?.count ?? 0);
const byKickoff = (a: BoardRow, b: BoardRow) => {
    const [first, second] = [kickoffOrder(a), kickoffOrder(b)];
    return first === second ? byConfidence(a, b) : first - second;
};
const orders: Record<BoardSort, (a: BoardRow, b: BoardRow) => number> = {
    kickoff: byKickoff,
    confidence: byConfidence,
    agreement: (a, b) => (b.agreement?.count ?? 0) - (a.agreement?.count ?? 0) || byConfidence(a, b),
    drawProbability: (a, b) => (b.probabilities.DRAW ?? 0) - (a.probabilities.DRAW ?? 0) || byConfidence(a, b),
};

export function sortRows(rows: BoardRow[], sort: BoardSort): BoardRow[] {
    return [...rows].sort(orders[sort]);
}

export function strongRows(rows: BoardRow[]): BoardRow[] {
    return rows.filter((row) => row.strong).sort(byConfidence);
}

/** Close draws first, then the matches with the fewest models behind the pick. */
export function contestedRows(rows: BoardRow[]): BoardRow[] {
    return rows.filter((row) => row.contested).sort((a, b) =>
        Number(b.drawWatch) - Number(a.drawWatch)
        || (a.agreement?.count ?? 0) - (b.agreement?.count ?? 0)
        || a.confidence - b.confidence);
}

/** High confidence and contested picks look different on the board. */
export function pickLevel(row: BoardRow): "strong" | "contested" | undefined {
    if (row.contested) return "contested";
    return row.strong ? "strong" : undefined;
}

/** All picks in columns two percentage points wide, with the least confident ones on the left. */
export function dayChart(rows: BoardRow[]) {
    const picks = rows.filter((row) => row.pick).sort((a, b) => a.confidence - b.confidence);
    if (picks.length < 2) return null;
    let low = Math.floor(picks[0].confidence / 2) * 2;
    let high = Math.floor(picks[picks.length - 1].confidence / 2) * 2 + 2;
    while (high - low < 24) {
        low -= 2;
        high += 2;
    }
    const stacks: number[] = [];
    const column = (row: BoardRow) => Math.floor((row.confidence - low) / 2);
    // Dots that look the same stay together in a column.
    const order = (row: BoardRow) => row.settled ? Number(row.settled === "incorrect") : ["strong", undefined, "contested"].indexOf(pickLevel(row));
    const dots = picks.sort((a, b) => column(a) - column(b) || order(a) - order(b)).map((row) => {
        const bin = column(row);
        stacks[bin] = (stacks[bin] ?? 0) + 1;
        return { row, bin, stack: stacks[bin] - 1 };
    });
    const ticks = [];
    for (let value = Math.ceil(low / 10) * 10; value <= high; value += 10) {
        ticks.push({ value, left: ((value - low) / (high - low)) * 100 });
    }
    return { dots, ticks, bins: (high - low) / 2, height: Math.max(...stacks.filter(Boolean)) };
}

/** How often picks with a similar probability were correct so far. */
export function similarPicks(confidence: number, buckets: ConsensusConfidenceBucketRow[]) {
    const bucket = buckets.find(({ min, max }) => confidence >= min && (max === null || confidence < max));
    return bucket && bucket.total > 0 ? bucket : null;
}

export function bucketRange({ min, max }: Pick<ConsensusConfidenceBucketRow, "min" | "max">, t: (key: string) => string): string {
    if (min === 0 && max !== null) return `${t("board_below")} ${max}%`;
    return max === null ? `${min}% ${t("board_and_more")}` : `${min}–${max}%`;
}

export function formatPercent(value: number, locale: string): string {
    return `${value.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
}

/** Whole percentages are enough on the board and easier to compare. */
export function wholePercent(value: number | null | undefined): string {
    return typeof value === "number" ? `${Math.round(value)}%` : "–";
}

export function countOf(count: number, total: number, t: (key: string) => string): string {
    return t("board_count_of").replace("{count}", String(count)).replace("{total}", String(total));
}
