/* eslint-disable @typescript-eslint/no-require-imports */
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { changedFiles, fileHashes, refreshDates } = require("./publication-build.cjs");
const { compare, finding, integrityFindings } = require("./publication-compare.cjs");
const { buildIndex, listFiles } = require("./publication-index.cjs");
const { hasData, openStore, publicationId, snapshotId } = require("./publication-store.cjs");

const EXIT = { OK: 0, FAILED: 1, BLOCKED: 20, UNCONFIRMED: 21 };
const HOUR_MS = 60 * 60 * 1000;
const ACCEPT_HOURS = 72;
const NOTIFY_EVERY_MS = 24 * HOUR_MS;
// Vercel stops a build after 45 minutes, so an older attempt cannot go live any more.
const PENDING_MAX_MS = HOUR_MS;
const CLOCK_TOLERANCE_MS = 10 * 60 * 1000;
const HISTORY_LENGTH = 50;
const STAGING_PREFIX = "sportwebapp-vercel-";
const DEFAULT_WAIT = { timeoutMs: 5 * 60 * 1000, intervalMs: 10 * 1000, failedTimeoutMs: 30 * 1000 };
// What `vercel link` writes. Vercel uploads none of it except .gitignore.
const LINK_FILES = new Set([".vercel/project.json", ".vercel/README.md", ".vercel/README.txt", ".env.local"]);
const LINK_IGNORES = new Set(["", ".vercel", ".env*", ".env*.local"]);
const SKIPPED_ROOTS = new Set([
    "node_modules", ".next", "next-build", ".git", ".data", ".data-build", ".vercel-deploy-staging", ".venv", ".vscode",
    "SofascoreData", "logs", "coverage",
]);

function createContext(options) {
    const { root } = options;
    return {
        now: () => Date.now(),
        log: (line) => console.log(line),
        notify: () => {},
        wait: DEFAULT_WAIT,
        reportsDir: path.join(root, "SofascoreData", "reports"),
        automationLock: path.join(root, "logs", "local-automation.lock"),
        freeBytes: (dir) => {
            const { bavail, bsize } = fs.statfsSync(dir);
            return bavail * bsize;
        },
        ...options,
        store: openStore(options.stateDir),
    };
}

const block = (code, subject, detail, state = null) => finding("block", code, { subject, detail, state });
const note = (code, subject, detail) => finding("note", code, { subject, detail });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function readMarker(url) {
    try {
        const response = await fetch(`${url}?check=${crypto.randomUUID()}`, {
            headers: { "cache-control": "no-cache" }, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10_000),
        });
        if (response.status === 404) return { known: true, id: null };
        if (response.status !== 200) return { known: false, reason: `HTTP ${response.status}` };
        const marker = JSON.parse(await response.text());
        if (typeof marker?.id === "string" && marker.id) return { known: true, id: marker.id };
        return { known: false, reason: "the marker has no id" };
    } catch (error) {
        return { known: false, reason: error.cause?.code ?? error.message };
    }
}

async function pollMarker(context, timeoutMs, accepted) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
        const marker = await readMarker(context.markerUrl);
        if (accepted(marker) || Date.now() + context.wait.intervalMs > deadline) return marker;
        await sleep(context.wait.intervalMs);
    }
}

function loadBaseline(store, record) {
    const index = record && store.loadIndex(record.id);
    return index ? { record, index } : null;
}

