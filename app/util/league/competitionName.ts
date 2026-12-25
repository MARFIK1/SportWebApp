import type { Competition } from "./leagueRegistry";

/** Competitions with a different name in each language; leagues and national cups keep their own names. */
const NAME_KEYS: Record<string, string> = {
    "uefa-champions-league": "competition_champions_league",
    "uefa-europa-league": "competition_europa_league",
    "uefa-conference-league": "competition_conference_league",
    "uefa-super-cup": "competition_super_cup",
    "fifa-world-cup": "competition_world_cup",
    "fifa-world-cup-qualifiers-europe": "competition_world_cup_qualifiers",
    "uefa-euro": "competition_euro",
    "uefa-euro-qualifiers": "competition_euro_qualifiers",
    "uefa-nations-league": "competition_nations_league",
};

/** Shorter names for phones, where the full ones take two lines under a date. */
const SHORT_NAMES: Record<string, string> = {
    "uefa-super-cup": "competition_super_cup_short",
    "fifa-world-cup": "competition_world_cup_short",
    "fifa-world-cup-qualifiers-europe": "competition_world_cup_qualifiers_short",
    "uefa-euro": "competition_euro_short",
    "austria-bundesliga": "Bundesliga",
    "belgium-jupiler-pro-league": "Pro League",
    "greece-super-league": "Super League",
    "saudi-arabia-saudi-pro-league": "Pro League",
    "scotland-premiership": "Premiership",
};

export function competitionName({ slug, name }: Pick<Competition, "slug" | "name">, t: (key: string) => string): string {
    return NAME_KEYS[slug] ? t(NAME_KEYS[slug]) : name;
}

export function competitionShortName(competition: Pick<Competition, "slug" | "name">, t: (key: string) => string): string {
    return SHORT_NAMES[competition.slug] ? t(SHORT_NAMES[competition.slug]) : competitionName(competition, t);
}
