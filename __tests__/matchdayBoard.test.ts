import { renderToStaticMarkup } from "react-dom/server";
import MatchdayForecast from "@/app/components/home/MatchdayForecast";
import MatchPeek from "@/app/components/home/MatchPeek";
import { matchdayResult } from "@/app/components/home/matchdayResult";
import { latestRecordMarkets } from "@/app/match/[id]/prematchSummary";
import { splitFavoriteMatches, visibleMatchdayGroups, type MatchdaySection } from "@/app/components/home/matchdayGroups";
import { getTranslations } from "@/app/util/i18n/translations";
import type { ConsensusPrediction, PredictionMatch, PrematchForecast } from "@/types/predictions";

jest.mock("@/app/components/home/MatchdayPreview.module.css", () => ({}));

const t = getTranslations("pl");
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const match = (id: string, home: string, away: string) =>
    ({ id, home_team: home, away_team: away, predictions: {} }) as unknown as PredictionMatch;

describe("matchday favourites", () => {
    const sections: MatchdaySection[] = [
        { dataPath: "league/england/premier_league", leagueName: "Premier League", slug: "pl", matches: [match("1", "Arsenal", "Chelsea"), match("2", "Everton", "Fulham")] },
        { dataPath: "league/spain/la_liga", leagueName: "La Liga", slug: "ll", matches: [match("3", "Getafe", "Arsenal")] },
    ];

    it("moves favourite-team matches to the top without repeating them in league groups", () => {
        const { favorites, sections: rest } = splitFavoriteMatches(sections, m => [m.home_team, m.away_team].includes("Arsenal"));
        expect(favorites.map(f => [f.match.id, f.section.leagueName])).toEqual([["1", "Premier League"], ["3", "La Liga"]]);
        expect(rest.map(s => [s.leagueName, s.matches.map(m => m.id), s.movedToFavorites])).toEqual([
            ["Premier League", ["2"], 1],
            ["La Liga", [], 1],
        ]);
    });

    it("keeps the plain league list when no team is a favourite", () => {
        const { favorites, sections: rest } = splitFavoriteMatches(sections, () => false);
        expect(favorites).toEqual([]);
        expect(rest).toEqual(sections.map(section => ({ ...section, movedToFavorites: 0 })));
    });

    it("counts only the matches shown with the favourites filter", () => {
        const groups = (favoritesOnly: boolean) => visibleMatchdayGroups(sections, {
            isFavoriteMatch: m => m.id === "3", isFavoriteLeague: () => false, favoritesOnly, order: () => 0,
        });
        expect(groups(true).shownMatches.map(m => m.id)).toEqual(["3"]);
        expect(groups(true).leagues).toEqual([]);
        expect(groups(false).shownMatches.map(m => m.id)).toEqual(["3", "1", "2"]);
        expect(groups(false).leagues.map(s => [s.leagueName, s.matches.length, s.movedToFavorites])).toEqual([
            ["Premier League", 2, 0],
            ["La Liga", 0, 1],
        ]);
    });
});

describe("matchday forecast cell", () => {
    it("shows three 1X2 chances with the pick marked", () => {
        const consensus = { prediction: "AWAY", avg_probabilities: { HOME: 24.7, DRAW: 25.7, AWAY: 49.6 } } as ConsensusPrediction;
        const html = renderToStaticMarkup(MatchdayForecast({ consensus, view: "analysis", t }));
        expect(text(html)).toBe("1 25% X 26% 2 50%");
        expect(html.match(/data-picked="true"/g)).toHaveLength(1);
    });

    it("shows no forecast instead of empty or zero percentages", () => {
        const empty = { prediction: null, avg_probabilities: {} } as unknown as ConsensusPrediction;
        for (const consensus of [empty, undefined]) {
            for (const view of ["analysis", "fixtures"] as const) {
                const html = renderToStaticMarkup(MatchdayForecast({ consensus, view, t }));
                expect(text(html)).toBe("Brak prognozy");
                expect(html).not.toContain("%");
            }
        }
    });
});

