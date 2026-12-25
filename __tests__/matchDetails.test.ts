import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import LeagueTableExcerpt, { excerptRows } from "@/app/match/[id]/LeagueTableExcerpt";
import { recentLeagueForm } from "@/app/match/[id]/leagueForm";
import MatchGames, { resultForTeam, type MatchHistoryItem } from "@/app/match/[id]/MatchGames";
import MatchHeader from "@/app/match/[id]/MatchHeader";
import MatchLineups from "@/app/match/[id]/MatchLineups";
import MatchStatistics from "@/app/match/[id]/MatchStatistics";
import MatchTabs from "@/app/match/[id]/MatchTabs";
import TeamsPanel, { averageRows } from "@/app/match/[id]/TeamsPanel";
import type { StandingRow } from "@/app/util/data/dataService";
import { getTranslations } from "@/app/util/i18n/translations";
import type { MatchLineupSnapshot } from "@/types/matchLineups";
import type { AnalysisMatch } from "@/types/predictions";
import type { SofascoreMatch } from "@/types/sofascore";

jest.mock("@/app/components/common/LanguageProvider", () => ({
    useLanguage: () => ({ locale: "pl", t: jest.requireActual("@/app/util/i18n/translations").getTranslations("pl") }),
}));

const t = getTranslations("pl");
const text = (html: string) => html.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");

function game(id: number, date: string, home = 1, away = 3, h = 2, a = 1): SofascoreMatch {
    return { event_id: id, date, home_team_id: home, away_team_id: away, home_score: h, away_score: a, status: "finished" } as SofascoreMatch;
}
const fixture = { ...game(99, "2026-11-28", 1, 2), home_team: "North", away_team: "South" };
const standing = (position: number): StandingRow => ({ position, teamId: position, teamName: `T${position}`, points: 0, form: [],
    played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0, goalDifference: 0 });

describe("league form before kickoff", () => {
    it("uses at most five unique completed matches from each team's perspective, the oldest first", () => {
        const history = [game(1, "2026-11-01", 1, 3, 10, 0), game(2, "2026-11-02"), game(3, "2026-11-03"),
            game(4, "2026-11-04"), game(5, "2026-11-05", 2, 1, 0, 0), game(6, "2026-11-06", 3, 1, 3, 1),
            game(6, "2026-11-06", 3, 1, 3, 1), fixture, game(7, "2026-11-28T17:00:00Z"),
            game(8, "2026-11-29"), { ...game(9, "2026-11-25"), status: "postponed" },
            { ...game(10, "2026-11-24"), away_score: null }];
        expect(recentLeagueForm(history, fixture, 1)).toEqual({ played: 5, scored: 7, conceded: 6, scoredIn: 4, results: ["W", "W", "W", "D", "L"] });
        expect(recentLeagueForm(history, fixture, 2)).toEqual({ played: 1, scored: 0, conceded: 0, scoredIn: 0, results: ["D"] });
    });
    it("ignores unknown team IDs", () => {
        expect(recentLeagueForm([game(2, "2026-11-02", 0)], fixture, 0).played).toBe(0);
    });
});

describe("team comparison", () => {
    const panel = (history: SofascoreMatch[], analysis: AnalysisMatch | null = null) => text(renderToStaticMarkup(createElement(TeamsPanel, {
        homeTeam: "North", awayTeam: "South", homeForm: recentLeagueForm(history, fixture, 1), awayForm: recentLeagueForm(history, fixture, 2),
        homeStanding: standing(2), awayStanding: undefined, analysis, finished: false, locale: "pl", t, games: null, table: null,
    })));

    it("distinguishes no history from no goals", () => {
        const html = panel([game(2, "2026-11-02", 1, 3, 0, 0)]);
        expect(html).toContain("|North: |0|gole strzelone|South: |–|");
        expect(html).toContain("Znalezione mecze ligowe: North 1, South 0.");
        expect(html).not.toContain("miejsce w tabeli");
        expect(panel([])).toContain("Nie mamy danych o wcześniejszych meczach tych drużyn.");
    });

    it("skips averages that the analysis does not have", () => {
        const goals = (xg: number) => ({ avg_xg_for: xg, avg_xg_against: xg });
        const shots = (n: number, value: number) => ({ avg_shots: value, avg_shots_on_target: value, avg_big_chances: 0, avg_possession: value, n });
        const analysis = (away: number, n: number) => ({ goals: { home: goals(1.5), away: goals(away) }, shots: { home: shots(5, 50), away: shots(n, away) },
            data_quality: { goals_source: "xg" } }) as unknown as AnalysisMatch;
        expect(averageRows(null, t, "pl")).toEqual([]);
        expect(averageRows(analysis(0, 0), t, "pl")).toEqual([]);
        expect(averageRows(analysis(1.2, 5), t, "pl").map(({ key }) => key)).toEqual(["xg_for", "xg_against", "shots", "possession"]);
    });

    it("shows both teams with their neighbours in the table", () => {
        const table = Array.from({ length: 12 }, (_, i) => standing(i + 1));
        const positions = (...ids: number[]) => excerptRows(table, ids).map(row => row?.position ?? null);
        expect(positions(2, 9)).toEqual([1, 2, 3, null, 8, 9, 10, null]);
        expect(positions(1, 5)).toEqual([1, 2, 3, 4, 5, 6, null]);
        expect(positions(77)).toEqual([null]);
    });

    it("writes the days of play-off matches like the other lists of the page", () => {
        const playoff = { ...game(7, "2026-05-28"), home_team: "North", away_team: "South" };
        const html = renderToStaticMarkup(createElement(LeagueTableExcerpt, { standings: [standing(1)], homeTeamId: 1, awayTeamId: 2,
            leagueName: "Premier League", leagueSlug: "england-premier-league", playoffMatches: [playoff], locale: "pl", t }));
        expect(html).toContain('<time dateTime="2026-05-28">28.05.2026</time>');
        expect(text(html)).toContain("|North|2:1|South|");
    });
});

