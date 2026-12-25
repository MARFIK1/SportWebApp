import Link from "next/link";
import type { Metadata } from "next";
import { competitionName } from "@/app/util/league/competitionName";
import { getAllCompetitions, resolveCompetitionByDataPath, type Competition } from "@/app/util/league/leagueRegistry";
import { buildMatchLookupMaps, computeStandings, findMatchInCompetitions, findMatchInTeamHistory, listSeasonFiles, loadAllSeasons, loadSeasonMatches, loadTeamHistory, loadUpcomingMatches, resolveLeagueTableContext } from "@/app/util/data/dataService";
import { getMatchPrediction, loadConsensusConfidenceBuckets, loadPredictionReport, loadAnalysisReport, loadMatchEventSnapshot, loadMatchLineupSnapshot } from "@/app/util/data/predictionService";
import type { SofascoreMatch } from "@/types/sofascore";
import type { PredictionMatch, PredictionReport } from "@/types/predictions";
import LeagueTableExcerpt from "./LeagueTableExcerpt";
import MatchHeader, { type HeaderTeam } from "./MatchHeader";
import ForecastPitch from "./ForecastPitch";
import ForecastMarkets from "./ForecastMarkets";
import ForecastCheck from "./ForecastCheck";
import ModelsPanel from "./ModelsPanel";
import TeamsPanel from "./TeamsPanel";
import MatchTabs, { type MatchTab } from "./MatchTabs";
import MatchStatistics, { type StatItem } from "./MatchStatistics";
import { getServerLocale, getServerT } from "@/app/util/i18n/getLocale";
import { teamLabel } from "@/app/util/i18n/teamLabel";
import { getTranslations } from "@/app/util/i18n/translations";
import { getTeamFavoriteKey } from "@/app/util/favorites/favorites";
import { normalizeReportDate } from "@/app/util/data/dateUtils";
import { isFinishedMatchStatus } from "@/app/util/data/matchStatus";
import MatchPredictionVariantProvider from "./MatchPredictionVariantProvider";
import { recentLeagueForm } from "./leagueForm";
import MatchGames, { type MatchHistoryItem } from "./MatchGames";
import PrematchForecastHistory from "./PrematchForecastHistory";
import { forecastRecords, latestRecordMarkets } from "./prematchSummary";
import MatchTimeline from "./MatchTimeline";
import { groupTimelineEvents } from "./timelineEvents";
import MatchLineups from "./MatchLineups";
import TournamentContext from "./TournamentContext";
import { computeWorldCupBracketSlots, detectWorldCupFormat } from "./bracketConfig";
import { findPredictionMatch, hasMatchForecast, repairMatchAnalysis, resolveMatchDisplayState } from "./matchData";
import { parseScorePair, resolveSofascoreMatchResult, scoreAfter90 } from "@/app/util/predictions/matchResult";
import { isWorldCupPlaceholderTeamName } from "@/app/util/predictions/worldCupSlotNames";
import { buildWorldCupSlotCandidatePairs, candidatePairForWinnerPlaceholder, formatWorldCupSlotCandidatePair, resolveWorldCupCandidatePlaceholderName, resolveWorldCupPredictionMatches, type WorldCupSlotCandidatePair } from "@/app/util/predictions/worldCupSlotResolver";
import s from "./Match.module.css";

interface StatDefinition {
    label: string;
    homeKeys: string[];
    awayKeys: string[];
}

const STAT_MAP: StatDefinition[] = [
    { label: "Ball Possession", homeKeys: ["home_ballpossession"], awayKeys: ["away_ballpossession"] },
    { label: "Expected Goals (xG)", homeKeys: ["home_expectedgoals", "home_xg"], awayKeys: ["away_expectedgoals", "away_xg"] },
    { label: "Total Shots", homeKeys: ["home_totalshotsongoal"], awayKeys: ["away_totalshotsongoal"] },
    { label: "Shots on Goal", homeKeys: ["home_shotsongoal"], awayKeys: ["away_shotsongoal"] },
    { label: "Shots off Goal", homeKeys: ["home_shotsoffgoal"], awayKeys: ["away_shotsoffgoal"] },
    { label: "Blocked Shots", homeKeys: ["home_blockedscoringattempt"], awayKeys: ["away_blockedscoringattempt"] },
    { label: "Corner Kicks", homeKeys: ["home_cornerkicks"], awayKeys: ["away_cornerkicks"] },
    { label: "Fouls", homeKeys: ["home_fouls"], awayKeys: ["away_fouls"] },
    { label: "Yellow Cards", homeKeys: ["home_yellowcards"], awayKeys: ["away_yellowcards"] },
    { label: "Goalkeeper Saves", homeKeys: ["home_goalkeepersaves"], awayKeys: ["away_goalkeepersaves"] },
    { label: "Total Passes", homeKeys: ["home_passes"], awayKeys: ["away_passes"] },
    { label: "Accurate Passes", homeKeys: ["home_accuratepasses"], awayKeys: ["away_accuratepasses"] },
    { label: "Tackles", homeKeys: ["home_totaltackle"], awayKeys: ["away_totaltackle"] },
];

