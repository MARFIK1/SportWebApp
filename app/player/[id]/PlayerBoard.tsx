import PlayerGames, { NextMatch, TeamResults } from "./PlayerGames";
import PlayerHeader from "./PlayerHeader";
import PlayerPlaces from "./PlayerPlaces";
import PlayerRatings from "./PlayerRatings";
import { comparedGames } from "./playerChart";
import type { PlayerView } from "./playerView";
import s from "./Player.module.css";

/** The country is given separately, in the language of the page. */
export default function PlayerBoard({ view, country, today }: { view: PlayerView; country: string | null; today: string }) {
    const { games, next, places } = view;
    const compared = comparedGames(games);
    const hasRatings = compared.some(({ rating }) => rating !== null);
    return <div className={s.page}>
        <PlayerHeader view={view} country={country} />
        {next && <NextMatch next={next} teamId={view.team?.id ?? null} today={today} />}
        {games.length > 0 ? <PlayerGames view={view} today={today} /> : <TeamResults view={view} today={today} />}
        {(hasRatings || places) && <div className={s.details} data-many={compared.length > 5 || undefined}>
            {hasRatings && <PlayerRatings view={view} today={today} />}
            {places && <PlayerPlaces places={places} view={view} />}
        </div>}
    </div>;
}
