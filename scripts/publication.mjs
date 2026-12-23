import path from "node:path";
import { parseArgs } from "node:util";
import { MARKER_URL, ROOT, buildReceipt, reportsDir, stateDir } from "./lib/publication-site.mjs";
import publication from "./lib/publication-deploy.cjs";

const USAGE = `npm run publication -- <command>
  status                                          the published version and the last blocked attempt
  accept <id...> --reason "<why>"                 publish the listed changes anyway, once, within 72 hours
  init --from <snapshot> [--replaces <id>]        first baseline, from the snapshot that is online now
Use --root <checkout> to work on another checkout.`;

const { positionals: [command, ...ids], values } = parseArgs({
    allowPositionals: true,
    options: { from: { type: "string" }, replaces: { type: "string" }, reason: { type: "string" }, root: { type: "string" } },
});
const root = values.root ? path.resolve(values.root) : ROOT;

try {
    const options = { root, markerUrl: MARKER_URL, reportsDir: reportsDir(root), stateDir: stateDir(root), buildReceipt: buildReceipt(root) };
    if (command === "status") {
        publication.status(options);
    } else if (command === "accept" && ids.length) {
        for (const item of Object.values(publication.acceptFindings({ ...options, ids, reason: values.reason }))) {
            console.log(`accepted until ${item.expires_at}: ${item.finding}`);
        }
        console.log("Publish now: npm run deploy:vercel");
    } else if (command === "init" && values.from) {
        const { id } = await publication.initialize({ ...options, from: path.resolve(values.from), replaces: values.replaces });
        console.log(`baseline ${id} saved in ${options.stateDir}`);
    } else {
        console.log(USAGE);
        process.exitCode = command ? 1 : 0;
    }
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
