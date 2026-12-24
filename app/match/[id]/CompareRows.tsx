import s from "./Match.module.css";

export interface CompareRow {
    key: string;
    label: string;
    home: number | null;
    away: number | null;
    /** The value that fills the whole bar; without it the row has no bars. */
    scale?: number;
    lowerIsBetter?: boolean;
    /** Neither value is better than the other. */
    neutral?: boolean;
    format?: (value: number) => string;
}

export default function CompareRows({ rows, homeTeam, awayTeam }: { rows: CompareRow[]; homeTeam: string; awayTeam: string }) {
    return <ul className={s.compare}>
        {rows.map(({ key, label, home, away, scale, lowerIsBetter, neutral, format = String }) => {
            const better = neutral || home === null || away === null || home === away ? null
                : (home > away) !== Boolean(lowerIsBetter) ? "home" : "away";
            const side = (name: "home" | "away", team: string, value: number | null) => <div data-side={name} data-better={better === name || undefined}>
                <b><span className={s.hidden}>{team}: </span>{value === null ? "–" : format(value)}</b>
                {scale !== undefined && value !== null && <i aria-hidden="true" style={{ width: `${scale > 0 ? Math.min(value / scale, 1) * 72 : 0}%` }} />}
            </div>;
            return <li key={key}>
                {side("home", homeTeam, home)}
                <span>{label}</span>
                {side("away", awayTeam, away)}
            </li>;
        })}
    </ul>;
}
