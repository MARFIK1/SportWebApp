import { isWorldCupPlaceholderTeamName } from "@/app/util/predictions/worldCupSlotNames";
import { PLURAL_TEAMS_PL } from "./nationalTeams";

type Translate = (key: string) => string;

/**
 * The name of a team as the page shows it: national teams in the language of the page, and an explanation
 * for a place of the bracket that has no team yet, such as 2A, 3A/3B/3C or W73.
 * Keys and lookups need the name from the data.
 */
export function teamLabel(name: string, t: Translate): string {
    if (!isWorldCupPlaceholderTeamName(name)) return t(name);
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

/** The pick of the models in words, such as "Pick: Arsenal to win". */
export function pickToWin(name: string, t: Translate): string {
    const team = teamLabel(name, t);
    return t(PLURAL_TEAMS_PL.has(team) ? "match_pick_win_plural" : "match_pick_win").replace("{team}", team);
}
