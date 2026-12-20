/* eslint-disable @typescript-eslint/no-require-imports */
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const { sha256 } = require("./publication-index.cjs");

const STATE_DIR = ".publication";
const LOCK_MAX_AGE_MS = 3 * 60 * 60 * 1000;
const UNREADABLE_LOCK_MS = 60 * 1000;
const RETRY = { recursive: true, force: true, maxRetries: 10, retryDelay: 200 };

function snapshotId(index) {
    const time = new Date(index.generated_at).toISOString().replace(/[-:]|\.\d+/g, "");
    return `${time}-${sha256(JSON.stringify({ ...index, parked: {} })).slice(0, 12)}`;
}

// The marker must belong to one deployment, so the same data published twice gets two ids.
const publicationId = (index) => `${snapshotId(index)}-${crypto.randomBytes(4).toString("hex")}`;
const hasData = (id, index) => id === snapshotId(index) || id.startsWith(`${snapshotId(index)}-`);

function replaceFile(temporary, target) {
    for (let attempt = 1; ; attempt++) {
        try {
            return fs.renameSync(temporary, target);
        } catch (error) {
            if (attempt === 10 || !["EPERM", "EACCES", "EBUSY"].includes(error.code)) throw error;
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
        }
    }
}

function writeAtomic(target, body) {
    const temporary = `${target}.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const handle = fs.openSync(temporary, "w");
    try {
        fs.writeFileSync(handle, body);
        fs.fsyncSync(handle);
    } finally {
        fs.closeSync(handle);
    }
    replaceFile(temporary, target);
}

function isRunning(pid) {
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return error.code === "EPERM";
    }
}

function openStore(root) {
    const dir = path.join(root, STATE_DIR);
    const snapshots = path.join(dir, "snapshots");
    const file = (name) => path.join(dir, name);
    const readFile = (target) => {
        try {
            return JSON.parse(fs.readFileSync(target, "utf8"));
        } catch {
            return null;
        }
    };
    const read = (name) => readFile(file(name));
    const write = (name, value) => writeAtomic(file(name), `${JSON.stringify(value, null, 2)}\n`);
    const remove = (name) => fs.rmSync(file(name), { force: true });
    const snapshotDir = (id) => path.join(snapshots, id);

    function loadIndex(id) {
        if (!/^[\w-]+$/.test(id ?? "")) return null;
        try {
            const index = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(snapshotDir(id), "index.json.gz"))));
            return hasData(id, index) ? index : null;
        } catch {
            return null;
        }
    }

    function saveSnapshot(id, index, reportsDir) {
        const target = snapshotDir(id);
        const packed = zlib.gzipSync(JSON.stringify(index));
        if (loadIndex(id) && fs.existsSync(path.join(target, "reports"))) return writeAtomic(path.join(target, "index.json.gz"), packed);
        const temporary = `${target}.tmp`;
        fs.rmSync(temporary, RETRY);
        fs.mkdirSync(temporary, { recursive: true });
        fs.cpSync(reportsDir, path.join(temporary, "reports"), { recursive: true });
        writeAtomic(path.join(temporary, "index.json.gz"), packed);
        fs.rmSync(target, RETRY);
        return replaceFile(temporary, target);
    }

    function publishRecord(record) {
        writeAtomic(path.join(snapshotDir(record.id), "record.json"), `${JSON.stringify(record, null, 2)}\n`);
        write("current.json", record);
    }

    const savedRecords = () => (fs.existsSync(snapshots) ? fs.readdirSync(snapshots) : [])
        .map((id) => readFile(path.join(snapshotDir(id), "record.json")))
        .filter((record) => record?.id);

    function prune(keep) {
        for (const name of fs.existsSync(snapshots) ? fs.readdirSync(snapshots) : []) {
            if (!keep.includes(name)) fs.rmSync(path.join(snapshots, name), RETRY);
        }
    }

    function lock(now) {
        fs.mkdirSync(dir, { recursive: true });
        const target = file("deploy.lock");
        const owner = read("deploy.lock");
        const abandoned = owner
            ? !isRunning(owner.pid) || now - Date.parse(owner.started_at) > LOCK_MAX_AGE_MS
            : Date.now() - (fs.statSync(target, { throwIfNoEntry: false })?.mtimeMs ?? 0) > UNREADABLE_LOCK_MS;
        if (abandoned) fs.rmSync(target, { force: true });
        try {
            fs.writeFileSync(target, JSON.stringify({ pid: process.pid, started_at: new Date(now).toISOString() }), { flag: "wx" });
        } catch (error) {
            if (error.code === "EEXIST") return null;
            throw error;
        }
        return () => fs.rmSync(target, { force: true });
    }

    return { dir, read, write, remove, loadIndex, saveSnapshot, publishRecord, savedRecords, prune, lock, snapshotDir };
}

module.exports = { STATE_DIR, hasData, openStore, publicationId, snapshotId };
