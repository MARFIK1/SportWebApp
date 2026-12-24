const WORLD_CUP_SLOT_TEAM_RE = /^(?:[12][A-Z]|[GH][12]|[WL]\d+|3[A-Z](?:\/3[A-Z])+|TBD)$/i;

export function isWorldCupPlaceholderTeamName(name: string): boolean {
    const normalized = name.trim().toLowerCase();
    return WORLD_CUP_SLOT_TEAM_RE.test(name.trim()) || /^(?:winner|loser)\b/.test(normalized);
}

export function winnerSlotFromTeamName(name: string): number | null {
    const match = /^w(\d+)$/i.exec(name.trim());
    if (!match) return null;
    const slot = Number(match[1]);
    return Number.isFinite(slot) ? slot : null;
}

export function loserSlotFromTeamName(name: string): number | null {
    const match = /^l(\d+)$/i.exec(name.trim());
    if (!match) return null;
    const slot = Number(match[1]);
    return Number.isFinite(slot) ? slot : null;
}

/** Explains a place of the bracket that has no team yet, such as 2A, 3A/3B/3C or W73. */
export function teamLabel(name: string, t: (key: string) => string): string {
    if (!isWorldCupPlaceholderTeamName(name)) return name;
    const code = name.trim().toUpperCase();
    const fill = (key: string, values: Record<string, string>) =>
        Object.entries(values).reduce((text, [field, value]) => text.replace(`{${field}}`, value), t(key));
    const [, outcome, number] = code.match(/^([WL])(\d+)$/) ?? [];
    if (outcome) return fill(outcome === "W" ? "league_slot_winner" : "league_slot_loser", { number });
    const [, place, group] = code.match(/^([12])([A-Z])$/) ?? code.replace(/^([GH])([12])$/, "$2$1").match(/^([12])([GH])$/) ?? [];
    if (place) return fill("league_slot_place", { place, group });
    if (code.startsWith("3")) return fill("league_slot_third", { groups: code.replaceAll("3", "").replaceAll("/", ", ") });
    return code === "TBD" ? t("league_slot_unknown") : name;
}
