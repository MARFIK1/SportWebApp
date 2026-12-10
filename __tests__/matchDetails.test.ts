import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { MarketPrediction, ModelPrediction, PredictionMatch, PredictionVariant, PrematchForecast } from "@/types/predictions";
import type { SofascoreMatch } from "@/types/sofascore";
import LeagueForm, { recentLeagueForm } from "@/app/match/[id]/LeagueForm";
import MatchPredictions from "@/app/match/[id]/MatchPredictions";
import OtherForecastMarkets from "@/app/match/[id]/OtherForecastMarkets";
import MarketSettlement from "@/app/match/[id]/MarketSettlement";
import MatchPredictionVariantProvider from "@/app/match/[id]/MatchPredictionVariantProvider";
import PostMatchInsights from "@/app/match/[id]/PostMatchInsights";
import MatchForecastSummary from "@/app/match/[id]/MatchForecastSummary";
import { getTranslations } from "@/app/util/i18n/translations";

jest.mock("@/app/components/common/LanguageProvider", () => ({
    useLanguage: () => ({ locale: "en", t: (key: string) => key }),
}));

function game(id: number, date: string, home = 1, away = 3, h = 2, a = 1): SofascoreMatch {
    return { event_id: id, date, home_team_id: home, away_team_id: away, home_score: h, away_score: a, status: "finished" } as SofascoreMatch;
}
const fixture = { ...game(99, "2026-11-28", 1, 2), home_team: "North", away_team: "South" };
const renderForm = (history: SofascoreMatch[]) => renderToStaticMarkup(createElement(LeagueForm, { history, fixture, t: getTranslations("en") }));

describe("league form before kickoff", () => {
    it("uses at most five unique completed matches from each team's perspective", () => {
        const history = [game(1, "2026-11-01", 1, 3, 10, 0), game(2, "2026-11-02"), game(3, "2026-11-03"),
            game(4, "2026-11-04"), game(5, "2026-11-05", 2, 1, 0, 0), game(6, "2026-11-06", 3, 1, 3, 1),
            game(6, "2026-11-06", 3, 1, 3, 1), fixture, game(7, "2026-11-28T17:00:00Z"),
            game(8, "2026-11-29"), { ...game(9, "2026-11-25"), status: "postponed" },
            { ...game(10, "2026-11-24"), away_score: null }];
        expect(recentLeagueForm(history, fixture, 1)).toEqual({ played: 5, scored: 7, conceded: 6, scoredIn: 4 });
        expect(recentLeagueForm(history, fixture, 2)).toEqual({ played: 1, scored: 0, conceded: 0, scoredIn: 0 });
        expect(renderForm(history)).toContain("4 / 5");
    });
    it("hides an empty section, distinguishes no history from 0:0 and ignores unknown team IDs", () => {
        expect(renderForm([])).toBe("");
        const html = renderForm([game(2, "2026-11-02", 1, 3, 0, 0)]);
        expect(html).toContain("0 / 1");
        expect(html).toContain("–");
        expect(recentLeagueForm([game(2, "2026-11-02", 0)], fixture, 0).played).toBe(0);
    });
});

