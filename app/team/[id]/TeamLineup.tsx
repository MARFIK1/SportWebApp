"use client";

import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import { useLanguage } from "@/app/components/common/LanguageProvider";
import TeamLogo from "@/app/components/common/TeamLogo";
import { shortDay } from "@/app/league/[slug]/leagueDisplay";
import { pitchSpot } from "@/app/match/[id]/lineupLayout";
import { competitionName } from "@/app/util/league/competitionName";
import { gameTitle } from "./TeamGames";
import type { TeamGame, TeamLineup as Lineup, TeamPlayer } from "./teamView";
import s from "./Team.module.css";

export function PlayerLink({ player, children, ...props }: { player: TeamPlayer; children: ReactNode; className?: string; style?: CSSProperties }) {
    return player.id === null ? <span {...props}>{children}</span>
        : <Link href={`/player/${player.id}`} prefetch={false} title={player.name} {...props}>{children}</Link>;
}

export function formatRating(rating: number, locale: string): string {
    return rating.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

export function Rival({ game: { home, away }, teamId }: { game: TeamGame; teamId: number }) {
    return <TeamLogo teamId={(home.id === teamId ? away.id : home.id) ?? 0} alt="" size={24} className={s.crest} />;
}

function spot(row: number, rows: number, index: number, count: number): CSSProperties {
    const { along, across } = pitchSpot(row, rows, index, count);
    return { "--along": `${along}%`, "--across": `${across}%`, "--room": `${Math.min(34, 100 / count)}%` } as CSSProperties;
}

/** The lines of a pitch with the goals at the top and at the bottom. */
export function UprightPitch() {
    return <svg viewBox="0 0 82 100" preserveAspectRatio="none" aria-hidden="true">
        <path vectorEffect="non-scaling-stroke" d="M0 50H82M18 0V15H64V0M18 100V85H64V100M31 0V5H51V0M31 100V95H51V100" />
        <ellipse vectorEffect="non-scaling-stroke" cx="41" cy="50" rx="11" ry="11" />
    </svg>;
}

function Pitch({ rows, label }: { rows: TeamPlayer[][]; label: string }) {
    const { t, locale } = useLanguage();
    const best = Math.max(...rows.flat().map(({ rating }) => rating ?? 0));
    return <div className={s.pitch} role="group" aria-label={label}>
        <svg viewBox="0 0 162 100" preserveAspectRatio="none" aria-hidden="true">
            <path vectorEffect="non-scaling-stroke" d="M81 0V100M0 22H24V78H0M162 22H138V78H162M0 38H8V62H0M162 38H154V62H162" />
            <ellipse vectorEffect="non-scaling-stroke" cx="81" cy="50" rx="14" ry="14" />
        </svg>
        <UprightPitch />
        {rows.flatMap((row, rowIndex) => row.map((player, index) =>
            <PlayerLink key={player.id ?? player.name} player={player} className={s.onPitch} style={spot(rowIndex, rows.length, index, row.length)}>
                <b data-best={(best > 0 && player.rating === best) || undefined}>{player.number ?? "–"}</b>
                <span>{player.surname}{player.captain && ` (${t("match_captain")})`}</span>
                {player.rating !== null && <small data-best={player.rating === best || undefined}>{formatRating(player.rating, locale)}</small>}
            </PlayerLink>))}
    </div>;
}

export default function TeamLineup({ lineup: { game, formation, rows, cameOn }, lineups, onChoose, teamId, today }: {
    lineup: Lineup;
    lineups: Lineup[];
    onChoose: (match: number) => void;
    teamId: number;
    today: string;
}) {
    const { t, locale } = useLanguage();
    const longDay = (day: string) => shortDay(day, locale, { today, month: "long" });
    const starters = rows.flat();
    const legend = [
        starters.some(({ rating }) => rating !== null) && t("team_best_rating"),
        starters.some(({ captain }) => captain) && t("team_captain"),
    ].filter(Boolean);
    const title = t("team_lineup_from").replace("{day}", longDay(game.day));
    return <>
        {lineups.length > 1 && <div className={s.strip} role="group" aria-label={t("team_choose_lineup")}>
            {lineups.map(({ game: other }) => <button key={other.id} type="button" aria-pressed={other.id === game.id}
                aria-label={`${gameTitle(other, t)}, ${longDay(other.day)}`} onClick={() => onChoose(other.id)}>
                <Rival game={other} teamId={teamId} />
                <b>{other.score?.home}:{other.score?.away}</b>
                {shortDay(other.day, locale, { month: "numeric" })}
            </button>)}
        </div>}
        <div className={s.heading}>
            <h2>{title}</h2>
            <Link href={`/match/${game.id}?date=${game.day}`} prefetch={false}>{t("team_game_page")}<span aria-hidden="true"> ›</span></Link>
        </div>
        <p className={s.about}>
            <b>{gameTitle(game, t)}</b>, {competitionName(game.competition, t)}
            {formation && <>, <span className={s.formation}>{t("team_formation").replace("{formation}", formation)}</span></>}
        </p>
        <Pitch rows={rows} label={title} />
        {legend.length > 0 && <p className={s.note}>{legend.join(" ")}</p>}
        {cameOn.length > 0 && <>
            <h3 className={s.bench}>{t("team_came_on")}</h3>
            <ul className={s.playerList}>{cameOn.map((player) => <li key={player.id ?? player.name}>
                <PlayerLink player={player}><i>{player.number}</i><span>{player.name}</span>{player.rating !== null && <b>{formatRating(player.rating, locale)}</b>}</PlayerLink>
            </li>)}</ul>
        </>}
    </>;
}
