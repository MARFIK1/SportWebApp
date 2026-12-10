import { getProbabilityScale } from "@/app/util/predictions/confidence";
import type { ConsensusPrediction } from "@/types/predictions";
import s from "./MatchdayPreview.module.css";

const outcomes = [["HOME", "1"], ["DRAW", "X"], ["AWAY", "2"]] as const;

export default function MatchdayForecast({ consensus, view, t }: {
    consensus: ConsensusPrediction | null | undefined; view: "fixtures" | "analysis"; t: (key: string) => string;
}) {
    const pick = consensus?.prediction;
    if (!pick) return <span className={s.noForecast}>{t("no_forecast")}</span>;

    const probs = consensus.avg_probabilities;
    const scale = getProbabilityScale(probs);
    const probability = (outcome: (typeof outcomes)[number][0]) => {
        const n = probs?.[outcome];
        return typeof n === "number" && Number.isFinite(n) ? `${Math.round(n * scale)}%` : "–";
    };

    if (view === "fixtures") {
        const label = pick === "HOME" ? t("home_win") : pick === "AWAY" ? t("away_win") : t("draw");
        return <span className={s.pick}>{label} <b>{probability(pick)}</b></span>;
    }

    return <span className={s.odds}>{outcomes.map(([outcome, label]) =>
        <span key={outcome} data-picked={outcome === pick}>
            <small>{label}</small><b>{probability(outcome)}</b>
        </span>)}
    </span>;
}
