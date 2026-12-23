import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { nextDay, snapshot, writeSnapshot, type Snapshot } from "./publication";

export type Marker = { id: string; generated_at: string };
type Reply = { status: number; body: string } | "drop";

export const DAY_MS = 24 * 60 * 60 * 1000;
export const LINK = JSON.stringify({ projectId: "project", orgId: "team" });

export function tree(dir: string): Record<string, string> {
    if (!fs.existsSync(dir)) return {};
    return Object.fromEntries((fs.readdirSync(dir, { recursive: true }) as string[])
        .sort()
        .map((name) => [name.replaceAll("\\", "/"), path.join(dir, name)])
        .filter(([, file]) => fs.statSync(file).isFile())
        .map(([name, file]) => [name, fs.readFileSync(file).toString("base64")]));
}

export class Production {
    marker: Marker | null = null;
    queue: Reply[] = [];
    down = false;
    requests: Array<{ url: string; cache: string | undefined }> = [];
    private server = http.createServer((request, response) => {
        this.requests.push({ url: request.url ?? "", cache: request.headers["cache-control"] });
        const reply = this.queue.shift() ?? this.answer();
        if (reply === "drop") request.socket.destroy();
        else response.writeHead(reply.status).end(reply.body);
    });

    private answer(): Reply {
        if (this.down) return "drop";
        return this.marker ? { status: 200, body: JSON.stringify(this.marker) } : { status: 404, body: "<html>Not found</html>" };
    }

    async open(): Promise<string> {
        await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
        return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/publication.json`;
    }

    close() {
        this.server.closeAllConnections();
        return new Promise((resolve) => this.server.close(resolve));
    }
}

export class Site {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "publication-site-"));
    state = fs.mkdtempSync(path.join(os.tmpdir(), "publication-state-"));
    receipt = path.join(this.root, "next-build", "publication-build.json");
    dataDir = path.join(this.root, "data-build");
    reports = path.join(this.root, "SofascoreData", "reports");
    data: Snapshot = snapshot();

    constructor() {
        this.write("package.json", "{}");
        this.write("public/logo.png", "logo");
        this.write("app/page.tsx", "page");
        this.write(".env.local", "SECRET=1");
        this.write(".gitignore", "/.data/\n/next-build/\n");
        this.write(".vercel/project.json", LINK);
        this.write("logs/daily.log", "log");
    }

    write(file: string, body: string) {
        const target = path.join(this.root, file);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, body);
    }

    read(file: string) {
        const target = path.join(this.state, file);
        return fs.existsSync(target) ? JSON.parse(fs.readFileSync(target, "utf8")) : null;
    }

    receiptBody() {
        return fs.existsSync(this.receipt) ? JSON.parse(fs.readFileSync(this.receipt, "utf8")) : null;
    }

    writeData() {
        fs.rmSync(this.dataDir, { recursive: true, force: true });
        writeSnapshot(this.dataDir, this.data);
        fs.rmSync(this.reports, { recursive: true, force: true });
        fs.cpSync(path.join(this.dataDir, "reports"), this.reports, { recursive: true });
    }

    tomorrow(change: (data: Snapshot) => void = () => {}) {
        const later = (instant: string) => new Date(Date.parse(instant) + DAY_MS).toISOString();
        const { generatedAt, window } = this.data;
        this.data = nextDay(this.data);
        this.data.generatedAt = later(generatedAt);
        if (window) {
            this.data.window = { min: later(window.min).slice(0, 10), max: null, reference: later(window.reference).slice(0, 10) };
        }
        change(this.data);
        this.writeData();
    }

    remove() {
        for (const dir of [this.root, this.state]) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
}
