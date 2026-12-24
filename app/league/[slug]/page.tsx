import Link from "next/link";
import type { Metadata } from "next";
import { getCompetitionBySlug } from "@/app/util/league/leagueRegistry";
import { resolveSeasonSelection } from "@/app/util/league/seasonResolver";
import { todayYmd } from "@/app/util/data/dateUtils";
import { loadAllSeasons, loadUpcomingMatches } from "@/app/util/data/dataService";
import { loadPredictionReport } from "@/app/util/data/predictionService";
import { normalizeWorldCupTournamentMatches } from "@/app/util/tournament/worldCupTournamentView";
import type { PredictionMatch } from "@/types/predictions";
import type { SofascoreMatch } from "@/types/sofascore";
import { getServerT } from "@/app/util/i18n/getLocale";
import LeagueBoard from "./LeagueBoard";
import SeasonSelect from "./SeasonSelect";
import { buildLeagueView } from "./leagueView";
import s from "./League.module.css";

interface PageProps {
    params: Promise<{ slug: string }>;
    searchParams: Promise<{ season?: string }>;
}

function loadTournamentPredictionMatches(matches: SofascoreMatch[]): PredictionMatch[] {
    const eventIds = new Set(matches.map((match) => match.event_id));
    const reportDates = new Set(matches.map((match) => match.date.slice(0, 10)));
    return Array.from(reportDates)
        .flatMap((date) => loadPredictionReport(date)?.matches ?? [])
        .filter((match) => typeof match.event_id === "number" && eventIds.has(match.event_id));
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
    const resolvedParams = await params;
    const competition = getCompetitionBySlug(resolvedParams.slug);
    if (!competition) return { title: "League" };
    return {
        title: competition.name,
        description: `${competition.name} standings, upcoming matches, and recent results`,
    };
}

export default async function LeaguePage({ params, searchParams }: PageProps) {
    const { slug } = await params;
    const { season } = await searchParams;
    const t = await getServerT();
    const competition = getCompetitionBySlug(slug);

    if (!competition) {
        return (
            <div className="flex justify-center items-center min-h-[60vh] text-gray-500 dark:text-gray-400">
                <p className="text-xl">{t("not_found")}</p>
            </div>
        );
    }

    const played = loadAllSeasons(competition);
    const newestSeason = resolveSeasonSelection(played).selectedSeason;
    const upcoming = loadUpcomingMatches(competition).map((match) => ({
        ...match, season: match.season?.trim() || newestSeason || match.date.slice(0, 4),
    }) as unknown as SofascoreMatch);
    const { seasons, selectedSeason, matches } = resolveSeasonSelection([...played, ...upcoming], season);
    const today = todayYmd();
    const view = buildLeagueView({
        competition,
        season: selectedSeason,
        matches: slug === "fifa-world-cup"
            ? normalizeWorldCupTournamentMatches(matches, loadTournamentPredictionMatches(matches))
            : matches,
        today,
        loadReport: loadPredictionReport,
    });

    const { table, groups, games } = view;
    const upcomingCount = games.filter(({ state }) => state === "upcoming").length;
    const oneList = !table && groups.length === 0 && (upcomingCount === 0 || upcomingCount === games.length);

    return (
        <div className={s.page} data-narrow={oneList || undefined}>
            <Link href="/" prefetch={false} className={s.path}><span aria-hidden="true">‹ </span>{t("matchday_schedule")}</Link>
            <div className={s.heading}>
                <h1>{competition.name}</h1>
                {selectedSeason && <SeasonSelect slug={slug} seasons={seasons} selected={selectedSeason} />}
            </div>
            <LeagueBoard key={selectedSeason} view={view} today={today} />
        </div>
    );
}
