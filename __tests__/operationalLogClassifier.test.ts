import fs from "fs";
import path from "path";
import { classifyOperationalLog, summarizeOperationalLog, type OperationalLogStatus } from "@/app/util/data/predictionService";

type Classifier = {
    status: (raw: string) => OperationalLogStatus;
    summary: (raw: string, status: OperationalLogStatus) => string;
};

function loadPrebuildClassifier(): Classifier {
    const source = fs.readFileSync(path.join(process.cwd(), "scripts", "prebuild.mjs"), "utf-8");
    const start = source.indexOf("function isBuildOrDeployLog(raw)");
    const end = source.indexOf("function shouldUseNewestLog(candidate, raw)");
    if (start < 0 || end < start) throw new Error("prebuild.mjs log classifier not found");
    const exported = new Function(`${source.slice(start, end)}\nreturn { logStatus, logSummary };`)();
    return { status: exported.logStatus, summary: exported.logSummary };
}

const classifiers: Array<[string, Classifier]> = [
    ["predictionService", { status: classifyOperationalLog, summary: summarizeOperationalLog }],
    ["prebuild.mjs", loadPrebuildClassifier()],
];

const PARTIAL_REFRESH_LINES = [
    "==> Update finished report 2026-12-07",
    "Report updated: E:\\SportWebApp-daily-stable\\SofascoreData\\reports\\2026-12-07\\predictions_finished.json",
    "==> Update finished report 2026-12-08",
    "Update did not confirm any saved matches from Sofascore; existing report was left unchanged.",
    "WARNING: Update finished report 2026-12-08 failed with exit code 1, continuing",
    "WARNING: Stopping live Sofascore refresh after update for 2026-12-08 failed. Build/deploy will continue with existing reports.",
    "",
    "==> Build production bundle",
    "> sportwebapp@0.1.0 build:prod",
    "> node scripts/build-prod.mjs",
];

const TRANSCRIPT_END = ["**********************", "Windows PowerShell transcript end", "End time: 20261210230435"];

const PARTIAL_REFRESH_LOG = [
    ...PARTIAL_REFRESH_LINES,
    "==> Deploy to Vercel",
    "done. production: https://sport-web-app-eight.vercel.app",
    "",
    "Local daily refresh finished on stale data (exit code 10).",
    "  Failed: Update finished report 2026-12-08",
    "  Skipped: Update finished report 2026-12-09",
    "  Skipped: Fetch upcoming matches and predict 2026-12-10",
    ...TRANSCRIPT_END,
].join("\n");

const PARTIAL_REFRESH_DURING_BUILD_LOG = PARTIAL_REFRESH_LINES.join("\n");

const FULL_REFRESH_DURING_BUILD_LOG = [
    "==> Update finished report 2026-12-09",
    "Report updated: E:\\SportWebApp-daily-stable\\SofascoreData\\reports\\2026-12-09\\predictions_finished.json",
    "==> Fetch upcoming matches and predict 2026-12-10",
    "==> Build production bundle",
    "> node scripts/build-prod.mjs",
].join("\n");

const BLOCKED_MARKER = "[SOFASCORE_ACCESS] {\"status\":\"blocked\",\"endpoint\":\"/unique-tournament/18/scheduled-events/2026-12-08\",\"code\":403,\"reason\":\"challenge\"}";

const BUILD_FAILURE_LINES = [
    "Local daily refresh failed: Build production bundle failed with exit code 1",
    "PS>TerminatingError(): \"Build production bundle failed with exit code 1\"",
    ...TRANSCRIPT_END,
];

const BUILD_FAILURE_AFTER_PARTIAL_LOG = [...PARTIAL_REFRESH_LINES, ...BUILD_FAILURE_LINES].join("\n");

const BUILD_FAILURE_AFTER_BLOCKED_LOG = [
    ...PARTIAL_REFRESH_LINES.slice(0, 3),
    BLOCKED_MARKER,
    ...PARTIAL_REFRESH_LINES.slice(3),
    ...BUILD_FAILURE_LINES,
].join("\n");

const STOP_PROCESS_NOISE = [
    "PS>TerminatingError(Stop-Process): \"The running command stopped because the preference variable \"ErrorActionPreference\" or common parameter is set to Stop: Cannot find a process with the process identifier 32772.\"",
    "WARNING: Could not stop WebDriver Chrome process 32772: Cannot find a process with the process identifier 32772.",
];

const FULL_REFRESH_WITH_STOP_PROCESS_DURING_BUILD_LOG = [
    "==> Update finished report 2026-08-11",
    "Report updated: E:\\SportWebApp-daily-stable\\SofascoreData\\reports\\2026-08-11\\predictions_finished.json",
    ...STOP_PROCESS_NOISE,
    "==> Build production bundle",
    "> node scripts/build-prod.mjs",
].join("\n");

