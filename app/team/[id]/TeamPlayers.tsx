"use client";

import { useLanguage } from "@/app/components/common/LanguageProvider";
import { shortDay } from "@/app/league/[slug]/leagueDisplay";
import type { PositionGroup } from "@/app/match/[id]/lineupLayout";
import { gameTitle } from "./TeamGames";
import { formatRating, PlayerLink, Rival } from "./TeamLineup";
import type { TeamPlayer, TeamView } from "./teamView";
import s from "./Team.module.css";

const POSITIONS: [PositionGroup, string, string][] = [
    ["G", "goalkeepers", "goalkeeper"], ["D", "defenders", "defender"], ["M", "midfielders", "midfielder"], ["F", "forwards", "forward"], ["U", "team_other_players", ""],
];

/** Who started and who came on in the matches with a lineup. */
export function PlayersGrid({ view: { id: teamId, lineups, players, results }, shownLineup }: { view: TeamView; shownLineup: number }) {
    const { t, locale } = useLanguage();
    if (lineups.length < 2) return null;
    const count = lineups.length;
    // A match without a lineup can stand between them.
    const inARow = lineups.every(({ game }, index) => game.id === results[count - 1 - index].id);
    return <>
        <div className={s.heading} data-later>
            <h2>{t(inARow ? "team_who_played" : "team_who_played_known").replace("{count}", String(count))}</h2>
        </div>
        <p className={s.key}>
            <span><i data-started="true" />{t("team_started")}</span>
            <span><i data-started="false" />{t("team_from_bench")}</span>
            <span>{t("team_empty_cell")}</span>
        </p>
        <table className={s.grid}>
            <thead><tr>
                <th scope="col">{t("team_player")}</th>
                {lineups.map(({ game }) => <th key={game.id} scope="col" data-shown={game.id === shownLineup || undefined}>
                    <span className={s.hidden}>{gameTitle(game, t)}, {shortDay(game.day, locale, { month: "long" })}</span>
                    <span aria-hidden="true"><Rival game={game} teamId={teamId} />{shortDay(game.day, locale, { month: "numeric" })}</span>
                </th>)}
                <th scope="col" className={s.average}>{t("team_average")}</th>
            </tr></thead>
            {POSITIONS.map(([position, label]) => {
                const group = players.filter(({ player }) => player.position === position);
                return group.length > 0 && <tbody key={position}>
                    <tr><th scope="rowgroup" colSpan={count + 1}>{t(label)}</th><td className={s.average} /></tr>
                    {group.map(({ player, games, average }) => <tr key={player.id ?? player.name}>
                        <th scope="row"><PlayerLink player={player}><i>{player.number}</i>{player.name}</PlayerLink></th>
                        {games.map((played, index) => <td key={lineups[index].game.id}>
                            {played ? <span data-started={played.started}>
                                {played.rating === null ? "–" : formatRating(played.rating, locale)}
                                <span className={s.hidden}> {t(played.started ? "team_started" : "team_from_bench")}</span>
                            </span> : <span className={s.hidden}>{t("team_did_not_play")}</span>}
                        </td>)}
                        <td className={s.average}>{average !== null && formatRating(average, locale)}</td>
                    </tr>)}
                </tbody>;
            })}
        </table>
    </>;
}

/** Players without their matches, by position or as a folded list. */
export function Squad({ title, players, folded = false, note }: { title: string; players: TeamPlayer[]; folded?: boolean; note?: string }) {
    const { t } = useLanguage();
    if (players.length === 0) return null;
    const list = (position: PositionGroup) => players.filter((player) => player.position === position);
    if (folded) return <details className={s.folded}>
        <summary>{title} ({players.length})</summary>
        <ul className={s.playerList}>{POSITIONS.flatMap(([position, , label]) => list(position).map((player) => <li key={player.id ?? player.name}>
            <PlayerLink player={player}><i>{player.number}</i><span>{player.name}</span>{label && <small>{t(label).toLowerCase()}</small>}</PlayerLink>
        </li>))}</ul>
        {note && <p className={s.note}>{note}</p>}
    </details>;
    return <>
        <div className={s.heading}><h2>{title}</h2></div>
        <div className={s.squad}>{POSITIONS.map(([position, label]) => list(position).length > 0 && <div key={position}>
            <h3>{t(label)}</h3>
            <ul>{list(position).map((player) => <li key={player.id ?? player.name}>
                <PlayerLink player={player}><i>{player.number}</i>{player.name}</PlayerLink>
            </li>)}</ul>
        </div>)}</div>
        {note && <p className={s.note}>{note}</p>}
    </>;
}
