"use client";

import Link from "next/link";
import { useRef } from "react";
import { flushSync } from "react-dom";
import { useLanguage } from "@/app/components/common/LanguageProvider";
import TeamLogo from "@/app/components/common/TeamLogo";
import TeamName from "@/app/components/common/TeamName";
import { formatPercent } from "@/app/predictions/predictionBoard";
import { pickToWin, teamLabel } from "@/app/util/i18n/teamLabel";
import { dayLabel, firstDays, shortDay } from "./leagueDisplay";
import type { LeagueGame, LeaguePick, LeagueTeam } from "./leagueView";
import s from "./League.module.css";

interface RowProps {
    game: LeagueGame;
    /** The day, when it is not in a heading above the match. */
    date: string | null;
    stage?: string;
}

function Team({ team, lost }: { team: LeagueTeam; lost?: boolean }) {
    const { t } = useLanguage();
    return <span className={s.side} data-lost={lost || undefined} data-open={team.id === null || undefined}>
        {team.id !== null && <TeamLogo teamId={team.id} alt="" size={24} className={s.crest} />}
        <span><TeamName label={teamLabel(team.name, t)} /></span>
    </span>;
}

function Pick({ pick, game }: { pick: LeaguePick; game: LeagueGame }) {
    const { t } = useLanguage();
    const winner = pick.outcome === "HOME" ? game.home.name : game.away.name;
    return <span className={s.pick}>
        {pick.outcome !== "DRAW" ? pickToWin(winner, t) : t(pick.drawByRule ? "league_pick_draw_by_rule" : "match_pick_draw")}
    </span>;
}

function Fixture({ game, date, stage }: RowProps) {
    const { t, locale } = useLanguage();
    const { pick, number } = game;
    const notes = [stage, number !== null && t("league_match_number").replace("{number}", String(number))].filter(Boolean);
    return <Link href={`/match/${game.id}?date=${game.day}`} prefetch={false} className={s.fixture}>
        <span className={s.time}>{date && <time dateTime={game.day}>{date}</time>}<span>{game.time ?? "–"}</span></span>
        <span>
            <Team team={game.home} />
            <Team team={game.away} />
        </span>
        {pick && <Pick pick={pick} game={game} />}
        {pick && <span className={s.chance}>
            {pick.chance !== null && <b>{formatPercent(pick.chance, locale)}</b>}
            {pick.agreement && <small>{t("league_models")
                .replace("{count}", String(pick.agreement.count)).replace("{total}", String(pick.agreement.total))}</small>}
        </span>}
        {notes.length > 0 && <small>{notes.join(", ")}</small>}
    </Link>;
}

function Result({ game, date, stage }: RowProps) {
    const { t } = useLanguage();
    const { score, penalties, number } = game;
    const margin = score ? (score.home - score.away || (penalties ? penalties.home - penalties.away : 0)) : 0;
    const notes = [
        penalties && `${t("match_penalties")} ${penalties.home}:${penalties.away}`,
        game.noteKey ? t(game.noteKey) : game.state === "noResult" && t("league_no_result_note"),
        stage,
        number !== null && t("league_match_number").replace("{number}", String(number)),
    ].filter(Boolean);
    return <Link href={`/match/${game.id}?date=${game.day}`} prefetch={false} className={s.result} data-dated={date !== null || undefined}>
        {date && <time dateTime={game.day}>{date}</time>}
        <Team team={game.home} lost={margin < 0} />
        <b>{score ? <><span>{score.home}</span><i>:</i><span>{score.away}</span></> : "–"}</b>
        <Team team={game.away} lost={margin > 0} />
        {notes.length > 0 && <small>{notes.join(", ")}</small>}
    </Link>;
}

/** Matches in the given order under the headings of their days. */
export default function LeagueGames({ games, atLeast, limit, onLimit, moreKey, today, oneTeam, stageLabels }: {
    games: LeagueGame[];
    /** The list starts with whole days that have this many matches together. */
    atLeast: number;
    /** Set once the visitor has asked for more matches. */
    limit: number | undefined;
    onLimit: (limit: number | undefined) => void;
    moreKey: string;
    today: string;
    /** A team rarely plays twice a day, so the days are in the rows and not in headings. */
    oneTeam: boolean;
    /** Given when matches of many stages are mixed. */
    stageLabels?: Map<string, string>;
}) {
    const { t, locale } = useLanguage();
    const list = useRef<HTMLDivElement>(null);
    const shown = firstDays(games, limit ?? atLeast);
    const stageOf = ({ stage }: LeagueGame) => stageLabels?.get(stage ?? "");
    const row = (game: LeagueGame) => {
        const props = { game, date: oneTeam ? shortDay(game.day, locale) : null, stage: oneTeam ? stageOf(game) : undefined };
        return <li key={game.id}>{game.state === "upcoming" ? <Fixture {...props} /> : <Result {...props} />}</li>;
    };
    // The focus follows the change, because the button that was pressed can disappear.
    const showMore = () => {
        flushSync(() => onLimit(shown.length * 2));
        list.current?.querySelectorAll("a")[shown.length]?.focus({ preventScroll: true });
    };
    const showLess = () => {
        flushSync(() => onLimit(undefined));
        list.current?.querySelector("button")?.focus();
    };

    return <div ref={list}>
        {oneTeam ? <ul className={s.day}>{shown.map(row)}</ul> : Array.from(new Set(shown.map(({ day }) => day)), (day) => {
            const dayGames = shown.filter((game) => game.day === day);
            const stages = Array.from(new Set(dayGames.map(stageOf))).filter(Boolean);
            return <div key={day} className={s.day}>
                <h3><time dateTime={day}>{dayLabel(day, today, locale, t)}</time>{stages.length > 0 && <span>{stages.join(", ")}</span>}</h3>
                <ul>{dayGames.map(row)}</ul>
            </div>;
        })}
        {(shown.length < games.length || limit !== undefined) && <p className={s.actions}>
            {shown.length < games.length && <button type="button" onClick={showMore}>{t(moreKey)}</button>}
            {limit !== undefined && <button type="button" onClick={showLess}>{t("league_show_less")}</button>}
        </p>}
    </div>;
}
