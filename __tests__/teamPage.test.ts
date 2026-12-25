import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import TeamBoard from "@/app/team/[id]/TeamBoard";
import { readTeamState, teamSearch } from "@/app/team/[id]/teamState";
import { buildTeamView, type TeamView } from "@/app/team/[id]/teamView";
import type { PlayerInfo } from "@/app/util/data/dataService";
import translations, { getTranslations } from "@/app/util/i18n/translations";
import { competitionName } from "@/app/util/league/competitionName";
import { getAllCompetitions, getCompetitionBySlug } from "@/app/util/league/leagueRegistry";
import type { MatchEventSnapshot } from "@/types/matchEvents";
import type { MatchLineupSnapshot } from "@/types/matchLineups";
import type { MatchResult, PredictionReport } from "@/types/predictions";
import type { SofascoreMatch } from "@/types/sofascore";

jest.mock("@/app/components/common/LanguageProvider", () => ({
    useLanguage: () => ({ locale: "pl", t: jest.requireActual("@/app/util/i18n/translations").getTranslations("pl") }),
}));

let address = "";
jest.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(address) }));

const t = getTranslations("pl");
const TODAY = "2026-12-19";
const LEAGUE = "england-premier-league";
const text = (html: string) => html.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|").replace(/\u00a0/g, " ");

function game(id: number, date: string, home: number, away: number, overrides: Partial<SofascoreMatch> = {}): SofascoreMatch {
    return {
        event_id: id, date, round: 1, season: "26/27", status: "finished", home_score: 2, away_score: 1,
        home_team_id: home, home_team: `T${home}`, away_team_id: away, away_team: `T${away}`, ...overrides,
    } as SofascoreMatch;
}
const planned = (id: number, date: string, home: number, away: number, overrides: Partial<SofascoreMatch> = {}) =>
    game(id, date, home, away, { status: "notstarted", home_score: null, away_score: null, ...overrides });

/** A finished match with a pick saved before it, or with one known only from the report made later. */
function judged(eventId: number, day: string, prediction: MatchResult, score: string, saved = true) {
    const probabilities = { HOME: 50, DRAW: 28, AWAY: 22 };
    return {
        event_id: eventId, status: "finished", league: "england/premier_league", comp_type: "league", actual_score: score,
        predictions: { consensus: { prediction, agreement: "8/8", confidence: 50, avg_probabilities: probabilities } },
        prematch_forecasts: saved ? { before_lineups: {
            variant: "without_odds", generated_at: `${day}T13:59:00Z`, recorded_at: `${day}T14:00:00Z`, kickoff_at: `${day}T15:00:00Z`,
            markets: { result: { prediction, probabilities_pct: probabilities }, btts: null, total_goals: null },
        } } : undefined,
    };
}

const player = (id: number, position: string, rating?: number, extra = {}) =>
    ({ id, name: `Jan Gracz${id}`, short_name: `J. Gracz${id}`, jersey_number: String(id), position, rating, ...extra });
/** The first eleven of team 1 at home. The best rating has player 11. */
const lineup = (ratings: Record<number, number> = {}, substitutes: unknown[] = []) => ({
    home: {
        formation: "4-3-3", substitutes,
        starters: ["G", "D", "D", "D", "D", "M", "M", "M", "F", "F", "F"].map((position, index) =>
            player(index + 1, position, ratings[index + 1] ?? 6 + index / 10, { captain: index === 5 })),
    },
    away: { formation: "4-4-2", starters: [], substitutes: [] },
}) as unknown as MatchLineupSnapshot;

interface Sources {
    reports?: Record<string, unknown[]>;
    lineups?: Record<number, MatchLineupSnapshot>;
    events?: Record<number, unknown[]>;
    squad?: unknown[];
}
function view(seasons: Record<string, SofascoreMatch[]>, { reports = {}, lineups = {}, events = {}, squad = [] }: Sources = {}, teamId = 1) {
    return buildTeamView({
        teamId, today: TODAY,
        seasons: Object.entries(seasons).map(([slug, matches]) => ({ competition: getCompetitionBySlug(slug)!, matches })),
        loadReport: (day) => reports[day] ? { matches: reports[day] } as unknown as PredictionReport : null,
        loadLineup: (_, eventId) => lineups[eventId] ?? null,
        loadEvents: (_, eventId) => events[eventId] ? { events: events[eventId] } as unknown as MatchEventSnapshot : null,
        loadSquad: () => squad as PlayerInfo[],
    });
}
function render(built: TeamView | null, search = ""): string {
    address = search;
    return renderToStaticMarkup(createElement(TeamBoard, { view: built!, today: TODAY }));
}
const places = (built: TeamView | null) => built?.competitions.map(({ competition, season, group, row }) => [competition.slug, season, group, row.position, row.played]);

