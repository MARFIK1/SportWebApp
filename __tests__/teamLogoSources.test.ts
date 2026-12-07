import { GET } from "@/app/api/team-logo/[id]/route";
import { teamLogoUrls } from "@/app/util/urls";

const originalFlag = process.env.NEXT_PUBLIC_DISABLE_REMOTE_LOGOS;
const originalFetch = global.fetch;
const missingLocalId = "987654321";

function requestLogo(id: string, name: string) {
    return GET(new Request(`http://127.0.0.1/api/team-logo/${id}?name=${encodeURIComponent(name)}`), {
        params: Promise.resolve({ id }),
    });
}

beforeEach(() => {
    global.fetch = jest.fn(async () => new Response(new Uint8Array([1]), { headers: { "content-type": "image/png" } }));
});

afterEach(() => {
    global.fetch = originalFetch;
    if (originalFlag === undefined) delete process.env.NEXT_PUBLIC_DISABLE_REMOTE_LOGOS;
    else process.env.NEXT_PUBLIC_DISABLE_REMOTE_LOGOS = originalFlag;
});

describe("team logo sources", () => {
    it("keeps the remote sources in the normal app", () => {
        delete process.env.NEXT_PUBLIC_DISABLE_REMOTE_LOGOS;
        expect(teamLogoUrls(0, "Club")).toEqual([
            "/team-logos/0.png",
            "https://img.sofascore.com/api/v1/team/0/image",
            "https://img.sofascore.com/api/v1/team/0/image/small",
            "/api/team-logo/0?name=Club",
        ]);
    });

    it("lists only local sources in offline mode", () => {
        process.env.NEXT_PUBLIC_DISABLE_REMOTE_LOGOS = "1";
        expect(teamLogoUrls(0, "Club")).toEqual(["/team-logos/0.png", "/api/team-logo/0?name=Club"]);
    });

    it("serves the placeholder without a network request in offline mode", async () => {
        process.env.NEXT_PUBLIC_DISABLE_REMOTE_LOGOS = "1";
        const response = await requestLogo(missingLocalId, "Offline Club");

        expect(global.fetch).not.toHaveBeenCalled();
        expect(response.headers.get("x-team-logo-source")).toBe("fallback");
    });

    it("still asks the remote source in the normal app", async () => {
        delete process.env.NEXT_PUBLIC_DISABLE_REMOTE_LOGOS;
        const response = await requestLogo(missingLocalId, "Online Club");

        expect(global.fetch).toHaveBeenCalled();
        expect(response.headers.get("x-team-logo-source")).toBe("sofascore");
    });
});
