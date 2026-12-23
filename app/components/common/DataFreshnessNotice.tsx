import { appReferenceDateYmd } from "@/app/util/data/dateUtils";
import { staleDataSince, type OperationalStatusArtifact } from "@/app/util/data/predictionService";
import { getTranslations, type Locale } from "@/app/util/i18n/translations";

export default function DataFreshnessNotice({ status, locale, now }: {
    status: OperationalStatusArtifact | null; locale: Locale; now?: Date;
}) {
    // A frozen demo shows old data on purpose.
    const since = appReferenceDateYmd() ? null : staleDataSince(status, now);
    if (!since) return null;

    const t = getTranslations(locale);
    const time = new Intl.DateTimeFormat(locale, {
        day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
        timeZone: "Europe/Warsaw", timeZoneName: "short",
    });
    return (
        <aside aria-label={t("data_stale")} className="border-b border-amber-300 bg-amber-50 px-4 py-2 text-center text-sm text-amber-900 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-200">
            <strong className="font-semibold">{t("data_stale")}</strong>{" "}
            {t("data_stale_detail")} {t("data_last_update")}: <time dateTime={since}>{time.format(new Date(since))}</time>.
        </aside>
    );
}
