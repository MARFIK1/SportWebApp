"use client";

import { useLanguage } from "@/app/components/common/LanguageProvider";
import {
    buildMarketSettlements,
    type MarketSettlement as Settlement,
    type MarketSettlementKey,
} from "@/app/util/predictions/marketSettlement";
import { useMatchPredictionVariant } from "./MatchPredictionVariantProvider";

function marketLabel(key: MarketSettlementKey, t: (key: string) => string): string {
    if (key === "result") return "1X2";
    if (key === "btts") return t("btts_market");
    if (key === "over_1_5") return t("over_15");
    if (key === "over_2_5") return t("over_25");
    if (key === "corners_over_8_5") return t("corners_over_85");
    return t("cards_over_35");
}

function outcomeLabel(
    value: string | null,
    homeTeam: string,
    awayTeam: string,
    t: (key: string) => string,
): string {
    if (!value) return t("market_unavailable");
    if (value === "HOME") return homeTeam;
    if (value === "AWAY") return awayTeam;
    if (value === "DRAW") return t("draw");
    if (value === "YES") return t("yes");
    if (value === "NO") return t("no");
    if (value === "OVER") return t("over");
    if (value === "UNDER") return t("under");
    return value;
}

function actualLabel(
    settlement: Settlement,
    homeTeam: string,
    awayTeam: string,
    t: (key: string) => string,
): string {
    if (settlement.actualValue == null) return t("market_unavailable");
    if (settlement.key === "result" || settlement.key === "btts") {
        return outcomeLabel(String(settlement.actualValue), homeTeam, awayTeam, t);
    }
    if (settlement.key === "over_1_5" || settlement.key === "over_2_5") {
        return String(settlement.actualValue) + " " + t("goals_count");
    }
    if (settlement.key === "corners_over_8_5") {
        return String(settlement.actualValue) + " " + t("corners_count");
    }
    return String(settlement.actualValue) + " " + t("cards_count");
}

export default function MarketSettlement() {
    const { t } = useLanguage();
    const { match, bundle, activeVariant } = useMatchPredictionVariant();
    // Pre-kickoff records cover only 1X2, BTTS and total goals, so these markets come from the report and are never marked as hits.
    const settlements = buildMarketSettlements({
        match,
        consensus: bundle.consensus,
        marketPredictions: bundle.marketPredictions,
    }).filter(row => row.key !== "result" && row.key !== "btts" && row.status !== "unavailable");
    if (!settlements.length) return null;

    const cell = "py-1.5 pr-3";
    return <section className="mt-3 border-t border-gray-200 pt-2 dark:border-gray-700/80">
        <h3 className="text-xs font-semibold text-gray-600 dark:text-gray-400">
            {t("market_settlement")} · {t(activeVariant === "with_odds" ? "with_odds" : "without_odds")}
        </h3>
        <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">{t("market_settlement_report_hint")}</p>
        <table className="mt-1 w-full text-left text-sm">
            <thead className="text-xs text-gray-600 dark:text-gray-400">
                <tr><th className={`${cell} font-medium`}>{t("market")}</th><th className={`${cell} font-medium`}>{t("predicted")}</th>
                    <th className={`${cell} font-medium`}>{t("actual_value")}</th><th className="py-1.5 font-medium">{t("verdict")}</th></tr>
            </thead>
            <tbody className="divide-y divide-gray-200 dark:divide-gray-700/80">
                {settlements.map(settlement => <tr key={settlement.key}>
                    <th scope="row" className={`${cell} font-medium`}>{marketLabel(settlement.key, t)}</th>
                    <td className={`${cell} tabular-nums`}>
                        {outcomeLabel(settlement.prediction, match.home_team, match.away_team, t)}
                        {settlement.probability != null && <span className="text-gray-600 dark:text-gray-400"> · {settlement.probability.toFixed(0)}%</span>}
                    </td>
                    <td className={`${cell} tabular-nums`}>{actualLabel(settlement, match.home_team, match.away_team, t)}</td>
                    <td className="py-1.5 text-xs text-gray-600 dark:text-gray-400">{t("report_forecast_unconfirmed")}</td>
                </tr>)}
            </tbody>
        </table>
    </section>;
}
