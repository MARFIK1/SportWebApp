import fs from "fs";
import os from "os";
import path from "path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { SearchResponse } from "@/app/api/search/route";
import SearchResults, { searchRows, teamPlace, type Results, type SearchGroup } from "@/app/components/common/SearchResults";
import { NATIONAL_TEAMS_PL, searchNames } from "@/app/util/i18n/nationalTeams";
import { getTranslations } from "@/app/util/i18n/translations";
import { getCompetitionBySlug } from "@/app/util/league/leagueRegistry";
import { findByName, searchText, splitByMatch } from "@/app/util/searchMatch";

jest.mock("@/app/components/common/LanguageProvider", () => ({
    useLanguage: () => ({ locale: "pl", t: jest.requireActual("@/app/util/i18n/translations").getTranslations("pl") }),
}));

const pl = getTranslations("pl");
const savedDir = process.env.SOFASCORE_DATA_DIR;
let tmp: string;
let search: (query: string) => Promise<SearchResponse>;

/** Every team plays with the next one on the list. */
function save(competition: string, date: string, teams: [number, string][], players: [number, string, string][] = []) {
    const base = path.join(tmp, competition);
    const matches = teams.map(([home_team_id, home_team], index) => {
        const [away_team_id, away_team] = teams[(index + 1) % teams.length];
        return { event_id: home_team_id * 1000 + index, date, season: "26/27", status: "finished", home_team_id, home_team, away_team_id, away_team };
    });
    fs.mkdirSync(path.join(base, "raw"), { recursive: true });
    fs.writeFileSync(path.join(base, "raw", "all_seasons.json"), JSON.stringify({ matches }));
    const squads: Record<string, unknown[]> = {};
    for (const [id, name, team] of players) (squads[team] ??= []).push({ id, name, team, position: "F" });
    fs.writeFileSync(path.join(base, "players.json"), JSON.stringify({ teams: squads }));
}

beforeAll(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "search-"));
    save("league/poland/ekstraklasa", "2026-10-10", [[1, "Śląsk Wrocław"], [2, "Odra Opole"], [3, "Korona Kielce"]],
        [[11, "Jan Łęcki", "Odra Opole"], [12, "Leo Kowal", "Odra Opole"]]);
    save("league/poland/1_liga", "2025-05-10", [[1, "Śląsk Wrocław"], [6, "Polonia Warszawa"], [7, "Stal Mielec"]]);
    save("cups/poland/puchar_polski", "2026-09-01", [[2, "Odra Opole"], [7, "Stal Mielec"], [8, "Kotwica Kołobrzeg"]], [[14, "Adam Lis", "Kotwica Kołobrzeg"]]);
    save("european/champions_league", "2026-11-04", [[4, "Bodø/Glimt"], [5, "Kotor"]]);
    save("international/world_cup", "2026-06-20", [[100, "Poland"], [101, "Italy"], [102, "Côte d'Ivoire"], [103, "USA"], [104, "W73"], [105, "2A"]],
        [[13, "Marco Bianchi", "Italy"], [11, "Jan Łęcki", "Poland"]]);
    save("international/nations_league", "2026-11-15", [[100, "Poland"], [106, "Norway"], [107, "Netherlands"], [108, "Northern Ireland"], [109, "Ireland"]]);
    process.env.SOFASCORE_DATA_DIR = tmp;
    jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { GET } = require("@/app/api/search/route") as typeof import("@/app/api/search/route");
        search = async (query) => (await GET(new Request(`http://localhost/api/search?q=${encodeURIComponent(query)}`))).json();
    });
});

afterAll(() => {
    if (savedDir === undefined) delete process.env.SOFASCORE_DATA_DIR;
    else process.env.SOFASCORE_DATA_DIR = savedDir;
    fs.rmSync(tmp, { recursive: true, force: true });
});

const teams = async (query: string) => (await search(query)).teams.map(({ name }) => name);

