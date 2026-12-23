// Publishes the snapshot of the last npm run build:prod to the fixed Vercel project, after the publication check.
// --dry-run shows the decision without publishing.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MARKER_URL, ROOT, VERCEL_PROD_DOMAIN, buildReceipt, notifyWindows, reportsDir, runVercel, stateDir } from "./lib/publication-site.mjs";
import publication from "./lib/publication-deploy.cjs";

const STALE_STAGING_MIN_AGE_MS = 60 * 60 * 1000;

function cleanupStaleStaging() {
    let removed = 0;
    for (const name of fs.readdirSync(os.tmpdir())) {
        if (!name.startsWith(publication.STAGING_PREFIX)) continue;
        const stalePath = path.join(os.tmpdir(), name);
        try {
            if (Date.now() - fs.statSync(stalePath).mtimeMs < STALE_STAGING_MIN_AGE_MS) continue;
            fs.rmSync(stalePath, { recursive: true, force: true, maxRetries: 3, retryDelay: 250 });
            removed += 1;
        } catch {
            // A still-locked staging directory can be retried on the next deploy.
        }
    }
    if (removed) console.info(`cleaned ${removed} stale Vercel staging directories`);
}

const args = process.argv.slice(2);
const unknown = args.filter((arg) => arg !== "--dry-run");

function readOptions() {
    try {
        return { root: ROOT, markerUrl: MARKER_URL, reportsDir: reportsDir(ROOT), stateDir: stateDir(ROOT), buildReceipt: buildReceipt(ROOT), runVercel, notify: notifyWindows };
    } catch (error) {
        console.error(error.message);
        return null;
    }
}

const options = unknown.length ? null : readOptions();

if (unknown.length) {
    console.error(`unknown option: ${unknown.join(" ")}`);
    process.exitCode = 1;
} else if (!options) {
    process.exitCode = 1;
} else if (args.length) {
    process.exitCode = (await publication.dryRun(options)).exitCode;
} else {
    cleanupStaleStaging();
    console.log("staging copy for Vercel (.data included, no node_modules / full SofascoreData)\n");
    const { exitCode } = await publication.deploy(options);
    if (exitCode === 0) console.log(`\ndone. production: https://${VERCEL_PROD_DOMAIN}\n`);
    process.exitCode = exitCode;
}
