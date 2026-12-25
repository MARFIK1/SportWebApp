import { zoneRanges, type ZoneRange } from "@/app/league/[slug]/leagueDisplay";
import { buildTables, toGame, type LeagueGame } from "@/app/league/[slug]/leagueView";
import type { FormResult } from "@/app/match/[id]/leagueForm";
import { formationRows, lineupSurname, positionGroup, type PositionGroup } from "@/app/match/[id]/lineupLayout";
import { toBoardRow } from "@/app/predictions/predictionBoard";
import type { PlayerInfo, StandingRow } from "@/app/util/data/dataService";
import { deduplicateMatchesByEventId } from "@/app/util/data/matchDeduplication";
import { resolveCompetitionSections } from "@/app/util/league/competitionTableView";
import type { Competition } from "@/app/util/league/leagueRegistry";
import { resolveSeasonSelection } from "@/app/util/league/seasonResolver";
import type { MatchEventSnapshot } from "@/types/matchEvents";
import type { MatchLineupPlayer, MatchLineupSide, MatchLineupSnapshot } from "@/types/matchLineups";
import type { MatchResult, PredictionMatch, PredictionReport } from "@/types/predictions";
import type { SofascoreMatch } from "@/types/sofascore";

type CompetitionLabel = Pick<Competition, "slug" | "name">;

export interface TeamGame extends Omit<LeagueGame, "stage" | "number"> {
    competition: CompetitionLabel;
    result: FormResult | null;
    /** The pick saved before a finished match. */
    judged: { outcome: MatchResult; correct: boolean } | null;
}

export interface TeamCompetition {
    competition: CompetitionLabel;
    season: string;
    /** Undefined when all teams share one table, null when the data does not say which letter the group has. */
    group: string | null | undefined;
    row: StandingRow;
}

export interface TeamPlayer {
    /** Null when the player has no page. */
    id: number | null;
    name: string;
    surname: string;
    number: string | null;
    position: PositionGroup;
    captain: boolean;
    rating: number | null;
}

export interface TeamLineup {
    game: TeamGame;
    formation: string | null;
    /** From the goalkeeper to the attack, every row from the right side of the pitch to the left. */
    rows: TeamPlayer[][];
    cameOn: TeamPlayer[];
}

export interface PlayerGames {
    player: TeamPlayer;
    /** One entry for each lineup; null when the player did not play. */
    games: ({ started: boolean; rating: number | null } | null)[];
    average: number | null;
}

export interface TeamView {
    id: number;
    name: string;
    /** The most important one first. */
    competitions: TeamCompetition[];
    /** The table of the first competition. */
    table: { rows: StandingRow[]; zones: ZoneRange[] } | null;
    next: { game: TeamGame; probabilities: Record<MatchResult, number | null> | null } | null;
    /** From the newest, like the matches without a result. */
    results: TeamGame[];
    noResult: TeamGame[];
    /** From the oldest. */
    lineups: TeamLineup[];
    players: PlayerGames[];
    /** Players from the bench who did not play in any of these matches. */
    unused: TeamPlayer[];
    /** The rest of the squad. Without lineups it is the whole squad. */
    squad: TeamPlayer[];
}

export interface TeamSeasons {
    competition: Competition;
    matches: SofascoreMatch[];
}

const MOST_RESULTS = 20;
const MOST_LINEUPS = 5;
/** A tournament that ended over a year ago says nothing about the team today. */
const CURRENT_DAYS = 365;

/** A match with the competition it was played in. */
export interface SeasonMatch {
    match: SofascoreMatch;
    competition: Competition;
}

type LoadReport = (day: string) => PredictionReport | null;

export const plays = (teamId: number) => (match: SofascoreMatch) => match.home_team_id === teamId || match.away_team_id === teamId;

/** The matches that pass the filter, from the newest. */
export function matchesFromNewest(seasons: TeamSeasons[], filter: (match: SofascoreMatch) => boolean): SeasonMatch[] {
    return seasons.flatMap(({ competition, matches }) =>
        deduplicateMatchesByEventId(matches.filter(filter)).map((match) => ({ match, competition })))
        .sort((a, b) => b.match.date.localeCompare(a.match.date));
}