const PARTIAL_REFRESH_WITH_STOP_PROCESS_DURING_BUILD_LOG = [
    ...PARTIAL_REFRESH_LINES.slice(0, 5),
    ...STOP_PROCESS_NOISE,
    ...PARTIAL_REFRESH_LINES.slice(5),
].join("\n");

const RUN_FAILURE_AFTER_STEP_SUCCESS_LOG = [
    "==> Refresh confirmed lineups",
    "Lineup refresh, build, and deployment finished successfully.",
    "==> Deploy to Vercel",
    "Local daily refresh failed: Deploy to Vercel failed with exit code 1",
    "PS>TerminatingError(): \"Deploy to Vercel failed with exit code 1\"",
    ...TRANSCRIPT_END,
].join("\n");

const CONTINUING_FAILURE_WITH_SUCCESS_LOG = [
    ...PARTIAL_REFRESH_LINES,
    "==> Deploy to Vercel",
    "done. production: https://sport-web-app-eight.vercel.app",
    "Local daily refresh finished successfully.",
    ...TRANSCRIPT_END,
].join("\n");

const STALE_FINISH_LINE = "Local daily refresh finished on stale data (exit code 10).";

const STALE_FINISH_AFTER_STEP_SUCCESS_LOG = [
    "Lineup refresh, build, and deployment finished successfully.",
    "==> Build production bundle",
    STALE_FINISH_LINE,
    "Windows PowerShell transcript end",
].join("\n");

const STALE_FINISH_ONLY_LOG = [
    "==> Build production bundle",
    STALE_FINISH_LINE,
    "Windows PowerShell transcript end",
].join("\n");

const WRAPPED_CONTINUING_LINES = (code: string) => [
    "==> Update finished report 2026-12-08",
    `WARNING: Update finished report 2026-12-08 failed with exit code ${code},`,
    "continuing",
];

function wrappedContinuingLog(newline: string, code: string): string {
    return [
        ...WRAPPED_CONTINUING_LINES(code),
        "==> Build production bundle",
        "> node scripts/build-prod.mjs",
        STALE_FINISH_LINE,
        ...TRANSCRIPT_END,
    ].join(newline);
}

