import { getServerLocale } from "@/app/util/i18n/getLocale";
import { getTranslations } from "@/app/util/i18n/translations";
import { forecastRecords, type ForecastedMatch } from "./prematchSummary";
import s from "./Match.module.css";

export default async function PrematchForecastHistory({ match }: { match: ForecastedMatch | null | undefined }) {
    const records = forecastRecords(match);
    if (!records.length) return null;
    const locale = await getServerLocale();
    const t = getTranslations(locale);
    const numbers = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
    const time = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Warsaw" });
    const format = (n: unknown, suffix = "") => typeof n === "number" && Number.isFinite(n) ? numbers.format(n) + suffix : "–";
    const rows = [
        ["1 / X / 2 (%)", ...records.map(({ record }) => ["HOME", "DRAW", "AWAY"].map(key => format(record.markets.result?.probabilities_pct?.[key])).join(" / "))],
        [t("forecast_btts"), ...records.map(({ record }) => format(record.markets.btts?.probabilities_pct?.YES, "%"))],
        [t("forecast_goals"), ...records.map(({ record }) => format(record.markets.total_goals?.prediction))],
    ];
    return <section className={s.block}>
        <h2>{t("match_forecast_changes")}</h2>
        <table className={s.check}>
            <thead><tr>
                <th scope="col">{t("match_forecast")}</th>
                {records.map(({ stage, record }) => <th key={stage} scope="col">
                    {t(stage === "before_lineups" ? "forecast_before_lineups" : "forecast_after_lineups")},{" "}
                    <time dateTime={record.generated_at ?? record.recorded_at}>{time.format(new Date(record.generated_at ?? record.recorded_at))}</time>
                </th>)}
            </tr></thead>
            <tbody>{rows.map(([label, ...values]) => <tr key={label}>
                <th scope="row">{label}</th>
                {values.map((value, i) => <td key={records[i].stage}>{value}</td>)}
            </tr>)}</tbody>
        </table>
    </section>;
}