describe("search", () => {
    it("finds national teams by their Polish and English names", async () => {
        expect(await Promise.all(["Polska", "poland", "norw", "Włochy", "wlochy", "ivory coast", "Wybrzeze Kosci", "Holandia", "Niderlandy", "stany zj"].map(teams))).toEqual([
            ["Poland"], ["Poland"], ["Norway"], ["Italy"], ["Italy"], ["Côte d'Ivoire"], ["Côte d'Ivoire"], ["Netherlands"], ["Netherlands"], ["USA"],
        ]);
    });

    it("lists a team once and puts names that start with the query first", async () => {
        expect(await teams("pol")).toEqual(["Poland", "Polonia Warszawa", "Northern Ireland", "Odra Opole"]);
        expect(await teams("irlandia")).toEqual(["Ireland", "Northern Ireland"]);
    });

    it("finds a national team by the start of a word, because only one of its names is on the page", async () => {
        expect(await Promise.all(["olska", "therl", "ulster"].map(teams))).toEqual([[], [], []]);
        expect(await teams("rlan")).toEqual([]);
        expect(await teams("pole")).toEqual(["Odra Opole"]);
    });

    it("finds clubs that play only in cups, after the clubs of the leagues", async () => {
        expect(await teams("bodo")).toEqual(["Bodø/Glimt"]);
        expect(await teams("ko")).toEqual(["Korona Kielce", "Kotor", "Kotwica Kołobrzeg", "Côte d'Ivoire"]);
    });

    it("says where a team plays now", async () => {
        const place = async (query: string) => teamPlace((await search(query)).teams[0].competition, pl);
        // Śląsk was in a lower league a year earlier, Stal is seen now only in the cup.
        expect(await Promise.all(["slask", "odra", "polonia", "stal", "bodo", "polska"].map(place))).toEqual([
            "Ekstraklasa, Polska", "Ekstraklasa, Polska", "I Liga, Polska", "Puchar Polski", "Liga Mistrzów", "Reprezentacja",
        ]);
        const names = ["usa-mls", "saudi-arabia-saudi-pro-league", "austria-bundesliga"].map((slug) => teamPlace(getCompetitionBySlug(slug)!, pl));
        expect(names).toEqual(["MLS, USA", "Pro League, Arabia Saudyjska", "Bundesliga, Austria"]);
    });

    it("leaves out empty places of the bracket", async () => {
        expect(await Promise.all(["w73", "2a", "xyz"].map(teams))).toEqual([[], [], []]);
    });

    it("finds players of leagues, cups and national teams, with the club first", async () => {
        const players = async (query: string) => (await search(query)).players;
        expect(await players("lecki")).toEqual([{ id: 11, name: "Jan Łęcki", team: "Odra Opole" }]);
        expect(await players("bianchi")).toEqual([{ id: 13, name: "Marco Bianchi", team: "Italy" }]);
        expect(await players("lis")).toEqual([{ id: 14, name: "Adam Lis", team: "Kotwica Kołobrzeg" }]);
        expect((await players("le")).map(({ name }) => name)).toEqual(["Leo Kowal", "Jan Łęcki"]);
    });

    it("returns nothing for a query without two letters", async () => {
        const nothing = { teams: [], players: [], totals: { teams: 0, players: 0 } };
        expect(await Promise.all(["", "p", "p.", "'"].map(search))).toEqual(Array(4).fill(nothing));
    });
});

