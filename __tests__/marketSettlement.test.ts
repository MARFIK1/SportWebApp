import { buildMarketSettlements, settlePrematchForecast } from "@/app/util/predictions/marketSettlement";
import type {
    ConsensusPrediction,
    MarketPrediction,
    ModelPrediction,
    PredictionMatch,
} from "@/types/predictions";

function consensus(
    prediction: "HOME" | "DRAW" | "AWAY",
    probabilities: Record<"HOME" | "DRAW" | "AWAY", number>,
): ConsensusPrediction & ModelPrediction {
    return {
        prediction,
        agreement: "6/9",
        agreement_pct: 66.7,
        votes: { HOME: 6, DRAW: 2, AWAY: 1 },
        avg_probabilities: probabilities,
        probabilities,
        confidence: Math.max(...Object.values(probabilities)),
        correct: null,
    };
}

function market(prediction: string, probabilities: Record<string, number>): MarketPrediction {
    return {
        models: {},
        consensus: {
            prediction,
            agreement: "6/9",
            agreement_pct: 66.7,
            avg_probabilities: probabilities,
        },
    };
}

function match(overrides: Partial<PredictionMatch> = {}): PredictionMatch {
    const resultConsensus = consensus("HOME", { HOME: 55, DRAW: 25, AWAY: 20 });
    return {
        id: "match",
        event_id: 1,
        league: "poland/ekstraklasa",
        comp_type: "league",
        home_team: "Home",
        away_team: "Away",
        start_time: "18:00",
        status: "finished",
        actual_result: "HOME",
        actual_score: "2-1",
        actual_cards: 4,
        actual_corners: 9,
        referee_name: null,
        predictions: {
            consensus: resultConsensus,
        },
        market_predictions: {
            btts: market("YES", { YES: 0.62, NO: 0.38 }),
            over_1_5: market("OVER", { OVER: 70, UNDER: 30 }),
            over_2_5: market("UNDER", { OVER: 48, UNDER: 52 }),
            corners_over_8_5: market("OVER", { OVER: 56, UNDER: 44 }),
            cards_over_3_5: market("UNDER", { OVER: 49, UNDER: 51 }),
        },
        ...overrides,
    };
}

describe("market settlement", () => {
    it("does not compare a PL card prediction to legacy yellows", () => {
        const source = match();
        source.market_predictions!.cards_over_3_5!.consensus.card_settlement_profile = "pl_total_cards_1_2_3_v1";
        const result = buildMarketSettlements({ match: source, marketPredictions: source.market_predictions });
        expect(result.find(({ key }) => key === "cards_over_3_5")?.status).toBe("unavailable");
    });

    it("uses the profile-specific actual without rewriting a legacy prediction", () => {
        const source = match({
            actual_cards: 5,
            actual_cards_profile: "pl_total_cards_1_2_3_v1",
            actual_cards_by_profile: { yellow_only_v1: 3, pl_total_cards_1_2_3_v1: 5 },
        });
        const old = buildMarketSettlements({ match: source, marketPredictions: source.market_predictions });
        expect(old.find(({ key }) => key === "cards_over_3_5")).toMatchObject({ actualValue: 3, status: "correct" });
        source.market_predictions!.cards_over_3_5!.consensus.card_settlement_profile = "pl_total_cards_1_2_3_v1";
        const current = buildMarketSettlements({ match: source, marketPredictions: source.market_predictions });
        expect(current.find(({ key }) => key === "cards_over_3_5")).toMatchObject({ actualValue: 5, status: "incorrect" });
        source.actual_cards_by_profile!.pl_total_cards_1_2_3_v1 = null;
        const missing = buildMarketSettlements({ match: source, marketPredictions: source.market_predictions });
        expect(missing.find(({ key }) => key === "cards_over_3_5")?.status).toBe("unavailable");
    });

    it("settles 1X2, goals, corners and cards against final values", () => {
        const source = match();
        const result = buildMarketSettlements({
            match: source,
            consensus: source.predictions.consensus,
            marketPredictions: source.market_predictions,
        });

        expect(result.map(({ key, status }) => [key, status])).toEqual([
            ["result", "correct"],
            ["btts", "correct"],
            ["over_1_5", "correct"],
            ["over_2_5", "incorrect"],
            ["corners_over_8_5", "correct"],
            ["cards_over_3_5", "incorrect"],
        ]);
        expect(result[1].probability).toBeCloseTo(62);
        expect(result[4].actualValue).toBe(9);
        expect(result[5].actualValue).toBe(4);
    });

    it("keeps score markets available when cards and corners are missing", () => {
        const source = match({ actual_cards: null, actual_corners: null });
        const result = buildMarketSettlements({
            match: source,
            consensus: source.predictions.consensus,
            marketPredictions: source.market_predictions,
        });

        expect(result.find(({ key }) => key === "btts")?.status).toBe("correct");
        expect(result.find(({ key }) => key === "corners_over_8_5")?.status).toBe("unavailable");
        expect(result.find(({ key }) => key === "cards_over_3_5")?.status).toBe("unavailable");
    });

    it("uses the 1X2 result contract for matches decided on penalties", () => {
        const source = match({
            actual_result: "DRAW",
            actual_score: "1-1",
            actual_penalty_score: "4-3",
            decided_by_penalties: true,
        });
        const drawConsensus = consensus("DRAW", { HOME: 30, DRAW: 40, AWAY: 30 });
        const result = buildMarketSettlements({
            match: source,
            consensus: drawConsensus,
            marketPredictions: source.market_predictions,
        });

        expect(result[0]).toMatchObject({
            prediction: "DRAW",
            actualOutcome: "DRAW",
            actualValue: "DRAW",
            status: "correct",
        });
        expect(result.find(({ key }) => key === "over_1_5")?.actualValue).toBe(2);
    });

    it("does not settle stale values after a match is postponed", () => {
        const source = match({ status: "postponed" });
        const result = buildMarketSettlements({
            match: source,
            consensus: source.predictions.consensus,
            marketPredictions: source.market_predictions,
        });

        expect(result.every(({ status }) => status === "unavailable")).toBe(true);
        expect(result.every(({ actualOutcome, actualValue }) => (
            actualOutcome === null && actualValue === null
        ))).toBe(true);
    });
});

