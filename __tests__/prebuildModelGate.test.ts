import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

type Vector = { name: string; manifest_text: string; expected_artifact_id: string | null; artifact_base64?: string };

const ROOT = process.cwd();
const PREBUILD = path.join(ROOT, "scripts", "prebuild.mjs");
const vectors: Vector[] = JSON.parse(
    fs.readFileSync(path.join(ROOT, "SofascoreData", "tests", "fixtures", "model_artifact_id_vectors.json"), "utf-8"),
).vectors;
const vector = (name: string) => {
    const found = vectors.find((item) => item.name === name);
    if (!found) throw new Error("missing vector " + name);
    return found;
};

const WITHOUT_ODDS = vector("legacy nested metadata, unicode and numbers");
const WITH_ODDS = vector("null targets");
const ROTATED_WITH_ODDS = vector("missing targets and null metadata");
const ACTIVE = {
    without_odds: WITHOUT_ODDS.expected_artifact_id as string,
    with_odds: WITH_ODDS.expected_artifact_id as string,
};
const OLD = { without_odds: "legacy-0000000000000000old0", with_odds: "legacy-1111111111111111old1" };
const MANIFEST_FILES = {
    without_odds: "universal_predictor.pkl.manifest.json",
    with_odds: "universal_predictor_with_odds.pkl.manifest.json",
};

type ReportOptions = {
    status?: string;
    ids?: { without_odds: string | null; with_odds: string | null };
    release?: string;
    quality?: string | null;
    dateField?: string | null;
};

function report(date: string, matchStatuses: Array<string | null>, options: ReportOptions = {}) {
    const ids = options.ids ?? ACTIVE;
    const quality = options.quality === undefined ? "complete" : options.quality;
    const body: Record<string, unknown> = {
        status: options.status ?? "unfinished",
        summary: {},
        model_release: {
            status: options.release ?? "consistent",
            variants: Object.fromEntries(
                Object.entries(ids).map(([variant, id]) => [
                    variant,
                    { status: "consistent", artifact: id === null ? {} : { artifact_id: id } },
                ]),
            ),
        },
        ...(quality === null ? {} : { prediction_quality: { status: quality, variants: { without_odds: { status: quality } } } }),
        matches: matchStatuses.map((status, index) => ({
            id: String(index),
            home_team: "Home " + index,
            away_team: "Away " + index,
            ...(status === null ? {} : { status }),
        })),
    };
    if (options.dateField !== null) body.date = options.dateField ?? date;
    return body;
}

type Contracts = {
    consistent: number;
    stale_unfinished: unknown[];
    stale_unfinished_historical: unknown[];
    unverified_unfinished: unknown[];
    pointer_issues: unknown[];
    legacy: number;
};

type PrebuildManifest = {
    active_model_releases: { variants: Record<string, Record<string, unknown>>; pointer_issues?: unknown[] };
    prediction_model_contracts: Contracts;
};

type Run = {
    code: number | null;
    output: string;
    manifest: PrebuildManifest | null;
    sourceReports: string;
    outDir: string;
};

type RunOptions = {
    reports: Record<string, Record<string, unknown>>;
    manifests?: Partial<Record<keyof typeof MANIFEST_FILES, string | null>>;
    files?: Record<string, Buffer | string>;
    cutoff?: string;
    now?: string;
    countArtifactOpens?: boolean;
    inspect?: (run: Run) => void;
};

