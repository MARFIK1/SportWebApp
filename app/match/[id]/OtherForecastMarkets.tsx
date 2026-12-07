"use client";

import { useLanguage } from "@/app/components/common/LanguageProvider";
import { useMatchPredictionVariant } from "./MatchPredictionVariantProvider";
import MatchDisclosure from "./MatchDisclosure";
import { selectedProbability } from "@/app/util/predictions/marketSettlement";

const markets = [
    ["over_1_5", "forecast_goals", 1.5], ["over_2_5", "forecast_goals", 2.5],
    ["corners_over_8_5", "total_corner_count", 8.5], ["corners_over_10_5", "total_corner_count", 10.5],
    ["cards_over_3_5", "total_cards_market", 3.5], ["cards_over_4_5", "total_cards_market", 4.5],
    ["total_corners", "total_corner_count", null], ["total_cards", "total_cards_market", null],
] as const;

export default function OtherForecastMarkets() {
    const { t, locale } = useLanguage();
    const { bundle, availableVariants, activeVariant, canSwitchVariants, setActiveVariant } = useMatchPredictionVariant();
    const fmt = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
    const rows = markets.flatMap(([key, label, line]) => {
        const market = bundle.marketPredictions?.[key]?.consensus;
        const pick = market?.prediction;
        if (line === null) return typeof pick === "number" && Number.isFinite(pick) && pick >= 0 ? [[key, t(label), fmt.format(pick)]] : [];
        if (pick !== "OVER" && pick !== "UNDER") return [];
        const p = selectedProbability(pick, market?.avg_probabilities);
        const suffix = p !== null && p >= 0 && p <= 100 ? ` · ${fmt.format(p)}%` : "";
        return [[key, `${t(label)} · ${fmt.format(line)}`, t(pick.toLowerCase()) + suffix]];
    });
    return <>
        {canSwitchVariants && <MatchDisclosure label={t("prediction_variant")}>
            <select className="rounded border border-gray-400 bg-white p-2 text-sm dark:bg-gray-900"
                aria-label={t("prediction_variant")} value={activeVariant}
                onChange={e => setActiveVariant(e.target.value === "with_odds" ? "with_odds" : "without_odds")}>
                {availableVariants.map(v => <option key={v} value={v}>{t(v)}</option>)}
            </select>
        </MatchDisclosure>}
        {activeVariant === "with_odds" && bundle.consensus?.prediction && <MatchDisclosure label={`1X2 · ${t("with_odds")}`}>
            <dl className="grid grid-cols-3 gap-3 text-sm tabular-nums">
                {(["HOME", "DRAW", "AWAY"] as const).map((outcome, i) => {
                    const value = selectedProbability(outcome, bundle.consensus?.avg_probabilities);
                    return <div key={outcome}><dt>{["1", "X", "2"][i]}</dt><dd>{typeof value === "number" && Number.isFinite(value) ? fmt.format(value) + "%" : "–"}</dd></div>;
                })}
            </dl>
        </MatchDisclosure>}
        {rows.length > 0 && <MatchDisclosure label={t("more_markets") + (availableVariants.length ? " · " + t(activeVariant) : "")}>
            <dl className="divide-y divide-gray-200 text-sm dark:divide-gray-800">
                {rows.map(([key, label, value]) => <div key={key} className="flex items-baseline justify-between gap-3 py-2">
                    <dt>{label}</dt><dd className="font-semibold tabular-nums">{value}</dd>
                </div>)}
            </dl>
        </MatchDisclosure>}
    </>;
}
