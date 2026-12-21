import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { FORECAST, find, findRaw, reportMatch, type Snapshot } from "./helpers/publication";
import { DAY_MS, LINK, Production, Site, tree, type Marker } from "./helpers/publicationSite";
import publicationBuild from "../scripts/lib/publication-build.cjs";
import publicationDeploy from "../scripts/lib/publication-deploy.cjs";

type Options = Record<string, unknown>;
type Finding = { id: string; code: string; level: string };
type Outcome = { exitCode: number; findings: Finding[] };
type Change = (data: Snapshot) => void;
const { startBuild } = publicationBuild as unknown as { startBuild: (receipt: string, dataDir: string) => { finish: () => void } };
const { acceptFindings, deploy, dryRun, initialize, EXIT } = publicationDeploy as unknown as {
    acceptFindings: (options: Options) => unknown;
    deploy: (options: Options) => Promise<Outcome>;
    dryRun: (options: Options) => Promise<Outcome>;
    initialize: (options: Options) => Promise<{ id: string }>;
    EXIT: Record<"OK" | "FAILED" | "BLOCKED" | "UNCONFIRMED", number>;
};

const day = "2026-12-10";
const reportFile = `reports/${day}/predictions_finished.json`;
let site: Site;
let production: Production;
let markerUrl: string;
let clock: number;
let calls: string[][];
let uploaded: Record<string, string>;
let lines: string[];
let notices: string[];
let onVercel: (command: string, staging: string) => void;

beforeEach(async () => {
    site = new Site();
    production = new Production();
    markerUrl = await production.open();
    clock = Date.parse("2026-12-19T22:35:00.000Z");
    [calls, uploaded, lines, notices] = [[], {}, [], []];
    onVercel = () => {};
    site.writeData();
});
afterEach(async () => {
    await production.close();
    site.remove();
});

const publishFrom = (staging: string) => {
    production.marker = JSON.parse(fs.readFileSync(path.join(staging, "public", "publication.json"), "utf8"));
};

function writeLink(staging: string) {
    fs.mkdirSync(path.join(staging, ".vercel"), { recursive: true });
    fs.writeFileSync(path.join(staging, ".vercel", "project.json"), LINK);
}

function runVercel(args: string[], staging: string) {
    calls.push(args);
    if (args[0] === "link") writeLink(staging);
    onVercel(args[0], staging);
    if (args[0] === "deploy") {
        uploaded = tree(staging);
        publishFrom(staging);
    }
}

const options = (extra: Options = {}): Options => ({
    root: site.root,
    stateDir: site.state,
    buildReceipt: site.receipt,
    markerUrl,
    now: () => clock,
    wait: { timeoutMs: 150, intervalMs: 10, failedTimeoutMs: 40 },
    log: (line: string) => lines.push(line),
    notify: (text: string) => notices.push(text),
    runVercel,
    ...extra,
});

const build = () => startBuild(site.receipt, site.dataDir).finish();
const init = (extra: Options = {}) => initialize(options({ from: site.dataDir, ...extra }));
const publish = (extra: Options = {}) => deploy(options(extra));
const codes = (outcome: Outcome) => outcome.findings.filter((item) => item.level === "block").map((item) => item.code);
const deploys = () => calls.filter(([command]) => command === "deploy").length;

function tomorrow(change?: Change) {
    clock += DAY_MS;
    site.tomorrow(change);
    build();
}

async function ready(change?: Change) {
    await init();
    tomorrow(change);
}

async function publishedOnce() {
    await ready();
    expect((await publish()).exitCode).toBe(EXIT.OK);
    calls = [];
}

const loseResult: Change = (data) => { find(data, 2).actual_score = null; };
const restoreResult: Change = (data) => { find(data, 2).actual_score = "2-1"; };

