/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require("node:fs");
const path = require("node:path");
const { addCalendarDaysYmd } = require("./prebuild-snapshot.cjs");
const { goalsWithoutShootout, isInactive, recordHash, sha256 } = require("./publication-index.cjs");

const MAX_CORRECTIONS = 5;
const MAX_ANNULLED = 3;
// An operator may accept a change of the data, never a broken file or a snapshot of unknown age.
const NOT_ACCEPTABLE = new Set([
    "FILE_INVALID", "REPORT_AMBIGUOUS", "FORECAST_MISMATCH", "SNAPSHOT_OLDER", "SNAPSHOT_CHANGED", "SNAPSHOT_FROM_FUTURE",
    "BUILD_MISSING", "BASELINE_MISSING", "BASELINE_LOST", "PRODUCTION_UNKNOWN",
]);

function finding(level, code, { subject, day = null, detail, state = null }) {
    return {
        id: sha256(JSON.stringify([code, subject, state])).slice(0, 12),
        problem: `${code} ${subject}`,
        code,
        level,
        acceptable: level === "block" && !NOT_ACCEPTABLE.has(code),
        day,
        detail,
    };
}

const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 864e5);
const label = (match) => `${match.home} - ${match.away}`;
const result = (match) => [match.status, match.score, match.penalties].filter(Boolean).join(" ");

function savedForecasts(historyDir, key, stages) {
    return Object.fromEntries(stages.flatMap((stage) => {
        try {
            return [[stage, recordHash(JSON.parse(fs.readFileSync(path.join(historyDir, key, `${stage}.json`), "utf8")))]];
        } catch {
            return [];
        }
    }));
}

function integrityFindings(index) {
    return index.problems.map(({ code, path: file, detail }) =>
        finding("block", code, { subject: file, detail: `${file}: ${detail}`, state: detail }));
}

// An event id decides alone. Names decide only for a published row without an id, when one free match has them.
function pairMatches(base, index, firstDay) {
    const candidates = Object.entries(index.days).flatMap(([day, report]) => Object.values(report.matches).map((match) => ({ day, match })));
    const byId = new Map();
    for (const item of candidates.filter(({ match }) => match.id)) byId.set(item.match.id, [...(byId.get(item.match.id) ?? []), item]);
    const published = Object.entries(base.days)
        .filter(([day]) => !firstDay || day >= firstDay)
        .flatMap(([day, report]) => Object.values(report.matches).map((match) => ({ day, match })));
    const pairs = new Map();
    for (const { day, match } of published.filter((item) => item.match.id)) {
        const found = byId.get(match.id) ?? [];
        pairs.set(match, found.find((item) => item.day === day) ?? found[0]);
    }
    const used = new Set(pairs.values());
    for (const { day, match } of published.filter((item) => !item.match.id)) {
        const same = candidates.filter((item) => item.day === day && item.match.names === match.names);
        const own = same.find((item) => !item.match.id);
        pairs.set(match, own ?? (same.length === 1 && !used.has(same[0]) ? same[0] : undefined));
    }
    const namesakes = ({ day, match }) => candidates.filter((item) => item.day === day && item.match.names === match.names);
    return { byId, pairs, namesakes };
}

