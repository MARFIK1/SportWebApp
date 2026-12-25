import Link from "next/link";
import type { StandingRow } from "@/app/util/data/dataService";
import { isFinishedMatchStatus, isInactiveMatchStatus, normalizeMatchStatus } from "@/app/util/data/matchStatus";
import { resolveSofascoreMatchResult } from "@/app/util/predictions/matchResult";
import type { SofascoreMatch } from "@/types/sofascore";
import s from "./Match.module.css";

/** The rows of both teams with their neighbours; null marks the rows left out. */
export function excerptRows(standings: StandingRow[], teamIds: number[]): (StandingRow | null)[] {
    const near = (index: number) => [index - 1, index, index + 1].some(i => teamIds.includes(standings[i]?.teamId));
    const shown = standings.map((_, index) => near(index));
    return standings.flatMap((row, index) => {
        // A gap of one row takes as much space as the row itself.
        if (shown[index] || (shown[index - 1] && shown[index + 1])) return [row];
        return index === 0 || shown[index - 1] ? [null] : [];
    });
}

function playoffScore(match: SofascoreMatch, t: (key: string) => string): string {
    const { regularScore, penaltyScore } = resolveSofascoreMatchResult(match, null);
    if (isFinishedMatchStatus(match.status) && regularScore) {
        return `${regularScore.home}:${regularScore.away}${penaltyScore ? ` (${t("match_penalties")} ${penaltyScore.home}:${penaltyScore.away})` : ""}`;
    }
    if (isInactiveMatchStatus(match.status)) return t(normalizeMatchStatus(match.status) === "canceled" ? "canceled" : "postponed");
    return t("not_started");
}

export default function LeagueTableExcerpt({ standings, homeTeamId, awayTeamId, leagueName, leagueSlug, playoffMatches, locale, t }: {
    standings: StandingRow[];
    homeTeamId: number;
    awayTeamId: number;
    leagueName: string;
    leagueSlug: string;
    playoffMatches: SofascoreMatch[];
    locale: string;
    t: (key: string) => string;
}) {
    if (!standings.length) return null;
    const rows = excerptRows(standings, [homeTeamId, awayTeamId]);
    const date = new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" });
    return <section>
        <h2>{t("match_table")} {leagueName}</h2>
        {rows.some(Boolean) && <table className={s.table}>
            <thead><tr>
                <th scope="col">#</th><th scope="col">{t("team")}</th><th scope="col">{t("played_short")}</th>
                <th scope="col">{t("match_goals_column")}</th><th scope="col">{t("points_short")}</th>
            </tr></thead>
            <tbody>{rows.map((row, index) => row ? <tr key={row.teamId} data-playing={row.teamId === homeTeamId || row.teamId === awayTeamId || undefined}>
                <td>{row.position}</td>
                <th scope="row"><Link href={`/team/${row.teamId}`} prefetch={false}>{row.teamName}</Link></th>
                <td>{row.played}</td><td>{row.goalsFor}:{row.goalsAgainst}</td><td>{row.points}</td>
            </tr> : <tr key={`gap-${index}`} aria-hidden="true"><td colSpan={5}>…</td></tr>)}</tbody>
        </table>}
        <p className={s.note}>{t("match_table_note")} <Link href={`/league/${leagueSlug}`} prefetch={false}>{t("view_full_table")}</Link></p>
        {playoffMatches.length > 0 && <>
            <h3>{t("playoff_context")}</h3>
            <ul className={s.games}>{playoffMatches.map(match => <li key={match.event_id}>
                <Link href={`/match/${match.event_id}?date=${match.date.slice(0, 10)}`} prefetch={false}>
                    <time dateTime={match.date.slice(0, 10)}>{date.format(new Date(match.date.slice(0, 10)))}</time>
                    <span>{match.home_team}</span><b>{playoffScore(match, t)}</b><span>{match.away_team}</span>
                </Link>
            </li>)}</ul>
            <p className={s.note}>{t("playoff_context_hint")}</p>
        </>}
    </section>;
}
