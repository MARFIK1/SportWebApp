"use client";

import { useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
    AdjustmentsHorizontalIcon, CalendarDaysIcon, ChevronLeftIcon, ChevronRightIcon, InformationCircleIcon, StarIcon, XMarkIcon,
} from "@heroicons/react/24/outline";
import { useLanguage } from "@/app/components/common/LanguageProvider";
import TeamLogo from "@/app/components/common/TeamLogo";
import TeamName from "@/app/components/common/TeamName";
import type { ConsensusConfidenceBucketRow } from "@/app/util/data/predictionService";
import { getTeamFavoriteKey } from "@/app/util/favorites/favorites";
import { useStoredFavorites } from "@/app/util/favorites/useStoredFavorites";
import { teamLabel } from "@/app/util/i18n/teamLabel";
import { getProbabilityScale } from "@/app/util/predictions/confidence";
import { kickoffTime } from "@/app/util/predictions/kickoff";
import { settleSavedResultPicks } from "@/app/util/predictions/marketSettlement";
import type { MatchResult, ModelPrediction, PredictionMatch } from "@/types/predictions";
import {
    bucketRange, contestedRows, countOf, matchesFilter, pickLevel, similarPicks, sortRows, strongRows, toBoardRow, wholePercent,
    type BoardFilter, type BoardRow, type BoardSort,
} from "./predictionBoard";
import DayChart from "./DayChart";
import s from "./Predictions.module.css";

type Translate = (key: string) => string;

interface PredictionsClientProps {
    matches: PredictionMatch[];
    leagues: { dataPath: string; name: string; count: number; slug: string }[];
    teamIds: Record<string, number>;
    date: string;
    dates: string[];
    basePath: string;
    buckets: ConsensusConfidenceBucketRow[];
    /** The "how reliable are these picks" panel, rendered on the server. */
    children?: ReactNode;
}

const OUTCOMES: [MatchResult, string, string][] = [["HOME", "1", "board_home_win"], ["DRAW", "X", "draw"], ["AWAY", "2", "board_away_win"]];
const FILTERS: [BoardFilter, string][] = [
    ["all", "filter_all_matches"], ["highConfidence", "filter_high_confidence"], ["contested", "filter_contested"],
    ["drawWatch", "filter_draw_watch"], ["favorites", "favorites"], ["finished", "filter_finished"], ["upcoming", "filter_upcoming"],
];
const SORTS: [BoardSort, string][] = [
    ["kickoff", "sort_kickoff"], ["confidence", "sort_confidence"], ["agreement", "sort_agreement"], ["drawProbability", "sort_draw_probability"],
];
const HIGHLIGHTS = 4;
const PHONE_HIGHLIGHTS = 3;
const FIRST_ROWS = 10;

const symbol = (pick: MatchResult | null) => OUTCOMES.find(([outcome]) => outcome === pick)?.[1] ?? "–";

export function SavedPickResult({ saved, prediction, t }: {
    saved: ReturnType<typeof settleSavedResultPicks>[string] | undefined;
    prediction: string | null;
    t: Translate;
}) {
    if (!saved || saved.prediction !== prediction) {
        return <span className={s.muted}>{t("unconfirmed_forecast")}</span>;
    }
    return <span className={saved.correct ? s.good : s.bad} aria-label={saved.correct ? t("correct") : t("incorrect")} role="img">
        <span aria-hidden="true">{saved.correct ? "✓" : "✗"}</span>
    </span>;
}

/** The chances of the home win, the draw and the away win as one bar with the numbers inside. */
export function ChanceBar({ probabilities, pick, level, t }: {
    probabilities: Partial<Record<MatchResult, number | null>>; pick: string | null; level?: "strong" | "contested"; t: Translate;
}) {
    if (!pick) return <span className={s.noForecast}>{t("no_forecast")}</span>;
    return <span className={s.bar} data-level={level}>{OUTCOMES.map(([outcome, , label]) => {
        const picked = outcome === pick;
        return <span key={outcome} data-picked={picked || undefined} style={{ flexGrow: probabilities[outcome] ?? 0 }}>
            <span className={s.hidden}>{t(label)}: </span>{wholePercent(probabilities[outcome])}
            {picked && <span className={s.hidden}> ({t("board_pick")})</span>}
        </span>;
    })}</span>;
}

