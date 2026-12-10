import type { ReactNode } from "react";
import type { PredictionMatch, PrematchForecast } from "@/types/predictions";
import { getTranslations, type Locale } from "@/app/util/i18n/translations";
import type { ScorePair } from "@/app/util/predictions/matchResult";
import { settlePrematchForecast, type SourcedSettlement } from "@/app/util/predictions/marketSettlement";
import { forecastRecords, reportMarkets, unconfirmedReportMarkets } from "./prematchSummary";

type Markets = PrematchForecast["markets"];

const outcomes = [
    ["HOME", "1", "home_win"], ["DRAW", "X", "draw"], ["AWAY", "2", "away_win"],
] as const;

const outcomeLabel = (value: string | number | null | undefined) => outcomes.find(([key]) => key === value)?.[2];
const muted = "text-gray-600 dark:text-gray-400";
const verdict = (row: SourcedSettlement): [string, string] => {
    if (row.source === "report") return ["report_forecast_unconfirmed", `font-normal ${muted}`];
    if (row.status === "correct") return ["correct", "font-semibold text-emerald-700 dark:text-emerald-400"];
    if (row.status === "incorrect") return ["incorrect", "font-semibold text-red-700 dark:text-red-400"];
    return ["no_forecast", `font-normal ${muted}`];
};
const outcome90 = (score: ScorePair) => score.home > score.away ? "HOME" : score.home < score.away ? "AWAY" : "DRAW";
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isPercent = (value: unknown): value is number => finite(value) && value >= 0 && value <= 100;

function bttsPickProbability(markets: Markets | null, pick: string | null): number | null {
    const probs = markets?.btts?.probabilities_pct;
    if (!probs || (pick !== "YES" && pick !== "NO")) return null;
    const direct = probs[pick];
    if (isPercent(direct)) return direct;
    const other = probs[pick === "YES" ? "NO" : "YES"];
    return isPercent(other) ? 100 - other : null;
}

export function ForecastCard({ title, meta, children }: { title: string; meta?: ReactNode; children: ReactNode }) {
    return <section aria-label={title} className="mt-3 overflow-hidden rounded-md border border-gray-200 bg-white dark:border-gray-700/80 dark:bg-gray-900/60">
        <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700/80 dark:bg-white/[.04]">
            <h2 className="text-sm font-bold">{title}</h2>
            {meta && <p className={`text-xs ${muted}`}>{meta}</p>}
        </header>
        <div className="px-3 py-3">{children}</div>
    </section>;
}

function OutcomeCells({ markets, actual, percent, t }: {
    markets: Markets; actual: string | null; percent: (n: unknown) => string; t: (key: string) => string;
}) {
    return <dl className="grid grid-cols-3 gap-1.5">
        {outcomes.map(([key, symbol, label]) => {
            const picked = markets.result?.prediction === key;
            const happened = actual === key;
            return <div key={key} data-picked={picked} data-actual={happened}
                className={`min-w-0 rounded px-2 py-1.5 text-center ${picked ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300" : ""} ${happened ? "ring-2 ring-inset ring-gray-800 dark:ring-gray-200" : ""}`}>
                <dt className={`text-xs ${picked ? "" : muted}`}>{symbol}<span className="hidden sm:inline"> · {t(label)}</span></dt>
                <dd className={`text-lg tabular-nums ${picked ? "font-bold" : "font-semibold"}`}>{percent(markets.result?.probabilities_pct?.[key])}</dd>
                {happened && <dd className="text-[11px] font-semibold">{t("actual_result")}</dd>}
            </div>;
        })}
    </dl>;
}

