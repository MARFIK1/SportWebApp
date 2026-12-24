import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ForecastCheck from "@/app/match/[id]/ForecastCheck";
import ForecastMarkets from "@/app/match/[id]/ForecastMarkets";
import ForecastPitch from "@/app/match/[id]/ForecastPitch";
import MatchPredictionVariantProvider from "@/app/match/[id]/MatchPredictionVariantProvider";
import ModelsPanel from "@/app/match/[id]/ModelsPanel";
import { forecastRecords, reportMarkets } from "@/app/match/[id]/prematchSummary";
import { buildStageForecast, modelShortName, picksByRule } from "@/app/match/[id]/stageForecast";
import type { ConsensusConfidenceBucketRow } from "@/app/util/data/predictionService";
import type { ConsensusPrediction, MarketPrediction, MatchResult, ModelPrediction, PredictionMatch, PredictionVariant, PrematchForecast } from "@/types/predictions";

let mockLocale: "pl" | "en" = "pl";
jest.mock("@/app/components/common/LanguageProvider", () => ({
    useLanguage: () => ({
        locale: mockLocale,
        t: jest.requireActual("@/app/util/i18n/translations").getTranslations(mockLocale),
    }),
}));
beforeEach(() => { mockLocale = "pl"; });

type Chances = [number, number, number];
const chances = ([HOME, DRAW, AWAY]: Chances) => ({ HOME, DRAW, AWAY });
const model = (prediction: MatchResult | null, values: Chances): ModelPrediction =>
    ({ prediction, probabilities: chances(values), confidence: null, correct: null });
const NAMES = ["Logistic Regression", "Random Forest", "KNN", "MLP", "XGBoost", "LightGBM", "Ensemble", "Stacking"];
const models = (...picks: MatchResult[]) => Object.fromEntries(picks.map((pick, i) => [NAMES[i], model(pick, [40, 30, 30])]));
const consensus = (prediction: MatchResult | null, values: Chances, extra = {}): ConsensusPrediction => ({
    prediction, avg_probabilities: chances(values), agreement: null, agreement_pct: null, votes: { HOME: 0, DRAW: 0, AWAY: 0 }, correct: null, ...extra,
});
const market = (prediction: number | string, avg: Record<string, number> = {}): MarketPrediction =>
    ({ models: {}, consensus: { prediction, avg_probabilities: avg, agreement: null, agreement_pct: null } });
const variant = (main: ConsensusPrediction, predictions: Record<string, ModelPrediction>, odds = false): PredictionVariant => ({
    predictions, consensus: main, odds_used: odds,
    market_predictions: {
        btts: market("YES", { YES: 53.4, NO: 46.6 }), total_goals: market(2.95), over_2_5: market("UNDER", { OVER: 47.7, UNDER: 52.3 }),
        total_corners: market(10.44), corners_over_8_5: market("OVER", { OVER: .581, UNDER: .419 }), total_cards: market(3.43),
    },
});
const record = (prediction: MatchResult, values: Chances, extra: Partial<PrematchForecast> = {}): PrematchForecast => ({
    variant: "without_odds", generated_at: "2026-12-11T00:07:00Z", recorded_at: "2026-12-11T00:08:00Z", kickoff_at: "2026-12-11T19:45:00Z",
    markets: {
        result: { prediction, probabilities_pct: chances(values) },
        btts: { prediction: "YES", probabilities_pct: { YES: 53.4, NO: 46.6 } },
        total_goals: { prediction: 2.95, probabilities_pct: null },
    },
    ...extra,
});

// Udinese – Frosinone 2:3 on 11 December 2026.
const main = consensus("HOME", [41.2, 24.1, 34.7]);
const votes = models("DRAW", "HOME", "AWAY", "HOME", "HOME", "AWAY", "AWAY", "AWAY");
const finished = {
    id: "udinese", home_team: "Udinese", away_team: "Frosinone", status: "finished", actual_score: "2-3", start_timestamp: 1797018300,
    actual_corners: null, actual_cards: null, predictions: { consensus: main },
    prematch_forecasts: { before_lineups: record("HOME", [41.2, 24.1, 34.7]) },
    prediction_variants: {
        without_odds: variant(main, votes),
        with_odds: variant(consensus("AWAY", [35.3, 26.2, 38.6]), models("AWAY", "AWAY"), true),
    },
} as unknown as PredictionMatch;
const upcoming = { ...finished, status: "upcoming", actual_score: null } as PredictionMatch;
const unsaved = { ...finished, prematch_forecasts: undefined } as PredictionMatch;
const oddsOnly = { ...finished, prediction_variants: { with_odds: finished.prediction_variants!.with_odds } } as PredictionMatch;
const buckets: ConsensusConfidenceBucketRow[] = [
    { label: "40-45", min: 40, max: 45, total: 73, correct: 31, incorrect: 42, accuracy_pct: 42.5, avg_confidence_pct: 42 },
];

const score = { home: 2, away: 3 };
const render = (match: PredictionMatch, child: ReactElement) => renderToStaticMarkup(
    createElement(MatchPredictionVariantProvider, { match, matchFinished: match.status === "finished" } as Parameters<typeof MatchPredictionVariantProvider>[0], child));
