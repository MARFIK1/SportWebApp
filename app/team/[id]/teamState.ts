import type { TeamView } from "./teamView";

/** Narrow screens show one part of the page at a time. */
export type Tab = "games" | "lineup" | "table";

/** What the visitor has set on the page. It is kept in the address, so going back from a match brings it back. */
export interface TeamState {
    tab: Tab;
    /** The match with the shown lineup; null for the newest one. */
    match: number | null;
    /** All results instead of the first ones. */
    more: boolean;
}

const TABS: Tab[] = ["games", "lineup", "table"];

export function readTeamState(params: Pick<URLSearchParams, "get" | "has">, { lineups }: Pick<TeamView, "lineups">): TeamState {
    const match = Number(params.get("match"));
    return {
        tab: TABS.find((tab) => tab === params.get("tab")) ?? "games",
        match: lineups.some(({ game }) => game.id === match) ? match : null,
        more: params.has("more"),
    };
}

export function teamSearch({ tab, match, more }: TeamState): string {
    const params = new URLSearchParams();
    if (tab !== "games") params.set("tab", tab);
    if (match !== null) params.set("match", String(match));
    if (more) params.set("more", "1");
    return params.toString();
}