function readStatValue(raw: Record<string, unknown>, keys: string[]): number | null {
    for (const key of keys) {
        const value = raw[key];
        if (typeof value === "number") return value;
    }
    return null;
}

function buildMatchStats(m: SofascoreMatch): StatItem[] {
    const raw = m as unknown as Record<string, unknown>;
    const stats: StatItem[] = [];
    for (const { label, homeKeys, awayKeys } of STAT_MAP) {
        const hVal = readStatValue(raw, homeKeys);
        const aVal = readStatValue(raw, awayKeys);
        if (hVal !== null || aVal !== null) {
            stats.push({ type: label, homeValue: hVal, awayValue: aVal });
        }
    }
    return stats;
}

interface PageProps {
    params: Promise<{ id: string }>;
    searchParams: Promise<{ date?: string; view?: string; favorites?: string }>;
}

function reportMatchDate(reportDate: string, startTime: string | null | undefined): string {
    if (startTime?.includes("T")) return startTime;
    if (startTime && /^\d{1,2}:\d{2}$/.test(startTime)) {
        return `${reportDate}T${startTime.padStart(5, "0")}:00+00:00`;
    }
    return reportDate;
}

function reportOnlyMatch(
    eventId: number,
    report: PredictionReport | null,
    reportDate: string | null,
): { match: SofascoreMatch; competition: Competition } | null {
    if (!report || !reportDate) return null;

    const predMatch = getMatchPrediction(report, eventId);
    if (!predMatch) return null;

    const competition = resolveCompetitionByDataPath(`${predMatch.comp_type}/${predMatch.league}`);
    if (!competition) return null;

    const teamIds = buildMatchLookupMaps([competition]).teamIds;
    const score = parseScorePair(predMatch.actual_score);
    const extraTimeScore = parseScorePair(predMatch.actual_extra_time_score);
    const date = reportMatchDate(reportDate, predMatch.start_time);

    return {
        competition,
        match: {
            event_id: eventId,
            date,
            round: 0,
            home_team_id: teamIds[predMatch.home_team] ?? 0,
            home_team: predMatch.home_team,
            away_team_id: teamIds[predMatch.away_team] ?? 0,
            away_team: predMatch.away_team,
            home_score: score?.home ?? null,
            away_score: score?.away ?? null,
            home_score_ht: null,
            away_score_ht: null,
            home_score_et: extraTimeScore?.home ?? null,
            away_score_et: extraTimeScore?.away ?? null,
            status: predMatch.status,
            season: predMatch.season?.trim() || date.slice(0, 4),
        } as SofascoreMatch,
    };
}

function toHistoryItem(match: SofascoreMatch): MatchHistoryItem {
    const result = resolveSofascoreMatchResult(match, null);
    return {
        eventId: match.event_id,
        date: match.date,
        homeTeamId: match.home_team_id,
        homeTeam: match.home_team,
        awayTeamId: match.away_team_id,
        awayTeam: match.away_team,
        homeScore: result.regularScore?.home ?? match.home_score,
        awayScore: result.regularScore?.away ?? match.away_score,
        penalties: result.penaltyScore,
    };
}

function resolveSeasonMatches(match: SofascoreMatch, matches: SofascoreMatch[]): SofascoreMatch[] {
    const explicitSeason = typeof match.season === "string" ? match.season : "";
    if (explicitSeason) {
        const seasonMatches = matches.filter((m) => m.season === explicitSeason);
        if (seasonMatches.length > 0) return seasonMatches;
    }

    const targetTime = Date.parse(match.date);
    const seasons = new Map<string, SofascoreMatch[]>();
    for (const item of matches) {
        if (typeof item.season !== "string" || item.season.length === 0) continue;
        const seasonMatches = seasons.get(item.season) ?? [];
        seasonMatches.push(item);
        seasons.set(item.season, seasonMatches);
    }

    let bestSeason: SofascoreMatch[] = [];
    let bestScore = Number.POSITIVE_INFINITY;

    for (const seasonMatches of seasons.values()) {
        const times = seasonMatches
            .map((item) => Date.parse(item.date))
            .filter((time) => Number.isFinite(time))
            .sort((a, b) => a - b);
        if (times.length === 0) continue;

        const minTime = times[0];
        const maxTime = times[times.length - 1];
        const distance = targetTime < minTime
            ? minTime - targetTime
            : targetTime > maxTime
                ? targetTime - maxTime
                : 0;

        if (distance < bestScore || (distance === bestScore && maxTime > Date.parse(bestSeason[0]?.date ?? "1970-01-01"))) {
            bestScore = distance;
            bestSeason = seasonMatches;
        }
    }

    return bestSeason.length > 0 ? bestSeason : matches;
}

function resolveWorldCupCompetition(competition: Competition, competitions: Competition[]): Competition | null {
    if (competition.slug === "fifa-world-cup") return competition;
    if (!competition.name.toLowerCase().includes("world cup")) return null;
    return competitions.find((comp) => comp.slug === "fifa-world-cup") ?? null;
}

function addContextMatches(matchesByEventId: Map<number, SofascoreMatch>, matches: SofascoreMatch[]) {
    for (const match of matches) {
        matchesByEventId.set(match.event_id, match);
    }
}

