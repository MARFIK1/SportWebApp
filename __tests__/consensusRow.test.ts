import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { consensusRowDisplay } from "@/app/predictions/consensusRow";
import { SavedPickResult } from "@/app/predictions/PredictionsClient";
import type { PredictionMatch } from "@/types/predictions";

const drawLeaning = {
    prediction: "HOME",
    agreement: "3/5",
    agreement_pct: 60,
    votes: { HOME: 3, DRAW: 2, AWAY: 0 },
    avg_probabilities: { HOME: 36, DRAW: 35, AWAY: 29 },
    correct: null,
};
const model = (prediction: string, draw: number) => ({
    prediction, prediction_int: 0, model: "m", confidence: 0.4, correct: null,
    probabilities: { HOME: 0.36, DRAW: draw, AWAY: 0.64 - draw },
});
const match = (withRecord: boolean) => ({
    id: "m",
    status: "finished",
    actual_score: "1-1",
    predictions: { consensus: drawLeaning, LightGBM: model("HOME", 0.35), XGBoost: model("DRAW", 0.37) },
    prematch_forecasts: withRecord ? {
        before_lineups: {
            variant: "without_odds",
            generated_at: "2026-11-28T13:59:00Z",
            recorded_at: "2026-11-28T14:00:00Z",
            kickoff_at: "2026-11-28T15:00:00Z",
            markets: { result: { prediction: "AWAY", probabilities_pct: { HOME: 30, DRAW: 25, AWAY: 45 } }, btts: null, total_goals: null },
        },
    } : undefined,
}) as unknown as PredictionMatch;

describe("SavedPickResult", () => {
    const render = (prediction: string, saved?: { prediction: string; actual: "HOME"; correct: boolean }) =>
        renderToStaticMarkup(createElement(SavedPickResult, { saved, prediction, t: (key: string) => key } as Parameters<typeof SavedPickResult>[0]));

    it("marks a model pick only when the same pick was saved before kickoff", () => {
        expect(render("HOME", { prediction: "HOME", actual: "HOME", correct: true })).toContain('aria-label="correct"');
        expect(render("DRAW", { prediction: "DRAW", actual: "HOME", correct: false })).toContain('aria-label="incorrect"');
        expect(render("HOME", { prediction: "DRAW", actual: "HOME", correct: false })).toContain("unconfirmed_forecast");
        expect(render("HOME")).toContain("unconfirmed_forecast");
    });
});

describe("consensusRowDisplay", () => {
    it("shows only the recorded forecast without report agreement or draw watch", () => {
        const row = consensusRowDisplay(match(true), true);

        expect(row.consensus).toMatchObject({ prediction: "AWAY", agreement: null, avg_probabilities: { HOME: 30, DRAW: 25, AWAY: 45 } });
        expect(row.drawWatch).toBeNull();
    });

    it("keeps report agreement and draw watch without a record", () => {
        const plain = match(false);
        const row = consensusRowDisplay(plain, true);

        expect(row.consensus).toBe(plain.predictions.consensus);
        expect(row.consensus?.agreement).toBe("3/5");
        expect(row.drawWatch).not.toBeNull();
        expect(row.drawWatch).toEqual(consensusRowDisplay(match(true), false).drawWatch);
    });
});