function compare(base, { index, events }, { forecastHistoryDir }) {
    const broken = integrityFindings(index);
    if (broken.length) return { findings: broken, parked: {} };

    const findings = [];
    const parked = {};
    const corrected = new Set();
    const disqualified = new Set();
    const annulled = new Set();
    const add = (level, code, options) => findings.push(finding(level, code, options));

    compareAge(base, index, add);
    const firstDay = compareWindow(base, index, add);

    const { byId, pairs, namesakes } = pairMatches(base, index, firstDay);
    const baseScores = new Map(Object.values(base.raw).flatMap((scores) => Object.entries(scores)));

    const compareStages = (day, key, match, saved) => {
        const stages = Object.keys(match.forecasts);
        const lost = stages.filter((stage) => !saved[stage]);
        const changed = stages.filter((stage) => saved[stage] && saved[stage] !== match.forecasts[stage]);
        const before = (names) => names.map((stage) => [stage, match.forecasts[stage]]);
        if (lost.length) {
            add("block", "FORECAST_LOST", {
                subject: key, day, detail: `${label(match)}: saved pre-match forecast is gone (${lost.join(", ")})`, state: before(lost),
            });
        }
        if (changed.length) {
            add("block", "FORECAST_CHANGED", {
                subject: key, day, detail: `${label(match)}: saved pre-match forecast was rewritten (${changed.join(", ")})`,
                state: [before(changed), changed.map((stage) => saved[stage])],
            });
        }
    };

    // The start rules of PR #9: the newest confirmation decides; without one the start may only move earlier.
    const compareKickoff = (day, key, before, after) => {
        const stages = Object.keys(before.forecasts).filter((stage) => after.forecasts[stage] === before.forecasts[stage]);
        const counted = stages.filter((stage) => before.issues[stage] && !after.issues[stage]);
        const excluded = stages.filter((stage) => !before.issues[stage] && after.issues[stage]);
        const time = (start) => (start === null ? "unknown" : new Date(start * 1000).toISOString());
        const report = (level, code, text) => add(level, code, {
            subject: key, day, detail: `${label(before)}: ${text} (kickoff ${time(before.start)} -> ${time(after.start)})`,
            state: [before.start, after.start, before.start_confirmed_at, after.start_confirmed_at],
        });
        const confirmed = after.start_confirmed_at !== null && after.start_confirmed_at > (before.start_confirmed_at ?? -Infinity);

        if (before.start !== null && after.start === null) return report("block", "KICKOFF_LOST", "the kickoff is gone");
        // A confirmation that goes back or disappears would let an older one decide in a later publication.
        if (before.start_confirmed_at !== null && !confirmed) {
            if (after.start !== before.start) return report("block", "KICKOFF_CONFLICT", "the confirmed kickoff changed without a newer confirmation");
            if (after.start_confirmed_at === null) return report("block", "KICKOFF_LOST", "the kickoff confirmation is gone");
            if (after.start_confirmed_at < before.start_confirmed_at) return report("block", "KICKOFF_CONFLICT", "the kickoff confirmation is older than the published one");
        }
        if (counted.length) {
            report(confirmed ? "note" : "block", "FORECAST_REQUALIFIED", `a forecast saved too late counts again (${counted.join(", ")})`);
        }
        if (excluded.length) {
            disqualified.add(key);
            report("note", "FORECAST_DISQUALIFIED", `a forecast does not count any more (${excluded.join(", ")})`);
        }
        return undefined;
    };

    const compareForecasts = (day, key, before, after) => {
        compareStages(day, key, before, after.forecasts);
        compareKickoff(day, key, before, after);
    };

    const park = (day, key, match, date) => {
        const stages = Object.keys(match.forecasts);
        if (!stages.length && match.start_confirmed_at === null) return;
        compareStages(day, key, match, savedForecasts(forecastHistoryDir, key, stages));
        parked[key] = { ...match, day, date };
    };

    const compareSettlement = (at, before, after, row, scoreConfirmed) => {
        if (after.score90 === before.score90) return;
        const lost = before.beyond90.filter((name) => !after.beyond90.includes(name));
        const state = [before.score90, after.score90, after.beyond90, row?.score90 ?? null];
        const change = `${label(before)}: after 90 minutes ${before.score90 ?? "unknown"} -> ${after.score90 ?? "unknown"}`;
        if (lost.length) {
            add("block", "SETTLEMENT_LOST", { ...at, state, detail: `${change}, gone: ${lost.join(", ")}` });
        } else if (row?.beyond90.length ? row.score90 !== after.score90 : !scoreConfirmed) {
            add("block", "CORRECTION_CONFLICT", { ...at, state, detail: `${change}, raw data: ${row?.score90 ?? "unknown"}` });
        } else if (!scoreConfirmed) {
            corrected.add(at.subject);
            add("note", "SETTLEMENT_CORRECTED", { ...at, state, detail: change });
        }
    };

    const compareResult = (day, key, before, after) => {
        const row = events.get(key);
        const change = `${label(before)}: ${result(before)} -> ${result(after)}`;
        const state = [result(before), result(after), row?.status ?? null, row?.score ?? null, row?.penalties ?? null];
        const at = { subject: key, day, state };
        const rawScore = row && !isInactive(row.status) ? goalsWithoutShootout(row.score, after.penalties) : null;

        if (after.status === "finished" && (!after.score || (before.penalties && !after.penalties))) {
            add("block", "RESULT_LOST", { ...at, detail: change });
        } else if (after.status === "finished") {
            const differs = after.score !== before.score || after.penalties !== before.penalties;
            const rawChanged = baseScores.has(key) && row && (isInactive(row.status) || (rawScore && rawScore !== baseScores.get(key)));
            // A raw score that includes an unnamed shootout confirms it as well.
            const rawShootout = row?.penalties ?? (row?.score === rawScore ? null : after.penalties);
            const shootoutConfirmed = after.penalties === before.penalties || rawShootout === after.penalties;
            if ((differs || rawChanged) && (rawScore !== after.score || !shootoutConfirmed)) {
                add("block", "CORRECTION_CONFLICT", { ...at, detail: `${change}, raw data: ${(row && result(row)) || "none"}` });
                return;
            }
            if (differs) {
                corrected.add(key);
                add("note", "SCORE_CORRECTED", { ...at, detail: change });
            }
            compareSettlement(at, before, after, rawScore ? row : null, differs);
        } else if (isInactive(after.status) && row && isInactive(row.status)) {
            annulled.add(key);
            add("note", "RESULT_ANNULLED", { ...at, detail: change });
        } else {
            add("block", "STATUS_REVERTED", { ...at, detail: change });
        }
    };

    const compareMatch = (day, key, before) => {
        const found = pairs.get(before);
        const planned = before.status !== "finished";
        if (!found) {
            const date = events.get(key)?.date;
            if (!planned || !date || date === day) return false;
            add("note", "MATCH_MOVED", { subject: key, day, detail: `${label(before)}: moved to ${date}, no report for that day yet`, state: date });
            park(day, key, before, date);
            return true;
        }
        const after = found.match;
        if (found.day !== day) {
            add("note", "MATCH_MOVED", { subject: key, day, detail: `${label(before)}: moved to ${found.day}`, state: found.day });
        }
        if (!planned) compareResult(day, key, before, after);
        compareForecasts(day, key, before, after);
        const lost = after.status === "finished" ? before.details.filter((name) => !after.details.includes(name)) : [];
        if (lost.length) {
            add("warning", "DETAIL_LOST", { subject: key, day, detail: `${label(before)}: no ${lost.join(" and ")} any more`, state: lost });
        }
        return true;
    };

    const missing = [];
    for (const [day, report] of Object.entries(base.days)) {
        if (firstDay && day < firstDay) continue;
        const gone = Object.entries(report.matches).filter(([key, match]) => !compareMatch(day, key, match));
        const after = index.days[day];
        if (after?.status) {
            missing.push(...gone.map(([key, match]) => ({ day, key, match })));
            const files = report.files.filter((name) => !after.files.includes(name) && !name.startsWith("predictions_"));
            if (files.length) add("warning", "DETAIL_LOST", { subject: day, day, detail: `no ${files.join(", ")} any more`, state: files });
        } else if (gone.length) {
            add("block", "REPORT_MISSING", {
                subject: day, day, detail: `the report is gone with ${gone.length} matches`, state: gone.map(([key]) => key).sort(),
            });
        }
    }
    compareMissing(missing, index, add, namesakes);

    for (const [key, match] of Object.entries(base.parked)) {
        const found = byId.get(key)?.[0];
        if (found) {
            compareForecasts(found.day, key, match, found.match);
            continue;
        }
        const row = events.get(key);
        const date = row?.date ?? match.date;
        if (index.window.min && date < index.window.min) continue;
        if (!row) add("warning", "MATCH_UNSCHEDULED", { subject: key, day: match.day, detail: `${label(match)}: moved to ${date}, now without a row in the raw data` });
        park(match.day, key, match, date);
    }

    compareRaw(base, events, { add, corrected, annulled, reported: (key) => byId.has(key) });
    for (const name of base.required.filter((item) => !index.required.includes(item))) add("block", "FILE_MISSING", { subject: name, detail: `${name} is gone` });
    for (const file of index.leftovers) add("warning", "LEFTOVER_FILE", { subject: file, detail: file });

    const limit = (kind, keys, max) => {
        if (keys.size <= max) return;
        add("block", "MASS_CHANGE", { subject: kind, detail: `${keys.size} ${kind} in one publication (limit ${max})`, state: [...keys].sort() });
    };
    limit("corrected scores", corrected, MAX_CORRECTIONS);
    limit("annulled results", annulled, MAX_ANNULLED);
    limit("forecasts excluded by a new kickoff", disqualified, MAX_CORRECTIONS);
    return { findings, parked };
}

