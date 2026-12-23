import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
    FORECAST, find, findRaw, nextDay, rawMatch, reportMatch, snapshot, writeForecastHistory, writeSnapshot, type Snapshot,
} from "./helpers/publication";
import publicationIndex from "../scripts/lib/publication-index.cjs";
import publicationCompare from "../scripts/lib/publication-compare.cjs";

type Finding = { code: string; level: "block" | "note" | "warning"; id: string; day?: string; detail?: string };
type Index = { parked: Record<string, unknown>; problems: unknown[] };
type Built = { index: Index; events: Map<string, unknown> };
const { buildIndex } = publicationIndex as unknown as { buildIndex: (dir: string, options?: { deriveWindow?: boolean }) => Built };
const { compare } = publicationCompare as unknown as {
    compare: (base: Index, candidate: Built, options: { forecastHistoryDir: string }) => { findings: Finding[]; parked: Record<string, unknown> };
};

let tmp: string;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), "publication-compare-")); });
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

let written = 0;
const build = (data: Snapshot) => buildIndex(writeSnapshot(path.join(tmp, `snapshot-${written++}`), data));
const history = () => path.join(tmp, "forecast-history");

function run(change: (next: Snapshot) => void, options: { base?: (base: Snapshot) => void; sameDay?: boolean } = {}) {
    const before = snapshot();
    options.base?.(before);
    const after = options.sameDay ? structuredClone(before) : nextDay(before);
    change(after);
    const result = compare(build(before).index, build(after), { forecastHistoryDir: history() });
    const codes = (level: Finding["level"]) => result.findings.filter((finding) => finding.level === level).map((finding) => finding.code).sort();
    return { ...result, blocks: codes("block"), notes: codes("note"), warnings: codes("warning") };
}

const unset = { status: "upcoming", actual_score: null };
const dropMatch = (data: Snapshot, day: string, id: number) => {
    data.reports[day].matches = data.reports[day].matches.filter((match) => match.event_id !== id);
};
const dropRaw = (data: Snapshot, id: number) => {
    for (const key of Object.keys(data.raw)) data.raw[key] = data.raw[key].filter((match) => match.event_id !== id);
};
const day = "2026-12-10";

