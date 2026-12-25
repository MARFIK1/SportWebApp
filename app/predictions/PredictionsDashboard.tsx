import {
    listReportDates,
    loadPredictionReport,
    loadComparisonSummary,
    loadModelDiagnostics,
    loadSettledPicks,
    computeConsensusAccuracy,
    computeCompetitionReliability,
    computeConsensusConfidenceBuckets,
    summarizeAccuracySkips,
} from "../util/data/predictionService";
import { competitionName } from "../util/league/competitionName";
import { getCompetitionDisplayPriority, resolveCompetitionByDataPath } from "../util/league/leagueRegistry";
import { buildMatchLookupMaps } from "../util/data/dataService";
import PredictionsClient from "./PredictionsClient";
import { buildModelComparison } from "./modelComparison";
import ModelDiagnosticsPanel from "./ModelDiagnosticsPanel";
import ModelSection from "./ModelSection";
import PredictionQualityPanel from "./PredictionQualityPanel";
import TrustPanel, { AccuracyBars } from "./TrustPanel";
import s from "./Predictions.module.css";
import { getServerLocale } from "../util/i18n/getLocale";
import { getTranslations } from "../util/i18n/translations";
import { normalizeReportDate, todayYmd } from "../util/data/dateUtils";

/** How many last weeks the comparison of the models covers. */
const WEEKS = 6;

function competitionLabel(key: string, t: (key: string) => string): string {
    const known = resolveCompetitionByDataPath(key);
    if (known) return competitionName(known, t);
    return (key.split("/").filter(Boolean).at(-1) ?? key)
        .split("_").filter(Boolean)
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(" ");
}

interface PredictionsDashboardProps {
    searchParams: { date?: string };
    basePath: string;
    showDiagnostics?: boolean;
}

function selectReportDate(dates: string[], requestedDate: string | null, todayIso: string): string {
    if (requestedDate && dates.includes(requestedDate)) return requestedDate;
    if (dates.includes(todayIso)) return todayIso;
    return dates[dates.length - 1] || "";
}

export default async function PredictionsDashboard({
    searchParams,
    basePath,
    showDiagnostics = false,
}: PredictionsDashboardProps) {
    const dates = listReportDates();
    const requestedDate = normalizeReportDate(searchParams.date);
    const todayIso = todayYmd();
    const selectedDate = selectReportDate(dates, requestedDate, todayIso);
    const report = selectedDate ? loadPredictionReport(selectedDate) : null;

    const locale = await getServerLocale();
    const t = getTranslations(locale);

    if (dates.length === 0) {
        return (
            <div className="flex min-h-[60vh] flex-col items-center justify-center text-gray-500 dark:text-gray-400">
                <p className="text-xl">{t("no_data")}</p>
            </div>
        );
    }
    if (!report) {
        return (
            <div className={s.board}>
                <PredictionsClient matches={[]} leagues={[]} teamIds={{}} date={selectedDate} dates={dates} basePath={basePath} buckets={[]} />
            </div>
        );
    }

    const modelComparison = buildModelComparison(loadSettledPicks(WEEKS), loadComparisonSummary(), locale);
    const competitionReliability = computeCompetitionReliability();
    const consensusConfidenceBuckets = computeConsensusConfidenceBuckets();

    const leagueDataPaths = Array.from(new Set(report.matches.map((m) => `${m.comp_type}/${m.league}`)));
    const competitions = leagueDataPaths.flatMap((dataPath) => {
        const comp = resolveCompetitionByDataPath(dataPath);
        return comp ? [comp] : [];
    });
    const { teamIds } = buildMatchLookupMaps(competitions);

    const matchCountByLeague: Record<string, number> = {};
    for (const m of report.matches) {
        const key = `${m.comp_type}/${m.league}`;
        matchCountByLeague[key] = (matchCountByLeague[key] ?? 0) + 1;
    }

    const leagues = leagueDataPaths.map((dp) => {
        const comp = resolveCompetitionByDataPath(dp);
        return {
            dataPath: dp,
            name: competitionLabel(dp, t),
            slug: comp?.slug ?? dp,
            priority: getCompetitionDisplayPriority(comp),
            count: matchCountByLeague[dp] ?? 0,
        };
    }).sort((a, b) => a.priority - b.priority);

    const consensusAcc = computeConsensusAccuracy(report.matches);
    const leftOut = Object.values(summarizeAccuracySkips(report.matches)).reduce((sum, count) => sum + count, 0);
    const competitionRows = competitionReliability.filter((row) => row.total > 0).slice(0, 8)
        .map((row) => ({ ...row, key: row.competitionKey, label: competitionLabel(row.competitionKey, t) }));

    return (
        <div className={s.board}>
            <PredictionsClient
                matches={report.matches}
                leagues={leagues}
                teamIds={teamIds}
                date={selectedDate}
                dates={dates}
                basePath={basePath}
                buckets={consensusConfidenceBuckets}
            >
                <TrustPanel buckets={consensusConfidenceBuckets} day={consensusAcc} leftOut={leftOut} t={t} />
            </PredictionsClient>

            {competitionRows.length > 0 && (
                <details className={`${s.panel} ${s.fold}`}>
                    <summary>{t("public_competition_reliability")}</summary>
                    <div className={s.info}>
                        <p>{t("public_competition_hint")}</p>
                        <AccuracyBars rows={competitionRows} t={t} />
                    </div>
                </details>
            )}

            {modelComparison && <ModelSection {...modelComparison} />}

            {showDiagnostics && report.prediction_quality && (
                <PredictionQualityPanel quality={report.prediction_quality} />
            )}

            {showDiagnostics && report.model_release && (
                <section className="mt-6 rounded-lg border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-900/50 sm:p-5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <h2 className="text-sm font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                            {t("model_snapshot")}
                        </h2>
                        <span className={`rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase ${
                            report.model_release.status === "consistent"
                                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
                                : report.model_release.status === "mixed"
                                    ? "border-rose-500/40 bg-rose-500/10 text-rose-400"
                                    : "border-amber-500/40 bg-amber-500/10 text-amber-400"
                        }`}>
                            {report.model_release.status === "consistent"
                                ? t("model_snapshot_consistent")
                                : report.model_release.status === "mixed"
                                    ? t("model_snapshot_mixed")
                                    : t("model_snapshot_legacy")}
                        </span>
                    </div>
                    <div className="mt-4 grid gap-3 md:grid-cols-2">
                        {Object.entries(report.model_release.variants).map(([variant, state]) => state ? (
                            <div key={variant} className="min-w-0 border-t border-gray-200 pt-3 dark:border-gray-800">
                                <div className="text-xs font-semibold text-gray-700 dark:text-gray-300">{variant}</div>
                                <div className="mt-1 truncate font-mono text-[11px] text-gray-500 dark:text-gray-400" title={state.artifact?.artifact_id ?? state.artifact_ids.join(", ")}>
                                    {state.artifact?.artifact_id ?? (state.artifact_ids.join(", ") || t("empty_placeholder"))}
                                </div>
                            </div>
                        ) : null)}
                    </div>
                    {report.model_release.snapshot_id && (
                        <div className="mt-3 truncate font-mono text-[10px] text-gray-400 dark:text-gray-600" title={report.model_release.snapshot_id}>
                            {report.model_release.snapshot_id}
                        </div>
                    )}
                </section>
            )}

            {showDiagnostics && <ModelDiagnosticsPanel diagnostics={loadModelDiagnostics()} t={t} />}

        </div>
    );
}
