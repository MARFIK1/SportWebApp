import { execFileSync, execSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const VERCEL_PROJECT = "sport-web-app";
export const VERCEL_SCOPE = "sportwebapp-project";
export const VERCEL_PROD_DOMAIN = "sport-web-app-eight.vercel.app";
export const MARKER_URL = `https://${VERCEL_PROD_DOMAIN}/publication.json`;

export function reportsDir(root) {
    const custom = process.env.PREBUILD_SOURCE_REPORTS_DIR || process.env.SOFASCORE_REPORTS_DIR;
    return custom ? path.resolve(root, custom) : path.join(root, "SofascoreData", "reports");
}

const inside = (parent, dir) => {
    const relative = path.relative(parent, dir);
    return !relative || !(relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative));
};

// The state must outlive the checkout and %TEMP%: an older deploy script would upload a state folder inside
// the checkout, and Windows Storage Sense deletes old files from %TEMP%.
export function stateDir(root) {
    const { SPORTWEBAPP_PUBLICATION_DIR: custom, ProgramData: programData } = process.env;
    const chosen = custom || (programData && path.join(programData, "SportWebApp", "publication"));
    if (!chosen) throw new Error("set SPORTWEBAPP_PUBLICATION_DIR to a lasting folder outside the checkout");
    const dir = path.resolve(chosen);
    for (const [place, parent] of [["the checkout", root], ["the temporary folder", os.tmpdir()]]) {
        if (inside(parent, dir)) throw new Error(`the publication state cannot be kept in ${place}: ${dir}`);
    }
    return dir;
}

export const buildReceipt = (root) =>
    path.resolve(root, process.env.NEXT_DIST_DIR || (process.env.VERCEL ? ".next" : "next-build"), "publication-build.json");

export function runVercel(args, cwd) {
    const token = process.env.VERCEL_TOKEN;
    const project = args[0] === "link" ? ["--project", VERCEL_PROJECT] : [];
    const command = ["npx", "--yes", "vercel", ...args, ...project, "--scope", VERCEL_SCOPE].join(" ");
    console.log(`${command}\n`);
    try {
        execSync(token ? `${command} --token "${token.replaceAll('"', '\\"')}"` : command, {
            cwd, stdio: "inherit", env: { ...process.env, FORCE_COLOR: "1" },
        });
    } catch (error) {
        throw new Error(`vercel ${args[0]} failed with exit code ${error.status ?? error.code}`);
    }
}

const TOAST = `
$ErrorActionPreference = 'Stop'
$null = [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
$null = [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime]
$xml = New-Object Windows.Data.Xml.Dom.XmlDocument
$xml.LoadXml('<toast><visual><binding template="ToastGeneric"><text/><text/></binding></visual></toast>')
$texts = $xml.GetElementsByTagName('text')
$null = $texts.Item(0).AppendChild($xml.CreateTextNode('SportWebApp'))
$null = $texts.Item(1).AppendChild($xml.CreateTextNode($env:PUBLICATION_NOTICE))
$app = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($app).Show((New-Object Windows.UI.Notifications.ToastNotification $xml))
`;

export function notifyWindows(text) {
    if (process.platform !== "win32") return;
    execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(TOAST, "utf16le").toString("base64")], {
        env: { ...process.env, PUBLICATION_NOTICE: text.slice(0, 250) }, stdio: "ignore", timeout: 15_000, windowsHide: true,
    });
}
