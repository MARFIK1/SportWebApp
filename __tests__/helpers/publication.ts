import fs from "node:fs";
import path from "node:path";

export const FORECAST = {
    schema_version: 1,
    stage: "before_lineups",
    variant: "without_odds",
    recorded_at: "2026-12-09T10:00:00Z",
    kickoff_at: "2026-12-10T20:00:00Z",
    markets: { result: { prediction: "HOME" } },
};

type Json = Record<string, unknown>;
export type ReportMatch = Json & { event_id?: number };
export type RawMatch = Json & { event_id?: number };

export type Snapshot = {
    generatedAt: string;
    window: { min: string; max: string | null; reference: string } | null;
    reports: Record<string, { status?: string; date?: string; matches: ReportMatch[] }>;
    raw: Record<string, RawMatch[]>;
    upcoming: Record<string, RawMatch[]>;
    files: Record<string, string | null>;
};

export function reportMatch(id: number, extra: Json = {}): ReportMatch {
    return {
        event_id: id, home_team: `Home ${id}`, away_team: `Away ${id}`, league: "england/premier_league", comp_type: "league",
        status: "finished", actual_score: "2-1", actual_corners: 9, actual_cards: 4,
        prematch_forecasts: { before_lineups: { ...FORECAST, event_id: id } },
        ...extra,
    };
}

export function rawMatch(id: number, extra: Json = {}): RawMatch {
    return {
        event_id: id, home_team: `Home ${id}`, away_team: `Away ${id}`, status: "finished",
        home_score: 2, away_score: 1, date: "2026-12-10", ...extra,
    };
}

const planned = { status: "upcoming", actual_score: null, actual_corners: null, actual_cards: null };
const plannedRaw = { status: "upcoming", home_score: null, away_score: null };

export function snapshot(): Snapshot {
    return {
        generatedAt: "2026-12-19T22:30:00.000Z",
        window: { min: "2026-11-19", max: null, reference: "2026-12-19" },
        reports: {
            "2026-11-19": { matches: [reportMatch(1)] },
            "2026-12-10": { matches: [2, 3, 4, 5, 6, 7, 8, 9].map((id) => reportMatch(id)) },
            "2026-12-20": { status: "unfinished", matches: [reportMatch(20, planned), reportMatch(21, planned)] },
        },
        raw: {
            "league/england/premier_league": [
                rawMatch(1, { date: "2026-11-19" }), ...[2, 3, 4, 5, 6, 7, 8, 9].map((id) => rawMatch(id)),
                rawMatch(20, { ...plannedRaw, date: "2026-12-20" }), rawMatch(21, { ...plannedRaw, date: "2026-12-20" }),
            ],
            "cups/england/fa_cup": [rawMatch(100), rawMatch(101)],
        },
        upcoming: {},
        files: {
            "models/comparison_summary.csv": "model\n",
            "models/model_diagnostics.json": "{}",
            "league/england/premier_league/players/players_26_27.json": "{}",
        },
    };
}

export function nextDay(base: Snapshot): Snapshot {
    const next = structuredClone(base);
    next.generatedAt = "2026-12-20T22:30:00.000Z";
    next.window = { min: "2026-11-20", max: null, reference: "2026-12-20" };
    delete next.reports["2026-11-19"];
    return next;
}

export const find = (data: Snapshot, id: number) =>
    Object.values(data.reports).flatMap((report) => report.matches).find((match) => match.event_id === id) as ReportMatch;
export const findRaw = (data: Snapshot, id: number) =>
    Object.values(data.raw).flat().find((match) => match.event_id === id) as RawMatch;

export function writeSnapshot(dir: string, data: Snapshot): string {
    const write = (file: string, body: unknown) => {
        const target = path.join(dir, file);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, typeof body === "string" ? body : JSON.stringify(body));
    };
    write(".prebuild-manifest.json", { generated_at: data.generatedAt, ...(data.window ? { report_window: data.window } : {}) });
    for (const [date, report] of Object.entries(data.reports)) {
        const status = report.status ?? "finished";
        write(`reports/${date}/predictions_${status}.json`, { date, status, ...report });
        write(`reports/${date}/analysis.json`, { date, matches: {} });
    }
    for (const [competition, matches] of Object.entries(data.raw)) write(`${competition}/raw/all_seasons.json`, { metadata: {}, matches });
    for (const [file, matches] of Object.entries(data.upcoming)) write(file, { metadata: {}, matches });
    const changes = Object.entries(data.files);
    for (const [file, body] of changes) if (body !== null) write(file, body);
    for (const [file, body] of changes) if (body === null) fs.rmSync(path.join(dir, file), { recursive: true, force: true });
    return dir;
}

export function writeForecastHistory(dir: string, records: Record<number, Record<string, unknown>>): string {
    for (const [id, stages] of Object.entries(records)) {
        fs.mkdirSync(path.join(dir, id), { recursive: true });
        for (const [stage, record] of Object.entries(stages)) fs.writeFileSync(path.join(dir, id, `${stage}.json`), JSON.stringify(record));
    }
    return dir;
}