describe("publication comparison", () => {
    it("finds nothing between a snapshot and itself", () => {
        expect(run(() => {}, { sameDay: true }).findings).toEqual([]);
    });

    it("lets a day leave the 30-day window", () => {
        expect(run(() => {}).findings).toEqual([]);
    });

    const losses: Array<[string, (next: Snapshot) => void, string[]]> = [
        ["a report inside the window is gone", (next) => { delete next.reports[day]; }, ["REPORT_MISSING"]],
        ["only the predictions of a day are gone", (next) => { next.files[`reports/${day}/predictions_finished.json`] = null; }, ["REPORT_MISSING"]],
        ["a model file is gone", (next) => { next.files["models/comparison_summary.csv"] = null; }, ["FILE_MISSING"]],
        ["the players of a competition are gone", (next) => { next.files["league/england/premier_league/players"] = null; }, ["FILE_MISSING"]],
        ["a match is gone from a report", (next) => dropMatch(next, day, 2), ["MATCH_MISSING"]],
        ["a planned match is gone and nothing says it moved", (next) => dropMatch(next, "2026-12-20", 20), ["MATCH_MISSING"]],
        ["a finished match has no score", (next) => { find(next, 2).actual_score = null; }, ["RESULT_LOST"]],
        ["a finished match is upcoming again", (next) => { Object.assign(find(next, 2), unset); }, ["STATUS_REVERTED"]],
        ["a finished match is in progress again", (next) => { find(next, 2).status = "inprogress"; }, ["STATUS_REVERTED"]],
        ["a finished match is unknown", (next) => { Object.assign(find(next, 2), { status: "unknown", actual_score: null }); }, ["STATUS_REVERTED"]],
        ["a finished match is cancelled only in the report", (next) => { Object.assign(find(next, 2), { status: "canceled", actual_score: null }); }, ["STATUS_REVERTED"]],
        ["a saved forecast is gone", (next) => { delete find(next, 2).prematch_forecasts; }, ["FORECAST_LOST"]],
        ["a saved forecast of a planned match is gone", (next) => { delete find(next, 20).prematch_forecasts; }, ["FORECAST_LOST"]],
        ["a saved forecast was rewritten", (next) => {
            find(next, 2).prematch_forecasts = { before_lineups: { ...FORECAST, event_id: 2, markets: { result: { prediction: "AWAY" } } } };
        }, ["FORECAST_CHANGED"]],
        ["a raw result is gone", (next) => dropRaw(next, 100), ["RAW_RESULT_LOST"]],
        ["a raw result is open again", (next) => { Object.assign(findRaw(next, 100), { status: "upcoming", home_score: null, away_score: null }); }, ["RAW_RESULT_LOST"]],
        ["a whole competition is gone from the raw data", (next) => { delete next.raw["cups/england/fa_cup"]; }, ["RAW_RESULT_LOST"]],
        ["a score changed only in the report", (next) => { find(next, 2).actual_score = "3-1"; }, ["CORRECTION_CONFLICT"]],
        ["the window lost more days than have passed", (next) => {
            next.window = { min: "2026-12-05", max: null, reference: "2026-12-20" };
        }, ["WINDOW_SHRUNK"]],
        ["future reports are cut off by a setting", (next) => {
            next.window = { min: "2026-11-20", max: "2026-12-19", reference: "2026-12-20" };
            delete next.reports["2026-12-20"];
        }, ["REPORT_MISSING"]],
    ];
    it.each(losses)("blocks when %s", (_name, change, codes) => {
        const { blocks } = run(change);
        expect(blocks).toEqual(codes);
    });

    it("blocks a snapshot older than the published one", () => {
        expect(run((next) => { next.generatedAt = "2026-12-19T22:29:59.000Z"; }, { sameDay: true }).blocks).toEqual(["SNAPSHOT_OLDER"]);
        expect(run((next) => { next.window = { min: "2026-05-24", max: null, reference: "2026-06-23" }; }, { sameDay: true }).blocks)
            .toEqual(["SNAPSHOT_OLDER"]);
    });

    it("reports a competition removed from daily reports once", () => {
        const { blocks } = run((next) => { next.reports["2026-12-20"].matches = next.reports["2026-12-20"].matches.filter((match) => match.league !== "spain/copa"); }, {
            base: (base) => {
                for (const id of [30, 31]) base.reports["2026-12-20"].matches.push(reportMatch(id, { ...unset, league: "spain/copa", comp_type: "cups" }));
            },
        });
        expect(blocks).toEqual(["COMPETITION_REMOVED"]);
    });

    const allowed: Array<[string, (next: Snapshot) => void, string[]]> = [
        ["a corrected score that the raw data confirm", (next) => {
            find(next, 2).actual_score = "3-1";
            findRaw(next, 2).home_score = 3;
        }, ["SCORE_CORRECTED"]],
        ["a match annulled in both sources", (next) => {
            Object.assign(find(next, 2), { status: "canceled", actual_score: null });
            Object.assign(findRaw(next, 2), { status: "canceled", home_score: null, away_score: null });
        }, ["RESULT_ANNULLED"]],
        ["new results, matches and forecasts", (next) => {
            Object.assign(find(next, 20), { status: "finished", actual_score: "0-0" });
            Object.assign(find(next, 20).prematch_forecasts as object, { confirmed_lineups: { ...FORECAST, stage: "confirmed_lineups" } });
            next.reports["2026-12-20"].matches.push(reportMatch(40, unset));
            next.reports["2026-12-21"] = { status: "unfinished", matches: [reportMatch(41, unset)] };
        }, []],
        ["a planned match without a result after its day", (next) => { find(next, 20).status = "unknown"; }, []],
        ["a day reopened with every result kept", (next) => {
            next.reports[day].status = "unfinished";
            next.reports[day].matches.push(reportMatch(42, unset));
        }, []],
        ["matches in another order", (next) => { next.reports[day].matches.reverse(); next.raw["cups/england/fa_cup"].reverse(); }, []],
        ["a match that only now has an event id", (next) => {
            next.reports[day].matches = [...next.reports[day].matches.filter((match) => match.event_id), reportMatch(50)];
        }, []],
    ];
    it.each(allowed)("allows %s", (_name, change, notes) => {
        const result = run(change, {
            base: (base) => {
                if (_name.includes("event id")) base.reports[day].matches.push(reportMatch(50, { event_id: undefined }));
            },
        });
        expect(result.blocks).toEqual([]);
        expect(result.notes).toEqual(notes);
    });

    it("blocks a score corrected only in the raw data until it is accepted once", () => {
        const correct = (data: Snapshot) => { findRaw(data, 2).home_score = 3; };
        const { blocks, findings } = run(correct);
        expect(blocks).toEqual(["CORRECTION_CONFLICT"]);
        expect(findings[0]).toMatchObject({ acceptable: true, detail: expect.stringContaining("raw data: finished 3-1") });
        expect(run(() => {}, { base: correct }).findings).toEqual([]);
    });

    describe("identity of a match", () => {
        const renumber = (next: Snapshot, from: number, to: number) => { find(next, from).event_id = to; };
        const withoutForecast = (base: Snapshot) => { find(base, 2).prematch_forecasts = undefined; };

        it("does not replace one event id with another because the teams are the same", () => {
            const result = run((next) => renumber(next, 2, 987654321), { base: withoutForecast });
            expect(result.blocks).toEqual(["MATCH_MISSING"]);
            expect(result.findings[0].detail).toContain("987654321");
        });

        it("rejects a forecast saved for another event", () => {
            expect(run((next) => renumber(next, 2, 987654321)).blocks).toEqual(["FORECAST_MISMATCH"]);
            expect(run((next) => { find(next, 2).prematch_forecasts = find(next, 3).prematch_forecasts; }).blocks).toEqual(["FORECAST_MISMATCH"]);
            expect(run((next) => {
                find(next, 2).prematch_forecasts = { confirmed_lineups: { ...FORECAST, event_id: 2 } };
            }).blocks).toEqual(["FORECAST_MISMATCH"]);
        });

        it("does not accept a new id together with a rewritten forecast", () => {
            expect(run((next) => {
                renumber(next, 2, 987654321);
                find(next, 987654321).prematch_forecasts = { before_lineups: { ...FORECAST, event_id: 987654321 } };
            }).blocks).toEqual(["MATCH_MISSING"]);
        });

        it("does not let a published match lose its id", () => {
            expect(run((next) => { find(next, 2).event_id = undefined; }).blocks).toEqual(["MATCH_MISSING"]);
        });

        it("follows the id to another day before the teams of the same day", () => {
            const result = run((next) => {
                const match = find(next, 20);
                dropMatch(next, "2026-12-20", 20);
                findRaw(next, 20).date = "2026-12-21";
                next.reports["2026-12-21"] = { status: "unfinished", matches: [match] };
                next.reports["2026-12-20"].matches.push(reportMatch(120, { ...unset, home_team: "Home 20", away_team: "Away 20" }));
            });
            expect([result.blocks, result.notes]).toEqual([[], ["MATCH_MOVED"]]);
        });

        const named = (id: number | undefined, extra = {}) =>
            reportMatch(id ?? 0, { event_id: id, home_team: "Home 50", away_team: "Away 50", prematch_forecasts: undefined, ...extra });
        const addNamed = (data: Snapshot, ...ids: Array<number | undefined>) => data.reports[day].matches.push(...ids.map((id) => named(id)));
        const dropNamed = (data: Snapshot) => {
            data.reports[day].matches = data.reports[day].matches.filter((match) => match.home_team !== "Home 50");
        };

        it.each([
            ["the only match of these teams", [undefined], [50], []],
            ["the same match without an id", [undefined], [undefined], []],
            ["nothing certain among two matches", [undefined], [50, 51], ["MATCH_MISSING"]],
            ["no match that another one already used", [undefined, 50], [50], ["MATCH_MISSING"]],
            ["its own row next to a numbered one", [undefined, 50], [undefined, 50], []],
        ])("matches a row without an id with %s", (_name, before, after, blocks) => {
            expect(run((next) => {
                dropNamed(next);
                addNamed(next, ...after);
            }, { base: (base) => addNamed(base, ...before) }).blocks).toEqual(blocks);
        });
    });

    describe("result after 90 minutes", () => {
        const fields = ["actual_score", "actual_normal_time_score", "actual_extra_time_score", "home_score_et", "away_score_et", "actual_penalty_score", "decided_by_penalties"];
        type Scores = Record<string, unknown>;
        const set = (data: Snapshot, scores: Scores) => {
            for (const field of fields) delete find(data, 2)[field];
            Object.assign(find(data, 2), scores);
        };
        const change = (before: Scores, after: Scores, raw: Scores = {}, rawBefore: Scores = raw) => run((next) => {
            set(next, after);
            Object.assign(findRaw(next, 2), raw);
        }, { base: (base) => { set(base, before); Object.assign(findRaw(base, 2), rawBefore); } });

        const extraTime = { actual_score: "2-1", actual_normal_time_score: "1-1", home_score_et: 1, away_score_et: 0 };
        const rawExtraTime = { home_score_et: 1, away_score_et: 0 };
        const shootout = { actual_score: "1-1", actual_normal_time_score: "1-1", actual_penalty_score: "4-3", decided_by_penalties: true };
        const rawShootout = { home_score: 1, away_score: 1, home_score_pen: 4, away_score_pen: 3 };

        it.each<[string, Scores, Scores, Scores]>([
            ["every trace of extra time", extraTime, { actual_score: "2-1" }, rawExtraTime],
            ["every trace of extra time, also in the raw data", extraTime, { actual_score: "2-1" }, {}],
            ["the 90-minute score of a shootout", shootout, { ...shootout, actual_normal_time_score: null }, rawShootout],
            ["the only sign of a shootout", { actual_score: "2-1", decided_by_penalties: true }, { actual_score: "2-1" }, {}],
            ["extra time that could not be resolved", { actual_score: "2-1", home_score_et: 1 }, { actual_score: "2-1" }, {}],
        ])("blocks the loss of %s", (_name, before, after, raw) => {
            expect(change(before, after, raw).blocks).toEqual(["SETTLEMENT_LOST"]);
        });

        it("accepts another 90-minute score only when the raw data confirm it", () => {
            const after = { ...extraTime, actual_normal_time_score: "2-0", home_score_et: 0, away_score_et: 1 };
            expect(change(extraTime, after, rawExtraTime).blocks).toEqual(["CORRECTION_CONFLICT"]);
            const confirmed = change(extraTime, after, { home_score_et: 0, away_score_et: 1 }, rawExtraTime);
            expect([confirmed.blocks, confirmed.notes]).toEqual([[], ["SETTLEMENT_CORRECTED"]]);
        });

        it("accepts extra time found after the publication", () => {
            const confirmed = change({ actual_score: "2-1" }, extraTime, rawExtraTime, {});
            expect([confirmed.blocks, confirmed.notes]).toEqual([[], ["SETTLEMENT_CORRECTED"]]);
            expect(change({ actual_score: "2-1" }, extraTime).blocks).toEqual(["CORRECTION_CONFLICT"]);
        });

        it("accepts a corrected final score of a match with extra time", () => {
            const result = change(extraTime, { ...extraTime, actual_score: "3-1", home_score_et: 2 }, { home_score: 3, home_score_et: 2 }, { home_score: 2, ...rawExtraTime });
            expect([result.blocks, result.notes]).toEqual([[], ["SCORE_CORRECTED"]]);
        });

        it.each<[string, Scores, Scores, Scores]>([
            ["only the 90-minute score", extraTime, { actual_score: "2-1", actual_normal_time_score: "1-1" }, rawExtraTime],
            ["only the goals of extra time", extraTime, { actual_score: "2-1", home_score_et: 1, away_score_et: 0 }, rawExtraTime],
            ["extra time as one text", extraTime, { actual_score: "2-1", actual_extra_time_score: "1-0" }, rawExtraTime],
            ["another notation", extraTime, { actual_score: " 2 : 1", actual_normal_time_score: "1:1" }, rawExtraTime],
            ["a score with the shootout included", shootout, { ...shootout, actual_score: "5-4" }, rawShootout],
            ["a 90-minute score equal to the final one", { actual_score: "2-1" }, { actual_score: "2-1", actual_normal_time_score: "2-1" }, {}],
            ["an empty shootout", { actual_score: "2-1", actual_penalty_score: "0-0" }, { actual_score: "2-1" }, {}],
        ])("finds no difference in %s", (_name, one, other, raw) => {
            expect(change(one, other, raw).findings).toEqual([]);
            expect(change(other, one, raw).findings).toEqual([]);
        });

        it("recognises the shootout in a raw score that does not say so", () => {
            const bare = { home_score: 5, away_score: 4 };
            const twice = (data: Snapshot) => data.raw["cups/england/fa_cup"].push(rawMatch(2, bare));
            expect(run(() => {}, { base: (base) => {
                set(base, shootout);
                Object.assign(findRaw(base, 2), rawShootout);
                twice(base);
            } }).findings).toEqual([]);
            expect(run((next) => twice(next), { base: (base) => {
                set(base, shootout);
                Object.assign(findRaw(base, 2), rawShootout);
            } }).findings).toEqual([]);
            const onlyBare = change(shootout, shootout, { ...bare, home_score_pen: null, away_score_pen: null }, rawShootout);
            expect(onlyBare.findings).toEqual([]);
            expect(change(shootout, shootout, { home_score: 6, away_score: 4, home_score_pen: null, away_score_pen: null }, rawShootout).blocks).toEqual(["CORRECTION_CONFLICT"]);
        });

        const won = { actual_score: "1-1", actual_penalty_score: "4-2", decided_by_penalties: true };
        const lost = { ...won, actual_penalty_score: "2-4" };
        const rawWon = { home_score: 1, away_score: 1, home_score_pen: 4, away_score_pen: 2 };
        const rawLost = { ...rawWon, home_score_pen: 2, away_score_pen: 4 };
        const noShootout = { home_score_pen: null, away_score_pen: null };
        it.each<[string, Scores, Scores, string[]]>([
            ["the raw data still name the other winner", rawWon, rawWon, ["CORRECTION_CONFLICT"]],
            ["the raw data know no shootout", { ...rawWon, ...noShootout }, rawWon, ["CORRECTION_CONFLICT"]],
            ["the raw score includes the other shootout", { home_score: 5, away_score: 3, ...noShootout }, rawWon, ["CORRECTION_CONFLICT"]],
            ["the raw score and the raw shootout disagree", { ...rawWon, home_score: 3, away_score: 5 }, rawWon, ["CORRECTION_CONFLICT"]],
            ["the raw data confirm it", rawLost, rawWon, []],
            ["the raw score includes exactly this shootout", { home_score: 3, away_score: 5, ...noShootout }, rawWon, []],
        ])("judges a reversed shootout when %s", (_name, raw, rawBefore, blocks) => {
            for (const after of [lost, { ...lost, actual_score: "3-5" }]) {
                const result = change(won, after, raw, rawBefore);
                expect([result.blocks, result.notes]).toEqual([blocks, blocks.length ? [] : ["SCORE_CORRECTED"]]);
            }
        });

        it("accepts a shootout found after the publication only when the raw data have it", () => {
            const before = { actual_score: "1-1" };
            expect(change(before, won, rawWon, { ...rawWon, ...noShootout }).blocks).toEqual([]);
            expect(change(before, won, { ...rawWon, ...noShootout }).blocks).toEqual(["CORRECTION_CONFLICT"]);
        });

        it("prefers the raw row that knows the shootout, whatever the order", () => {
            const scoreOf = (first: Scores, second: Scores) => {
                const data = snapshot();
                data.raw["cups/england/fa_cup"] = [rawMatch(100, first), rawMatch(100, second)];
                return (build(data).index as unknown as { raw: Record<string, Record<string, string>> }).raw["cups/england/fa_cup"]["100"];
            };
            const bare = { home_score: 5, away_score: 4 };
            expect([scoreOf(rawShootout, bare), scoreOf(bare, rawShootout)]).toEqual(["1-1", "1-1"]);
        });

        it("limits the number of corrections", () => {
            const result = run((next) => {
                for (let id = 2; id < 8; id++) {
                    Object.assign(find(next, id), extraTime);
                    Object.assign(findRaw(next, id), rawExtraTime);
                }
            });
            expect(result.blocks).toEqual(["MASS_CHANGE"]);
        });
    });

    describe("kickoff that decides whether a forecast counts", () => {
        const at = (instant: string) => Date.parse(instant) / 1000;
        const kickoff = at("2026-12-10T20:00:00Z");
        const beforeRecord = at("2026-12-09T09:00:00Z");
        const confirm = (start: number, confirmedAt: number) => ({ start_timestamp: start, start_confirmation: { start_timestamp: start, confirmed_at: confirmedAt } });
        const change = (before: object, after: object, id = 2) =>
            run((next) => { Object.assign(find(next, id), { start_timestamp: undefined, start_confirmation: undefined }, after); },
                { base: (base) => { Object.assign(find(base, id), before); } });

        it.each([["finished", 2], ["planned", 20]])("blocks the loss of the kickoff of a %s match", (_name, id) => {
            for (const lost of [undefined, null, "", "abc", 0, 1e15]) {
                expect(change({ start_timestamp: kickoff }, { start_timestamp: lost }, id).blocks).toEqual(["KICKOFF_LOST"]);
            }
        });

        it("does not count a late forecast again when the earlier kickoff is gone", () => {
            expect(change({ start_timestamp: beforeRecord }, {}).blocks).toEqual(["KICKOFF_LOST"]);
            expect(change({ start_timestamp: beforeRecord }, { start_timestamp: kickoff }).blocks).toEqual(["FORECAST_REQUALIFIED"]);
        });

        it.each([
            ["a newer confirmation", confirm(beforeRecord, 10), confirm(kickoff, 20), []],
            ["the first confirmation", { start_timestamp: beforeRecord }, confirm(kickoff, 20), []],
            ["an older confirmation", confirm(beforeRecord, 10), confirm(kickoff, 5), ["KICKOFF_CONFLICT"]],
            ["the same confirmation", confirm(beforeRecord, 10), confirm(kickoff, 10), ["KICKOFF_CONFLICT"]],
            ["no confirmation", confirm(beforeRecord, 10), { start_timestamp: kickoff }, ["KICKOFF_CONFLICT"]],
            ["a confirmation of another time", { start_timestamp: beforeRecord }, { ...confirm(beforeRecord, 20), start_timestamp: kickoff }, ["FORECAST_REQUALIFIED"]],
        ])("counts a late forecast again after %s: %#", (_name, before, after, blocks) => {
            const result = change(before, after);
            expect(result.blocks).toEqual(blocks);
            expect(result.notes).toEqual(blocks.length ? [] : ["FORECAST_REQUALIFIED"]);
        });

        it("lets an earlier kickoff exclude a forecast, but not against a confirmation", () => {
            const result = change({ start_timestamp: kickoff }, { start_timestamp: beforeRecord });
            expect([result.blocks, result.notes]).toEqual([[], ["FORECAST_DISQUALIFIED"]]);
            expect(change(confirm(kickoff, 10), { start_timestamp: beforeRecord }).blocks).toEqual(["KICKOFF_CONFLICT"]);
        });

        it("limits how many forecasts a new kickoff may exclude at once", () => {
            const exclude = (count: number) => run((next) => {
                for (let id = 2; id < 2 + count; id++) find(next, id).start_timestamp = beforeRecord;
            }, { base: (base) => { for (let id = 2; id < 2 + count; id++) find(base, id).start_timestamp = kickoff; } }).blocks;
            expect([exclude(5), exclude(6)]).toEqual([[], ["MASS_CHANGE"]]);
        });

        it("accepts a new kickoff that changes no forecast, and a confirmation that only repeats it", () => {
            expect(change({ start_timestamp: kickoff }, { start_timestamp: kickoff + 3600 }).findings).toEqual([]);
            expect(change({ start_timestamp: kickoff }, confirm(kickoff, 10)).findings).toEqual([]);
            expect(change(confirm(kickoff, 10), confirm(kickoff, 20)).findings).toEqual([]);
            expect(change({}, { start_timestamp: kickoff }).findings).toEqual([]);
        });

        it.each([["finished", 2], ["planned", 20]])("does not let the confirmation of a %s match go back or disappear", (_name, id) => {
            for (const start of [kickoff, beforeRecord]) {
                expect(change(confirm(start, 10), confirm(start, 9), id).blocks).toEqual(["KICKOFF_CONFLICT"]);
                expect(change(confirm(start, 10), { start_timestamp: start }, id).blocks).toEqual(["KICKOFF_LOST"]);
                expect(change(confirm(start, 10), confirm(start, 10), id).findings).toEqual([]);
            }
        });

        it("accepts a match moved to another day", () => {
            const later = at("2026-12-21T20:00:00Z");
            const result = run((next) => {
                const match = Object.assign(find(next, 20), confirm(later, 20));
                dropMatch(next, "2026-12-20", 20);
                findRaw(next, 20).date = "2026-12-21";
                next.reports["2026-12-21"] = { status: "unfinished", matches: [match] };
            }, { base: (base) => { Object.assign(find(base, 20), confirm(at("2026-12-20T20:00:00Z"), 10)); } });
            expect([result.blocks, result.notes]).toEqual([[], ["MATCH_MOVED"]]);
        });

        const waiting = (published: object) => {
            writeForecastHistory(history(), { 20: { before_lineups: { ...FORECAST, event_id: 20 } } });
            const first = snapshot();
            Object.assign(find(first, 20), published);
            const second = nextDay(first);
            dropMatch(second, "2026-12-20", 20);
            findRaw(second, 20).date = "2027-02-10";
            const built = build(second);
            const base = { ...built.index, parked: compare(build(first).index, built, { forecastHistoryDir: history() }).parked };
            const back = (match: object) => {
                const third = structuredClone(second);
                third.reports["2027-02-10"] = { status: "unfinished", matches: [reportMatch(20, { ...unset, ...match })] };
                return compare(base, build(third), { forecastHistoryDir: history() }).findings.map(({ level, code }) => [level, code]);
            };
            return back;
        };
        const moved = at("2027-02-10T20:00:00Z");

        it("remembers the kickoff of a match that waits for its new day", () => {
            const back = waiting({ start_timestamp: beforeRecord });
            expect(back({ start_timestamp: moved })).toEqual([["block", "FORECAST_REQUALIFIED"]]);
            expect(back(confirm(moved, 20))).toEqual([["note", "FORECAST_REQUALIFIED"]]);
        });

        it.each([["with", {}], ["without", { prematch_forecasts: undefined }]])("remembers the confirmation of a waiting match %s a forecast", (_name, forecast) => {
            const back = waiting({ ...confirm(kickoff, 10), ...forecast });
            expect(back({ ...confirm(moved, 9), ...forecast })).toEqual([["block", "KICKOFF_CONFLICT"]]);
            expect(back({ start_timestamp: moved, ...forecast })).toEqual([["block", "KICKOFF_CONFLICT"]]);
            expect(back({ ...confirm(moved, 11), ...forecast })).toEqual([]);
        });
    });

    describe("moved matches", () => {
        const move = (next: Snapshot, date: string) => {
            dropMatch(next, "2026-12-20", 20);
            findRaw(next, 20).date = date;
        };
        const saved = (record: unknown = { ...FORECAST, event_id: 20 }) => writeForecastHistory(history(), { 20: { before_lineups: record } });

        it("follows a match to the report of its new day", () => {
            const result = run((next) => {
                move(next, "2026-12-21");
                next.reports["2026-12-21"] = { status: "unfinished", matches: [reportMatch(20, unset)] };
            });
            expect(result.blocks).toEqual([]);
            expect(result.notes).toEqual(["MATCH_MOVED"]);
        });

        it("still checks the forecast and the result after the move", () => {
            expect(run((next) => {
                move(next, "2026-12-21");
                next.reports["2026-12-21"] = { status: "unfinished", matches: [reportMatch(20, { ...unset, prematch_forecasts: undefined })] };
            }).blocks).toEqual(["FORECAST_LOST"]);
            expect(run((next) => {
                dropMatch(next, day, 2);
                next.reports["2026-12-20"].matches.push(reportMatch(2, unset));
            }).blocks).toEqual(["STATUS_REVERTED"]);
        });

        it("keeps track of a forecast that waits for the report of the new day", () => {
            saved();
            const result = run((next) => move(next, "2027-02-10"));
            expect(result.blocks).toEqual([]);
            expect(result.notes).toEqual(["MATCH_MOVED"]);
            expect(Object.keys(result.parked)).toEqual(["20"]);
        });

        it("blocks when that forecast is gone or differs", () => {
            expect(run((next) => move(next, "2027-02-10")).blocks).toEqual(["FORECAST_LOST"]);
            saved({ ...FORECAST, event_id: 20, recorded_at: "2026-12-01T00:00:00Z" });
            expect(run((next) => move(next, "2027-02-10")).blocks).toEqual(["FORECAST_CHANGED"]);
        });

        it("remembers the waiting forecast in later publications", () => {
            saved();
            const second = nextDay(snapshot());
            move(second, "2027-02-10");
            const built = build(second);
            const base = { ...built.index, parked: compare(build(snapshot()).index, built, { forecastHistoryDir: history() }).parked };
            const later = (change: (next: Snapshot) => void = () => {}) => {
                const third = structuredClone(second);
                change(third);
                return compare(base, build(third), { forecastHistoryDir: history() });
            };

            expect(later().findings).toEqual([]);
            expect(Object.keys(later().parked)).toEqual(["20"]);
            const back = later((next) => { next.reports["2027-02-10"] = { status: "unfinished", matches: [reportMatch(20, unset)] }; });
            expect([back.findings, back.parked]).toEqual([[], {}]);
            const pruned = later((next) => dropRaw(next, 20));
            expect(pruned.findings.map(({ level, code }) => [level, code])).toEqual([["warning", "MATCH_UNSCHEDULED"]]);
            expect(Object.keys(pruned.parked)).toEqual(["20"]);
            fs.rmSync(history(), { recursive: true });
            expect(later().findings.map((finding) => finding.code)).toEqual(["FORECAST_LOST"]);
        });

        it("does not let a finished match leave its day without a report", () => {
            writeForecastHistory(history(), { 2: { before_lineups: { ...FORECAST, event_id: 2 } } });
            expect(run((next) => {
                dropMatch(next, day, 2);
                findRaw(next, 2).date = "2026-12-11";
            }).blocks).toEqual(["MATCH_MISSING"]);
        });

        it("accepts a day whose every match moved", () => {
            writeForecastHistory(history(), Object.fromEntries([20, 21].map((id) => [id, { before_lineups: { ...FORECAST, event_id: id } }])));
            const result = run((next) => {
                delete next.reports["2026-12-20"];
                for (const id of [20, 21]) findRaw(next, id).date = "2027-02-10";
            });
            expect(result.blocks).toEqual([]);
            expect(result.notes).toEqual(["MATCH_MOVED", "MATCH_MOVED"]);
        });
    });

    describe("limits for changes in one publication", () => {
        const correct = (count: number) => run((next) => {
            for (let id = 2; id < 2 + count; id++) {
                find(next, id).actual_score = "3-1";
                findRaw(next, id).home_score = 3;
            }
        }).blocks;
        const annul = (count: number) => run((next) => {
            for (let id = 2; id < 2 + count; id++) {
                Object.assign(find(next, id), { status: "canceled", actual_score: null });
                Object.assign(findRaw(next, id), { status: "canceled", home_score: null, away_score: null });
            }
        }).blocks;

        it("allows 5 corrections and 3 annulled results, not more", () => {
            expect([correct(5), correct(6)]).toEqual([[], ["MASS_CHANGE"]]);
            expect([annul(3), annul(4)]).toEqual([[], ["MASS_CHANGE"]]);
        });
    });

    it.each([
        ["three days after a three-day break", "2026-11-22", "2026-12-22", []],
        ["three days after one day", "2026-11-22", "2026-12-20", ["WINDOW_SHRUNK"]],
        ["across the new year", "2026-12-05", "2027-01-04", []],
    ])("moves the window start %s", (_name, min, reference, codes) => {
        expect(run((next) => {
            next.generatedAt = `${reference}T22:30:00.000Z`;
            next.window = { min, max: null, reference };
        }).blocks).toEqual(codes);
    });

    it("warns about lost details without blocking", () => {
        const result = run((next) => { Object.assign(find(next, 2), { actual_corners: null, actual_cards: null }); });
        expect([result.blocks, result.warnings]).toEqual([[], ["DETAIL_LOST"]]);
    });

    it("reads a repeated raw event by its finished row", () => {
        const twice = (data: Snapshot) => data.raw["cups/england/fa_cup"].push(rawMatch(100, { status: "upcoming", home_score: null, away_score: null }));
        expect(run(() => {}, { base: twice }).findings).toEqual([]);
        expect(run((next) => { next.raw["cups/england/fa_cup"].reverse(); }, { base: twice }).findings).toEqual([]);
        expect(run((next) => { next.raw["cups/england/fa_cup"].push(rawMatch(100, { home_score: null, away_score: null })); }).findings).toEqual([]);
    });

    it("gives the same finding the same id and a different loss another id", () => {
        const ids = (change: (next: Snapshot) => void) => run(change).findings.map((finding) => finding.id);
        const lost = (id: number) => (next: Snapshot) => { find(next, id).actual_score = null; };
        expect(ids(lost(2))).toEqual(ids(lost(2)));
        expect(ids(lost(2))).not.toEqual(ids(lost(3)));
    });
});

