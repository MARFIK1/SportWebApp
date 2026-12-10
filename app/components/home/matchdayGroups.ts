import type { PredictionMatch } from "@/types/predictions";

export interface MatchdaySection {
    dataPath: string;
    leagueName: string;
    slug: string;
    matches: PredictionMatch[];
}

export interface FavoriteMatch {
    match: PredictionMatch;
    section: MatchdaySection;
}

export interface RemainingSection extends MatchdaySection {
    movedToFavorites: number;
}

export function splitFavoriteMatches(
    sections: MatchdaySection[],
    isFavoriteMatch: (match: PredictionMatch) => boolean,
): { favorites: FavoriteMatch[]; sections: RemainingSection[] } {
    const favorites: FavoriteMatch[] = [];
    const rest = sections.map(section => {
        const matches: PredictionMatch[] = [];
        for (const match of section.matches) {
            if (isFavoriteMatch(match)) favorites.push({ match, section });
            else matches.push(match);
        }
        return { ...section, matches, movedToFavorites: section.matches.length - matches.length };
    }).filter(section => section.matches.length + section.movedToFavorites > 0);

    return { favorites, sections: rest };
}

export function visibleMatchdayGroups(
    sections: MatchdaySection[],
    { isFavoriteMatch, isFavoriteLeague, favoritesOnly, order }: {
        isFavoriteMatch: (match: PredictionMatch) => boolean;
        isFavoriteLeague: (slug: string) => boolean;
        favoritesOnly: boolean;
        order: (a: PredictionMatch, b: PredictionMatch) => number;
    },
) {
    const split = splitFavoriteMatches(sections, isFavoriteMatch);
    const favorites = split.favorites.sort((a, b) => order(a.match, b.match));
    const leagues = split.sections
        .filter(section => !favoritesOnly || isFavoriteLeague(section.slug))
        .map(section => ({ ...section, matches: [...section.matches].sort(order) }))
        .sort((a, b) => Number(isFavoriteLeague(b.slug)) - Number(isFavoriteLeague(a.slug)));
    const shownMatches = [...favorites.map(f => f.match), ...leagues.flatMap(section => section.matches)];

    return { favorites, leagues, shownMatches };
}
