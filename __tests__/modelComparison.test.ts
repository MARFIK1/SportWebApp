import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import LanguageProvider from "@/app/components/common/LanguageProvider";
import ModelSection from "@/app/predictions/ModelSection";
import {
    bestModel, buildModelComparison, comparePicks, CONSENSUS, ENOUGH_MATCHES, homeShare, modelScore, weeklyShares,
} from "@/app/predictions/modelComparison";
import { weekStart } from "@/app/util/data/dateUtils";
import type { ModelComparisonRow, SettledPicks } from "@/app/util/data/predictionService";
import { getTranslations } from "@/app/util/i18n/translations";

jest.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }) }));

const SCORES = { HOME: "2-0", DRAW: "1-1", AWAY: "0-1" };
const game = (date: string, actual: SettledPicks["actual"], picks: Record<string, string>, home = "Arsenal"): SettledPicks =>
    ({ date, home, away: "Everton", score: SCORES[actual], actual, picks });
const repeat = (count: number, make: (index: number) => SettledPicks) => Array.from({ length: count }, (_, index) => make(index));
const archived = (model: string, liveAccuracy: number, brierScore: number): ModelComparisonRow => ({
    model, liveAccuracy, brierScore, liveMatches: 1726, testAccuracy: .49, testF1: 0, trainTime: 0, predictTime: 0, memory: 0, modelSize: 0,
});
const archive = [archived("KNN", .4623, .6449), archived("LightGBM", .5133, .6093)];

/** 60 matches in the first week and 60 in the second. LSTM starts in the second week. */
const games = [
    ...repeat(60, (index) => game("2026-12-02", index < 30 ? "HOME" : "DRAW", { [CONSENSUS]: "HOME", KNN: "DRAW", LightGBM: "HOME" })),
    ...repeat(60, (index) => game("2026-12-09", index < 45 ? "AWAY" : "HOME", { [CONSENSUS]: "AWAY", KNN: "AWAY", LightGBM: "HOME", LSTM: "AWAY" }, `Team ${index}`)),
];
const history = buildModelComparison(games, archive, "pl")!.history!;

function render(data: SettledPicks[], locale: "pl" | "en" = "pl", rows = archive) {
    const comparison = buildModelComparison(data, rows, locale)!;
    const section = createElement(ModelSection, comparison);
    return renderToStaticMarkup(createElement(LanguageProvider, { initial: locale } as Parameters<typeof LanguageProvider>[0], section))
        .replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
}

