"use client";

import Link from "next/link";
import { Fragment } from "react";
import { useLanguage } from "@/app/components/common/LanguageProvider";
import PlayerPhoto from "@/app/components/common/PlayerPhoto";
import TeamLogo from "@/app/components/common/TeamLogo";
import { shortDay } from "@/app/league/[slug]/leagueDisplay";
import type { PositionGroup } from "@/app/match/[id]/lineupLayout";
import { formatRating } from "@/app/team/[id]/TeamLineup";
import { countText } from "@/app/util/i18n/countText";
import { teamLabel } from "@/app/util/i18n/teamLabel";
import type { PlayerView } from "./playerView";
import s from "./Player.module.css";

const POSITIONS: Record<PositionGroup, string | null> = { G: "goalkeeper", D: "defender", M: "midfielder", F: "forward", U: null };

export default function PlayerHeader({ view, country }: { view: PlayerView; country: string | null }) {
    const { t, locale } = useLanguage();
    const { team, number, birthDate, age, height, average, games } = view;
    const teamName = team && teamLabel(team.name, t);
    const position = POSITIONS[view.position];
    const rated = games.filter(({ rating }) => rating !== null).length;
    const role = [position && t(position), number && t("player_number").replace("{number}", number)].filter(Boolean).join(", ");
    const facts = [
        age !== null && birthDate !== null && <>
            {countText(t("player_age"), age, locale)}
            <span className={s.wide}> ({t("player_born").replace("{day}", shortDay(birthDate, locale, { today: "", month: "long" }))})</span>
        </>,
        height !== null && `${height} cm`,
        country,
    ].filter(Boolean);
    return <>
        {team && team.id !== null && <Link href={`/team/${team.id}`} prefetch={false} className={s.path}><span aria-hidden="true">‹ </span>{teamName}</Link>}
        <header className={s.player}>
            <PlayerPhoto id={view.id} name={view.name} size={76} loading="eager" className={s.photo} />
            <h1>{view.name}</h1>
            <p className={s.club}>
                {role && <span>{role}{team && ","}</span>}
                {team && (team.id !== null
                    ? <Link href={`/team/${team.id}`} prefetch={false}><TeamLogo teamId={team.id} alt="" size={18} loading="eager" className={s.crest} />{teamName}</Link>
                    : <span>{teamName}</span>)}
            </p>
            {facts.length > 0 && <p className={s.facts}>{facts.map((fact, index) => <Fragment key={index}>{index > 0 && ", "}{fact}</Fragment>)}</p>}
            {average !== null && <p className={s.average}>
                <b>{formatRating(average, locale)}</b>
                <span>{t("player_average")} <span>{countText(t("player_average_from"), rated, locale)}</span></span>
            </p>}
        </header>
    </>;
}
