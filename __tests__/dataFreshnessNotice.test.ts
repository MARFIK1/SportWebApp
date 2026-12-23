import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import DataFreshnessNotice from "@/app/components/common/DataFreshnessNotice";
import { staleDataSince, type OperationalStatusArtifact } from "@/app/util/data/predictionService";
import type { Locale } from "@/app/util/i18n/translations";

const PUBLISHED = "2026-12-19T22:26:00.000Z";
const CONFIRMED = "2026-12-19T21:50:00+00:00";
const HOUR = 60 * 60 * 1000;
const ENV = ["APP_DATA_CUTOFF", "APP_REFERENCE_DATE"] as const;
const original = ENV.map((key) => process.env[key]);

const after = (time: string, ms: number) => new Date(Date.parse(time) + ms);

function status(generated_at: string, last_confirmed_at?: string | null): OperationalStatusArtifact {
    return {
        generated_at, source_logs: "", daily: null, weekly: null, lineup: null,
        source_health: last_confirmed_at === undefined ? null : {
            checked_at: null, first_attempt_at: null, last_confirmed_at, last_blocked_at: null, history_lost_at: null,
            currently_blocked: false, blocked_daily_runs: [], backlog: [],
        },
    };
}

const render = (value: OperationalStatusArtifact | null, now: Date, locale: Locale = "pl") =>
    renderToStaticMarkup(createElement(DataFreshnessNotice, { status: value, locale, now }));

beforeEach(() => ENV.forEach((key) => delete process.env[key]));
afterAll(() => ENV.forEach((key, i) => {
    if (original[i] === undefined) delete process.env[key];
    else process.env[key] = original[i];
}));

describe("staleDataSince", () => {
    it("allows one daily cycle and a 12-hour delay", () => {
        expect(staleDataSince(status(PUBLISHED), after(PUBLISHED, 36 * HOUR))).toBeNull();
        expect(staleDataSince(status(PUBLISHED), after(PUBLISHED, 36 * HOUR + 1))).toBe(PUBLISHED);
    });

    it("counts from the last Sofascore answer even when a newer snapshot was published", () => {
        const now = after(CONFIRMED, 48 * HOUR);
        expect(staleDataSince(status(now.toISOString(), CONFIRMED), now)).toBe(CONFIRMED);
    });

    it.each([null, "not a date"])("falls back to the publication time when the last answer is %p", (confirmed) => {
        expect(staleDataSince(status(PUBLISHED, confirmed), after(PUBLISHED, 48 * HOUR))).toBe(PUBLISHED);
    });

    it("stays silent when the update time is unknown", () => {
        expect(staleDataSince(null)).toBeNull();
        expect(staleDataSince(status("not a date"))).toBeNull();
    });
});

describe("DataFreshnessNotice", () => {
    const now = after(PUBLISHED, 72 * HOUR);

    it("renders nothing while the data is recent", () => {
        expect(render(status(PUBLISHED), after(PUBLISHED, 24 * HOUR))).toBe("");
    });

    it("gives the last update in Warsaw time in both languages", () => {
        const pl = render(status(PUBLISHED), now);
        for (const text of ["Dane mogą być nieaktualne.", "19 gru 2026", "23:26", `dateTime="${PUBLISHED}"`]) expect(pl).toContain(text);
        const en = render(status(PUBLISHED), now, "en");
        for (const text of ["The data may be out of date.", "Dec 19, 2026", "11:26"]) expect(en).toContain(text);
    });

    it.each(ENV)("stays hidden when %s freezes the app", (key) => {
        process.env[key] = "2026-07-19";
        expect(render(status(PUBLISHED), now)).toBe("");
    });
});
