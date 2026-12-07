import { renderToStaticMarkup } from "react-dom/server";
import ConsensusSummary from "@/app/predictions/ConsensusSummary";
import { getTranslations } from "@/app/util/i18n/translations";
import type { ConsensusPrediction } from "@/types/predictions";

const t = getTranslations("pl");
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

describe("predictions list consensus summary", () => {
    it("shows the 1X2 pick and probabilities when a forecast exists", () => {
        const consensus = {
            prediction: "HOME", agreement: "1/1", agreement_pct: 100,
            votes: { HOME: 1, DRAW: 0, AWAY: 0 }, avg_probabilities: { HOME: 42, DRAW: 32, AWAY: 26 }, correct: false,
        } as ConsensusPrediction;
        expect(text(renderToStaticMarkup(ConsensusSummary({ consensus, drawWatch: null, t })))).toBe("HOME 1/1 H:42% D:32% A:26%");
    });

    it("shows no forecast instead of empty percentages", () => {
        const empty = { prediction: null, agreement: null, avg_probabilities: {} } as unknown as ConsensusPrediction;
        for (const consensus of [empty, undefined]) {
            const html = renderToStaticMarkup(ConsensusSummary({ consensus, drawWatch: null, t }));
            expect(text(html)).toBe("Brak prognozy");
            expect(html).not.toContain("%");
        }
    });
});
