import { NATIONAL_TEAMS_PL } from "./nationalTeams";
import type { Locale } from "./translations";

const simple = (name: string) => name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/&/g, "and").replace(/[^a-z]+/g, " ").trim();

let codes: Map<string, string> | undefined;

/** English names of countries with their codes, such as "norway" and "NO". */
function countryCodes(): Map<string, string> {
    if (codes) return codes;
    const names = new Intl.DisplayNames(["en"], { type: "region" });
    const letters = Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ");
    const found = letters.flatMap((first) => letters.map((second) => first + second))
        .map((code) => [simple(names.of(code) ?? code), code] as const);
    // Some countries also have an old code, which comes later in the alphabet or has no name.
    codes = new Map(found.reverse());
    return codes;
}

/** The country of a player, which can be one without a national team in the app. A name that is not known stays as it is. */
export function countryName(name: string, locale: Locale): string {
    if (locale === "en") return name;
    const code = countryCodes().get(simple(name));
    return NATIONAL_TEAMS_PL[name] ?? (code && new Intl.DisplayNames([locale], { type: "region" }).of(code)) ?? name;
}
