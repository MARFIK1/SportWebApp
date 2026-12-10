"use client";

import { useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarDaysIcon, ChartBarIcon, ChevronLeftIcon, ChevronRightIcon, EyeIcon, ListBulletIcon, StarIcon } from "@heroicons/react/24/outline";
import TeamLogo from "@/app/components/common/TeamLogo";
import { useLanguage } from "@/app/components/common/LanguageProvider";
import { getTeamFavoriteKey, toggleFavoriteValue } from "@/app/util/favorites/favorites";
import { useStoredFavorites } from "@/app/util/favorites/useStoredFavorites";
import { resolvePredictionMatchResult } from "@/app/util/predictions/matchResult";
import type { PredictionMatch } from "@/types/predictions";
import MatchdayForecast from "./MatchdayForecast";
import MatchPeek from "./MatchPeek";
import { latestRecordMarkets } from "@/app/match/[id]/prematchSummary";
import { matchdayResult } from "./matchdayResult";
import { visibleMatchdayGroups, type MatchdaySection } from "./matchdayGroups";
import s from "./MatchdayPreview.module.css";

type View = "fixtures" | "analysis";
interface Props {
    view: View; favoritesOnly: boolean; date: string; dates: string[]; hasReport: boolean;
    sections: MatchdaySection[]; teamIds: Record<string, number>; eventIds: Record<string, number>;
}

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

const byKickoff = (a: PredictionMatch, b: PredictionMatch) =>
    kickoff(a).localeCompare(kickoff(b)) || a.home_team.localeCompare(b.home_team);

