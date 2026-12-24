import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import LeagueBoard from "@/app/league/[slug]/LeagueBoard";
import { dayLabel, firstDays, pointLevels, shortSeason, zoneRanges } from "@/app/league/[slug]/leagueDisplay";
import { leagueSearch, readLeagueState, searchOfSeason } from "@/app/league/[slug]/leagueState";
import { buildLeagueView, type LeagueGame } from "@/app/league/[slug]/leagueView";
import type { StandingRow } from "@/app/util/data/dataService";
import translations, { getTranslations } from "@/app/util/i18n/translations";
import { getCompetitionBySlug } from "@/app/util/league/leagueRegistry";
import { teamLabel } from "@/app/util/predictions/worldCupSlotNames";
import { detectTournamentGroups, withWorldCupLetters } from "@/app/util/tournament/tournamentGroups";
import type { PredictionReport } from "@/types/predictions";
import type { SofascoreMatch } from "@/types/sofascore";

jest.mock("@/app/components/common/LanguageProvider", () => ({
    useLanguage: () => ({ locale: "pl", t: jest.requireActual("@/app/util/i18n/translations").getTranslations("pl") }),
}));

let address = "";
jest.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(address) }));

const t = getTranslations("pl");
const TODAY = "2026-12-19";
const text = (html: string) => html.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");

function game(id: number, date: string, home: number, away: number, overrides: Partial<SofascoreMatch> = {}): SofascoreMatch {
    return {
        event_id: id, date, round: 1, season: "26/27", status: "finished", home_score: 2, away_score: 1,
        home_team_id: home, home_team: `T${home}`, away_team_id: away, away_team: `T${away}`, ...overrides,
    } as SofascoreMatch;
}
const planned = (id: number, date: string, home: number, away: number, overrides: Partial<SofascoreMatch> = {}) =>
    game(id, date, home, away, { status: "notstarted", home_score: null, away_score: null, ...overrides });
const forecast = (eventId: number, prediction: string) => ({
    event_id: eventId, status: "notstarted", league: "england/premier_league", comp_type: "league", start_timestamp: 1797775200,
    predictions: { consensus: { prediction, agreement: "7/8", confidence: 40, avg_probabilities: { HOME: 45, DRAW: 28, AWAY: 27 } } },
});
const view = (matches: SofascoreMatch[], slug = "england-premier-league", reports: Record<string, unknown[]> = {}) => {
    const loadReport = jest.fn((day: string) => reports[day] ? { matches: reports[day] } as unknown as PredictionReport : null);
    return { ...buildLeagueView({ competition: getCompetitionBySlug(slug)!, season: "26/27", matches, today: TODAY, loadReport }), loadReport };
};
const render = (built: ReturnType<typeof view>, search = "") => {
    address = search;
    return text(renderToStaticMarkup(createElement(LeagueBoard, { view: built, today: TODAY })));
};

/** Every team of a league plays every other one once; the team with the lower number wins. */
function league(size: number): SofascoreMatch[] {
    const games: SofascoreMatch[] = [];
    for (let home = 1; home <= size; home++) for (let away = home + 1; away <= size; away++) games.push(game(home * 100 + away, "2026-10-01", home, away));
    return games;
}

