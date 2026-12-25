import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
    bucketRange, contestedRows, countOf, dayChart, formatPercent, matchesFilter, pickLevel, similarPicks, sortRows, strongRows, toBoardRow, wholePercent,
    type BoardFilter,
} from "@/app/predictions/predictionBoard";
import DayChart from "@/app/predictions/DayChart";
import { ChanceBar, MatchDetails, RowTags, SavedPickResult } from "@/app/predictions/PredictionsClient";
import TrustPanel from "@/app/predictions/TrustPanel";
import { getTranslations } from "@/app/util/i18n/translations";
import type { MatchResult, PredictionMatch } from "@/types/predictions";

jest.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));

const t = getTranslations("pl");
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

type Probabilities = [number, number, number];
const outcomes = ([HOME, DRAW, AWAY]: Probabilities) => ({ HOME, DRAW, AWAY });
interface Options {
    id?: string; pick?: MatchResult | null; agreement?: string | null; probabilities?: Probabilities; rule?: boolean;
    lightgbm?: Probabilities; score?: string; saved?: { pick: MatchResult; probabilities: Probabilities }; time?: number;
}
function match({ id = "m", pick = "HOME", agreement = "8/8", probabilities = [66, 20, 14], rule = false, lightgbm = [66, 20, 14], score, saved, time }: Options = {}) {
    return {
        id, comp_type: "league", league: "england/premier_league", home_team: "Arsenal", away_team: "Everton",
        start_timestamp: time ?? Date.parse("2026-11-28T15:00:00Z") / 1000,
        status: score ? "finished" : "upcoming", actual_score: score ?? null,
        predictions: {
            consensus: { prediction: pick, agreement, avg_probabilities: pick ? outcomes(probabilities) : {}, decision_policy_applied: rule },
            LightGBM: { prediction: "HOME", probabilities: outcomes(lightgbm), confidence: null },
        },
        prematch_forecasts: saved ? {
            before_lineups: {
                variant: "without_odds", generated_at: "2026-11-28T13:59:00Z", recorded_at: "2026-11-28T14:00:00Z", kickoff_at: "2026-11-28T15:00:00Z",
                markets: { result: { prediction: saved.pick, probabilities_pct: outcomes(saved.probabilities) }, btts: null, total_goals: null },
            },
        } : undefined,
    } as unknown as PredictionMatch;
}
const row = (options?: Options) => toBoardRow(match(options));
const buckets = [
    { label: "<40", min: 0, max: 40, correct: 27, total: 82 },
    { label: "55-60", min: 55, max: 60, correct: 0, total: 0 },
    { label: "60+", min: 60, max: null, correct: 32, total: 48 },
].map(bucket => ({ ...bucket, incorrect: bucket.total - bucket.correct, accuracy_pct: bucket.total ? bucket.correct / bucket.total * 100 : 0, avg_confidence_pct: 0 }));

describe("board rows", () => {
    it("reads the pick, percentages and votes of an upcoming match", () => {
        expect(row()).toMatchObject({
            pick: "HOME", confidence: 66, agreement: { count: 8, total: 8 }, probabilities: { HOME: 66, DRAW: 20, AWAY: 14 },
            strong: true, contested: false, drawWatch: false, drawByRule: false, settled: null, unconfirmed: false, upcoming: true,
        });
        const fractions = row({ probabilities: [0.66, 0.2, 0.14] });
        expect(fractions.confidence).toBeCloseTo(66);
        expect(fractions.probabilities.AWAY).toBeCloseTo(14);
    });

    it("marks a match as contested when at most half of the models back the pick or a draw is close", () => {
        expect(row({ agreement: "4/8" }).contested).toBe(true);
        expect(row({ agreement: "5/8" }).contested).toBe(false);
        expect(row({ agreement: "6/8", lightgbm: [36, 30, 34] })).toMatchObject({ contested: true, drawWatch: true });
    });

    it("explains a draw picked below the highest percentage only when the decision rule was used", () => {
        expect(row({ pick: "DRAW", probabilities: [43, 28, 29], rule: true }).drawByRule).toBe(true);
        expect(row({ pick: "DRAW", probabilities: [43, 28, 29] }).drawByRule).toBe(false);
        expect(row({ pick: "DRAW", probabilities: [30, 40, 30], rule: true }).drawByRule).toBe(false);
    });

    it("keeps a match without a forecast out of the highlights", () => {
        const empty = row({ pick: null, agreement: null });
        expect(empty).toMatchObject({ pick: null, agreement: null, strong: false, contested: false, unconfirmed: false });
        expect(empty.probabilities).toEqual({ HOME: null, DRAW: null, AWAY: null });
        const html = renderToStaticMarkup(createElement(ChanceBar, { probabilities: empty.probabilities, pick: empty.pick, t }));
        expect(text(html)).toBe("Brak prognozy");
    });
});

