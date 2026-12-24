import type { SofascoreMatch } from "@/types/sofascore";
import { deduplicateMatchesByEventId } from "@/app/util/data/matchDeduplication";
import { resolveSofascoreMatchResult } from "@/app/util/predictions/matchResult";

export type FormResult = "W" | "D" | "L";

/** The last five finished league matches of a team before the fixture. */
export function recentLeagueForm(history: SofascoreMatch[], fixture: SofascoreMatch, team: number) {
    const form = { played: 0, scored: 0, conceded: 0, scoredIn: 0, results: [] as FormResult[] };
    if (!(team > 0)) return form;
    const cutoff = Date.parse(fixture.date);
    const candidates = history.filter(m => {
        if (m.event_id === fixture.event_id || (m.home_team_id !== team && m.away_team_id !== team)) return false;
        if ((m.date.length === 10 || fixture.date.length === 10) && m.date.slice(0, 10) === fixture.date.slice(0, 10)) return false;
        return Date.parse(m.date) < cutoff;
    });
    for (const m of deduplicateMatchesByEventId(candidates).sort((a, b) => Date.parse(b.date) - Date.parse(a.date))) {
        const state = resolveSofascoreMatchResult(m, null);
        const score = state.normalTimeScore ?? (!state.wentToExtraTime && !state.decidedByPenalties ? state.regularScore : null);
        if (!state.isFinished || !score) continue;
        const home = m.home_team_id === team;
        const goals = home ? score.home : score.away;
        form.played++;
        form.scored += goals;
        const against = home ? score.away : score.home;
        form.conceded += against;
        // The matches come from the newest, the results are kept from the oldest.
        form.results.unshift(goals > against ? "W" : goals < against ? "L" : "D");
        form.scoredIn += Number(goals > 0);
        if (form.played === 5) break;
    }
    return form;
}
