import type { StandingRow } from "@/app/util/data/dataService";
import type { LeagueGame, TableZone } from "./leagueView";

type Translate = (key: string) => string;

export interface PointLevel {
    points: number;
    /** Points missing to the level above; null for the top level. */
    gap: number | null;
    rows: StandingRow[];
}

export interface ZoneRange {
    labelKey: string;
    from: number;
    to: number;
    /** Null for the middle of the table, where nothing is at stake. */
    tone: "top" | "next" | "down" | null;
}

const ZONE_TONES: Record<string, ZoneRange["tone"]> = {
    zone_champions_league: "top", league_zone_round_of_16: "top",
    zone_europa_league: "next", zone_conference_league: "next", league_zone_knockout_playoff: "next",
    zone_relegation_playoff: "down", zone_relegation: "down", league_zone_out: "down",
};

export function zoneRanges(zones: TableZone[], teams: number): ZoneRange[] {
    return zones.map(({ labelKey, from }, index) => ({ labelKey, from, to: (zones[index + 1]?.from ?? teams + 1) - 1, tone: ZONE_TONES[labelKey] ?? null }));
}

/** Teams with equal points share a level of the points map. */
export function pointLevels(rows: StandingRow[]): PointLevel[] {
    const levels: PointLevel[] = [];
    for (const row of rows) {
        const last = levels[levels.length - 1];
        if (last?.points === row.points) last.rows.push(row);
        else levels.push({ points: row.points, gap: last ? last.points - row.points : null, rows: [row] });
    }
    return levels;
}

/** "Premier League 26/27" is "26/27" on the page of that league. */
export function shortSeason(label: string): string {
    return label.match(/(?:\d{4}|\d{2})(?:\/(?:\d{4}|\d{2}))?$/)?.[0] ?? label;
}

/** The most matches added only to finish a day; the full round of the Champions League still fits. */
const DAY_EXTRA = 15;

/** Whole days from the start of the list until there are enough matches. A button for one or two more is not worth its place. */
export function firstDays(games: LeagueGame[], atLeast: number): LeagueGame[] {
    let end = 0;
    while (end < games.length && (end < atLeast || (games[end].day === games[end - 1].day && end < atLeast + DAY_EXTRA))) end++;
    return games.length - end <= 2 ? games : games.slice(0, end);
}

/** The text of a day next to today. */
export function nearDayKey(day: string, today: string): string | undefined {
    const daysAhead = (Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000;
    return { "-1": "league_yesterday", 0: "league_today", 1: "league_tomorrow" }[daysAhead];
}

/** The day of a list of matches, such as "Tomorrow, 20 December" or "Saturday, 24 May 2025". */
export function dayLabel(day: string, today: string, locale: string, t: Translate): string {
    const date = new Date(`${day}T00:00:00Z`);
    const near = nearDayKey(day, today);
    const format = new Intl.DateTimeFormat(locale === "en" ? "en-GB" : locale, {
        weekday: near ? undefined : "long", day: "numeric", month: "long",
        year: day.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric", timeZone: "UTC",
    });
    return near ? `${t(near)}, ${format.format(date)}` : format.format(date);
}

/** The day in a row of a match, such as "20 Dec", with the year only when it differs from the year of today. */
export function shortDay(day: string, locale: string, { today = day, month = "short" }: { today?: string; month?: "short" | "long" | "numeric" } = {}): string {
    return new Intl.DateTimeFormat(locale === "en" ? "en-GB" : locale, {
        day: "numeric", month, year: day.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric", timeZone: "UTC",
    }).format(new Date(`${day}T00:00:00Z`));
}
