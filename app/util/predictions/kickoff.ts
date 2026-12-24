import type { PredictionMatch } from "@/types/predictions";

/** Kick-off as HH:MM in Polish time, or an en dash when the time is unknown. */
export function kickoffTime(match: PredictionMatch): string {
    if (match.start_timestamp) return new Intl.DateTimeFormat("en-GB", {
        hour: "2-digit", minute: "2-digit", timeZone: "Europe/Warsaw",
    }).format(new Date(match.start_timestamp * 1000));
    return match.start_time?.match(/(?:^|T)(\d{1,2}:\d{2})/)?.[1] ?? "–";
}
