"use client";

import { useSearchParams } from "next/navigation";
import { useRef, useState, type CSSProperties } from "react";
import { flushSync } from "react-dom";
import { useLanguage } from "@/app/components/common/LanguageProvider";
import TeamGames from "./TeamGames";
import TeamLineup from "./TeamLineup";
import { PlayersGrid, Squad } from "./TeamPlayers";
import { Competitions, NextGame } from "./TeamSummary";
import TeamTable from "./TeamTable";
import { readTeamState, teamSearch, type Tab, type TeamState } from "./teamState";
import type { TeamView } from "./teamView";
import s from "./Team.module.css";

type Section = "competitions" | "next" | "games" | "side" | "table";

/** On a wide screen a single competition says the same as the table next to it. */
function repeatsTable({ competitions, next, lineups, table }: TeamView): boolean {
    return competitions.length === 1 && !next && lineups.length === 0 && table !== null;
}

/** Grid areas of the wide layout: the matches on the left; without lineups the table moves to the right column, above the squad. */
function places(view: TeamView): Partial<Record<Section, string>> {
    const { competitions, next, lineups, table } = view;
    const hasCompetitions = competitions.length > 0 && !repeatsTable(view);
    if (lineups.length > 0) return {
        competitions: "1 / 1", next: "1 / 2",
        games: hasCompetitions ? "2 / 1" : "1 / 1 / 4",
        side: `${next ? 2 : 1} / 2 / 4`,
        table: "3 / 1",
    };
    const right = ([next ? "next" : hasCompetitions && "competitions", table && "table", "side"] as const).filter((name) => !!name);
    return {
        competitions: "1 / 1",
        ...Object.fromEntries(right.map((name, index) => [name, `${index + 1} / 2${name === "side" ? " / 4" : ""}`])),
        games: `${next && hasCompetitions ? 2 : 1} / 1 / 4`,
    };
}

export default function TeamBoard({ view, today }: { view: TeamView; today: string }) {
    const { t } = useLanguage();
    const address = useSearchParams();
    const [state, setState] = useState(() => readTeamState(address, view));
    const tabs = useRef<HTMLDivElement>(null);
    const games = useRef<HTMLElement>(null);
    const side = useRef<HTMLElement>(null);

    const { competitions, next, lineups, table, squad, unused } = view;
    const lineup = lineups.find(({ game }) => game.id === state.match) ?? lineups.at(-1);
    const hasSide = lineup !== undefined || squad.length > 0;
    const openTabs = ([["games", "team_tab_games", true], ["lineup", lineup ? "team_lineup" : "squad", hasSide], ["table", "league_tab_table", table !== null]] satisfies [Tab, string, boolean][])
        .filter(([, , open]) => open);
    // A list of matches and a squad are short enough to stand one under the other.
    const hasTabs = openTabs.length > 1 && (table !== null || lineup !== undefined);
    const tab = openTabs.find(([key]) => key === state.tab)?.[0] ?? "games";
    const place = places(view);
    const at = (name: Section) => ({ "--at": place[name] }) as CSSProperties;
    const panel = (name: Tab) => ({ "data-closed": (hasTabs && name !== tab) || undefined });

    const change = (changes: Partial<TeamState>) => {
        const nextState = { ...state, ...changes };
        flushSync(() => setState(nextState));
        const search = teamSearch(nextState);
        window.history.replaceState(null, "", `${window.location.pathname}${search && `?${search}`}`);
    };
    const chooseLineup = (match: number) => {
        // On a phone the lineup replaces the matches, so the focus moves to the same match above the pitch.
        const narrow = tabs.current?.offsetParent != null;
        change(narrow ? { match, tab: "lineup" } : { match });
        if (!narrow) return;
        side.current?.querySelector<HTMLElement>("[aria-pressed=true]")?.focus({ preventScroll: true });
        tabs.current?.scrollIntoView();
    };
    const openTab = (key: Tab) => {
        change({ tab: key });
        if ((tabs.current?.getBoundingClientRect().top ?? 0) < 0) tabs.current?.scrollIntoView();
        if (key === "games" && state.match !== null) games.current?.querySelector("[aria-pressed=true]")?.scrollIntoView({ block: "nearest" });
    };

    return <div className={s.board} data-single={!hasSide && !table && !next ? true : undefined} data-pair={(competitions.length > 0 && next !== null) || undefined}>
        {competitions.length > 0 && <section style={at("competitions")} aria-label={t("team_competitions")}
            data-repeated={repeatsTable(view) || undefined}>
            <Competitions competitions={competitions} />
        </section>}
        {next && <section style={at("next")}><NextGame next={next} today={today} /></section>}
        {hasTabs && <div className={s.tabs} role="group" aria-label={t("league_sections")} ref={tabs}>
            {openTabs.map(([key, label]) => <button key={key} type="button" aria-pressed={key === tab} onClick={() => openTab(key)}>{t(label)}</button>)}
        </div>}
        <section style={at("games")} {...panel("games")} data-under-tabs={hasTabs || undefined} ref={games}>
            <TeamGames view={view} today={today} shownLineup={lineup?.game.id ?? null} onLineup={chooseLineup} more={state.more} onMore={(more) => change({ more })} />
        </section>
        {hasSide && <section style={at("side")} {...panel("lineup")} data-under-tabs={(hasTabs && !lineup) || undefined} ref={side}>
            {lineup ? <>
                <TeamLineup lineup={lineup} lineups={lineups} onChoose={chooseLineup} teamId={view.id} today={today} />
                <PlayersGrid view={view} shownLineup={lineup.game.id} />
                <Squad title={t("team_unused")} players={unused} folded />
                <Squad title={t("team_rest")} players={squad} note={t("team_squad_note")} folded />
            </> : <Squad title={t("squad")} players={squad} note={t("team_squad_note")} />}
        </section>}
        {table && <section style={at("table")} {...panel("table")}><TeamTable view={view} today={today} /></section>}
    </div>;
}
