/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require("node:fs");
const path = require("node:path");
const { listFiles, sha256 } = require("./publication-index.cjs");
const { writeAtomic } = require("./publication-store.cjs");

const fileHashes = (dir) => Object.fromEntries(listFiles(dir).map((file) => [file, sha256(fs.readFileSync(path.join(dir, file)))]));
const changedFiles = (before, after) => [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((file) => before[file] !== after[file]).sort();

// Windows copies keep the old modification date, and Storage Sense deletes old files from %TEMP%.
function refreshDates(dir) {
    const now = new Date();
    for (const file of listFiles(dir)) fs.utimesSync(path.join(dir, file), now, now);
}

// The receipt lives in the Next output folder, so it disappears with the build it describes.
function startBuild(receipt, dataDir) {
    fs.rmSync(receipt, { force: true });
    refreshDates(dataDir);
    const files = fileHashes(dataDir);
    return {
        finish() {
            const changed = changedFiles(files, fileHashes(dataDir));
            if (changed.length) throw new Error(`the data snapshot changed during the build: ${changed.length} files in ${dataDir}, e.g. ${changed[0]}`);
            const body = { data_dir: path.resolve(dataDir), files, finished_at: new Date().toISOString() };
            writeAtomic(receipt, `${JSON.stringify(body, null, 2)}\n`);
        },
    };
}

module.exports = { changedFiles, fileHashes, refreshDates, startBuild };
