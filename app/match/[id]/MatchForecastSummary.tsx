import type { PredictionMatch, PrematchForecast } from "@/types/predictions";
import { getTranslations, type Locale } from "@/app/util/i18n/translations";
import type { ScorePair } from "@/app/util/predictions/matchResult";
import { settlePrematchForecast, type SourcedSettlement } from "@/app/util/predictions/marketSettlement";
import { forecastRecords, reportMarkets, unconfirmedReportMarkets } from "./prematchSummary";
import PrematchForecastHistory from "./PrematchForecastHistory";

const outcomes = [
    ["HOME", "1", "home_win"], ["DRAW", "X", "draw"], ["AWAY", "2", "away_win"],
] as const;

const outcomeLabel = (value: string | number | null | undefined) => outcomes.find(([key]) => key === value)?.[2];
const quiet = "font-normal text-gray-600 dark:text-gray-400";
const verdict = (row: SourcedSettlement): [string, string] => {
    if (row.source === "report") return ["report_forecast_unconfirmed", quiet];
    if (row.status === "correct") return ["correct", "text-emerald-700 dark:text-emerald-400"];
    if (row.status === "incorrect") return ["incorrect", "text-red-700 dark:text-red-400"];
    return ["no_forecast", quiet];
};
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

function ForecastSettlement({ recorded, report, score90, t, format }: {
    recorded: PrematchForecast["markets"] | null; report: PrematchForecast["markets"] | null; score90: ScorePair;
    t: (key: string) => string; format: (n: number) => string;
}) {
    const settled = settlePrematchForecast(recorded, score90, report);
    const recordedGoals = recorded?.total_goals?.prediction;
    const reportGoals = finite(recordedGoals) ? null : report?.total_goals?.prediction;
    const label = (row: SourcedSettlement, value: string | null) => {
        if (!value) return "–";
        return row.key === "result" ? t(outcomeLabel(value) ?? value) : t(value === "YES" ? "yes" : value === "NO" ? "no" : value);
    };
    const rows = [["1X2", settled.result], [t("forecast_btts"), settled.btts]] as const;
    const cell = "py-2 pr-3";
    return <div className="mt-5">
        <h3 className="font-semibold">{t("forecast_settlement")}</h3>
        <table className="mt-2 w-full text-left text-sm">
            <thead className="text-gray-600 dark:text-gray-400">
                <tr><th className={cell}>{t("market")}</th><th className={cell}>{t("matchday_pick")}</th><th className={cell}>{t("result_90")}</th><th className="py-2">{t("verdict")}</th></tr>
            </thead>
            <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                {rows.map(([name, row]) => {
                    const [text, color] = verdict(row);
                    return <tr key={row.key}>
                        <th scope="row" className={`${cell} font-medium`}>{name}</th>
                        <td className={cell}>{label(row, row.prediction)}</td>
                        <td className={cell}>{label(row, row.actualOutcome)}</td>
                        <td className={`py-2 font-semibold ${color}`}>{t(text)}</td>
                    </tr>;
                })}
                <tr>
                    <th scope="row" className={`${cell} font-medium`}>{t("forecast_goals")}</th>
                    <td className={`${cell} tabular-nums`}>{finite(recordedGoals) ? format(recordedGoals) : finite(reportGoals) ? format(reportGoals) : "–"}</td>
                    <td className={`${cell} tabular-nums`}>{score90.home + score90.away}</td>
                    <td className={`py-2 ${quiet}`}>{finite(reportGoals) ? t("report_forecast_unconfirmed") : ""}</td>
                </tr>
            </tbody>
        </table>
    </div>;
}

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
    const pickLabel = outcomeLabel(markets?.result?.prediction);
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
                    {pickLabel && <p className={`mt-3 ${muted}`}>{t("matchday_pick")}: <strong>{t(pickLabel)}</strong></p>}
                </div>
                <div className="border-t border-gray-200 pt-3 dark:border-gray-700 md:border-l md:border-t-0 md:pl-6 md:pt-0">
                    <h3 className="font-semibold">{t("forecast_goal_markets")}</h3>
                    <dl className="mt-2 space-y-2 text-sm">
                        <div className="flex items-baseline justify-between gap-3"><dt>{t("forecast_btts")}</dt><dd className="text-lg font-semibold tabular-nums">{percent(btts)}</dd></div>
                        <div className="flex items-baseline justify-between gap-3"><dt>{t("forecast_goals")}</dt><dd className="text-lg font-semibold tabular-nums">{typeof goals === "number" && Number.isFinite(goals) ? number.format(goals) : "–"}</dd></div>
                    </dl>
                </div>
            </div>
        </>}
        {score90 && <ForecastSettlement recorded={latest?.record.markets ?? null} report={unconfirmedReportMarkets(match)}
            score90={score90} t={t} format={number.format} />}
        {records.length > 1 && <details className="mt-4">
            <summary className="cursor-pointer py-1 text-sm font-medium">{t("forecast_history")}</summary>
            <PrematchForecastHistory history={match?.prematch_forecasts} />
        </details>}
    </section>;
}