const text = (html: string) => html.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|").replace(/&#x27;/g, "'");
const pitch = (match: PredictionMatch, props: Partial<Parameters<typeof ForecastPitch>[0]> = {}) => render(match, createElement(ForecastPitch, {
    homeTeam: "Udinese", awayTeam: "Frosinone", status: match.status, score90: match.status === "finished" ? score : null, after90: false, buckets, ...props,
}));
const check = (match: PredictionMatch, score90 = score) => text(render(match,
    createElement(ForecastCheck, { homeTeam: "Udinese", awayTeam: "Frosinone", score90, after90: false })));

describe("forecast on the pitch", () => {
    it("shows the pick, the chances and the models standing in their zones", () => {
        const html = pitch(upcoming);
        for (const part of ["Typ: wygra Udinese", "41,2%", "24,1%", "34,7%", "3 z 8 modeli", "Więcej modeli wskazało gości"]) expect(html).toContain(part);
        expect(html.match(/data-model=/g)).toHaveLength(8);
        expect(html.match(/data-picked="true"/g)).toHaveLength(1);
        expect(html).not.toMatch(/rafiony|wynik meczu/);
        expect(text(html)).toContain("(40–45%) trafiały dotąd |31 z 73 razy|. To mała próba, nie gwarancja.");
    });

    it("marks the result and evaluates the forecast saved before kickoff", () => {
        const html = pitch(finished);
        expect(html).toContain("Nietrafiony.");
        expect(html.match(/wynik meczu/g)).toHaveLength(1);
        expect(text(html)).toMatch(/34,7%\|2\| · Frosinone\|wynik meczu/);
        expect(pitch(finished, { score90: { home: 1, away: 0 } })).toContain(">Trafiony.");
    });

    it("evaluates the score after 90 minutes, not the penalty winner", () => {
        const html = pitch(finished, { score90: { home: 1, away: 1 }, after90: true });
        expect(text(html)).toMatch(/24,1%\|X\| · remis\|wynik po 90 min/);
        expect(html).toContain("Nietrafiony.");
    });

    it("never evaluates the version with odds", () => {
        const html = pitch(oddsOnly);
        expect(html).toContain("Typ: wygra Frosinone");
        expect(html).toContain("Tej wersji nie oceniamy");
        expect(html).not.toMatch(/rafiony|31 z 73/);
        expect(pitch({ ...oddsOnly, status: "upcoming" })).toContain("Skuteczność liczymy tylko dla wersji bez kursów.");
    });

    it("never evaluates a forecast without a confirmed record from before the match", () => {
        const late = { ...finished, prematch_forecasts: { before_lineups: record("HOME", [41.2, 24.1, 34.7], { recorded_at: "2026-12-11T20:00:00Z" }) } };
        for (const match of [unsaved, late]) {
            const html = pitch(match);
            expect(html).toContain("Typ: wygra Udinese");
            expect(html).toContain("Tej prognozy nie oceniamy");
            expect(html).not.toMatch(/rafiony|31 z 73/);
        }
    });

    it("says that there is no result forecast instead of showing zeros", () => {
        const none = { ...finished, prematch_forecasts: undefined, prediction_variants: { without_odds: variant(consensus(null, [0, 0, 0]), {}) } } as PredictionMatch;
        const html = pitch(none);
        expect(html).toContain("Nie mamy prognozy wyniku.");
        expect(html).not.toContain("%");
    });

    it("uses English texts and number format", () => {
        mockLocale = "en";
        const html = pitch(finished);
        for (const part of ["Pick: Udinese to win", "41.2%", "Incorrect.", "3 of 8 models", "final result"]) expect(html).toContain(part);
    });

    it("offers the two versions only when the match has both", () => {
        expect(pitch(finished).match(/aria-pressed/g)).toHaveLength(2);
        expect(pitch(oddsOnly)).not.toContain("aria-pressed");
    });
});

