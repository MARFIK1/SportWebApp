"use client";

import { useMemo, useState, type CSSProperties, type MouseEvent } from "react";
import { teamLabel } from "@/app/util/i18n/teamLabel";
import { kickoffTime } from "@/app/util/predictions/kickoff";
import { dayChart, pickLevel, wholePercent, type BoardRow } from "./predictionBoard";
import s from "./Predictions.module.css";

type Look = "strong" | "contested" | "rest" | "correct" | "incorrect";

/** Every pick of the day as a dot, placed by its confidence. The color shows the result once there is one. */
export default function DayChart({ rows, onOpen, t }: { rows: BoardRow[]; onOpen: (row: BoardRow) => void; t: (key: string) => string }) {
    const chart = useMemo(() => dayChart(rows), [rows]);
    const [active, setActive] = useState<number | null>(null);
    if (!chart) return null;

    const settledDay = chart.dots.some(({ row }) => row.settled);
    const look = (row: BoardRow): Look => settledDay ? row.settled ?? "rest" : pickLevel(row) ?? "rest";
    const looks = new Set(chart.dots.map(({ row }) => look(row)));
    const legend: [Look, string][] = settledDay
        ? [["correct", "correct"], ["incorrect", "incorrect"], ["rest", "board_key_open"]]
        : [["strong", "board_key_strong"], ["rest", "board_key_rest"], ["contested", "board_key_contested"]];
    const at = (event: MouseEvent) => {
        const { dot } = (event.target as HTMLElement).dataset;
        return dot === undefined ? null : Number(dot);
    };
    const shown = active === null ? undefined : chart.dots[active];

    return <div className={s.day}>
        <p className={s.legend}>{legend.filter(([key]) => looks.has(key)).map(([key, label]) =>
            <span key={key}><i className={s.dot} data-look={key} />{t(label).toLowerCase()}</span>)}</p>
        <div className={s.plot} role="img" aria-label={t("board_day_title")} style={{ "--rows": chart.height, "--bins": chart.bins } as CSSProperties}
            onMouseMove={event => setActive(at(event))} onMouseLeave={() => setActive(null)}
            onClick={event => {
                // The first tap on a phone names the match, the second one opens it.
                const index = at(event);
                if (index !== null && index === active) onOpen(chart.dots[index].row);
                else setActive(index);
            }}>
            {chart.dots.map(({ row, bin, stack }, index) => <span key={row.match.id} data-dot={index}
                style={{ "--bin": bin, "--stack": stack } as CSSProperties}>
                <i className={s.dot} data-look={look(row)} data-active={index === active || undefined} />
            </span>)}
            {chart.ticks.map(({ value, left }) => <small key={value} style={{ left: `${left}%` }}>{value}%</small>)}
            {shown && <p className={s.tip} style={{ "--bin": shown.bin, "--stack": shown.stack } as CSSProperties} data-end={shown.bin * 2 > chart.bins || undefined}>
                <b>{teamLabel(shown.row.match.home_team, t)} – {teamLabel(shown.row.match.away_team, t)}</b>
                {kickoffTime(shown.row.match)}, {t("board_pick")} {{ HOME: "1", DRAW: "X", AWAY: "2" }[shown.row.pick!]}: {wholePercent(shown.row.confidence)}
            </p>}
        </div>
    </div>;
}