// Finds out what is published now. `save` is false in a dry run.
function settle({ store, now, log }, production, save) {
    const attempts = store.read("attempts.json") ?? [];
    let baseline = loadBaseline(store, store.read("current.json"));

    if (!baseline) {
        const records = store.savedRecords();
        const neverDeployed = records.every((item) => item.source === "init" && !item.production_id);
        const record = production.id ? records.find((item) => item.id === production.id) : neverDeployed && records.at(-1);
        baseline = loadBaseline(store, record);
        if (baseline) {
            log(`baseline record restored from the saved snapshot ${record.id}`);
            if (save) store.write("current.json", record);
        }
    }
    const live = attempts.find((attempt) => attempt.stage === "deploying" && attempt.id === production.id);
    const sent = live && baseline?.record.id !== live.id ? loadBaseline(store, live.record) : null;
    if (sent) {
        log(`the earlier deployment ${live.id} is live`);
        baseline = sent;
        if (save) store.publishRecord({ ...sent.record, published_at: new Date(now()).toISOString() });
    }
    const open = attempts.filter((attempt) =>
        attempt.stage === "deploying" && attempt.id !== production.id && now() - Date.parse(attempt.started_at) < PENDING_MAX_MS);
    if (save && open.length !== attempts.length) store.write("attempts.json", open);
    const pending = open.map((attempt) => loadBaseline(store, attempt.record)).filter(Boolean);
    return { baseline, pending, problems: checkProduction(baseline, production, store.dir) };
}

function checkProduction(baseline, production, stateDir) {
    if (!baseline) {
        return [production.id
            ? block("BASELINE_LOST", "baseline", `production serves ${production.id}, but its local record is gone; restore ${stateDir} or initialise again`, production.id)
            : block("BASELINE_MISSING", "baseline", "no baseline yet; run: npm run publication -- init --from <published snapshot>")];
    }
    const { record } = baseline;
    const expected = record.source === "init" ? record.production_id : record.id;
    if (production.id === record.id || production.id === expected) return [];
    if (production.id && record.history.includes(production.id)) {
        return [note("PRODUCTION_ROLLED_BACK", "production", `production serves the older ${production.id}; comparing with the newest ${record.id}`)];
    }
    return [block("PRODUCTION_UNKNOWN", "production", `production serves ${production.id ?? "no marker"}, expected ${expected}`, production.id)];
}

function readBuild(receipt) {
    let build = null;
    try {
        build = JSON.parse(fs.readFileSync(receipt, "utf8"));
    } catch {
        build = null;
    }
    const problem = (detail) => ({ problems: [block("BUILD_MISSING", "build", `${detail}; run: npm run build:prod`)] });
    if (!build?.files) return problem("no finished production build");
    if (!fs.existsSync(path.join(build.data_dir, ".prebuild-manifest.json"))) return problem(`the snapshot of the last build is gone: ${build.data_dir}`);
    return { ...build, problems: [] };
}

function judge(context, dataDir, build, { baseline, pending, problems }) {
    const changed = changedFiles(build.files, fileHashes(dataDir));
    if (changed.length) {
        const detail = `${changed.length} files differ from the finished build in ${build.data_dir}, e.g. ${changed[0]}`;
        return { findings: [...problems, block("SNAPSHOT_CHANGED", "snapshot", detail, build.finished_at)] };
    }
    const candidate = buildIndex(dataDir);
    const { index } = candidate;
    const findings = [...problems];
    if (Date.parse(index.generated_at) > context.now() + CLOCK_TOLERANCE_MS) {
        findings.push(block("SNAPSHOT_FROM_FUTURE", "snapshot", `the snapshot is dated ${index.generated_at}`));
    }
    if (index.problems.length) return { findings: [...findings, ...integrityFindings(index)] };

    const forecastHistoryDir = path.join(context.reportsDir, ".forecast-history");
    for (const base of [...pending, baseline].filter(Boolean)) {
        const result = compare(base.index, candidate, { forecastHistoryDir });
        Object.assign(index.parked, result.parked);
        findings.push(...result.findings.filter((item) => !findings.some(({ id }) => id === item.id)));
    }
    return { findings, index };
}

function applyConsents({ store, now, log }, findings, baseId) {
    const accepted = store.read("accepted.json") ?? {};
    return findings.map((item) => {
        const consent = accepted[item.id];
        if (!item.acceptable || !consent || consent.base_id !== baseId || !(now() < Date.parse(consent.expires_at))) return item;
        log(`accepted by the operator (${consent.reason}): ${item.code} ${item.detail}`);
        return { ...item, level: "note" };
    });
}