describe("first baseline", () => {
    it("does not publish without an explicit baseline, even when production has no marker", async () => {
        build();
        const outcome = await publish();
        expect([outcome.exitCode, codes(outcome), calls]).toEqual([EXIT.BLOCKED, ["BASELINE_MISSING"], []]);
        expect(site.read("current.json")).toBeNull();
    });

    it("publishes after the baseline is initialised", async () => {
        const { id } = await init();
        expect(site.read("current.json")).toMatchObject({ id, source: "init" });
        tomorrow();
        const outcome = await publish();
        expect([outcome.exitCode, codes(outcome)]).toEqual([EXIT.OK, []]);
        expect(site.read("current.json")).toMatchObject({ id: production.marker?.id, source: "deploy" });
        expect(site.read("attempts.json")).toEqual([]);
    });

    it("refuses a snapshot that lost report days after it was built", async () => {
        fs.rmSync(path.join(site.dataDir, "reports", day), { recursive: true });
        await expect(init()).rejects.toThrow(day);
        expect(site.read("current.json")).toBeNull();
    });

    it("refuses a snapshot that lost one file of a report day", async () => {
        fs.writeFileSync(path.join(site.reports, day, "lineups.json"), "{}");
        await expect(init()).rejects.toThrow(`${day}/lineups.json`);
        expect(site.read("current.json")).toBeNull();
    });

    it("refuses a copy of the reports that differs from the snapshot it indexed", async () => {
        const freeBytes = () => {
            fs.appendFileSync(path.join(site.dataDir, reportFile), " ");
            return Number.MAX_SAFE_INTEGER;
        };
        await expect(init({ freeBytes })).rejects.toThrow("changed while it was saved");
        expect(site.read("current.json")).toBeNull();
    });

    (process.platform === "win32" ? it : it.skip)("waits until the scheduled refresh releases its lock", async () => {
        const lock = path.join(site.root, "logs", "local-automation.lock");
        fs.writeFileSync(lock, "");
        const holder = spawn("powershell.exe", ["-NoProfile", "-Command",
            `$h = [IO.File]::Open('${lock}', 'OpenOrCreate', 'ReadWrite', 'None'); 'locked'; [Console]::In.ReadLine() | Out-Null; $h.Dispose()`]);
        await new Promise((resolve) => holder.stdout.once("data", resolve));
        try {
            await expect(init()).rejects.toThrow("scheduled refresh");
            expect(site.read("current.json")).toBeNull();
        } finally {
            holder.stdin.end("\n");
            await new Promise((resolve) => holder.once("exit", resolve));
        }
        await expect(init()).resolves.toMatchObject({ id: expect.any(String) });
    });

    it("refuses broken files, an existing baseline and unreadable production", async () => {
        const report = path.join(site.dataDir, reportFile);
        const body = fs.readFileSync(report, "utf8");
        fs.writeFileSync(report, body.slice(0, -9));
        await expect(init()).rejects.toThrow("unreadable JSON");
        fs.writeFileSync(report, body);
        production.down = true;
        await expect(init()).rejects.toThrow("production");
        production.down = false;
        const { id } = await init();
        await expect(init()).rejects.toThrow(id);
        await expect(init({ replaces: "another" })).rejects.toThrow(id);
        await expect(init({ replaces: id })).resolves.toEqual({ id });
    });

    it("replaces a lost baseline only with the published snapshot or an exact production id", async () => {
        await publishedOnce();
        const { id } = production.marker as Marker;
        fs.rmSync(site.state, { recursive: true });
        await expect(init()).resolves.toEqual({ id });
        fs.rmSync(site.state, { recursive: true });
        site.tomorrow();
        clock += DAY_MS;
        await expect(init()).rejects.toThrow(id);
        await expect(init({ replaces: id })).resolves.not.toEqual({ id });
        tomorrow();
        expect((await publish()).exitCode).toBe(EXIT.OK);
    });
});

describe("publication", () => {
    it("keeps the publication state out of the checkout", async () => {
        await publishedOnce();
        expect(Object.keys(tree(site.root)).filter((name) => /current\.json|index\.json\.gz|attempts\.json/.test(name))).toEqual([]);
        expect(site.read("current.json")).toMatchObject({ id: production.marker?.id });
        expect(site.receiptBody()).toMatchObject({ data_dir: site.dataDir });
    });

    it("uploads the checked snapshot and nothing from the local state", async () => {
        site.write(".data/old.json", "{}");
        await ready();
        let used = "";
        onVercel = (_command, staging) => { used = staging; };
        expect((await publish()).exitCode).toBe(EXIT.OK);
        const names = Object.keys(uploaded);
        expect(names).toEqual(expect.arrayContaining([".data/.prebuild-manifest.json", "app/page.tsx", "public/logo.png", "public/publication.json"]));
        expect(names.filter((name) => /\.publication|SofascoreData|\.env|^logs|old\.json/.test(name))).toEqual([]);
        expect(JSON.parse(Buffer.from(uploaded["public/publication.json"], "base64").toString())).toEqual({
            id: site.read("current.json").id, generated_at: "2026-12-20T22:30:00.000Z",
        });
        expect(fs.existsSync(path.join(site.root, "public", "publication.json"))).toBe(false);
        expect([path.dirname(used), fs.existsSync(used)]).toEqual([os.tmpdir(), false]);
    });

    it("keeps the last two published report sets", async () => {
        await publishedOnce();
        for (let round = 0; round < 2; round++) {
            tomorrow();
            expect((await publish()).exitCode).toBe(EXIT.OK);
        }
        const kept = fs.readdirSync(path.join(site.state, "snapshots")).sort();
        expect(kept).toHaveLength(2);
        expect(tree(path.join(site.state, "snapshots", kept[1], "reports"))).toEqual(tree(path.join(site.dataDir, "reports")));
    });

    it("publishes the same snapshot again and reports a failure of that run", async () => {
        await publishedOnce();
        expect((await publish()).exitCode).toBe(EXIT.OK);
        onVercel = (command) => { if (command === "deploy") throw new Error("deploy failed"); };
        expect((await publish()).exitCode).toBe(EXIT.FAILED);
    });

    it("stops a regression before Vercel and keeps the good baseline", async () => {
        await ready(loseResult);
        const before = tree(site.state);
        const outcome = await publish();
        expect([outcome.exitCode, codes(outcome), calls]).toEqual([EXIT.BLOCKED, ["RESULT_LOST"], []]);
        expect(tree(site.state)).toMatchObject(before);
        expect(site.read("blocked.json")).toMatchObject({ findings: [{ code: "RESULT_LOST", day }] });
        expect(lines.join("\n")).toContain("[PUBLICATION_BLOCKED]");
        expect(lines.join("\n")).toContain("Home 2 - Away 2");
    });

    it("does not let a blocked loss become normal, and clears the alarm after the repair", async () => {
        await ready(loseResult);
        await publish();
        tomorrow();
        expect(codes(await publish())).toEqual(["RESULT_LOST"]);
        tomorrow(restoreResult);
        expect((await publish()).exitCode).toBe(EXIT.OK);
        expect(site.read("blocked.json")).toBeNull();
    });
});

