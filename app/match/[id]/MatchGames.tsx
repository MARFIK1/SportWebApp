"use client";

import Link from "next/link";
import { useState } from "react";
import { useLanguage } from "@/app/components/common/LanguageProvider";
import TeamName from "@/app/components/common/TeamName";
import { teamLabel } from "@/app/util/i18n/teamLabel";
import type { FormResult } from "./leagueForm";
import s from "./Match.module.css";

export interface MatchHistoryItem {
    eventId: number;
    date: string;
    homeTeamId: number;
    homeTeam: string;
    awayTeamId: number;
    awayTeam: string;
    homeScore: number | null;
    awayScore: number | null;
    penalties?: { home: number; away: number } | null;
}

interface MatchGamesProps {
    homeTeam: string;
    awayTeam: string;
    homeTeamId: number;
    awayTeamId: number;
    h2h: MatchHistoryItem[];
    homeRecent: MatchHistoryItem[];
    awayRecent: MatchHistoryItem[];
    h2hStats: { homeWins: number; draws: number; awayWins: number };
}

const LETTERS: Record<FormResult, [string, string]> = {
    W: ["wins_short", "match_won"], D: ["draws_short", "match_drawn"], L: ["losses_short", "match_lost"],
};
const SHORT_LIST = 5;

export function resultForTeam(game: MatchHistoryItem, teamId: number): FormResult | null {
    if (game.homeScore === null || game.awayScore === null) return null;
    if (game.homeScore === game.awayScore) return "D";
    return (game.homeScore > game.awayScore) === (game.homeTeamId === teamId) ? "W" : "L";
}

export default function MatchGames({ homeTeam, awayTeam, homeTeamId, awayTeamId, h2h, homeRecent, awayRecent, h2hStats }: MatchGamesProps) {
    const { t, locale } = useLanguage();
    const lists = [
        { key: "h2h", label: t("match_between"), games: h2h, teamId: null },
        { key: "home", label: homeTeam, games: homeRecent, teamId: homeTeamId },
        { key: "away", label: awayTeam, games: awayRecent, teamId: awayTeamId },
    ].filter(list => list.games.length > 0);
    const [chosen, setChosen] = useState(lists[0]?.key);
    const [showAll, setShowAll] = useState(false);
    const list = lists.find(({ key }) => key === chosen) ?? lists[0];
    if (!list) return null;

    const date = new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" });
    return <section>
        <h2>{t("match_recent_games")}</h2>
        {lists.length > 1 && <div className={s.textSwitch} role="group" aria-label={t("match_recent_games")}>
            {lists.map(({ key, label }) => <button key={key} type="button" aria-pressed={key === list.key}
                onClick={() => { setChosen(key); setShowAll(false); }}>{label}</button>)}
        </div>}
        {list.teamId === null && <p className={s.tally}>
            {homeTeam} <b>{h2hStats.homeWins}</b>, {t("match_draws_count")} <b>{h2hStats.draws}</b>, {awayTeam} <b>{h2hStats.awayWins}</b>
        </p>}
        <ul className={s.games}>
            {(showAll ? list.games : list.games.slice(0, SHORT_LIST)).map(game => {
                const result = list.teamId === null ? null : resultForTeam(game, list.teamId);
                const day = game.date.slice(0, 10);
                return <li key={game.eventId}>
                    <Link href={`/match/${game.eventId}?date=${day}`} prefetch={false}>
                        <time dateTime={day}>{date.format(new Date(`${day}T00:00:00Z`))}</time>
                        <span><TeamName label={teamLabel(game.homeTeam, t)} /></span>
                        <b>{game.homeScore ?? "–"}:{game.awayScore ?? "–"}</b>
                        <span><TeamName label={teamLabel(game.awayTeam, t)} />{game.penalties && <small> ({t("match_penalties")} {game.penalties.home}:{game.penalties.away})</small>}</span>
                        {list.teamId !== null && <i data-result={result ?? undefined}>
                            {result && <><span aria-hidden="true">{t(LETTERS[result][0])}</span><span className={s.hidden}>{t(LETTERS[result][1])}</span></>}
                        </i>}
                    </Link>
                </li>;
            })}
        </ul>
        {!showAll && list.games.length > SHORT_LIST && <button type="button" className={s.more} onClick={() => setShowAll(true)}>
            {t("match_show_games").replace("{count}", String(list.games.length))}
        </button>}
    </section>;
}