describe("list of results", () => {
    const { slug, name, country, compType } = getCompetitionBySlug("england-league-two")!;
    const results = (teamCount: number, playerCount: number, total = teamCount): Results => ({
        query: "wal",
        teams: Array.from({ length: teamCount }, (_, id) => ({ id: id + 1, name: `Walsall ${id + 1}`, competition: { slug, name, country, compType } })),
        players: Array.from({ length: playerCount }, (_, id) => ({ id: id + 1, name: `Kyle Walker ${id + 1}`, team: "Wales" })),
        totals: { teams: total, players: playerCount },
    });
    const lines = (list: Results, open: SearchGroup[] = []) => searchRows(list, open).map(({ group, href }) => href ?? `more ${group}`);
    const html = (list: Results, open: SearchGroup[] = [], focused = -1) => renderToStaticMarkup(createElement(SearchResults, {
        results: list, rows: searchRows(list, open), focused, listId: "list", onOpen: () => undefined, onMore: () => undefined,
    }));
    const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

    it("shows five lines of a group and opens the rest", () => {
        expect(lines(results(7, 1))).toEqual(["/team/1", "/team/2", "/team/3", "/team/4", "/team/5", "more teams", "/player/1"]);
        expect(lines(results(7, 1), ["teams"])).toHaveLength(8);
        expect(lines(results(6, 0))).toEqual(["/team/1", "/team/2", "/team/3", "/team/4", "/team/5", "/team/6"]);
    });

    it("writes the matching letters, the place and the number of results", () => {
        expect(text(html(results(1, 1)))).toBe("Drużyny 1 Wal sall 1 League Two, Anglia Gracze 1 KW Kyle Wal ker 1 Walia");
        expect(text(html(results(7, 0)))).toContain("Wal sall 5 League Two, Anglia Pokaż więcej drużyn");
        expect(text(html(results(30, 0, 112), ["teams"]))).toContain("Widać 30 z 112. Wpisz więcej liter, żeby zawęzić listę.");
        expect(text(html(results(30, 0, 112)))).not.toContain("Widać");
    });

    it("marks one line for the arrow keys", () => {
        const options = [...html(results(7, 1), [], 5).matchAll(/id="list-option-(\d+)" role="option" aria-selected="(\w+)"/g)];
        expect(options.map(([, index, selected]) => [index, selected])).toEqual(Array.from({ length: 7 }, (_, index) => [String(index), String(index === 5)]));
    });
});

describe("names in the search", () => {
    it("finds every national team by each of its names", () => {
        const all = Object.keys(NATIONAL_TEAMS_PL);
        const lost = all.flatMap((team) => searchNames(team).map((name) => [team, name]))
            .filter(([team, name]) => !findByName(all, searchNames, name, all.length).found.includes(team));
        expect(lost).toEqual([]);
        expect(searchNames("Czechia")).toEqual(["Czech Republic", "Czechia", "Czechy"]);
        expect(searchNames("Arsenal")).toEqual(["Arsenal"]);
    });

    it("compares text without accents and punctuation", () => {
        expect(["Śląsk Wrocław", "Bodø/Glimt", "Beşiktaş", "Kasımpaşa", "İstanbul", "Brighton & Hove Albion", "Côte d’Ivoire", "1. FC Köln"].map(searchText)).toEqual([
            "slask wroclaw", "bodo glimt", "besiktas", "kasimpasa", "istanbul", "brighton and hove albion", "cote divoire", "1 fc koln",
        ]);
    });

    it("marks the part of a name that matches", () => {
        expect([["Włochy", "wlo"], ["Bodø/Glimt", "bodo g"], ["Odra Opole", "OPOLE"], ["Brighton & Hove Albion", "brighton and h"], ["N'Golo Kanté", "ngolo"], ["Weißer", "eis"], ["Alan Lane", "lan"]]
            .map(([name, query]) => splitByMatch(name, query))).toEqual([
            ["", "Wło", "chy"], ["", "Bodø/G", "limt"], ["Odra ", "Opole", ""], ["", "Brighton & H", "ove Albion"], ["", "N'Golo", " Kanté"], ["W", "ei", "ßer"], ["Alan ", "Lan", "e"],
        ]);
        expect(findByName(["Brighton & Hove Albion", "Bosnia & Herzegovina", "Angers"], (name) => [name], "an", 5).found).toEqual(["Angers"]);
        expect([splitByMatch("Germany", "niemcy"), splitByMatch("Germany", ".")]).toEqual([["Germany", "", ""], ["Germany", "", ""]]);
    });
});