function ForecastSettlement({ recorded, report, score90, t, format, percent }: {
    recorded: Markets | null; report: Markets | null; score90: ScorePair;
    t: (key: string) => string; format: (n: number) => string; percent: (n: unknown) => string;
}) {
    const settled = settlePrematchForecast(recorded, score90, report);
    const recordedGoals = recorded?.total_goals?.prediction;
    const reportGoals = finite(recordedGoals) ? null : report?.total_goals?.prediction;
    const label = (row: SourcedSettlement, value: string | null) => {
        if (!value) return "–";
        return row.key === "result" ? t(outcomeLabel(value) ?? value) : t(value === "YES" ? "yes" : value === "NO" ? "no" : value);
    };
    const bttsProbability = bttsPickProbability(settled.btts.source === "report" ? report : recorded, settled.btts.prediction);
    const rows = [["1X2", settled.result, null], [t("forecast_btts"), settled.btts, bttsProbability]] as const;
    const cell = "py-1.5 pr-3";
    return <div className="mt-3">
        <h3 className="sr-only">{t("forecast_settlement")}</h3>
        <table className="w-full text-left text-sm">
            <thead className={`text-xs ${muted}`}>
                <tr><th className={`${cell} font-medium`}>{t("market")}</th><th className={`${cell} font-medium`}>{t("matchday_pick")}</th><th className={`${cell} font-medium`}><span aria-hidden="true" className="sm:hidden">90&apos;</span><span className="max-sm:sr-only">{t("result_90")}</span></th><th className="py-1.5 font-medium">{t("verdict")}</th></tr>
            </thead>
            <tbody className="divide-y divide-gray-200 dark:divide-gray-700/80">
                {rows.map(([name, row, probability]) => {
                    const [text, color] = verdict(row);
                    return <tr key={row.key}>
                        <th scope="row" className={`${cell} font-medium`}>{name}</th>
                        <td className={`${cell} tabular-nums`}>{label(row, row.prediction)}{probability !== null && <span className={muted}> · {percent(probability)}</span>}</td>
                        <td className={cell}>{label(row, row.actualOutcome)}</td>
                        <td className={`py-1.5 ${color}`}>{t(text)}</td>
                    </tr>;
                })}
                <tr>
                    <th scope="row" className={`${cell} font-medium`}>{t("forecast_goals")}</th>
                    <td className={`${cell} tabular-nums`}>{finite(recordedGoals) ? format(recordedGoals) : finite(reportGoals) ? format(reportGoals) : "–"}</td>
                    <td className={`${cell} tabular-nums`}>{score90.home + score90.away}</td>
                    <td className={`py-1.5 font-normal ${muted}`}>{finite(reportGoals) ? t("report_forecast_unconfirmed") : ""}</td>
                </tr>
            </tbody>
        </table>
    </div>;
}

export default function MatchForecastSummary({ match, status, score90, locale, children }: {
    match: PredictionMatch | null; status: string; score90: ScorePair | null; locale: Locale; children?: ReactNode;
}) {
    const t = getTranslations(locale);
    const records = forecastRecords(match?.prematch_forecasts);
    const latest = records.at(-1);
    const markets = latest?.record.markets ?? reportMarkets(match, status);
    const report = unconfirmedReportMarkets(match);
    const stamp = latest?.record.generated_at ?? latest?.record.recorded_at;
    const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
    const time = new Intl.DateTimeFormat(locale, {
        day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Warsaw", timeZoneName: "short",
    });
    const percent = (n: unknown) => isPercent(n) ? number.format(n) + "%" : "–";
    const meta = latest && stamp ? <>
        {t("without_odds")} · {t(latest.stage === "confirmed_lineups" ? "forecast_after_lineups" : "forecast_before_lineups")} ·{" "}
        {t(latest.record.generated_at ? "forecast_generated" : "forecast_saved")} <time dateTime={stamp}>{time.format(new Date(stamp))}</time>
    </> : markets ? t("forecast_report_unknown") : null;

    if (!markets && !(score90 && report)) {
        return <ForecastCard title={t("forecast_summary")}>
            <p className={`text-sm ${muted}`}>{t(score90 || status === "upcoming" ? "no_match_forecast" : "forecast_not_archived")}</p>
            {children}
        </ForecastCard>;
    }

    const btts = markets?.btts?.probabilities_pct?.YES;
    const goals = markets?.total_goals?.prediction;
    return <ForecastCard title={t("forecast_summary")} meta={meta}>
        {!markets && <p className={`text-sm ${muted}`}>{t("forecast_not_archived")}</p>}
        {markets && <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_200px] sm:items-center sm:gap-6">
            {markets.result ? <OutcomeCells markets={markets} actual={score90 ? outcome90(score90) : null} percent={percent} t={t} /> :
                <p className={`text-sm ${muted}`}>1X2 · {t("no_forecast")}</p>}
            {!score90 && <dl className="divide-y divide-gray-200 text-sm dark:divide-gray-700/80">
                <div className="flex items-baseline justify-between gap-3 py-1"><dt>{t("forecast_btts")}</dt><dd className="font-semibold tabular-nums">{percent(btts)}</dd></div>
                <div className="flex items-baseline justify-between gap-3 py-1"><dt>{t("forecast_goals")}</dt><dd className="font-semibold tabular-nums">{finite(goals) ? number.format(goals) : "–"}</dd></div>
            </dl>}
        </div>}
        {score90 && <ForecastSettlement recorded={latest?.record.markets ?? null} report={report}
            score90={score90} t={t} format={number.format} percent={percent} />}
        {children}
    </ForecastCard>;
}