function compareAge(base, index, add) {
    if (Date.parse(index.generated_at) < Date.parse(base.generated_at) || index.window.reference < base.window.reference) {
        add("block", "SNAPSHOT_OLDER", {
            subject: "snapshot", detail: `the snapshot from ${index.generated_at} is older than the published one from ${base.generated_at}`,
            state: index.generated_at,
        });
    }
}

function compareWindow(base, index, add) {
    const { min } = index.window;
    const elapsed = Math.max(0, daysBetween(base.window.reference, index.window.reference));
    const expected = base.window.min && addCalendarDaysYmd(base.window.min, elapsed);
    if (min && (!expected || min > expected)) {
        add("block", "WINDOW_SHRUNK", {
            subject: "window", detail: `reports start on ${min}, expected ${expected ?? "no limit"}`, state: [expected, min],
        });
    }
    return min;
}

function compareMissing(missing, index, add, namesakes) {
    const remaining = new Set(Object.values(index.days).flatMap((day) => Object.values(day.matches).map((match) => match.competition)));
    const groups = new Map();
    for (const item of missing) {
        const { competition } = item.match;
        groups.set(competition, [...(groups.get(competition) ?? []), item]);
    }
    for (const [competition, items] of groups) {
        if (items.length > 1 && !remaining.has(competition)) {
            add("block", "COMPETITION_REMOVED", {
                subject: competition, detail: `${competition}: all ${items.length} matches are gone from the reports`,
                state: items.map(({ key }) => key).sort(),
            });
            continue;
        }
        for (const { day, key, match } of items) {
            const others = namesakes({ day, match }).map((item) => item.match.id ?? "no id").filter((id) => id !== key);
            const hint = others.length ? `; the same teams are now listed as ${others.join(", ")}` : "";
            add("block", "MATCH_MISSING", { subject: key, day, detail: `${label(match)} (${key}, ${result(match)}) is gone${hint}`, state: [result(match), others] });
        }
    }
}

function compareRaw(base, events, { add, corrected, annulled, reported }) {
    for (const [competition, scores] of Object.entries(base.raw)) {
        const lost = [];
        for (const [key, score] of Object.entries(scores)) {
            const row = events.get(key);
            if (row && isInactive(row.status)) {
                if (reported(key)) continue;
                annulled.add(key);
                add("note", "RESULT_ANNULLED", { subject: key, detail: `${competition} ${key}: ${score} -> ${row.status}`, state: [score, row.status] });
            } else if (!row?.score) {
                lost.push(key);
            } else if (row.score !== score && !reported(key)) {
                corrected.add(key);
                add("note", "SCORE_CORRECTED", { subject: key, detail: `${competition} ${key}: ${score} -> ${row.score}`, state: [score, row.score] });
            }
        }
        if (lost.length) {
            add("block", "RAW_RESULT_LOST", {
                subject: competition,
                detail: `${competition}: ${lost.length} of ${Object.keys(scores).length} results are gone (${lost.slice(0, 3).join(", ")}${lost.length > 3 ? ", ..." : ""})`,
                state: lost.sort(),
            });
        }
    }
}

module.exports = { compare, finding, integrityFindings };