const model: ModelPrediction = { prediction: "HOME", probabilities: { HOME: 49, DRAW: 28, AWAY: 23 }, confidence: 49, correct: null };
const confirmed: PrematchForecast = {
    variant: "without_odds", recorded_at: "2026-11-28T08:03:00Z", generated_at: "2026-11-28T08:00:00Z", kickoff_at: "2026-11-28T15:00:00Z",
    markets: { result: { prediction: "HOME", probabilities_pct: model.probabilities }, btts: null, total_goals: null },
};
function forecastDetails(models: Record<string, ModelPrediction>, extra = false, prematch: PredictionMatch["prematch_forecasts"] | null = { before_lineups: confirmed }) {
    const market = (prediction: number | string, probs: Record<string, number> = {}): MarketPrediction => ({
        models: {}, consensus: { prediction, avg_probabilities: probs, agreement: null, agreement_pct: null },
    });
    const variant: PredictionVariant = { predictions: models, odds_used: false,
        consensus: { prediction: "HOME", avg_probabilities: model.probabilities, agreement: null, agreement_pct: null,
            votes: { HOME: 1, DRAW: 0, AWAY: 0 }, correct: false },
        market_predictions: { btts: market("YES", { YES: 64 }), total_goals: market(2.8),
            ...(extra ? { over_2_5: market("UNDER", { UNDER: .76, OVER: .24 }), total_corners: market(0) } : {}) },
    };
    const match = { status: "finished", actual_score: "1-1", prediction_variants: { without_odds: variant }, prematch_forecasts: prematch ?? undefined } as PredictionMatch;
    return renderToStaticMarkup(createElement(MatchPredictionVariantProvider, { match, matchFinished: true },
        createElement(Fragment, null, createElement(OtherForecastMarkets),
            createElement(MatchPredictions, {}), createElement(MarketSettlement))));
}
describe("optional match details", () => {
    it("shows nothing for one real pick, including when a consensus or abstention is also present", () => {
        expect(forecastDetails({ Forest: model, consensus: model, MLP: { ...model, prediction: null } })).toBe("");
    });
    it("shows populated markets and compares real models, without repeating the main markets", () => {
        const html = forecastDetails({ Forest: model, MLP: model }, true);
        for (const text of ["compare_result_models", "Forest", "MLP", "more_markets", "76%", "total_corner_count", ">0<", "market_settlement"]) expect(html).toContain(text);
        for (const text of ["forecast_btts", "unavailable", "confidence", "agreement"]) expect(html).not.toContain(text);
    });
    it("does not repeat a settled market in the other markets list", () => {
        const html = forecastDetails({ Forest: model, MLP: model }, true);
        expect(html.match(/76%/g)).toHaveLength(1);
        expect(html).toContain("total_corner_count");
    });
    it("shows report-only markets without verdicts, even when 1X2 has a pre-match record", () => {
        const late = { ...confirmed, recorded_at: confirmed.kickoff_at! };
        for (const prematch of [null, { before_lineups: late }, { before_lineups: confirmed }]) {
            const html = forecastDetails({ Forest: model, MLP: model }, true, prematch);
            for (const text of ["market_settlement", "market_settlement_report_hint", "report_forecast_unconfirmed", "over_25", "76%"]) expect(html).toContain(text);
            for (const text of [">correct<", ">incorrect<"]) expect(html).not.toContain(text);
        }
    });
});

describe("post-match prediction review", () => {
    const finished = (prematch: PredictionMatch["prematch_forecasts"] | null, confidence: number | null = 49) => {
        const consensus = { prediction: "HOME", avg_probabilities: model.probabilities, agreement: null, agreement_pct: null,
            votes: { HOME: 2, DRAW: 0, AWAY: 0 }, correct: true } as const;
        const variant: PredictionVariant = { predictions: { Forest: { ...model, confidence, correct: true }, MLP: { ...model, confidence, correct: true } },
            odds_used: false, consensus, market_predictions: {} };
        return { status: "finished", actual_score: "1-1", prediction_variants: { without_odds: variant },
            prematch_forecasts: prematch ?? undefined } as PredictionMatch;
    };
    const review = (match: PredictionMatch, actualResult: "HOME" | "DRAW" = "DRAW") =>
        renderToStaticMarkup(createElement(MatchPredictionVariantProvider, { match, matchFinished: true },
            createElement(PostMatchInsights, { homeTeam: "North", awayTeam: "South", homeScore: 1, awayScore: 1, actualResult,
                stats: [], xgHome: null, xgAway: null })));
    const verdicts = [">correct<", ">incorrect<", "Trafiony", "Nietrafiony"];

    it("shows the saved 1X2 pick without its own verdict", () => {
        for (const actualResult of ["HOME", "DRAW"] as const) {
            const html = review(finished({ before_lineups: confirmed }), actualResult);
            expect(html).toContain("consensus_pick");
            expect(html).not.toContain("report_forecast_unconfirmed");
            for (const text of verdicts) expect(html).not.toContain(text);
        }
    });

    it("leaves a 1:1 draw decided on penalties to the 90-minute settlement table", () => {
        const draw = { ...confirmed, markets: { ...confirmed.markets, result: { prediction: "DRAW", probabilities_pct: { HOME: 30, DRAW: 40, AWAY: 30 } } } };
        const match = finished({ before_lineups: draw });
        const table = renderToStaticMarkup(MatchForecastSummary({ match, status: "finished", score90: { home: 1, away: 1 }, locale: "pl" }));
        expect(table).toMatch(/1X2.*?Remis.*?Remis.*?Trafiony/);
        expect(table).not.toContain("Nietrafiony");
        const card = review(match, "HOME");
        expect(card).toContain("draw_short");
        for (const text of verdicts) expect(card).not.toContain(text);
    });

    it("shows a report pick without a verdict and does not count model hits", () => {
        const html = review(finished(null));
        expect(html).toContain("report_forecast_unconfirmed");
        for (const text of [...verdicts, "models_correct", "2/2"]) expect(html).not.toContain(text);
    });

    it("shows the highest-confidence card only when a model has a confidence value", () => {
        const boxes = (html: string) => html.match(/rounded-2xl border/g)?.length ?? 0;
        const withCard = review(finished(null));
        const html = review(finished(null, null));
        expect(withCard).toContain("best_confidence_model");
        expect(html).not.toContain("best_confidence_model");
        expect(boxes(html)).toBe(boxes(withCard) - 1);
    });
});
