"use client";

import Link from "next/link";
import { useLanguage } from "@/app/components/common/LanguageProvider";
import TeamLogo from "@/app/components/common/TeamLogo";
import { FORM } from "@/app/league/[slug]/LeagueTable";
import { dayLabel, shortSeason } from "@/app/league/[slug]/leagueDisplay";
import type { LeagueTeam } from "@/app/league/[slug]/leagueView";
import { formatPercent } from "@/app/predictions/predictionBoard";
import { competitionName } from "@/app/util/league/competitionName";
import { OUTCOMES } from "@/app/util/predictions/confidence";
import { teamLabel } from "@/app/util/predictions/worldCupSlotNames";
import type { TeamCompetition, TeamGame, TeamView } from "./teamView";
import s from "./Team.module.css";

/** The letter of a result with the whole word for screen readers. */
export function ResultLetter({ result }: { result: string }) {
    const { t } = useLanguage();
    return <span className={s.result} data-result={result}>
        <span aria-hidden="true">{t(FORM[result][0])}</span><span className={s.hidden}> {t(FORM[result][1])} </span>
    </span>;
}

/** The name of a competition, for a tournament with the group. */
export function competitionTitle({ competition, group }: Pick<TeamCompetition, "competition" | "group">, t: (key: string) => string): string {
    const name = competitionName(competition, t);
    if (group === undefined) return name;
    return `${name}, ${group === null ? t("team_in_group") : `${t("group").toLowerCase()}\u00a0${group}`}`;
}

export function Competitions({ competitions }: { competitions: TeamCompetition[] }) {
    const { t, locale } = useLanguage();
    return <table className={s.competitions}>
        <thead><tr>
            <th scope="col">{t("team_competitions")}</th>
            <th scope="col">{t("team_place")}</th>
            <th scope="col"><abbr title={t("points")}>{t("points_short")}</abbr></th>
            <th scope="col" className={s.extra}>{t("team_games")}</th>
            <th scope="col" className={s.extra}>{t("match_goals_column")}</th>
            <th scope="col" className={s.form}>{t("form")}</th>
        </tr></thead>
        <tbody>{competitions.map(({ competition, season, group, row }) => <tr key={competition.slug}>
            <th scope="row">
                <Link href={`/league/${competition.slug}`} prefetch={false}>{competitionTitle({ competition, group }, t)}</Link> <small>{shortSeason(season)}</small>
            </th>
            <td className={s.place}>{row.position}{locale === "pl" && "."}</td>
            <td className={s.points}>{row.points}</td>
            <td className={s.extra}>{row.played}</td>
            <td className={s.extra}>{row.goalsFor}:{row.goalsAgainst}</td>
            <td className={s.form}>
                <span className={s.hidden}>{t("team_form_order")}</span>
                {row.form.map((result, index) => <ResultLetter key={index} result={result} />)}
            </td>
        </tr>)}</tbody>
    </table>;
}

function NextTeam({ team, away }: { team: LeagueTeam; away?: boolean }) {
    const { t } = useLanguage();
    return <span className={s.nextTeam} data-away={away}>
        {team.id !== null && <TeamLogo teamId={team.id} alt="" size={24} className={s.crest} />}
        <span>{teamLabel(team.name, t)}</span>
    </span>;
}

/** The pick of the models in words, such as "Pick: Arsenal to win" and "(8 of 8 models)". */
export function PickText({ game: { home, away, pick } }: { game: TeamGame }) {
    const { t } = useLanguage();
    return pick && <>
        <b>{pick.outcome !== "DRAW" ? t("match_pick_win").replace("{team}", pick.outcome === "HOME" ? home.name : away.name)
            : t(pick.drawByRule ? "league_pick_draw_by_rule" : "match_pick_draw")}</b>
        {pick.agreement && <span> ({t("league_models").replace("{count}", String(pick.agreement.count)).replace("{total}", String(pick.agreement.total))})</span>}
    </>;
}

export function NextGame({ next: { game, probabilities }, today }: { next: NonNullable<TeamView["next"]>; today: string }) {
    const { t, locale } = useLanguage();
    const { home, away, pick } = game;
    const chances = probabilities && OUTCOMES.every((outcome) => probabilities[outcome] !== null) ? probabilities : null;
    return <>
        <div className={s.heading}>
            <h2><time dateTime={game.day}>{[dayLabel(game.day, today, locale, t), game.time].filter(Boolean).join(", ")}</time></h2>
            <span className={s.nextCompetition}>{competitionName(game.competition, t)}</span>
            <Link href={`/match/${game.id}?date=${game.day}`} prefetch={false}>{t("team_game_page")}<span aria-hidden="true"> ›</span></Link>
        </div>
        <div className={s.next}>
            <NextTeam team={home} />
            {chances ? <span className={s.draw}>{t("match_drawn")}</span> : <span />}
            <NextTeam team={away} away />
            {chances && <>
                {OUTCOMES.map((outcome) => <span key={outcome} className={s.chance} data-outcome={outcome} data-picked={outcome === pick?.outcome || undefined}>
                    {formatPercent(chances[outcome] ?? 0, locale)}
                </span>)}
                <span className={s.bar} aria-hidden="true">{OUTCOMES.map((outcome) =>
                    <i key={outcome} data-picked={outcome === pick?.outcome || undefined} style={{ flexGrow: chances[outcome] ?? 0 }} />)}</span>
            </>}
        </div>
        {pick && <p className={s.nextPick}><PickText game={game} /></p>}
    </>;
}