export function RowTags({ row, t }: { row: BoardRow; t: Translate }) {
    return <>
        {row.settled && <span className={s.tag} data-tone={row.settled === "correct" ? "good" : "bad"}>
            <span aria-hidden="true">{row.settled === "correct" ? "✓" : "✗"}</span> {t(row.settled)}
        </span>}
        {row.unconfirmed && <span className={s.tag}>{t("unconfirmed_forecast")}</span>}
        {row.drawWatch && <span className={s.tag} data-tone="warn">{t("draw_watch")}</span>}
        {row.drawByRule && !row.drawWatch && !row.settled && <span className={s.tag} data-tone="warn">{t("board_draw_rule_tag")}</span>}
    </>;
}

function Agreement({ row: { agreement, settled }, t }: { row: BoardRow; t: Translate }) {
    if (!agreement) return null;
    return <span className={s.agreement} data-low={agreement.count * 2 <= agreement.total || undefined} data-settled={settled ? true : undefined}>
        {countOf(agreement.count, agreement.total, t)}<span> {t("board_models")}</span>
    </span>;
}

export function MatchDetails({ row, buckets, href, t }: {
    row: BoardRow; buckets: ConsensusConfidenceBucketRow[]; href: string | null; t: Translate;
}) {
    const models = Object.entries(row.match.predictions).filter(([name]) => name !== "consensus") as [string, ModelPrediction][];
    const saved = settleSavedResultPicks(row.match);
    const judged = models.some(([name]) => saved[name]);
    const similar = row.pick ? similarPicks(row.confidence, buckets) : null;
    return <>
        {row.pick && <p>
            <b>{symbol(row.pick)} · {t(OUTCOMES.find(([outcome]) => outcome === row.pick)![2])}.</b>{" "}
            {row.agreement && t("board_agreement_sentence").replace("{count}", String(row.agreement.count)).replace("{total}", String(row.agreement.total))}{" "}
            {similar && t("board_similar_sentence").replace("{range}", bucketRange(similar, t))
                .replace("{correct}", String(similar.correct)).replace("{total}", String(similar.total))}
        </p>}
        {row.drawByRule && <p className={s.muted}>{t("board_draw_rule")}</p>}
        {row.unconfirmed && <p className={s.muted}>{t("board_unconfirmed_note")}</p>}
        {row.result.isFinished && !row.unconfirmed && models.length > 0 && !judged && <p className={s.muted}>{t("board_models_unsaved")}</p>}
        {models.length > 0 && <ul className={s.models}>{models.map(([name, model]) => {
            const scale = getProbabilityScale(model.probabilities);
            const probabilities = Object.fromEntries(OUTCOMES.map(([outcome]) => {
                const value = model.probabilities?.[outcome];
                return [outcome, typeof value === "number" ? value * scale : null];
            }));
            return <li key={name}>
                <span>{name}</span>
                <ChanceBar probabilities={probabilities} pick={model.prediction} t={t} />
                {judged && <SavedPickResult saved={saved[name]} prediction={model.prediction} t={t} />}
            </li>;
        })}</ul>}
        {href && <Link className={s.matchLink} href={href} prefetch={false}>{t("board_open_match")}<ChevronRightIcon aria-hidden="true" /></Link>}
    </>;
}

