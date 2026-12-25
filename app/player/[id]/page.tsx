import type { Metadata } from "next";
import { findPlayerInCompetitions, loadCompetitionMatches } from "@/app/util/data/dataService";
import { todayYmd } from "@/app/util/data/dateUtils";
import { findPlayerLineups, loadMatchEventSnapshot, loadMatchLineupSnapshot, loadPredictionReport } from "@/app/util/data/predictionService";
import { countryName } from "@/app/util/i18n/countryName";
import { getServerLocale, getServerT } from "@/app/util/i18n/getLocale";
import { getAllCompetitions } from "@/app/util/league/leagueRegistry";
import { cache } from "@/app/util/serverCache";
import PlayerBoard from "./PlayerBoard";
import { buildPlayerView, type PlayerView } from "./playerView";

interface PageProps {
    params: Promise<{ id: string }>;
}

const loadPlayer = cache((id: string): PlayerView | null => {
    const playerId = parseInt(id, 10);
    if (!(playerId > 0)) return null;
    const competitions = getAllCompetitions();
    return buildPlayerView({
        playerId,
        profile: findPlayerInCompetitions(playerId, competitions)?.player ?? null,
        lineups: findPlayerLineups(playerId),
        seasons: competitions.map((competition) => ({ competition, matches: loadCompetitionMatches(competition) })),
        today: todayYmd(),
        loadReport: loadPredictionReport,
        loadLineup: loadMatchLineupSnapshot,
        loadEvents: loadMatchEventSnapshot,
    });
});

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
    const player = loadPlayer((await params).id);
    if (!player) return { title: "Player" };
    return {
        title: player.name,
        description: `${[player.name, player.team?.name].filter(Boolean).join(", ")} - minutes, goals, ratings and positions in the last matches`,
    };
}

export default async function PlayerPage({ params }: PageProps) {
    const player = loadPlayer((await params).id);
    if (!player) {
        const t = await getServerT();
        return (
            <div className="flex justify-center items-center min-h-[60vh] text-gray-500 dark:text-gray-400">
                <p className="text-xl">{t("player_not_found")}</p>
            </div>
        );
    }
    const country = player.country && countryName(player.country, await getServerLocale());
    return <PlayerBoard view={player} country={country} today={todayYmd()} />;
}