describe("snapshot files", () => {
    const problems = (change: (data: Snapshot) => void) => {
        const data = snapshot();
        change(data);
        return build(data).index.problems as Array<{ code: string; path: string }>;
    };
    const file = `reports/${day}/predictions_finished.json`;
    const body = JSON.stringify({ date: day, status: "finished", matches: [reportMatch(2)] });

    it.each([
        ["a truncated report", { [file]: body.slice(0, -40) }, "FILE_INVALID"],
        ["an empty report", { [file]: "" }, "FILE_INVALID"],
        ["a report without matches", { [file]: JSON.stringify({ date: day, status: "finished" }) }, "FILE_INVALID"],
        ["a report with a broken match", { [file]: JSON.stringify({ date: day, status: "finished", matches: [null] }) }, "FILE_INVALID"],
        ["a report of another day", { [file]: body.replace(day, "2026-12-11") }, "FILE_INVALID"],
        ["a truncated raw file", { "cups/england/fa_cup/raw/all_seasons.json": '{"matches": [' }, "FILE_INVALID"],
        ["a raw file without matches", { "cups/england/fa_cup/raw/all_seasons.json": "{}" }, "FILE_INVALID"],
        ["a truncated analysis", { [`reports/${day}/analysis.json`]: "{" }, "FILE_INVALID"],
        ["both report variants", { [`reports/${day}/predictions_unfinished.json`]: body.replace("finished", "unfinished") }, "REPORT_AMBIGUOUS"],
        ["no manifest", { ".prebuild-manifest.json": null }, "FILE_INVALID"],
        ["a manifest without the report window", { ".prebuild-manifest.json": JSON.stringify({ generated_at: "2026-12-19T22:30:00.000Z" }) }, "FILE_INVALID"],
    ])("rejects %s", (_name, files, code) => {
        const found = problems((data) => { data.files = files; });
        expect(found.map((problem) => problem.code)).toEqual([code]);
    });

    it("accepts a complete snapshot", () => {
        expect(problems(() => {})).toEqual([]);
    });

    it("derives the window of an older snapshot only when asked", () => {
        const data = snapshot();
        data.window = null;
        const dir = writeSnapshot(path.join(tmp, "old"), data);
        expect(buildIndex(dir).index.problems).toHaveLength(1);
        expect(buildIndex(dir, { deriveWindow: true }).index).toMatchObject({
            problems: [], window: { min: "2026-11-19", max: null, reference: "2026-12-19" },
        });
    });
});
