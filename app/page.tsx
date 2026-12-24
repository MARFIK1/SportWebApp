import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { listReportDates, loadPredictionReport } from "./util/data/predictionService";
import { getCompetitionDisplayGroup, resolveCompetitionByDataPath, type Competition } from "./util/league/leagueRegistry";
import { buildMatchLookupMaps, findMatchInCompetitions } from "./util/data/dataService";
import MatchdayPreview from "./components/home/MatchdayPreview";
import { getServerLocale } from "./util/i18n/getLocale";
import { getTranslations } from "./util/i18n/translations";
import { expandYmdDateRange, isWithinAppDataCutoff, normalizeReportDate, todayYmd } from "./util/data/dateUtils";
import type { PredictionMatch } from "@/types/predictions";
import { formatScorePair, resolveSofascoreMatchResult } from "./util/predictions/matchResult";
import { isWorldCupPlaceholderTeamName } from "./util/predictions/worldCupSlotNames";
import { resolveWorldCupReportMatches } from "./util/predictions/worldCupSlotResolver";

export const metadata: Metadata = {
    title: "Home",
    description: "Daily football matches with ML predictions across 44 competitions: results, consensus picks, and model accuracy for each fixture.",
};

interface PageProps {
    searchParams: Promise<{ date?: string; view?: string; favorites?: string }>;
}

const REPORT_DAYS_PAST = 30;
const DAILY_DATE_WINDOW_DAYS = 1;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

function parseDateUtc(date: string): number {
    return Date.parse(`${date}T12:00:00Z`);
}

function formatDateUtc(time: number): string {
    return new Date(time).toISOString().slice(0, 10);
}

function getDayOffset(date: string, todayIso: string): number | null {
    const dateTime = parseDateUtc(date);
    const todayTime = parseDateUtc(todayIso);
    if (!Number.isFinite(dateTime) || !Number.isFinite(todayTime)) return null;

    return Math.round((dateTime - todayTime) / MS_PER_DAY);
}

function isInReportDateWindow(date: string, todayIso: string): boolean {
    const offset = getDayOffset(date, todayIso);
    return offset !== null && offset >= -REPORT_DAYS_PAST;
}

function addDailyDateWindow(expandedDates: Set<string>, anchor: string) {
    const baseTime = parseDateUtc(anchor);
    if (!Number.isFinite(baseTime)) return;

    for (let offset = -DAILY_DATE_WINDOW_DAYS; offset <= DAILY_DATE_WINDOW_DAYS; offset += 1) {
        expandedDates.add(formatDateUtc(baseTime + offset * MS_PER_DAY));
    }
}

function selectCalendarDate(dates: string[], requestedDate: string | null, todayIso: string): string {
    if (requestedDate && dates.includes(requestedDate)) return requestedDate;
    if (dates.includes(todayIso)) return todayIso;
    return dates[dates.length - 1] || todayIso || "";
}

function getDatePickerDates(dates: string[], todayIso: string, requestedDate: string | null): string[] {
    const reportDates = dates.filter((date) => isInReportDateWindow(date, todayIso));
    const expandedDates = new Set(reportDates);
    addDailyDateWindow(expandedDates, todayIso);
    const offset = requestedDate && getDayOffset(requestedDate, todayIso);
    if (requestedDate && typeof offset === "number" && offset >= -REPORT_DAYS_PAST && offset <= DAILY_DATE_WINDOW_DAYS) {
        expandedDates.add(requestedDate);
    }

    return expandYmdDateRange(Array.from(expandedDates)).filter(isWithinAppDataCutoff);
}

function hasConfirmedTeams(match: PredictionMatch): boolean {
    return !isWorldCupPlaceholderTeamName(match.home_team) && !isWorldCupPlaceholderTeamName(match.away_team);
}
function enrichPredictionMatchTiming(match: PredictionMatch, competitions: Competition[]): PredictionMatch {
    const eventId = typeof match.event_id === "number" ? match.event_id : null;
    if (eventId === null) return match;

    const sourceMatch = findMatchInCompetitions(eventId, competitions)?.match;
    if (!sourceMatch) return match;

    const state = resolveSofascoreMatchResult(sourceMatch, match);
    if (!state.wentToExtraTime) return match;

    return {
        ...match,
        actual_extra_time_score: state.extraTimeScore ? formatScorePair(state.extraTimeScore) : match.actual_extra_time_score ?? null,
        actual_normal_time_score: state.normalTimeScore ? formatScorePair(state.normalTimeScore) : match.actual_normal_time_score ?? null,
    };
}
export default async function Home({ searchParams }: PageProps) {
    const resolvedSearchParams = await searchParams;
    const view = resolvedSearchParams.view === "fixtures" ? "fixtures" : "analysis";
    const favoritesOnly = resolvedSearchParams.favorites === "1";
    const dates = listReportDates();
    const requestedDate = normalizeReportDate(resolvedSearchParams.date);
    const todayIso = todayYmd();
    const datePickerDates = getDatePickerDates(dates, todayIso, requestedDate);
    const selectedDate = selectCalendarDate(datePickerDates, requestedDate, todayIso);
    if (requestedDate && requestedDate !== selectedDate) redirect(`/?date=${selectedDate}&view=${view}${favoritesOnly ? "&favorites=1" : ""}`);

    const report = selectedDate && dates.includes(selectedDate) ? loadPredictionReport(selectedDate) : null;

    if (!selectedDate || datePickerDates.length === 0) {
        const t = getTranslations(await getServerLocale());
        return (
            <div className="flex flex-col items-center justify-center min-h-[60vh] text-gray-500 dark:text-gray-400">
                <p className="text-xl">{t("no_data")}</p>
            </div>
        );
    }

    const rawReportMatches = report?.matches ?? [];
    const leagueDataPaths = Array.from(new Set(rawReportMatches.map((m) => `${m.comp_type}/${m.league}`)));
    const competitions = leagueDataPaths.flatMap((dataPath) => {
        const comp = resolveCompetitionByDataPath(dataPath);
        return comp ? [comp] : [];
    });
    const { teamIds, eventIds } = buildMatchLookupMaps(competitions);
    const reportMatches = resolveWorldCupReportMatches(rawReportMatches, competitions, dates, selectedDate)
        .filter(hasConfirmedTeams);
    const matches = reportMatches.map((match) => enrichPredictionMatchTiming(match, competitions));
    const matchesByLeague: Record<string, PredictionMatch[]> = {};
    for (const match of matches) {
        const key = `${match.comp_type}/${match.league}`;
        if (!matchesByLeague[key]) matchesByLeague[key] = [];
        matchesByLeague[key].push(match);
    }

    const leagueSections = Object.entries(matchesByLeague).map(([dataPath, matches]) => {
        const comp = resolveCompetitionByDataPath(dataPath);
        const priority = comp?.priority ?? 999;
        const sectionGroup = getCompetitionDisplayGroup(comp);

        return {
            dataPath,
            leagueName: comp?.name ?? dataPath,
            slug: comp?.slug ?? dataPath,
            priority,
            sectionGroup,
            matches,
        };
    }).sort((a, b) => {
        const groupDiff = a.sectionGroup - b.sectionGroup;
        if (groupDiff !== 0) return groupDiff;
        const priorityDiff = a.priority - b.priority;
        if (priorityDiff !== 0) return priorityDiff;
        return a.leagueName.localeCompare(b.leagueName);
    });

    return (
        <MatchdayPreview view={view} favoritesOnly={favoritesOnly} date={selectedDate} dates={datePickerDates}
            hasReport={!!report} sections={leagueSections} teamIds={teamIds} eventIds={eventIds} />
    );
}