export default function MatchdayPreview({ view, favoritesOnly, date, dates, hasReport, sections, teamIds, eventIds }: Props) {
    const { locale, t } = useLanguage();
    const router = useRouter();
    const [favorites, setFavorites] = useStoredFavorites();
    const teamKey = (name: string) => getTeamFavoriteKey(teamIds[name] ?? null, name);
    const isFavoriteTeam = (name: string) => favorites.teams.includes(teamKey(name));
    const isFavoriteLeague = (slug: string) => favorites.leagues.includes(slug);
    const toggle = (group: "teams" | "leagues", key: string) => setFavorites(prev => ({
        ...prev, [group]: toggleFavoriteValue(prev[group], key),
    }));
    const href = (nextDate = date, mode = view, only = favoritesOnly) =>
        `/?date=${nextDate}&view=${mode}${only ? "&favorites=1" : ""}`;
    const index = dates.indexOf(date);
    const scope = `${date}|${favoritesOnly}`;
    const [peek, setPeek] = useState<{ key: string; scope: string } | null>(null);
    const peekRef = useRef<HTMLElement>(null);
    const mainRef = useRef<HTMLDivElement>(null);

    const { favorites: favoriteRows, leagues, shownMatches } = visibleMatchdayGroups(sections, {
        isFavoriteMatch: m => isFavoriteTeam(m.home_team) || isFavoriteTeam(m.away_team),
        isFavoriteLeague, favoritesOnly, order: byKickoff,
    });
    const allMatches = sections.flatMap(section => section.matches);

    const dateFormat = new Intl.DateTimeFormat(locale === "pl" ? "pl-PL" : "en-GB", {
        weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
    });
    const dayLabel = (d: string) => dateFormat.format(new Date(d + "T12:00:00Z"));
    const matchHref = (id: number) => `/match/${id}?date=${date}${view === "fixtures" ? "&view=fixtures" : ""}${favoritesOnly ? "&favorites=1" : ""}`;
    const matchId = (match: PredictionMatch) => match.event_id ?? eventIds[`${match.home_team}_vs_${match.away_team}_${date}`];
    if (peek && peek.scope !== scope) setPeek(null);
    const selected = peek?.scope === scope ? shownMatches.find(match => String(match.id) === peek.key) : undefined;
    const peeked = selected ?? shownMatches[0];
    const showPeek = (match: PredictionMatch) => setPeek({ key: String(match.id), scope });

    useLayoutEffect(() => {
        const panel = peekRef.current;
        const main = mainRef.current;
        if (!panel) return;
        panel.style.transform = "";
        const row = selected && main?.querySelector<HTMLElement>("article[data-peek]");
        if (!row || !main) return;
        const height = panel.offsetHeight;
        const { top: rowTop, bottom: rowBottom } = row.getBoundingClientRect();
        const rowVisible = rowBottom > 0 && rowTop < window.innerHeight;
        const top = rowVisible ? Math.max(88, Math.min(rowTop, window.innerHeight - height - 12)) : rowTop;
        const offset = Math.min(top - panel.getBoundingClientRect().top, main.offsetHeight - height);
        if (offset > 0) panel.style.transform = `translateY(${Math.round(offset)}px)`;
    });
    const rowStatus = (match: PredictionMatch) => {
        const { isFinished, displayStatus } = resolvePredictionMatchResult(match);
        const status = isFinished ? "ft" : displayStatus === "inprogress" ? "live" : displayStatus === "postponed" ? "postponed" :
            displayStatus === "canceled" ? "canceled" : null;
        return { status, label: status === "ft" ? t("matchday_full_time") : status ? t(status) : null };
    };

    function team(name: string, goals: number | null) {
        const key = teamKey(name);
        const active = favorites.teams.includes(key);
        return <div className={s.team}>
            {teamIds[name] ? <TeamLogo teamId={teamIds[name]} size={18} alt="" /> :
                <span aria-hidden="true" className={s.badge}>{name.split(/\s+/).slice(0, 2).map(p => p[0]).join("")}</span>}
            <span className={s.name}>{name}</span>
            <Star active={active} label={`${t(active ? "unfavorite_team" : "favorite_team")}: ${name}`} toggle={() => toggle("teams", key)} />
            <b className={s.goals}>{goals ?? ""}</b>
        </div>;
    }

    function row(match: PredictionMatch, leagueName?: string) {
        const id = matchId(match);
        const { regularScore } = resolvePredictionMatchResult(match);
        const { status, label: statusLabel } = rowStatus(match);
        const selected = match === peeked;
        return <article key={match.id} id={id ? `match-${id}` : undefined} className={s.row} data-status={status ?? "upcoming"} data-peek={selected || undefined}>
            <div className={s.time}>
                <span>{kickoff(match)}</span>
                {statusLabel && <small>{statusLabel}</small>}
            </div>
            <div className={s.teams}>
                {leagueName && <small className={s.rowLeague}>{leagueName}</small>}
                {team(match.home_team, regularScore?.home ?? null)}
                {team(match.away_team, regularScore?.away ?? null)}
            </div>
            <div className={s.forecast}>
                <MatchdayForecast consensus={match.predictions.consensus} recorded={latestRecordMarkets(match)?.result ?? null} view={view} t={t} />
            </div>
            <button type="button" className={s.peekButton} aria-controls="match-peek" aria-pressed={selected}
                aria-label={`${t("matchday_peek_show")}: ${match.home_team} vs ${match.away_team}`} title={t("matchday_peek_show")}
                onClick={() => showPeek(match)}><EyeIcon aria-hidden="true" /></button>
            {id ? <Link className={s.open} href={matchHref(id)} prefetch={false}
                aria-label={`${match.home_team} vs ${match.away_team}`}><ChevronRightIcon /></Link> : <span />}
        </article>;
    }

    const sectionId = (slug: string) => `league-${slug}`;
    const jumpTargets = [
        ...(favoriteRows.length ? [{ id: "league-favorites", label: t("matchday_favorite_teams"), count: favoriteRows.length }] : []),
        ...leagues.map(section => ({ id: sectionId(section.slug), label: section.leagueName, count: section.matches.length })),
    ];
    const jumpTo = (id: string) => document.getElementById(id)?.scrollIntoView({ block: "start" });

    const forecastColumns = <span aria-hidden="true" className={s.columns}>
        {view === "analysis" ? <><span>1</span><span>X</span><span>2</span></> : <span>{t("matchday_pick")}</span>}
    </span>;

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
            {hasReport && <p className={s.summary}>
                <span>{t("matchday_matches")} <b>{shownMatches.length}</b></span>
                <span>{t("matchday_with_picks")} <b>{shownMatches.filter(m => matchdayResult(m)).length}</b></span>
            </p>}
            <nav className={s.filters} aria-label={t("filter_all_matches")}>
                <Link href={href(date, view, false)} scroll={false} aria-current={!favoritesOnly ? "page" : undefined}>{t("filter_all_matches")}</Link>
                <Link href={href(date, view, true)} scroll={false} aria-current={favoritesOnly ? "page" : undefined}><StarIcon aria-hidden="true" />{t("favorites")}</Link>
            </nav>
        </div>
        <div className={s.layout}>
            {jumpTargets.length > 1 && <nav className={s.leagueNav} aria-label={t("matchday_leagues")}>
                <h2>{t("matchday_leagues")}</h2>
                <ul>{jumpTargets.map(target => <li key={target.id}>
                    <a href={`#${target.id}`} onClick={e => { e.preventDefault(); jumpTo(target.id); }}>
                        <span>{target.label}</span>{target.count > 0 && <small>{target.count}</small>}
                    </a>
                </li>)}</ul>
            </nav>}
            <div ref={mainRef} className={s.main}>
                {jumpTargets.length > 1 && <label className={s.jump}>
                    <select aria-label={t("matchday_jump_to_league")} value="" onChange={e => jumpTo(e.target.value)}>
                        <option value="" disabled>{t("matchday_jump_to_league")}</option>
                        {jumpTargets.map(target => <option key={target.id} value={target.id}>
                            {target.count > 0 ? `${target.label} (${target.count})` : target.label}
                        </option>)}
                    </select>
                </label>}
                {!shownMatches.length && <p className={s.empty}>{t(!hasReport ? "report_unavailable" :
                    (favoritesOnly && allMatches.length ? "favorites_empty_title" : "no_matches_for_date_title"))}</p>}
                {favoriteRows.length > 0 && <section id="league-favorites" className={`${s.league} ${s.favorites}`}>
                    <header className={s.leagueHeader}>
                        <StarIcon aria-hidden="true" className={s.favoriteMark} />
                        <h2>{t("matchday_favorite_teams")}</h2>
                        <span className={s.count}>{favoriteRows.length}</span>
                        {forecastColumns}
                    </header>
                    {favoriteRows.map(({ match, section }) => row(match, section.leagueName))}
                </section>}
                {leagues.map(section => {
                    const active = isFavoriteLeague(section.slug);
                    return <section key={section.dataPath} id={sectionId(section.slug)} className={s.league}>
                        <header className={s.leagueHeader}>
                            <Star active={active} label={`${t(active ? "unfavorite_league" : "favorite_league")}: ${section.leagueName}`} toggle={() => toggle("leagues", section.slug)} />
                            <h2><Link href={`/league/${section.slug}`} title={t("view_standings")}>{section.leagueName}</Link></h2>
                            {section.matches.length > 0 && <span className={s.count}>{section.matches.length}</span>}
                            {section.matches.length > 0 && forecastColumns}
                        </header>
                        {section.matches.map(match => row(match))}
                        {section.movedToFavorites > 0 && <p className={s.moved}>
                            {t("matchday_in_favorites")} <b>{section.movedToFavorites}</b>
                        </p>}
                    </section>;
                })}
            </div>
            {peeked && <aside ref={peekRef} id="match-peek" className={s.peek} aria-labelledby="match-peek-title" aria-live="polite">
                <MatchPeek key={peeked.id} match={peeked} kickoff={kickoff(peeked)} statusLabel={rowStatus(peeked).label}
                    href={matchId(peeked) ? matchHref(matchId(peeked)) : null} locale={locale === "pl" ? "pl-PL" : "en-GB"} t={t} />
            </aside>}
        </div>
    </div>;
}
