import { renderToStaticMarkup } from "react-dom/server";
import MatchForecastSummary from "@/app/match/[id]/MatchForecastSummary";
import { forecastRecords, reportMarkets } from "@/app/match/[id]/prematchSummary";
import type { PredictionMatch, PrematchForecast } from "@/types/predictions";

jest.mock("@/app/match/[id]/PrematchForecastHistory", () => () => null);

const record: PrematchForecast = {
    variant: "without_odds", recorded_at: "2026-11-28T08:03:00Z", generated_at: "2026-11-28T08:00:00Z",
    kickoff_at: "2026-11-28T15:00:00Z",
    markets: {
        result: { prediction: "HOME", probabilities_pct: { HOME: 49, DRAW: 28, AWAY: 23 } },
        btts: { prediction: "YES", probabilities_pct: { YES: 64 } },
        total_goals: { prediction: 2.8, probabilities_pct: null },
    },
};
const match = { predictions: {}, prematch_forecasts: { before_lineups: record } } as PredictionMatch;

describe("match forecast summary", () => {
    it("renders a single archived forecast with its generation time, not the write time", () => {
        const html = renderToStaticMarkup(MatchForecastSummary({ match, status: "upcoming", score90: null, locale: "pl" }));
        for (const text of ["49%", "28%", "23%", "64%", "2,8", "Przed składami", record.generated_at]) expect(html).toContain(text);
        expect(html).not.toContain(record.recorded_at);
        expect(html).not.toContain("Porównaj prognozy");
    });

    it("keeps the lineup forecast visible after settlement and does not backfill a missing market", () => {
        const confirmed = { ...record, generated_at: undefined, recorded_at: "2026-11-28T14:05:00Z",
            markets: { ...record.markets, total_goals: null, btts: { prediction: "NO", probabilities_pct: { YES: 0 } } } };
        const both = { ...match, prematch_forecasts: { confirmed_lineups: confirmed, before_lineups: record } };
        const html = renderToStaticMarkup(MatchForecastSummary({ match: both, status: "finished", score90: { home: 1, away: 1 }, locale: "pl" }));
        for (const text of ["Po ogłoszeniu składów", "Zapisano", "Porównaj prognozy", "Remis", "0%", "Wynik po 90 minutach"]) expect(html).toContain(text);
        expect(html).not.toContain("2,8");
    });

    it("never promotes a post-kickoff snapshot or an unarchived final report to a pre-match prediction", () => {
        const late = { ...record, recorded_at: record.kickoff_at! };
        expect(forecastRecords({ before_lineups: late })).toEqual([]);
        const old = { predictions: { consensus: { prediction: "HOME", avg_probabilities: { HOME: .7, DRAW: .2, AWAY: .1 } } } } as PredictionMatch;
        expect(reportMarkets(old, "upcoming")?.result?.probabilities_pct?.HOME).toBe(70);
        for (const status of ["finished", "inprogress", "canceled", "postponed"]) expect(reportMarkets(old, status)).toBeNull();
        const html = renderToStaticMarkup(MatchForecastSummary({ match: old, status: "finished", score90: { home: 0, away: 1 }, locale: "en" }));
        expect(html).toContain("No pre-match forecast was recorded");
        expect(html).not.toContain("70%");
    });

    it("does not present a missing forecast as a zero", () => {
        const html = renderToStaticMarkup(MatchForecastSummary({ match: null, status: "upcoming", score90: null, locale: "en" }));
        expect(html).toContain("No forecast for this match");
        expect(html).not.toContain("%");
    });
});