describe("settlePrematchForecast", () => {
    const markets = {
        result: { prediction: "HOME", probabilities_pct: { HOME: 42, DRAW: 32, AWAY: 26 } },
        btts: { prediction: "YES", probabilities_pct: { YES: 55 } },
        total_goals: { prediction: 2.4, probabilities_pct: null },
    };

    it("settles the published 1X2 and BTTS picks against the score after 90 minutes", () => {
        const { result, btts } = settlePrematchForecast(markets, { home: 1, away: 1 });
        expect(result).toMatchObject({ prediction: "HOME", actualOutcome: "DRAW", probability: 42, status: "incorrect", source: "prematch_record" });
        expect(btts).toMatchObject({ prediction: "YES", actualOutcome: "YES", probability: 55, status: "correct", source: "prematch_record" });
    });

    it("shows a report value for a market without a saved record but never settles it", () => {
        const report = { ...markets, btts: { prediction: "NO", probabilities_pct: { NO: 60 } } };
        const onlyReport = settlePrematchForecast(null, { home: 1, away: 1 }, report);
        expect(onlyReport.result).toMatchObject({ prediction: "HOME", actualOutcome: "DRAW", status: "unavailable", source: "report" });
        expect(onlyReport.btts).toMatchObject({ prediction: "NO", actualOutcome: "YES", status: "unavailable", source: "report" });
        const mixed = settlePrematchForecast({ ...markets, btts: null }, { home: 1, away: 1 }, report);
        expect(mixed.result).toMatchObject({ status: "incorrect", source: "prematch_record" });
        expect(mixed.btts).toMatchObject({ prediction: "NO", status: "unavailable", source: "report" });
    });

    it("leaves a missing forecast unsettled instead of counting it as a miss", () => {
        const missing = settlePrematchForecast(null, { home: 0, away: 1 });
        expect(missing.result).toMatchObject({ prediction: null, actualOutcome: "AWAY", status: "unavailable", source: null });
        expect(missing.btts).toMatchObject({ prediction: null, actualOutcome: "NO", status: "unavailable" });
        const partial = settlePrematchForecast({ ...markets, btts: null }, { home: 0, away: 1 });
        expect(partial.result.status).toBe("incorrect");
        expect(partial.btts.status).toBe("unavailable");
    });

    it("does not settle before the final score is known", () => {
        const { result, btts } = settlePrematchForecast(markets, null);
        expect(result.status).toBe("unavailable");
        expect(btts.status).toBe("unavailable");
    });
});
