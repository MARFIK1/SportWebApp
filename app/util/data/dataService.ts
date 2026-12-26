import fs from "fs";
import path from "path";
import { cache } from "../serverCache";
import { readJson } from "./fileUtils";
import type { Competition, CompetitionType } from "../league/leagueRegistry";
import { compareSeasonLabels, resolveSeasonSelection } from "../league/seasonResolver";
import { SofascoreMatch, SofascoreMatchFile, SofascoreUpcomingMatch, SofascoreUpcomingFile } from "@/types/sofascore";
import { isWorldCupPlaceholderTeamName } from "@/app/util/predictions/worldCupSlotNames";
import { deriveRegularScore, resultFromScorePair, scorePairFromValues } from "@/app/util/predictions/matchResult";
import { isFinishedMatchStatus, isInactiveMatchStatus } from "./matchStatus";
import { isWithinAppDataCutoff } from "./dateUtils";

function repoPath(...segments: string[]): string {
    return path.join(/*turbopackIgnore: true*/ process.cwd(), ...segments);
}

function allowSourceFallback(): boolean {
    return process.env.NODE_ENV !== "production";
}

function resolveDataDir(): string {
    const prebuilt = repoPath(".data");
    const sourceData = repoPath("SofascoreData", "data");
    if (allowSourceFallback() && fs.existsSync(sourceData)) return sourceData;
    if (fs.existsSync(prebuilt)) return prebuilt;
    if (!allowSourceFallback()) return prebuilt;
    return sourceData;
}

const DATA_DIR = process.env.SOFASCORE_DATA_DIR || resolveDataDir();

function competitionsCacheKey(competitions: Competition[]): string {
    return `${DATA_DIR}::${competitions.map((c) => c.dataPath).sort().join("|")}`;
}

const matchIndexCache = new Map<string, Map<number, { match: SofascoreMatch; competition: Competition }>>();
const searchDataCache = new Map<string, { teams: SearchTeam[]; players: SearchPlayer[] }>();
const matchLookupCache = new Map<string, MatchLookupMaps>();
const teamHistoryIndexCache = new Map<string, Map<number, SofascoreMatch>>();

function upcomingToMatch(match: SofascoreUpcomingMatch): SofascoreMatch {
    return {
        ...match,
        season: match.season?.trim() || match.date.slice(0, 4),
    } as unknown as SofascoreMatch;
}

function getMatchIndex(competitions: Competition[]): Map<number, { match: SofascoreMatch; competition: Competition }> {
    const key = competitionsCacheKey(competitions);
    const cached = matchIndexCache.get(key);
    if (cached) return cached;

    const index = new Map<number, { match: SofascoreMatch; competition: Competition }>();
    for (const comp of competitions) {
        for (const match of loadAllSeasons(comp)) {
            if (!index.has(match.event_id)) {
                index.set(match.event_id, { match, competition: comp });
            }
        }
        for (const match of loadUpcomingMatches(comp)) {
            if (!index.has(match.event_id)) {
                index.set(match.event_id, { match: upcomingToMatch(match), competition: comp });
            }
        }
    }
    matchIndexCache.set(key, index);
    return index;
}

export const loadAllSeasons = cache((competition: Competition): SofascoreMatch[] => {
    const filePath = path.join(DATA_DIR, competition.dataPath, "raw", "all_seasons.json");
    const data = readJson<SofascoreMatchFile>(filePath);
    return (data?.matches ?? []).filter((match) => isWithinAppDataCutoff(match.date));
});

export function loadSeasonMatches(competition: Competition, seasonFile: string): SofascoreMatch[] {
    const filePath = path.join(DATA_DIR, competition.dataPath, "raw", seasonFile);
    const data = readJson<SofascoreMatchFile>(filePath);
    return (data?.matches ?? []).filter((match) => isWithinAppDataCutoff(match.date));
}

