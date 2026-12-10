import type { ConsensusPrediction } from "@/types/predictions";
import type { getDrawWatchSignalFromPredictions } from "@/app/util/predictions/drawWatch";

type DrawWatch = ReturnType<typeof getDrawWatchSignalFromPredictions>;

const percent = (value: number | undefined) => typeof value === "number" && Number.isFinite(value) ? value.toFixed(0) + "%" : "–";

export default function ConsensusSummary({ consensus, drawWatch, t }: {
    consensus: ConsensusPrediction | undefined; drawWatch: DrawWatch; t: (key: string) => string;
}) {
    if (!consensus?.prediction) {
        return <span className="text-[11px] font-semibold text-gray-500 dark:text-gray-400 sm:text-xs">{t("no_forecast")}</span>;
    }
    const probabilities = consensus.avg_probabilities;
    return <>
        <span className={`px-2 py-0.5 rounded text-xs font-bold ${
            consensus.prediction === "HOME" ? "bg-emerald-600/30 text-emerald-400" :
            consensus.prediction === "AWAY" ? "bg-blue-600/30 text-blue-400" :
            "bg-yellow-600/30 text-yellow-400"
        }`}>
            {consensus.prediction}
        </span>
        {consensus.agreement && (
            <span className="text-[11px] text-gray-500 dark:text-gray-400 sm:text-xs">
                {consensus.agreement}
            </span>
        )}
        <span className="text-[11px] text-gray-400 dark:text-gray-500 sm:text-xs">
            H:{percent(probabilities?.HOME)} D:{percent(probabilities?.DRAW)} A:{percent(probabilities?.AWAY)}
        </span>
        {drawWatch && (
            <span
                className="rounded-full border border-amber-400/30 bg-amber-400/10 px-2 py-0.5 text-[11px] font-bold text-amber-600 dark:text-amber-300 sm:text-xs"
                title={`${t("draw_watch_hint")}: ${drawWatch.drawProbability.toFixed(1)}%, ${t("gap_to_best")}: ${drawWatch.gapToBest.toFixed(1)}pp`}
            >
                {t("draw_watch")} {drawWatch.drawProbability.toFixed(0)}%
            </span>
        )}
    </>;
}
