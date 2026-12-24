import CompareRows, { type CompareRow } from "./CompareRows";
import s from "./Match.module.css";

export interface StatItem {
    type: string;
    homeValue: number | null;
    awayValue: number | null;
}

const LABELS: Record<string, string> = {
    "Ball Possession": "ball_possession",
    "Expected Goals (xG)": "expected_goals",
    "Total Shots": "total_shots",
    "Shots on Goal": "shots_on_goal",
    "Shots off Goal": "shots_off_goal",
    "Blocked Shots": "blocked_shots",
    "Corner Kicks": "corner_kicks",
    Fouls: "fouls",
    "Yellow Cards": "yellow_cards",
    "Goalkeeper Saves": "goalkeeper_saves",
    "Total Passes": "total_passes",
    "Accurate Passes": "accurate_passes",
    Tackles: "tackles",
};
const MAIN = ["Expected Goals (xG)", "Total Shots", "Shots on Goal", "Ball Possession", "Corner Kicks", "Fouls", "Yellow Cards"];
const LOWER_IS_BETTER = new Set(["Fouls", "Yellow Cards"]);
const NEUTRAL = new Set(["Ball Possession", "Total Passes"]);
const CLOSE_XG = 0.05;

/** Shares counted from two statistics; without either of them the team has no value. */
function shareRows(stats: StatItem[], score: { home: number; away: number }, t: (key: string) => string, percent: (value: number) => string, decimal: (value: number) => string): CompareRow[] {
    const find = (type: string) => stats.find(stat => stat.type === type);
    const shots = find("Total Shots");
    const share = (part: number | null | undefined, whole: number | null | undefined) => part == null || !whole ? null : part / whole;
    const row = (key: string, part: { homeValue: number | null; awayValue: number | null } | undefined, whole: StatItem | undefined, format: (value: number) => string) => ({
        key, label: t(key), home: share(part?.homeValue, whole?.homeValue), away: share(part?.awayValue, whole?.awayValue), format,
    });
    return [
        row("shot_accuracy", find("Shots on Goal"), shots, percent),
        row("goal_conversion", { homeValue: score.home, awayValue: score.away }, shots, percent),
        row("xg_per_shot", find("Expected Goals (xG)"), shots, decimal),
        row("pass_accuracy", find("Accurate Passes"), find("Total Passes"), percent),
    ].filter(({ home, away }) => home !== null || away !== null)
        .map(item => ({ ...item, scale: item.key === "xg_per_shot" ? Math.max(item.home ?? 0, item.away ?? 0) : 1 }));
}

export default function MatchStatistics({ stats, score, homeTeam, awayTeam, locale, t }: {
    stats: StatItem[];
    score: { home: number; away: number };
    homeTeam: string;
    awayTeam: string;
    locale: string;
    t: (key: string) => string;
}) {
    const number = (digits: number) => (value: number) => value.toLocaleString(locale, { maximumFractionDigits: digits });
    const percent = (value: number) => `${number(0)(value * 100)}%`;
    const toRow = ({ type, homeValue, awayValue }: StatItem): CompareRow => ({
        key: type, label: t(LABELS[type] ?? type), home: homeValue, away: awayValue,
        scale: type === "Ball Possession" ? 100 : Math.max(homeValue ?? 0, awayValue ?? 0),
        lowerIsBetter: LOWER_IS_BETTER.has(type), neutral: NEUTRAL.has(type),
        format: type === "Ball Possession" ? value => `${number(0)(value)}%` : number(2),
    });
    const main = MAIN.flatMap(type => stats.filter(stat => stat.type === type)).map(toRow);
    const rest = [...stats.filter(({ type }) => !MAIN.includes(type)).map(toRow), ...shareRows(stats, score, t, percent, number(2))];

    const xg = stats.find(({ type }) => type === "Expected Goals (xG)");
    const difference = xg?.homeValue != null && xg.awayValue != null ? xg.homeValue - xg.awayValue : null;
    const better = difference === null || Math.abs(difference) <= CLOSE_XG ? null : difference > 0 ? homeTeam : awayTeam;
    const winner = score.home === score.away ? null : score.home > score.away ? homeTeam : awayTeam;
    return <section className={s.block}>
        <h2>{t("match_statistics")}</h2>
        {main.length > 0 && <CompareRows rows={main} homeTeam={homeTeam} awayTeam={awayTeam} />}
        {difference !== null && <p className={s.note}>
            {better === null ? t("match_xg_even") : t(winner === better ? "match_xg_won" : "match_xg_not_won").replace("{team}", better)}
        </p>}
        {rest.length > 0 && (main.length > 0 ? <details className={s.fold}>
            <summary>{t("match_more_stats")}</summary>
            <CompareRows rows={rest} homeTeam={homeTeam} awayTeam={awayTeam} />
        </details> : <CompareRows rows={rest} homeTeam={homeTeam} awayTeam={awayTeam} />)}
    </section>;
}