describe("competitions of a team", () => {
    it("forgets the league from which the team was relegated", () => {
        const built = view({
            [LEAGUE]: [game(1, "2025-05-01", 1, 2, { season: "24/25" }), game(2, "2026-10-01", 2, 3)],
            "england-championship": [game(3, "2026-10-01", 4, 1), game(4, "2026-10-08", 1, 5)],
        });
        expect(places(built)).toEqual([["england-championship", "26/27", undefined, 2, 2]]);
        expect(built?.table?.rows).toHaveLength(3);
        // The old match is still one of its results.
        expect(built?.results.map(({ id }) => id)).toEqual([4, 3, 1]);
    });

    it("takes the newest tournament, not the last name in the alphabet, and the place in the group", () => {
        const cup = (year: string, date: string, first: number) => [[1, 2, 1], [3, 4, 1], [5, 6, 1], [7, 8, 1], [1, 3, 2], [4, 2, 2], [5, 7, 2], [8, 6, 2]]
            .map(([home, away, round], index) => game(first + index, date, home, away, { season: year, round }));
        const built = view({ "fifa-world-cup": [...cup("World Cup 2022", "2022-11-21", 1), ...cup("2026", "2026-06-15", 11)] });
        expect(places(built)).toEqual([["fifa-world-cup", "2026", null, 1, 2]]);
        expect(text(render(built))).toContain("|Mistrzostwa Świata, w grupie| |2026|1.|6|2|");
        // A tournament from over a year ago has no place at all.
        expect(places(view({ "fifa-world-cup": cup("World Cup 2022", "2022-11-21", 1) }))).toEqual([]);
    });

    it("puts the league before a European cup and leaves the qualifiers out of its table", () => {
        const phase = Array.from({ length: 36 }, (_, index) => game(100 + index, "2026-09-16", index + 1, (index + 1) % 36 + 1, { round: index % 8 + 1 }));
        const built = view({
            "uefa-champions-league": [game(1, "2026-07-20", 1, 50, { round: 1 }), ...phase],
            [LEAGUE]: [game(2, "2026-09-01", 1, 2)],
        });
        expect(places(built)?.map(([slug, , , , played]) => [slug, played])).toEqual([[LEAGUE, 1], ["uefa-champions-league", 2]]);
        expect(built?.results.map(({ id }) => id)).toContain(1);
    });
});

