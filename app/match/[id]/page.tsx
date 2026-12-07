import Link from "next/link";
import type { Metadata } from "next";
import { getAllCompetitions, resolveCompetitionByDataPath, type Competition } from "@/app/util/league/leagueRegistry";
import { buildMatchLookupMaps, computeStandings, findMatchInCompetitions, findMatchInTeamHistory, listSeasonFiles, loadAllSeasons, loadSeasonMatches, loadTeamHistory, loadUpcomingMatches, resolveLeagueTableContext } from "@/app/util/data/dataService";
import { getMatchPrediction, loadPredictionReport, loadAnalysisReport, loadMatchEventSnapshot, loadMatchLineupSnapshot } from "@/app/util/data/predictionService";
import type { SofascoreMatch } from "@/types/sofascore";
import type { PredictionMatch, PredictionReport } from "@/types/predictions";
import CompactLeagueTable from "./CompactLeagueTable";
import MatchPredictions from "./MatchPredictions";
import MatchForecastSummary from "./MatchForecastSummary";
import TeamLogo from "@/app/components/common/TeamLogo";
import MatchStatistics from "./MatchStatistics";
import { getServerLocale } from "@/app/util/i18n/getLocale";
import { getTranslations } from "@/app/util/i18n/translations";
import { normalizeReportDate } from "@/app/util/data/dateUtils";
import { isFinishedMatchStatus } from "@/app/util/data/matchStatus";
import MatchPredictionVariantProvider from "./MatchPredictionVariantProvider";
import OtherForecastMarkets from "./OtherForecastMarkets";
import LeagueForm from "./LeagueForm";
import MatchHistoryTabs, { type MatchHistoryItem } from "./MatchHistoryTabs";
import PostMatchInsights from "./PostMatchInsights";
import MarketSettlement from "./MarketSettlement";
import PredictionTriangle from "./PredictionTriangle";
import TeamRadar from "./TeamRadar";
import MatchTimeline from "./MatchTimeline";
import MatchLineups from "./MatchLineups";
import MatchDisclosure from "./MatchDisclosure";
import PreMatchAnalysis from "./PreMatchAnalysis";
import TournamentContext from "./TournamentContext";
import { computeWorldCupBracketSlots, detectWorldCupFormat } from "./bracketConfig";
import { findPredictionMatch, hasMatchForecast, repairMatchAnalysis, resolveMatchDisplayState } from "./matchData";
import { parseScorePair, resolveSofascoreMatchResult } from "@/app/util/predictions/matchResult";
import { buildWorldCupSlotCandidatePairs, candidatePairForWinnerPlaceholder, formatWorldCupSlotCandidatePair, resolveWorldCupCandidatePlaceholderName, resolveWorldCupPredictionMatches, type WorldCupSlotCandidatePair } from "@/app/util/predictions/worldCupSlotResolver";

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