function upcomingToContextMatch(match: ReturnType<typeof loadUpcomingMatches>[number]): SofascoreMatch {
    return {
        ...match,
        season: match.season?.trim() || match.date.slice(0, 4),
    } as unknown as SofascoreMatch;
}

function loadContextMatches(competition: Competition, seasonHint?: string | null): SofascoreMatch[] {
    const matchesByEventId = new Map<number, SofascoreMatch>();

    if (competition.slug === "fifa-world-cup") {
        const seasonYear = seasonHint && /^\d{4}$/.test(seasonHint) ? seasonHint : null;
        const seasonFiles = listSeasonFiles(competition);
        const exactSeasonFiles = seasonYear
            ? seasonFiles.filter((file) => file === `${seasonYear}.json` || file === `world_cup_${seasonYear}.json`)
            : [];
        const filesToLoad = exactSeasonFiles.length > 0 ? exactSeasonFiles : seasonFiles;

        for (const seasonFile of filesToLoad) {
            addContextMatches(matchesByEventId, loadSeasonMatches(competition, seasonFile));
        }

        for (const upcoming of loadUpcomingMatches(competition)) {
            if (seasonYear && !String(upcoming.date ?? "").startsWith(seasonYear)) continue;
            matchesByEventId.set(upcoming.event_id, upcomingToContextMatch(upcoming));
        }

        return Array.from(matchesByEventId.values());
    }

    for (const match of loadAllSeasons(competition)) {
        matchesByEventId.set(match.event_id, match);
    }

    return Array.from(matchesByEventId.values());
}


function hasSameTeamPair(match: SofascoreMatch, homeTeamId: number, awayTeamId: number): boolean {
    return (
        (match.home_team_id === homeTeamId && match.away_team_id === awayTeamId) ||
        (match.home_team_id === awayTeamId && match.away_team_id === homeTeamId)
    );
}

function resolvePlayoffContextMatches(
    match: SofascoreMatch,
    seasonMatches: SofascoreMatch[],
    regularTeamIds: Set<number> | undefined
): SofascoreMatch[] {
    if (!regularTeamIds) return [];

    const currentMatchUsesExternalTeam =
        !regularTeamIds.has(match.home_team_id) || !regularTeamIds.has(match.away_team_id);
    if (!currentMatchUsesExternalTeam) return [];

    const contextMatches = seasonMatches
        .filter((item) => hasSameTeamPair(item, match.home_team_id, match.away_team_id))
        .sort((a, b) => a.date.localeCompare(b.date));

    if (!contextMatches.some((item) => item.event_id === match.event_id)) {
        contextMatches.push(match);
        contextMatches.sort((a, b) => a.date.localeCompare(b.date));
    }

    return Array.from(
        contextMatches.reduce((map, item) => {
            map.set(item.event_id, item);
            return map;
        }, new Map<number, SofascoreMatch>()).values()
    );
}


const WORLD_CUP_SLOT_TEAM_RE = /^(?:[12][A-Z]|[GH][12]|[WL]\d+|3[A-Z](?:\/3[A-Z])+)$/;

function isWorldCupSlotTeam(teamName: string): boolean {
    return WORLD_CUP_SLOT_TEAM_RE.test(teamName.trim());
}

function validTeamId(teamId: number): boolean {
    return Number.isFinite(teamId) && teamId > 0;
}

function addDaysYmd(date: string, offset: number): string | null {
    const base = new Date(`${date}T00:00:00Z`);
    if (Number.isNaN(base.getTime())) return null;
    base.setUTCDate(base.getUTCDate() + offset);
    return base.toISOString().slice(0, 10);
}

function collectNearbyPredictionMatches(date: string, radiusDays = 21): PredictionMatch[] {
    const matchesByEventId = new Map<number, PredictionMatch>();

    for (let offset = -radiusDays; offset <= radiusDays; offset += 1) {
        const reportDate = addDaysYmd(date, offset);
        if (!reportDate) continue;

        const report = loadPredictionReport(reportDate);
        for (const match of report?.matches ?? []) {
            if (typeof match.event_id === "number") {
                matchesByEventId.set(match.event_id, match);
            }
        }
    }

    return Array.from(matchesByEventId.values());
}

function resolvedSelectedPredictionMatches(selectedMatches: PredictionMatch[], resolvedMatches: PredictionMatch[]): PredictionMatch[] {
    const resolvedByEventId = new Map<number, PredictionMatch>();
    for (const match of resolvedMatches) {
        if (typeof match.event_id === "number") resolvedByEventId.set(match.event_id, match);
    }

    return selectedMatches.map((match) => {
        if (typeof match.event_id !== "number") return match;
        return resolvedByEventId.get(match.event_id) ?? match;
    });
}
function buildDisplayTeamIds(
    competition: Competition,
    competitionMatches: SofascoreMatch[],
    predictionMatches: PredictionMatch[],
): Record<string, number> {
    const ids = { ...buildMatchLookupMaps([competition]).teamIds };

    for (const match of competitionMatches) {
        if (validTeamId(match.home_team_id) && !isWorldCupSlotTeam(match.home_team)) {
            ids[match.home_team] = ids[match.home_team] ?? match.home_team_id;
        }
        if (validTeamId(match.away_team_id) && !isWorldCupSlotTeam(match.away_team)) {
            ids[match.away_team] = ids[match.away_team] ?? match.away_team_id;
        }
    }

    for (const pred of predictionMatches) {
        const homeId = ids[pred.home_team];
        const awayId = ids[pred.away_team];
        if (validTeamId(homeId)) ids[pred.home_team] = homeId;
        if (validTeamId(awayId)) ids[pred.away_team] = awayId;
    }

    return ids;
}

