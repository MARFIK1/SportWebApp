import { NextResponse } from "next/server";
import { buildSearchData, type SearchPlayer, type SearchTeam } from "@/app/util/data/dataService";
import { searchNames } from "@/app/util/i18n/nationalTeams";
import { getAllCompetitions } from "@/app/util/league/leagueRegistry";
import { findByName, searchText } from "@/app/util/searchMatch";

const MAX_QUERY_LENGTH = 80;
const RESULT_LIMIT = 30;

/** The lists have up to 30 items, the totals count all that match. */
export interface SearchResponse {
    teams: SearchTeam[];
    players: SearchPlayer[];
    totals: { teams: number; players: number };
}

const answer = (response: SearchResponse) => NextResponse.json(response, {
    headers: { "Cache-Control": "public, max-age=60, s-maxage=3600, stale-while-revalidate=86400" },
});

export async function GET(request: Request) {
    const url = new URL(request.url);
    const q = searchText((url.searchParams.get("q") || "").slice(0, MAX_QUERY_LENGTH));
    if (q.length < 2) return answer({ teams: [], players: [], totals: { teams: 0, players: 0 } });

    const data = buildSearchData(getAllCompetitions());
    const teams = findByName(data.teams, ({ name }) => searchNames(name), q, RESULT_LIMIT);
    const players = findByName(data.players, ({ name }) => [name], q, RESULT_LIMIT);
    return answer({ teams: teams.found, players: players.found, totals: { teams: teams.total, players: players.total } });
}
