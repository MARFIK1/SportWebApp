"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useLanguage } from "@/app/components/common/LanguageProvider";
import TeamLogo from "@/app/components/common/TeamLogo";
import { teamLabel } from "@/app/util/i18n/teamLabel";
import LeagueGames from "./LeagueGames";
import { PointsMap, Standings, ZoneKey } from "./LeagueTable";
import { zoneRanges } from "./leagueDisplay";
import { ALL_STAGES, leagueSearch, readLeagueState, type GameList, type LeagueState, type Tab } from "./leagueState";
import type { LeagueView } from "./leagueView";
import s from "./League.module.css";

/** Beside the table the nearest day is enough; the latest results should fit on the first screen too. */
const FIRST_UPCOMING = 3;
const FIRST_RESULTS = 8;

export default function LeagueBoard({ view, today }: { view: LeagueView; today: string }) {
    const { t } = useLanguage();
    const { table, groups, stages, games } = view;
    const hasTable = table !== null || groups.length > 0;
    const address = useSearchParams();
    const [state, setState] = useState(() => readLeagueState(address, view));
    const board = useRef<HTMLDivElement>(null);
    const tabs = useRef<HTMLDivElement>(null);
    const matches = useRef<HTMLDivElement>(null);

    if (games.length === 0) return <p className={s.empty}>{t("league_empty")}</p>;

    const change = (changes: Partial<LeagueState>) => {
        const next = { ...state, ...changes };
        flushSync(() => setState(next));
        const search = leagueSearch(next, window.location.search);
        window.history.replaceState(null, "", `${window.location.pathname}${search && `?${search}`}`);
    };

    // Only a stage picked by the visitor stays when they choose a team; the first one would hide most of its matches.
    const stageWith = (team: number | null) => state.stage ?? (team === null ? view.currentStage : null) ?? ALL_STAGES;
    const gamesOf = (team: number | null, stage: string) => games.filter((game) => (stage === ALL_STAGES || game.stage === stage)
        && (team === null || game.home.id === team || game.away.id === team));
    const { team } = state;
    const stage = stageWith(team);
    const shown = gamesOf(team, stage);
    const inState = (list: GameList) => shown.filter((game) => game.state === list);
    const upcoming = inState("upcoming");
    const results = inState("finished").reverse();
    const noResult = inState("noResult").reverse();
    const hasUpcoming = games.some((game) => game.state === "upcoming");
    const openTabs = ([
        ["table", table ? "league_tab_table" : "league_tab_groups", hasTable],
        ["upcoming", "league_tab_upcoming", hasUpcoming],
        ["results", "league_tab_results", true],
    ] satisfies [Tab, string, boolean][]).filter(([, , open]) => open);
    const tab = openTabs.find(([key]) => key === state.tab)?.[0] ?? (hasTable ? "table" : upcoming.length > 0 ? "upcoming" : "results");

    const chooseTeam = (id: number, button: HTMLElement) => {
        if (id === team) return change({ team: null, limits: {} });
        const plays = gamesOf(id, stageWith(id)).some((game) => game.state === "upcoming");
        change({ team: id, tab: plays ? "upcoming" : "results", limits: {} });
        // On a phone the matches replace the table, so the focus moves to the tab that is open now.
        if (!button.offsetParent) tabs.current?.querySelector<HTMLElement>("[aria-pressed=true]")?.focus();
    };
    const openTab = (key: Tab) => {
        change({ tab: key });
        if (key === "table") board.current?.querySelector("[data-chosen]")?.scrollIntoView({ block: "nearest" });
    };
    const chooseStage = (key: string) => change({ stage: key, limits: {} });

    const choice = { team, onChoose: chooseTeam };
    const zones = table ? zoneRanges(table.zones, table.rows.length) : [];
    const played = table?.rows.map((row) => row.played) ?? [];
    const [fewest, most] = [Math.min(...played), Math.max(...played)];
    const tableName = t(stages.length > 0 ? "league_phase_table" : "league_tab_table");
    const chosen = games.flatMap(({ home, away }) => [home, away]).find(({ id }) => id !== null && id === team);
    const teamName = chosen && teamLabel(chosen.name, t);
    const stageNames = new Map(stages.map(({ key, labelKey, round }) => [key, t(labelKey).replace("{round}", String(round))]));
    const stageIndex = stages.findIndex(({ key }) => key === stage);
    const [before, after] = stageIndex < 0 ? [] : [stages[stageIndex - 1], stages[stageIndex + 1]];
    const listProps = (list: GameList) => ({
        limit: state.limits[list], onLimit: (limit: number | undefined) => change({ limits: { ...state.limits, [list]: limit } }),
        today, oneTeam: team !== null, stageLabels: stage === ALL_STAGES && stages.length > 1 ? stageNames : undefined,
    });
    const chooseHint = <p className={s.note}>{t("league_choose_team")}</p>;
    const skipTable = <button type="button" className={s.skip} onClick={() => matches.current?.focus()}>{t("league_to_matches")}</button>;

    return <>
        {openTabs.length > 1 && <div className={s.phoneTabs} role="group" aria-label={t("league_sections")} ref={tabs}>
            {openTabs.map(([key, label]) => <button key={key} type="button" aria-pressed={key === tab} onClick={() => openTab(key)}>{t(label)}</button>)}
        </div>}
        <div className={s.board} data-tab={tab} data-plain={!hasTable || undefined} ref={board}>
            {table && <section data-panel="table">
                <div className={s.tableHeading}>
                    <h2>{state.map ? t("league_points_map") : tableName}</h2>
                    {!state.map && <button type="button" className={s.fullToggle} aria-expanded={state.full} onClick={() => change({ full: !state.full })}>
                        {t(state.full ? "league_shorter_table" : "view_full_table")}
                    </button>}
                    <button type="button" onClick={() => change({ map: !state.map })}>{t(state.map ? "league_show_table" : "league_show_map")}</button>
                </div>
                {chooseHint}
                <ZoneKey zones={zones} />
                {skipTable}
                {state.map ? <PointsMap rows={table.rows} zones={zones} caption={t("league_points_map")} {...choice} />
                    : <Standings rows={table.rows} zones={zones} full={state.full} caption={tableName} {...choice} />}
                {!state.map && table.otherZones.map((zone) => <p key={zone.team} className={s.note}>{zone.team}: {t(zone.labelKey)}</p>)}
                <p className={s.note}>
                    {t(state.map ? "league_map_note" : "league_row_note")}
                    {fewest !== most && ` ${t("league_table_note").replace("{min}", String(fewest)).replace("{max}", String(most))}`}
                </p>
            </section>}
            {groups.length > 0 && <section data-panel="table">
                <h2>{t("league_stage_groups")}</h2>
                {chooseHint}
                {groups.some(({ letter }) => !letter) ? <p className={s.note}>{t("league_group_letters")}</p>
                    : <nav className={s.letters} aria-label={t("league_go_to_group")}>
                        <span aria-hidden="true">{t("group")}</span>
                        {groups.map(({ key, letter }) => <a key={key} href={`#group-${letter}`} onClick={(event) => {
                            event.preventDefault();
                            const heading = document.getElementById(`group-${letter}`);
                            heading?.focus({ preventScroll: true });
                            heading?.scrollIntoView();
                        }}>{letter}</a>)}
                    </nav>}
                {skipTable}
                <div className={s.groups}>{groups.map(({ key, letter, rows }) => <div key={key}>
                    {letter && <h3 id={`group-${letter}`} tabIndex={-1}>{t("group")} {letter}</h3>}
                    <Standings rows={rows} compact caption={letter ? `${t("group")} ${letter}` : rows.map((row) => teamLabel(row.teamName, t)).join(", ")} {...choice} />
                </div>)}</div>
            </section>}

            <div className={s.matches} ref={matches} tabIndex={-1}>
                {teamName && <div className={s.chosen}>
                    <h2><TeamLogo teamId={team!} alt="" size={28} className={s.crest} /> {teamName}</h2>
                    <Link href={`/team/${team}`} prefetch={false}>{t("league_team_page")}</Link>
                    <button type="button" onClick={() => change({ team: null, limits: {} })}>{t("league_all_teams")}</button>
                </div>}
                {stages.length > 1 && <div className={s.stages}>
                    <label>{t("league_stage")} <select value={stage} onChange={(event) => chooseStage(event.target.value)}>
                        {stages.map(({ key }) => <option key={key} value={key}>{stageNames.get(key)}</option>)}
                        <option value={ALL_STAGES}>{t("league_all_stages")}</option>
                    </select></label>
                    {before && <button type="button" onClick={() => chooseStage(before.key)}><span aria-hidden="true">‹ </span>{stageNames.get(before.key)}</button>}
                    {after && <button type="button" data-after onClick={() => chooseStage(after.key)}>{stageNames.get(after.key)}<span aria-hidden="true"> ›</span></button>}
                </div>}
                {shown.length === 0 && <div className={s.nothing}>
                    <p>{t("league_team_not_in_stage").replace("{team}", teamName ?? "")}</p>
                    <p className={s.actions}><button type="button" onClick={() => chooseStage(ALL_STAGES)}>{t("league_all_stages")}</button></p>
                </div>}
                {hasUpcoming && <section data-panel="upcoming" data-empty={upcoming.length === 0 || undefined} hidden={shown.length === 0}>
                    <h2>{t("league_upcoming")}</h2>
                    {upcoming.length > 0 ? <LeagueGames games={upcoming} atLeast={FIRST_UPCOMING} moreKey="league_more_upcoming" {...listProps("upcoming")} /> : <>
                        <p className={s.note}>{t("league_no_upcoming")}</p>
                        <p className={s.actions}><button type="button" onClick={() => openTab("results")}>{t("league_see_results")}</button></p>
                    </>}
                </section>}
                <section data-panel="results" data-empty={results.length + noResult.length === 0 || undefined} hidden={shown.length === 0}>
                    {results.length > 0 && <>
                        <h2>{t(stages.length > 1 ? "league_tab_results" : "league_results")}</h2>
                        <LeagueGames games={results} atLeast={FIRST_RESULTS} moreKey="league_more_results" {...listProps("finished")} />
                    </>}
                    {noResult.length > 0 && <>
                        <h2>{t("league_no_result")}</h2>
                        <LeagueGames games={noResult} atLeast={FIRST_UPCOMING} moreKey="league_more_results" {...listProps("noResult")} />
                    </>}
                    {results.length + noResult.length === 0 && <p className={s.note}>{t("league_no_results")}</p>}
                </section>
            </div>
        </div>
    </>;
}