function resolveReportBackedMatchTeams(
    match: SofascoreMatch,
    predMatch: PredictionMatch | null | undefined,
    teamIds: Record<string, number>,
): SofascoreMatch {
    if (!predMatch) return match;

    const replaceHome = isWorldCupSlotTeam(match.home_team) && !isWorldCupSlotTeam(predMatch.home_team);
    const replaceAway = isWorldCupSlotTeam(match.away_team) && !isWorldCupSlotTeam(predMatch.away_team);
    if (!replaceHome && !replaceAway) return match;

    const homeTeam = replaceHome ? predMatch.home_team : match.home_team;
    const awayTeam = replaceAway ? predMatch.away_team : match.away_team;

    return {
        ...match,
        home_team: homeTeam,
        away_team: awayTeam,
        home_team_id: replaceHome ? (teamIds[homeTeam] ?? match.home_team_id) : match.home_team_id,
        away_team_id: replaceAway ? (teamIds[awayTeam] ?? match.away_team_id) : match.away_team_id,
    };
}

function resolveReportBackedSeasonMatches(
    matches: SofascoreMatch[],
    predictionMatches: PredictionMatch[],
    teamIds: Record<string, number>,
): SofascoreMatch[] {
    if (predictionMatches.length === 0) return matches;

    const predictionsByEventId = new Map<number, PredictionMatch>();
    for (const pred of predictionMatches) {
        if (typeof pred.event_id === "number") predictionsByEventId.set(pred.event_id, pred);
    }

    return matches.map((match) => resolveReportBackedMatchTeams(match, predictionsByEventId.get(match.event_id), teamIds));
}

function displayTeamName(teamName: string, candidatePair: WorldCupSlotCandidatePair | null, t: (key: string) => string): string {
    return candidatePair ? formatWorldCupSlotCandidatePair(candidatePair, " / ", name => teamLabel(name, t)) : teamLabel(teamName, t);
}

function resolvePredictionCandidateNames(match: PredictionMatch, candidatePairs: Map<number, WorldCupSlotCandidatePair>): PredictionMatch {
    const homeTeam = resolveWorldCupCandidatePlaceholderName(match.home_team, candidatePairs);
    const awayTeam = resolveWorldCupCandidatePlaceholderName(match.away_team, candidatePairs);
    if (homeTeam === match.home_team && awayTeam === match.away_team) return match;
    return { ...match, home_team: homeTeam, away_team: awayTeam };
}

function headerTeam(id: number, sourceName: string, name: string, pair: WorldCupSlotCandidatePair | null, form: HeaderTeam["form"]): HeaderTeam {
    const candidates = pair ? (pair.winner ? [pair.winner] : [pair.home, pair.away]).map(({ teamId }) => ({ teamId })) : undefined;
    // A place without a team has no crest, page or star.
    return {
        id, name, favoriteKey: getTeamFavoriteKey(id > 0 ? id : null, sourceName),
        candidates: candidates ?? (isWorldCupPlaceholderTeamName(sourceName) ? [] : undefined), form,
    };
}

