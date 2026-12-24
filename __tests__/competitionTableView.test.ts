import { resolveCompetitionSections } from "@/app/util/league/competitionTableView";
import type { SofascoreMatch } from "@/types/sofascore";

let nextId = 1;
beforeEach(() => { nextId = 1; });

function match(date: string, round: number, home: number, away: number, overrides: Partial<SofascoreMatch> = {}): SofascoreMatch {
    return {
        event_id: nextId++, date, round, season: "",
        home_team_id: home, home_team: `T${home}`, away_team_id: away, away_team: `T${away}`,
        home_score: 1, away_score: 0, home_score_ht: 0, away_score_ht: 0, status: "finished",
        ...overrides,
    } as SofascoreMatch;
}

/** Every team plays the two others. */
const triangle = (date: string, first: number) => [
    match(date, 1, first, first + 1), match(date, 2, first + 1, first + 2), match(date, 3, first + 2, first),
];
const stageKeys = (matches: SofascoreMatch[], slug: string, compType: "league" | "cups" | "european" | "international") =>
    resolveCompetitionSections(matches, { slug, compType }).stages.map(({ labelKey, round, matches: games }) => [labelKey, round, games.length]);

describe("parts of a competition", () => {
    it("keeps an incomplete league season in one table without stages", () => {
        const season = [...triangle("2026-07-18", 1), ...triangle("2026-07-18", 4)];
        const sections = resolveCompetitionSections(season, { slug: "poland-ekstraklasa", compType: "league" });

        expect(sections).toEqual({ tableMatches: season, groups: null, groupLettersKnown: false, stages: [] });
    });

    it("separates the league phase of a UEFA cup from qualifying rounds with the same numbers", () => {
        const phase = [match("2026-09-16", 1, 1, 2), match("2026-10-20", 3, 2, 3), match("2027-01-28", 8, 3, 1, { status: "notstarted" })];
        const season = [
            match("2026-07-07", 1, 10, 11), match("2026-07-21", 2, 10, 12), match("2026-08-18", 636, 10, 13), match("2026-08-26", 636, 13, 10),
            ...phase,
            match("2027-02-17", 700, 4, 5), match("2027-03-10", 5, 1, 4), match("2027-04-07", 27, 1, 2), match("2027-05-29", 29, 1, 3),
        ];
        const sections = resolveCompetitionSections(season, { slug: "uefa-champions-league", compType: "european" });

        expect(sections.tableMatches).toEqual(phase);
        expect(sections.groups).toBeNull();
        expect(stageKeys(season, "uefa-champions-league", "european")).toEqual([
            ["league_stage_qualifying", 1, 1], ["league_stage_qualifying", 2, 1], ["league_stage_qualifying_playoff", undefined, 2],
            ["league_stage_league_phase", undefined, 3], ["league_stage_knockout_playoff", undefined, 1],
            ["round_of_16", undefined, 1], ["quarter_finals", undefined, 1], ["final", undefined, 1],
        ]);
    });

    it("shows groups without letters for UEFA cups before the season 2024/25", () => {
        const season = [match("2023-06-27", 636, 20, 21), match("2023-07-11", 1, 20, 22), ...triangle("2023-09-19", 1), ...triangle("2023-09-20", 4)];
        const sections = resolveCompetitionSections(season, { slug: "uefa-champions-league", compType: "european" });

        expect(sections.tableMatches).toBeNull();
        expect(sections.groups?.map(({ teamIds }) => teamIds)).toEqual([[1, 2, 3], [4, 5, 6]]);
        expect(sections.groupLettersKnown).toBe(false);
        expect(sections.stages.map(({ labelKey }) => labelKey)).toEqual(["league_stage_preliminary", "league_stage_qualifying", "league_stage_groups"]);
    });

    it("never makes groups out of the early rounds of a domestic cup", () => {
        const early = Array.from({ length: 20 }, (_, index) => match("2025-11-01", 5, index + 1, 50 + index));
        const season = [...triangle("2025-10-01", 1), ...early, match("2026-04-04", 27, 1, 2), match("2026-05-16", 29, 1, 3)];
        const sections = resolveCompetitionSections(season, { slug: "england-fa-cup", compType: "cups" });

        expect(sections.tableMatches).toBeNull();
        expect(sections.groups).toBeNull();
        // Twenty matches cannot be the round of 16, although the number of the round is the same.
        expect(stageKeys(season, "england-fa-cup", "cups").slice(3)).toEqual([
            ["league_stage_round", 5, 20], ["quarter_finals", undefined, 1], ["final", undefined, 1],
        ]);
    });

    it("does not mix the round of 16 of a final tournament with its groups", () => {
        const season = [...triangle("2024-06-14", 1), ...triangle("2024-06-15", 4), match("2024-06-29", 5, 1, 4)];
        const sections = resolveCompetitionSections(season, { slug: "uefa-euro", compType: "international" });

        expect(sections.groups).toHaveLength(2);
        expect(stageKeys(season, "uefa-euro", "international")).toEqual([["league_stage_groups", undefined, 6], ["round_of_16", undefined, 1]]);
    });

    it("keeps later group rounds of qualifiers in the groups", () => {
        const season = [...triangle("2025-03-20", 1), ...triangle("2025-03-21", 4), match("2025-06-06", 4, 1, 2), match("2025-11-15", 10, 5, 4), match("2026-03-26", 28, 1, 5)];
        const sections = resolveCompetitionSections(season, { slug: "fifa-world-cup-qualifiers-europe", compType: "international" });

        expect(sections.groups?.map(({ matches }) => matches.length)).toEqual([4, 4]);
        expect(sections.stages.map(({ labelKey }) => labelKey)).toEqual(["league_stage_groups", "playoffs"]);
    });

    it("copes with a season without matches", () => {
        for (const [slug, compType] of [["fifa-world-cup", "international"], ["uefa-europa-league", "european"], ["england-fa-cup", "cups"]] as const) {
            expect(resolveCompetitionSections([], { slug, compType })).toEqual({ tableMatches: null, groups: null, groupLettersKnown: false, stages: [] });
        }
    });
});
