"use client";

import { useLanguage } from "@/app/components/common/LanguageProvider";
import type { AnalysisMatch } from "@/types/predictions";
import MatchDisclosure from "./MatchDisclosure";

interface PreMatchAnalysisProps {
    analysis: AnalysisMatch;
}

function FormSequence({ value }: { value: string }) {
    return (
        <div className="flex shrink-0 gap-1">
            {value.split("").map((result, index) => (
                <span
                    key={`${result}-${index}`}
                    className={`flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold ${
                        result === "W" ? "bg-emerald-600" : result === "D" ? "bg-gray-600" : "bg-red-600"
                    }`}
                >
                    {result}
                </span>
            ))}
        </div>
    );
}

export default function PreMatchAnalysis({ analysis }: PreMatchAnalysisProps) {
    const { t } = useLanguage();
    const corners = analysis.corners?.home.n > 0 && analysis.corners?.away.n > 0 && Number.isFinite(analysis.corners.expected_total);
    const cards = analysis.cards?.home.n > 0 && analysis.cards?.away.n > 0 && Number.isFinite(analysis.cards.expected_total);
    const xg = analysis.data_quality?.goals_source === "xg" && Number.isFinite(analysis.goals.expected_goals_home) && Number.isFinite(analysis.goals.expected_goals_away);
    if (!corners && !cards && !xg && !analysis.form?.home && !analysis.form?.away) return null;

    return (
        <MatchDisclosure label={t("pre_match_analysis")}>
            <div className="space-y-3 text-sm">
                {xg && (
                    <div className="flex justify-between gap-3">
                        <span>{t("expected_goals")} · {t("home_short")} / {t("away_short")}</span>
                        <span className="font-semibold tabular-nums">{analysis.goals.expected_goals_home.toFixed(2)} / {analysis.goals.expected_goals_away.toFixed(2)}</span>
                    </div>
                )}
                {corners && (
                    <div className="flex justify-between gap-3">
                        <span className="min-w-0 text-gray-500 dark:text-gray-400">{t("expected_corners")}</span>
                        <span className="shrink-0 font-semibold text-gray-900 dark:text-white">{analysis.corners.expected_total.toFixed(1)}</span>
                    </div>
                )}
                {cards && (
                    <div className="flex justify-between gap-3">
                        <span className="min-w-0 text-gray-500 dark:text-gray-400">{t("expected_cards")}</span>
                        <span className="shrink-0 font-semibold text-gray-900 dark:text-white">{analysis.cards.expected_total.toFixed(1)}</span>
                    </div>
                )}
                {analysis.form?.home && (
                    <div className="flex items-start justify-between gap-3">
                        <span className="min-w-0 text-gray-500 dark:text-gray-400">{t("home_form")}</span>
                        <FormSequence value={analysis.form.home} />
                    </div>
                )}
                {analysis.form?.away && (
                    <div className="flex items-start justify-between gap-3">
                        <span className="min-w-0 text-gray-500 dark:text-gray-400">{t("away_form")}</span>
                        <FormSequence value={analysis.form.away} />
                    </div>
                )}
            </div>
        </MatchDisclosure>
    );
}
