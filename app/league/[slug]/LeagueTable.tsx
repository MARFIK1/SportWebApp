"use client";

import type { CSSProperties } from "react";
import { useLanguage } from "@/app/components/common/LanguageProvider";
import TeamLogo from "@/app/components/common/TeamLogo";
import TeamName from "@/app/components/common/TeamName";
import type { StandingRow } from "@/app/util/data/dataService";
import { teamLabel } from "@/app/util/i18n/teamLabel";
import { pointLevels, type ZoneRange } from "./leagueDisplay";
import s from "./League.module.css";

export interface TeamChoice {
    team: number | null;
    onChoose: (team: number, button: HTMLElement) => void;
}

/** Texts of a result: the letter and the word. */
export const FORM: Record<string, [string, string]> = {
    W: ["wins_short", "match_won"], D: ["draws_short", "match_drawn"], L: ["losses_short", "match_lost"],
};

/** Pixels added between levels of the points map for each point that no team has, and the most they add up to. */
const POINT_GAP = 12;
const GAPS_HEIGHT = 300;

function TeamButton({ row, team, onChoose }: { row: StandingRow } & TeamChoice) {
    const { t } = useLanguage();
    return <button type="button" className={s.team} aria-pressed={row.teamId === team} onClick={(event) => onChoose(row.teamId, event.currentTarget)}>
        <TeamLogo teamId={row.teamId} alt="" size={24} className={s.crest} />
        <span><TeamName label={teamLabel(row.teamName, t)} /></span>
    </button>;
}

function goalDifference({ goalDifference: difference }: StandingRow): string {
    return difference > 0 ? `+${difference}` : String(difference).replace("-", "\u2212");
}

function Form({ row }: { row: StandingRow }) {
    const { t } = useLanguage();
    return <span className={s.form}>{row.form.map((result, position) => <i key={position} data-result={result}>
        <span aria-hidden="true">{t(FORM[result][0])}</span><span className={s.hidden}>{t(FORM[result][1])} </span>
    </i>)}</span>;
}

/** Says which places the colours of the table and of the points map stand for. */
export function ZoneKey({ zones }: { zones: ZoneRange[] }) {
    const { t } = useLanguage();
    const named = zones.filter(({ tone }) => tone);
    return named.length > 0 && <p className={s.zoneKey}>{named.map(({ labelKey, from, to, tone }) => <span key={labelKey} data-tone={tone}>
        <b>{from === to ? from : `${from}–${to}`}</b> {t(labelKey)}
    </span>)}</p>;
}

/** The compact table of a group has no form and no column for each kind of result. */
export function Standings({ rows, zones = [], compact = false, full = false, caption, ...choice }: {
    rows: StandingRow[];
    zones?: ZoneRange[];
    compact?: boolean;
    /** Narrow screens show the results and goals of a team only in the full table. */
    full?: boolean;
    caption: string;
} & TeamChoice) {
    const { t } = useLanguage();
    const parts = zones.length > 0 ? zones : [{ labelKey: null, from: 1, to: rows.length, tone: null }];
    const mostPoints = Math.max(...rows.map(({ points }) => points));

    return <div className={s.standings}>
        <table className={s.table} data-compact={compact || undefined} data-full={full || undefined}>
            <caption className={s.hidden}>{caption}</caption>
            <thead><tr>
                <th scope="col" className={s.place}>#</th>
                <th scope="col" className={s.name}>{t("team")}</th>
                <th scope="col" className={s.played}><abbr title={t("played")}>{t("played_short")}</abbr></th>
                {!compact && <>
                    <th scope="col" className={s.kind}><abbr title={t("wins")}>{t("wins_short")}</abbr></th>
                    <th scope="col" className={s.kind}><abbr title={t("draws")}>{t("draws_short")}</abbr></th>
                    <th scope="col" className={s.kind}><abbr title={t("losses")}>{t("losses_short")}</abbr></th>
                </>}
                <th scope="col" className={s.goals}>{t("match_goals_column")}</th>
                {!compact && <>
                    <th scope="col" className={s.goals}><abbr title={t("league_goal_difference")}>{t("gd_short")}</abbr></th>
                    <th scope="col" className={s.formColumn}>{t("form")}</th>
                </>}
                <th scope="col" className={s.points}><abbr title={t("points")}>{t("points_short")}</abbr></th>
            </tr></thead>
            {parts.map(({ labelKey, from, to, tone }) => <tbody key={labelKey ?? "all"} data-tone={tone ?? undefined}>
                {rows.slice(from - 1, to).map((row) => <tr key={row.teamId} data-chosen={row.teamId === choice.team || undefined}>
                    <td className={s.place}>
                        {/* The line under the row is as long as the team's share of the leader's points. */}
                        <span className={s.line} style={{ "--share": mostPoints > 0 ? row.points / mostPoints : 0 } as CSSProperties} />
                        {row.position}{tone && labelKey && <span className={s.hidden}>, {t(labelKey)}</span>}
                    </td>
                    <th scope="row" className={s.name}>
                        <TeamButton row={row} {...choice} />
                        {!compact && <>
                            <span className={s.formBelow}><Form row={row} /></span>
                            <small className={s.rest}>
                                {t("wins_short")} {row.won}, {t("draws_short")} {row.drawn}, {t("losses_short")} {row.lost}, {t("match_goals_column").toLowerCase()} {row.goalsFor}:{row.goalsAgainst} ({goalDifference(row)})
                            </small>
                        </>}
                    </th>
                    <td className={s.played}>{row.played}</td>
                    {!compact && <><td className={s.kind}>{row.won}</td><td className={s.kind}>{row.drawn}</td><td className={s.kind}>{row.lost}</td></>}
                    <td className={s.goals}>{row.goalsFor}:{row.goalsAgainst}</td>
                    {!compact && <>
                        <td className={s.goals}>{goalDifference(row)}</td>
                        <td className={s.formColumn}><Form row={row} /></td>
                    </>}
                    <td className={s.points}>{row.points}</td>
                </tr>)}
            </tbody>)}
        </table>
    </div>;
}

/** Teams with equal points stand side by side, and the space above them grows with the points they are behind. */
export function PointsMap({ rows, zones, caption, ...choice }: { rows: StandingRow[]; zones: ZoneRange[]; caption: string } & TeamChoice) {
    const { t } = useLanguage();
    const levels = pointLevels(rows);
    const emptyPoints = levels.reduce((sum, { gap }) => sum + (gap ?? 1) - 1, 0);
    const step = Math.min(POINT_GAP, GAPS_HEIGHT / emptyPoints);
    const toneOf = (position: number) => zones.find(({ from, to }) => position >= from && position <= to)?.tone ?? undefined;

    return <table className={s.map}>
        <caption className={s.hidden}>{caption}</caption>
        <thead><tr>
            <th scope="col"><abbr title={t("points")}>{t("points_short")}</abbr></th>
            <th scope="col">{t("league_to_leader")}</th>
            <th scope="col">{t("league_teams")}</th>
        </tr></thead>
        <tbody>{levels.map(({ points, gap, rows: teams }) => <tr key={points} style={{ "--space": `${Math.round(((gap ?? 1) - 1) * step)}px` } as CSSProperties}>
            <th scope="row">{points}</th>
            <td>{gap !== null && `\u2212${levels[0].points - points}`}</td>
            <td><ul>{teams.map((row) => <li key={row.teamId} data-chosen={row.teamId === choice.team || undefined}>
                <span data-tone={toneOf(row.position)}>{row.position}</span>
                <TeamButton row={row} {...choice} />
            </li>)}</ul></td>
        </tr>)}</tbody>
    </table>;
}
