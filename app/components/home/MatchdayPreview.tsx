"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarDaysIcon, ChartBarIcon, ChevronLeftIcon, ChevronRightIcon, ListBulletIcon, StarIcon } from "@heroicons/react/24/outline";
import TeamLogo from "@/app/components/common/TeamLogo";
import { useLanguage } from "@/app/components/common/LanguageProvider";
import { getTeamFavoriteKey, toggleFavoriteValue } from "@/app/util/favorites/favorites";
import { useStoredFavorites } from "@/app/util/favorites/useStoredFavorites";
import { getProbabilityScale } from "@/app/util/predictions/confidence";
import { resolvePredictionMatchResult, formatScorePair } from "@/app/util/predictions/matchResult";
import type { PredictionMatch } from "@/types/predictions";
import s from "./MatchdayPreview.module.css";

type View = "fixtures" | "analysis";
interface Section {
    dataPath: string; leagueName: string; slug: string; matches: PredictionMatch[];
}
interface Props {
    view: View; favoritesOnly: boolean; date: string; dates: string[]; hasReport: boolean;
    sections: Section[]; teamIds: Record<string, number>; eventIds: Record<string, number>;
}
const outcomes = [["HOME", "1"], ["DRAW", "X"], ["AWAY", "2"]] as const;

function Star({ active, label, toggle }: { active: boolean; label: string; toggle: () => void }) {
    return <button className={s.star} type="button" aria-label={label} title={label} aria-pressed={active} onClick={toggle}>
        <StarIcon aria-hidden="true" />
    </button>;
}

function kickoff(match: PredictionMatch) {
    if (match.start_timestamp) return new Intl.DateTimeFormat("en-GB", {
        hour: "2-digit", minute: "2-digit", timeZone: "Europe/Warsaw",
    }).format(new Date(match.start_timestamp * 1000));
    return match.start_time?.match(/(?:^|T)(\d{1,2}:\d{2})/)?.[1] ?? "–";
}

