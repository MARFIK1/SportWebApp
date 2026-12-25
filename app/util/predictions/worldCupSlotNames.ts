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
