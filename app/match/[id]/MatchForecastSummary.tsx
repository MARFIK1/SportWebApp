import type { PredictionMatch } from "@/types/predictions";
import { getTranslations, type Locale } from "@/app/util/i18n/translations";
import { type ScorePair, resultFromScorePair } from "@/app/util/predictions/matchResult";
import { forecastRecords, reportMarkets } from "./prematchSummary";
import PrematchForecastHistory from "./PrematchForecastHistory";

const outcomes = [
    ["HOME", "1", "home_win"], ["DRAW", "X", "draw"], ["AWAY", "2", "away_win"],
] as const;

export default function MatchForecastSummary({ match, status, score90, locale }: {
    match: PredictionMatch | null; status: string; score90: ScorePair | null; locale: Locale;
}) {
    const t = getTranslations(locale);
    const records = forecastRecords(match?.prematch_forecasts);
    const latest = records.at(-1);
    const markets = latest?.record.markets ?? reportMarkets(match, status);
    const stamp = latest?.record.generated_at ?? latest?.record.recorded_at;
    const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
    const time = new Intl.DateTimeFormat(locale, {
        day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Warsaw", timeZoneName: "short",
    });
    const percent = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 100 ? number.format(n) + "%" : "–";
    const btts = markets?.btts?.probabilities_pct?.YES;
    const goals = markets?.total_goals?.prediction;
    const result = resultFromScorePair(score90);
    const outcomeLabel = (value: string | number | null | undefined) => outcomes.find(([key]) => key === value)?.[2];
    const pickLabel = outcomeLabel(markets?.result?.prediction);
    const actualLabel = outcomeLabel(result);
    const muted = "text-sm text-gray-600 dark:text-gray-400";
    return <section aria-labelledby="main-forecast" className="border-b border-gray-200 py-5 dark:border-gray-700">
        <h2 id="main-forecast" className="text-xl font-semibold">{t("forecast_summary")}</h2>
        {!markets ? <p className={`mt-2 ${muted}`}>{t(status === "upcoming" ? "no_match_forecast" : "forecast_not_archived")}</p> : <>
            <p className={`mt-1 ${muted}`}>{latest && stamp ? <>
                {t("without_odds")} · {t(latest.stage === "confirmed_lineups" ? "forecast_after_lineups" : "forecast_before_lineups")} ·{" "}
                {t(latest.record.generated_at ? "forecast_generated" : "forecast_saved")} <time dateTime={stamp}>{time.format(new Date(stamp))}</time>
            </> : t("forecast_report_unknown")}</p>
            <div className="mt-4 grid gap-5 md:grid-cols-[3fr_2fr] md:gap-8">
                <div>
                    <h3 className="font-semibold">1X2</h3>
                    <dl className="mt-2 grid grid-cols-3 gap-3">
                        {outcomes.map(([key, symbol, label]) => {
                            const value = markets.result?.probabilities_pct?.[key];
                            const picked = markets.result?.prediction === key;
                            return <div key={key} className="min-w-0">
                                <dt className={muted}>{symbol} · {t(label)}</dt>
                                <dd className="mt-1 text-2xl font-semibold tabular-nums">{percent(value)}</dd>
                                {typeof value === "number" && value >= 0 && value <= 100 && <div aria-hidden="true" className="mt-2 h-1 bg-gray-200 dark:bg-gray-800">
                                    <div className={`h-full ${picked ? "bg-emerald-500" : "bg-gray-400"}`} style={{ width: value + "%" }} />
                                </div>}
                            </div>;
                        })}
                    </dl>
                    <div className={`mt-3 flex flex-wrap gap-x-4 ${muted}`}>
                        {pickLabel && <span>{t("matchday_pick")}: <strong>{t(pickLabel)}</strong></span>}
                        {actualLabel && <span>{t("result_90")}: <strong>{t(actualLabel)}</strong></span>}
                    </div>
                </div>
                <div className="border-t border-gray-200 pt-3 dark:border-gray-700 md:border-l md:border-t-0 md:pl-6 md:pt-0">
                    <h3 className="font-semibold">{t("forecast_goal_markets")}</h3>
                    <dl className="mt-2 space-y-2 text-sm">
                        <div className="flex items-baseline justify-between gap-3"><dt>{t("forecast_btts")}</dt><dd className="text-lg font-semibold tabular-nums">{percent(btts)}</dd></div>
                        <div className="flex items-baseline justify-between gap-3"><dt>{t("forecast_goals")}</dt><dd className="text-lg font-semibold tabular-nums">{typeof goals === "number" && Number.isFinite(goals) ? number.format(goals) : "–"}</dd></div>
                    </dl>
                    {score90 && <p className={`mt-3 ${muted}`}>{t("result_90")}: {t("forecast_btts")} · {t(score90.home > 0 && score90.away > 0 ? "yes" : "no")}; {t("forecast_goals")} · {score90.home + score90.away}</p>}
                </div>
            </div>
        </>}
        {records.length > 1 && <details className="mt-4">
            <summary className="cursor-pointer py-1 text-sm font-medium">{t("forecast_history")}</summary>
            <PrematchForecastHistory history={match?.prematch_forecasts} />
        </details>}
    </section>;
}