describe("recent matches", () => {
    const item = (eventId: number, homeScore: number | null, awayScore: number | null): MatchHistoryItem => ({
        eventId, date: "2026-01-12", homeTeamId: 1, homeTeam: "North", awayTeamId: 2, awayTeam: "South", homeScore, awayScore });

    it("reads the result for the chosen team and does not guess a missing one", () => {
        expect([resultForTeam(item(1, 2, 1), 1), resultForTeam(item(1, 2, 1), 2), resultForTeam(item(1, 1, 1), 1), resultForTeam(item(1, null, null), 1)])
            .toEqual(["W", "L", "D", null]);
    });

    it("shows five matches, the balance and the penalty score", () => {
        const h2h = Array.from({ length: 7 }, (_, i) => ({ ...item(i, 1, 1), penalties: i ? null : { home: 3, away: 5 } }));
        const html = renderToStaticMarkup(createElement(MatchGames, { homeTeam: "North", awayTeam: "South", homeTeamId: 1, awayTeamId: 2,
            h2h, homeRecent: [], awayRecent: [], h2hStats: { homeWins: 0, draws: 6, awayWins: 1 } }));
        expect(html.match(/<li>/g)).toHaveLength(5);
        expect(text(html)).toContain("(karne 3:5)");
        expect(text(html)).toContain("remisy |6|, South |1|");
        expect(html).toContain("Pokaż wszystkie (7)");
    });
});

describe("match header and tabs", () => {
    it("shows the form letters with a description for screen readers", () => {
        const html = renderToStaticMarkup(createElement(MatchHeader, { main: "17:30", notes: ["20 gru 2026"],
            home: { id: 42, name: "Arsenal", favoriteKey: "id:42", form: ["L", "D", "W"] },
            away: { id: 0, name: "W49 / W50", favoriteKey: "name:w49", candidates: [{ teamId: 5 }, { teamId: 6 }], form: [] } }));
        expect(html).toContain("Ostatnie mecze ligowe, od najstarszego: porażka, remis, wygrana");
        expect(text(html)).toContain("|P|R|W|");
        expect(html).toContain('href="/team/42"');
        expect(html.match(/<button/g)).toHaveLength(1);
        expect(html.match(/<img/g)).toHaveLength(3);
    });

    it("shows no tab bar for a single section", () => {
        const tab = (key: string) => ({ key, label: key, content: `content of ${key}` });
        expect(renderToStaticMarkup(createElement(MatchTabs, { tabs: [tab("teams")] }))).not.toContain("tablist");
        const html = renderToStaticMarkup(createElement(MatchTabs, { tabs: [tab("teams"), tab("models")] }));
        expect(html.match(/aria-selected="true"/g)).toHaveLength(1);
        expect(html.match(/hidden=""/g)).toHaveLength(1);
    });
});

describe("lineups and statistics", () => {
    const snapshot: MatchLineupSnapshot = {
        event_id: 1, status: "finished", updated_at: "2026-12-11T22:00:00Z", confirmed: false,
        home: { starters: [{ id: 1, name: "Maduka Okoye", short_name: "M. Okoye", jersey_number: "40", position: "G", captain: true }], substitutes: [] },
        away: { formation: "4-4-2", starters: [], substitutes: [{ id: 2, name: "Simone Fini", rating: 8.8 }] },
        top_rated_player: { id: 2, name: "Simone Fini", rating: 8.8, team_side: "away", selection_method: "highest_rating" },
    };

    it("shows the shirt number when a player has no rating", () => {
        const html = text(renderToStaticMarkup(createElement(MatchLineups, { snapshot, homeTeam: "Udinese", awayTeam: "Frosinone" })));
        expect(html).toContain("|40|");
        expect(html).toContain("Okoye (K)");
        expect(html).toContain("Najwyższa ocena: Simone Fini, 8,8");
        expect(html).toContain("Te składy nie są jeszcze potwierdzone.");
        expect(html).toContain("|Frosinone, |4-4-2|");
    });

    it("does not show a missing statistic as zero", () => {
        const html = text(renderToStaticMarkup(createElement(MatchStatistics, { homeTeam: "North", awayTeam: "South", locale: "pl", t, score: { home: 2, away: 0 }, stats: [
            { type: "Total Shots", homeValue: 10, awayValue: 0 }, { type: "Corner Kicks", homeValue: 4, awayValue: null },
        ] })));
        expect(html).toContain("|North: |4|Rzuty rożne|South: |–|");
        expect(html).toContain("|North: |20%|Konwersja goli|South: |–|");
        expect(html).not.toContain("NaN");
    });
});