describe("snapshot of the current build", () => {
    it("ignores an old .data directory and asks for a build", async () => {
        await ready();
        fs.cpSync(site.dataDir, path.join(site.root, ".data"), { recursive: true });
        fs.rmSync(site.dataDir, { recursive: true });
        expect(codes(await publish())).toEqual(["BUILD_MISSING"]);
        fs.rmSync(site.receipt);
        expect(codes(await publish())).toEqual(["BUILD_MISSING"]);
        expect(calls).toEqual([]);
    });

    it("needs a finished build", async () => {
        await ready();
        startBuild(site.receipt, site.dataDir);
        expect(codes(await publish())).toEqual(["BUILD_MISSING"]);
    });

    it("notices files removed or replaced after the build", async () => {
        await ready();
        fs.rmSync(path.join(site.dataDir, "reports", day, "analysis.json"));
        expect(codes(await publish())).toEqual(["SNAPSHOT_CHANGED"]);
        site.data.generatedAt = "2026-06-23T14:01:40.369Z";
        site.data.raw["cups/england/fa_cup"].pop();
        site.writeData();
        expect(codes(await publish())).toContain("SNAPSHOT_CHANGED");
    });

    const accuracy = "models/accuracy_history.json";
    const accuracyOf = (correct: number) => JSON.stringify({ [day]: { correct, incorrect: 40 - correct, total: 40 } });
    const withAccuracy: Change = (data) => { data.files[accuracy] = accuracyOf(25); };
    const damages: Array<[string, string, (dir: string) => void]> = [
        ["a same-length change", accuracy, (dir) => fs.writeFileSync(path.join(dir, accuracy), accuracyOf(15))],
        ["an added file", "models/extra.json", (dir) => fs.writeFileSync(path.join(dir, "models/extra.json"), "{}")],
        ["a replaced file", reportFile, (dir) => fs.copyFileSync(path.join(dir, "reports/2026-12-20/predictions_unfinished.json"), path.join(dir, reportFile))],
        ["a deleted file", accuracy, (dir) => fs.rmSync(path.join(dir, accuracy))],
    ];

    it.each(damages)("blocks %s after the build", async (_name, file, damage) => {
        await ready(withAccuracy);
        const before = site.read("current.json");
        damage(site.dataDir);
        const outcome = await publish();
        expect([outcome.exitCode, codes(outcome), calls]).toEqual([EXIT.BLOCKED, ["SNAPSHOT_CHANGED"], []]);
        expect(lines.join("\n")).toContain(file);
        expect(site.read("current.json")).toEqual(before);
    });

    it.each(damages)("does not accept %s during the build", (_name, file, damage) => {
        site.data.files[accuracy] = accuracyOf(25);
        site.writeData();
        const running = startBuild(site.receipt, site.dataDir);
        damage(site.dataDir);
        expect(() => running.finish()).toThrow(file);
        expect(site.receiptBody()).toBeNull();
    });

    const inData = damages.map(([name, , damage]): [string, (staging: string) => void] =>
        [`${name} in the data`, (staging) => damage(path.join(staging, ".data"))]);
    it.each([
        ...inData,
        ["a same-length change of the code", (staging: string) => fs.writeFileSync(path.join(staging, "app/page.tsx"), "egap")],
        ["an added page", (staging: string) => fs.writeFileSync(path.join(staging, "app/extra.tsx"), "page")],
        ["another marker", (staging: string) => fs.writeFileSync(path.join(staging, "public/publication.json"), "{}")],
        ["a .gitignore that hides the data", (staging: string) => fs.appendFileSync(path.join(staging, ".gitignore"), "\n.data\n")],
        ["a shortened .gitignore", (staging: string) => fs.writeFileSync(path.join(staging, ".gitignore"), "")],
        ["a .vercelignore", (staging: string) => fs.writeFileSync(path.join(staging, ".vercelignore"), ".data\n")],
        ["an unknown file of the Vercel command", (staging: string) => fs.writeFileSync(path.join(staging, ".vercel", "output.json"), "{}")],
    ])("does not upload %s made after the check", async (_name, damage) => {
        await ready(withAccuracy);
        const before = site.read("current.json");
        onVercel = (command, staging) => { if (command === "link") damage(staging); };
        expect((await publish()).exitCode).toBe(EXIT.FAILED);
        expect([deploys(), site.read("current.json"), site.read("attempts.json")]).toEqual([0, before, []]);
    });

    it("accepts the files that the real Vercel link command writes", async () => {
        await ready();
        onVercel = (command, staging) => {
            if (command !== "link") return;
            fs.writeFileSync(path.join(staging, ".vercel", "README.txt"), "about this folder");
            fs.writeFileSync(path.join(staging, ".env.local"), "TOKEN=1");
            fs.appendFileSync(path.join(staging, ".gitignore"), "\n.vercel\n.env*\n");
        };
        expect((await publish()).exitCode).toBe(EXIT.OK);
    });

    it("fails a build whose snapshot lost files meanwhile", () => {
        const running = startBuild(site.receipt, site.dataDir);
        fs.rmSync(path.join(site.dataDir, "reports", day), { recursive: true });
        expect(() => running.finish()).toThrow("changed during the build");
        expect(site.receiptBody()).toBeNull();
    });

    it("does not upload a staging copy that lost files after the check", async () => {
        await ready();
        onVercel = (command, staging) => {
            if (command === "link") fs.rmSync(path.join(staging, ".data", "reports", day), { recursive: true });
        };
        expect((await publish()).exitCode).toBe(EXIT.FAILED);
        expect(deploys()).toBe(0);
    });

    it("gives copied files a fresh date so that a temp cleaner leaves them alone", async () => {
        await ready();
        const old = new Date("2026-11-01T00:00:00Z");
        const source = path.join(site.root, "app", "page.tsx");
        const report = path.join(site.dataDir, "reports", day, "analysis.json");
        for (const file of [source, report]) fs.utimesSync(file, old, old);
        build();
        const age = (file: string) => Date.now() - fs.statSync(file).mtimeMs;
        expect(age(report)).toBeLessThan(60_000);
        const ages: number[] = [];
        onVercel = (_command, staging) => { ages.push(age(path.join(staging, "app", "page.tsx"))); };
        await publish();
        expect(Math.max(...ages)).toBeLessThan(60_000);
        expect(age(source)).toBeGreaterThan(DAY_MS);
    });

    it("rejects a snapshot from the future", async () => {
        await ready();
        clock -= 2 * DAY_MS;
        expect(codes(await publish())).toEqual(["SNAPSHOT_FROM_FUTURE"]);
    });
});