export function loadUpcomingMatches(competition: Competition): SofascoreUpcomingMatch[] {
    const upcomingDir = path.join(DATA_DIR, competition.dataPath, "raw", "upcoming");
    if (!fs.existsSync(upcomingDir)) return [];

    const files = fs.readdirSync(upcomingDir).filter((f) => f.endsWith(".json"));
    const allUpcoming: SofascoreUpcomingMatch[] = [];

    for (const file of files) {
        const data = readJson<SofascoreUpcomingFile>(path.join(upcomingDir, file));
        if (data?.matches) {
            allUpcoming.push(...data.matches.filter((match) => isWithinAppDataCutoff(match.date)));
        }
    }

    return allUpcoming;
}

/** Matches of all seasons. An upcoming match without a season belongs to the newest one. */
export function loadCompetitionMatches(competition: Competition): SofascoreMatch[] {
    const played = loadAllSeasons(competition);
    const upcoming = loadUpcomingMatches(competition);
    const newestSeason = upcoming.some(({ season }) => !season?.trim()) ? resolveSeasonSelection(played).selectedSeason : "";
    return [...played, ...upcoming.map((match) => ({
        ...match, season: match.season?.trim() || newestSeason || match.date.slice(0, 4),
    }) as unknown as SofascoreMatch)];
}

function readNumericId(value: unknown): number | null {
    const parsed = typeof value === "number" ? value : Number(value);
    return Number.isFinite(parsed) ? parsed : null;
}

function normalizeTeamHistoryMatch(match: Partial<SofascoreMatch>): SofascoreMatch | null {
    const eventId = readNumericId(match.event_id);
    const homeTeamId = readNumericId(match.home_team_id);
    const awayTeamId = readNumericId(match.away_team_id);
    const date = typeof match.date === "string" ? match.date : "";
    const homeTeam = typeof match.home_team === "string" ? match.home_team : "";
    const awayTeam = typeof match.away_team === "string" ? match.away_team : "";

    if (eventId == null || homeTeamId == null || awayTeamId == null || !date || !homeTeam || !awayTeam) {
        return null;
    }

    return {
        ...match,
        event_id: eventId,
        date,
        round: typeof match.round === "number" ? match.round : 0,
        home_team_id: homeTeamId,
        home_team: homeTeam,
        away_team_id: awayTeamId,
        away_team: awayTeam,
        home_score: match.home_score ?? null,
        away_score: match.away_score ?? null,
        home_score_ht: match.home_score_ht ?? null,
        away_score_ht: match.away_score_ht ?? null,
        status: match.status ?? "finished",
        season: match.season ?? date.slice(0, 4),
    } as SofascoreMatch;
}

export const loadTeamHistory = cache((teamId: number): SofascoreMatch[] => {
    if (!Number.isFinite(teamId) || teamId <= 0) return [];

    const filePath = path.join(DATA_DIR, "team_history", `${teamId}.json`);
    const data = readJson<{ matches?: Partial<SofascoreMatch>[] }>(filePath);
    return (data?.matches ?? [])
        .map(normalizeTeamHistoryMatch)
        .filter((match): match is SofascoreMatch => match !== null)
        .filter((match) => isWithinAppDataCutoff(match.date));
});

function getTeamHistoryIndex(): Map<number, SofascoreMatch> {
    const key = `${DATA_DIR}::team_history`;
    const cached = teamHistoryIndexCache.get(key);
    if (cached) return cached;

    const index = new Map<number, SofascoreMatch>();
    const teamHistoryDir = path.join(DATA_DIR, "team_history");
    if (fs.existsSync(teamHistoryDir)) {
        for (const fileName of fs.readdirSync(teamHistoryDir).filter((name) => name.endsWith(".json"))) {
            const teamId = Number.parseInt(fileName.replace(/\.json$/, ""), 10);
            if (!Number.isFinite(teamId)) continue;
            for (const match of loadTeamHistory(teamId)) {
                if (!index.has(match.event_id)) {
                    index.set(match.event_id, match);
                }
            }
        }
    }

    teamHistoryIndexCache.set(key, index);
    return index;
}

function teamHistoryCompetition(match: SofascoreMatch): Competition {
    const sourceCompetition = (match as unknown as { source_competition?: unknown }).source_competition;
    const name = typeof sourceCompetition === "string" && sourceCompetition.trim()
        ? sourceCompetition
        : "International";

    return {
        slug: "international-team-history",
        name,
        country: "world",
        compType: "international",
        tournamentId: 0,
        dataPath: "team_history",
        priority: 999,
    };
}