export default function MatchdayPreview({ view, favoritesOnly, date, dates, hasReport, sections, teamIds, eventIds }: Props) {
    const { locale, t } = useLanguage();
    const router = useRouter();
    const [favorites, setFavorites] = useStoredFavorites();
    const teamKey = (name: string) => getTeamFavoriteKey(teamIds[name] ?? null, name);
    const toggle = (group: "teams" | "leagues", key: string) => setFavorites(prev => ({
        ...prev, [group]: toggleFavoriteValue(prev[group], key),
    }));
    const href = (nextDate = date, mode = view, only = favoritesOnly) =>
        `/?date=${nextDate}&view=${mode}${only ? "&favorites=1" : ""}`;
    const index = dates.indexOf(date);
    const visible = sections.map(section => ({
        ...section,
        matches: section.matches.filter(m => !favoritesOnly || favorites.leagues.includes(section.slug) ||
            [m.home_team, m.away_team].some(name => favorites.teams.includes(teamKey(name))))
            .sort((a, b) => kickoff(a).localeCompare(kickoff(b)) || a.home_team.localeCompare(b.home_team)),
    })).filter(section => section.matches.length);
    const matches = visible.flatMap(section => section.matches);
    const dateFormat = new Intl.DateTimeFormat(locale === "pl" ? "pl-PL" : "en-GB", {
        weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
    });
    const dayLabel = (d: string) => dateFormat.format(new Date(d + "T12:00:00Z"));
    function team(name: string) {
        const key = teamKey(name);
        const active = favorites.teams.includes(key);
        return <div className={s.team}>
            {teamIds[name] ? <TeamLogo teamId={teamIds[name]} size={23} alt="" /> :
                <span aria-hidden="true" className={s.badge}>{name.split(/\s+/).slice(0, 2).map(p => p[0]).join("")}</span>}
            <span>{name}</span>
            <Star active={active} label={`${t(active ? "unfavorite_team" : "favorite_team")}: ${name}`} toggle={() => toggle("teams", key)} />
        </div>;
    }

    return <div className={s.board}>
        <header className={s.heading}>
            <h1>{t("matchday_schedule")}</h1>
            <nav className={s.segment} aria-label={t("matchday_schedule")}>
                {(["fixtures", "analysis"] as const).map(mode => {
                    const Icon = mode === "fixtures" ? ListBulletIcon : ChartBarIcon;
                    return <Link key={mode} href={href(date, mode)} scroll={false} aria-current={view === mode ? "page" : undefined}>
                        <Icon aria-hidden="true" />{t(mode === "fixtures" ? "matchday_schedule" : "matchday_analysis")}
                    </Link>;
                })}
            </nav>
        </header>
        <div className={s.toolbar}>
            <div className={s.calendar}>
                <button aria-label={t("previous_dates")} disabled={index <= 0} onClick={() => router.push(href(dates[index - 1]))}><ChevronLeftIcon /></button>
                <label><CalendarDaysIcon aria-hidden="true" />
                    <select aria-label={t("matchday_date")} value={date} onChange={e => router.push(href(e.target.value))}>
                        {dates.map(d => <option key={d} value={d}>{dayLabel(d)}</option>)}
                    </select>
                </label>
                <button aria-label={t("next_dates")} disabled={index >= dates.length - 1} onClick={() => router.push(href(dates[index + 1]))}><ChevronRightIcon /></button>
            </div>
            <nav className={s.filters} aria-label={t("filter_all_matches")}>
                <Link href={href(date, view, false)} scroll={false} aria-current={!favoritesOnly ? "page" : undefined}>{t("filter_all_matches")}</Link>
                <Link href={href(date, view, true)} scroll={false} aria-current={favoritesOnly ? "page" : undefined}><StarIcon />{t("favorites")}</Link>
            </nav>
        </div>
        {hasReport && <p className={s.summary}>
            <span>{t("matchday_matches")}: <b>{matches.length}</b></span>
            <span>{t("matchday_with_picks")}: <b>{matches.filter(m => m.predictions.consensus?.prediction).length}</b></span>
        </p>}
        {!matches.length && <p className={s.empty}>{t(!hasReport ? "report_unavailable" :
            (favoritesOnly && sections.length ? "favorites_empty_title" : "no_matches_for_date_title"))}</p>}
        {visible.map(section => <section key={section.dataPath} className={s.league}>
            <header className={s.leagueHeader}>
                <h2>{section.leagueName}</h2>
                <Star active={favorites.leagues.includes(section.slug)} label={`${t(favorites.leagues.includes(section.slug) ? "unfavorite_league" : "favorite_league")}: ${section.leagueName}`} toggle={() => toggle("leagues", section.slug)} />
                <Link href={`/league/${section.slug}`}>{t("view_standings")} <ChevronRightIcon /></Link>
            </header>
            <div aria-hidden="true" className={`${s.grid} ${s.columns}`}>
                <span>{t("matchday_kickoff")}</span><span>{t("match")}</span><span>{t("matchday_score")}</span>
                <span>{view === "analysis" ? "1 / X / 2" : t("matchday_pick")}</span>
            </div>
            {section.matches.map(match => {
                const id = match.event_id ?? eventIds[`${match.home_team}_vs_${match.away_team}_${date}`];
                const { regularScore, isFinished, displayStatus } = resolvePredictionMatchResult(match);
                const consensus = match.predictions.consensus;
                const pick = consensus?.prediction;
                const probs = consensus?.avg_probabilities;
                const scale = getProbabilityScale(probs);
                const probability = (outcome: keyof NonNullable<typeof probs>) => {
                    const n = probs?.[outcome];
                    return typeof n === "number" && Number.isFinite(n) ? `${Math.round(n * scale)}%` : "–";
                };
                const pickLabel = pick === "HOME" ? t("home_win") : pick === "AWAY" ? t("away_win") : t("draw");
                return <article key={match.id} id={id ? `match-${id}` : undefined} className={`${s.row} ${s.grid}`}>
                    <div className={s.time}><strong>{kickoff(match)}</strong>
                        <small>{t(isFinished ? "full_time" : displayStatus === "inprogress" ? "live" :
                            displayStatus === "postponed" ? "postponed" : displayStatus === "canceled" ? "canceled" : displayStatus === "upcoming" ? "not_started" : "unknown")}</small>
                    </div>
                    <div className={s.teams}>{team(match.home_team)}{team(match.away_team)}</div>
                    <strong className={s.score}>{regularScore ? formatScorePair(regularScore).replace("-", ":") : "–"}</strong>
                    <div className={s.forecast}>
                        {!pick ? <span className={s.muted}>{t("no_result_forecast")}</span> : view === "fixtures" ?
                            <span className={s.pick}>{pickLabel} <b>{probability(pick)}</b></span> :
                            <div className={s.odds}>{outcomes.map(([outcome, label]) => <span key={outcome} data-picked={outcome === pick}>
                                <small>{label}</small><b>{probability(outcome)}</b>
                            </span>)}</div>}
                    </div>
                    {id && <Link className={s.open} href={`/match/${id}?date=${date}${view === "fixtures" ? "&view=fixtures" : ""}${favoritesOnly ? "&favorites=1" : ""}`} prefetch={false}
                        aria-label={`${match.home_team} vs ${match.away_team}`}><ChevronRightIcon /></Link>}
                </article>;
            })}
        </section>)}
    </div>;
}
