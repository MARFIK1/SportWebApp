import type { Locale } from "./translations";

/** Names from the data that the standard list of countries does not have or calls differently. */
const OTHER_NAMES: Record<string, string> = {
    england: "Anglia",
    scotland: "Szkocja",
    wales: "Walia",
    "northern ireland": "Irlandia Północna",
    "republic of ireland": "Irlandia",
    "czech republic": "Czechy",
    turkey: "Turcja",
    "cote d ivoire": "Wybrzeże Kości Słoniowej",
    "ivory coast": "Wybrzeże Kości Słoniowej",
    "dr congo": "Demokratyczna Republika Konga",
    "congo republic": "Kongo",
    "cabo verde": "Republika Zielonego Przylądka",
    "south africa": "RPA",
    palestine: "Palestyna",
    "chinese taipei": "Tajwan",
};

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

/** The data has English names of countries. A name that is not known stays as it is. */
export function countryName(name: string, locale: Locale): string {
    if (locale === "en") return name;
    const key = simple(name);
    const code = countryCodes().get(key);
    return OTHER_NAMES[key] ?? (code && new Intl.DisplayNames([locale], { type: "region" }).of(code)) ?? name;
}
