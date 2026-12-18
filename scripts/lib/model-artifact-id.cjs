class PyInt {
    constructor(value) {
        this.value = value;
    }
}

class PyFloat {
    constructor(value) {
        this.value = value;
    }
}

class PythonJsonError extends Error {}

function parsePythonJson(text) {
    let index = 0;

    const fail = (message) => {
        throw new PythonJsonError(message + " at offset " + index);
    };
    const skipWhitespace = () => {
        while (index < text.length && " \t\n\r".includes(text[index])) index++;
    };
    const expectLiteral = (literal, value) => {
        if (text.startsWith(literal, index)) {
            index += literal.length;
            return value;
        }
        return undefined;
    };

    function parseString() {
        index++;
        let result = "";
        for (;;) {
            if (index >= text.length) fail("unterminated string");
            const char = text[index];
            if (char === "\"") {
                index++;
                return result;
            }
            if (char.charCodeAt(0) < 0x20) fail("control character in string");
            if (char !== "\\") {
                result += char;
                index++;
                continue;
            }
            const escape = text[index + 1];
            const simple = { "\"": "\"", "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };
            if (escape in simple) {
                result += simple[escape];
                index += 2;
                continue;
            }
            if (escape !== "u") fail("invalid escape");
            const hex = text.slice(index + 2, index + 6);
            if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail("invalid unicode escape");
            result += String.fromCharCode(parseInt(hex, 16));
            index += 6;
        }
    }

    function parseNumber() {
        const match = /^(-?(?:0|[1-9]\d*))(\.\d+)?([eE][-+]?\d+)?/.exec(text.slice(index));
        if (!match) fail("invalid number");
        index += match[0].length;
        if (match[2] === undefined && match[3] === undefined) return new PyInt(BigInt(match[1]));
        return new PyFloat(Number(match[0]));
    }

    function parseValue() {
        skipWhitespace();
        const char = text[index];
        if (char === "{") return parseObject();
        if (char === "[") return parseArray();
        if (char === "\"") return parseString();
        for (const [literal, value] of [
            ["null", null],
            ["true", true],
            ["false", false],
            ["NaN", new PyFloat(NaN)],
            ["Infinity", new PyFloat(Infinity)],
            ["-Infinity", new PyFloat(-Infinity)],
        ]) {
            const parsed = expectLiteral(literal, value);
            if (parsed !== undefined) return parsed;
        }
        return parseNumber();
    }

    function parseObject() {
        index++;
        const result = new Map();
        skipWhitespace();
        if (text[index] === "}") {
            index++;
            return result;
        }
        for (;;) {
            skipWhitespace();
            if (text[index] !== "\"") fail("expected object key");
            const key = parseString();
            skipWhitespace();
            if (text[index] !== ":") fail("expected colon");
            index++;
            result.set(key, parseValue());
            skipWhitespace();
            if (text[index] === ",") {
                index++;
                continue;
            }
            if (text[index] === "}") {
                index++;
                return result;
            }
            fail("expected comma or closing brace");
        }
    }

    function parseArray() {
        index++;
        const result = [];
        skipWhitespace();
        if (text[index] === "]") {
            index++;
            return result;
        }
        for (;;) {
            result.push(parseValue());
            skipWhitespace();
            if (text[index] === ",") {
                index++;
                continue;
            }
            if (text[index] === "]") {
                index++;
                return result;
            }
            fail("expected comma or closing bracket");
        }
    }

    const value = parseValue();
    skipWhitespace();
    if (index !== text.length) fail("extra data");
    return value;
}

function pythonFloatRepr(value) {
    if (Number.isNaN(value)) return "NaN";
    if (value === Infinity) return "Infinity";
    if (value === -Infinity) return "-Infinity";
    if (value === 0) return Object.is(value, -0) ? "-0.0" : "0.0";

    const sign = value < 0 ? "-" : "";
    const [mantissa, exponentText] = Math.abs(value).toExponential().split("e");
    const digits = mantissa.replace(".", "");
    const exponent = Number(exponentText);
    const pointPosition = exponent + 1;
    if (pointPosition > -4 && pointPosition <= 16) {
        if (pointPosition <= 0) return sign + "0." + "0".repeat(-pointPosition) + digits;
        if (pointPosition >= digits.length) return sign + digits + "0".repeat(pointPosition - digits.length) + ".0";
        return sign + digits.slice(0, pointPosition) + "." + digits.slice(pointPosition);
    }
    const scientific = digits.length > 1 ? digits[0] + "." + digits.slice(1) : digits;
    const exponentSign = exponent < 0 ? "-" : "+";
    return sign + scientific + "e" + exponentSign + String(Math.abs(exponent)).padStart(2, "0");
}

const STRING_ESCAPES = { "\\": "\\\\", "\"": "\\\"", "\b": "\\b", "\f": "\\f", "\n": "\\n", "\r": "\\r", "\t": "\\t" };

function pythonQuote(value) {
    if (!value.isWellFormed()) throw new PythonJsonError("string cannot be encoded as UTF-8");
    return "\"" + value.replace(/[\x00-\x1f\\"]/g, (char) =>
        STRING_ESCAPES[char] ?? "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0"),
    ) + "\"";
}

function compareCodePoints(left, right) {
    const a = Array.from(left);
    const b = Array.from(right);
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
        const difference = a[i].codePointAt(0) - b[i].codePointAt(0);
        if (difference !== 0) return difference;
    }
    return a.length - b.length;
}