describe("data of the league page", () => {
    it("shows as upcoming only matches from today on, with the forecast and its kick-off time", () => {
        const built = view([
            game(1, "2026-12-18", 1, 2),
            planned(2, "2026-08-31", 3, 1),
            planned(3, "2026-12-20", 1, 3, { time: "12:00" }),
            planned(4, "2026-12-20", 2, 3, { time: "18:30" }),
            planned(5, "2026-12-12", 2, 4, { status: "postponed" }),
        ], undefined, { "2026-12-20": [forecast(3, "HOME")] });

        expect(built.games.map(({ id, state, time, noteKey }) => [id, state, time, noteKey])).toEqual([
            [2, "noResult", null, null], [5, "noResult", null, "postponed"], [1, "finished", null, null],
            [3, "upcoming", "15:00", null], [4, "upcoming", "18:30", null],
        ]);
        expect(built.games[3].pick).toEqual({ outcome: "HOME", chance: 45, agreement: { count: 7, total: 8 }, drawByRule: false });
        expect(built.games[4].pick).toBeNull();
        // Reports are large, so only those of upcoming days are read.
        expect(built.loadReport.mock.calls).toEqual([["2026-12-20"]]);
    });

    it("divides the whole table into named zones", () => {
        const { table } = view(league(20));
        expect(table?.zones.map(({ labelKey, from }) => [t(labelKey), from])).toEqual([
            ["Liga Mistrzów", 1], ["Liga Europy UEFA", 6], ["Kwalifikacje Ligi Konferencji", 7], ["Środek tabeli", 8], ["Spadek", 18],
        ]);
        expect(view(league(20), "poland-1-liga").table?.zones).toEqual([]);
        // With eight teams the bottom three would also be in a European cup.
        expect(view(league(8)).table?.zones).toEqual([]);
    });

    it("names the zones of a full league phase", () => {
        const phase = league(36).map((match, index) => ({ ...match, date: "2026-09-16", round: index % 8 + 1 }));
        expect(view(phase, "uefa-champions-league").table?.zones.map(({ from }) => from)).toEqual([1, 9, 25]);
    });

    it("lists the teams of a World Cup group before their first match", () => {
        const teams = ["Mexico", "South Africa", "South Korea", "Czechia"];
        const names = (home: number, away: number) => ({ home_team: teams[home - 1], away_team: teams[away - 1] });
        const built = view([
            planned(1, "2026-12-20", 1, 2, names(1, 2)), planned(2, "2026-12-20", 3, 4, names(3, 4)),
            planned(3, "2026-12-21", 1, 3, { ...names(1, 3), round: 2 }),
            planned(4, "2026-12-20", 5, 6), planned(5, "2026-12-21", 6, 7, { round: 2 }),
        ], "fifa-world-cup");
        expect(built.groups.map(({ rows }) => rows.length)).toEqual([4, 3]);
        expect(built.groups[0].rows.every(({ played, points }) => played === 0 && points === 0)).toBe(true);
        expect(built.currentStage).toBe("league_stage_groups");
    });

    it("starts from all stages when nothing is left to play", () => {
        const cup = [game(1, "2026-04-04", 1, 2, { round: 27 }), game(2, "2026-05-16", 1, 3, { round: 29, home_score: 1, home_score_pen: 5, away_score_pen: 4 })];
        const built = view(cup, "england-fa-cup");
        expect(built).toMatchObject({ table: null, groups: [], currentStage: null });
        const page = render(built);
        expect(page).toContain("|sobota, 16 maja|Finał|");
        expect(page).toContain("|T1|1|:|1|T3|karne 5:4|");
        expect(page).toContain("|sobota, 4 kwietnia|Ćwierćfinały|");
        expect(page).not.toContain("Najbliższe");
    });
});

