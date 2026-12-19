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
    it("shows the upcoming 1X2 chances once, without settlement rows", () => {
        const html = renderToStaticMarkup(MatchForecastSummary({ match, status: "upcoming", score90: null, locale: "pl" }));
        expect(html.match(/>49%</g)).toHaveLength(1);
        expect(html).not.toContain("<table");
    });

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
        for (const text of ["Po ogłoszeniu składów", "Zapisano", "Remis", "NIE", "100%", "Wynik po 90 minutach", "Rzeczywisty wynik"]) expect(html).toContain(text);
        expect(html.match(/data-actual="true"/g)).toHaveLength(1);
        expect(html).not.toContain("Porównaj prognozy");
        expect(html).not.toContain("2,8");
    });

    it("never promotes a post-kickoff snapshot or an unarchived final report to a pre-match prediction", () => {
        const late = { ...record, recorded_at: record.kickoff_at! };
        expect(forecastRecords({ prematch_forecasts: { before_lineups: late } })).toEqual([]);
        const old = { predictions: { consensus: { prediction: "HOME", avg_probabilities: { HOME: .7, DRAW: .2, AWAY: .1 } } } } as PredictionMatch;
        expect(reportMarkets(old, "upcoming")?.result?.probabilities_pct?.HOME).toBe(70);
        for (const status of ["finished", "inprogress", "canceled", "postponed"]) expect(reportMarkets(old, status)).toBeNull();
        const html = renderToStaticMarkup(MatchForecastSummary({ match: old, status: "finished", score90: { home: 0, away: 1 }, locale: "en" }));
        expect(html).toContain("No pre-match forecast was recorded");
        expect(html).not.toContain("70%");
    });

    it("labels the settled 1X2 and BTTS picks and shows goals without a verdict", () => {
        const settled = { ...record, markets: { ...record.markets, total_goals: { prediction: 2.4, probabilities_pct: null } } };
        const html = renderToStaticMarkup(MatchForecastSummary({
            match: { ...match, prematch_forecasts: { before_lineups: settled } }, status: "finished", score90: { home: 1, away: 1 }, locale: "pl",
        }));
        const rows = [...html.matchAll(/<tr>(.*?)<\/tr>/g)].map(([, row]) => row.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|"));
        expect(rows).toEqual([
            "|Rynek|Typ modelu|90&#x27;|Wynik po 90 minutach|Ocena|",
            "|1X2|Wygrana gosp.|Remis|Nietrafiony|",
            "|Obie drużyny strzelą|TAK| · 64%|TAK|Trafiony|",
            "|Łączna liczba goli|2,4|2|",
        ]);
        expect(html).toContain("Rozliczenie prognozy");
    });

    it("marks a finished match without a forecast as having no forecast, not as a miss", () => {
        const html = renderToStaticMarkup(MatchForecastSummary({ match: null, status: "finished", score90: { home: 0, away: 1 }, locale: "pl" }));
        expect(html).toContain("Brak prognozy dla tego meczu");
        expect(html).not.toContain("<table");
        expect(html).not.toContain("Nietrafiony");
        expect(html).not.toContain("Trafiony");
    });

    it("labels report-only values as unconfirmed instead of settling them", () => {
        const report = {
            predictions: { consensus: { prediction: "HOME", avg_probabilities: { HOME: .598, DRAW: .225, AWAY: .178 } } },
            market_predictions: { btts: { consensus: { prediction: "YES", avg_probabilities: { YES: 55 } } }, total_goals: { consensus: { prediction: 3.18 } } },
        } as unknown as PredictionMatch;
        const html = renderToStaticMarkup(MatchForecastSummary({ match: report, status: "finished", score90: { home: 3, away: 0 }, locale: "pl" }));
        const rows = [...html.matchAll(/<tr>(.*?)<\/tr>/g)].map(([, row]) => row.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|"));
        const note = "Prognoza z raportu, brak potwierdzenia zapisu przed meczem";
        expect(rows.slice(1)).toEqual([
            `|1X2|Wygrana gosp.|Wygrana gosp.|${note}|`,
            `|Obie drużyny strzelą|TAK| · 55%|NIE|${note}|`,
            `|Łączna liczba goli|3,18|3|${note}|`,
        ]);
        expect(html).toContain("Nie zapisano prognozy przed rozpoczęciem meczu.");
        for (const text of ["Trafiony", "Nietrafiony"]) expect(html).not.toContain(text);
    });

    it("marks the 90-minute outcome in the 1X2 cells, not the penalty winner", () => {
        const html = renderToStaticMarkup(MatchForecastSummary({ match, status: "finished", score90: { home: 1, away: 1 }, locale: "pl" }));
        expect(html).toMatch(/data-actual="true"[^>]*><dt[^>]*>X</);
        expect(html.match(/data-actual="true"/g)).toHaveLength(1);
        expect(html).toMatch(/1X2.*?Wygrana gosp\..*?Remis.*?Nietrafiony/);
    });

    it("does not settle an upcoming match", () => {
        const html = renderToStaticMarkup(MatchForecastSummary({ match, status: "upcoming", score90: null, locale: "pl" }));
        expect(html).not.toContain("Rozliczenie prognozy");
    });

    it("does not present a missing forecast as a zero", () => {
        const html = renderToStaticMarkup(MatchForecastSummary({ match: null, status: "upcoming", score90: null, locale: "en" }));
        expect(html).toContain("No forecast for this match");
        expect(html).not.toContain("%");
    });
});
