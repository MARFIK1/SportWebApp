import type { ConsensusConfidenceBucketRow } from "@/app/util/data/predictionService";
import type { ModelAccuracy } from "@/types/predictions";
import { bucketRange, formatPercent } from "./predictionBoard";
import s from "./Predictions.module.css";

export function AccuracyBars({ rows, locale }: {
    rows: { key: string; label: string; correct: number; total: number; accuracy_pct: number }[]; locale: string;
}) {
    return <ul className={s.accuracy}>{rows.map(row => <li key={row.key}>
        <span>{row.label}</span>
        <span className={s.track} aria-hidden="true"><i style={{ width: `${row.accuracy_pct}%` }} /></span>
        <span className={s.accuracyValue}>{row.correct}/{row.total} · <b>{formatPercent(row.accuracy_pct, locale)}</b></span>
    </li>)}</ul>;
}

export default function TrustPanel({ buckets, day, leftOut, locale, t }: {
    buckets: ConsensusConfidenceBucketRow[]; day: ModelAccuracy; leftOut: number; locale: string; t: (key: string) => string;
}) {
    const rows = buckets.filter(bucket => bucket.total > 0).reverse();
    const correct = rows.reduce((sum, row) => sum + row.correct, 0);
    const total = rows.reduce((sum, row) => sum + row.total, 0);
    return <div className={s.trust}>
        {(day.total > 0 || leftOut > 0) && <p className={s.dayResult}>
            {t("board_this_day")}{" "}
            {day.total > 0 ? <b>{day.correct}/{day.total} · {formatPercent(day.accuracy_pct, locale)}</b> : <b>{t("no_settled_forecasts")}</b>}
            {leftOut > 0 && <small>{t("accuracy_left_out")}: {leftOut}</small>}
        </p>}
        {total > 0 ? <>
            <p className={s.total}><b>{formatPercent((correct / total) * 100, locale)}</b> {t("board_correct_so_far")
                .replace("{correct}", String(correct)).replace("{total}", String(total))}</p>
            <AccuracyBars locale={locale} rows={rows.map(row => ({ ...row, key: row.label, label: bucketRange(row, t) }))} />
            <p className={s.note}>{t("board_trust_note")}</p>
        </> : <p className={s.note}>{t("board_no_history")}</p>}
    </div>;
}
