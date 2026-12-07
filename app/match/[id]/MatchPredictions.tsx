"use client";

import type { ReactNode } from "react";
import { useLanguage } from "@/app/components/common/LanguageProvider";
import { getProbabilityScale, OUTCOMES } from "@/app/util/predictions/confidence";
import { useMatchPredictionVariant } from "./MatchPredictionVariantProvider";
import MatchDisclosure from "./MatchDisclosure";

export default function MatchPredictions({ children }: { children?: ReactNode }) {
    const { t, locale } = useLanguage();
    const { bundle, activeVariant, availableVariants } = useMatchPredictionVariant();
    const models = bundle.models.filter(([, p]) => p?.prediction && OUTCOMES.includes(p.prediction));
    if (models.length < 2) return null;
    const fmt = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
    return <MatchDisclosure label={t("compare_result_models") + (availableVariants.length ? " · " + t(activeVariant) : "")}>
        <table className="mb-3 w-full table-fixed text-sm tabular-nums">
            <thead><tr className="border-b border-gray-300 dark:border-gray-700">
                <th scope="col" className="w-2/5 text-left">{t("model")}</th>
                {["1", "X", "2"].map(label => <th key={label} scope="col" className="text-right">{label}</th>)}
                <th scope="col" className="text-right">{t("prediction")}</th>
            </tr></thead>
            <tbody>{models.map(([name, pred]) => <tr key={name} className="border-b border-gray-200 dark:border-gray-800">
                <th scope="row" className="break-words py-2 text-left font-medium">{name}</th>
                {OUTCOMES.map(key => {
                    const p = pred.probabilities?.[key];
                    return <td key={key} className="text-right">{typeof p === "number" && Number.isFinite(p) ? fmt.format(p * getProbabilityScale(pred.probabilities)) + "%" : "–"}</td>;
                })}
                <td className="text-right">{pred.prediction === "HOME" ? "1" : pred.prediction === "AWAY" ? "2" : "X"}</td>
            </tr>)}</tbody>
        </table>
        {children}
    </MatchDisclosure>;
}