describe("finished matches", () => {
    const saved = { pick: "HOME" as const, probabilities: [66, 20, 14] as Probabilities };

    it("settles the forecast saved before the match", () => {
        expect(row({ score: "2-0", saved })).toMatchObject({ settled: "correct", unconfirmed: false, strong: true, agreement: { count: 8, total: 8 } });
        expect(row({ score: "0-2", saved })).toMatchObject({ settled: "incorrect", unconfirmed: false });
    });

    it("shows the saved forecast without the votes and signals of a different daily report", () => {
        const changed = row({ score: "1-1", saved: { pick: "AWAY", probabilities: [30, 25, 45] }, lightgbm: [36, 30, 34] });
        expect(changed).toMatchObject({
            pick: "AWAY", confidence: 45, agreement: null, strong: false, drawWatch: false, contested: false, settled: "incorrect",
        });
    });

    it("does not judge a forecast without a saved record", () => {
        const unconfirmed = row({ score: "2-0" });
        expect(unconfirmed).toMatchObject({ settled: null, unconfirmed: true });
        expect(text(renderToStaticMarkup(createElement(RowTags, { row: unconfirmed, t })))).toBe("Niepotwierdzona");
    });

    it("says once that single model picks were not saved", () => {
        const render = (options: Options) => text(renderToStaticMarkup(createElement(MatchDetails, { row: row(options), buckets, href: null, t })));
        const unsaved = render({ score: "2-0", saved });
        expect(unsaved.match(/nie zapisano przed meczem/g)).toHaveLength(1);
        expect(unsaved).not.toContain("Niepotwierdzona");
        expect(render({ score: "2-0" })).toContain("Nie ma potwierdzenia, że tę prognozę zapisano przed meczem");
        expect(render({})).not.toContain("zapisano");
    });

    it("marks a model pick only when the same pick was saved before kickoff", () => {
        const render = (prediction: string, savedPick?: { prediction: string; actual: "HOME"; correct: boolean }) =>
            renderToStaticMarkup(createElement(SavedPickResult, { saved: savedPick, prediction, t: (key: string) => key } as Parameters<typeof SavedPickResult>[0]));
        expect(render("HOME", { prediction: "HOME", actual: "HOME", correct: true })).toContain('aria-label="correct"');
        expect(render("DRAW", { prediction: "DRAW", actual: "HOME", correct: false })).toContain('aria-label="incorrect"');
        expect(render("HOME", { prediction: "DRAW", actual: "HOME", correct: false })).toContain("unconfirmed_forecast");
        expect(render("HOME")).toContain("unconfirmed_forecast");
    });
});

describe("board order and filters", () => {
    const rows = [
        row({ id: "late", time: 3000, probabilities: [60, 25, 15] }),
        row({ id: "early", time: 1000, probabilities: [70, 15, 15] }),
        row({ id: "split", time: 2000, agreement: "2/8", probabilities: [42, 27, 31] }),
        row({ id: "draw", time: 2000, agreement: "6/8", probabilities: [36, 30, 34], lightgbm: [36, 30, 34] }),
        row({ id: "done", time: 500, agreement: "5/8", probabilities: [50, 20, 30], score: "1-0" }),
    ];
    const ids = (list: typeof rows) => list.map(item => item.match.id);

    it("orders the list", () => {
        expect(ids(sortRows(rows, "kickoff"))).toEqual(["done", "early", "split", "draw", "late"]);
        expect(ids(sortRows(rows, "confidence"))).toEqual(["early", "late", "done", "split", "draw"]);
        expect(ids(sortRows(rows, "agreement"))).toEqual(["early", "late", "draw", "done", "split"]);
        expect(ids(sortRows(rows, "drawProbability"))).toEqual(["draw", "split", "late", "done", "early"]);
    });

    it("puts the strongest picks first and close draws before split votes", () => {
        expect(ids(strongRows(rows))).toEqual(["early", "late"]);
        expect(ids(contestedRows(rows))).toEqual(["draw", "split"]);
    });

    it("marks high confidence and contested picks", () => {
        expect(rows.map(pickLevel)).toEqual(["strong", "strong", "contested", "contested", undefined]);
    });

    it("places every pick of the day by its confidence", () => {
        const chart = dayChart([...rows, row({ id: "same", probabilities: [60.9, 24, 15.1] }), row({ id: "none", pick: null })])!;
        expect(chart.dots.map(({ row: { match: { id } }, bin, stack }) => [id, bin, stack])).toEqual([
            ["draw", 0, 0], ["split", 3, 0], ["done", 7, 0], ["late", 12, 0], ["same", 12, 1], ["early", 17, 0],
        ]);
        expect(chart).toMatchObject({ bins: 18, height: 2 });
        expect(chart.ticks.map(({ value }) => value)).toEqual([40, 50, 60, 70]);
        expect(chart.ticks[3].left).toBeCloseTo((34 / 36) * 100);
        expect(dayChart(rows.slice(0, 1))).toBeNull();
    });

    it("widens the axis when all picks are alike", () => {
        const chart = dayChart([row({ id: "a", probabilities: [50, 25, 25] }), row({ id: "b", probabilities: [51, 25, 24] })])!;
        expect(chart).toMatchObject({ bins: 13, height: 2 });
        expect(chart.dots.map(({ bin }) => bin)).toEqual([6, 6]);
    });

    it("explains only the dots that are on the chart", () => {
        const render = (day: typeof rows) => text(renderToStaticMarkup(createElement(DayChart, { rows: day, onOpen: () => undefined, t })));
        expect(render(rows.slice(0, 2))).toMatch(/^wysoka pewność 60%/);
        expect(render(rows.slice(0, 4))).toMatch(/^wysoka pewność typ sporny 40%/);
        const saved = { pick: "HOME" as const, probabilities: [66, 20, 14] as Probabilities };
        expect(render([row({ id: "hit", score: "1-0", saved }), row({ id: "miss", score: "0-1", saved }), row()])).toMatch(/^trafiony nietrafiony jeszcze bez wyniku/);
    });

    it("filters by group", () => {
        const filtered = (filter: BoardFilter) => ids(rows.filter(item => matchesFilter(item, filter, ({ match: { id } }) => id === "late")));
        expect(filtered("all")).toHaveLength(5);
        expect(filtered("highConfidence")).toEqual(["late", "early"]);
        expect(filtered("contested")).toEqual(["split", "draw"]);
        expect(filtered("drawWatch")).toEqual(["draw"]);
        expect(filtered("favorites")).toEqual(["late"]);
        expect(filtered("finished")).toEqual(["done"]);
        expect(filtered("upcoming")).toEqual(["late", "early", "split", "draw"]);
    });
});

