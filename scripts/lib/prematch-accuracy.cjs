// The same rules are in app/match/[id]/prematchSummary.ts, app/util/predictions/matchResult.ts and
// SofascoreData/sofascore/forecast_history.py.
// SofascoreData/tests/fixtures/prematch_accuracy_cases.json checks all three.
const STAGES = ["before_lineups", "confirmed_lineups"];
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3}|\.\d{6})?(?:Z|[+-]\d{2}:\d{2})$/;

const instant = (value) => (typeof value === "string" && INSTANT.test(value) ? Date.parse(value) : NaN);

function recordIssue(record, startTimestamp) {
    if (!record.markets || record.variant !== "without_odds") return "unverified_record";
    const recorded = instant(record.recorded_at);
    const generated = record.generated_at ? instant(record.generated_at) : recorded;
    const kickoffs = record.kickoff_at ? [instant(record.kickoff_at)] : [];
    if (startTimestamp != null && startTimestamp !== "") kickoffs.push(Number(startTimestamp) * 1000 || NaN);
    if (kickoffs.length === 0 || ![recorded, generated, ...kickoffs].every(Number.isFinite) || generated > recorded) {
        return "unverified_record";
    }
    return recorded < Math.min(...kickoffs) ? null : "late_record";
}

function scorePair(value) {
    const match = typeof value === "string" ? value.match(/^\s*(\d+)\s*[-:]\s*(\d+)\s*$/) : null;
    return match ? [Number(match[1]), Number(match[2])] : null;
}

const subtract = (score, goals) => [score[0] - goals[0], score[1] - goals[1]];
const isScore = (score) => Math.min(...score) >= 0;

// A shootout never ends level, so only an uneven score can include it, and the goals left must be level.
function withoutShootout(score, penalties) {
    const goals = subtract(score, penalties);
    return score[0] !== score[1] && goals[0] === goals[1] && isScore(goals) ? goals : score;
}

function scoreAfter90(match, finalScore) {
    const penalties = scorePair(match.actual_penalty_score);
    const score = penalties ? withoutShootout(finalScore, penalties) : finalScore;
    const extraTimeFields = [match.actual_extra_time_score, match.home_score_et, match.away_score_et];
    const extraTime = scorePair(extraTimeFields[0]) ?? scorePair(`${extraTimeFields[1]}-${extraTimeFields[2]}`);
    const normalTime = scorePair(match.actual_normal_time_score);
    if (normalTime) {
        const laterGoals = subtract(score, normalTime);
        const matches = !extraTime || (laterGoals[0] === extraTime[0] && laterGoals[1] === extraTime[1]);
        return isScore(laterGoals) && matches ? normalTime : null;
    }
    if (extraTime) {
        const goals = subtract(score, extraTime);
        return isScore(goals) ? goals : null;
    }
    if (extraTimeFields.some((value) => value != null && value !== "")) return null;
    return match.decided_by_penalties || (penalties && penalties[0] !== penalties[1]) ? null : score;
}

// skipReason says why the consensus was not counted; a model without a saved pick is left out of outcomes.
function settlePrematchResult(match) {
    const finalScore = scorePair(match?.actual_score);
    if (String(match?.status ?? "").trim().toLowerCase() !== "finished" || !finalScore) {
        return { outcomes: {}, skipReason: null };
    }
    const skip = (skipReason) => ({ outcomes: {}, skipReason });
    const records = STAGES.map((stage) => match.prematch_forecasts?.[stage]).filter(Boolean);
    if (records.length === 0) return skip("no_record");
    const issues = records.map((record) => recordIssue(record, match.start_timestamp));
    const latest = records
        .filter((_, index) => issues[index] === null)
        .sort((a, b) => instant(a.recorded_at) - instant(b.recorded_at))
        .at(-1);
    if (!latest) return skip(issues.includes("late_record") ? "late_record" : "unverified_record");
    const picks = { ...latest.markets.result?.models, consensus: latest.markets.result?.prediction };
    const skipReason = picks.consensus ? null : "no_pick";
    const score = scoreAfter90(match, finalScore);
    if (!score) return skip(skipReason ?? "no_score_90");
    const actual = score[0] > score[1] ? "HOME" : score[1] > score[0] ? "AWAY" : "DRAW";
    const outcomes = Object.fromEntries(Object.entries(picks)
        .filter(([, pick]) => pick)
        .map(([name, pick]) => [name, pick === actual ? "correct" : "incorrect"]));
    return { outcomes, skipReason };
}

function dayAccuracy(matches) {
    const models = {};
    const skipped = {};
    for (const match of matches) {
        const { outcomes, skipReason } = settlePrematchResult(match);
        if (skipReason) skipped[skipReason] = (skipped[skipReason] ?? 0) + 1;
        for (const [name, outcome] of Object.entries(outcomes)) {
            models[name] ??= { correct: 0, incorrect: 0, total: 0 };
            models[name][outcome]++;
            models[name].total++;
        }
    }
    return { models, skipped };
}

module.exports = { dayAccuracy, recordIssue, scoreAfter90, scorePair, withoutShootout };
