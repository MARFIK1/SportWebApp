"use client";

import Link from "next/link";
import { useRef } from "react";
import { useLanguage } from "@/app/components/common/LanguageProvider";
import PhoneText from "@/app/components/common/PhoneText";
import TeamLogo from "@/app/components/common/TeamLogo";
import TeamName from "@/app/components/common/TeamName";
import { shortDay } from "@/app/league/[slug]/leagueDisplay";
import { teamLabel } from "@/app/util/i18n/teamLabel";
import { competitionName, competitionShortName } from "@/app/util/league/competitionName";
import { ResultLetter } from "./TeamSummary";
import type { TeamGame, TeamView } from "./teamView";
import s from "./Team.module.css";

const FIRST_RESULTS = 9;

/** The result with both teams, such as "Arsenal 2:4 Real Madrid". */
export function gameTitle({ home, away, score }: TeamGame, t: (key: string) => string): string {
    return `${teamLabel(home.name, t)} ${score?.home}:${score?.away} ${teamLabel(away.name, t)}`;
}

function GameRow({ game, teamId, today }: { game: TeamGame; teamId: number; today: string }) {
    const { t, locale } = useLanguage();
    const { judged, penalties } = game;
    const picked = judged && (judged.outcome === "DRAW" ? t("match_drawn") : teamLabel(game[judged.outcome === "HOME" ? "home" : "away"].name, t));
    return <>
        <span className={s.when}>
            <time dateTime={game.day}>{shortDay(game.day, locale, { today })}</time>
            <small><PhoneText full={competitionName(game.competition, t)} short={competitionShortName(game.competition, t)} /></small>
        </span>
        <span className={s.sides}>{(["home", "away"] as const).map((side) => <span key={side} data-own={game[side].id === teamId || undefined}>
            <TeamLogo teamId={game[side].id ?? 0} alt="" size={18} className={s.crest} />
            <span><TeamName label={teamLabel(game[side].name, t)} /></span>
            <b>{game.score?.[side]}</b>
        </span>)}</span>
        <span className={s.pick}>
            {penalties && <span>{t("match_penalties")} {penalties.home}:{penalties.away}</span>}
            {judged && <>
                <span>{t("team_pick").replace("{pick}", picked ?? "")}</span>{" "}
                <span data-correct={judged.correct}>{t(judged.correct ? "correct" : "incorrect").toLowerCase()}</span>
            </>}
        </span>
        {game.result && <ResultLetter result={game.result} />}
    </>;
}

/** A match with a lineup opens it on the pitch, any other one leads to its page. */
export default function TeamGames({ view, today, shownLineup, onLineup, more, onMore }: {
    view: TeamView;
    today: string;
    shownLineup: number | null;
    onLineup: (match: number) => void;
    more: boolean;
    onMore: (more: boolean) => void;
}) {
    const { t, locale } = useLanguage();
    const list = useRef<HTMLUListElement>(null);
    const { results, noResult, lineups } = view;
    // A button for a single match would take as much space as the match.
    const folds = results.length > FIRST_RESULTS + 1;
    const shown = folds && !more ? results.slice(0, FIRST_RESULTS) : results;
    const withLineup = new Set(lineups.map(({ game }) => game.id));
    const toggle = () => {
        onMore(!more);
        if (!more) list.current?.children[FIRST_RESULTS].querySelector<HTMLElement>("a, button")?.focus({ preventScroll: true });
    };

    return <>
        <div className={s.heading}><h2>{t("team_last_games")}</h2></div>
        {results.length === 0 && <p className={s.note}>{t("league_no_results")}</p>}
        <ul id="team-results" ref={list}>{shown.map((game) => {
            const row = <GameRow game={game} teamId={view.id} today={today} />;
            return <li key={game.id}>{withLineup.has(game.id)
                ? <button type="button" className={s.game} aria-pressed={game.id === shownLineup} onClick={() => onLineup(game.id)}>
                    {row}<span className={s.open}>{t("team_lineup").toLowerCase()}</span>
                </button>
                : <Link href={`/match/${game.id}?date=${game.day}`} prefetch={false} className={s.game}>
                    {row}<span className={s.open} data-page aria-hidden="true">›</span>
                </Link>}</li>;
        })}</ul>
        {folds && <button type="button" className={s.more} aria-expanded={more} aria-controls="team-results" onClick={toggle}>
            {more ? t("league_show_less") : t("team_more_games").replace("{count}", String(results.length - FIRST_RESULTS))}
        </button>}
        {(more || !folds) && noResult.length > 0 && <p className={s.note}>
            {t("team_no_result")}: {noResult.map((game, index) => <span key={game.id}>
                {index > 0 && ", "}
                <Link href={`/match/${game.id}?date=${game.day}`} prefetch={false}>{teamLabel(game.home.name, t)} – {teamLabel(game.away.name, t)}</Link>
                {" "}({[shortDay(game.day, locale, { today }), game.noteKey && t(game.noteKey).toLowerCase()].filter(Boolean).join(", ")})
            </span>)}.
        </p>}
    </>;
}
