import type { PredictionMatch } from "@/types/predictions";
import { getServerLocale } from "@/app/util/i18n/getLocale";
import { getTranslations } from "@/app/util/i18n/translations";
import { forecastRecords } from "./prematchSummary";

export default async function PrematchForecastHistory({ history }: { history: PredictionMatch["prematch_forecasts"] }) {
    const records = forecastRecords(history);
    if (!records.length) return null;
    const locale = await getServerLocale();
    const t = getTranslations(locale);
    const numbers = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
    const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Warsaw", timeZoneName: "short" });
    const format = (n: unknown, suffix = "") => typeof n === "number" && Number.isFinite(n) ? numbers.format(n) + suffix : "–";
    const rows = [
        ["1 / X / 2 (%)", ...records.map(({ record }) => ["HOME", "DRAW", "AWAY"].map(key => format(record.markets.result?.probabilities_pct?.[key])).join(" / "))],
        [t("forecast_btts"), ...records.map(({ record }) => format(record.markets.btts?.probabilities_pct?.YES, "%"))],
        [t("forecast_goals"), ...records.map(({ record }) => format(record.markets.total_goals?.prediction))],
    ];
    return (
        <table className="my-6 w-full max-w-3xl table-fixed text-left text-sm tabular-nums">
            <caption className="pb-3 text-left text-base font-bold">{t("archived_forecasts")}</caption>
            <thead>
                <tr className="border-b border-gray-200 dark:border-gray-700">
                    <th scope="col" className="py-2">{t("market")}</th>
                    {records.map(({ stage, record }) => (
                        <th key={stage} scope="col" className="px-1 py-2 align-top">
                            {t(stage === "before_lineups" ? "forecast_before_lineups" : "forecast_after_lineups")}
                            <time dateTime={record.generated_at ?? record.recorded_at} className="block text-xs font-normal text-gray-500 dark:text-gray-400">
                                {t(record.generated_at ? "forecast_generated" : "forecast_saved")} {time.format(new Date(record.generated_at ?? record.recorded_at))}
                            </time>
                        </th>
                    ))}
                </tr>
            </thead>
            <tbody>{rows.map(([label, ...values]) => (
                <tr key={label} className="border-b border-gray-200 dark:border-gray-700">
                    <th scope="row" className="py-2 font-medium">{label}</th>
                    {values.map((value, i) => <td key={records[i].stage} className="px-1 py-2">{value}</td>)}
                </tr>
            ))}</tbody>
        </table>
    );
}