describe("production marker", () => {
    it("waits while production still serves the old marker", async () => {
        await publishedOnce();
        const old = { status: 200, body: JSON.stringify(production.marker) };
        tomorrow();
        onVercel = (command) => { if (command === "deploy") production.queue.push(old, old, "drop", { status: 500, body: "" }, old); };
        expect((await publish()).exitCode).toBe(EXIT.OK);
        expect(site.read("current.json").id).toBe(production.marker?.id);
    });

    it("reads past caches", async () => {
        await publishedOnce();
        expect(new Set(production.requests.map(({ url }) => url)).size).toBe(production.requests.length);
        expect(production.requests.every(({ cache }) => cache === "no-cache")).toBe(true);
    });

    it.each(["old marker", "no answer"])("leaves the result open after a long %s and settles it next time", async (reason) => {
        await publishedOnce();
        const before = site.read("current.json");
        const old = production.marker;
        tomorrow();
        const published = await publish({
            runVercel: (args: string[], staging: string) => {
                runVercel(args, staging);
                if (args[0] !== "deploy") return;
                production.marker = old;
                production.down = reason === "no answer";
            },
        });
        expect(published.exitCode).toBe(EXIT.UNCONFIRMED);
        expect(site.read("current.json")).toEqual(before);
        expect(lines.join("\n")).toContain("[PUBLICATION_UNCONFIRMED]");

        const [{ id }] = site.read("attempts.json");
        production.down = false;
        production.marker = { id, generated_at: "2026-12-21T22:30:00.000Z" };
        tomorrow(loseResult);
        expect(codes(await publish())).toEqual(["RESULT_LOST"]);
        expect(site.read("current.json")).toMatchObject({ id });
        expect(site.read("attempts.json")).toEqual([]);
    });

    it("does not guess when production cannot be read", async () => {
        await ready();
        production.down = true;
        const outcome = await publish();
        expect([outcome.exitCode, calls]).toEqual([EXIT.UNCONFIRMED, []]);
    });

    it.each([
        ["an unknown id", { id: "unknown", generated_at: "2026-12-20T00:00:00.000Z" }],
        ["no marker after a publication", null],
    ])("stops on %s", async (_name, marker) => {
        await publishedOnce();
        production.marker = marker;
        tomorrow();
        const outcome = await publish();
        expect([outcome.exitCode, codes(outcome), calls]).toEqual([EXIT.BLOCKED, ["PRODUCTION_UNKNOWN"], []]);
    });

    it.each([[200, "<html></html>"], [200, "{}"], [401, ""], [503, ""]])("treats the answer %s %s as unreadable, not as missing", async (status, body) => {
        await ready();
        production.queue = Array.from({ length: 50 }, () => ({ status, body }));
        expect((await publish()).exitCode).toBe(EXIT.UNCONFIRMED);
        expect(calls).toEqual([]);
    });

    it("compares with the newest baseline after a manual rollback", async () => {
        await publishedOnce();
        const first = production.marker;
        tomorrow();
        await publish();
        production.marker = first;
        tomorrow(loseResult);
        const outcome = await publish();
        expect(outcome.findings.map((item) => item.code)).toEqual(["PRODUCTION_ROLLED_BACK", "RESULT_LOST"]);
        tomorrow(restoreResult);
        expect((await publish()).exitCode).toBe(EXIT.OK);
    });
});

