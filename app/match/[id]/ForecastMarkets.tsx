"use client";

import { useLanguage } from "@/app/components/common/LanguageProvider";
import { formatPercent } from "@/app/predictions/predictionBoard";
import { selectedProbability } from "@/app/util/predictions/marketSettlement";
import type { MarketPrediction, PredictionMatch } from "@/types/predictions";
import { useMatchPredictionVariant } from "./MatchPredictionVariantProvider";
import s from "./Match.module.css";

type Markets = PredictionMatch["market_predictions"];

const GROUPS = [
    { key: "total_goals", title: "match_goals", unit: "match_unit_goals", lines: [["over_1_5", 1.5], ["over_2_5", 2.5]] },
    { key: "total_corners", title: "match_corners", unit: "match_unit_corners", lines: [["corners_over_8_5", 8.5], ["corners_over_10_5", 10.5]] },
    { key: "total_cards", title: "match_cards", unit: "match_unit_cards", lines: [["cards_over_3_5", 3.5], ["cards_over_4_5", 4.5]] },
] as const;

export function expectedNumber(market: MarketPrediction | undefined): number | null {
    const value = market?.consensus?.prediction;
    return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

/** The chance of "more than the line" or "yes", also when the pick is the opposite. */
export function marketChance(market: MarketPrediction | undefined, outcome: "OVER" | "YES"): number | null {
    if (market?.consensus?.prediction == null) return null;
    const probabilities = market.consensus.avg_probabilities;
    const direct = selectedProbability(outcome, probabilities);
    const opposite = direct === null ? selectedProbability(outcome === "OVER" ? "UNDER" : "NO", probabilities) : null;
    const chance = direct ?? (opposite === null ? null : 100 - opposite);
    return chance !== null && chance >= 0 && chance <= 100 ? chance : null;
}

export function marketGroups(markets: Markets) {
    return GROUPS.map(({ key, title, unit, lines }) => ({
        key, title, unit,
        expected: expectedNumber(markets?.[key]),
        lines: lines.flatMap(([name, line]) => {
            const chance = marketChance(markets?.[name], "OVER");
            return chance === null ? [] : [{ key: name, line, chance }];
        }),
        btts: key === "total_goals" ? marketChance(markets?.btts, "YES") : null,
    })).filter(group => group.expected !== null || group.lines.length > 0 || group.btts !== null);
}

export default function ForecastMarkets() {
    const { t, locale } = useLanguage();
    const { bundle } = useMatchPredictionVariant();
    const groups = marketGroups(bundle.marketPredictions);
    if (!groups.length) return <p className={s.note}>{t("match_no_markets")}</p>;

    const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
    const row = (key: string, label: string, chance: number) => <li key={key}>
        <span>{label}</span>
        <i aria-hidden="true"><span style={{ width: `${chance}%` }} /></i>
        <b>{formatPercent(chance, locale)}</b>
    </li>;
    return <div className={s.markets}>{groups.map(({ key, title, unit, expected, lines, btts }) => <section key={key}>
        <h2>{t(title)}</h2>
        {expected !== null && <p><b>{number.format(expected)}</b> {t("match_expected")}</p>}
        <ul>
            {btts !== null && row("btts", t("match_btts"), btts)}
            {lines.map(({ key: name, line, chance }) => row(name, t(unit).replace("{line}", number.format(line)), chance))}
        </ul>
    </section>)}</div>;
}
