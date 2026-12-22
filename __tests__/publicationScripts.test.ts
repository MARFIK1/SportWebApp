import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { rawMatch, reportMatch } from "./helpers/publication";
import publicationIndex from "../scripts/lib/publication-index.cjs";

const { ymdInZone } = publicationIndex as unknown as { ymdInZone: (instant: Date) => string };
const past = (days: number) => ymdInZone(new Date(Date.now() - days * 24 * 60 * 60 * 1000));
const [played, earlier, next] = [past(5), past(12), past(-2)];
const planned = { status: "upcoming", actual_score: null, home_score: null, away_score: null };

let base: string;
let root: string;
let stub: string;

const write = (file: string, body: unknown) => {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, typeof body === "string" ? body : JSON.stringify(body));
};
const report = (date: string) => `SofascoreData/reports/${date}/predictions_finished.json`;
const league = "SofascoreData/data/league/england/premier_league/raw/all_seasons.json";
const recorded = (name: string) => {
    const file = path.join(stub, name);
    return fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [];
};

function run(script: string, ...args: string[]) {
    return runWith({ SPORTWEBAPP_PUBLICATION_DIR: path.join(base, "state") }, script, ...args);
}

function runWith(extra: Record<string, string>, script: string, ...args: string[]) {
    const env = {
        ...extra,
        PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: path.join(base, "temp"), TMP: path.join(base, "temp"), TMPDIR: path.join(base, "temp"),
        PUBLICATION_STUB_DIR: stub, NODE_OPTIONS: `--require "${path.resolve("__tests__/helpers/publicationStub.cjs").replaceAll("\\", "/")}"`,
    } as unknown as NodeJS.ProcessEnv;
    const { status, stdout, stderr } = spawnSync(process.execPath, [path.join(root, "scripts", script), ...args], { cwd: root, env, encoding: "utf8" });
    return { status, output: stdout + stderr };
}