describe("evidence over several publications", () => {
    const kickoff = (start: number, confirmedAt: number | null): Change => (data) => {
        Object.assign(find(data, 2), {
            start_timestamp: start,
            start_confirmation: confirmedAt === null ? null : { start_timestamp: start, confirmed_at: confirmedAt },
            prematch_forecasts: { before_lineups: { ...FORECAST, event_id: 2, recorded_at: "2026-12-10T19:00:00Z", kickoff_at: "2026-12-10T20:00:00Z" } },
        });
    };
    const start = async (change: Change) => {
        change(site.data);
        site.writeData();
        await init();
        tomorrow();
        expect((await publish()).exitCode).toBe(EXIT.OK);
        calls = [];
    };

    it.each([
        ["an older confirmation", 1796931800, "KICKOFF_CONFLICT"],
        ["no confirmation", null, "KICKOFF_LOST"],
    ])("does not count a late forecast again through a publication with %s", async (_name, confirmedAt, code) => {
        await start(kickoff(1796925600, 1796933800));
        const before = site.read("current.json");
        tomorrow(kickoff(1796925600, confirmedAt));
        const second = await publish();
        expect([second.exitCode, codes(second)]).toEqual([EXIT.BLOCKED, [code]]);
        tomorrow(kickoff(1796932800, 1796932800));
        const third = await publish();
        expect([third.exitCode, codes(third)]).toEqual([EXIT.BLOCKED, ["KICKOFF_CONFLICT"]]);
        expect([calls, site.read("current.json")]).toEqual([[], before]);

        tomorrow(kickoff(1796932800, 1796940000));
        const legal = await publish();
        expect([legal.exitCode, legal.findings.map((item) => item.code)]).toEqual([EXIT.OK, ["FORECAST_REQUALIFIED"]]);
    });

    it("does not publish a reversed shootout against the raw data", async () => {
        const shootout = (score: string): Change => (data) => {
            Object.assign(find(data, 2), { actual_score: "1-1", actual_penalty_score: score, decided_by_penalties: true });
            Object.assign(findRaw(data, 2), { home_score: 1, away_score: 1, home_score_pen: 4, away_score_pen: 2 });
        };
        await start(shootout("4-2"));
        const before = site.read("current.json");
        tomorrow(shootout("2-4"));
        const outcome = await publish();
        expect([outcome.exitCode, codes(outcome), calls]).toEqual([EXIT.BLOCKED, ["CORRECTION_CONFLICT"], []]);
        expect(site.read("current.json")).toEqual(before);
    });
});

