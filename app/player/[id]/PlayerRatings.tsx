"use client";

import Link from "next/link";
import type { CSSProperties } from "react";
import { useLanguage } from "@/app/components/common/LanguageProvider";
import TeamLogo from "@/app/components/common/TeamLogo";
import { shortDay } from "@/app/league/[slug]/leagueDisplay";
import { formatRating } from "@/app/team/[id]/TeamLineup";
import { countText } from "@/app/util/i18n/countText";
import { teamLabel } from "@/app/util/i18n/teamLabel";
import { comparedGames, ratingRange, spreadRatings } from "./playerChart";
import type { PlayerView } from "./playerView";
import s from "./Player.module.css";

/** The most matches that fit on a phone. */
const ON_PHONE = 5;

/** His rating in every match next to the ratings of the whole team. */
export default function PlayerRatings({ view: { games: allGames, surname }, today }: { view: PlayerView; today: string }) {
    const { t, locale } = useLanguage();
    const games = comparedGames(allGames);
    const range = ratingRange(games);
    const top = (rating: number) => (range.high - rating) / (range.high - range.low) * 100;
    const levels = Array.from({ length: range.high - range.low + 1 }, (_, index) => range.high - index);
    const rated = games.filter(({ rating }) => rating !== null);
    const best = rated.filter(({ rank }) => rank === 1).length;
    const above = rated.filter(({ rating, teamAverage }) => rating! > teamAverage!).length;
    const times = (count: number) => <b>{countText(t("player_times"), count, locale).replace(" ", "\u00a0")}</b>;

    return <section>
        <div className={s.heading}><h2>{t("player_ratings")}</h2></div>
        <p className={s.sums}>
            {best > 0 && <>{t("player_best_rating")} {times(best)}. </>}
            {t("player_above_average")} {times(above)} {t("player_out_of").replace("{count}", String(rated.length)).replace(" ", "\u00a0")}.
        </p>
        <p className={s.key}>
            <span><i data-key="own" />{surname}</span>
            <span><i data-key="other" />{t("player_teammates")}</span>
            <span><i data-key="average" />{t("player_team_average")}</span>
            {games.length > ON_PHONE && <span className={s.narrow}>{t("player_chart_last").replace("{count}", String(ON_PHONE))}</span>}
        </p>
        <div className={s.chart}>
            <div className={s.levels} aria-hidden="true">{levels.map((level) => <i key={level} style={{ top: `${top(level)}%` }}><span>{level}</span></i>)}</div>
            {games.map(({ game, teamId, rating, teammates, teamAverage }, index) => {
                const rival = game.home.id === teamId ? game.away : game.home;
                const next = games[index + 1]?.rating ?? null;
                const places = spreadRatings(teammates.map((other) => other.rating), rating, range);
                const average = formatRating(teamAverage!, locale);
                const label = [
                    `${teamLabel(rival.name, t)}, ${shortDay(game.day, locale, { today, month: "long" })}`,
                    rating !== null ? `${t("player_rating").toLowerCase()} ${formatRating(rating, locale)}` : t("team_did_not_play"),
                    `${t("player_team_average")} ${average}`,
                ].join(", ");
                return <Link key={game.id} href={`/match/${game.id}?date=${game.day}`} prefetch={false} aria-label={label}
                    className={s.match} data-early={index < games.length - ON_PHONE || undefined}>
                    <span className={s.plot} aria-hidden="true">
                        {rating !== null && next !== null && <svg viewBox="0 0 100 100" preserveAspectRatio="none">
                            <line vectorEffect="non-scaling-stroke" x1="0" x2="100" y1={top(rating)} y2={top(next)} />
                        </svg>}
                        <i className={s.teamAverage} style={{ top: `${top(teamAverage!)}%` }} />
                        {teammates.map((other, order) => <i key={`${other.name} ${order}`} className={s.other} title={`${other.name}, ${formatRating(other.rating, locale)}`}
                            style={{ top: `${top(other.rating)}%`, "--side": places[order].side, "--step": places[order].step } as CSSProperties} />)}
                        {rating !== null ? <b style={{ top: `${top(rating)}%` }}>{formatRating(rating, locale)}</b> : <em>{t("team_did_not_play")}</em>}
                    </span>
                    <span className={s.below} aria-hidden="true">
                        <TeamLogo teamId={rival.id ?? 0} alt="" size={24} className={s.crest} />
                        <b>{shortDay(game.day, locale, { month: "numeric" })}</b>
                        <span>{t("player_average_short")} {average}</span>
                    </span>
                </Link>;
            })}
        </div>
    </section>;
}