beforeEach(() => {
    // On macOS the temporary folder is a symlink, but the scripts see the checkout under its real path.
    base = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "publication-scripts-"));
    [root, stub] = [path.join(base, "site"), path.join(base, "stub")];
    for (const dir of ["site", "stub", "temp"]) fs.mkdirSync(path.join(base, dir));
    fs.cpSync("scripts", path.join(root, "scripts"), { recursive: true });
    write("package.json", "{}");
    write(".vercel/project.json", { projectId: "project", orgId: "team" });
    write(report(played), { date: played, status: "finished", matches: [reportMatch(1), reportMatch(2)] });
    write(report(earlier), { date: earlier, status: "finished", matches: [reportMatch(3)] });
    write(`SofascoreData/reports/${next}/predictions_unfinished.json`, { date: next, status: "unfinished", matches: [reportMatch(4, planned)] });
    write(league, { metadata: {}, matches: [
        rawMatch(1, { date: played }), rawMatch(2, { date: played }), rawMatch(3, { date: earlier }), rawMatch(4, { ...planned, date: next }),
    ] });
    write("SofascoreData/data/cups/england/fa_cup/raw/all_seasons.json", { metadata: {}, matches: [rawMatch(100, { date: earlier })] });

    expect(run("build-prod.mjs")).toMatchObject({ status: 0 });
    expect(run("publication.mjs", "init", "--from", path.join(base, "temp", "sportwebapp-data-build"))).toMatchObject({ status: 0 });
});
afterEach(() => { fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

describe("real build and deploy scripts", () => {
    it("publish a snapshot that only gained data", () => {
        write(`SofascoreData/reports/${next}/predictions_unfinished.json`, { date: next, status: "unfinished", matches: [reportMatch(4, planned), reportMatch(5, planned)] });
        expect(run("build-prod.mjs").status).toBe(0);
        expect(run("vercel-deploy.mjs", "--dry-run")).toMatchObject({ status: 0, output: expect.stringContaining("would be published") });
        expect(recorded("vercel")).toEqual([]);

        const { status, output } = run("vercel-deploy.mjs");
        expect([status, output]).toEqual([0, expect.stringContaining("done. production: https://")]);
        const { id } = JSON.parse(fs.readFileSync(path.join(stub, "marker.json"), "utf8"));
        expect(recorded("vercel")).toEqual([
            "npx --yes vercel link --yes --project sport-web-app --scope sportwebapp-project",
            `npx --yes vercel deploy --prod --yes --meta publicationId=${id} --scope sportwebapp-project`,
        ]);
        expect(run("publication.mjs", "status").output).toContain(`published: ${id}`);
        expect(fs.readdirSync(path.join(base, "temp")).filter((name) => name.startsWith("sportwebapp-vercel-"))).toEqual([]);
    });

    it("keep the state outside the checkout and the build receipt with the build", () => {
        expect(run("build-prod.mjs").status).toBe(0);
        expect(run("vercel-deploy.mjs").status).toBe(0);
        expect(fs.existsSync(path.join(base, "state", "current.json"))).toBe(true);
        expect(fs.existsSync(path.join(root, "next-build", "publication-build.json"))).toBe(true);
        expect(fs.readdirSync(root).sort()).toEqual([".vercel", "SofascoreData", "next-build", "package.json", "scripts"]);
    });

    it.each([
        ["inside the checkout", () => path.join(root, ".publication")],
        ["inside the temporary folder", () => path.join(base, "temp", "publication")],
    ])("refuse a state folder %s", (_name, dir) => {
        for (const [script, ...args] of [["vercel-deploy.mjs"], ["publication.mjs", "status"]]) {
            const { status, output } = runWith({ SPORTWEBAPP_PUBLICATION_DIR: dir() }, script, ...args);
            expect([status, output]).toEqual([1, expect.stringContaining(dir())]);
        }
        expect(fs.existsSync(dir())).toBe(false);
        expect(recorded("vercel")).toEqual([]);
    });

    it("keep the state in ProgramData by default on Windows", () => {
        const programData = path.join(base, "programdata");
        const { status, output } = runWith({ ProgramData: programData }, "publication.mjs", "status");
        expect([status, output]).toEqual([0, expect.stringContaining(path.join(programData, "SportWebApp", "publication"))]);
    });

    it("ask for a state folder when the system has no default one", () => {
        for (const [script, ...args] of [["vercel-deploy.mjs"], ["publication.mjs", "status"]]) {
            const { status, output } = runWith({}, script, ...args);
            expect([status, output]).toEqual([1, expect.stringContaining("set SPORTWEBAPP_PUBLICATION_DIR")]);
        }
        expect(recorded("vercel")).toEqual([]);
    });

    const cut = (file: string) => write(file, fs.readFileSync(path.join(root, file), "utf8").slice(0, -20));
    const remove = (file: string) => fs.rmSync(path.join(root, file), { recursive: true });
    it.each([
        ["a truncated report", () => cut(report(played)), "FILE_INVALID"],
        ["an empty report", () => write(report(played), ""), "FILE_INVALID"],
        ["a missing report day", () => remove(`SofascoreData/reports/${played}`), "REPORT_MISSING"],
        ["both report variants", () => write(report(played).replace("finished", "unfinished"), { date: played, status: "unfinished", matches: [] }), "REPORT_AMBIGUOUS"],
        ["a report created again without its results", () => write(report(played), { date: played, status: "finished", matches: [reportMatch(1)] }), "MATCH_MISSING"],
        ["a missing competition", () => remove("SofascoreData/data/cups/england/fa_cup"), "RAW_RESULT_LOST"],
        ["no reports at all", () => remove("SofascoreData/reports"), "FILE_INVALID"],
    ])("block %s", (_name, damage, code) => {
        damage();
        expect(run("build-prod.mjs").status).toBe(0);
        const { status, output } = run("vercel-deploy.mjs");
        expect([status, output]).toEqual([20, expect.stringContaining(code)]);
        expect(recorded("vercel")).toEqual([]);
        // The desktop notification exists only on Windows.
        expect(recorded("notices")).toEqual(process.platform === "win32" ? [expect.stringContaining(code)] : []);
    });

    it("do not publish an old .data directory when the build output is gone", () => {
        fs.renameSync(path.join(base, "temp", "sportwebapp-data-build"), path.join(root, ".data"));
        const { status, output } = run("vercel-deploy.mjs");
        expect([status, output, recorded("vercel")]).toEqual([20, expect.stringContaining("BUILD_MISSING"), []]);
    });

    it("leave no finished build behind a failed prebuild", () => {
        cut(league);
        expect(run("build-prod.mjs").status).not.toBe(0);
        expect(run("vercel-deploy.mjs").output).toContain("BUILD_MISSING");
    });
});
