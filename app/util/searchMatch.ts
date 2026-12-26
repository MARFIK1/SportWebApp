/** Letters that stay as they are after their accents are removed. */
const PLAIN_LETTERS: Record<string, string> = { ł: "l", ø: "o", đ: "d", ı: "i", ß: "ss", æ: "ae", œ: "oe", "'": "", "’": "", "&": " and " };
const known = new Map<string, string>();

function plainCharacter(character: string): string {
    let plain = known.get(character);
    if (plain === undefined) {
        plain = character.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
        plain = PLAIN_LETTERS[plain] ?? plain.replace(/[^\p{L}\p{N}]/gu, " ");
        known.set(character, plain);
    }
    return plain;
}

interface PlainText {
    text: string;
    /** For each letter of the text, its place in the original one. */
    from: number[];
}

function plainText(value: string): PlainText {
    let text = "";
    const from: number[] = [];
    let index = 0;
    for (const character of value) {
        for (const letter of plainCharacter(character).split("")) {
            if (letter === " " && (!text || text.endsWith(" "))) continue;
            text += letter;
            from.push(index);
        }
        index += character.length;
    }
    return { text: text.trimEnd(), from };
}

/** Text without accents, capital letters and punctuation, so "Wlochy" finds "Włochy" and "bodo glimt" finds "Bodø/Glimt". */
export function searchText(value: string): string {
    return plainText(value).text;
}

/** Where the query is in a name: at the start of a word when possible, or -1. The "and" of an "&" is not a word to look for. */
function placeOf(query: string, name: string, { text, from }: PlainText): number {
    const places: number[] = [];
    for (let place = text.indexOf(query); place >= 0; place = text.indexOf(query, place + 1)) {
        if (name[from[place]] !== "&") places.push(place);
    }
    return places.find((place) => place === 0 || text[place - 1] === " ") ?? places[0] ?? -1;
}

/**
 * The items with the query in one of their names: first names that start with it, then names with a word that does.
 * Items that are equally good stay in their order. Letters inside a word count only for an item with one name:
 * the page shows just one of many, so "li" would find Czechia by "Republic" and nobody would know why.
 */
export function findByName<T>(items: T[], names: (item: T) => string[], query: string, limit: number): { found: T[]; total: number } {
    const wanted = searchText(query);
    const groups: T[][] = [[], [], []];
    if (wanted) for (const item of items) {
        const all = names(item);
        const ranks = all.map((name) => {
            const plain = plainText(name);
            const place = placeOf(wanted, name, plain);
            if (place <= 0) return place === 0 ? 0 : 3;
            if (plain.text[place - 1] === " ") return 1;
            return all.length === 1 ? 2 : 3;
        });
        groups[Math.min(...ranks)]?.push(item);
    }
    const found = groups.flat();
    return { found: found.slice(0, limit), total: found.length };
}

/** A name cut into the text before the query, the part that matches it and the rest. */
export function splitByMatch(name: string, query: string): [string, string, string] {
    const wanted = searchText(query);
    const plain = plainText(name);
    const place = wanted ? placeOf(wanted, name, plain) : -1;
    if (place < 0) return [name, "", ""];
    const start = plain.from[place];
    const end = plain.from[place + wanted.length] ?? name.length;
    return [name.slice(0, start), name.slice(start, end), name.slice(end)];
}