const blocking = (findings) => findings.filter((item) => item.level === "block");

function report(log, findings, limit = 20) {
    for (const level of ["block", "warning", "note"]) {
        const items = findings.filter((item) => item.level === level);
        for (const item of items.slice(0, limit)) log(`  ${level.padEnd(8)}${(item.day ?? "").padEnd(10)}  ${item.code}  ${item.detail}  [${item.id}]`);
        if (items.length > limit) log(`  ${level.padEnd(8)}... and ${items.length - limit} more`);
    }
}

async function decide(context, dataDirOf, save) {
    const build = readBuild(context.buildReceipt);
    if (build.problems.length) return { exitCode: EXIT.BLOCKED, findings: build.problems };
    const production = await pollMarker(context, context.wait.failedTimeoutMs, (marker) => marker.known);
    if (!production.known) return { exitCode: EXIT.UNCONFIRMED, findings: [], reason: `production cannot be read (${production.reason})` };
    const state = settle(context, production, save);
    const { findings, index } = judge(context, dataDirOf(build), build, state);
    const checked = applyConsents(context, findings, state.baseline?.record.id);
    return {
        exitCode: blocking(checked).length ? EXIT.BLOCKED : EXIT.OK, findings: checked, index, baseline: state.baseline, files: build.files,
    };
}

function notifyOnce({ store, now, notify, log }, problems, text) {
    const sent = store.read("notifications.json") ?? {};
    const due = problems.filter((problem) => !(now() - Date.parse(sent[problem] ?? "") < NOTIFY_EVERY_MS));
    if (!due.length) return;
    store.write("notifications.json", { ...sent, ...Object.fromEntries(due.map((problem) => [problem, new Date(now()).toISOString()])) });
    try {
        notify(text);
    } catch (error) {
        log(`the desktop notification failed: ${error.message}`);
    }
}

function publishedSince(baseline) {
    const time = baseline?.record.published_at;
    return time ? ` The version from ${time} stays online.` : " Production was not changed.";
}

function alarmBlocked(context, { findings, baseline }) {
    const { store, log, now } = context;
    const blocked = blocking(findings);
    const time = new Date(now()).toISOString();
    const baseId = baseline?.record.id ?? null;
    store.write("blocked.json", {
        first_blocked_at: store.read("blocked.json")?.first_blocked_at ?? time, blocked_at: time, base_id: baseId, findings: blocked,
    });
    log(`\n[PUBLICATION_BLOCKED] The site was not updated.${publishedSince(baseline)}`);
    report(log, findings);
    if (baseId) log(`Last good reports: ${path.join(store.snapshotDir(baseId), "reports")}`);
    log("Details: npm run publication -- status\n");
    const more = blocked.length > 1 ? ` and ${blocked.length - 1} more` : "";
    notifyOnce(context, blocked.map((item) => item.problem), `The site was not updated. ${blocked[0].code}: ${blocked[0].detail}${more}`);
}

function alarmUnconfirmed(context, reason) {
    context.log(`\n[PUBLICATION_UNCONFIRMED] ${reason}. The next run checks again.\n`);
    notifyOnce(context, ["UNCONFIRMED"], `It is not known which version of the site is online: ${reason}`);
}

function shouldCopy(root, source) {
    const parts = path.relative(root, source).split(path.sep);
    const [first] = parts;
    return !(SKIPPED_ROOTS.has(first) || parts.includes("node_modules") || first.startsWith(".data.stale-") ||
        first === ".env" || first.startsWith(".env."));
}

function prepareStaging({ root }, staging, dataDir) {
    fs.cpSync(root, staging, { recursive: true, filter: (source) => shouldCopy(root, source) });
    fs.cpSync(dataDir, path.join(staging, ".data"), { recursive: true });
    refreshDates(staging);

    const ignore = path.join(staging, ".gitignore");
    if (!fs.existsSync(ignore)) return;
    const lines = fs.readFileSync(ignore, "utf8").split(/\r?\n/)
        .filter((line) => !/^\/?(\.data|public\/team-logos)\/?$/.test(line.trim()));
    fs.writeFileSync(ignore, lines.join("\n").replace(/\n*$/, "\n"));
}

