import { renderToStaticMarkup } from "react-dom/server";
import MatchdayForecast from "@/app/components/home/MatchdayForecast";
import { splitFavoriteMatches, visibleMatchdayGroups, type MatchdaySection } from "@/app/components/home/matchdayGroups";
import { getTranslations } from "@/app/util/i18n/translations";
import type { ConsensusPrediction, PredictionMatch } from "@/types/predictions";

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