export default function PredictionsClient({ matches, leagues, teamIds, date, dates, basePath, buckets, children }: PredictionsClientProps) {
    const { locale, t } = useLanguage();
    const router = useRouter();
    const [favorites] = useStoredFavorites();
    const [league, setLeague] = useState("all");
    const [filter, setFilter] = useState<BoardFilter>("all");
    const [sort, setSort] = useState<BoardSort>("kickoff");
    const [expanded, setExpanded] = useState<string | null>(null);
    const [showAll, setShowAll] = useState(false);
    const [controlsOpen, setControlsOpen] = useState(false);
    const help = useRef<HTMLDialogElement>(null);

    const rows = useMemo(() => matches.map(toBoardRow), [matches]);
    const leagueByKey = new Map(leagues.map(item => [item.dataPath, item]));
    const activeLeague = leagueByKey.has(league) ? league : "all";
    const isFavorite = ({ match, leagueKey }: BoardRow) =>
        favorites.leagues.includes(leagueKey) || favorites.leagues.includes(leagueByKey.get(leagueKey)?.slug ?? leagueKey)
        || [match.home_team, match.away_team].some(name => favorites.teams.includes(getTeamFavoriteKey(teamIds[name] ?? null, name)));

    const leagueRows = activeLeague === "all" ? rows : rows.filter(row => row.leagueKey === activeLeague);
    const list = sortRows(leagueRows.filter(row => matchesFilter(row, filter, isFavorite)), sort);
    const strong = strongRows(leagueRows);
    const contested = contestedRows(leagueRows);
    const shortened = filter === "all" && !showAll && list.length > FIRST_ROWS + 2;
    const activeControls = [activeLeague !== "all", filter !== "all", sort !== "kickoff"].filter(Boolean).length;
    const finishedCount = rows.filter(row => row.result.isFinished).length;
    const mixedDay = finishedCount > 0 && finishedCount < rows.length;
    const visibleFilters = FILTERS.filter(([key]) => mixedDay || key === filter || (key !== "finished" && key !== "upcoming"));
    const index = dates.indexOf(date);
    const dayFormat = new Intl.DateTimeFormat(locale === "pl" ? "pl-PL" : "en-GB", {
        weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
    });

    const goTo = (next: string) => router.push(`${basePath}?date=${next}`);
    const choose = (next: BoardFilter) => { setFilter(next); setExpanded(null); };
    const reset = () => { choose("all"); setLeague("all"); setSort("kickoff"); };
    const leagueName = (row: BoardRow) => leagueByKey.get(row.leagueKey)?.name ?? row.leagueKey;
    const toggleProps = (key: string) => ({
        type: "button" as const,
        "aria-expanded": expanded === key,
        "aria-controls": `prediction-${key}`,
        onClick: () => setExpanded(expanded === key ? null : key),
    });
    const details = (key: string, row: BoardRow) => expanded === key && <div id={`prediction-${key}`} className={s.details}>
        <MatchDetails row={row} buckets={buckets} t={t}
            href={row.match.event_id ? `/match/${row.match.event_id}?date=${date}` : null} />
    </div>;

    const status = (row: BoardRow) => {
        const { isFinished, displayStatus } = row.result;
        if (isFinished) return t("matchday_full_time");
        return displayStatus === "inprogress" ? t("live") : displayStatus === "postponed" || displayStatus === "canceled" ? t(displayStatus) : null;
    };

    function side(name: string, goals: number | null, picked: boolean, away = false) {
        const label = teamLabel(name, t);
        return <span className={s.side} data-away={away || undefined} data-picked={picked || undefined}>
            {teamIds[name] ? <TeamLogo teamId={teamIds[name]} size={18} alt="" /> :
                <span aria-hidden="true" className={s.badge}>{label.split(/\s+/).slice(0, 2).map(part => part[0]).join("")}</span>}
            <span className={s.name}><TeamName label={label} wide /></span>
            {goals !== null && <b className={s.goals}>{goals}</b>}
        </span>;
    }

    /** Opens the match in the list below the chart. */
    function openInList(row: BoardRow) {
        const key = `list-${row.match.id}`;
        setShowAll(true);
        setExpanded(key);
        requestAnimationFrame(() => {
            const button = document.getElementById(key);
            button?.focus({ preventScroll: true });
            button?.scrollIntoView({ block: "center" });
        });
    }

    function highlight(area: "strong" | "contested", row: BoardRow) {
        const key = `${area}-${row.match.id}`;
        const { match, pick, result: { regularScore } } = row;
        const team = (name: string, picked: boolean) =>
            <span data-picked={picked || undefined}><TeamName label={teamLabel(name, t)} wide /></span>;
        return <li key={key}>
            <button className={s.highlight} {...toggleProps(key)}>
                {area === "strong" ? <b className={s.percent}>{wholePercent(row.confidence)}</b> : <span className={s.muted}>{kickoffTime(match)}</span>}
                <span className={s.pair}>
                    {team(match.home_team, pick === "HOME")} {regularScore ? <b>{regularScore.home}:{regularScore.away}</b> : "–"} {team(match.away_team, pick === "AWAY")}
                </span>
                <span className={s.verdict}>
                    {area === "strong" && !row.settled && <span className={s.muted}>{kickoffTime(match)}</span>}
                    {area === "contested" && !row.drawWatch && !row.settled && <Agreement row={row} t={t} />}
                    {row.settled
                        ? <span className={row.settled === "correct" ? s.good : s.bad} role="img" aria-label={t(row.settled)}>{row.settled === "correct" ? "✓" : "✗"}</span>
                        : <RowTags row={{ ...row, drawByRule: false, unconfirmed: false }} t={t} />}
                </span>
            </button>
            {details(key, row)}
        </li>;
    }

    function highlights(area: "strong" | "contested", title: string, items: BoardRow[], empty: string, more: BoardFilter) {
        return <section aria-labelledby={`board-${area}`} data-area={area}>
            <header>
                <h3 id={`board-${area}`}>{t(title)}</h3>
                {items.length > PHONE_HIGHLIGHTS && <button type="button" className={s.more} data-phone={items.length <= HIGHLIGHTS || undefined} onClick={() => choose(more)}>
                    {t("board_all")} ({items.length})
                </button>}
            </header>
            {items.length ? <ul>{items.slice(0, HIGHLIGHTS).map(row => highlight(area, row))}</ul> : <p className={s.empty}>{t(empty)}</p>}
        </section>;
    }

    const heading = <header className={s.heading}>
        {basePath === "/admin" ? <h2>{t("predictions")}</h2> : <h1>{t("predictions")}</h1>}
        <div className={s.calendar}>
            <button type="button" aria-label={t("previous_dates")} disabled={index <= 0} onClick={() => goTo(dates[index - 1])}><ChevronLeftIcon /></button>
            <label><CalendarDaysIcon aria-hidden="true" />
                <select aria-label={t("matchday_date")} value={date} onChange={event => goTo(event.target.value)}>
                    {dates.map(day => <option key={day} value={day}>{dayFormat.format(new Date(`${day}T12:00:00Z`))}</option>)}
                </select>
            </label>
            <button type="button" aria-label={t("next_dates")} disabled={index >= dates.length - 1} onClick={() => goTo(dates[index + 1])}><ChevronRightIcon /></button>
        </div>
        {matches.length > 0 && <button type="button" className={s.help} onClick={() => help.current?.showModal()}><InformationCircleIcon aria-hidden="true" />{t("board_help")}</button>}
    </header>;

    if (!matches.length) return <>{heading}<p className={s.empty}>{t("no_data")}</p></>;

    return <>
        {heading}

        <button type="button" className={s.controlsToggle} aria-expanded={controlsOpen} aria-controls="prediction-controls" onClick={() => setControlsOpen(!controlsOpen)}>
            <AdjustmentsHorizontalIcon aria-hidden="true" />{t("board_controls")}{activeControls > 0 && ` (${activeControls})`}
        </button>
        <div id="prediction-controls" className={s.controls} data-open={controlsOpen || undefined}>
            <div className={s.tabs} role="group" aria-label={t("filter_label")}>{visibleFilters.map(([key, label]) =>
                <button key={key} type="button" aria-pressed={filter === key} onClick={() => choose(key)}>
                    {key === "favorites" && <StarIcon aria-hidden="true" />}{t(label)}
                    <small>{leagueRows.filter(row => matchesFilter(row, key, isFavorite)).length}</small>
                </button>)}
            </div>
            <div className={s.selects}>
                <select aria-label={t("matchday_leagues")} value={activeLeague} onChange={event => { setLeague(event.target.value); setExpanded(null); }}>
                    <option value="all">{t("all_leagues")} ({rows.length})</option>
                    {leagues.map(item => <option key={item.dataPath} value={item.dataPath}>{item.name} ({item.count})</option>)}
                </select>
                <select aria-label={t("sort_label")} value={sort} onChange={event => { setSort(event.target.value as BoardSort); setExpanded(null); }}>
                    {SORTS.map(([key, label]) => <option key={key} value={key}>{t(label)}</option>)}
                </select>
                {activeControls > 0 && <button type="button" className={s.reset} onClick={reset}>{t("reset_filters")}</button>}
            </div>
        </div>

        <div className={s.main}>
            {filter === "all" && <div className={s.questions}>
                <section className={s.panel} aria-labelledby="board-day">
                    <header><h2 id="board-day">{t("board_day_title")}</h2><span className={s.count}>{leagueRows.filter(row => row.pick).length}</span></header>
                    <DayChart rows={leagueRows} onOpen={openInList} t={t} />
                    <div className={s.ends}>
                        {highlights("contested", "board_contested_title", contested, "board_contested_empty", "contested")}
                        {highlights("strong", "board_strong_title", strong, "board_strong_empty", "highConfidence")}
                    </div>
                </section>
                <section className={s.panel} aria-labelledby="board-trust">
                    <header><h2 id="board-trust">{t("board_trust_title")}</h2></header>
                    {children}
                </section>
            </div>}

            <section className={s.panel} aria-labelledby="board-list">
                <header>
                    <h2 id="board-list">{t(FILTERS.find(([key]) => key === filter)![1])}</h2>
                    <span className={s.count}>{list.length}</span>
                    {list.length > 0 && <p className={s.legend}>{["strong", "contested"].map(level =>
                        <span key={level}><i className={s.sample} data-level={level} />{t(`board_key_${level}`)}</span>)}</p>}
                </header>
                {list.length > 0 && <div className={s.columns} aria-hidden="true">
                    {["time", "league", "home", "chances", "away", "models"].map(key => <span key={key}>{t(`board_col_${key}`)}</span>)}
                </div>}
                {list.length === 0 && <p className={s.empty}>{t(filter === "favorites" ? "board_favorites_empty" : "no_matches_after_filters")}</p>}
                <ul>{(shortened ? list.slice(0, FIRST_ROWS) : list).map(row => {
                    const key = `list-${row.match.id}`;
                    const { regularScore, penaltyScore } = row.result;
                    return <li key={key}>
                        <button id={key} className={s.row} {...toggleProps(key)}>
                            {side(row.match.home_team, regularScore?.home ?? null, row.pick === "HOME")}
                            {side(row.match.away_team, regularScore?.away ?? null, row.pick === "AWAY", true)}
                            <ChanceBar probabilities={row.probabilities} pick={row.pick} level={pickLevel(row)} t={t} />
                            <span className={s.meta}>
                                <span className={s.time}>{kickoffTime(row.match)}{status(row) && <small data-done={row.result.isFinished || undefined}>{status(row)}</small>}</span>
                                <span className={s.league}>{leagueName(row)}
                                    {penaltyScore && <small>{t("penalties")} {penaltyScore.home}:{penaltyScore.away}</small>}
                                </span>
                                <span className={s.verdict}><Agreement row={row} t={t} /><RowTags row={row} t={t} /></span>
                            </span>
                            <ChevronRightIcon className={s.chevron} aria-hidden="true" />
                        </button>
                        {details(key, row)}
                    </li>;
                })}</ul>
                {shortened && <button type="button" className={s.more} onClick={() => setShowAll(true)}>{t("board_show_all")} ({list.length})</button>}
            </section>
        </div>

        <dialog ref={help} className={s.dialog} aria-labelledby="board-help" onClick={event => { if (event.target === help.current) help.current.close(); }}>
            <div>
                <header><h2 id="board-help">{t("board_help")}</h2>
                    <button type="button" aria-label={t("board_close")} onClick={() => help.current?.close()}><XMarkIcon /></button></header>
                {["board_help_outcomes", "board_help_agreement", "board_help_strong", "board_help_contested", "board_help_draw", "board_help_limits"]
                    .map(key => <p key={key}>{t(key)}</p>)}
            </div>
        </dialog>
    </>;
}
