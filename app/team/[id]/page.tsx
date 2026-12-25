import Link from "next/link";
import type { Metadata } from "next";
import TeamLogo from "@/app/components/common/TeamLogo";
import { getTeamSquad, loadCompetitionMatches } from "@/app/util/data/dataService";
import { todayYmd } from "@/app/util/data/dateUtils";
import { loadMatchEventSnapshot, loadMatchLineupSnapshot, loadPredictionReport } from "@/app/util/data/predictionService";
import { getServerT } from "@/app/util/i18n/getLocale";
import { teamLabel } from "@/app/util/i18n/teamLabel";
import { competitionName } from "@/app/util/league/competitionName";
import { getAllCompetitions } from "@/app/util/league/leagueRegistry";
import { cache } from "@/app/util/serverCache";
import TeamBoard from "./TeamBoard";
import { buildTeamView, type TeamView } from "./teamView";
import s from "./Team.module.css";

interface PageProps {
    params: Promise<{ id: string }>;
}

const loadTeam = cache((id: string): TeamView | null => {
    const teamId = parseInt(id, 10);
    if (!(teamId > 0)) return null;
    const competitions = getAllCompetitions();
    return buildTeamView({
        teamId,
        seasons: competitions.map((competition) => ({ competition, matches: loadCompetitionMatches(competition) })),
        today: todayYmd(),
        loadReport: loadPredictionReport,
        loadLineup: loadMatchLineupSnapshot,
        loadEvents: loadMatchEventSnapshot,
        loadSquad: (name) => getTeamSquad(name, competitions),
    });
});

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
    const team = loadTeam((await params).id);
    if (!team) return { title: "Team" };
    return {
        title: teamLabel(team.name, await getServerT()),
        description: `${team.name} - next match, results, lineups and table`,
    };
}

export default async function TeamPage({ params }: PageProps) {
    const team = loadTeam((await params).id);
    const t = await getServerT();

    if (!team) {
        return (
            <div className="flex justify-center items-center min-h-[60vh] text-gray-500 dark:text-gray-400">
                <p className="text-xl">{t("team_not_found")}</p>
            </div>
        );
    }

    const competition = team.competitions[0]?.competition ?? (team.results[0] ?? team.next?.game ?? team.noResult[0])?.competition;
    return (
        <div className={s.page}>
            {competition && <Link href={`/league/${competition.slug}`} prefetch={false} className={s.path}><span aria-hidden="true">‹ </span>{competitionName(competition, t)}</Link>}
            <div className={s.title}>
                <TeamLogo teamId={team.id} alt="" size={46} loading="eager" className={s.crest} />
                <h1>{teamLabel(team.name, t)}</h1>
            </div>
            <TeamBoard view={team} today={todayYmd()} />
        </div>
    );
}