function serialize(node) {
    if (node === null) return "null";
    if (node === true) return "true";
    if (node === false) return "false";
    if (typeof node === "string") return pythonQuote(node);
    if (node instanceof PyInt) return node.value.toString();
    if (node instanceof PyFloat) return pythonFloatRepr(node.value);
    if (Array.isArray(node)) return "[" + node.map(serialize).join(",") + "]";
    const keys = [...node.keys()].sort(compareCodePoints);
    return "{" + keys.map((key) => pythonQuote(key) + ":" + serialize(node.get(key))).join(",") + "}";
}

function pythonCanonicalJson(text) {
    return serialize(parsePythonJson(text));
}

function truthy(node) {
    if (node === undefined || node === null || node === false) return false;
    if (node === true) return true;
    if (typeof node === "string" || Array.isArray(node)) return node.length > 0;
    if (node instanceof PyInt) return node.value !== 0n;
    if (node instanceof PyFloat) return node.value !== 0;
    return node.size > 0;
}

function unverifiable(reason) {
    return { artifact_id: null, source: "unverifiable", reason };
}

function dictOrEmpty(node) {
    if (!truthy(node)) return new Map();
    if (!(node instanceof Map)) throw new PythonJsonError("expected an object");
    return node;
}

function artifactIdentityFromManifestText(text, { sha256, artifactSha256 }) {
    let manifest;
    try {
        manifest = parsePythonJson(text);
    } catch (error) {
        return unverifiable("manifest is not JSON Python can read: " + error.message);
    }
    if (!(manifest instanceof Map)) return unverifiable("manifest is not a JSON object");
    if (manifest.size === 0) return unverifiable("empty manifest; Python uses the manifest embedded in the artifact");

    try {
        const metadata = dictOrEmpty(manifest.get("metadata"));
        for (const key of ["training", "promotion", "release"]) dictOrEmpty(metadata.get(key));
        dictOrEmpty(manifest.get("reproducibility"));

        const explicit = manifest.get("artifact_id");
        if (truthy(explicit)) {
            if (typeof explicit !== "string") return unverifiable("artifact_id is not a string");
            return { artifact_id: explicit, source: "explicit" };
        }

        const field = (key) => (manifest.has(key) ? manifest.get(key) : null);
        const payload = new Map([
            ["created_at", field("created_at")],
            ["dataset_hash", field("dataset_hash")],
            ["code_hash", field("code_hash")],
            ["targets", manifest.has("targets") ? manifest.get("targets") : []],
            ["metadata", metadata],
        ]);
        if ([...payload.values()].some(truthy)) {
            const canonical = new TextEncoder().encode(serialize(payload));
            return { artifact_id: "legacy-" + sha256(canonical).slice(0, 20), source: "legacy" };
        }
    } catch (error) {
        return unverifiable("manifest cannot be hashed like Python: " + error.message);
    }

    const artifactHash = artifactSha256();
    if (artifactHash) {
        return { artifact_id: "legacy-file-" + artifactHash.slice(0, 16), source: "legacy-file" };
    }
    return unverifiable("manifest has no identity fields and the artifact file is missing");
}

function artifactIdentityFromManifestBytes(bytes, options) {
    let text;
    try {
        text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch (error) {
        return unverifiable("manifest cannot be read as UTF-8: " + error.message);
    }
    return artifactIdentityFromManifestText(text, options);
}

module.exports = {
    artifactIdentityFromManifestBytes,
    artifactIdentityFromManifestText,
    pythonCanonicalJson,
};
