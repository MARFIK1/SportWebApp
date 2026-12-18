import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import rawModelArtifactId from "../scripts/lib/model-artifact-id.cjs";

type ArtifactIdentity = {
    artifact_id: string | null;
    source: "explicit" | "legacy" | "legacy-file" | "unverifiable";
    reason?: string;
};

const modelArtifactId = rawModelArtifactId as {
    artifactIdentityFromManifestText: (
        text: string,
        options: { sha256: (content: Uint8Array) => string; artifactSha256: () => string | null },
    ) => ArtifactIdentity;
    artifactIdentityFromManifestBytes: (
        bytes: Uint8Array,
        options: { sha256: (content: Uint8Array) => string; artifactSha256: () => string | null },
    ) => ArtifactIdentity;
    pythonCanonicalJson: (text: string) => string;
};

type Vector = {
    name: string;
    manifest_text: string;
    expected_artifact_id: string | null;
    artifact_base64?: string;
};

const sha256 = (content: Uint8Array) => crypto.createHash("sha256").update(content).digest("hex");
const withoutArtifact = { sha256, artifactSha256: () => null };

const vectors: Vector[] = JSON.parse(
    fs.readFileSync(
        path.join(process.cwd(), "SofascoreData", "tests", "fixtures", "model_artifact_id_vectors.json"),
        "utf-8",
    ),
).vectors;

describe("model artifact ID contract", () => {
    it("matches the IDs Python derives for the shared vectors", () => {
        expect(vectors.length).toBeGreaterThanOrEqual(8);
        for (const vector of vectors) {
            const artifact = vector.artifact_base64 ? Buffer.from(vector.artifact_base64, "base64") : null;
            const identity = modelArtifactId.artifactIdentityFromManifestBytes(
                Buffer.from(vector.manifest_text, "utf-8"),
                { sha256, artifactSha256: () => (artifact ? sha256(artifact) : null) },
            );
            expect({ name: vector.name, id: identity.artifact_id }).toEqual({
                name: vector.name,
                id: vector.expected_artifact_id,
            });
            if (vector.expected_artifact_id === null) {
                expect(identity.source).toBe("unverifiable");
            }
        }
    });

    it("serializes like Python json.dumps with sorted keys", () => {
        const canonical = modelArtifactId.pythonCanonicalJson;
        expect(canonical('{"b": 1.0, "a": [1e-7, 1E16, 1e15, 0.0001, 0.00001, -0.0, -0, 5e-324]}'))
            .toBe('{"a":[1e-07,1e+16,1000000000000000.0,0.0001,1e-05,-0.0,0,5e-324],"b":1.0}');
        expect(canonical('{"n": 123456789012345678901234567890, "x": null, "t": true, "f": false}'))
            .toBe('{"f":false,"n":123456789012345678901234567890,"t":true,"x":null}');
        expect(canonical('{"\\ud83d\\ude00": 1, "\\uff5a": 2, "\\u00e9": 3, "Z": 4, "z": 5}'))
            .toBe('{"Z":4,"z":5,"\u00e9":3,"\uff5a":2,"\ud83d\ude00":1}');
        expect(canonical('{"s": "a\\u0001\\t\\"\\\\\\u2028\\/"}')).toBe('{"s":"a\\u0001\\t\\"\\\\\u2028/"}');
        expect(canonical('{"k": 1, "k": 2}')).toBe('{"k":2}');
        expect(canonical('[NaN, Infinity, -Infinity, 1e400]')).toBe("[NaN,Infinity,-Infinity,Infinity]");
    });

    it("reports manifests Python cannot read the same way as unverifiable", () => {
        const identity = (text: string) => modelArtifactId.artifactIdentityFromManifestText(text, withoutArtifact);
        expect(
            modelArtifactId.artifactIdentityFromManifestBytes(Buffer.from([0xef, 0xbb, 0xbf, 0x7b, 0x7d]), withoutArtifact).source,
        ).toBe("unverifiable");
        expect(modelArtifactId.artifactIdentityFromManifestBytes(Buffer.from([0x7b, 0xff, 0x7d]), withoutArtifact).reason)
            .toMatch(/UTF-8/);
        expect(identity("\ufeff{\"created_at\": \"t\"}").source).toBe("unverifiable");
        expect(identity("{\"created_at\": \"t\",}").source).toBe("unverifiable");
        expect(identity("[1, 2]").source).toBe("unverifiable");
        expect(identity("{\"created_at\": \"\\ud800\"}").source).toBe("unverifiable");
        expect(identity("{\"artifact_id\": 7}").source).toBe("unverifiable");
        expect(identity("{\"created_at\": \"t\", \"metadata\": [1]}").source).toBe("unverifiable");
        expect(identity("{}").reason).toMatch(/embedded/);
    });
});