function daysBefore(day: string, days: number): string {
    return new Date(Date.parse(`${day}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
}

/** Only seasons that are still the newest ones, so a relegated team does not keep the table of its old league. */
function currentTables(teamId: number, seasons: TeamSeasons[], today: string) {
    return seasons.flatMap(({ competition, matches: allMatches }) => {
        const { selectedSeason: season, matches } = resolveSeasonSelection(allMatches);
        const last = matches.filter(plays(teamId)).map(({ date }) => date).sort().at(-1);
        if (!last || last.slice(0, 10) < daysBefore(today, CURRENT_DAYS)) return [];
        const { table, groups } = buildTables(resolveCompetitionSections(matches, competition), competition, season);
        const options = [
            ...(table ? [{ rows: table.rows, zones: zoneRanges(table.zones, table.rows.length), group: undefined }] : []),
            ...groups.map(({ rows, letter }) => ({ rows, zones: [], group: letter })),
        ];
        return options.flatMap(({ rows, zones, group }) => {
            const row = rows.find((candidate) => candidate.teamId === teamId);
            return row ? [{ competition, season, last, rows, zones, group, row }] : [];
        }).slice(0, 1);
    }).sort((a, b) => Number(b.competition.compType === "league") - Number(a.competition.compType === "league") || b.last.localeCompare(a.last));
}

function resultOf({ score, penalties, home }: Pick<LeagueGame, "score" | "penalties" | "home">, teamId: number): FormResult | null {
    if (!score) return null;
    const margin = (score.home - score.away || (penalties ? penalties.home - penalties.away : 0)) * (home.id === teamId ? 1 : -1);
    return margin > 0 ? "W" : margin < 0 ? "L" : "D";
}

/** A match from the side of one team. */
export function toTeamGame({ match, competition: { slug, name } }: SeasonMatch, teamId: number, today: string, report?: PredictionMatch): TeamGame {
    const game = toGame(match, today, report);
    return { ...game, competition: { slug, name }, result: resultOf(game, teamId), judged: null };
}

const reportOf = ({ event_id, date }: SofascoreMatch, loadReport: LoadReport) =>
    loadReport(date.slice(0, 10))?.matches.find((match) => match.event_id === event_id);

/** The nearest match from today on, with its forecast. */
export function nextGame(matches: SeasonMatch[], teamId: number, today: string, loadReport: LoadReport): TeamView["next"] {
    const next = matches.findLast((item) => toTeamGame(item, teamId, today).state === "upcoming");
    if (!next) return null;
    const report = reportOf(next.match, loadReport);
    return { game: toTeamGame(next, teamId, today, report), probabilities: report ? toBoardRow(report).probabilities : null };
}

/** Only a pick saved before the match counts, like in the accuracy of the models. */
function judgedPick(report: PredictionMatch | undefined): TeamGame["judged"] {
    const row = report && toBoardRow(report);
    return row?.pick && row.settled && !row.unconfirmed ? { outcome: row.pick, correct: row.settled === "correct" } : null;
}

function toPlayer(player: MatchLineupPlayer | PlayerInfo): TeamPlayer {
    const { captain = false, rating = null } = player as MatchLineupPlayer;
    return {
        id: Number.isInteger(player.id) && (player.id ?? 0) > 0 ? player.id as number : null,
        name: player.name,
        surname: lineupSurname(player),
        number: player.jersey_number || null,
        position: positionGroup(player),
        captain,
        rating,
    };
}

function toLineup(game: TeamGame, side: MatchLineupSide, events: MatchEventSnapshot | null): TeamLineup & { bench: TeamPlayer[] } {
    const entered = new Set(events?.events.filter(({ type }) => type === "substitution").map(({ player_in }) => player_in?.id));
    // A player who came on for the last minutes often has no rating.
    const [cameOn, bench] = [true, false].map((played) => side.substitutes
        .filter(({ id, rating }) => (rating != null || (id != null && entered.has(id))) === played).map(toPlayer));
    return {
        game, formation: side.formation || null, cameOn, bench,
        rows: formationRows(side.starters, side.formation).map((row) => row.map(toPlayer)),
    };
}

const playerKey = ({ id, name }: TeamPlayer) => id ?? name;

/** Counted in tenths, so that 7.35 is always rounded up. */
export function averageRating(ratings: (number | null | undefined)[]): number | null {
    const tenths = ratings.flatMap((rating) => rating != null ? [Math.round(rating * 10)] : []);
    return tenths.length > 0 ? Math.floor(tenths.reduce((sum, rating) => sum + rating, 0) / tenths.length + .5) / 10 : null;
}

function playersOf(lineups: TeamLineup[]): PlayerGames[] {
    // The newest lineup is last, so it decides about the number and the position.
    const players = new Map(lineups.flatMap(({ rows, cameOn }) => [...rows.flat(), ...cameOn].map((player) => [playerKey(player), player] as const)));
    const count = (games: PlayerGames["games"], startedOnly: boolean) => games.filter((game) => game && (game.started || !startedOnly)).length;
    return Array.from(players, ([key, player]) => {
        const games = lineups.map(({ rows, cameOn }) => {
            const same = (candidate: TeamPlayer) => playerKey(candidate) === key;
            const starter = rows.flat().find(same);
            const played = starter ?? cameOn.find(same);
            return played ? { started: starter !== undefined, rating: played.rating } : null;
        });
        return { player, games, average: averageRating(games.map((game) => game?.rating)) };
    }).sort((a, b) => count(b.games, true) - count(a.games, true) || count(b.games, false) - count(a.games, false));
}

/** Everything the team page shows, ready to be sent to the browser; null when no competition has the team. */
export function buildTeamView({ teamId, seasons: allSeasons, today, loadReport, loadLineup, loadEvents, loadSquad }: {
    teamId: number;
    seasons: TeamSeasons[];
    today: string;
    loadReport: LoadReport;
    loadLineup: (day: string, eventId: number) => MatchLineupSnapshot | null;
    loadEvents: (day: string, eventId: number) => MatchEventSnapshot | null;
    loadSquad: (teamName: string) => PlayerInfo[];
}): TeamView | null {
    const seasons = allSeasons.filter(({ matches }) => matches.some(plays(teamId)));
    const own = matchesFromNewest(seasons, plays(teamId));
    if (own.length === 0) return null;
    const { home_team_id, home_team, away_team } = own[0].match;
    const name = home_team_id === teamId ? home_team : away_team;

    const games = own.map((item) => ({ item, game: toTeamGame(item, teamId, today) }));
    // Reports are large, so only those of the shown matches are read.
    const results = games.filter(({ game }) => game.state === "finished").slice(0, MOST_RESULTS)
        .map(({ item, game }) => ({ ...game, judged: judgedPick(reportOf(item.match, loadReport)) }));

    const lineups: ReturnType<typeof toLineup>[] = [];
    for (const game of results) {
        if (lineups.length === MOST_LINEUPS) break;
        const side = loadLineup(game.day, game.id)?.[game.home.id === teamId ? "home" : "away"];
        if (side?.starters.length) lineups.unshift(toLineup(game, side, loadEvents(game.day, game.id)));
    }
    const players = playersOf(lineups);
    const known = new Set(players.map(({ player }) => playerKey(player)));
    const others = (list: TeamPlayer[]) => list.filter((player) => !known.has(playerKey(player)) && known.add(playerKey(player)));

    const tables = currentTables(teamId, seasons, today);
    return {
        id: teamId,
        name,
        competitions: tables.map(({ competition, season, group, row }) => ({ competition: { slug: competition.slug, name: competition.name }, season, group, row })),
        table: tables[0] ? { rows: tables[0].rows, zones: tables[0].zones } : null,
        next: nextGame(own, teamId, today, loadReport),
        results,
        noResult: games.filter(({ game }) => game.state === "noResult" && game.day >= (results.at(-1)?.day ?? "")).map(({ game }) => game),
        lineups: lineups.map(({ game, formation, rows, cameOn }) => ({ game, formation, rows, cameOn })),
        players,
        unused: others(lineups.flatMap(({ bench }) => bench).reverse()),
        squad: others(loadSquad(name).map(toPlayer)),
    };
}