export function findMatchInTeamHistory(eventId: number): { match: SofascoreMatch; competition: Competition } | null {
    const match = getTeamHistoryIndex().get(eventId);
    if (!match) return null;
    return { match, competition: teamHistoryCompetition(match) };
}

export function listSeasonFiles(competition: Competition): string[] {
    const rawDir = path.join(DATA_DIR, competition.dataPath, "raw");
    if (!fs.existsSync(rawDir)) return [];

    return fs.readdirSync(rawDir).filter(
        (f) => f.endsWith(".json") && f !== "all_seasons.json" && !f.startsWith("upcoming")
    );
}

export interface StandingRow {
    position: number;
    teamId: number;
    teamName: string;
    played: number;
    won: number;
    drawn: number;
    lost: number;
    goalsFor: number;
    goalsAgainst: number;
    goalDifference: number;
    points: number;
    form: string[];
}

export interface LeagueTableContext {
    standingsMatches: SofascoreMatch[];
    excludedMatches: SofascoreMatch[];
    regularTeamIds: Set<number>;
}

function isTableMembershipCandidate(match: SofascoreMatch): boolean {
    return (
        Number.isFinite(match.home_team_id) &&
        Number.isFinite(match.away_team_id) &&
        !isInactiveMatchStatus(match.status)
    );
}

function addTeamAppearance(appearances: Map<number, number>, teamId: number) {
    appearances.set(teamId, (appearances.get(teamId) ?? 0) + 1);
}

export function resolveLeagueTableContext(matches: SofascoreMatch[]): LeagueTableContext {
    const candidates = matches.filter(isTableMembershipCandidate);
    const appearances = new Map<number, number>();

    for (const match of candidates) {
        addTeamAppearance(appearances, match.home_team_id);
        addTeamAppearance(appearances, match.away_team_id);
    }

    const allTeamIds = new Set(appearances.keys());
    const maxAppearances = Math.max(0, ...appearances.values());

    if (maxAppearances < 8) {
        return {
            standingsMatches: matches,
            excludedMatches: [],
            regularTeamIds: allTeamIds,
        };
    }

    const minAppearances = Math.max(4, Math.floor(maxAppearances * 0.2));
    const regularTeamIds = new Set(
        Array.from(appearances.entries())
            .filter(([, count]) => count >= minAppearances)
            .map(([teamId]) => teamId)
    );

    const standingsMatches = matches.filter(
        (match) => regularTeamIds.has(match.home_team_id) && regularTeamIds.has(match.away_team_id)
    );
    const excludedMatches = matches.filter(
        (match) => !regularTeamIds.has(match.home_team_id) || !regularTeamIds.has(match.away_team_id)
    );

    const filteringLooksSafe =
        excludedMatches.length > 0 &&
        regularTeamIds.size >= 8 &&
        regularTeamIds.size >= Math.floor(allTeamIds.size * 0.6);

    if (!filteringLooksSafe) {
        return {
            standingsMatches: matches,
            excludedMatches: [],
            regularTeamIds: allTeamIds,
        };
    }

    return {
        standingsMatches,
        excludedMatches,
        regularTeamIds,
    };
}