describe("league page", () => {
    it("shows the table, picks and results, and explains a draw picked by the rule", () => {
        const page = render(view([...league(20), planned(9001, "2026-12-20", 1, 2), planned(9002, "2026-12-20", 3, 4), planned(9003, "2026-08-31", 5, 6)],
            undefined, { "2026-12-20": [forecast(9001, "HOME"), { ...forecast(9002, "DRAW"), predictions: { consensus: {
                prediction: "DRAW", agreement: "8/8", confidence: 28, avg_probabilities: { HOME: 45, DRAW: 28, AWAY: 27 },
                decision_policy_applied: true,
            } } }] }));
        expect(page).toContain("|Tabela|Najbliższe|Wyniki|");
        expect(page).toContain("|1–5| Liga Mistrzów|6| Liga Europy UEFA|7| Kwalifikacje Ligi Konferencji|18–20| Spadek|");
        expect(page).toContain("|1|, Liga Mistrzów|T1|");
        expect(page).toContain("|Jutro, 20 grudnia|15:00|T1|T2|Typ: wygra T1|45,0%|7 z 8 modeli|");
        expect(page).toContain("|T3|T4|Typ: remis, choć inny wynik ma większą szansę|28,0%|8 z 8 modeli|");
        expect(page).toContain("|Bez wyniku|poniedziałek, 31 sierpnia|T5|–|T6|brak wyniku w danych|");
        expect(page).not.toContain("Tabela liczy mecze");
    });

    it("says how many matches the teams have when the numbers differ", () => {
        expect(render(view(league(20).slice(1)))).toContain("Tabela liczy mecze zapisane w aplikacji, od 18 do 19 na drużynę.");
    });

    it("names the picked result also when its chance is not known", () => {
        const page = render(view([game(1, "2026-10-01", 1, 2), planned(2, "2026-12-20", 1, 2)], undefined, {
            "2026-12-20": [{ ...forecast(2, "AWAY"), predictions: { consensus: { prediction: "AWAY" } } }],
        }));
        expect(page).toContain("|T1|T2|Typ: wygra T2|");
        expect(page).not.toContain("%");
    });

    it("filters by a team and by a stage at the same time", () => {
        const cup = view([
            game(1, "2026-04-04", 1, 2, { round: 27 }), game(2, "2026-04-04", 3, 4, { round: 27 }), game(3, "2026-05-16", 1, 3, { round: 29 }),
        ], "england-fa-cup");
        const [quarter, final] = cup.stages.map(({ key }) => key);
        expect(render(cup, `team=1&stage=${quarter}`)).toContain("|4 kwi|T1|2|:|1|T2|");
        expect(render(cup, `team=1&stage=${quarter}`)).not.toContain("T4");
        const nothing = render(cup, `team=2&stage=${final}`);
        expect(nothing).toContain("|T2 nie ma meczów w tym etapie.|Wszystkie etapy|");
        // The last stage leads only back.
        expect(nothing).toContain("|‹ |Ćwierćfinały|T2 nie ma");
        expect(render(cup)).not.toContain("‹");
    });

    it("shows all matches of a chosen team until the visitor picks a stage", () => {
        const cup = view([game(1, "2026-10-04", 1, 2, { round: 5 }), planned(2, "2026-12-20", 3, 4, { round: 27 })], "england-fa-cup");
        expect(cup.currentStage).not.toBeNull();
        expect(render(cup)).not.toContain("|T1|");
        expect(render(cup, "team=1")).toContain("|4 paź|T1|2|:|1|T2|");
    });

    it("draws the line of a team as long as its share of the leader's points", () => {
        address = "";
        const html = renderToStaticMarkup(createElement(LeagueBoard, { view: view(league(20)), today: TODAY }));
        const shares = Array.from(html.matchAll(/--share:([\d.]+)/g), (match) => Number(match[1]));
        expect(shares).toHaveLength(20);
        expect([shares[0], shares[10], shares[19]]).toEqual([1, 27 / 57, 0]);
    });

    it("has a text for a competition without matches", () => {
        expect(render(view([], "germany-supercup"))).toBe("|Nie mamy jeszcze meczów tych rozgrywek.|");
    });
});

describe("address of the league page", () => {
    const cup = view([game(1, "2026-04-04", 1, 2, { round: 27 }), game(2, "2026-05-16", 1, 3, { round: 29 })], "england-fa-cup");
    const stage = cup.stages[1].key;
    const read = (search: string) => readLeagueState(new URLSearchParams(search), cup);

    it("keeps what the visitor has set and does not touch the season", () => {
        const search = leagueSearch({ tab: "results", team: 3, stage, map: true, full: true, limits: { finished: 16 } }, "season=FA+Cup+25%2F26&team=1");
        expect(new URLSearchParams(search).get("season")).toBe("FA Cup 25/26");
        expect(read(search)).toEqual({ tab: "results", team: 3, stage, map: true, full: true, limits: { finished: 16 } });
        expect(leagueSearch(read(""), search)).toBe("season=FA+Cup+25%2F26");
    });

    it("ignores what this season does not have", () => {
        const nothing = { tab: null, team: null, stage: null, map: false, full: false, limits: {} };
        expect(read("tab=news&team=99&stage=semi&finished=-4&upcoming=many")).toEqual(nothing);
        expect(read("team=")).toEqual(nothing);
        expect(read("stage=all").stage).toBe("all");
    });

    it("opens another season with the same team and view", () => {
        expect(searchOfSeason("FA Cup 24/25", `season=FA+Cup+25%2F26&team=1&stage=${stage}&map=1&finished=16`)).toBe("season=FA+Cup+24%2F25&team=1&map=1");
    });
});