describe("stage forecast", () => {
    const build = (match: PredictionMatch, options: Partial<Parameters<typeof buildStageForecast>[0]> = {}) => buildStageForecast({
        match, consensus: match.predictions.consensus, models: Object.entries(votes), withOdds: false, upcoming: false, score90: score, ...options,
    });

    it("shows the saved forecast without models when the report has another version", () => {
        const changed = { ...finished, prematch_forecasts: { before_lineups: record("AWAY", [30, 30, 40]) } };
        expect(build(changed)).toMatchObject({ pick: "AWAY", probabilities: { AWAY: 40 }, models: [], recorded: true, verdict: "correct" });
        expect(build(changed, { upcoming: true, score90: null })).toMatchObject({ pick: "HOME", recorded: false, verdict: null });
    });

    it("explains a draw picked by the rule and does not blame the average for it", () => {
        const draw = consensus("DRAW", [.38, .31, .31], { decision_policy_applied: true });
        expect(build(unsaved, { consensus: draw })).toMatchObject({ pick: "DRAW", drawByRule: true, votedMore: null, probabilities: { HOME: 38 } });
        expect(build(finished)).toMatchObject({ drawByRule: false, votedMore: "AWAY" });
    });

    it("keeps an unknown chance empty", () => {
        const partial = consensus("HOME", [50, 30, 20]);
        delete (partial.avg_probabilities as Partial<Record<MatchResult, number>>).AWAY;
        expect(build(unsaved, { consensus: partial })?.probabilities).toEqual({ HOME: 50, DRAW: 30, AWAY: null });
    });

    it("shortens the model names", () => {
        expect(NAMES.map(modelShortName)).toEqual(["LR", "RF", "KNN", "MLP", "XGB", "LGB", "ENS", "STA"]);
        expect(modelShortName("Extra Trees")).toBe("ET");
        expect(picksByRule([["MLP", model("DRAW", [40, 30, 30])]])).toBe(true);
        expect(picksByRule([["MLP", model("HOME", [40, 30, 30])]])).toBe(false);
    });

    it("never treats a late record or a finished report as a pre-match forecast", () => {
        expect(forecastRecords({ prematch_forecasts: { before_lineups: record("HOME", [49, 28, 23], { recorded_at: "2026-12-11T19:45:00Z" }) } })).toEqual([]);
        const old = { predictions: { consensus: consensus("HOME", [.7, .2, .1]) } } as unknown as PredictionMatch;
        expect(reportMarkets(old, "upcoming")?.result?.probabilities_pct?.HOME).toBe(70);
        for (const status of ["finished", "inprogress", "canceled", "postponed"]) expect(reportMarkets(old, status)).toBeNull();
    });
});

describe("what was right", () => {
    it("evaluates only saved forecasts and says when the real number is missing", () => {
        const html = check(finished);
        for (const row of [
            "|Wynik|Udinese, 41,2%|Frosinone|nietrafiona|", "|Obie drużyny strzelą|tak, 53,4%|tak|trafiona|", "|Liczba goli|2,95|5|–|",
            "|więcej niż 2,5 gola|47,7%|tak|bez oceny|", "|Liczba rożnych|10,44|brak danych|–|", "|więcej niż 8,5 rożnego|58,1%|brak danych|–|",
        ]) expect(html).toContain(row);
        expect(html).not.toMatch(/POWYŻEJ|PONIŻEJ/);
    });

    it("gives no verdict without a record or for the version with odds", () => {
        for (const match of [unsaved, oddsOnly]) {
            const html = check(match);
            expect(html).toContain("|bez oceny|");
            expect(html).not.toMatch(/trafiona/);
        }
    });

    it("compares the real numbers of corners with the forecast", () => {
        const html = check({ ...finished, actual_corners: 7 });
        expect(html).toContain("|Liczba rożnych|10,44|7|–|");
        expect(html).toContain("|więcej niż 8,5 rożnego|58,1%|nie|bez oceny|");
    });
});

describe("goals and cards", () => {
    it("shows the chance of more than the line, also when the pick is the opposite", () => {
        const html = text(render(upcoming, createElement(ForecastMarkets)));
        for (const part of ["|Gole|2,95| przewidywane|", "|obie drużyny strzelą|53,4%|", "|więcej niż 2,5 gola|47,7%|", "|więcej niż 8,5 rożnego|58,1%|", "|Kartki|3,43|"]) {
            expect(html).toContain(part);
        }
    });

    it("says that the version has no such forecast", () => {
        const empty = { ...upcoming, prediction_variants: { without_odds: { ...variant(main, votes), market_predictions: {} } } } as PredictionMatch;
        expect(render(empty, createElement(ForecastMarkets))).toContain("Ta wersja nie ma prognozy goli i kartek.");
    });
});

describe("single models", () => {
    const panel = (match: PredictionMatch) => render(match, createElement(ModelsPanel, { status: match.status, score90: match.status === "finished" ? score : null }));

    it("lists the models without verdicts when their picks were not saved", () => {
        const html = panel(finished);
        for (const part of ["Modele nie są zgodne", "3 na gospodarzy, 1 na remis, 4 na gości.", "nie zawsze ma najwyższy procent",
            "oceniamy tylko wspólny typ", "przed ogłoszeniem składów"]) expect(html).toContain(part);
        expect(html).not.toMatch(/data-verdict/);
    });

    it("evaluates only the models whose saved pick is the one shown", () => {
        const saved = record("HOME", [41.2, 24.1, 34.7]);
        saved.markets.result!.models = { KNN: "AWAY", MLP: "HOME", XGBoost: "DRAW" };
        const html = text(panel({ ...finished, prematch_forecasts: { before_lineups: saved } }));
        expect(html).toMatch(/KNN\|[^A-Z]*\|2\|trafiony/);
        expect(html).toMatch(/MLP\|[^A-Z]*\|1\|nietrafiony/);
        expect(html).toMatch(/XGBoost\|[^A-Z]*\|1\|–/);
    });

    it("says when all models agree", () => {
        const agreed = { ...upcoming, prediction_variants: { without_odds: variant(main, models("HOME", "HOME")) } } as PredictionMatch;
        expect(panel(agreed)).toContain("Wszystkie modele są zgodne");
        expect(panel(agreed)).not.toContain("nie są zgodne");
    });
});
