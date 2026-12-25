import { computeWorldCupBracketSlots, detectWorldCupFormat } from "@/app/match/[id]/bracketConfig";
import { toBoardRow } from "@/app/predictions/predictionBoard";
import { computeStandings, resolveLeagueTableContext, type StandingRow } from "@/app/util/data/dataService";
import { isFinishedMatchStatus, isInactiveMatchStatus, isLiveMatchStatus, normalizeMatchStatus } from "@/app/util/data/matchStatus";
import { resolveCompetitionSections, type CompetitionSections } from "@/app/util/league/competitionTableView";
import type { Competition } from "@/app/util/league/leagueRegistry";
import { getStandingTeamZones, getStandingZones, getTeamStandingZone, standingZoneLabelKey } from "@/app/util/league/leagueRules";
import { kickoffTime } from "@/app/util/predictions/kickoff";
import { resolveSofascoreMatchResult, type ScorePair } from "@/app/util/predictions/matchResult";
import { isWorldCupPlaceholderTeamName, loserSlotFromTeamName, winnerSlotFromTeamName } from "@/app/util/predictions/worldCupSlotNames";
import type { TournamentGroup } from "@/app/util/tournament/tournamentGroups";
import { isUpcomingTournamentMatch } from "@/app/util/tournament/worldCupTournamentView";
import type { MatchResult, PredictionMatch, PredictionReport } from "@/types/predictions";
import type { SofascoreMatch } from "@/types/sofascore";

export interface LeagueTeam {
    /** Null for a place in the bracket that has no team yet. */
    id: number | null;
    name: string;
}

export interface LeaguePick {
    outcome: MatchResult;
    /** Chance of the picked result in percent. */
    chance: number | null;
    agreement: { count: number; total: number } | null;
    /** A draw picked by the decision rule although another result has a higher chance. */
    drawByRule: boolean;
}

export interface LeagueGame {
    id: number;
    day: string;
    time: string | null;
    stage: string | null;
    home: LeagueTeam;
    away: LeagueTeam;
    /** A match without a result is one that was not played on its day or has no score in the data. */
    state: "upcoming" | "finished" | "noResult";
    score: ScorePair | null;
    penalties: ScorePair | null;
    /** Says more about the state, for example that the match was postponed. */
    noteKey: string | null;
    pick: LeaguePick | null;
    /** Number of a knockout match, given when another match refers to it. */
    number: number | null;
}

export interface TableZone {
    labelKey: string;
    from: number;
}

export interface LeagueView {
    table: { rows: StandingRow[]; zones: TableZone[]; otherZones: { team: string; labelKey: string }[] } | null;
    groups: { key: number; letter: string | null; rows: StandingRow[] }[];
    stages: { key: string; labelKey: string; round?: number }[];
    /** The stage of the next match; null when all matches have been played. */
    currentStage: string | null;
    games: LeagueGame[];
}

const LEAGUE_PHASE_TEAMS = 36;
const LEAGUE_PHASE_ZONES: TableZone[] = [
    { labelKey: "league_zone_round_of_16", from: 1 },
    { labelKey: "league_zone_knockout_playoff", from: 9 },
    { labelKey: "league_zone_out", from: 25 },
];

function leagueZones(slug: string, season: string, teams: number): TableZone[] {
    const zones = getStandingZones(slug, teams, season).sort((a, b) => a.from - b.from);
    let next = 1;
    const result: TableZone[] = [];
    for (const zone of zones) {
        // Early in a season with few teams in the data the zones could overlap.
        if (zone.from < next) return [];
        if (zone.from > next) result.push({ labelKey: "league_zone_middle", from: next });
        result.push({ labelKey: standingZoneLabelKey(zone.kind), from: zone.from });
        next = zone.to + 1;
    }
    return result;
}

function buildTable(matches: SofascoreMatch[], competition: Competition, season: string): LeagueView["table"] {
    const isLeague = competition.compType === "league";
    const rows = computeStandings(isLeague ? resolveLeagueTableContext(matches).standingsMatches : matches);
    if (rows.length === 0) return null;
    if (!isLeague) return { rows, zones: rows.length === LEAGUE_PHASE_TEAMS ? LEAGUE_PHASE_ZONES : [], otherZones: [] };

    const teamZones = getStandingTeamZones(competition.slug, season);
    return {
        rows,
        zones: leagueZones(competition.slug, season, rows.length),
        otherZones: rows.flatMap(({ teamId, teamName }) => {
            const zone = getTeamStandingZone(teamId, teamName, teamZones);
            return zone ? [{ team: teamName, labelKey: standingZoneLabelKey(zone.kind) }] : [];
        }),
    };
}

