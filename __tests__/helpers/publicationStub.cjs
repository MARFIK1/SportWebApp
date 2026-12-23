/* eslint-disable @typescript-eslint/no-require-imports */
// Loaded with NODE_OPTIONS before the real scripts: no network, no Vercel, no notification, no next build.
const childProcess = require("node:child_process");
const fs = require("node:fs");
const { syncBuiltinESMExports } = require("node:module");
const path = require("node:path");

const dir = process.env.PUBLICATION_STUB_DIR;
const marker = path.join(dir, "marker.json");
const record = (name, value) => fs.appendFileSync(path.join(dir, name), `${JSON.stringify(value)}\n`);
const run = childProcess.execFileSync;

global.fetch = async (url) => {
    record("requests", url);
    return fs.existsSync(marker) ? { status: 200, text: async () => fs.readFileSync(marker, "utf8") } : { status: 404 };
};
childProcess.execSync = (command, { cwd }) => {
    record("vercel", command);
    if (command.includes(" deploy ")) fs.copyFileSync(path.join(cwd, "public", "publication.json"), marker);
};
childProcess.execFileSync = (file, args, options) => {
    if (file === "powershell.exe") return record("notices", options.env.PUBLICATION_NOTICE);
    if (args.includes("build")) return record("builds", options.env.SOFASCORE_DATA_DIR);
    return run(file, args, options);
};
syncBuiltinESMExports();