describe("model comparison data", () => {
    it("starts the week on Monday", () => {
        expect(["2026-12-07", "2026-12-13", "2026-12-14", "2027-01-01"].map(weekStart))
            .toEqual(["2026-12-07", "2026-12-07", "2026-12-14", "2026-12-28"]);
    });

    it("shows the archive until enough matches have saved picks of single models", () => {
        const sharedOnly = repeat(500, () => game("2026-12-02", "HOME", { [CONSENSUS]: "HOME" }));
        const almost = buildModelComparison([...sharedOnly, ...games.slice(0, ENOUGH_MATCHES - 1)], archive, "pl")!;
        expect(almost.recent).toBe(false);
        expect(Object.keys(almost.history!.picks)).toEqual([CONSENSUS]);
        expect(almost.history!.results).toHaveLength(500 + ENOUGH_MATCHES - 1);

        const enough = buildModelComparison([...sharedOnly, ...games.slice(0, ENOUGH_MATCHES)], archive, "pl")!;
        expect(enough.recent).toBe(true);
        expect(enough.history!.results).toHaveLength(ENOUGH_MATCHES);
    });

    it("has nothing to show without the archive and without enough saved picks", () => {
        expect(buildModelComparison(games.slice(0, 10), [], "pl")).toBeNull();
        expect(buildModelComparison([], archive, "pl")).toMatchObject({ recent: false, history: null });
    });

    it("counts every model only on the matches where it has a pick", () => {
        expect(modelScore(history, CONSENSUS)).toEqual({ correct: 75, total: 120 });
        expect(modelScore(history, "LightGBM")).toEqual({ correct: 45, total: 120 });
        expect(modelScore(history, "LSTM")).toEqual({ correct: 45, total: 60 });
        expect(homeShare(history)).toBe(45 / 120);
    });

    it("does not call a model with fewer matches the best one", () => {
        expect(bestModel(history)).toEqual({ name: "KNN", score: { correct: 75, total: 120 } });
    });

    it("compares two models match by match", () => {
        expect(comparePicks(history, CONSENSUS, "KNN")).toMatchObject({
            total: 120, a: 75, b: 75, differing: 60, onlyA: 30, onlyB: 30, neither: 0, examples: [59, 58, 57],
            byResult: [{ result: "1", total: 45, a: 30, b: 0 }, { result: "X", total: 30, a: 0, b: 30 }, { result: "2", total: 45, a: 45, b: 45 }],
        });
        expect(comparePicks(history, "LSTM", "LightGBM")).toMatchObject({ total: 60, a: 45, b: 15, differing: 60, examples: [119, 118, 117] });
        expect(history.examples[119]).toEqual({ home: "Team 59", away: "Everton", score: "2:0", day: "9 gru" });
        expect(history.examples[0]).toBeUndefined();
    });

    it("gives the accuracy week by week and leaves out a model without enough picks", () => {
        expect(weeklyShares(history)).toEqual([
            { label: "2–6 gru", matches: 60, home: .5, shares: { [CONSENSUS]: .5, KNN: .5, LightGBM: .5, LSTM: null } },
            { label: "9 gru", matches: 60, home: .25, shares: { [CONSENSUS]: .75, KNN: .75, LightGBM: .25, LSTM: .75 } },
        ]);
    });

    it("joins a small week with its neighbour", () => {
        const weeks = (...counts: number[]) => buildModelComparison(counts.flatMap((count, index) =>
            repeat(count, () => game(["2026-12-02", "2026-12-09", "2026-12-16"][index], "HOME", { [CONSENSUS]: "HOME" }))), archive, "en")!.history!.weeks
            .map(({ matches }) => matches);
        expect(weeks(60, 60, 49)).toEqual([60, 109]);
        expect(weeks(10, 60, 60)).toEqual([70, 60]);
        expect(weeks(50, 50, 50)).toEqual([50, 50, 50]);
    });
});

describe("model section", () => {
    it("shows the last weeks next to the archive", () => {
        const html = render(games);
        expect(html).toContain("Najczęściej trafia wspólny typ: 75 z 120 meczów.");
        expect(html).toContain("Z pojedynczych modeli najlepszy jest KNN, który trafił 75.");
        expect(html).toContain("120 meczów, 2–9 gru");
        expect(html).toContain("Mniej meczów mają: LSTM (60).");
        expect(html).toContain("Tydzień po tygodniu");
        expect(render(games, "en")).toContain("Right most often: shared pick, 75 of 120 matches.");
    });

    it("shows only the archive when no single-model picks are settled yet", () => {
        const html = render(games.map((row) => ({ ...row, picks: { [CONSENSUS]: row.picks[CONSENSUS] } })));
        expect(html).toContain("W archiwum najczęściej trafiał LightGBM: 886 z 1726 meczów.");
        expect(html).toContain("Gdy rozliczy się 100 takich meczów");
        expect(html).toContain("Wspólny typ trafił 75 z 120 meczów, czyli 62,5%. Kto zawsze stawiałby na gospodarza, trafiłby 37,5%.");
        expect(render([])).not.toContain("tydzień po tygodniu");
    });

    it("works without the archive and without any difference between two models", () => {
        const same = repeat(ENOUGH_MATCHES, () => game("2026-12-02", "HOME", { [CONSENSUS]: "HOME", KNN: "HOME" }));
        const html = render(same, "pl", []);
        expect(html).toContain("We wszystkich meczach wskazały to samo");
        expect(html).not.toContain("archiwum");
        expect(html).not.toContain("NaN");
    });

    it("describes every model in both languages", () => {
        const models = [CONSENSUS, "Logistic Regression", "Random Forest", "XGBoost", "LightGBM", "KNN", "MLP", "LSTM", "Ensemble", "Stacking"];
        for (const locale of ["pl", "en"] as const) for (const model of models) {
            const key = `models_about_${model.toLowerCase().replaceAll(" ", "_")}`;
            expect(getTranslations(locale)(key)).not.toBe(key);
        }
    });
});