/** Teams that have not played yet are in the table too. */
function groupRows(group: TournamentGroup): StandingRow[] {
    const rows = computeStandings(group.matches);
    const waiting = group.teamIds.filter((id) => !rows.some((row) => row.teamId === id));
    return [...rows, ...waiting.map((teamId, index) => ({
        position: rows.length + index + 1, teamId, teamName: group.teamNames.get(teamId) ?? "",
        played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0, goalDifference: 0, points: 0, form: [],
    }))];
}

/** The table or the groups of one season. */
export function buildTables(sections: CompetitionSections, competition: Competition, season: string): Pick<LeagueView, "table" | "groups"> {
    return {
        table: sections.tableMatches && buildTable(sections.tableMatches, competition, season),
        groups: (sections.groups ?? []).map((group) => ({
            key: group.teamIds[0], letter: sections.groupLettersKnown ? group.letter : null, rows: groupRows(group),
        })),
    };
}

function toPick(match: PredictionMatch): LeaguePick | null {
    const { pick, probabilities, agreement, drawByRule } = toBoardRow(match);
    return pick && { outcome: pick, chance: probabilities[pick], agreement, drawByRule };
}

function toTeam(id: number, name: string): LeagueTeam {
    return { id: id > 0 && !isWorldCupPlaceholderTeamName(name) ? id : null, name };
}

function noteKey(match: SofascoreMatch): string | null {
    if (isInactiveMatchStatus(match.status)) return normalizeMatchStatus(match.status) === "canceled" ? "canceled" : "postponed";
    return isLiveMatchStatus(match.status) ? "league_in_progress" : null;
}

/** One match as the pages of a league and of a team show it. */
export function toGame(match: SofascoreMatch, today: string, report?: PredictionMatch): Omit<LeagueGame, "stage" | "number"> {
    const { regularScore, penaltyScore } = resolveSofascoreMatchResult(match, null);
    const isUpcoming = isUpcomingTournamentMatch(match, today);
    const finished = isFinishedMatchStatus(match.status) && regularScore !== null;
    const forecast = isUpcoming ? report : undefined;
    const time = forecast ? kickoffTime(forecast) : "–";
    return {
        id: match.event_id,
        day: match.date.slice(0, 10),
        time: time === "–" ? match.time ?? null : time,
        home: toTeam(match.home_team_id, match.home_team),
        away: toTeam(match.away_team_id, match.away_team),
        state: isUpcoming ? "upcoming" : finished ? "finished" : "noResult",
        score: finished ? regularScore : null,
        penalties: finished ? penaltyScore : null,
        noteKey: noteKey(match),
        pick: forecast ? toPick(forecast) : null,
    };
}

/** Matches in the order of play. */
function byKickoff(a: LeagueGame, b: LeagueGame): number {
    return a.day.localeCompare(b.day) || (a.time ?? "99").localeCompare(b.time ?? "99") || a.id - b.id;
}

function knockoutNumbers(matches: SofascoreMatch[]): Map<number, number> {
    const mentioned = new Set(matches.flatMap(({ home_team, away_team }) =>
        [home_team, away_team].map((name) => winnerSlotFromTeamName(name) ?? loserSlotFromTeamName(name))));
    if (!Array.from(mentioned).some(Boolean)) return new Map();
    const slots = computeWorldCupBracketSlots(matches, detectWorldCupFormat(matches[matches.length - 1], matches));
    return new Map(Array.from(slots).filter(([, slot]) => mentioned.has(slot)));
}

/** Everything the league page shows for one season, ready to be sent to the browser. */
export function buildLeagueView({ competition, season, matches, today, loadReport }: {
    competition: Competition;
    season: string;
    matches: SofascoreMatch[];
    today: string;
    loadReport: (day: string) => PredictionReport | null;
}): LeagueView {
    const sections = resolveCompetitionSections(matches, competition);
    const stageByEventId = new Map(sections.stages.flatMap(({ key, matches: stageMatches }) =>
        stageMatches.map((match) => [match.event_id, key] as const)));
    const upcomingDays = new Set(matches.filter((match) => isUpcomingTournamentMatch(match, today)).map((match) => match.date.slice(0, 10)));
    const forecasts = new Map<number, PredictionMatch>();
    for (const day of upcomingDays) {
        for (const match of loadReport(day)?.matches ?? []) {
            if (typeof match.event_id === "number") forecasts.set(match.event_id, match);
        }
    }
    const numbers = competition.slug === "fifa-world-cup" && matches.length > 0 ? knockoutNumbers(matches) : null;

    const games = matches.map((match): LeagueGame => ({
        ...toGame(match, today, forecasts.get(match.event_id)),
        stage: stageByEventId.get(match.event_id) ?? null,
        number: numbers?.get(match.event_id) ?? null,
    })).sort(byKickoff);

    const stages = sections.stages.map(({ key, labelKey, round }) => ({ key, labelKey, round }));
    return {
        ...buildTables(sections, competition, season),
        stages,
        currentStage: games.find(({ state }) => state === "upcoming")?.stage ?? null,
        games,
    };
}