export function computeStandings(matches: SofascoreMatch[]): StandingRow[] {
    const finished = matches
        .map((m) => ({
            match: m,
            score: deriveRegularScore(
                scorePairFromValues(m.home_score, m.away_score),
                scorePairFromValues(m.home_score_pen, m.away_score_pen),
            ),
        }))
        .filter((item): item is { match: SofascoreMatch; score: { home: number; away: number } } =>
            isFinishedMatchStatus(item.match.status) && item.score !== null
        )
        .sort((a, b) => a.match.date.localeCompare(b.match.date));

    const teams = new Map<number, StandingRow>();

    function getTeam(id: number, name: string): StandingRow {
        if (!teams.has(id)) {
            teams.set(id, {
                position: 0,
                teamId: id,
                teamName: name,
                played: 0,
                won: 0,
                drawn: 0,
                lost: 0,
                goalsFor: 0,
                goalsAgainst: 0,
                goalDifference: 0,
                points: 0,
                form: [],
            });
        }
        return teams.get(id)!;
    }

    for (const { match: m, score } of finished) {
        const home = getTeam(m.home_team_id, m.home_team);
        const away = getTeam(m.away_team_id, m.away_team);
        const hg = score.home;
        const ag = score.away;
        const result = resultFromScorePair(score);

        home.played++;
        away.played++;
        home.goalsFor += hg;
        home.goalsAgainst += ag;
        away.goalsFor += ag;
        away.goalsAgainst += hg;

        if (result === "HOME") {
            home.won++;
            home.points += 3;
            away.lost++;
            home.form.push("W");
            away.form.push("L");
        } else if (result === "AWAY") {
            away.won++;
            away.points += 3;
            home.lost++;
            home.form.push("L");
            away.form.push("W");
        } else {
            home.drawn++;
            away.drawn++;
            home.points += 1;
            away.points += 1;
            home.form.push("D");
            away.form.push("D");
        }
    }

    const rows = Array.from(teams.values());

    for (const row of rows) {
        row.goalDifference = row.goalsFor - row.goalsAgainst;
        row.form = row.form.slice(-5);
    }

    rows.sort((a, b) => {
        if (b.points !== a.points) return b.points - a.points;
        if (b.goalDifference !== a.goalDifference) return b.goalDifference - a.goalDifference;
        return b.goalsFor - a.goalsFor;
    });

    rows.forEach((row, i) => {
        row.position = i + 1;
    });

    return rows;
}

export function loadPlayers(competition: Competition, seasonFile: string): Record<string, PlayerInfo[]> {
    const playersDir = path.join(DATA_DIR, competition.dataPath, "players");
    const fileName = "players_" + seasonFile;
    const filePath = path.join(playersDir, fileName);
    const data = readJson<{ metadata: Record<string, unknown>; teams: Record<string, PlayerInfo[]> }>(filePath);
    return data?.teams ?? {};
}

export interface PlayerInfo {
    id: number;
    name: string;
    short_name: string;
    position: string;
    jersey_number: string;
    date_of_birth: string;
    height: number;
    country: string;
    team: string;
}

export function findMatchInCompetitions(eventId: number, competitions: Competition[]): { match: SofascoreMatch; competition: Competition } | null {
    return getMatchIndex(competitions).get(eventId) ?? null;
}

export interface MatchLookupMaps {
    teamIds: Record<string, number>;
    eventIds: Record<string, number>;
}

function addMatchLookup(
    maps: MatchLookupMaps,
    match: Pick<SofascoreMatch | SofascoreUpcomingMatch, "event_id" | "date" | "home_team" | "home_team_id" | "away_team" | "away_team_id">
) {
    if (!(match.home_team in maps.teamIds)) maps.teamIds[match.home_team] = match.home_team_id;
    if (!(match.away_team in maps.teamIds)) maps.teamIds[match.away_team] = match.away_team_id;

    const dateKey = match.date.slice(0, 10);
    if (dateKey) {
        maps.eventIds[`${match.home_team}_vs_${match.away_team}_${dateKey}`] = match.event_id;
    }
}

export function buildMatchLookupMaps(competitions: Competition[]): MatchLookupMaps {
    const key = competitionsCacheKey(competitions);
    const cached = matchLookupCache.get(key);
    if (cached) return cached;

    const maps: MatchLookupMaps = { teamIds: {}, eventIds: {} };
    for (const comp of competitions) {
        for (const match of loadAllSeasons(comp)) {
            addMatchLookup(maps, match);
        }
        for (const match of loadUpcomingMatches(comp)) {
            addMatchLookup(maps, match);
        }
    }

    matchLookupCache.set(key, maps);
    return maps;
}