describe("matchday 1X2 source", () => {
    const report: ConsensusPrediction = { prediction: "AWAY", avg_probabilities: { HOME: .2, DRAW: .25, AWAY: .55 } } as ConsensusPrediction;
    const before = (markets: Partial<PrematchForecast["markets"]>): PredictionMatch => ({
        id: "9", home_team: "Tottenham", away_team: "Fulham", predictions: { consensus: report },
        prematch_forecasts: { before_lineups: {
            variant: "without_odds", recorded_at: "2026-12-02T22:32:00Z", kickoff_at: "2026-12-03T20:00:00Z",
            markets: { result: null, btts: null, total_goals: null, ...markets },
        } },
    }) as unknown as PredictionMatch;
    const row = (match: PredictionMatch, view: "analysis" | "fixtures" = "analysis") => renderToStaticMarkup(MatchdayForecast({
        consensus: match.predictions.consensus, recorded: latestRecordMarkets(match)?.result ?? null, view, t,
    }));

    it("shows the recorded pick and chances when the later report differs", () => {
        const match = before({ result: { prediction: "HOME", probabilities_pct: { HOME: 62, DRAW: 20, AWAY: 18 } } });
        const html = row(match);
        expect(text(html)).toBe("1 62% X 20% 2 18%");
        expect(html).toMatch(/data-picked="true"><small>1</);
        expect(html).not.toContain("55%");
        expect(html).not.toContain(t("matchday_from_report"));
        expect(text(row(match, "fixtures"))).toBe(`${t("home_win")} 62%`);
    });

    it("keeps report chances but labels them when no 1X2 record exists, even with a recorded BTTS", () => {
        for (const match of [before({}), before({ btts: { prediction: "YES", probabilities_pct: { YES: 60 } } })]) {
            expect(text(row(match))).toBe(`1 20% X 25% 2 55% ${t("matchday_from_report")}`);
        }
        const plain = { ...before({}), prematch_forecasts: undefined } as PredictionMatch;
        expect(text(row(plain))).toContain(t("matchday_from_report"));
        expect(text(renderToStaticMarkup(MatchPeek({ match: plain, kickoff: "21:00", statusLabel: null, href: null, locale: "pl-PL", t }))))
            .toContain(t("matchday_report_unconfirmed"));
    });
});

describe("matchday 1X2 count", () => {
    const recorded = { prediction: "DRAW", probabilities_pct: { HOME: 30, DRAW: 40, AWAY: 30 } };
    const match = (consensus: ConsensusPrediction | null, result: typeof recorded | null) => ({
        id: "7", home_team: "A", away_team: "B", predictions: { consensus },
        prematch_forecasts: { before_lineups: {
            variant: "without_odds", recorded_at: "2026-12-02T22:32:00Z", kickoff_at: "2026-12-03T20:00:00Z",
            markets: { result, btts: null, total_goals: null },
        } },
    }) as unknown as PredictionMatch;

    it("counts a valid 1X2 record even when the report has no consensus pick, as the row shows it", () => {
        const recordOnly = match(null, recorded);
        expect(matchdayResult(recordOnly)).toEqual({ pick: "DRAW", probabilities: recorded.probabilities_pct, fromRecord: true });
        const html = renderToStaticMarkup(MatchdayForecast({
            consensus: recordOnly.predictions.consensus, recorded: latestRecordMarkets(recordOnly)?.result ?? null, view: "analysis", t,
        }));
        expect(text(html)).toBe("1 30% X 40% 2 30%");
        expect(matchdayResult(match(null, null))).toBeNull();
        const reportOnly = match({ prediction: "HOME", avg_probabilities: { HOME: .5, DRAW: .3, AWAY: .2 } } as ConsensusPrediction, null);
        expect(matchdayResult(reportOnly)?.fromRecord).toBe(false);
        expect([recordOnly, match(null, null), reportOnly].filter(m => matchdayResult(m))).toHaveLength(2);
    });
});
