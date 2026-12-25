import { eventClass, timelineMinuteLabel } from "@/app/match/[id]/timelineEvents";
import { formationRows, lineupSurname, parseFormation, pitchSpot, positionGroup, type PositionGroup } from "@/app/match/[id]/lineupLayout";
import { averageRating, matchesFromNewest, nextGame, plays, toTeamGame, type SeasonMatch, type TeamGame, type TeamSeasons, type TeamView } from "@/app/team/[id]/teamView";
import type { PlayerInfo } from "@/app/util/data/dataService";
import { isValidYmdDate } from "@/app/util/data/dateUtils";
import type { PlayerLineup } from "@/app/util/data/predictionService";
import { resolveSofascoreMatchResult, type ScorePair } from "@/app/util/predictions/matchResult";
import type { MatchEventPlayer, MatchEventSnapshot, MatchTimelineEvent } from "@/types/matchEvents";
import type { MatchLineupSide, MatchLineupSnapshot } from "@/types/matchLineups";
import type { PredictionReport } from "@/types/predictions";

export interface PlayerMark {
    kind: "goal" | "assist" | "yellow" | "red";
    minute: number;
    /** With the added time, such as "45+3'". */
    label: string;
}

/** The place in the lineup, counted from the goal and from the right side of the row. */
export interface PlayerPlace {
    formation: string;
    line: "goal" | "defence" | "midfield" | "attack";
    side: "right" | "centre" | "left";
    along: number;
    across: number;
}

export interface PlayerGame {
    game: TeamGame;
    /** The team he was picked for, which can also be a national team. */
    teamId: number;
    role: "started" | "cameOn" | "bench" | "absent";
    captain: boolean;
    rating: number | null;
    /** 1 for the best rating in the team; equal ratings share a place. */
    rank: number | null;
    /** Null when he did not play or the data does not say when. */
    time: { from: number; to: number; cameOn: string | null; left: string | null } | null;
    /** In minutes, without the added time. */
    length: number;
    marks: PlayerMark[];
    /** Null for a player from the bench and for a match without a known formation. */
    place: PlayerPlace | null;
    teammates: { name: string; rating: number }[];
    teamAverage: number | null;
}

export interface PlayerPlaces {
    /** The most frequent one. */
    formation: string;
    onlyFormation: boolean;
    /** The most frequent one first. */
    spots: (PlayerPlace & { count: number })[];
    /** Places of the other players in this formation. */
    others: { along: number; across: number }[];
}

export interface PlayerView {
    id: number;
    name: string;
    surname: string;
    position: PositionGroup;
    number: string | null;
    birthDate: string | null;
    age: number | null;
    height: number | null;
    country: string | null;
    team: { id: number | null; name: string } | null;
    average: number | null;
    next: TeamView["next"];
    /** From the newest. Empty when no lineup has the player. */
    games: PlayerGame[];
    /** False when a match without a lineup stands before or between them. */
    inARow: boolean;
    places: PlayerPlaces | null;
    /** The last results of the team, shown when there are no matches of the player. */
    results: TeamGame[];
    /** Whether any of these results has a lineup, although without the player. */
    resultsHaveLineups: boolean;
}

const MOST_GAMES = 10;
/** How far back a match of the club can be to be checked for its lineup. */
const CHECKED_GAMES = 20;
const FULL_TIME = 90;
const EXTRA_TIME = 120;

function ageOn(day: string, birthDate: string): number {
    return Number(day.slice(0, 4)) - Number(birthDate.slice(0, 4)) - (day.slice(5) < birthDate.slice(5) ? 1 : 0);
}

/** The value that occurs most often; the first one of equally frequent values. */
function mostFrequent<T>(values: T[]): T | undefined {
    const counts = new Map<T, number>();
    for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
    return Array.from(counts).sort((a, b) => b[1] - a[1])[0]?.[0];
}

const isGoal = (event: MatchTimelineEvent) => event.type === "goal" && !eventClass(event).includes("missed");

/** Events saved during a match lack its end. Whole ones have the final whistle and all the goals. */
function areComplete(events: MatchTimelineEvent[], score: ScorePair | null): boolean {
    return score !== null
        && events.some(({ type, minute }) => type === "period" && (minute ?? 0) >= FULL_TIME)
        && events.filter(isGoal).length === score.home + score.away;
}

/** A substitution in the first minute after a break is played from the break. */
const minutesUntil = (minute: number) => [46, 91, 106].includes(minute) ? minute - 1 : minute;

