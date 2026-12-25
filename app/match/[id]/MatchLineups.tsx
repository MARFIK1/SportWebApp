"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useLanguage } from "@/app/components/common/LanguageProvider";
import type { MatchLineupPlayer, MatchLineupSide, MatchLineupSnapshot } from "@/types/matchLineups";
import { PitchMarks } from "./ForecastPitch";
import { formationRows, lineupSurname } from "./lineupLayout";
import s from "./Match.module.css";

function PlayerLink({ player, className, children, ...data }: { player: MatchLineupPlayer; className?: string; children: ReactNode; "data-best"?: true }) {
    return Number.isInteger(player.id) && (player.id ?? 0) > 0
        ? <Link href={`/player/${player.id}`} prefetch={false} className={className} title={player.name} {...data}>{children}</Link>
        : <span className={className} title={player.name} {...data}>{children}</span>;
}

export default function MatchLineups({ snapshot, homeTeam, awayTeam }: {
    snapshot: MatchLineupSnapshot; homeTeam: string; awayTeam: string;
}) {
    const { t, locale } = useLanguage();
    const rating = (value: number) => value.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    const best = snapshot.player_of_the_match ?? snapshot.top_rated_player;
    const isBest = (player: MatchLineupPlayer, side: "home" | "away") => best?.team_side === side
        && (best.id != null && player.id != null ? best.id === player.id : best.name === player.name);
    const sides: { side: "home" | "away"; name: string; lineup: MatchLineupSide }[] = [
        { side: "home", name: homeTeam, lineup: snapshot.home },
        { side: "away", name: awayTeam, lineup: snapshot.away },
    ];
    const captain = (player: MatchLineupPlayer) => player.captain && ` (${t("match_captain")})`;
    const updated = new Date(snapshot.updated_at);
    return <>
        {best && <h2>{t(snapshot.player_of_the_match ? "player_of_the_match" : "match_best_rating")}: {best.name}{best.rating != null && `, ${rating(best.rating)}`}</h2>}
        {!snapshot.confirmed && <p>{t("match_lineups_provisional")}</p>}
        {sides.some(({ lineup }) => lineup.starters.length > 0) && <div className={s.lineups}>
            <PitchMarks />
            {sides.map(({ side, name, lineup }) => <div key={side} data-side={side} role="group" aria-label={name}>
                {formationRows(lineup.starters, lineup.formation).map((row, i) => <div key={i}>
                    {row.map((player, j) => <PlayerLink key={player.id ?? j} player={player} data-best={isBest(player, side) || undefined}>
                        <b>{player.rating != null ? rating(player.rating) : player.jersey_number ?? "–"}</b>
                        <span>{player.rating != null && player.jersey_number} {lineupSurname(player)}{captain(player)}</span>
                    </PlayerLink>)}
                </div>)}
            </div>)}
        </div>}
        <div className={s.benches}>
            {sides.map(({ side, name, lineup }) => <div key={side}>
                <h3>{name}{lineup.formation && <>, <span className={s.formation}>{lineup.formation}</span></>}</h3>
                {lineup.substitutes.length > 0 && <>
                    <p>{t("substitutes")}:</p>
                    <ul>{lineup.substitutes.map((player, i) => <li key={player.id ?? i}>
                        <PlayerLink player={player} data-best={isBest(player, side) || undefined}>
                            {player.jersey_number} {player.short_name || player.name}{captain(player)}{player.rating != null && <b> {rating(player.rating)}</b>}
                        </PlayerLink>
                    </li>)}</ul>
                </>}
            </div>)}
        </div>
        {Number.isFinite(updated.getTime()) && <p className={s.note}>{t("timeline_snapshot")}: {new Intl.DateTimeFormat(locale, {
            day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Warsaw",
        }).format(updated)}</p>}
    </>;
}