function runPrebuild(options: RunOptions): Run {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "prebuild-model-gate-"));
    try {
        const dataDir = path.join(tmp, "data");
        const modelsDir = path.join(dataDir, "models");
        const reportsDir = path.join(tmp, "reports");
        const outDir = path.join(tmp, "out");
        fs.mkdirSync(modelsDir, { recursive: true });
        fs.mkdirSync(path.join(tmp, "logs"));
        fs.mkdirSync(reportsDir);

        const manifests = {
            without_odds: WITHOUT_ODDS.manifest_text,
            with_odds: WITH_ODDS.manifest_text,
            ...options.manifests,
        };
        for (const [variant, text] of Object.entries(manifests)) {
            if (text !== null && text !== undefined) {
                fs.writeFileSync(path.join(modelsDir, MANIFEST_FILES[variant as keyof typeof MANIFEST_FILES]), text);
            }
        }
        for (const [relative, content] of Object.entries(options.files ?? {})) {
            fs.mkdirSync(path.dirname(path.join(modelsDir, relative)), { recursive: true });
            fs.writeFileSync(path.join(modelsDir, relative), content);
        }
        for (const [directory, body] of Object.entries(options.reports)) {
            fs.mkdirSync(path.join(reportsDir, directory));
            const fileName = body.status === "finished" ? "predictions_finished.json" : "predictions_unfinished.json";
            fs.writeFileSync(path.join(reportsDir, directory, fileName), JSON.stringify(body, null, 2));
        }

        const env = {} as NodeJS.ProcessEnv;
        for (const [key, value] of Object.entries(process.env)) {
            if (value === undefined || key.startsWith("PREBUILD_") || key === "SOFASCORE_REPORTS_DIR" || key === "REPORT_TIME_ZONE") {
                continue;
            }
            env[key] = value;
        }
        Object.assign(env, {
            PREBUILD_SOURCE_DATA_DIR: dataDir,
            PREBUILD_SOURCE_REPORTS_DIR: reportsDir,
            PREBUILD_SOURCE_MODELS_DIR: modelsDir,
            PREBUILD_LOGS_DIR: path.join(tmp, "logs"),
            PREBUILD_OUT_DIR: outDir,
        });
        if (options.cutoff) env.PREBUILD_DATA_CUTOFF = options.cutoff;

        const args: string[] = [];
        if (options.now) {
            const preload = path.join(tmp, "fixed-now.cjs");
            fs.writeFileSync(
                preload,
                "const fixed = Date.parse(" + JSON.stringify(options.now) + ");\n" +
                "const RealDate = Date;\n" +
                "class FixedDate extends RealDate {\n" +
                "    constructor(...args) { if (args.length === 0) super(fixed); else super(...args); }\n" +
                "    static now() { return fixed; }\n" +
                "}\n" +
                "globalThis.Date = FixedDate;\n",
            );
            args.push("--require", preload);
        }
        if (options.countArtifactOpens) {
            const counter = path.join(tmp, "count-artifact-opens.cjs");
            fs.writeFileSync(
                counter,
                "const fs = require(\"fs\");\n" +
                "const openSync = fs.openSync;\n" +
                "const readFileSync = fs.readFileSync;\n" +
                "let opens = 0;\n" +
                "const isArtifact = (file) => typeof file === \"string\" && file.endsWith(\".pkl\");\n" +
                "fs.openSync = function (file, ...rest) { if (isArtifact(file)) opens++; return openSync.call(this, file, ...rest); };\n" +
                "fs.readFileSync = function (file, ...rest) { if (isArtifact(file)) opens++; return readFileSync.call(this, file, ...rest); };\n" +
                "process.on(\"exit\", () => process.stdout.write(\"artifact opens: \" + opens + \"\\n\"));\n",
            );
            args.push("--require", counter);
        }
        const result = spawnSync(process.execPath, [...args, PREBUILD], { cwd: ROOT, env, encoding: "utf-8" });
        const manifestPath = path.join(outDir, ".prebuild-manifest.json");
        const run: Run = {
            code: result.status,
            output: (result.stdout || "") + (result.stderr || ""),
            manifest: fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, "utf-8")) : null,
            sourceReports: reportsDir,
            outDir,
        };
        options.inspect?.(run);
        return run;
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
}

const contracts = (run: Run) => run.manifest?.prediction_model_contracts as Contracts;
const activeReleases = (run: Run) => {
    if (!run.manifest) throw new Error("prebuild wrote no manifest:\n" + run.output);
    return run.manifest.active_model_releases.variants;
};
const GATE_FAILED = "prediction model contract gate failed";