function checkProjectLink(root, staging) {
    const read = (dir) => {
        const file = path.join(dir, ".vercel", "project.json");
        const link = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
        if (!link?.projectId || !link.orgId) throw new Error(`invalid or missing Vercel project link: ${file}`);
        return link;
    };
    const [expected, actual] = [read(root), read(staging)];
    if (actual.projectId !== expected.projectId || actual.orgId !== expected.orgId) {
        throw new Error(`refusing to deploy to unexpected Vercel project: projectId=${actual.projectId}, orgId=${actual.orgId}`);
    }
}

const ignoreLines = (staging) => {
    const file = path.join(staging, ".gitignore");
    return fs.existsSync(file) ? fs.readFileSync(file, "utf8").trimEnd().split(/\r?\n/) : [];
};

function describeStaging(staging, dataFiles) {
    const files = fileHashes(staging);
    for (const file of Object.keys(files)) if (file.startsWith(".data/")) delete files[file];
    for (const [file, hash] of Object.entries(dataFiles)) files[`.data/${file}`] = hash;
    return { files, ignores: ignoreLines(staging) };
}

function checkStaging(staging, before) {
    const added = ignoreLines(staging);
    const kept = before.ignores.every((line) => added.shift() === line) && added.every((line) => LINK_IGNORES.has(line.trim()));
    const changed = changedFiles(before.files, fileHashes(staging))
        .filter((file) => !LINK_FILES.has(file) && !(file === ".gitignore" && kept));
    if (changed.length) throw new Error(`${changed.length} files changed in the staging copy before the upload, e.g. ${changed[0]}`);
}

function checkSpace({ store, freeBytes }, reportsDir) {
    const needed = listFiles(reportsDir).reduce((sum, file) => sum + fs.statSync(path.join(reportsDir, file)).size, 0) * 1.1;
    if (freeBytes(store.dir) < needed) throw new Error(`not enough free space in ${store.dir} for a copy of the published reports`);
}

async function publish(context, staging) {
    const { store, root, log, now, runVercel, wait } = context;
    const decision = await decide(context, (build) => {
        prepareStaging(context, staging, build.data_dir);
        return path.join(staging, ".data");
    }, true);
    if (decision.exitCode === EXIT.UNCONFIRMED) alarmUnconfirmed(context, decision.reason);
    if (decision.exitCode === EXIT.BLOCKED) alarmBlocked(context, decision);
    if (decision.exitCode !== EXIT.OK) return decision;

    const { index, baseline, findings } = decision;
    const id = publicationId(index);
    const others = store.read("attempts.json") ?? [];
    log(`publication check passed: ${id}, compared with ${baseline.record.id}`);
    report(log, findings);

    const reports = path.join(staging, ".data", "reports");
    const known = [baseline.record.id, ...others.map((attempt) => attempt.id), ...baseline.record.history];
    store.prune([...known.slice(0, others.length + 2), id]);
    checkSpace(context, reports);
    store.saveSnapshot(id, index, reports);
    const record = {
        id, source: "deploy", generated_at: index.generated_at,
        history: [...new Set(known)].filter((item) => item !== id).slice(0, HISTORY_LENGTH),
    };
    const attempt = { id, stage: "prepared", started_at: new Date(now()).toISOString(), generated_at: index.generated_at, record };
    fs.mkdirSync(path.join(staging, "public"), { recursive: true });
    fs.writeFileSync(path.join(staging, "public", "publication.json"), `${JSON.stringify({ id, generated_at: index.generated_at })}\n`);
    const checked = describeStaging(staging, decision.files);
    store.write("attempts.json", [...others, attempt]);
    try {
        runVercel(["link", "--yes"], staging);
        checkProjectLink(root, staging);
        checkStaging(staging, checked);
    } catch (error) {
        store.write("attempts.json", others);
        throw error;
    }

    store.write("attempts.json", [...others, { ...attempt, stage: "deploying" }]);
    let failure = null;
    try {
        runVercel(["deploy", "--prod", "--yes", "--meta", `publicationId=${id}`], staging);
    } catch (error) {
        failure = error;
        log(`vercel deploy failed: ${error.message}`);
    }

    const marker = await pollMarker(context, failure ? wait.failedTimeoutMs : wait.timeoutMs, (item) => item.id === id);
    if (marker.id !== id) {
        if (failure) {
            log("production did not change; the last good baseline stays in use");
            return { ...decision, exitCode: EXIT.FAILED };
        }
        alarmUnconfirmed(context, `the deployment ${id} finished, but production ${marker.known ? `still serves ${marker.id ?? "no marker"}` : `cannot be read (${marker.reason})`}`);
        return { ...decision, exitCode: EXIT.UNCONFIRMED };
    }

    store.publishRecord({ ...record, published_at: new Date(now()).toISOString() });
    store.write("attempts.json", []);
    for (const name of ["blocked.json", "accepted.json", "notifications.json"]) store.remove(name);
    store.prune([id, ...record.history.slice(0, 1)]);
    return decision;
}

