"use client";

import Link from "next/link";
import { useLanguage } from "@/app/components/common/LanguageProvider";
import TeamLogo from "@/app/components/common/TeamLogo";
import TeamName from "@/app/components/common/TeamName";
import { nearDayKey, shortDay } from "@/app/league/[slug]/leagueDisplay";
import { teamLabel } from "@/app/util/i18n/teamLabel";
import { competitionTitle } from "./TeamSummary";
import type { TeamView } from "./teamView";
import s from "./Team.module.css";

/** The table of the main competition with the next rival marked. */
export default function TeamTable({ view: { id: teamId, competitions: [main], table, next }, today }: { view: TeamView; today: string }) {
    const { t, locale } = useLanguage();
    if (!table) return null;
    const { rows, zones } = table;
    const named = zones.filter(({ tone }) => tone);
    const lastPlaces = new Set(zones.slice(0, -1).map(({ to }) => to));
    const nextGame = next?.game.competition.slug === main.competition.slug ? next.game : null;
    const rival = nextGame && (nextGame.home.id === teamId ? nextGame.away.id : nextGame.home.id);
    const played = rows.map((row) => row.played);
    const [fewest, most] = [Math.min(...played), Math.max(...played)];
    const near = nextGame && nearDayKey(nextGame.day, today);
    return <>
        <div className={s.heading}>
            <h2>{competitionTitle(main, t)}</h2>
            <Link href={`/league/${main.competition.slug}`} prefetch={false}>{t(main.group === undefined ? "team_league_page" : "team_all_groups")}<span aria-hidden="true"> ›</span></Link>
        </div>
        {named.length > 0 && <p className={s.zones}>{named.map(({ labelKey, from, to }) => <span key={labelKey}>
            <b>{from === to ? from : `${from}–${to}`}</b> {t(labelKey)}
        </span>)}</p>}
        <table className={s.table}>
            <thead><tr>
                <th scope="col">#</th><th scope="col">{t("team")}</th><th scope="col">{t("team_games")}</th>
                <th scope="col">{t("match_goals_column")}</th><th scope="col"><abbr title={t("points")}>{t("points_short")}</abbr></th>
            </tr></thead>
            <tbody>{rows.map((row) => <tr key={row.teamId} data-own={row.teamId === teamId || undefined} data-last={lastPlaces.has(row.position) || undefined}>
                <td>{row.position}</td>
                <th scope="row"><Link href={`/team/${row.teamId}`} prefetch={false} aria-current={row.teamId === teamId ? "page" : undefined}>
                    <TeamLogo teamId={row.teamId} alt="" size={24} className={s.crest} />
                    <span><TeamName label={teamLabel(row.teamName, t)} />{nextGame && row.teamId === rival && <small> {near ? t(near).toLowerCase() : shortDay(nextGame.day, locale)}</small>}</span>
                </Link></th>
                <td>{row.played}</td><td>{row.goalsFor}:{row.goalsAgainst}</td><td>{row.points}</td>
            </tr>)}</tbody>
        </table>
        {fewest !== most && <p className={s.note}>{t("league_table_note").replace("{min}", String(fewest)).replace("{max}", String(most))}</p>}
    </>;
}
