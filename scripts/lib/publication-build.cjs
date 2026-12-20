/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require("node:fs");
const path = require("node:path");
const { listFiles, sha256 } = require("./publication-index.cjs");
const { openStore } = require("./publication-store.cjs");

const fileHashes = (dir) => Object.fromEntries(listFiles(dir).map((file) => [file, sha256(fs.readFileSync(path.join(dir, file)))]));
const changedFiles = (before, after) => [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((file) => before[file] !== after[file]).sort();

// Windows copies keep the old modification date, and Storage Sense deletes old files from %TEMP%.
function refreshDates(dir) {
    const now = new Date();
    for (const file of listFiles(dir)) fs.utimesSync(path.join(dir, file), now, now);
}

function startBuild(root, dataDir) {
    const store = openStore(root);
    store.remove("build.json");
    refreshDates(dataDir);
    const files = fileHashes(dataDir);
    return {
        finish() {
            const changed = changedFiles(files, fileHashes(dataDir));
            if (changed.length) throw new Error(`the data snapshot changed during the build: ${changed.length} files in ${dataDir}, e.g. ${changed[0]}`);
            store.write("build.json", { data_dir: path.resolve(dataDir), files, finished_at: new Date().toISOString() });
        },
    };
}

module.exports = { changedFiles, fileHashes, refreshDates, startBuild };