async function deploy(options) {
    const context = createContext(options);
    const unlock = context.store.lock(context.now());
    if (!unlock) {
        context.log("another publication is running");
        return { exitCode: EXIT.FAILED, findings: [] };
    }
    const staging = path.join(os.tmpdir(), STAGING_PREFIX + crypto.randomBytes(16).toString("hex"));
    try {
        return await publish(context, staging);
    } catch (error) {
        context.log(`publication failed: ${error.message}`);
        return { exitCode: EXIT.FAILED, findings: [] };
    } finally {
        unlock();
        removeStaging(staging, context.log);
    }
}

function removeStaging(staging, log) {
    try {
        fs.rmSync(staging, { recursive: true, force: true, maxRetries: 30, retryDelay: 500 });
    } catch (error) {
        log(`info: deferred temporary staging cleanup (${error.code}): ${staging}`);
    }
}

async function dryRun(options) {
    const context = createContext(options);
    const decision = await decide(context, (build) => build.data_dir, false);
    const verdict = { [EXIT.OK]: "would be published", [EXIT.BLOCKED]: "would be blocked", [EXIT.UNCONFIRMED]: `would stop: ${decision.reason}` };
    context.log(`dry run, nothing was changed: the snapshot ${verdict[decision.exitCode]}`);
    report(context.log, decision.findings);
    return decision;
}

// The scheduled refresh holds this file open without sharing while it runs, so init cannot read a snapshot it rebuilds.
// A checkout without its logs folder has never been refreshed by the scheduler.
function holdAutomationLock(file) {
    if (!fs.existsSync(path.dirname(file))) return null;
    try {
        return fs.openSync(file, "a");
    } catch (error) {
        if (error.code === "EBUSY") throw new Error(`a scheduled refresh is running (${file}); run init again after it ends`);
        throw error;
    }
}

function missingReports(index, from, reportsDir) {
    const { min, max } = index.window;
    return fs.readdirSync(reportsDir)
        .filter((day) => /^\d{4}-\d{2}-\d{2}$/.test(day) && (!min || day >= min) && (!max || day <= max))
        .flatMap((day) => {
            if (!index.days[day]?.status) return [day];
            const saved = new Set(listFiles(path.join(from, "reports", day)));
            return listFiles(path.join(reportsDir, day)).filter((file) => !saved.has(file)).map((file) => `${day}/${file}`);
        });
}

async function initialize(options) {
    const context = createContext(options);
    const lock = holdAutomationLock(context.automationLock);
    try {
        return await saveBaseline(context);
    } finally {
        if (lock !== null) fs.closeSync(lock);
    }
}