export async function generateMetadata({ params, searchParams }: PageProps): Promise<Metadata> {
    const resolvedParams = await params;
    const resolvedSearchParams = await searchParams;
    const eventId = parseInt(resolvedParams.id, 10);
    if (!Number.isFinite(eventId)) return { title: "Match" };
    const competitions = getAllCompetitions();
    const result = findMatchInCompetitions(eventId, competitions) ?? findMatchInTeamHistory(eventId);
    if (!result) return { title: "Match" };

    const requestedDate = normalizeReportDate(resolvedSearchParams.date);
    const reportDate = requestedDate || result.match.date.slice(0, 10);
    const predReport = reportDate ? loadPredictionReport(reportDate) : null;
    const worldCupCompetition = resolveWorldCupCompetition(result.competition, competitions);
    const contextCompetition = worldCupCompetition ?? result.competition;
    const competitionMatches = loadContextMatches(contextCompetition, reportDate?.slice(0, 4) ?? result.match.date.slice(0, 4));
    const metadataSeasonMatches = worldCupCompetition ? resolveSeasonMatches(result.match, competitionMatches) : competitionMatches;
    const selectedPredictionMatches = predReport?.matches ?? [];
    const nearbyPredictionMatches = worldCupCompetition && reportDate
        ? collectNearbyPredictionMatches(reportDate)
        : selectedPredictionMatches;
    const rawPredictionMatches = nearbyPredictionMatches.length > 0 ? nearbyPredictionMatches : selectedPredictionMatches;
    const predictionMatches = worldCupCompetition
        ? resolveWorldCupPredictionMatches(rawPredictionMatches, metadataSeasonMatches)
        : rawPredictionMatches;
    const selectedResolvedPredictionMatches = worldCupCompetition
        ? resolvedSelectedPredictionMatches(selectedPredictionMatches, predictionMatches)
        : selectedPredictionMatches;
    const selectedPredictionReport = predReport ? { ...predReport, matches: selectedResolvedPredictionMatches } : null;
    const predMatch = (selectedPredictionReport ? findPredictionMatch(selectedPredictionReport, eventId, result.match.home_team, result.match.away_team) : null) ??
        predictionMatches.find((item) => String(item.event_id) === String(eventId)) ??
        null;
    const teamIds = buildDisplayTeamIds(contextCompetition, metadataSeasonMatches, predictionMatches);
    const match = resolveReportBackedMatchTeams(result.match, predMatch, teamIds);
    const resolvedMetadataMatches = worldCupCompetition
        ? resolveReportBackedSeasonMatches(metadataSeasonMatches, predictionMatches, teamIds)
        : metadataSeasonMatches;
    const metadataFormat = worldCupCompetition ? detectWorldCupFormat(match, metadataSeasonMatches) : null;
    const metadataSlotByEventId = metadataFormat
        ? computeWorldCupBracketSlots(metadataSeasonMatches, metadataFormat)
        : new Map<number, number>();
    const metadataCandidatePairs = metadataFormat
        ? buildWorldCupSlotCandidatePairs(resolvedMetadataMatches, metadataSlotByEventId, predictionMatches)
        : new Map<number, WorldCupSlotCandidatePair>();
    const t = await getServerT();
    const metadataHomeTeam = displayTeamName(match.home_team, candidatePairForWinnerPlaceholder(match.home_team, metadataCandidatePairs), t);
    const metadataAwayTeam = displayTeamName(match.away_team, candidatePairForWinnerPlaceholder(match.away_team, metadataCandidatePairs), t);
    const matchResult = resolveSofascoreMatchResult(match, null);
    const score = matchResult.regularScore ? ` ${matchResult.regularScore.home}-${matchResult.regularScore.away}` : "";
    return {
        title: `${metadataHomeTeam} vs ${metadataAwayTeam}${score}`,
        description: `${metadataHomeTeam} vs ${metadataAwayTeam} - match statistics, predictions, and head-to-head`,
    };
}