describe("matches of a team", () => {
    it("shows the nearest match from today on and lists the forgotten ones separately", () => {
        const built = view({ [LEAGUE]: [
            planned(1, "2026-08-31", 1, 2), game(2, "2026-08-21", 3, 1), planned(3, "2027-01-03", 1, 4),
            planned(4, "2026-12-20", 5, 1, { time: "17:30" }), planned(5, "2026-12-12", 1, 6, { status: "postponed" }),
        ] });
        expect(built?.next?.game.id).toBe(4);
        expect(built?.next?.probabilities).toBeNull();
        const page = text(render(built));
        expect(page).toContain("|Jutro, 20 grudnia, 17:30|Premier League|Strona meczu| ›|");
        expect(page).toContain("|21 sie|Premier League|T3|2|T1|1|P| porażka |");
        expect(page).toContain("|Bez wyniku w danych: |T1 – T6| (12 gru, przełożony)|, |T1 – T2| (31 sie)|.|");
    });

    it("decides a match with penalties by the penalties", () => {
        const built = view({ "england-fa-cup": [
            game(1, "2026-11-01", 2, 1, { home_score: 1, home_score_pen: 5, away_score_pen: 4 }),
            game(2, "2026-10-01", 1, 2, { home_score: 1 }),
        ] });
        expect(built?.results.map(({ result }) => result)).toEqual(["L", "D"]);
        expect(text(render(built))).toContain("|karne 5:4|P|");
    });

    it("judges only a pick saved before the match", () => {
        const built = view({ [LEAGUE]: [game(1, "2026-12-01", 1, 2), game(2, "2026-12-05", 1, 3), game(3, "2026-12-08", 4, 1)] }, { reports: {
            "2026-12-01": [judged(1, "2026-12-01", "HOME", "2-1")],
            "2026-12-05": [judged(2, "2026-12-05", "HOME", "2-1", false)],
            "2026-12-08": [judged(3, "2026-12-08", "AWAY", "2-1")],
        } });
        expect(built?.results.map(({ judged: pick }) => pick)).toEqual([{ outcome: "AWAY", correct: false }, null, { outcome: "HOME", correct: true }]);
        const page = text(render(built));
        expect(page).toContain("|Typ: T1| |nietrafiony|");
        expect(page).toContain("|Typ: T1| |trafiony|");
    });

    it("folds a long list and keeps the note about missing results for the whole one", () => {
        const matches = (count: number) => Array.from({ length: count }, (_, index) => game(index + 1, `2026-10-${index + 10}`, 1, index + 2));
        const rows = (html: string) => html.match(/href="\/match\/\d+\?date=2026-10/g)?.length;
        const long = view({ [LEAGUE]: [...matches(12), planned(99, "2026-11-01", 1, 30)] });
        expect(rows(render(long))).toBe(9);
        expect(text(render(long))).toContain("|Pokaż wcześniejsze (3)|");
        expect(text(render(long))).not.toContain("Bez wyniku");
        expect(rows(render(long, "more=1"))).toBe(12);
        expect(text(render(long, "more=1"))).toContain("Bez wyniku");
        expect(text(render(view({ [LEAGUE]: matches(10) })))).not.toContain("Pokaż wcześniejsze");
    });
});

describe("lineups of a team", () => {
    const matches = { [LEAGUE]: [game(1, "2026-12-01", 1, 2), game(2, "2026-12-05", 1, 3), game(3, "2026-12-08", 1, 4)] };
    const substitutes = [player(12, "D", 6.6), player(13, "M"), player(14, "F")];
    const sources: Sources = {
        lineups: { 1: lineup({ 11: 7.4 }, substitutes), 2: lineup({ 11: 7.3 }), 3: lineup({ 11: 9, 1: 9 }) },
        events: { 1: [{ type: "substitution", player_in: { id: 13 } }, { type: "card", player_in: { id: 14 } }] },
        squad: [player(5, "D"), player(14, "F"), player(20, "G")],
    };

    it("counts who started, who came on and who only sat on the bench", () => {
        const built = view(matches, sources);
        expect(built?.lineups.map(({ game: { id }, rows }) => [id, rows.map((row) => row.length)])).toEqual([[1, [1, 4, 3, 3]], [2, [1, 4, 3, 3]], [3, [1, 4, 3, 3]]]);
        const games = (id: number) => built?.players.find(({ player: { id: other } }) => other === id)?.games;
        expect(games(12)).toEqual([{ started: false, rating: 6.6 }, null, null]);
        // No rating, but the events say that the player came on.
        expect(games(13)).toEqual([{ started: false, rating: null }, null, null]);
        expect(built?.unused.map(({ id }) => id)).toEqual([14]);
        expect(built?.squad.map(({ id }) => id)).toEqual([20]);
    });

    it("rounds the average rating from exact tenths", () => {
        const built = view({ [LEAGUE]: matches[LEAGUE].slice(0, 2) }, sources);
        expect(built?.players.find(({ player: { id } }) => id === 11)?.average).toBe(7.4);
        expect(built?.players.find(({ player: { id } }) => id === 13)?.average).toBeNull();
    });

    it("opens the newest lineup and marks every best rating and the captain", () => {
        const html = render(view(matches, sources));
        const page = text(html);
        expect(page).toContain("|Skład z 8 grudnia|");
        expect(page).toContain("|T1 2:1 T4|, Premier League, |ustawienie 4-3-3|");
        expect(html.match(/<b data-best="true">/g)).toHaveLength(2);
        expect(page).toContain("|6|Gracz6 (K)|");
        expect(page).toContain("|Kto grał w ostatnich 3 meczach|");
        expect(page).toContain("|Na ławce, bez wejścia (1)|");
        expect(page).toContain("Ta lista może być nieaktualna.");
        expect(text(render(view(matches, sources), "match=1"))).toContain("|Skład z 1 grudnia|");
    });

    it("does not call them the last matches when one between them has no lineup", () => {
        const { 1: first, 3: third } = sources.lineups!;
        expect(text(render(view(matches, { lineups: { 1: first, 3: third } })))).toContain("|Kto grał w 2 meczach ze znanym składem|");
        const one = text(render(view(matches, { lineups: { 3: third } })));
        expect(one).toContain("|Skład z 8 grudnia|");
        expect(one).not.toContain("Kto grał");
    });

    it("shows the squad by position when no lineup is known", () => {
        const page = text(render(view(matches, { squad: [player(20, "G"), player(5, "D"), player(30, "?")] })));
        expect(page).toContain("|Kadra|Bramkarze|20|Jan Gracz20|Obrońcy|5|Jan Gracz5|Pozostali|30|Jan Gracz30|");
        expect(page).not.toContain("Zielony numer");
    });
});

describe("the team page", () => {
    it("has no view for a team without matches", () => {
        expect(view({ [LEAGUE]: [game(1, "2026-12-01", 2, 3)] })).toBeNull();
    });

    it("marks the team and its next rival in the table", () => {
        const page = render(view({ [LEAGUE]: [game(1, "2026-12-01", 1, 2), game(2, "2026-12-05", 2, 3), planned(3, "2026-12-20", 3, 1)] }));
        expect(text(page)).toContain("|T3| jutro|");
        expect(page.match(/aria-current="page"/g)).toHaveLength(1);
        expect(text(page)).toContain("Tabela liczy mecze zapisane w aplikacji, od 1 do 2 na drużynę.");
    });

    it("names national teams in Polish", () => {
        const [germany, italy, spain] = ["Germany", "Italy", "Spain"].map((team) => ({ home_team: team, away_team: team }));
        const page = text(render(view({ "uefa-nations-league": [
            game(1, "2026-11-14", 1, 2, { home_team: germany.home_team, away_team: italy.away_team }),
            planned(2, "2026-12-20", 3, 1, { home_team: spain.home_team, away_team: germany.away_team }),
        ] }, { lineups: { 1: lineup() }, reports: { "2026-12-20": [{ ...judged(2, "2026-12-20", "AWAY", "0-1"), status: "notstarted", actual_score: null }] } })));
        expect(page).toContain("|Hiszpania|");
        expect(page).toContain("|Typ: wygrają Niemcy|");
        expect(page).toContain("|Niemcy 2:1 Włochy|, Liga Narodów, |ustawienie 4-3-3|");
        expect(page).not.toMatch(/Germany|Italy|Spain/);
    });

    it("keeps in the address only what differs from the first view", () => {
        const shown = { lineups: [{ game: { id: 7 } }] } as unknown as TeamView;
        const state = { tab: "lineup", match: 7, more: true } as const;
        expect(teamSearch(state)).toBe("tab=lineup&match=7&more=1");
        expect(readTeamState(new URLSearchParams(teamSearch(state)), shown)).toEqual(state);
        expect(teamSearch({ tab: "games", match: null, more: false })).toBe("");
        expect(readTeamState(new URLSearchParams("tab=nothing&match=8"), shown)).toEqual({ tab: "games", match: null, more: false });
    });

    it("has its texts in both languages", () => {
        const keys = (locale: "pl" | "en") => Object.keys(translations[locale]).filter((key) => /^(team|competition)_/.test(key));
        expect(keys("pl")).toEqual(keys("en"));
        expect(keys("pl").length).toBeGreaterThan(40);
    });

    it("translates the names of international competitions and keeps the others", () => {
        const names = Object.fromEntries(getAllCompetitions().map((competition) => [competition.slug, competitionName(competition, t)]));
        expect(names).toMatchObject({ "uefa-champions-league": "Liga Mistrzów", "fifa-world-cup": "Mistrzostwa Świata", [LEAGUE]: "Premier League", "england-fa-cup": "FA Cup" });
        expect(Object.values(names).filter((name) => name.startsWith("competition_"))).toEqual([]);
    });
});
