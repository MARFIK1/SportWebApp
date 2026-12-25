import type { ConsensusConfidenceBucketRow } from "@/app/util/data/predictionService";
import type { ModelAccuracy } from "@/types/predictions";
import { bucketRange, countOf, wholePercent } from "./predictionBoard";
import s from "./Predictions.module.css";

export function AccuracyBars({ rows, t }: {
    rows: { key: string; label: string; correct: number; total: number; accuracy_pct: number; expected?: number }[]; t: (key: string) => string;
}) {
    return <ul className={s.accuracy}>{rows.map(row => <li key={row.key}>
        <span>{row.label}</span>
        <span className={s.track} aria-hidden="true"><i style={{ width: `${row.accuracy_pct}%` }} />
            {row.expected !== undefined && <em style={{ left: `${row.expected}%` }} />}</span>
        <b>{wholePercent(row.accuracy_pct)}</b>
        <span className={s.muted}>{countOf(row.correct, row.total, t)}</span>
    </li>)}</ul>;
}

export default function TrustPanel({ buckets, day, leftOut, t }: {
    buckets: ConsensusConfidenceBucketRow[]; day: ModelAccuracy; leftOut: number; t: (key: string) => string;
}) {
    const rows = buckets.filter(bucket => bucket.total > 0).reverse();
    const correct = rows.reduce((sum, row) => sum + row.correct, 0);
    const total = rows.reduce((sum, row) => sum + row.total, 0);
    return <div className={s.trust}>
        {(day.total > 0 || leftOut > 0) && <p className={s.dayResult}>
            {t("board_this_day")}{" "}
            {day.total > 0 ? <b>{t("board_day_result").replace("{correct}", String(day.correct)).replace("{total}", String(day.total))}</b> : <b>{t("no_settled_forecasts")}</b>}
            {leftOut > 0 && <small>{t("accuracy_left_out")}: {leftOut}</small>}
        </p>}
        {total > 0 ? <>
            <p className={s.total}><b>{wholePercent((correct / total) * 100)}</b> {t("board_correct_so_far")
                .replace("{correct}", String(correct)).replace("{total}", String(total))}</p>
            <h3>{t("board_trust_by_confidence")}</h3>
            <AccuracyBars t={t} rows={rows.map(row => ({ ...row, key: row.label, label: bucketRange(row, t), expected: row.avg_confidence_pct }))} />
            <p className={s.note}>{t("board_trust_note")}</p>
        </> : <p className={s.note}>{t("board_no_history")}</p>}
    </div>;
}
