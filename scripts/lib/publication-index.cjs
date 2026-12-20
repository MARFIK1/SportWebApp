/* eslint-disable @typescript-eslint/no-require-imports */
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { addCalendarDaysYmd, isValidYmd } = require("./prebuild-snapshot.cjs");
const { recordIssue, scoreAfter90, scorePair, withoutShootout } = require("./prematch-accuracy.cjs");

const REPORT_STATUSES = ["finished", "unfinished"];
const REPORT_DAYS_PAST = 30;
const MAX_TIMESTAMP = 253402300799; // the end of the year 9999, as in forecast_history.py
const FIXED_FILES = new Set(["models", "admin"]);
const STATUS_ALIASES = {
    notstarted: "upcoming", scheduled: "upcoming",
    cancelled: "canceled",
};

const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");
const text = (value) => (value === null || value === undefined || value === "" ? null : String(value));

function canonical(value) {
    if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
    if (value && typeof value === "object") {
        return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
    }
    return JSON.stringify(value) ?? "null";
}

const recordHash = (record) => sha256(canonical(record));

function normalizeStatus(value) {
    const raw = value && typeof value === "object" ? value.type : value;
    const status = String(raw ?? "").trim().toLowerCase();
    return STATUS_ALIASES[status] ?? (status || "unknown");
}

const isInactive = (status) => status === "postponed" || status === "canceled";
const isRow = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const hasNames = (match) => Boolean(match.home_team && match.away_team);
const nameKey = (match) => [match.league, match.home_team, match.away_team].map((part) => String(part ?? "")).join("|");

function ymdInZone(instant, timeZone = process.env.REPORT_TIME_ZONE || "Europe/Warsaw") {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
        .formatToParts(instant);
    const part = (type) => parts.find((item) => item.type === type).value;
    return `${part("year")}-${part("month")}-${part("day")}`;
}

function listFiles(root, prefix = "") {
    return fs.readdirSync(path.join(root, prefix), { withFileTypes: true })
        .sort((a, b) => (a.name < b.name ? -1 : 1))
        .flatMap((entry) => {
            const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
            return entry.isDirectory() ? listFiles(root, relative) : [relative];
        });
}

function goalsWithoutShootout(score, penalties) {
    const [pair, shootout] = [scorePair(score), scorePair(penalties)];
    return (pair && shootout ? withoutShootout(pair, shootout) : pair)?.join("-") ?? text(score);
}

// The same result can be written with the shootout or with another separator.
function readScores(match) {
    const penalties = scorePair(match.actual_penalty_score);
    const pair = scorePair(match.actual_score);
    const given = (...fields) => fields.some((field) => text(match[field]) !== null);
    const uneven = Boolean(penalties && penalties[0] !== penalties[1]);
    return {
        score: goalsWithoutShootout(match.actual_score, match.actual_penalty_score),
        penalties: penalties ? (penalties.some(Boolean) ? penalties.join("-") : null) : text(match.actual_penalty_score),
        score90: (pair && scoreAfter90(match, pair)?.join("-")) ?? null,
        beyond90: [
            given("actual_normal_time_score") && "90-minute score",
            given("actual_extra_time_score", "home_score_et", "away_score_et") && "extra time",
            (match.decided_by_penalties || uneven) && "penalties",
        ].filter(Boolean),
    };
}

function readKickoff({ start_timestamp: value, start_confirmation: confirmation }) {
    const start = Number(value);
    const known = text(value) !== null && start > 0 && start < MAX_TIMESTAMP;
    const confirmed = known && Number(confirmation?.start_timestamp) === start && Number.isFinite(confirmation.confirmed_at);
    return { start: known ? start : null, start_confirmed_at: confirmed ? confirmation.confirmed_at : null };
}

const savedRecords = (match) => Object.entries(match.prematch_forecasts ?? {}).filter(([, record]) => record);
const isForAnother = (match) => ([stage, record]) =>
    (match.event_id && record.event_id && String(match.event_id) !== String(record.event_id)) || (record.stage && record.stage !== stage);

function reportEntry(match) {
    const status = normalizeStatus(match.status);
    const records = savedRecords(match);
    return {
        home: match.home_team,
        away: match.away_team,
        competition: `${match.comp_type ?? "league"}/${match.league ?? ""}`,
        id: match.event_id ? String(match.event_id) : null,
        status,
        ...readScores(match),
        ...readKickoff(match),
        details: ["corners", "cards"].filter((name) => text(match[`actual_${name}`]) !== null),
        forecasts: Object.fromEntries(records.map(([stage, record]) => [stage, recordHash(record)])),
        issues: Object.fromEntries(records.map(([stage, record]) => [stage, recordIssue(record, match.start_timestamp)])),
        names: nameKey(match),
    };
}

// The same order as _source_status_rank in predict_today.py, so both sides read a repeated event the same way.
function rawRank(row) {
    if (isInactive(row.status)) return 60;
    if (row.score !== null) return 50;
    return { finished: 45, inprogress: 40, upcoming: 30 }[row.status] ?? 10;
}

// Of two equal rows the one that knows the shootout or extra time wins: an older copy may hold 5-4 for 1-1 on penalties.
function isBetterRow(row, known) {
    const difference = rawRank(row) - rawRank(known);
    return difference > 0 || (difference === 0 && row.beyond90.length >= known.beyond90.length);
}

function rawEntry(match) {
    const status = normalizeStatus(match.status);
    const pair = (suffix) => {
        const goals = [match[`home_score${suffix}`], match[`away_score${suffix}`]];
        return goals.some((value) => text(value) === null) ? null : goals.join("-");
    };
    const { score, penalties, score90, beyond90 } = readScores({
        actual_score: pair(""), actual_normal_time_score: pair("_normaltime"), actual_penalty_score: pair("_pen"),
        home_score_et: match.home_score_et, away_score_et: match.away_score_et,
    });
    return {
        status,
        score: status === "finished" || status === "unknown" ? score : null,
        penalties,
        score90,
        beyond90,
        date: typeof match.date === "string" ? match.date.slice(0, 10) : null,
    };
}