describe("identity of a deployment", () => {
    const silent = (args: string[], staging: string) => {
        calls.push(args);
        if (args[0] === "link") writeLink(staging);
    };
    const dataOf = (id: string) => id.split("-").slice(0, 2).join("-");

    it("does not take the marker of the same data for the new deployment", async () => {
        await publishedOnce();
        const before = site.read("current.json");
        clock += 60_000;
        expect((await publish({ runVercel: silent })).exitCode).toBe(EXIT.UNCONFIRMED);
        expect([deploys(), site.read("current.json")]).toEqual([1, before]);
    });

    it("does not confirm changed code with the marker of the same data", async () => {
        await publishedOnce();
        const before = site.read("current.json");
        site.write("app/page.tsx", "new page");
        expect((await publish({ runVercel: silent })).exitCode).toBe(EXIT.UNCONFIRMED);
        expect(site.read("current.json")).toEqual(before);
        clock += 60_000;
        expect((await publish()).exitCode).toBe(EXIT.OK);
        expect(Buffer.from(uploaded["app/page.tsx"], "base64").toString()).toBe("new page");
        const after = site.read("current.json");
        expect([after.id, dataOf(after.id)]).toEqual([production.marker?.id, dataOf(before.id)]);
        expect(after.id).not.toBe(before.id);
        expect(after.published_at).not.toBe(before.published_at);
    });

    it("gives a retry its own id and recognises the earlier one when it goes live late", async () => {
        await ready();
        const before = site.read("current.json");
        onVercel = (command) => { if (command === "deploy") throw new Error("deploy failed"); };
        expect((await publish()).exitCode).toBe(EXIT.FAILED);
        expect((await publish({ runVercel: silent })).exitCode).toBe(EXIT.UNCONFIRMED);
        const attempts = site.read("attempts.json") as Marker[];
        expect(new Set(attempts.map(({ id }) => id)).size).toBe(2);
        expect(new Set(attempts.map(({ id }) => dataOf(id))).size).toBe(1);
        expect(site.read("current.json")).toEqual(before);

        production.marker = { id: attempts[0].id, generated_at: "" };
        expect((await publish({ runVercel: silent })).exitCode).toBe(EXIT.UNCONFIRMED);
        expect(site.read("current.json").id).toBe(attempts[0].id);

        onVercel = () => {};
        expect((await publish()).exitCode).toBe(EXIT.OK);
        expect([site.read("current.json").id, site.read("attempts.json")]).toEqual([production.marker?.id, []]);
    });

    it("trusts its own marker when the command of a repeated deployment fails", async () => {
        await publishedOnce();
        onVercel = (command, staging) => {
            if (command !== "deploy") return;
            publishFrom(staging);
            throw new Error("connection lost");
        };
        expect((await publish()).exitCode).toBe(EXIT.OK);
    });
});