function toPlace(side: MatchLineupSide, playerId: number): PlayerPlace | null {
    if (!parseFormation(side.formation, side.starters.length - 1)) return null;
    const rows = formationRows(side.starters, side.formation);
    const row = rows.findIndex((players) => players.some(({ id }) => id === playerId));
    if (row < 0) return null;
    const index = rows[row].findIndex(({ id }) => id === playerId);
    const count = rows[row].length;
    return {
        formation: side.formation ?? "",
        line: row === 0 ? "goal" : row === 1 ? "defence" : row === rows.length - 1 ? "attack" : "midfield",
        // Two players next to each other are both in the centre.
        side: count > 2 && index === 0 ? "right" : count > 2 && index === count - 1 ? "left" : "centre",
        ...pitchSpot(row, rows.length, index, count),
    };
}

function toPlayerGame(item: SeasonMatch, teamId: number, playerId: number, side: MatchLineupSide, events: MatchTimelineEvent[], today: string): PlayerGame {
    const game = toTeamGame(item, teamId, today);
    const starter = side.starters.find(({ id }) => id === playerId);
    const player = starter ?? side.substitutes.find(({ id }) => id === playerId);
    const isHim = (other: MatchEventPlayer | undefined) => other !== undefined && player !== undefined
        && (other.id != null ? other.id === playerId : other.name === player.name);
    const change = (key: "player_in" | "player_out") => events.find((event) => event.type === "substitution" && isHim(event[key]));
    const [entry, exit] = [change("player_in"), change("player_out")];
    // A player who came on for the last minutes often has no rating.
    const role = starter ? "started" : !player ? "absent" : player.rating != null || entry ? "cameOn" : "bench";
    const rated = [...side.starters, ...side.substitutes].flatMap(({ id, name, rating }) =>
        rating != null ? [{ id, name, rating: Math.round(rating * 10) / 10 }] : []);
    const rating = rated.find(({ id }) => id === playerId)?.rating ?? null;

    const played = role === "started" || role === "cameOn";
    const known = played && areComplete(events, game.score);
    const inPlay = (event: MatchTimelineEvent) => ["goal", "card", "substitution"].includes(event.type) && (event.minute ?? 0) > FULL_TIME;
    const length = resolveSofascoreMatchResult(item.match, null).wentToExtraTime || events.some(inPlay) ? EXTRA_TIME : FULL_TIME;
    const marks = !known ? [] : events.flatMap((event): PlayerMark[] => {
        // Coaches are booked in minutes below zero.
        if (event.minute == null || event.minute < 0) return [];
        const mark = { minute: Math.min(event.minute, length), label: timelineMinuteLabel(event) };
        if (isGoal(event) && isHim(event.player) && !eventClass(event).includes("own")) return [{ kind: "goal", ...mark }];
        if (isGoal(event) && isHim(event.assist)) return [{ kind: "assist", ...mark }];
        if (event.type !== "card" || event.rescinded || !isHim(event.player)) return [];
        return [{ kind: eventClass(event).includes("red") ? "red" : "yellow", ...mark }];
    }).sort((a, b) => a.minute - b.minute);

    const from = starter ? 0 : entry?.minute != null ? minutesUntil(entry.minute) : null;
    const until = exit ? exit.minute != null ? minutesUntil(exit.minute) : null
        : marks.find(({ kind, minute }) => kind === "red" && minute >= (from ?? 0))?.minute ?? length;
    return {
        game, teamId, role, rating, length, marks,
        captain: played && Boolean(player?.captain),
        rank: rating !== null ? 1 + rated.filter((other) => other.rating > rating).length : null,
        time: known && from !== null && until !== null
            ? { from, to: until, cameOn: entry ? timelineMinuteLabel(entry) : null, left: exit ? timelineMinuteLabel(exit) : null } : null,
        place: starter ? toPlace(side, playerId) : null,
        teammates: rated.filter(({ id }) => id !== playerId).map(({ name, rating: other }) => ({ name, rating: other })),
        teamAverage: averageRating(rated.map((other) => other.rating)),
    };
}

function toPlaces(games: PlayerGame[]): PlayerPlaces | null {
    const places = games.flatMap(({ place }) => place ?? []);
    const formation = mostFrequent(places.map((place) => place.formation));
    if (!formation) return null;
    const key = ({ line, side }: PlayerPlace) => `${line} ${side}`;
    const spots = Array.from(new Set(places.map(key)), (name) => {
        const same = places.filter((place) => key(place) === name);
        // Two centre backs stand in slightly different places, but both play in the centre.
        const spot = mostFrequent(same.map(({ along, across }) => `${along} ${across}`));
        return { ...same.find(({ along, across }) => `${along} ${across}` === spot)!, count: same.length };
    }).sort((a, b) => b.count - a.count);
    const shape = [1, ...formation.split("-").map(Number)];
    return {
        formation,
        onlyFormation: places.every((place) => place.formation === formation),
        spots,
        others: shape.flatMap((count, row) => Array.from({ length: count }, (_, index) => pitchSpot(row, shape.length, index, count)))
            .filter((other) => spots.every((spot) => Math.abs(spot.along - other.along) > 9 || Math.abs(spot.across - other.across) > 15)),
    };
}