function readWindow(manifest, deriveWindow) {
    const window = manifest?.report_window;
    const valid = (value) => value === null || isValidYmd(value);
    if (isRow(window) && valid(window.min) && valid(window.max) && isValidYmd(window.reference)) {
        return { min: window.min, max: window.max, reference: window.reference };
    }
    if (!deriveWindow || window !== undefined) return null;
    const reference = ymdInZone(new Date(manifest.generated_at));
    return { min: addCalendarDaysYmd(reference, -REPORT_DAYS_PAST), max: null, reference };
}

function buildIndex(root, { deriveWindow = false } = {}) {
    const problems = [];
    const problem = (code, file, detail) => problems.push({ code, path: file, detail });
    const days = {};
    const raw = {};
    const events = new Map();
    const required = new Set();
    const leftovers = [];
    let manifest = null;

    const files = listFiles(root);
    for (const file of files) {
        const parts = file.split("/");
        const reportDay = parts[0] === "reports" && parts.length > 2 ? parts[1] : null;
        if (FIXED_FILES.has(parts[0])) required.add(file);
        else if (parts.length > 1 && !reportDay && !parts.includes("raw")) required.add(parts.slice(0, -1).join("/"));
        if (!file.endsWith(".json")) {
            if (/\.corrupt-|\.tmp-/.test(file)) leftovers.push(file);
            continue;
        }

        let body;
        try {
            body = JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
        } catch (error) {
            problem("FILE_INVALID", file, `unreadable JSON (${error.message})`);
            continue;
        }

        if (file === ".prebuild-manifest.json") {
            manifest = body;
        } else if (reportDay) {
            const day = (days[reportDay] ??= { status: null, files: [], matches: {} });
            day.files.push(parts.at(-1));
            const status = REPORT_STATUSES.find((name) => parts.at(-1) === `predictions_${name}.json`);
            if (status) readReport(day, reportDay, status, file, body, problem);
        } else if (parts.includes("raw")) {
            readRaw(raw, events, parts.slice(0, parts.indexOf("raw")).join("/"), file, body, problem);
        }
    }

    for (const [day, { files: names }] of Object.entries(days)) {
        if (REPORT_STATUSES.every((status) => names.includes(`predictions_${status}.json`))) {
            problem("REPORT_AMBIGUOUS", `reports/${day}`, "both the finished and the unfinished report are present");
        }
    }

    let window = null;
    if (!manifest) {
        if (!problems.some((item) => item.path === ".prebuild-manifest.json")) {
            problem("FILE_INVALID", ".prebuild-manifest.json", "missing");
        }
    } else if (!Number.isFinite(Date.parse(manifest.generated_at ?? ""))) {
        problem("FILE_INVALID", ".prebuild-manifest.json", "no valid generated_at");
    } else {
        window = readWindow(manifest, deriveWindow);
        if (!window) problem("FILE_INVALID", ".prebuild-manifest.json", "no valid report_window");
    }

    const finished = {};
    for (const [competition, ids] of Object.entries(raw)) {
        finished[competition] = {};
        for (const id of [...ids].sort()) {
            const { score } = events.get(id);
            if (score !== null && !isInactive(events.get(id).status)) finished[competition][id] = score;
        }
    }

    return {
        index: {
            schema_version: 1,
            generated_at: manifest?.generated_at ?? null,
            window,
            problems,
            leftovers,
            required: [...required].sort(),
            days,
            raw: finished,
            parked: {},
        },
        events,
    };
}

function readReport(day, date, status, file, body, problem) {
    if (!isRow(body) || !Array.isArray(body.matches)) return problem("FILE_INVALID", file, "no matches array");
    if (body.date !== date) return problem("FILE_INVALID", file, `the report is for ${body.date}`);
    const broken = body.matches.filter((match) => !isRow(match) || !(match.event_id || hasNames(match)));
    if (broken.length) return problem("FILE_INVALID", file, `${broken.length} unidentified matches`);
    if (day.status) return undefined;

    day.status = status;
    for (const match of body.matches) {
        const entry = reportEntry(match);
        const key = entry.id ?? entry.names;
        const foreign = savedRecords(match).filter(isForAnother(match)).map(([stage, record]) => `${record.stage ?? stage} of ${record.event_id} as ${stage}`);
        if (foreign.length) problem("FORECAST_MISMATCH", file, `match ${key} (${entry.home} - ${entry.away}) carries another forecast: ${foreign.join(", ")}`);
        if (day.matches[key]) return problem("FILE_INVALID", file, `match ${key} is listed twice`);
        day.matches[key] = entry;
    }
    return undefined;
}

function readRaw(raw, events, competition, file, body, problem) {
    if (!isRow(body) || !Array.isArray(body.matches)) return problem("FILE_INVALID", file, "no matches array");
    if (body.matches.some((match) => !isRow(match))) return problem("FILE_INVALID", file, "broken match rows");
    const ids = (raw[competition] ??= new Set());
    for (const match of body.matches) {
        const id = match.event_id ? String(match.event_id) : `${match.date}|${nameKey({ ...match, league: competition })}`;
        const row = rawEntry(match);
        const known = events.get(id);
        if (!known || isBetterRow(row, known)) events.set(id, row);
        ids.add(id);
    }
    return undefined;
}

module.exports = { buildIndex, goalsWithoutShootout, isInactive, listFiles, recordHash, sha256, ymdInZone };