function buildMatchStats(m: SofascoreMatch): { type: string; homeValue: number; awayValue: number }[] {
    const raw = m as unknown as Record<string, unknown>;
    const stats: { type: string; homeValue: number; awayValue: number }[] = [];
    for (const { label, homeKeys, awayKeys } of STAT_MAP) {
        const hVal = readStatValue(raw, homeKeys);
        const aVal = readStatValue(raw, awayKeys);
        if (hVal !== null || aVal !== null) {
            stats.push({ type: label, homeValue: hVal ?? 0, awayValue: aVal ?? 0 });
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
    const competitionName = competition.name.toLowerCase();
    if (!competitionName.includes("world cup")) return null;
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

function displayTeamName(teamName: string, candidatePair: WorldCupSlotCandidatePair | null): string {
    return candidatePair ? formatWorldCupSlotCandidatePair(candidatePair, " / ") : teamName;
}

function resolvePredictionCandidateNames(match: PredictionMatch, candidatePairs: Map<number, WorldCupSlotCandidatePair>): PredictionMatch {
    const homeTeam = resolveWorldCupCandidatePlaceholderName(match.home_team, candidatePairs);
    const awayTeam = resolveWorldCupCandidatePlaceholderName(match.away_team, candidatePairs);
    if (homeTeam === match.home_team && awayTeam === match.away_team) return match;
    return { ...match, home_team: homeTeam, away_team: awayTeam };
}

function MatchHeaderTeam({ teamId, teamName, candidatePair }: { teamId: number; teamName: string; candidatePair: WorldCupSlotCandidatePair | null }) {
    const label = displayTeamName(teamName, candidatePair);
    return (
        <div className="flex min-w-0 flex-col items-center gap-2 sm:flex-row sm:justify-center sm:gap-3">
            <div className="flex shrink-0 items-center justify-center">
                {candidatePair?.winner ? (
                    <TeamLogo
                        teamId={candidatePair.winner.teamId}
                        alt={candidatePair.winner.teamName}
                        size={96}
                        loading="eager"
                        className="h-10 w-10 object-contain sm:h-12 sm:w-12"
                    />
                ) : candidatePair ? (
                    <div className="flex items-center justify-center -space-x-3" title={label}>
                        <span className="flex h-9 w-9 items-center justify-center">
                            <TeamLogo
                                teamId={candidatePair.home.teamId}
                                alt={candidatePair.home.teamName}
                                size={80}
                                loading="eager"
                                className="h-full w-full object-contain"
                            />
                        </span>
                        <span className="flex h-9 w-9 items-center justify-center">
                            <TeamLogo
                                teamId={candidatePair.away.teamId}
                                alt={candidatePair.away.teamName}
                                size={80}
                                loading="eager"
                                className="h-full w-full object-contain"
                            />
                        </span>
                    </div>
                ) : (
                    <TeamLogo
                        teamId={teamId}
                        alt={teamName}
                        size={96}
                        loading="eager"
                        className="h-10 w-10 object-contain sm:h-12 sm:w-12"
                    />
                )}
            </div>
            <span className="min-w-0 break-words text-center text-base font-semibold leading-tight sm:text-xl">
                {label}
            </span>
        </div>
    );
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
    const metadataHomeTeam = displayTeamName(match.home_team, candidatePairForWinnerPlaceholder(match.home_team, metadataCandidatePairs));
    const metadataAwayTeam = displayTeamName(match.away_team, candidatePairForWinnerPlaceholder(match.away_team, metadataCandidatePairs));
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
    const displayHomeTeam = displayTeamName(match.home_team, homeCandidatePair);
    const displayAwayTeam = displayTeamName(match.away_team, awayCandidatePair);
    const displayPredMatch = predMatch && hasMatchForecast(predMatch) ? resolvePredictionCandidateNames(predMatch, worldCupSlotCandidatePairs) : null;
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
    const { displayStatus, displayHomeScore, displayAwayScore, normalTimeScore, extraTimeScore, penaltyScore, wentToExtraTime, decidedByPenalties, actualResult, isFinished } = resolveMatchDisplayState(match, predMatch);
    const finishedStatusLabel = penaltyScore ? t("penalties") : wentToExtraTime ? "AET" : t("full_time");
    const penaltyWinnerName = decidedByPenalties && actualResult
        ? (actualResult === "HOME" ? match.home_team : actualResult === "AWAY" ? match.away_team : null)
        : null;
    const isInProgress = displayStatus === "inprogress";
    const matchStats = isFinished ? buildMatchStats(match) : [];
    const rawMatch = match as unknown as Record<string, unknown>;
    const actualXgHome = readStatValue(rawMatch, ["home_expectedgoals", "home_xg"]);
    const actualXgAway = readStatValue(rawMatch, ["away_expectedgoals", "away_xg"]);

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
    const displayXgHome = isFinished
        ? actualXgHome ?? analysis?.goals?.expected_goals_home
        : analysis?.goals?.expected_goals_home ?? actualXgHome;
    const displayXgAway = isFinished
        ? actualXgAway ?? analysis?.goals?.expected_goals_away
        : analysis?.goals?.expected_goals_away ?? actualXgAway;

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
    const kickoffLabel = hasKickoff ? new Intl.DateTimeFormat(locale, {
        hour: "2-digit", minute: "2-digit", timeZone: "Europe/Warsaw", timeZoneName: "short",
    }).format(kickoff) : predMatch?.start_time?.match(/^\d{1,2}:\d{2}$/)?.[0];
    const dayLabel = hasKickoff ? new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Warsaw" }).format(kickoff) : match.date.slice(0, 10);
    const score90 = !isFinished ? null : normalTimeScore ?? (!wentToExtraTime && !decidedByPenalties && displayHomeScore != null && displayAwayScore != null
        ? { home: displayHomeScore, away: displayAwayScore } : null);
    const content = (
        <>
            <div className="mb-3 flex flex-wrap items-center gap-2 text-sm text-gray-600 dark:text-gray-400">
                <Link href={`/?${backParams}#match-${eventId}`} prefetch={false} className="hover:underline">{t("matchday_schedule")}</Link>
                <span>/</span>
                <Link href={`/league/${competition.slug}`} prefetch={false} className="hover:underline">{competition.name}</Link>
                {match.round > 0 && (
                    <>
                        <span>/</span>
                        <span className="text-gray-700 dark:text-gray-300">{t("round_label")} {match.round}</span>
                    </>
                )}
            </div>

            <header className="border-y border-gray-200 py-4 dark:border-gray-700">
                    <h1 className="sr-only">{displayHomeTeam} vs {displayAwayTeam}</h1>
                    <div className="mb-3 text-center text-sm text-gray-600 dark:text-gray-400">
                        {dayLabel}{kickoffLabel && <> · {kickoffLabel}</>}
                    </div>

                    <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 sm:gap-8">
                        <MatchHeaderTeam teamId={match.home_team_id} teamName={match.home_team} candidatePair={homeCandidatePair} />

                        <div className="flex min-w-[74px] flex-col items-center gap-2 sm:min-w-[120px]">
                            {isFinished ? (
                                <>
                                    <span className="text-3xl font-bold sm:text-5xl">
                                        {displayHomeScore} - {displayAwayScore}
                                    </span>
                                    <span className="rounded-full bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white sm:px-3 sm:text-xs">
                                        {finishedStatusLabel}
                                    </span>
                                    {wentToExtraTime && normalTimeScore && (
                                        <span className="text-xs font-semibold text-gray-500 dark:text-gray-400">
                                            90&apos;: {normalTimeScore.home} - {normalTimeScore.away}
                                        </span>
                                    )}
                                    {wentToExtraTime && extraTimeScore && (extraTimeScore.home !== 0 || extraTimeScore.away !== 0) && (
                                        <span className="text-xs font-semibold text-gray-500 dark:text-gray-400">
                                            ET: {extraTimeScore.home} - {extraTimeScore.away}
                                        </span>
                                    )}
                                    {penaltyScore && (
                                        <span className="text-xs font-semibold text-gray-500 dark:text-gray-400">
                                            {t("penalties")} {penaltyScore.home} - {penaltyScore.away}
                                        </span>
                                    )}
                                    {penaltyWinnerName && (
                                        <span className="mt-0.5 max-w-[180px] rounded-full border border-amber-400/40 bg-amber-400/10 px-2.5 py-1 text-center text-[11px] font-bold leading-tight text-amber-600 dark:text-amber-300">
                                            {penaltyWinnerName} {t("won_on_penalties")}
                                        </span>
                                    )}
                                    {match.home_score_ht != null && match.away_score_ht != null && (
                                        <span className="text-xs text-gray-400 dark:text-gray-500">
                                            {t("half_time")}: {match.home_score_ht} - {match.away_score_ht}
                                        </span>
                                    )}
                                </>
                            ) : isInProgress ? (
                                <>
                                    <span className="text-3xl font-bold tabular-nums sm:text-5xl">
                                        {displayHomeScore != null && displayAwayScore != null
                                            ? `${displayHomeScore} - ${displayAwayScore}`
                                            : "vs"}
                                    </span>
                                    <span className="rounded-full border border-rose-400/40 bg-rose-400/10 px-2.5 py-1 text-[11px] font-bold uppercase text-rose-500 dark:text-rose-300 sm:px-3 sm:text-xs">
                                        {t("live")}
                                    </span>
                                </>
                            ) : (
                                <>
                                    <span className="text-2xl font-semibold text-emerald-400 sm:text-3xl">vs</span>
                                    <span className="text-center text-xs text-gray-500 dark:text-gray-400 sm:text-sm">
                                        {t(displayStatus === "postponed" || displayStatus === "canceled" ? displayStatus : displayStatus === "upcoming" ? "not_started" : displayStatus === "finished" ? "full_time" : "match_status_unknown")}
                                    </span>
                                </>
                            )}
                        </div>

                        <MatchHeaderTeam teamId={match.away_team_id} teamName={match.away_team} candidatePair={awayCandidatePair} />
                    </div>
            </header>
            <MatchForecastSummary match={predMatch} status={displayStatus} score90={score90} locale={locale} />
            <LeagueForm history={formMatches} fixture={match} t={t} />
            {displayPredMatch && <>
                <OtherForecastMarkets />
                <MatchPredictions>
                    <PredictionTriangle homeTeam={displayHomeTeam} awayTeam={displayAwayTeam} actualResult={isFinished ? actualResult : null} />
                </MatchPredictions>
                {isFinished && <MarketSettlement />}
            </>}
            {matchEventSnapshot && <MatchTimeline snapshot={matchEventSnapshot} homeTeam={displayHomeTeam} awayTeam={displayAwayTeam} />}
            {matchLineupSnapshot && (matchLineupSnapshot.home.starters.length + matchLineupSnapshot.away.starters.length +
                matchLineupSnapshot.home.substitutes.length + matchLineupSnapshot.away.substitutes.length > 0) && (
                <MatchDisclosure label={t("match_lineups")}>
                    <MatchLineups snapshot={matchLineupSnapshot} homeTeam={displayHomeTeam} awayTeam={displayAwayTeam}
                        homeTeamId={match.home_team_id} awayTeamId={match.away_team_id} />
                </MatchDisclosure>
            )}
            {leagueStandings.length > 0 && <MatchDisclosure label={t("league_table")}>
                <CompactLeagueTable standings={leagueStandings} homeTeamId={match.home_team_id} awayTeamId={match.away_team_id}
                    leagueSlug={competition.slug} season={match.season || date || match.date}
                    playoffMatches={leaguePlayoffMatches} regularTeamIds={leagueTableContext?.regularTeamIds}
                    currentMatchId={match.event_id} t={t} />
            </MatchDisclosure>}
            {analysis && <>
                <PreMatchAnalysis analysis={analysis} />
                <TeamRadar analysis={analysis} homeTeam={displayHomeTeam} awayTeam={displayAwayTeam} />
            </>}
            {matchStats.length > 0 && <MatchDisclosure label={t("match_statistics")}>
                <MatchStatistics stats={matchStats} />
                {actualResult && displayHomeScore != null && displayAwayScore != null && (
                    <PostMatchInsights homeTeam={displayHomeTeam} awayTeam={displayAwayTeam}
                        homeScore={displayHomeScore} awayScore={displayAwayScore} actualResult={actualResult}
                        stats={matchStats} xgHome={displayXgHome ?? null} xgAway={displayXgAway ?? null} />
                )}
            </MatchDisclosure>}
            {(h2h.length > 0 || homeRecent.length > 0 || awayRecent.length > 0) && <MatchDisclosure label={t("match_center_history")}>
                <MatchHistoryTabs homeTeam={displayHomeTeam} awayTeam={displayAwayTeam}
                    homeTeamId={match.home_team_id} awayTeamId={match.away_team_id}
                    h2h={h2h.map(toHistoryItem)} homeRecent={homeRecent.map(toHistoryItem)} awayRecent={awayRecent.map(toHistoryItem)}
                    h2hStats={h2hStats} />
            </MatchDisclosure>}

            {isWorldCupMatch && worldCupFormat && (
                <div className="mt-6">
                    <TournamentContext
                        matches={sameSeasonMatches}
                        slotByEventId={knockoutSlotByEventId}
                        format={worldCupFormat}
                        currentMatch={match}
                        competitionSlug={contextCompetition.slug}
                        predictionMatches={predictionMatches}
                        t={t}
                    />
                </div>
            )}
        </>
    );

    return (
        <div className="mx-auto flex w-full max-w-[1224px] flex-col px-3 py-5 text-gray-900 dark:text-white sm:px-6 sm:py-8">
            {displayPredMatch ? (
                <MatchPredictionVariantProvider key={displayPredMatch.id} match={displayPredMatch} matchFinished={isFinished}>
                    {content}
                </MatchPredictionVariantProvider>
            ) : (
                content
            )}
        </div>
    );
}