describe("prebuild model release gate", () => {
    it("derives the active IDs Python records from the original manifests", () => {
        const run = runPrebuild({
            cutoff: "2026-12-18",
            reports: { "2026-12-18": report("2026-12-18", ["upcoming"]) },
            inspect: ({ outDir }) => {
                const exported = fs.readFileSync(path.join(outDir, "models", MANIFEST_FILES.without_odds), "utf-8");
                expect(exported).toContain("<external>/universal_predictor.pkl");
                expect(exported).not.toContain("someone");
            },
        });

        expect(run.code).toBe(0);
        const active = activeReleases(run);
        expect(active.without_odds).toMatchObject({ artifact_id: ACTIVE.without_odds, artifact_id_source: "legacy" });
        expect(active.with_odds).toMatchObject({ artifact_id: ACTIVE.with_odds, artifact_id_source: "legacy" });
        expect(contracts(run)).toMatchObject({ stale_unfinished: [], stale_unfinished_historical: [], unverified_unfinished: [] });
    });

    it("keeps explicit pointer IDs and derives legacy-file IDs from the artifact", () => {
        const explicitManifest = JSON.stringify({ artifact_id: "model-explicit00000000000a", created_at: "2026-12-01" });
        const legacyFile = vector("legacy file fallback");
        const run = runPrebuild({
            cutoff: "2026-12-18",
            manifests: { without_odds: null, with_odds: legacyFile.manifest_text },
            files: {
                "active_without_odds.json": JSON.stringify({
                    variant: "without_odds",
                    artifact_id: "model-explicit00000000000a",
                    artifact: "releases/a/universal_predictor.pkl",
                    manifest: "releases/a/universal_predictor.pkl.manifest.json",
                }),
                "releases/a/universal_predictor.pkl": "artifact",
                "releases/a/universal_predictor.pkl.manifest.json": explicitManifest,
                "universal_predictor_with_odds.pkl": Buffer.from(legacyFile.artifact_base64 as string, "base64"),
            },
            reports: {
                "2026-12-18": report("2026-12-18", ["upcoming"], {
                    ids: { without_odds: "model-explicit00000000000a", with_odds: legacyFile.expected_artifact_id as string },
                }),
            },
        });

        expect(run.code).toBe(0);
        const active = activeReleases(run);
        expect(active.without_odds).toMatchObject({ artifact_id: "model-explicit00000000000a", artifact_id_source: "explicit" });
        expect(active.with_odds).toMatchObject({
            artifact_id: legacyFile.expected_artifact_id,
            artifact_id_source: "legacy-file",
        });
    });

    it("still rejects an active pointer whose ID does not match its manifest", () => {
        const run = runPrebuild({
            cutoff: "2026-12-18",
            files: {
                "active_with_odds.json": JSON.stringify({
                    variant: "with_odds",
                    artifact_id: "model-pointer",
                    artifact: "universal_predictor_with_odds.pkl",
                    manifest: MANIFEST_FILES.with_odds,
                }),
                "universal_predictor_with_odds.pkl": "artifact",
            },
            reports: { "2026-12-18": report("2026-12-18", ["upcoming"]) },
        });

        expect(run.code).not.toBe(0);
        expect(run.output).toContain("active model pointer artifact ID does not match its manifest: with_odds");
    });

    it("blocks unfinished reports after only one model rotates", () => {
        const run = runPrebuild({
            cutoff: "2026-12-18",
            manifests: { with_odds: ROTATED_WITH_ODDS.manifest_text },
            reports: { "2026-12-18": report("2026-12-18", ["upcoming"]) },
        });

        expect(run.code).not.toBe(0);
        expect(run.output).toContain(GATE_FAILED + ": mixed unfinished=0, stale unfinished=1, degraded unfinished=0");
    });

    it("warns instead of blocking for a past day whose only open matches are unknown", () => {
        const run = runPrebuild({
            cutoff: "2026-12-18",
            reports: {
                "2026-12-17": report("2026-12-17", ["finished", "unknown", "postponed", "canceled", "unknown"], { ids: OLD }),
                "2026-12-18": report("2026-12-18", ["upcoming"]),
            },
        });

        expect(run.code).toBe(0);
        expect(contracts(run).stale_unfinished).toEqual([]);
        expect(contracts(run).stale_unfinished_historical).toEqual([
            { date: "2026-12-17", variants: ["without_odds", "with_odds"], unknown_matches: 2 },
        ]);
        expect(contracts(run).consistent).toBe(2);
        expect(run.output).toMatch(/warning: .*2026-12-17 \(without_odds, with_odds; unknown=2\)/);
    });

    it.each([
        ["today", "2026-12-18"],
        ["tomorrow", "2026-12-19"],
    ])("blocks the same report dated %s", (_label, date) => {
        const run = runPrebuild({
            now: "2026-12-18T10:00:00Z",
            reports: { [date]: report(date, ["finished", "unknown"], { ids: OLD }) },
        });

        expect(run.code).not.toBe(0);
        expect(run.output).toContain("stale unfinished=1");
    });

    it.each([
        ["an upcoming match", ["finished", "unknown", "upcoming"]],
        ["an in-progress match", ["unknown", "inprogress"]],
        ["a match without status", ["unknown", null]],
        ["an unrecognized match status", ["unknown", "suspended"]],
        ["no matches", []],
        ["no unknown match", ["finished", "postponed"]],
    ])("blocks a past report with %s", (_label, statuses) => {
        const run = runPrebuild({
            cutoff: "2026-12-18",
            reports: { "2026-12-17": report("2026-12-17", statuses as Array<string | null>, { ids: OLD }) },
        });

        expect(run.code).not.toBe(0);
        expect(run.output).toContain("stale unfinished=1");
    });

    it.each([
        ["a missing date", null],
        ["a date that disagrees with its folder", "2026-12-16"],
        ["a malformed date", "17.12.2026"],
    ])("blocks a past report with %s", (_label, dateField) => {
        const run = runPrebuild({
            cutoff: "2026-12-18",
            reports: { "2026-12-17": report("2026-12-17", ["finished", "unknown"], { ids: OLD, dateField }) },
        });

        expect(run.code).not.toBe(0);
        expect(run.output).toContain("stale unfinished=1");
    });

    it("keeps mixed and degraded contracts blocking even when only unknown matches remain", () => {
        const mixed = runPrebuild({
            cutoff: "2026-12-18",
            reports: { "2026-12-17": report("2026-12-17", ["finished", "unknown"], { ids: OLD, release: "mixed" }) },
        });
        const degraded = runPrebuild({
            cutoff: "2026-12-18",
            reports: { "2026-12-17": report("2026-12-17", ["finished", "unknown"], { ids: OLD, quality: "degraded" }) },
        });

        expect(mixed.code).not.toBe(0);
        expect(mixed.output).toContain("mixed unfinished=1, stale unfinished=0, degraded unfinished=0");
        expect(degraded.code).not.toBe(0);
        expect(degraded.output).toContain("mixed unfinished=0, stale unfinished=1, degraded unfinished=1");
    });

    it("uses the frozen data cutoff as the reference day", () => {
        const before = runPrebuild({
            cutoff: "2026-12-10",
            reports: { "2026-12-09": report("2026-12-09", ["finished", "unknown"], { ids: OLD }) },
        });
        const same = runPrebuild({
            cutoff: "2026-12-10",
            reports: { "2026-12-10": report("2026-12-10", ["finished", "unknown"], { ids: OLD }) },
        });

        expect(before.code).toBe(0);
        expect(contracts(before).stale_unfinished_historical).toEqual([
            { date: "2026-12-09", variants: ["without_odds", "with_odds"], unknown_matches: 1 },
        ]);
        expect(same.code).not.toBe(0);
    });

    it("switches the reference day at midnight in Warsaw, not UTC", () => {
        const reports = { "2026-12-17": report("2026-12-17", ["finished", "unknown"], { ids: OLD }) };
        const afterWarsawMidnight = runPrebuild({ now: "2026-12-17T23:30:00Z", reports });
        const beforeWarsawMidnight = runPrebuild({ now: "2026-12-17T22:30:00Z", reports });

        expect(afterWarsawMidnight.code).toBe(0);
        expect(contracts(afterWarsawMidnight).stale_unfinished_historical).toHaveLength(1);
        expect(beforeWarsawMidnight.code).not.toBe(0);
    });

    it("copies the reopened report unchanged and drops the warning once the result arrives", () => {
        const unfinished = report("2026-12-16", ["finished", "unknown"], { ids: OLD });
        const first = runPrebuild({
            cutoff: "2026-12-18",
            reports: { "2026-12-16": unfinished },
            inspect: ({ sourceReports, outDir }) => {
                const name = "2026-12-16/predictions_unfinished.json";
                expect(fs.readdirSync(path.join(outDir, "reports", "2026-12-16"))).toEqual(["predictions_unfinished.json"]);
                expect(fs.readFileSync(path.join(outDir, "reports", name))).toEqual(fs.readFileSync(path.join(sourceReports, name)));
            },
        });
        const settled = runPrebuild({
            cutoff: "2026-12-18",
            reports: { "2026-12-16": report("2026-12-16", ["finished", "finished"], { ids: OLD, status: "finished" }) },
        });

        expect(first.code).toBe(0);
        expect(contracts(first).stale_unfinished_historical).toHaveLength(1);
        expect(settled.code).toBe(0);
        expect(contracts(settled)).toMatchObject({ stale_unfinished: [], stale_unfinished_historical: [] });
    });

    it("marks a report as unverified when the active ID cannot be derived", () => {
        const run = runPrebuild({
            cutoff: "2026-12-18",
            manifests: { with_odds: "{}" },
            reports: { "2026-12-18": report("2026-12-18", ["upcoming"]) },
        });

        expect(run.code).toBe(0);
        expect(run.manifest?.active_model_releases.variants.with_odds).toMatchObject({
            artifact_id: null,
            artifact_id_source: "unverifiable",
        });
        expect(contracts(run).unverified_unfinished).toEqual([
            { date: "2026-12-18", variants: ["with_odds"], missing_report_id: [], unverifiable_active_id: ["with_odds"] },
        ]);
        expect(contracts(run).stale_unfinished).toEqual([]);
        expect(run.output).toMatch(/warning: .*cannot be verified.*2026-12-18 \(with_odds\)/);
    });

    it("keeps blocking a past stale report when another variant cannot be verified", () => {
        const run = runPrebuild({
            cutoff: "2026-12-18",
            manifests: { with_odds: "{}" },
            reports: {
                "2026-12-17": report("2026-12-17", ["finished", "unknown"], {
                    ids: { without_odds: OLD.without_odds, with_odds: ACTIVE.with_odds },
                }),
            },
        });

        expect(run.code).not.toBe(0);
        expect(run.output).toContain(GATE_FAILED + ": mixed unfinished=0, stale unfinished=1, degraded unfinished=0");
        expect(run.output).toContain("stale unfinished report: 2026-12-17 (without_odds; unverified: with_odds)");
    });

    it.each([
        ["legacy prediction quality", "legacy"],
        ["no prediction quality", null],
    ])("keeps blocking a past stale report with %s", (_label, quality) => {
        const run = runPrebuild({
            cutoff: "2026-12-18",
            reports: { "2026-12-17": report("2026-12-17", ["finished", "unknown"], { ids: OLD, quality }) },
        });

        expect(run.code).not.toBe(0);
        expect(run.output).toContain("stale unfinished=1");
    });

    it("marks a consistent report variant without an artifact ID as unverified, but not a legacy report", () => {
        const run = runPrebuild({
            cutoff: "2026-12-18",
            reports: {
                "2026-12-17": report("2026-12-17", ["upcoming"], { ids: { without_odds: null, with_odds: null }, release: "legacy" }),
                "2026-12-18": report("2026-12-18", ["upcoming"], { ids: { without_odds: ACTIVE.without_odds, with_odds: null } }),
            },
        });

        expect(run.code).toBe(0);
        expect(contracts(run).legacy).toBe(1);
        expect(contracts(run).unverified_unfinished).toEqual([
            { date: "2026-12-18", variants: ["with_odds"], missing_report_id: ["with_odds"], unverifiable_active_id: [] },
        ]);
    });

    it("keeps blocking a past stale report when a variant has no artifact ID", () => {
        const run = runPrebuild({
            cutoff: "2026-12-18",
            reports: {
                "2026-12-17": report("2026-12-17", ["finished", "unknown"], { ids: { without_odds: OLD.without_odds, with_odds: null } }),
            },
        });

        expect(run.code).not.toBe(0);
        expect(run.output).toContain("stale unfinished report: 2026-12-17 (without_odds; unverified: with_odds)");
    });

    it("reports an unreadable active pointer instead of silently using the default model", () => {
        const run = runPrebuild({
            cutoff: "2026-12-18",
            files: { "active_with_odds.json": "{\"variant\": \"with_odds\"," },
            reports: { "2026-12-18": report("2026-12-18", ["upcoming"]) },
        });

        expect(run.code).toBe(0);
        const pointerIssue = expect.stringMatching(/not readable JSON.*default artifact/);
        expect(run.manifest?.active_model_releases.variants.with_odds).toMatchObject({
            artifact_id: ACTIVE.with_odds,
            artifact_id_source: "legacy",
            pointer_issue: pointerIssue,
        });
        expect(contracts(run).pointer_issues).toEqual([{ variant: "with_odds", issue: pointerIssue }]);
        expect(run.output).toMatch(/warning: active model pointer problems: with_odds/);
    });

    it("reports an active pointer whose manifest is missing as unverifiable", () => {
        const run = runPrebuild({
            cutoff: "2026-12-18",
            files: {
                "active_with_odds.json": JSON.stringify({
                    variant: "with_odds",
                    artifact_id: "model-missing",
                    artifact: "releases/b/universal_predictor_with_odds.pkl",
                    manifest: "releases/b/universal_predictor_with_odds.pkl.manifest.json",
                }),
            },
            reports: { "2026-12-18": report("2026-12-18", ["upcoming"]) },
        });

        expect(run.code).toBe(0);
        const pointerIssue = expect.stringMatching(/missing or unreadable manifest/);
        expect(run.manifest?.active_model_releases.variants.with_odds).toMatchObject({
            artifact_id: null,
            artifact_id_source: "unverifiable",
            pointer_issue: pointerIssue,
        });
        expect(contracts(run).pointer_issues).toEqual([{ variant: "with_odds", issue: pointerIssue }]);
        expect(contracts(run).unverified_unfinished).toEqual([
            { date: "2026-12-18", variants: ["with_odds"], missing_report_id: [], unverifiable_active_id: ["with_odds"] },
        ]);
    });

    it.each([
        ["a pointer for another variant", { variant: "without_odds" }, "active model pointer variant mismatch: with_odds"],
        ["an artifact outside the models directory", { artifact: "../outside.pkl" }, "references a missing or unsafe artifact: with_odds"],
    ])("still rejects %s", (_label, override, message) => {
        const run = runPrebuild({
            cutoff: "2026-12-18",
            manifests: { with_odds: JSON.stringify({ artifact_id: "model-pointer", created_at: "t" }) },
            files: {
                "active_with_odds.json": JSON.stringify({
                    variant: "with_odds",
                    artifact_id: "model-pointer",
                    artifact: "universal_predictor_with_odds.pkl",
                    manifest: MANIFEST_FILES.with_odds,
                    ...override,
                }),
                "universal_predictor_with_odds.pkl": "artifact",
            },
            reports: { "2026-12-18": report("2026-12-18", ["upcoming"]) },
        });

        expect(run.code).not.toBe(0);
        expect(run.output).toContain(message);
    });

    describe("active pointer artifact checksum", () => {
        const CANDIDATE = "releases/c/universal_predictor_with_odds.pkl";
        const candidateBytes = Buffer.alloc(3 * 1024 * 1024 + 17, 7);
        const sha256 = (content: Buffer) => crypto.createHash("sha256").update(content).digest("hex");
        const runCandidate = (artifactSha256: string | undefined, artifact: Record<string, Buffer | string>) =>
            runPrebuild({
                cutoff: "2026-12-18",
                files: {
                    "active_with_odds.json": JSON.stringify({
                        variant: "with_odds",
                        artifact_id: "model-candidate",
                        artifact: CANDIDATE,
                        manifest: CANDIDATE + ".manifest.json",
                    }),
                    [CANDIDATE + ".manifest.json"]: JSON.stringify({
                        artifact_id: "model-candidate",
                        created_at: "2026-12-18",
                        ...(artifactSha256 === undefined ? {} : { artifact_sha256: artifactSha256 }),
                    }),
                    ...artifact,
                },
                reports: {
                    "2026-12-18": report("2026-12-18", ["upcoming"], {
                        ids: { without_odds: ACTIVE.without_odds, with_odds: "model-candidate" },
                    }),
                },
            });

        it("accepts a candidate whose streamed checksum matches its manifest", () => {
            const run = runCandidate(sha256(candidateBytes), { [CANDIDATE]: candidateBytes });

            expect(run.code).toBe(0);
            expect(run.manifest?.active_model_releases.variants.with_odds).toMatchObject({
                artifact_id: "model-candidate",
                artifact_id_source: "explicit",
            });
        });

        it.each([
            ["another file's checksum", sha256(Buffer.from("other artifact"))],
            ["an uppercase checksum, which Python compares literally", sha256(candidateBytes).toUpperCase()],
        ])("stops the build on %s", (_label, artifactSha256) => {
            const run = runCandidate(artifactSha256, { [CANDIDATE]: candidateBytes });

            expect(run.code).not.toBe(0);
            expect(run.manifest).toBeNull();
            expect(run.output).toContain("active model pointer artifact checksum does not match its manifest: with_odds");
        });

        it("keeps accepting older manifests without a checksum", () => {
            const run = runCandidate(undefined, { [CANDIDATE]: candidateBytes });

            expect(run.code).toBe(0);
            expect(run.manifest?.active_model_releases.variants.with_odds).toMatchObject({ artifact_id: "model-candidate" });
        });

        it("stops the build when the pointer names a directory", () => {
            const run = runCandidate(sha256(candidateBytes), { [CANDIDATE + "/part"]: candidateBytes });

            expect(run.code).not.toBe(0);
            expect(run.output).toContain("active model pointer references a missing or unsafe artifact: with_odds");
        });
    });

    describe("default model artifact checksum", () => {
        const ARTIFACT_FILES = {
            without_odds: "universal_predictor.pkl",
            with_odds: "universal_predictor_with_odds.pkl",
        };
        const artifactBytes = Buffer.alloc(2 * 1024 * 1024 + 5, 3);
        const sha256 = (content: Buffer) => crypto.createHash("sha256").update(content).digest("hex");
        const manifestWith = (base: string, artifactSha256?: string) =>
            JSON.stringify({ ...JSON.parse(base.replace(/NaN|Infinity/g, "0")), artifact_sha256: artifactSha256 });
        const withOddsManifest = (artifactSha256?: string) =>
            artifactSha256 === undefined ? WITH_ODDS.manifest_text : manifestWith(WITH_ODDS.manifest_text, artifactSha256);
        const todayReport = { "2026-12-18": report("2026-12-18", ["upcoming"]) };

        it("verifies a matching checksum of the default artifact once", () => {
            const run = runPrebuild({
                cutoff: "2026-12-18",
                countArtifactOpens: true,
                manifests: { with_odds: withOddsManifest(sha256(artifactBytes)) },
                files: { [ARTIFACT_FILES.with_odds]: artifactBytes },
                reports: todayReport,
            });

            expect(run.code).toBe(0);
            expect(run.manifest?.active_model_releases.variants.with_odds).toMatchObject({
                artifact_id: ACTIVE.with_odds,
                artifact_integrity: "verified",
            });
            expect(run.output).toContain("artifact opens: 1");
        });

        it.each(["without_odds", "with_odds"] as const)("stops the build when the %s default artifact checksum differs", (variant) => {
            const base = variant === "with_odds" ? WITH_ODDS.manifest_text : WITHOUT_ODDS.manifest_text;
            const run = runPrebuild({
                cutoff: "2026-12-18",
                manifests: { [variant]: manifestWith(base, sha256(Buffer.from("other artifact"))) },
                files: { [ARTIFACT_FILES[variant]]: artifactBytes },
                reports: todayReport,
            });

            expect(run.code).not.toBe(0);
            expect(run.manifest).toBeNull();
            expect(run.output).toContain("default model artifact checksum does not match its manifest: " + variant);
        });

        it("checks the default artifact chosen after an unreadable pointer", () => {
            const run = runPrebuild({
                cutoff: "2026-12-18",
                manifests: { with_odds: withOddsManifest(sha256(Buffer.from("other artifact"))) },
                files: { "active_with_odds.json": "{broken", [ARTIFACT_FILES.with_odds]: artifactBytes },
                reports: todayReport,
            });

            expect(run.code).not.toBe(0);
            expect(run.output).toContain("default model artifact checksum does not match its manifest: with_odds");
        });

        it("hashes a legacy-file artifact once for both its ID and its checksum", () => {
            const run = runPrebuild({
                cutoff: "2026-12-18",
                countArtifactOpens: true,
                manifests: { with_odds: JSON.stringify({ version: 2, artifact_sha256: sha256(artifactBytes) }) },
                files: { [ARTIFACT_FILES.with_odds]: artifactBytes },
                reports: {
                    "2026-12-18": report("2026-12-18", ["upcoming"], {
                        ids: { without_odds: ACTIVE.without_odds, with_odds: "legacy-file-" + sha256(artifactBytes).slice(0, 16) },
                    }),
                },
            });

            expect(run.code).toBe(0);
            expect(run.manifest?.active_model_releases.variants.with_odds).toMatchObject({
                artifact_id: "legacy-file-" + sha256(artifactBytes).slice(0, 16),
                artifact_integrity: "verified",
            });
            expect(run.output).toContain("artifact opens: 1");
        });

        it("keeps older manifests without a checksum", () => {
            const run = runPrebuild({
                cutoff: "2026-12-18",
                files: { [ARTIFACT_FILES.with_odds]: artifactBytes },
                reports: todayReport,
            });

            expect(run.code).toBe(0);
            expect(run.manifest?.active_model_releases.variants.with_odds).toMatchObject({
                artifact_id: ACTIVE.with_odds,
                artifact_integrity: "not_declared",
            });
        });

        it("builds from metadata alone without claiming a verified artifact", () => {
            const run = runPrebuild({
                cutoff: "2026-12-18",
                manifests: { with_odds: withOddsManifest(sha256(artifactBytes)) },
                reports: todayReport,
            });

            expect(run.code).toBe(0);
            expect(run.manifest?.active_model_releases.variants.with_odds).toMatchObject({
                artifact_id: ACTIVE.with_odds,
                artifact_integrity: "unchecked",
                artifact_integrity_issue: expect.stringMatching(/not present/),
            });
            expect(run.output).toMatch(/with_odds: .*checksum not checked/);
        });

        it("stops the build when a directory replaces the default artifact", () => {
            const run = runPrebuild({
                cutoff: "2026-12-18",
                manifests: { with_odds: withOddsManifest(sha256(artifactBytes)) },
                files: { [ARTIFACT_FILES.with_odds + "/part"]: artifactBytes },
                reports: todayReport,
            });

            expect(run.code).not.toBe(0);
            expect(run.output).toContain("default model artifact is not a regular file: with_odds");
        });
    });
});
