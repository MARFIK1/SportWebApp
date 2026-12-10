import { renderToStaticMarkup } from "react-dom/server";
import MatchPeek from "@/app/components/home/MatchPeek";
import { getTranslations } from "@/app/util/i18n/translations";
import type { PredictionMatch, PrematchForecast } from "@/types/predictions";

jest.mock("@/app/components/home/MatchdayPreview.module.css", () => ({}));

const t = getTranslations("pl");
const record = (markets: Partial<PrematchForecast["markets"]>): PrematchForecast => ({
    variant: "without_odds", recorded_at: "2026-11-28T08:03:00Z", generated_at: "2026-11-28T08:00:00Z",
    kickoff_at: "2026-11-28T15:00:00Z",
    markets: { result: null, btts: null, total_goals: null, ...markets },
});
const result = { prediction: "HOME", probabilities_pct: { HOME: 49, DRAW: 28, AWAY: 23 } } as const;
const finished = (before_lineups: PrematchForecast) => ({
    home_team: "North Quay", away_team: "Millbrook", status: "finished", actual_score: "2-1",
    predictions: { consensus: { prediction: "HOME", avg_probabilities: { HOME: .49, DRAW: .28, AWAY: .23 } } },
    market_predictions: {
        btts: { consensus: { prediction: "YES", avg_probabilities: { YES: 61, NO: 39 } } },
        total_goals: { consensus: { prediction: 3.1 } },
    },
    prematch_forecasts: { before_lineups },
}) as unknown as PredictionMatch;
const rows = (html: string) => [...html.matchAll(/<tr>(.*?)<\/tr>/g)].slice(1)
    .map(([, row]) => row.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|"));
const render = (match: PredictionMatch) =>
    renderToStaticMarkup(MatchPeek({ match, kickoff: "16:00", statusLabel: null, href: null, locale: "pl-PL", t }));

describe("match peek", () => {
    it("settles only recorded markets and marks report picks in a partial record as unconfirmed", () => {
        const [result1x2, btts, goals] = rows(render(finished(record({ result }))));
        expect(result1x2).toContain(t("correct"));
        expect(btts).toContain(t("unconfirmed_forecast"));
        expect(btts).not.toContain(t("correct"));
        expect(btts).toContain("61%");
        expect(goals).toContain("3,1");
        expect(goals).toContain(t("unconfirmed_forecast"));
    });

    it("settles a full record without unconfirmed labels or repeated 1X2 chances", () => {
        const html = render(finished(record({
            result, btts: { prediction: "YES", probabilities_pct: { YES: 64 } }, total_goals: { prediction: 2.8, probabilities_pct: null },
        })));
        const [, btts, goals] = rows(html);
        expect(btts).toContain(t("correct"));
        expect(btts).toContain("64%");
        expect(goals).toContain("2,8");
        expect(html).not.toContain(t("unconfirmed_forecast"));
        expect(html).not.toContain("49%");
    });
});
