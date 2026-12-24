import type { ReactNode } from "react";
import type { StandingRow } from "@/app/util/data/dataService";
import type { AnalysisMatch } from "@/types/predictions";
import CompareRows, { type CompareRow } from "./CompareRows";
import type { recentLeagueForm } from "./leagueForm";
import s from "./Match.module.css";

type LeagueForm = ReturnType<typeof recentLeagueForm>;

const finite = (value: number | null | undefined) => typeof value === "number" && Number.isFinite(value) ? value : null;
// The analysis stores missing data as 0. A real average of 0 is possible only for big chances.
const positive = (value: number | null | undefined) => finite(value) || null;

/** Averages from the pre-match analysis, only when both teams have them. */
export function averageRows(analysis: AnalysisMatch | null, t: (key: string) => string, locale: string): CompareRow[] {
    if (!analysis) return [];
    const { goals, shots, data_quality: quality } = analysis;
    const xg = quality?.goals_source === "scoreline" ? undefined : goals;
    const sampled = shots?.home?.n > 0 && shots?.away?.n > 0;
    const number = (digits: number) => (value: number) => value.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });
    const rows: [string, string, number | null, number | null, Partial<CompareRow>][] = [
        ["xg_for", "match_xg_for", positive(xg?.home?.avg_xg_for), positive(xg?.away?.avg_xg_for), { format: number(2) }],
        ["xg_against", "match_xg_against", positive(xg?.home?.avg_xg_against), positive(xg?.away?.avg_xg_against), { format: number(2), lowerIsBetter: true }],
        ["shots", "match_shots_on_target", positive(shots?.home?.avg_shots_on_target), positive(shots?.away?.avg_shots_on_target), { format: number(1) }],
        ["chances", "match_big_chances", sampled ? finite(shots.home.avg_big_chances) : null, sampled ? finite(shots.away.avg_big_chances) : null, { format: number(1) }],
        ["possession", "match_possession", positive(shots?.home?.avg_possession), positive(shots?.away?.avg_possession),
            { format: value => `${number(0)(value)}%`, scale: 100, neutral: true }],
    ];
    return rows.flatMap(([key, label, home, away, options]) => home === null || away === null || (!home && !away) ? []
        : [{ key, label: t(label), home, away, scale: Math.max(home, away), ...options }]);
}

export default function TeamsPanel({ homeTeam, awayTeam, homeForm, awayForm, homeStanding, awayStanding, analysis, finished, locale, t, games, table }: {
    homeTeam: string; awayTeam: string;
    homeForm: LeagueForm; awayForm: LeagueForm;
    homeStanding?: StandingRow; awayStanding?: StandingRow;
    analysis: AnalysisMatch | null;
    finished: boolean;
    locale: string;
    t: (key: string) => string;
    games: ReactNode;
    table: ReactNode;
}) {
    const forms = [homeForm, awayForm];
    const played = forms.some(form => form.played > 0);
    const full = forms.every(form => form.played === 5);
    const value = (form: LeagueForm, key: "scored" | "conceded" | "scoredIn") => form.played ? form[key] : null;
    const goals = Math.max(...forms.flatMap(form => [form.scored, form.conceded]), 1);
    const rows: CompareRow[] = played ? [
        { key: "scored", label: t("match_goals_scored"), home: value(homeForm, "scored"), away: value(awayForm, "scored"), scale: goals },
        { key: "conceded", label: t("match_goals_conceded"), home: value(homeForm, "conceded"), away: value(awayForm, "conceded"), scale: goals, lowerIsBetter: true },
        { key: "scoredIn", label: t("match_scored_in"), home: value(homeForm, "scoredIn"), away: value(awayForm, "scoredIn"), scale: 5 },
    ] : [];
    if (homeStanding && awayStanding) {
        rows.push({ key: "position", label: t("match_position"), home: homeStanding.position, away: awayStanding.position,
            lowerIsBetter: true, format: position => locale === "pl" ? `${position}.` : `#${position}` });
    }
    const averages = averageRows(analysis, t, locale);
    if (!rows.length && !averages.length && !games && !table) return <p className={s.note}>{t("match_no_team_data")}</p>;
    return <>
        {rows.length > 0 && <section className={s.block}>
            <h2>{t(!played ? "match_in_table" : full ? "recent_league_form" : "match_recent_league")}{played && finished && ` ${t("match_before_this")}`}</h2>
            <CompareRows rows={rows} homeTeam={homeTeam} awayTeam={awayTeam} />
            {played && !full && <p className={s.note}>{t("match_league_games_found")
                .replace("{home}", `${homeTeam} ${homeForm.played}`).replace("{away}", `${awayTeam} ${awayForm.played}`)}</p>}
        </section>}
        {averages.length > 0 && <section className={s.block}>
            <h2>{t("match_averages")}</h2>
            <CompareRows rows={averages} homeTeam={homeTeam} awayTeam={awayTeam} />
        </section>}
        {(games || table) && <div className={games && table ? s.columns : undefined}>{games}{table}</div>}
    </>;
}
