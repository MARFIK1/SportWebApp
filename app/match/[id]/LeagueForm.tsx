import type { SofascoreMatch } from "@/types/sofascore";
import { deduplicateMatchesByEventId } from "@/app/util/data/matchDeduplication";
import { resolveSofascoreMatchResult } from "@/app/util/predictions/matchResult";

export function recentLeagueForm(history: SofascoreMatch[], fixture: SofascoreMatch, team: number) {
    const form = { played: 0, scored: 0, conceded: 0, scoredIn: 0 };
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
        form.conceded += home ? score.away : score.home;
        form.scoredIn += Number(goals > 0);
        if (form.played === 5) break;
    }
    return form;
}

export default function LeagueForm({ history, fixture, t }: {
    history: SofascoreMatch[]; fixture: SofascoreMatch; t: (key: string) => string;
}) {
    const sides = [recentLeagueForm(history, fixture, fixture.home_team_id), recentLeagueForm(history, fixture, fixture.away_team_id)];
    if (!sides.some(s => s.played)) return null;
    const metrics = [["scored", "league_goals_for"], ["conceded", "league_goals_against"], ["scoredIn", "league_scored_in"]] as const;
    return <section className="border-b border-gray-200 py-5 dark:border-gray-700" aria-labelledby="league-form">
        <h2 id="league-form" className="mb-3 text-lg font-semibold">{t("recent_league_form")}</h2>
        <table className="w-full table-fixed text-sm tabular-nums">
            <thead><tr className="border-b border-gray-200 dark:border-gray-700">
                <th scope="col" className="w-2/5 py-2 text-left align-bottom font-medium">{t("statistic")}</th>
                {[fixture.home_team, fixture.away_team].map((name, i) => <th key={i} scope="col" className="break-words px-1 py-2 text-right align-bottom">
                    {name}<span className="block text-xs font-normal text-gray-600 dark:text-gray-400">{t("matchday_matches")}: {sides[i].played}</span>
                </th>)}
            </tr></thead>
            <tbody>{metrics.map(([key, label]) => <tr key={key} className="border-b border-gray-200 last:border-0 dark:border-gray-800">
                <th scope="row" className="py-2 text-left font-normal">{t(label)}</th>
                {sides.map((side, i) => <td key={i} className="px-1 text-right">{!side.played ? "–" : key === "scoredIn" ? `${side.scoredIn} / ${side.played}` : side[key]}</td>)}
            </tr>)}</tbody>
        </table>
    </section>;
}