export function loadLatestPlayers(competition: Competition): Record<string, PlayerInfo[]> {
    // Prebuilt data has a single players.json per competition
    const prebuiltPath = path.join(DATA_DIR, competition.dataPath, "players.json");
    if (fs.existsSync(prebuiltPath)) {
        const data = readJson<{ teams: Record<string, PlayerInfo[]> }>(prebuiltPath);
        return data?.teams ?? {};
    }

    // Files of tournaments have names like "2026" and "world_cup_2022", so their order is not alphabetical.
    const label = (file: string) => file.replaceAll("_", " ");
    const latest = listSeasonFiles(competition).sort((a, b) => compareSeasonLabels(label(a), label(b))).pop();
    return latest ? loadPlayers(competition, latest) : {};
}

export function findPlayerInCompetitions(playerId: number, competitions: Competition[]): { player: PlayerInfo; competition: Competition } | null {
    for (const comp of competitions) {
        const teamPlayers = loadLatestPlayers(comp);
        for (const players of Object.values(teamPlayers)) {
            const player = players.find((p) => p.id === playerId);
            if (player) return { player, competition: comp };
        }
    }
    return null;
}

export function getTeamSquad(teamName: string, competitions: Competition[]): PlayerInfo[] {
    for (const comp of competitions) {
        const teamPlayers = loadLatestPlayers(comp);
        if (teamPlayers[teamName] && teamPlayers[teamName].length > 0) {
            return teamPlayers[teamName];
        }
    }
    return [];
}

export interface SearchTeam {
    id: number;
    name: string;
    /** Where the team plays: its league, or for a club from outside the leagues the cup of its last match. */
    competition: Pick<Competition, "slug" | "name" | "country" | "compType">;
}

export interface SearchPlayer {
    id: number;
    name: string;
    team: string;
}

interface LastMatch {
    date: string;
    name: string;
    competition: Competition;
}

const COMPETITION_ORDER: CompetitionType[] = ["league", "european", "cups", "international"];

/** A league counts when the team left it at most a year before its last match of any kind. */
function currentCompetition(last: LastMatch, league?: LastMatch): Competition {
    const yearLater = league && `${Number(league.date.slice(0, 4)) + 1}${league.date.slice(4)}`;
    return league && yearLater && yearLater >= last.date ? league.competition : last.competition;
}

/** Teams and players for the search, from the best known: national teams and strong leagues first, clubs from cups last. */
export function buildSearchData(competitions: Competition[]): { teams: SearchTeam[]; players: SearchPlayer[] } {
    const key = competitionsCacheKey(competitions);
    const cached = searchDataCache.get(key);
    if (cached) return cached;

    const ordered = [...competitions].sort((a, b) =>
        COMPETITION_ORDER.indexOf(a.compType) - COMPETITION_ORDER.indexOf(b.compType) || a.priority - b.priority);
    const lastMatches = new Map<number, { last: LastMatch; league?: LastMatch }>();
    const players = new Map<number, SearchPlayer>();

    for (const competition of ordered) {
        for (const { date, home_team_id, home_team, away_team_id, away_team } of loadCompetitionMatches(competition)) {
            for (const [id, name] of [[home_team_id, home_team], [away_team_id, away_team]] as const) {
                if (isWorldCupPlaceholderTeamName(name)) continue;
                const { last, league } = lastMatches.get(id) ?? {};
                const newer = (old?: LastMatch) => old && old.date >= date ? old : { date, name, competition };
                lastMatches.set(id, { last: newer(last), league: competition.compType === "league" ? newer(league) : league });
            }
        }
        // A player from many files keeps the first one, so a club goes before a national team.
        const squads = Object.values(loadLatestPlayers(competition)).flat().sort((a, b) => a.name.localeCompare(b.name));
        for (const { id, name, team } of squads) if (!players.has(id)) players.set(id, { id, name, team });
    }

    const place = ({ slug, compType }: SearchTeam["competition"]) =>
        compType === "international" ? -1 : ordered.findIndex((competition) => competition.slug === slug);
    const teams = Array.from(lastMatches, ([id, { last, league }]) => {
        const { slug, name, country, compType } = currentCompetition(last, league);
        return { id, name: last.name, competition: { slug, name, country, compType } };
    }).sort((a, b) => place(a.competition) - place(b.competition) || a.name.localeCompare(b.name));

    const data = { teams, players: Array.from(players.values()) };
    searchDataCache.set(key, data);
    return data;
}