describe("accuracy so far", () => {
    it("matches a pick with its confidence range and skips empty ranges", () => {
        expect(similarPicks(66, buckets)?.label).toBe("60+");
        expect(similarPicks(60, buckets)?.label).toBe("60+");
        expect(similarPicks(57, buckets)).toBeNull();
        expect(similarPicks(28, buckets)?.label).toBe("<40");
        expect(buckets.map(bucket => bucketRange(bucket, t))).toEqual(["poniżej 40%", "55–60%", "60% i więcej"]);
    });

    it("formats percentages for the language", () => {
        expect(formatPercent(66.67, "pl")).toBe("66,7%");
        expect(formatPercent(66.67, "en")).toBe("66.7%");
        expect([66.67, 0, null, undefined].map(wholePercent)).toEqual(["67%", "0%", "–", "–"]);
        expect(countOf(7, 8, t)).toBe("7 z 8");
        expect(countOf(7, 8, getTranslations("en"))).toBe("7 of 8");
    });

    it("explains the pick next to the model table", () => {
        const html = text(renderToStaticMarkup(createElement(MatchDetails, { row: row(), buckets, href: "/match/1", t })));
        expect(html).toContain("1 · Wygrana gospodarzy. Zgodność modeli: 8 z 8. Podobnie pewne typy (60% i więcej) trafiały dotąd 32 z 48 razy.");
        expect(html).toContain("LightGBM Wygrana gospodarzy: 66% (typ) Remis: 20% Wygrana gości: 14%");
        expect(html).toContain("Otwórz mecz");
    });

    const trust = (props: Partial<Parameters<typeof TrustPanel>[0]>) => text(renderToStaticMarkup(createElement(TrustPanel, {
        buckets, day: { correct: 0, incorrect: 0, total: 0, accuracy_pct: 0 }, leftOut: 0, t, ...props,
    })));

    it("sums up all evaluated picks and hides a day without results", () => {
        const html = trust({});
        expect(html).toContain("45% trafionych dotąd: 59 z 130 typów");
        expect(html).toContain("60% i więcej 67% 32 z 48");
        expect(html).not.toContain("55–60%");
        expect(html).not.toContain("Ten dzień");
    });

    it("shows the result of the day and never 0% when nothing was evaluated", () => {
        expect(trust({ day: { correct: 8, incorrect: 6, total: 14, accuracy_pct: 57.1 }, leftOut: 2 })).toContain("Ten dzień: trafione 8 z 14 Mecze poza oceną: 2");
        expect(trust({ leftOut: 3 })).toContain("Ten dzień: Brak danych do oceny Mecze poza oceną: 3");
        expect(trust({ buckets: [] })).toBe("Nie ma jeszcze ocenionych typów.");
    });
});