describe("failures and restarts", () => {
    it("forgets an attempt that never reached Vercel", async () => {
        await ready();
        const before = site.read("current.json");
        onVercel = (command) => { if (command === "link") throw new Error("No existing credentials found"); };
        expect((await publish()).exitCode).toBe(EXIT.FAILED);
        expect([site.read("attempts.json"), site.read("current.json"), deploys()]).toEqual([[], before, 0]);
    });

    it("refuses another Vercel project", async () => {
        await ready();
        onVercel = (command, staging) => {
            if (command === "link") fs.writeFileSync(path.join(staging, ".vercel", "project.json"), LINK.replace("project\"", "other\""));
        };
        expect((await publish()).exitCode).toBe(EXIT.FAILED);
        expect(deploys()).toBe(0);
    });

    const addMatch: Change = (data) => { data.reports[day].matches.push(reportMatch(60, { home_team: "Extra" })); };

    it("compares the next snapshot also with a deployment that may still go live", async () => {
        await ready(addMatch);
        const before = site.read("current.json");
        onVercel = (command) => { if (command === "deploy") throw new Error("deploy failed"); };
        expect((await publish()).exitCode).toBe(EXIT.FAILED);
        expect(site.read("current.json")).toEqual(before);

        onVercel = () => {};
        clock += 10 * 60_000;
        site.data.generatedAt = new Date(clock).toISOString();
        site.data.reports[day].matches = site.data.reports[day].matches.filter((match) => match.event_id !== 60);
        site.writeData();
        build();
        expect(codes(await publish())).toEqual(["MATCH_MISSING"]);

        clock += 2 * 60 * 60_000;
        expect((await publish()).exitCode).toBe(EXIT.OK);
    });

    const failDeploy = () => { onVercel = (command) => { if (command === "deploy") throw new Error("deploy failed"); }; };
    const rebuild = (change: Change = () => {}) => {
        clock += 10 * 60_000;
        site.data.generatedAt = new Date(clock).toISOString();
        change(site.data);
        site.writeData();
        build();
    };

    it("remembers every deployment that may still go live", async () => {
        await ready();
        failDeploy();
        await publish();
        rebuild();
        await publish();
        const attempts = site.read("attempts.json") as Marker[];
        expect(attempts).toHaveLength(2);
        production.marker = { id: attempts[0].id, generated_at: "" };
        onVercel = () => {};
        rebuild();
        expect((await publish()).exitCode).toBe(EXIT.OK);

        production.marker = { id: attempts[1].id, generated_at: "" };
        tomorrow();
        const outcome = await publish();
        expect([outcome.exitCode, outcome.findings.map((item) => item.code)]).toEqual([EXIT.OK, ["PRODUCTION_ROLLED_BACK"]]);
    });

    it("does not collect report copies while publications fail", async () => {
        await ready();
        onVercel = () => { throw new Error("No existing credentials found"); };
        for (let round = 0; round < 4; round++) {
            rebuild();
            expect((await publish()).exitCode).toBe(EXIT.FAILED);
        }
        expect(fs.readdirSync(path.join(site.state, "snapshots")).length).toBeLessThanOrEqual(2);
    });

    it("trusts the marker when the command fails after a successful deployment", async () => {
        await ready();
        onVercel = (command, staging) => {
            if (command !== "deploy") return;
            publishFrom(staging);
            throw new Error("connection lost");
        };
        expect((await publish()).exitCode).toBe(EXIT.OK);
        expect(site.read("current.json").id).toBe(production.marker?.id);
    });

    it("restores the baseline record from the saved snapshot that production confirms", async () => {
        await publishedOnce();
        const current = path.join(site.state, "current.json");
        tomorrow(loseResult);
        for (const damage of [() => fs.rmSync(current), () => fs.writeFileSync(current, "{")]) {
            damage();
            expect(codes(await publish())).toEqual(["RESULT_LOST"]);
            expect(site.read("current.json").id).toBe(production.marker?.id);
        }
    });

    it("does not take a lost baseline for a first run", async () => {
        await publishedOnce();
        fs.rmSync(site.state, { recursive: true });
        tomorrow();
        const outcome = await publish();
        expect([outcome.exitCode, codes(outcome), calls]).toEqual([EXIT.BLOCKED, ["BASELINE_LOST"], []]);
    });

    it("does not compare with a damaged index", async () => {
        await publishedOnce();
        fs.writeFileSync(path.join(site.state, "snapshots", site.read("current.json").id, "index.json.gz"), "broken");
        tomorrow();
        expect(codes(await publish())).toEqual(["BASELINE_LOST"]);
    });

    it("does not compare with a rewritten index", async () => {
        await publishedOnce();
        const file = path.join(site.state, "snapshots", site.read("current.json").id, "index.json.gz");
        const index = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString());
        delete index.days[day];
        fs.writeFileSync(file, zlib.gzipSync(JSON.stringify(index)));
        tomorrow();
        expect(codes(await publish())).toEqual(["BASELINE_LOST"]);
    });

    it("does not restore a published baseline while production has no marker", async () => {
        await publishedOnce();
        fs.rmSync(path.join(site.state, "current.json"));
        production.marker = null;
        tomorrow();
        expect(codes(await publish())).toEqual(["BASELINE_MISSING"]);
    });

    it("stops when there is no room for the report copy", async () => {
        await ready();
        expect((await publish({ freeBytes: () => 1000 })).exitCode).toBe(EXIT.FAILED);
        expect(calls).toEqual([]);
    });

    it("lets one publication run at a time and takes over a lock left by a dead process", async () => {
        await ready();
        const lock = path.join(site.state, "deploy.lock");
        const held = (pid: number) => fs.writeFileSync(lock, JSON.stringify({ pid, started_at: new Date(clock).toISOString() }));
        held(process.pid);
        expect((await publish()).exitCode).toBe(EXIT.FAILED);
        expect(calls).toEqual([]);
        held(spawnSync(process.execPath, ["-e", ""]).pid);
        expect((await publish()).exitCode).toBe(EXIT.OK);
        expect(fs.existsSync(lock)).toBe(false);
    });

    const killedRun = `
        const fs = require("node:fs"), path = require("node:path");
        const [, library, root, stateDir, buildReceipt, now, killAt, link] = process.argv;
        global.fetch = async () => ({ status: 404 });
        require(library).deploy({
            root, stateDir, buildReceipt, markerUrl: "http://127.0.0.1/publication.json", now: () => Number(now), log() {}, notify() {},
            runVercel(args, staging) {
                fs.writeFileSync(path.join(root, "staging.txt"), staging);
                fs.mkdirSync(path.join(staging, ".vercel"), { recursive: true });
                fs.writeFileSync(path.join(staging, ".vercel", "project.json"), link);
                if (args[0] === killAt) process.kill(process.pid, "SIGKILL");
            },
        });
    `;

    it.each([
        ["before the upload", "link", "prepared", false],
        ["during the upload", "deploy", "deploying", false],
        ["after the upload", "deploy", "deploying", true],
    ])("recovers from a process killed %s", async (_name, command, stage, live) => {
        await ready();
        const before = site.read("current.json");
        const library = path.resolve("scripts/lib/publication-deploy.cjs");
        const child = spawnSync(process.execPath, ["-e", killedRun, library, site.root, site.state, site.receipt, String(clock), command, LINK], { encoding: "utf8" });
        fs.rmSync(fs.readFileSync(path.join(site.root, "staging.txt"), "utf8"), { recursive: true });
        expect([child.stderr, child.status === 0]).toEqual(["", false]);
        const [attempt] = site.read("attempts.json");
        expect([attempt.stage, site.read("current.json")]).toEqual([stage, before]);
        if (live) production.marker = { id: attempt.id, generated_at: attempt.generated_at };

        expect((await publish()).exitCode).toBe(EXIT.OK);
        const current = site.read("current.json");
        expect(current.id).toBe(production.marker?.id);
        expect(current.history.includes(attempt.id)).toBe(stage === "deploying");
        expect(site.read("attempts.json")).toEqual([]);
    });
});

