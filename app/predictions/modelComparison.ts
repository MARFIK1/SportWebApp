import type { ModelComparisonRow, SettledPicks } from "@/app/util/data/predictionService";
import { weekStart } from "@/app/util/data/dateUtils";

export const CONSENSUS = "consensus";
/** The last weeks replace the archive once this many matches have saved picks of single models. */
export const ENOUGH_MATCHES = 100;
const SMALL_WEEK = 50;
const EXAMPLES = 3;
const SIGNS: Record<string, string> = { HOME: "1", DRAW: "X", AWAY: "2" };
export const RESULTS = ["1", "X", "2"] as const;

/** The settled matches in a short form: one sign per match, "-" when a model has no pick. */
export interface ModelHistory {
    results: string;
    picks: Record<string, string>;
    /** Follow one another in the order of the matches. */
    weeks: { label: string; matches: number }[];
    period: string;
    /** Only the matches shown as examples, by their position. */
    examples: Record<number, { home: string; away: string; score: string; day: string }>;
}

export interface ModelComparison {
    /** False until enough picks of single models are settled. Then the history has only the shared pick. */
    recent: boolean;
    history: ModelHistory | null;
    archive: ModelComparisonRow[];
}

/** Weeks from Monday to Sunday. A small week joins its neighbour, so a few matches do not make a point on the chart. */
function groupWeeks(games: SettledPicks[]) {
    const weeks: { monday: string; from: string; matches: number }[] = [];
    for (const { date } of games) {
        const monday = weekStart(date);
        const last = weeks.at(-1);
        if (last?.monday === monday) last.matches++;
        else weeks.push({ monday, from: date, matches: 1 });
    }
    const joined: typeof weeks = [];
    for (const week of weeks) {
        const last = joined.at(-1);
        if (last && (last.matches < SMALL_WEEK || week.matches < SMALL_WEEK)) {
            last.matches += week.matches;
            last.monday = week.monday;
        } else joined.push({ ...week });
    }
    return joined;
}

function sunday(monday: string): string {
    return new Date(Date.parse(monday + "T12:00:00Z") + 6 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function buildHistory(games: SettledPicks[], locale: string): ModelHistory {
    const format = new Intl.DateTimeFormat(locale === "pl" ? "pl-PL" : "en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
    const noon = (date: string) => new Date(date + "T12:00:00Z");
    const lastDate = games[games.length - 1].date;
    const names = [...new Set(games.flatMap(({ picks }) => Object.keys(picks)))];
    const history: ModelHistory = {
        results: games.map(({ actual }) => SIGNS[actual]).join(""),
        picks: Object.fromEntries(names.map((name) => [name, games.map(({ picks }) => SIGNS[picks[name]] ?? "-").join("")])),
        weeks: groupWeeks(games).map(({ monday, from, matches }) => {
            const to = sunday(monday) < lastDate ? sunday(monday) : lastDate;
            return { label: format.formatRange(noon(from), noon(to)), matches };
        }),
        period: format.formatRange(noon(games[0].date), noon(lastDate)),
        examples: {},
    };
    for (const a of names) for (const b of names) {
        if (a >= b) continue;
        for (const index of comparePicks(history, a, b).examples) {
            const { home, away, score, date } = games[index];
            history.examples[index] = { home, away, score: score.replace("-", ":"), day: format.format(noon(date)) };
        }
    }
    return history;
}

export function buildModelComparison(settled: SettledPicks[], archive: ModelComparisonRow[], locale: string): ModelComparison | null {
    const games = settled.filter(({ picks }) => picks[CONSENSUS]);
    const withModels = games.filter(({ picks }) => Object.keys(picks).length > 1);
    const recent = withModels.length >= ENOUGH_MATCHES;
    const used = recent ? withModels : games.map((game) => ({ ...game, picks: { [CONSENSUS]: game.picks[CONSENSUS] } }));
    const rows = archive.filter(({ liveMatches }) => liveMatches > 0);
    if (!recent && rows.length === 0) return null;
    return { recent, history: used.length > 0 ? buildHistory(used, locale) : null, archive: rows };
}

export interface ModelScore { correct: number; total: number }

export const share = ({ correct, total }: ModelScore) => total > 0 ? correct / total : 0;

export function modelScore({ results, picks }: ModelHistory, name: string, from = 0, to = results.length): ModelScore {
    const score = { correct: 0, total: 0 };
    for (let index = from; index < to; index++) {
        if (picks[name][index] === "-") continue;
        score.total++;
        if (picks[name][index] === results[index]) score.correct++;
    }
    return score;
}

/** What picking the home side every time would give. */
export function homeShare({ results }: ModelHistory, from = 0, to = results.length): number {
    return share({ correct: results.slice(from, to).split("1").length - 1, total: to - from });
}

/** The best single model. Only models with the most matches count, so that a few lucky picks do not win. */
export function bestModel(history: ModelHistory): { name: string; score: ModelScore } | undefined {
    const models = Object.keys(history.picks).filter((name) => name !== CONSENSUS)
        .map((name) => ({ name, score: modelScore(history, name) }));
    const most = Math.max(...models.map(({ score }) => score.total));
    return models.filter(({ score }) => score.total === most).sort((a, b) => b.score.correct - a.score.correct)[0];
}

/** Two models on the matches where both have a pick. */
export function comparePicks({ results, picks }: ModelHistory, a: string, b: string) {
    const byResult = RESULTS.map((result) => ({ result, total: 0, a: 0, b: 0 }));
    const differing: number[] = [];
    let onlyA = 0;
    let onlyB = 0;
    for (let index = 0; index < results.length; index++) {
        const [pickA, pickB, actual] = [picks[a][index], picks[b][index], results[index]];
        if (pickA === "-" || pickB === "-") continue;
        const row = byResult.find(({ result }) => result === actual)!;
        row.total++;
        if (pickA === actual) row.a++;
        if (pickB === actual) row.b++;
        if (pickA === pickB) continue;
        differing.push(index);
        if (pickA === actual) onlyA++;
        if (pickB === actual) onlyB++;
    }
    const sum = (key: "total" | "a" | "b") => byResult.reduce((all, row) => all + row[key], 0);
    return {
        total: sum("total"), a: sum("a"), b: sum("b"), byResult,
        differing: differing.length, onlyA, onlyB, neither: differing.length - onlyA - onlyB,
        /** The last matches with different picks, newest first. */
        examples: differing.slice(-EXAMPLES).reverse(),
    };
}

/** The share of correct picks in every week, or null when a model has a pick in less than half of the matches. */
export function weeklyShares(history: ModelHistory) {
    let from = 0;
    return history.weeks.map(({ label, matches }) => {
        const to = from + matches;
        const shares = Object.fromEntries(Object.keys(history.picks).map((name) => {
            const score = modelScore(history, name, from, to);
            return [name, score.total * 2 >= matches ? share(score) : null];
        })) as Record<string, number | null>;
        const week = { label, matches, shares, home: homeShare(history, from, to) };
        from = to;
        return week;
    });
}