describe("texts of the league page", () => {
    it("starts a list with whole days and does not hide one or two matches", () => {
        const days = (...sizes: number[]) => sizes.flatMap((size, day) => Array.from({ length: size }, () => ({ day: `2026-12-${20 + day}` }) as LeagueGame));
        expect(firstDays(days(4, 2, 5), 3)).toHaveLength(4);
        expect(firstDays(days(1, 6, 5), 3)).toHaveLength(7);
        expect(firstDays(days(4, 2), 3)).toHaveLength(6);
        expect(firstDays(days(40, 5), 3)).toHaveLength(18);
        expect(firstDays([], 3)).toEqual([]);
    });

    it("says which places a zone covers", () => {
        const zones = [{ labelKey: "zone_champions_league", from: 1 }, { labelKey: "league_zone_middle", from: 5 }, { labelKey: "zone_relegation", from: 18 }];
        expect(zoneRanges(zones, 20).map(({ from, to, tone }) => [from, to, tone])).toEqual([[1, 4, "top"], [5, 17, null], [18, 20, "down"]]);
    });

    it("puts teams with equal points on one level", () => {
        const rows = [25, 25, 24, 21].map((points, index) => ({ teamId: index, points }) as StandingRow);
        expect(pointLevels(rows).map(({ points, gap, rows: teams }) => [points, gap, teams.length])).toEqual([[25, null, 2], [24, 1, 1], [21, 3, 1]]);
    });

    it("shortens the names of seasons", () => {
        expect(["Premier League 26/27", "EURO 2024", "World Cup Qualification, UEFA 2026", "2013", "Clausura"].map(shortSeason))
            .toEqual(["26/27", "2024", "2026", "2013", "Clausura"]);
    });

    it("explains empty places of the bracket", () => {
        expect(["2A", "G1", "3A/3B/3F", "W73", "L101", "TBD", "Winner Match 5", "Polska"].map((name) => teamLabel(name, t))).toEqual([
            "2. z grupy A", "1. z grupy G", "3. z jednej z grup A, B, F", "Zwycięzca meczu 73", "Przegrany meczu 101", "Do ustalenia", "Winner Match 5", "Polska",
        ]);
    });

    it("names days near today and adds the year only when it differs", () => {
        expect(["2026-12-18", "2026-12-19", "2026-12-20", "2026-12-26", "2025-05-24"].map((day) => dayLabel(day, TODAY, "pl", t))).toEqual([
            "Wczoraj, 18 grudnia", "Dzisiaj, 19 grudnia", "Jutro, 20 grudnia", "sobota, 26 grudnia", "sobota, 24 maja 2025",
        ]);
        expect(dayLabel("2026-12-20", TODAY, "en", getTranslations("en"))).toBe("Tomorrow, 20 December");
    });

    it("has every text of the page in both languages", () => {
        const keys = Object.keys(translations.pl).filter((key) => key.startsWith("league_"));
        expect(keys.length).toBeGreaterThan(40);
        expect(keys).toEqual(Object.keys(translations.en).filter((key) => key.startsWith("league_")));
    });
});

describe("letters of World Cup groups", () => {
    const heads = ["Qatar", "England", "Argentina", "France", "Spain", "Belgium", "Brazil", "Portugal"];
    const groups = (names: string[]) => {
        const matches = names.flatMap((name, index) => [1, 2].map((rival) => game(index * 10 + rival, `2022-11-${30 - index}`, index * 10 + 1, index * 10 + 1 + rival, { home_team: name })));
        return detectTournamentGroups(matches, new Set(matches.map(({ event_id }) => event_id)));
    };

    it("follow the draw and not the dates of the first matches", () => {
        const lettered = withWorldCupLetters(groups(heads));
        expect(lettered?.map(({ letter, teamIds, teamNames }) => [letter, teamIds.map((id) => teamNames.get(id)).find((name) => heads.includes(name ?? ""))]))
            .toEqual(heads.map((name, index) => ["ABCDEFGH"[index], name]));
    });

    it("are not guessed when a group cannot be recognised", () => {
        expect(withWorldCupLetters(groups([...heads.slice(0, 7), "Unknown"]))).toBeNull();
        expect(withWorldCupLetters(groups(heads.slice(0, 7)))).toBeNull();
        expect(withWorldCupLetters([])).toBeNull();
    });
});