describe("operator", () => {
    const blocked = () => (site.read("blocked.json").findings as Finding[]).map((item) => item.id);
    const accept = (ids = blocked(), reason = "annulled by the league") => acceptFindings(options({ ids, reason }));

    it("publishes exactly the accepted change, once", async () => {
        await ready(loseResult);
        await publish();
        accept();
        expect((await publish()).exitCode).toBe(EXIT.OK);
        tomorrow(restoreResult);
        expect((await publish()).exitCode).toBe(EXIT.OK);
        tomorrow(loseResult);
        expect(codes(await publish())).toEqual(["RESULT_LOST"]);
    });

    it("still blocks another loss and an expired consent", async () => {
        await ready(loseResult);
        await publish();
        accept();
        find(site.data, 3).actual_score = null;
        site.writeData();
        build();
        expect(codes(await publish())).toEqual(["RESULT_LOST"]);
        accept();
        const consents = site.read("accepted.json") as Record<string, object>;
        const foreign = Object.entries(consents).map(([id, consent]) => [id, { ...consent, base_id: "another" }]);
        fs.writeFileSync(path.join(site.state, "accepted.json"), JSON.stringify(Object.fromEntries(foreign)));
        expect(codes(await publish())).toEqual(["RESULT_LOST", "RESULT_LOST"]);
        fs.writeFileSync(path.join(site.state, "accepted.json"), JSON.stringify(consents));
        clock += 73 * 60 * 60_000;
        expect(codes(await publish())).toEqual(["RESULT_LOST", "RESULT_LOST"]);
    });

    it("cannot accept broken files, a missing build, an unknown production or a guess", async () => {
        await publishedOnce();
        const refuse = async (code: string) => {
            expect(codes(await publish())).toEqual([code]);
            expect(() => accept()).toThrow("cannot be accepted");
            expect((await publish()).exitCode).toBe(EXIT.BLOCKED);
        };
        tomorrow((data) => { data.files[reportFile] = "{"; });
        await refuse("FILE_INVALID");
        fs.rmSync(site.receipt);
        await refuse("BUILD_MISSING");
        tomorrow((data) => { delete data.files[reportFile]; });
        production.marker = { id: "unknown", generated_at: "2026-12-20T00:00:00.000Z" };
        await refuse("PRODUCTION_UNKNOWN");
        expect(() => accept(["000000000000"])).toThrow("000000000000");
        expect(() => accept(blocked(), " ")).toThrow("reason");
    });

    it("does not honour a hand-written consent for a broken file", async () => {
        await ready((data) => { data.files[reportFile] = "{"; });
        await publish();
        const consent = { base_id: site.read("current.json").id, reason: "x", expires_at: new Date(clock + DAY_MS).toISOString() };
        fs.writeFileSync(path.join(site.state, "accepted.json"), JSON.stringify(Object.fromEntries(blocked().map((id) => [id, consent]))));
        expect(codes(await publish())).toEqual(["FILE_INVALID"]);
    });

    it("notifies once a day about one problem and at once about a new one", async () => {
        await ready(loseResult);
        await publish();
        clock += 60 * 60_000;
        await publish();
        expect(notices).toHaveLength(1);
        find(site.data, 3).actual_score = null;
        site.writeData();
        build();
        await publish();
        expect(notices).toHaveLength(2);
        clock += DAY_MS;
        await publish();
        expect(notices).toHaveLength(3);
    });

    it("blocks although the notification fails", async () => {
        await ready(loseResult);
        const outcome = await publish({ notify: () => { throw new Error("no desktop"); } });
        expect(outcome.exitCode).toBe(EXIT.BLOCKED);
    });

    it("shows the decision in a dry run and changes nothing", async () => {
        await publishedOnce();
        const unchanged = async (exitCode: number, expected: string[]) => {
            const before = tree(site.root);
            const outcome = await dryRun(options());
            expect([outcome.exitCode, codes(outcome)]).toEqual([exitCode, expected]);
            expect(tree(site.root)).toEqual(before);
        };
        [notices, calls] = [[], []];
        tomorrow();
        await unchanged(EXIT.OK, []);
        tomorrow(loseResult);
        await unchanged(EXIT.BLOCKED, ["RESULT_LOST"]);
        fs.rmSync(site.receipt);
        await unchanged(EXIT.BLOCKED, ["BUILD_MISSING"]);
        build();
        production.down = true;
        await unchanged(EXIT.UNCONFIRMED, []);
        production.down = false;
        fs.rmSync(path.join(site.state, "current.json"));
        await unchanged(EXIT.BLOCKED, ["RESULT_LOST"]);

        tomorrow(restoreResult);
        const old = production.marker;
        await publish({ runVercel: (args: string[], staging: string) => { runVercel(args, staging); production.marker = old; } });
        [notices, calls] = [[], []];
        const [{ id }] = site.read("attempts.json");
        production.marker = { id, generated_at: "" };
        await unchanged(EXIT.OK, []);
        expect([calls, notices]).toEqual([[], []]);
    });
});