describe.each(classifiers)("operational log classifier: %s", (_name, classifier) => {
    it("marks a partial refresh without a blocked marker as partial", () => {
        expect(classifier.status(PARTIAL_REFRESH_LOG)).toBe("partial");
        expect(classifier.summary(PARTIAL_REFRESH_LOG, "partial")).toBe(
            "WARNING: Update finished report 2026-12-08 failed with exit code 1, continuing",
        );
    });

    it("marks a partial refresh read during the build, before the final message, as partial", () => {
        expect(classifier.status(PARTIAL_REFRESH_DURING_BUILD_LOG)).toBe("partial");
    });

    it("keeps a full refresh read during the build as success", () => {
        expect(classifier.status(FULL_REFRESH_DURING_BUILD_LOG)).toBe("success");
    });

    it("keeps a real build failure after a partial refresh as failed", () => {
        expect(classifier.status(BUILD_FAILURE_AFTER_PARTIAL_LOG)).toBe("failed");
        expect(classifier.summary(BUILD_FAILURE_AFTER_PARTIAL_LOG, "failed")).toBe(
            "Local daily refresh failed: Build production bundle failed with exit code 1",
        );
    });

    it("keeps a real build failure as failed even when Sofascore was blocked", () => {
        expect(classifier.status(BUILD_FAILURE_AFTER_BLOCKED_LOG)).toBe("failed");
        expect(classifier.summary(BUILD_FAILURE_AFTER_BLOCKED_LOG, "failed")).toBe(
            "Local daily refresh failed: Build production bundle failed with exit code 1",
        );
    });

    it("does not treat a multi-digit exit code with continuing as a fatal failure", () => {
        const log = PARTIAL_REFRESH_DURING_BUILD_LOG.replace("exit code 1, continuing", "exit code 120, continuing");
        expect(classifier.status(log)).toBe("partial");
    });

    it("ignores Stop-Process terminating errors in a full refresh read during the build", () => {
        expect(classifier.status(FULL_REFRESH_WITH_STOP_PROCESS_DURING_BUILD_LOG)).toBe("success");
        expect(classifier.summary(FULL_REFRESH_WITH_STOP_PROCESS_DURING_BUILD_LOG, "success")).toBe(
            "Daily refresh reached the production build/deploy phase; this snapshot belongs to the current run.",
        );
    });

    it("keeps a partial refresh with Stop-Process terminating errors as partial", () => {
        expect(classifier.status(PARTIAL_REFRESH_WITH_STOP_PROCESS_DURING_BUILD_LOG)).toBe("partial");
    });

    it("marks an explicit run failure as failed even after a step printed finished successfully", () => {
        expect(classifier.status(RUN_FAILURE_AFTER_STEP_SUCCESS_LOG)).toBe("failed");
        expect(classifier.summary(RUN_FAILURE_AFTER_STEP_SUCCESS_LOG, "failed")).toBe(
            "Local daily refresh failed: Deploy to Vercel failed with exit code 1",
        );
    });

    it("lets a final Local daily refresh failed win over an earlier finished successfully, while continuing errors stay partial", () => {
        const stepsBeforeEnd = [
            ...PARTIAL_REFRESH_LINES.slice(0, 6),
            "Lineup refresh, build, and deployment finished successfully.",
            ...PARTIAL_REFRESH_LINES.slice(6),
            "==> Deploy to Vercel",
        ];
        const failedRun = [
            ...stepsBeforeEnd,
            "Local daily refresh failed: Deploy to Vercel failed with exit code 1",
            ...TRANSCRIPT_END,
        ].join("\n");
        const partialRun = [
            ...stepsBeforeEnd,
            "done. production: https://sport-web-app-eight.vercel.app",
            "Local daily refresh finished successfully.",
            ...TRANSCRIPT_END,
        ].join("\n");

        expect(classifier.status(failedRun)).toBe("failed");
        expect(classifier.summary(failedRun, "failed")).toBe("Local daily refresh failed: Deploy to Vercel failed with exit code 1");
        expect(classifier.status(partialRun)).toBe("partial");
        expect(classifier.summary(partialRun, "partial")).toBe(
            "WARNING: Update finished report 2026-12-08 failed with exit code 1, continuing",
        );
    });

    it("keeps continuing failures in a run that finished successfully as partial", () => {
        expect(classifier.status(CONTINUING_FAILURE_WITH_SUCCESS_LOG)).toBe("partial");
    });

    it("lets a final stale-data finish win over an earlier step success", () => {
        expect(classifier.status(STALE_FINISH_AFTER_STEP_SUCCESS_LOG)).toBe("partial");
        expect(classifier.summary(STALE_FINISH_AFTER_STEP_SUCCESS_LOG, "partial")).toBe(STALE_FINISH_LINE);
    });

    it("describes a stale-data finish without an earlier success by its final message", () => {
        expect(classifier.status(STALE_FINISH_ONLY_LOG)).toBe("partial");
        expect(classifier.summary(STALE_FINISH_ONLY_LOG, "partial")).toBe(STALE_FINISH_LINE);
    });

    it.each([
        ["LF", "\n", "1"],
        ["CRLF", "\r\n", "1"],
        ["LF, multi-digit code", "\n", "120"],
        ["CRLF, multi-digit code", "\r\n", "120"],
    ])("treats continuing wrapped onto the next line as partial (%s)", (_label, newline, code) => {
        const log = wrappedContinuingLog(newline, code);
        expect(classifier.status(log)).toBe("partial");
        expect(classifier.summary(log, "partial")).toBe(
            `WARNING: Update finished report 2026-12-08 failed with exit code ${code}, continuing`,
        );
    });

    it("treats a wrapped continuing with a negative exit code in a successful run as partial", () => {
        const log = [
            ...WRAPPED_CONTINUING_LINES("-1073741205"),
            "==> Build production bundle",
            "==> Deploy to Vercel",
            "done. production: https://sport-web-app-eight.vercel.app",
            "Local daily refresh finished successfully.",
            ...TRANSCRIPT_END,
        ].join("\r\n");
        expect(classifier.status(log)).toBe("partial");
        expect(classifier.summary(log, "partial")).toBe(
            "WARNING: Update finished report 2026-12-08 failed with exit code -1073741205, continuing",
        );
    });

    it("keeps a final deploy failure after a wrapped continuing and a blocked marker as failed", () => {
        const log = [
            ...WRAPPED_CONTINUING_LINES("1"),
            BLOCKED_MARKER,
            "==> Build production bundle",
            "==> Deploy to Vercel",
            "Local daily refresh failed: Deploy to Vercel failed with exit code 1",
            ...TRANSCRIPT_END,
        ].join("\r\n");
        expect(classifier.status(log)).toBe("failed");
        expect(classifier.summary(log, "failed")).toBe("Local daily refresh failed: Deploy to Vercel failed with exit code 1");
    });

    it("does not join a fatal failure with an unrelated next line", () => {
        const log = [
            "==> Deploy to Vercel",
            "Local daily refresh failed: Deploy to Vercel failed with exit code 1",
            "continuing cleanup of temporary files",
            ...TRANSCRIPT_END,
        ].join("\n");
        expect(classifier.status(log)).toBe("failed");
        expect(classifier.summary(log, "failed")).toBe("Local daily refresh failed: Deploy to Vercel failed with exit code 1");
    });
});
