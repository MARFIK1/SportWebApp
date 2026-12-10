import { getProbabilityScale } from "@/app/util/predictions/confidence";
import type { ConsensusPrediction, MatchResult } from "@/types/predictions";
import { resolveMatchdayResult, type RecordedResult } from "./matchdayResult";
import s from "./MatchdayPreview.module.css";

const outcomes = [["HOME", "1"], ["DRAW", "X"], ["AWAY", "2"]] as const;

export default function MatchdayForecast({ consensus, recorded, view, t }: {
    consensus: ConsensusPrediction | null | undefined; recorded?: RecordedResult; view: "fixtures" | "analysis"; t: (key: string) => string;
}) {
    const forecast = resolveMatchdayResult(consensus, recorded);
    if (!forecast) return <span className={s.noForecast}>{t("no_forecast")}</span>;

    const { pick, probabilities: probs, fromRecord } = forecast;
    const scale = getProbabilityScale(probs);
    const probability = (outcome: MatchResult) => {
        const n = probs?.[outcome];
        return typeof n === "number" && Number.isFinite(n) ? `${Math.round(n * scale)}%` : "–";
    };
    const source = !fromRecord && recorded !== undefined &&
        <small className={s.source} title={t("matchday_report_unconfirmed")}>{t("matchday_from_report")}</small>;

    if (view === "fixtures") {
        const label = pick === "HOME" ? t("home_win") : pick === "AWAY" ? t("away_win") : t("draw");
        return <span className={s.pick}>{label} <b>{probability(pick)}</b>{source}</span>;
    }

    return <>
        <span className={s.odds}>{outcomes.map(([outcome, label]) =>
            <span key={outcome} data-picked={outcome === pick}>
                <small>{label}</small><b>{probability(outcome)}</b>
            </span>)}
        </span>
        {source}
    </>;
}