export default async function Match({ params, searchParams }: PageProps) {
    const resolvedParams = await params;
    const resolvedSearchParams = await searchParams;
    const eventId = parseInt(resolvedParams.id, 10);
    const competitions = getAllCompetitions();
    const requestedDate = normalizeReportDate(resolvedSearchParams.date);
    const indexedResult = Number.isFinite(eventId) ? findMatchInCompetitions(eventId, competitions) : null;
    const teamHistoryResult = !indexedResult && Number.isFinite(eventId) ? findMatchInTeamHistory(eventId) : null;
    const initialDate = requestedDate || indexedResult?.match.date.slice(0, 10) || teamHistoryResult?.match.date.slice(0, 10) || null;
    const predReport = initialDate ? loadPredictionReport(initialDate) : null;
    const result = indexedResult ?? teamHistoryResult ?? (Number.isFinite(eventId) ? reportOnlyMatch(eventId, predReport, initialDate) : null);

    const locale = await getServerLocale();
    const t = getTranslations(locale);

    if (!result) {
        return (
            <div className="flex justify-center items-center min-h-[60vh] text-gray-500 dark:text-gray-400">
                <p className="text-xl">{t("match_not_found")}</p>
            </div>
        );
    }

    const { match: sourceMatch, competition } = result;
    const date = initialDate || sourceMatch.date.slice(0, 10);
    const worldCupCompetition = resolveWorldCupCompetition(competition, competitions);
    const matchEventSnapshot = loadMatchEventSnapshot(date, eventId);
    const matchLineupSnapshot = loadMatchLineupSnapshot(date, eventId);
    const contextCompetition = worldCupCompetition ?? competition;
    const competitionMatches = loadContextMatches(contextCompetition, date.slice(0, 4));
    const selectedPredictionMatches = predReport?.matches ?? [];
    const isWorldCupMatch = Boolean(worldCupCompetition);
    const rawWorldCupSeasonMatches = isWorldCupMatch
        ? resolveSeasonMatches(sourceMatch, competitionMatches)
        : [];
    const nearbyPredictionMatches = isWorldCupMatch ? collectNearbyPredictionMatches(date) : selectedPredictionMatches;
    const rawPredictionMatches = nearbyPredictionMatches.length > 0 ? nearbyPredictionMatches : selectedPredictionMatches;
    const predictionMatches = isWorldCupMatch
        ? resolveWorldCupPredictionMatches(rawPredictionMatches, rawWorldCupSeasonMatches)
        : rawPredictionMatches;
    const selectedResolvedPredictionMatches = isWorldCupMatch
        ? resolvedSelectedPredictionMatches(selectedPredictionMatches, predictionMatches)
        : selectedPredictionMatches;
    const selectedPredictionReport = predReport ? { ...predReport, matches: selectedResolvedPredictionMatches } : null;
    const displayTeamIds = buildDisplayTeamIds(contextCompetition, rawWorldCupSeasonMatches.length > 0 ? rawWorldCupSeasonMatches : competitionMatches, predictionMatches);
    const predMatch = (selectedPredictionReport ? findPredictionMatch(selectedPredictionReport, eventId, sourceMatch.home_team, sourceMatch.away_team) : null) ??
        predictionMatches.find((item) => String(item.event_id) === String(eventId)) ??
        null;
    const match = resolveReportBackedMatchTeams(sourceMatch, predMatch, displayTeamIds);
    const resolvedCompetitionMatches = isWorldCupMatch
        ? resolveReportBackedSeasonMatches(rawWorldCupSeasonMatches, predictionMatches, displayTeamIds)
        : competitionMatches;
    const sameSeasonMatches = isWorldCupMatch
        ? resolvedCompetitionMatches
        : resolveSeasonMatches(match, resolvedCompetitionMatches);
    const worldCupFormat = isWorldCupMatch
        ? detectWorldCupFormat(match, rawWorldCupSeasonMatches)
        : null;
    const knockoutSlotByEventId = worldCupFormat
        ? computeWorldCupBracketSlots(rawWorldCupSeasonMatches, worldCupFormat)
        : new Map<number, number>();
    const worldCupSlotCandidatePairs = worldCupFormat
        ? buildWorldCupSlotCandidatePairs(sameSeasonMatches, knockoutSlotByEventId, predictionMatches)
        : new Map<number, WorldCupSlotCandidatePair>();
    const homeCandidatePair = candidatePairForWinnerPlaceholder(match.home_team, worldCupSlotCandidatePairs);
    const awayCandidatePair = candidatePairForWinnerPlaceholder(match.away_team, worldCupSlotCandidatePairs);
    const displayHomeTeam = displayTeamName(match.home_team, homeCandidatePair, t);
    const displayAwayTeam = displayTeamName(match.away_team, awayCandidatePair, t);
    const displayPredMatch = predMatch && (hasMatchForecast(predMatch) || latestRecordMarkets(predMatch)) ? resolvePredictionCandidateNames(predMatch, worldCupSlotCandidatePairs) : null;
    const leagueTableContext = competition.compType === "league" ? resolveLeagueTableContext(sameSeasonMatches) : null;
    const leagueStandings = leagueTableContext
        ? computeStandings(leagueTableContext.standingsMatches)
        : [];
    const leaguePlayoffMatches = leagueTableContext
        ? resolvePlayoffContextMatches(match, sameSeasonMatches, leagueTableContext.regularTeamIds)
        : [];

    const analysisReport = loadAnalysisReport(date);

    const analysisKey = `${match.home_team.toLowerCase().replace(/\s+/g, "_")}_vs_${match.away_team.toLowerCase().replace(/\s+/g, "_")}`;
    const sourceAnalysisKey = `${sourceMatch.home_team.toLowerCase().replace(/\s+/g, "_")}_vs_${sourceMatch.away_team.toLowerCase().replace(/\s+/g, "_")}`;
    const rawAnalysis = analysisReport?.matches?.[analysisKey] ?? analysisReport?.matches?.[sourceAnalysisKey] ?? null;
    const { displayStatus, displayHomeScore, displayAwayScore, normalTimeScore, penaltyScore, wentToExtraTime, decidedByPenalties, actualResult, isFinished } = resolveMatchDisplayState(match, predMatch);
    const penaltyWinnerName = decidedByPenalties && actualResult
        ? (actualResult === "HOME" ? displayHomeTeam : actualResult === "AWAY" ? displayAwayTeam : null)
        : null;
    const isInProgress = displayStatus === "inprogress";
    const matchStats = isFinished ? buildMatchStats(match) : [];

    const isInternationalMatch = competition.compType === "international";
    const competitionFinishedMatches: SofascoreMatch[] = [];
    const formMatches: SofascoreMatch[] = [];
    const formTeams = new Set([match.home_team_id, match.away_team_id].filter(validTeamId));
    for (const comp of competitions) {
        const allMatches = comp.dataPath === competition.dataPath ? competitionMatches : loadAllSeasons(comp);
        if (comp.compType === "league" && formTeams.size) {
            formMatches.push(...allMatches.filter(m => formTeams.has(m.home_team_id) || formTeams.has(m.away_team_id)));
        }
        competitionFinishedMatches.push(...allMatches.filter((m) =>
            isFinishedMatchStatus(m.status) &&
            m.event_id !== eventId &&
            m.date < match.date
        ));
    }
    const teamHistoryMatches = Array.from(formTeams).flatMap(teamId =>
        loadTeamHistory(teamId).filter((m) =>
            isFinishedMatchStatus(m.status) &&
            m.event_id !== eventId &&
            m.date < match.date
        ));
    const uniqueFinishedMatches = Array.from(
        [...competitionFinishedMatches, ...teamHistoryMatches].reduce((map, m) => { map.set(m.event_id, m); return map; }, new Map<number, SofascoreMatch>()).values()
    ).sort((a, b) => b.date.localeCompare(a.date));
    const recentHistoryMatches = isInternationalMatch
        ? Array.from(teamHistoryMatches.reduce((map, m) => { map.set(m.event_id, m); return map; }, new Map<number, SofascoreMatch>()).values())
            .sort((a, b) => b.date.localeCompare(a.date))
        : uniqueFinishedMatches;
    const h2h = formTeams.size !== 2 ? [] : uniqueFinishedMatches.filter((m) =>
        (m.home_team_id === match.home_team_id && m.away_team_id === match.away_team_id) ||
        (m.home_team_id === match.away_team_id && m.away_team_id === match.home_team_id)
    ).slice(0, 10);
    const homeRecent = !validTeamId(match.home_team_id) ? [] : recentHistoryMatches.filter((m) =>
        m.home_team_id === match.home_team_id || m.away_team_id === match.home_team_id
    ).slice(0, 10);
    const awayRecent = !validTeamId(match.away_team_id) ? [] : recentHistoryMatches.filter((m) =>
        m.home_team_id === match.away_team_id || m.away_team_id === match.away_team_id
    ).slice(0, 10);
    const analysis = repairMatchAnalysis(rawAnalysis, match, homeRecent, awayRecent);
    const h2hStats = { homeWins: 0, draws: 0, awayWins: 0 };
    for (const m of h2h) {
        const homeIsHome = m.home_team_id === match.home_team_id;
        const result = resolveSofascoreMatchResult(m, null).actualResult;
        if (result === "HOME") {
            if (homeIsHome) h2hStats.homeWins++;
            else h2hStats.awayWins++;
        } else if (result === "AWAY") {
            if (homeIsHome) h2hStats.awayWins++;
            else h2hStats.homeWins++;
        } else if (result === "DRAW") {
            h2hStats.draws++;
        }
    }

    const backParams = new URLSearchParams({ date });
    if (resolvedSearchParams.view === "fixtures") backParams.set("view", "fixtures");
    if (resolvedSearchParams.favorites === "1") backParams.set("favorites", "1");
    const kickoff = predMatch?.start_timestamp ? new Date(predMatch.start_timestamp * 1000)
        : !/^\d{1,2}:\d{2}$/.test(predMatch?.start_time ?? "") && /T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(match.date) ? new Date(match.date) : null;
    const hasKickoff = kickoff && Number.isFinite(kickoff.getTime());
    const kickoffParts = hasKickoff ? new Intl.DateTimeFormat(locale, {
        hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Europe/Warsaw", timeZoneName: "short",
    }).formatToParts(kickoff) : [];
    const part = (type: string) => kickoffParts.find(item => item.type === type)?.value;
    const kickoffTime = hasKickoff ? `${part("hour")}:${part("minute")}` : predMatch?.start_time?.match(/^\d{1,2}:\d{2}$/)?.[0];
    const zone = part("timeZoneName");
    const dayLabel = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Warsaw" })
        .format(hasKickoff ? kickoff : new Date(match.date.slice(0, 10)));
    const score90 = scoreAfter90({ isFinished, normalTimeScore, wentToExtraTime, decidedByPenalties },
        displayHomeScore != null && displayAwayScore != null ? { home: displayHomeScore, away: displayAwayScore } : null);
    const after90 = wentToExtraTime || decidedByPenalties;
    const finalScore = displayHomeScore != null && displayAwayScore != null && (isFinished || isInProgress)
        ? { home: displayHomeScore, away: displayAwayScore } : null;
    const statusText = isFinished ? (wentToExtraTime ? t("match_after_extra_time") : null) : isInProgress ? t("live") :
        displayStatus === "upcoming" ? null : t(displayStatus === "postponed" || displayStatus === "canceled" ? displayStatus : "match_status_unknown");
    const headerNotes = [
        statusText,
        wentToExtraTime && normalTimeScore ? `${t("match_after_90")} ${normalTimeScore.home}:${normalTimeScore.away}` : null,
        penaltyScore ? `${t("match_penalties")} ${penaltyScore.home}:${penaltyScore.away}` : null,
        penaltyWinnerName && t("won_on_penalties").replace("{team}", penaltyWinnerName),
        isFinished && match.home_score_ht != null && match.away_score_ht != null ? `${t("match_at_half_time")} ${match.home_score_ht}:${match.away_score_ht}` : null,
        [dayLabel, finalScore && kickoffTime, zone].filter(Boolean).join(", "),
    ].filter((note): note is string => Boolean(note));

    const homeForm = recentLeagueForm(formMatches, match, match.home_team_id);
    const awayForm = recentLeagueForm(formMatches, match, match.away_team_id);
    const hasLineups = matchLineupSnapshot && (["home", "away"] as const).some(side =>
        matchLineupSnapshot[side].starters.length + matchLineupSnapshot[side].substitutes.length > 0);
    const hasTimeline = Boolean(matchEventSnapshot && groupTimelineEvents(matchEventSnapshot.events).length);
    const lineupsTab: MatchTab | null = hasLineups ? {
        key: "lineups", label: t("match_tab_lineups"),
        content: <MatchLineups snapshot={matchLineupSnapshot} homeTeam={displayHomeTeam} awayTeam={displayAwayTeam} />,
    } : null;
    const courseTab: MatchTab | null = hasTimeline || matchStats.length > 0 ? {
        key: "course", label: t(hasTimeline ? "match_tab_course" : "match_tab_stats"),
        content: <>
            {matchEventSnapshot && <MatchTimeline snapshot={matchEventSnapshot} homeTeam={displayHomeTeam} awayTeam={displayAwayTeam} />}
            {matchStats.length > 0 && finalScore && <MatchStatistics stats={matchStats} score={finalScore}
                homeTeam={displayHomeTeam} awayTeam={displayAwayTeam} locale={locale} t={t} />}
        </>,
    } : null;
    const teamsTab: MatchTab = {
        key: "teams", label: t("match_tab_teams"),
        content: <TeamsPanel homeTeam={displayHomeTeam} awayTeam={displayAwayTeam} homeForm={homeForm} awayForm={awayForm}
            homeStanding={leagueStandings.find(row => row.teamId === match.home_team_id)}
            awayStanding={leagueStandings.find(row => row.teamId === match.away_team_id)}
            analysis={analysis} finished={isFinished} locale={locale} t={t}
            games={h2h.length + homeRecent.length + awayRecent.length > 0 && <MatchGames homeTeam={displayHomeTeam} awayTeam={displayAwayTeam}
                homeTeamId={match.home_team_id} awayTeamId={match.away_team_id}
                h2h={h2h.map(toHistoryItem)} homeRecent={homeRecent.map(toHistoryItem)} awayRecent={awayRecent.map(toHistoryItem)}
                h2hStats={h2hStats} />}
            table={leagueStandings.length > 0 && <LeagueTableExcerpt standings={leagueStandings}
                homeTeamId={match.home_team_id} awayTeamId={match.away_team_id} leagueName={competition.name} leagueSlug={competition.slug}
                playoffMatches={leaguePlayoffMatches} locale={locale} t={t} />} />,
    };
    const forecastTab: MatchTab | null = !displayPredMatch ? null : isFinished ? {
        key: "check", label: t("match_tab_check"),
        content: <ForecastCheck homeTeam={displayHomeTeam} awayTeam={displayAwayTeam} score90={score90} after90={after90} />,
    } : { key: "markets", label: t("match_tab_markets"), content: <ForecastMarkets /> };
    const modelsTab: MatchTab | null = displayPredMatch ? {
        key: "models", label: t("match_tab_models"),
        content: <ModelsPanel status={displayStatus} score90={score90}
            history={forecastRecords(predMatch).length > 1 && <PrematchForecastHistory match={predMatch} />} />,
    } : null;
    const tabs = (isFinished ? [lineupsTab, courseTab, forecastTab, modelsTab, teamsTab]
        : isInProgress ? [courseTab, lineupsTab, teamsTab, forecastTab, modelsTab]
            : [teamsTab, lineupsTab, forecastTab, modelsTab, courseTab]).filter((tab): tab is MatchTab => tab !== null);

    const content = <>
        <section className={s.stage}><div className={s.width}>
            <nav aria-label={t("match_path")} className={s.path}>
                <Link href={`/?${backParams}#match-${eventId}`} prefetch={false}><span aria-hidden="true">‹ </span>{t("matchday_schedule")}</Link>
                <span>
                    <Link href={`/league/${competition.slug}`} prefetch={false}>{competitionName(competition, t)}</Link>
                    {match.round > 0 && `, ${t(competition.compType === "league" ? "match_league_round" : "match_cup_round")} ${match.round}`}
                </span>
            </nav>
            <MatchHeader home={headerTeam(match.home_team_id, match.home_team, displayHomeTeam, homeCandidatePair, homeForm.results)}
                away={headerTeam(match.away_team_id, match.away_team, displayAwayTeam, awayCandidatePair, awayForm.results)}
                main={finalScore ? `${finalScore.home}:${finalScore.away}` : kickoffTime ?? "–"} notes={headerNotes} />
            {displayPredMatch ? <ForecastPitch homeTeam={displayHomeTeam} awayTeam={displayAwayTeam} status={displayStatus}
                score90={score90} after90={after90} buckets={loadConsensusConfidenceBuckets()} />
                : <p className={s.noForecast}>{t("match_no_forecast")}</p>}
        </div></section>
        <div className={`${s.width} ${s.details}`}>
            <MatchTabs tabs={tabs} />
            {isWorldCupMatch && worldCupFormat && <TournamentContext
                matches={sameSeasonMatches}
                slotByEventId={knockoutSlotByEventId}
                format={worldCupFormat}
                currentMatch={match}
                competitionSlug={contextCompetition.slug}
                predictionMatches={predictionMatches}
                locale={locale}
                t={t}
            />}
        </div>
    </>;

    return <div className={s.page}>
        {displayPredMatch ? <MatchPredictionVariantProvider key={displayPredMatch.id} match={displayPredMatch} matchFinished={isFinished}>
            {content}
        </MatchPredictionVariantProvider> : content}
    </div>;
}
