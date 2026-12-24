import type { LeagueGame, LeagueView } from "./leagueView";

export type Tab = "table" | "upcoming" | "results";
export type GameList = LeagueGame["state"];

/** What the visitor has set on the page. It is kept in the address, so going back from a match brings it back. */
export interface LeagueState {
    /** Null until the visitor opens a tab; only narrow screens have tabs. */
    tab: Tab | null;
    team: number | null;
    /** Null until the visitor picks a stage, ALL_STAGES when they want every one. */
    stage: string | null;
    map: boolean;
    full: boolean;
    /** How many matches a list shows after the visitor asked for more. */
    limits: Partial<Record<GameList, number>>;
}

export const ALL_STAGES = "all";

const TABS: Tab[] = ["table", "upcoming", "results"];
const LISTS: GameList[] = ["upcoming", "finished", "noResult"];
const FIELDS = ["tab", "team", "stage", "map", "full", ...LISTS];

/** Leaves out what does not exist in this season, such as a team that did not play in it. */
export function readLeagueState(params: Pick<URLSearchParams, "get" | "has">, { games, stages }: Pick<LeagueView, "games" | "stages">): LeagueState {
    const team = Number(params.get("team"));
    const stage = params.get("stage");
    return {
        tab: TABS.find((tab) => tab === params.get("tab")) ?? null,
        team: games.some(({ home, away }) => home.id === team || away.id === team) ? team : null,
        stage: stage === ALL_STAGES || stages.some(({ key }) => key === stage) ? stage : null,
        map: params.has("map"),
        full: params.has("full"),
        limits: Object.fromEntries(LISTS.map((list) => [list, Number(params.get(list))]).filter(([, limit]) => Number(limit) > 0)),
    };
}

/** Other parts of the address, such as the season, stay as they are. */
export function leagueSearch(state: LeagueState, search: string): string {
    const params = new URLSearchParams(search);
    FIELDS.forEach((field) => params.delete(field));
    if (state.tab) params.set("tab", state.tab);
    if (state.team !== null) params.set("team", String(state.team));
    if (state.stage) params.set("stage", state.stage);
    if (state.map) params.set("map", "1");
    if (state.full) params.set("full", "1");
    for (const [list, limit] of Object.entries(state.limits)) if (limit) params.set(list, String(limit));
    return params.toString();
}

/** The next season opens with the same team and view, but with its own stages and lists. */
export function searchOfSeason(season: string, search: string): string {
    const params = new URLSearchParams(search);
    ["stage", ...LISTS].forEach((field) => params.delete(field));
    params.set("season", season);
    return params.toString();
}
