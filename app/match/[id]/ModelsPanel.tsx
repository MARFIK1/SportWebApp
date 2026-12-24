"use client";

import type { ReactNode } from "react";
import { useLanguage } from "@/app/components/common/LanguageProvider";
import { getProbabilityScale, OUTCOMES } from "@/app/util/predictions/confidence";
import { settleSavedResultPicks } from "@/app/util/predictions/marketSettlement";
import type { ScorePair } from "@/app/util/predictions/matchResult";
import type { MatchResult } from "@/types/predictions";
import { useMatchPredictionVariant } from "./MatchPredictionVariantProvider";
import { forecastRecords } from "./prematchSummary";
import { buildStageForecast, modelsWithPick, picksByRule } from "./stageForecast";
import s from "./Match.module.css";

const SYMBOLS: Record<MatchResult, string> = { HOME: "1", DRAW: "X", AWAY: "2" };
const VOTES: Record<MatchResult, string> = { HOME: "match_votes_home", DRAW: "match_votes_draw", AWAY: "match_votes_away" };

export default function ModelsPanel({ status, score90, history }: { status: string; score90: ScorePair | null; history?: ReactNode }) {
    const { t, locale } = useLanguage();
    const { match, bundle, withOdds } = useMatchPredictionVariant();
    const models = modelsWithPick(bundle.models);
    if (!models.length) return <><p className={s.note}>{t("match_no_models")}</p>{history}</>;

    const forecast = buildStageForecast({
        match, consensus: bundle.consensus, models: bundle.models, withOdds, upcoming: status === "upcoming", score90,
    });
    const number = new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    const count = (outcome: MatchResult) => models.filter(([, { prediction }]) => prediction === outcome).length;
    const agreed = OUTCOMES.some(outcome => count(outcome) === models.length);
    const saved = withOdds || !score90 ? {} : settleSavedResultPicks(match);
    // A single model is evaluated only when the pick saved before kickoff is the one shown.
    const verdict = (name: string, prediction: MatchResult | null) => saved[name]?.prediction === prediction ? saved[name] : undefined;
    const judged = models.some(([name, { prediction }]) => verdict(name, prediction));
    const record = withOdds ? undefined : forecastRecords(match).at(-1);
    const stamp = record?.record.generated_at ?? record?.record.recorded_at;
    const time = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Warsaw" });
    return <>
        <div className={s.modelsLayout}>
            <table className={s.models}>
                <thead><tr>
                    <th scope="col">{t("model")}</th>
                    {OUTCOMES.map(outcome => <th key={outcome} scope="col">{SYMBOLS[outcome]}</th>)}
                    <th scope="col">{t("match_model_pick")}</th>
                    {judged && <th scope="col">{t("verdict")}</th>}
                </tr></thead>
                <tbody>{models.map(([name, { prediction, probabilities }]) => {
                    const scale = getProbabilityScale(probabilities);
                    const result = verdict(name, prediction);
                    return <tr key={name}>
                        <th scope="row">{name}</th>
                        {OUTCOMES.map(outcome => {
                            const value = probabilities?.[outcome];
                            return <td key={outcome} data-picked={outcome === prediction || undefined}>
                                {typeof value === "number" && Number.isFinite(value) ? number.format(value * scale) : "–"}
                            </td>;
                        })}
                        <td data-picked>{SYMBOLS[prediction!]}</td>
                        {judged && <td data-verdict={result ? (result.correct ? "correct" : "incorrect") : undefined}>
                            {result ? t(result.correct ? "match_model_hit" : "match_model_miss") : "–"}
                        </td>}
                    </tr>;
                })}</tbody>
            </table>
            <div>
                <h2>{t(agreed ? "match_models_agree" : "match_models_split")}</h2>
                {!agreed && <p>{OUTCOMES.filter(count).map(outcome => t(VOTES[outcome]).replace("{count}", String(count(outcome)))).join(", ")}.</p>}
                {picksByRule(models) && <p>{t("match_model_rule")}</p>}
                {forecast && forecast.models.length === 0 && <p>{t("match_models_other_version")}</p>}
                {score90 && !withOdds && !judged && <p>{t("board_models_unsaved")}</p>}
                <p className={s.note}>
                    {record && stamp
                        ? t(record.stage === "confirmed_lineups" ? "match_made_after_lineups" : "match_made_before_lineups").replace("{time}", time.format(new Date(stamp)))
                        : withOdds ? null : t("forecast_report_unknown")}
                </p>
            </div>
        </div>
        {history}
    </>;
}