function findTeamId(seasons: TeamSeasons[], name: string): number | null {
    for (const { matches } of seasons) for (const match of matches) {
        if (match.home_team === name) return match.home_team_id;
        if (match.away_team === name) return match.away_team_id;
    }
    return null;
}

/** Everything the player page shows, ready to be sent to the browser; null when the data does not have the player. */
export function buildPlayerView({ playerId, profile, lineups, seasons, today, loadReport, loadLineup, loadEvents }: {
    playerId: number;
    /** The player from the squads, which can be older than the lineups. */
    profile: PlayerInfo | null;
    /** From the newest. */
    lineups: PlayerLineup[];
    seasons: TeamSeasons[];
    today: string;
    loadReport: (day: string) => PredictionReport | null;
    loadLineup: (day: string, eventId: number) => MatchLineupSnapshot | null;
    loadEvents: (day: string, eventId: number) => MatchEventSnapshot | null;
}): PlayerView | null {
    const newest = lineups[0]?.player;
    if (!profile && !newest) return null;

    const lineupOf = new Map(lineups.map((lineup) => [Number(lineup.eventId), lineup]));
    const picked = matchesFromNewest(seasons, ({ event_id }) => lineupOf.has(event_id)).map((item) => {
        const { day, side, player } = lineupOf.get(item.match.event_id)!;
        return { item, day, player, teamId: item.match[`${side}_team_id`], teamName: item.match[`${side}_team`], club: item.competition.compType !== "international" };
    });
    // The squads can be out of date, so the last match for a club decides.
    const club = picked.find((match) => match.club);
    const teamName = club?.teamName ?? (profile?.team || lineups[0]?.teamName);
    const teamId = club?.teamId ?? (teamName ? findTeamId(seasons, teamName) : null);
    const ownMatches = teamId !== null ? matchesFromNewest(seasons, plays(teamId)) : [];
    const ownResults = ownMatches.filter((item) => toTeamGame(item, teamId!, today).state === "finished").slice(0, CHECKED_GAMES);

    // Before he joined the club, its matches say nothing about him.
    const joinedAfter = picked.find((match) => match.club && match.teamId !== teamId)?.item.match.date ?? "";
    const missed = ownResults.filter(({ match }) => !lineupOf.has(match.event_id) && match.date > joinedAfter)
        .map((item) => ({ item, day: item.match.date.slice(0, 10), teamId: teamId! }));
    const games: PlayerGame[] = [];
    let inARow = true;
    let noLineup = false;
    for (const { item, day, teamId: side } of picked.length === 0 ? [] : [...picked, ...missed].sort((a, b) => b.item.match.date.localeCompare(a.item.match.date))) {
        if (games.length === MOST_GAMES) break;
        const { event_id, home_team_id } = item.match;
        if (toTeamGame(item, side, today).state !== "finished") continue;
        const lineup = loadLineup(day, event_id)?.[home_team_id === side ? "home" : "away"];
        if (!lineup?.starters.length) {
            noLineup = true;
            continue;
        }
        inARow = inARow && !noLineup;
        games.push(toPlayerGame(item, side, playerId, lineup, loadEvents(day, event_id)?.events ?? [], today));
    }

    const results = games.length > 0 ? [] : ownResults.slice(0, MOST_GAMES);
    const own = club?.player ?? newest;
    const positions = picked.map(({ player }) => positionGroup(player)).filter((position) => position !== "U");
    const birthDate = isValidYmdDate(profile?.date_of_birth) ? profile.date_of_birth : null;
    return {
        id: playerId,
        name: profile?.name ?? own!.name,
        surname: lineupSurname(own ?? profile!),
        position: mostFrequent(positions) ?? positionGroup(own ?? profile!),
        number: own?.jersey_number || profile?.jersey_number || null,
        birthDate,
        age: birthDate !== null ? ageOn(today, birthDate) : null,
        height: profile?.height || null,
        country: profile?.country || null,
        team: teamName ? { id: teamId, name: teamName } : null,
        average: averageRating(games.map(({ rating }) => rating)),
        next: teamId !== null ? nextGame(ownMatches, teamId, today, loadReport) : null,
        games,
        inARow,
        places: toPlaces(games),
        results: results.map((item) => toTeamGame(item, teamId!, today)),
        resultsHaveLineups: results.some(({ match }) =>
            loadLineup(match.date.slice(0, 10), match.event_id)?.[match.home_team_id === teamId ? "home" : "away"].starters.length),
    };
}
