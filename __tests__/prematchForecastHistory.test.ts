import { renderToStaticMarkup } from "react-dom/server";
import PrematchForecastHistory from "@/app/match/[id]/PrematchForecastHistory";
import type { PrematchForecast } from "@/types/predictions";

jest.mock("@/app/util/i18n/getLocale", () => ({ getServerLocale: async () => "en" }));

describe("archived match forecasts", () => {
    it("does not invent a history for old reports", async () => {
        expect(await PrematchForecastHistory({ match: undefined })).toBeNull();
    });

    it("shows a real zero but no inferred percentage or morning record", async () => {
        const record: PrematchForecast = {
            recorded_at: "2026-11-28T14:05:02Z", variant: "without_odds",
            markets: { result: null, btts: null, total_goals: { prediction: 0, probabilities_pct: null } },
        };
        const markup = renderToStaticMarkup(await PrematchForecastHistory({ match: { start_timestamp: 1795878000, prematch_forecasts: { confirmed_lineups: record } } }));
        expect(markup).toContain("After lineups");
        expect(markup).not.toContain("Before lineups");
        expect(markup).not.toContain("0%");
        expect(markup).toContain(">0</td>");
    });
});
