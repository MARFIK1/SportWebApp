import Link from "next/link";
import { ArrowTopRightOnSquareIcon } from "@heroicons/react/24/outline";
import { forecastRecords, reportMarkets, unconfirmedReportMarkets } from "@/app/match/[id]/prematchSummary";
import { teamLabel } from "@/app/util/i18n/teamLabel";
import { settlePrematchForecast, type SourcedSettlement } from "@/app/util/predictions/marketSettlement";
import { resolvePredictionMatchResult, scoreAfter90 } from "@/app/util/predictions/matchResult";
import type { PredictionMatch, PrematchForecast } from "@/types/predictions";
import { matchdayResult } from "./matchdayResult";
import s from "./MatchdayPreview.module.css";

type Markets = PrematchForecast["markets"];
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isPercent = (value: unknown): value is number => finite(value) && value >= 0 && value <= 100;
const resultLabel: Record<string, string> = { HOME: "home_win", DRAW: "draw", AWAY: "away_win" };

function bttsYes(markets: Markets | null): number | null {
    const probs = markets?.btts?.probabilities_pct;
    if (isPercent(probs?.YES)) return probs.YES;
    return isPercent(probs?.NO) ? 100 - probs.NO : null;
}

export default function MatchPeek({ match, kickoff, statusLabel, href, locale, t }: {
    match: PredictionMatch; kickoff: string; statusLabel: string | null; href: string | null;
    locale: string; t: (key: string) => string;
}) {
    const state = resolvePredictionMatchResult(match);
    const score90 = state.isFinished ? scoreAfter90(state, state.regularScore) : null;
    const latest = forecastRecords(match).at(-1);
    const recorded = latest?.record.markets ?? null;
    const markets = recorded ?? reportMarkets(match, state.displayStatus);
    const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
    const percent = (n: number | null) => n === null ? "–" : `${number.format(n)}%`;
    const time = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Warsaw" });
    const stamp = latest?.record.generated_at ?? latest?.record.recorded_at;
    const source = latest && stamp
        ? `${t(latest.stage === "confirmed_lineups" ? "forecast_after_lineups" : "forecast_before_lineups")} · ${time.format(new Date(stamp))}`
        : markets ? t("forecast_report_unknown") : null;

    const pickText = (row: SourcedSettlement, value: string | null) => !value ? "–" :
        row.key === "result" ? t(resultLabel[value] ?? value) : t(value === "YES" ? "yes" : "no");
    const unconfirmed = <span title={t("report_forecast_unconfirmed")}>{t("unconfirmed_forecast")}</span>;
    const verdict = (row: SourcedSettlement) => row.source === "report" ? unconfirmed :
        row.status === "correct" ? t("correct") : row.status === "incorrect" ? t("incorrect") : "–";

    let body;
    if (score90 && recorded) {
        const report = unconfirmedReportMarkets(match);
        const settled = settlePrematchForecast(recorded, score90, report);
        const recordedGoals = recorded.total_goals?.prediction;
        const reportGoals = finite(recordedGoals) ? null : report?.total_goals?.prediction;
        const goals = finite(recordedGoals) ? recordedGoals : reportGoals;
        const btts = bttsYes(settled.btts.source === "report" ? report : recorded);
        const bttsPick = settled.btts.prediction === "YES" ? btts : settled.btts.prediction === "NO" && btts !== null ? 100 - btts : null;
        body = <table className={s.peekTable}>
            <caption>{t("forecast_settlement")}</caption>
            <thead><tr><th scope="col">{t("market")}</th><th scope="col">{t("matchday_pick")}</th><th scope="col">90&apos;</th><th scope="col">{t("verdict")}</th></tr></thead>
            <tbody>
                {([["1X2", settled.result, null], [t("forecast_btts"), settled.btts, bttsPick]] as const).map(([name, row, probability]) =>
                    <tr key={row.key}>
                        <th scope="row">{name}</th>
                        <td>{pickText(row, row.prediction)}{probability !== null && <small> · {percent(probability)}</small>}</td>
                        <td>{pickText(row, row.actualOutcome)}</td>
                        <td data-status={row.source === "report" ? "unconfirmed" : row.status}>{verdict(row)}</td>
                    </tr>)}
                <tr>
                    <th scope="row">{t("forecast_goals")}</th>
                    <td>{finite(goals) ? number.format(goals) : "–"}</td>
                    <td>{score90.home + score90.away}</td>
                    <td data-status={finite(reportGoals) ? "unconfirmed" : undefined}>{finite(reportGoals) && unconfirmed}</td>
                </tr>
            </tbody>
        </table>;
    } else if (markets && !score90) {
        const goals = markets.total_goals?.prediction;
        body = <dl className={s.peekStats}>
            <div><dt>{t("forecast_btts")}</dt><dd>{percent(bttsYes(markets))}</dd></div>
            <div><dt>{t("forecast_goals")}</dt><dd>{finite(goals) ? number.format(goals) : "–"}</dd></div>
        </dl>;
    } else {
        body = <p className={s.peekNote}>{t(unconfirmedReportMarkets(match) ? "forecast_not_archived" : "no_match_forecast")}</p>;
    }

    return <>
        <header className={s.peekHeader}>
            <span>{kickoff}{statusLabel && <> · {statusLabel}</>}</span>
            <h2 id="match-peek-title">
                <span>{teamLabel(match.home_team, t)}</span><b>{state.regularScore?.home ?? ""}</b>
                <span>{teamLabel(match.away_team, t)}</span><b>{state.regularScore?.away ?? ""}</b>
            </h2>
        </header>
        {source && <p className={s.peekSource}>{t("without_odds")} · {source}</p>}
        {matchdayResult(match)?.fromRecord === false &&
            <p className={s.peekReport}>{t("matchday_report_unconfirmed")}</p>}
        {body}
        {href && <Link className={s.peekOpen} href={href} prefetch={false}>
            {t("matchday_open_match")}<ArrowTopRightOnSquareIcon aria-hidden="true" />
        </Link>}
    </>;
}
