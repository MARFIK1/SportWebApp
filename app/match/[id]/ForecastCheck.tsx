"use client";

import { useLanguage } from "@/app/components/common/LanguageProvider";
import { formatPercent } from "@/app/predictions/predictionBoard";
import { buildMarketSettlements, settlePrematchForecast } from "@/app/util/predictions/marketSettlement";
import type { ScorePair } from "@/app/util/predictions/matchResult";
import { marketGroups } from "./ForecastMarkets";
import { useMatchPredictionVariant } from "./MatchPredictionVariantProvider";
import { latestRecordMarkets, unconfirmedReportMarkets } from "./prematchSummary";
import s from "./Match.module.css";

type Verdict = "correct" | "incorrect" | "unjudged" | null;
interface CheckRow { key: string; label: string; before: string; after: string | null; verdict: Verdict }

export default function ForecastCheck({ homeTeam, awayTeam, score90, after90 }: {
    homeTeam: string; awayTeam: string; score90: ScorePair | null; after90: boolean;
}) {
    const { t, locale } = useLanguage();
    const { match, bundle, withOdds } = useMatchPredictionVariant();
    const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
    const percent = (value: number | null) => value === null ? "–" : formatPercent(value, locale);
    const team = (outcome: string) => outcome === "HOME" ? homeTeam : outcome === "AWAY" ? awayTeam : t("match_side_draw");

    // Only the result, both teams to score and the number of goals are saved before kickoff, and only without odds.
    const recorded = withOdds ? null : latestRecordMarkets(match);
    const report = withOdds ? {
        result: bundle.consensus?.prediction ? { prediction: bundle.consensus.prediction, probabilities_pct: bundle.consensus.avg_probabilities } : null,
        btts: bundle.marketPredictions?.btts?.consensus.prediction != null
            ? { prediction: bundle.marketPredictions.btts.consensus.prediction, probabilities_pct: bundle.marketPredictions.btts.consensus.avg_probabilities } : null,
        total_goals: null,
    } : unconfirmedReportMarkets(match);
    const settled = settlePrematchForecast(recorded, score90, report);
    const settlements = buildMarketSettlements({ match, consensus: bundle.consensus, marketPredictions: bundle.marketPredictions });
    const verdictOf = ({ source, status }: typeof settled.result): Verdict =>
        source !== "prematch_record" ? "unjudged" : status === "unavailable" ? null : status;

    const rows: CheckRow[] = [];
    if (settled.result.prediction) rows.push({
        key: "result", label: t(after90 ? "match_check_result_90" : "match_check_result"),
        before: `${team(settled.result.prediction)}, ${percent(settled.result.probability)}`,
        after: settled.result.actualOutcome && team(settled.result.actualOutcome),
        verdict: verdictOf(settled.result),
    });
    if (settled.btts.prediction) rows.push({
        key: "btts", label: t("match_check_btts"),
        before: `${t(settled.btts.prediction === "YES" ? "match_yes" : "match_no")}, ${percent(settled.btts.probability)}`,
        after: settled.btts.actualOutcome && t(settled.btts.actualOutcome === "YES" ? "match_yes" : "match_no"),
        verdict: verdictOf(settled.btts),
    });
    const goals = score90 ? score90.home + score90.away : null;
    const actual = { total_goals: goals, total_corners: match.actual_corners, total_cards: settlements.find(({ key }) => key === "cards_over_3_5")?.actualValue ?? null };
    for (const { key, title, unit, expected, lines } of marketGroups(bundle.marketPredictions)) {
        const savedGoals = key === "total_goals" ? recorded?.total_goals?.prediction : null;
        const before = typeof savedGoals === "number" ? savedGoals : expected;
        const value = actual[key];
        const after = typeof value === "number" && Number.isFinite(value) ? value : null;
        if (before !== null) rows.push({
            key, label: t(`${title}_count`), before: number.format(before), after: after === null ? null : number.format(after), verdict: null,
        });
        for (const { key: name, line, chance } of lines) rows.push({
            key: name, label: t(unit).replace("{line}", number.format(line)), before: percent(chance),
            after: after === null ? null : t(after > line ? "match_yes" : "match_no"), verdict: after === null ? null : "unjudged",
        });
    }
    if (!rows.length) return <p className={s.note}>{t("match_no_check")}</p>;

    const verdicts = { correct: "match_hit", incorrect: "match_miss", unjudged: "match_unjudged" };
    return <>
        <table className={s.check}>
            <thead><tr>
                <th scope="col">{t("match_forecast")}</th><th scope="col">{t("match_before")}</th>
                <th scope="col">{t("match_after")}</th><th scope="col">{t("verdict")}</th>
            </tr></thead>
            <tbody>{rows.map(({ key, label, before, after, verdict }) => <tr key={key}>
                <th scope="row">{label}</th>
                <td>{before}</td>
                <td data-missing={after === null || undefined}>{after ?? t("match_missing")}</td>
                <td data-verdict={verdict ?? undefined}>{verdict ? t(verdicts[verdict]) : "–"}</td>
            </tr>)}</tbody>
        </table>
        {rows.some(({ verdict }) => verdict === "unjudged") && <p className={s.note}>{t(withOdds ? "match_odds_unjudged" : "match_unjudged_note")}</p>}
    </>;
}