async function saveBaseline(context) {
    const { store, from, replaces, reportsDir, now } = context;
    const reports = path.join(from, "reports");
    const files = fileHashes(reports);
    const { index } = buildIndex(from, { deriveWindow: true });
    if (index.problems.length) {
        throw new Error(index.problems.map((item) => `${item.path}: ${item.detail}`).join("\n"));
    }
    const missing = missingReports(index, from, reportsDir);
    if (missing.length) throw new Error(`the snapshot lacks ${missing.join(", ")}; they exist in ${reportsDir}`);

    const production = await pollMarker(context, context.wait.failedTimeoutMs, (marker) => marker.known);
    if (!production.known) throw new Error(`production cannot be read (${production.reason})`);
    const id = production.id && hasData(production.id, index) ? production.id : snapshotId(index);
    const current = store.read("current.json");
    const given = production.id && production.id !== id ? production.id : current?.id;
    if (given && replaces !== given) throw new Error(`this gives up the published snapshot ${given}; to confirm, add --replaces ${given}`);

    const unlock = store.lock(now());
    if (!unlock) throw new Error("another publication is running");
    try {
        checkSpace(context, reports);
        store.saveSnapshot(id, index, reports);
        const changed = [...changedFiles(files, fileHashes(reports)), ...changedFiles(files, fileHashes(path.join(store.snapshotDir(id), "reports")))];
        if (changed.length) throw new Error(`the snapshot changed while it was saved, e.g. ${changed[0]}; build again and repeat init`);
        store.publishRecord({
            id, source: "init", generated_at: index.generated_at, production_id: production.id, published_at: index.generated_at, history: [],
        });
    } finally {
        unlock();
    }
    return { id };
}

function acceptFindings(options) {
    const { store, now, ids, reason } = createContext(options);
    if (!reason?.trim()) throw new Error("a reason is required");
    const blocked = store.read("blocked.json");
    const expires = new Date(now() + ACCEPT_HOURS * HOUR_MS).toISOString();
    const consents = ids.map((id) => {
        const item = blocked?.findings.find((candidate) => candidate.id === id);
        if (!item) throw new Error(`${id} is not among the blocked findings`);
        if (!item.acceptable) throw new Error(`${item.code} cannot be accepted: ${item.detail}`);
        return [id, { base_id: blocked.base_id, reason: reason.trim(), expires_at: expires, finding: `${item.code} ${item.detail}` }];
    });
    store.write("accepted.json", { ...store.read("accepted.json"), ...Object.fromEntries(consents) });
    return Object.fromEntries(consents);
}

function status(options) {
    const { store, log, now } = createContext(options);
    const current = store.read("current.json");
    const blocked = store.read("blocked.json");
    const hours = (time) => `${Math.round((now() - Date.parse(time)) / HOUR_MS)} h ago`;
    log(`state: ${store.dir}`);
    log(current
        ? `published: ${current.id} (${current.source}), ${current.published_at}, ${hours(current.published_at)}`
        : "no baseline");
    if (current && !store.loadIndex(current.id)) log("the saved snapshot of this version is missing or damaged");
    for (const attempt of store.read("attempts.json") ?? []) log(`not confirmed yet: ${attempt.id}, ${attempt.stage}, ${hours(attempt.started_at)}`);
    for (const item of Object.values(store.read("accepted.json") ?? {})) log(`accepted until ${item.expires_at}: ${item.finding} (${item.reason})`);
    if (!blocked) return log("nothing is blocked");
    log(`blocked since ${blocked.first_blocked_at}, last time ${blocked.blocked_at}:`);
    report(log, blocked.findings, Infinity);
    const ids = blocked.findings.filter((item) => item.acceptable).map((item) => item.id);
    if (ids.length) log(`to publish these changes anyway: npm run publication -- accept <id...> --reason "<why>"`);
    return undefined;
}

module.exports = { EXIT, STAGING_PREFIX, acceptFindings, deploy, dryRun, initialize, status };
