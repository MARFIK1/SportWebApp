import type { PlayerGame, PlayerMark } from "./playerView";

/** A player from the bench in the last minute still played. */
export function minutesOf({ time }: PlayerGame): number | null {
    return time && Math.max(1, time.to - time.from);
}

/** The width of marks with their minutes, in percent of the shortest line. The label "45+2'" is wider than the icon. */
const widthOf = (marks: PlayerMark[]) => marks.reduce((sum, { label }) => sum + Math.max(10, label.length * 3.4), 0);

/** Marks that would cover each other stand side by side. The place is in percent of the line. */
export function groupMarks(marks: PlayerMark[], length: number): { at: number; marks: PlayerMark[] }[] {
    const groups: { at: number; marks: PlayerMark[] }[] = [];
    const add = (group: { at: number; marks: PlayerMark[] }) => {
        const last = groups.at(-1);
        if (!last || group.at - last.at >= (widthOf(last.marks) + widthOf(group.marks)) / 2) {
            groups.push(group);
            return;
        }
        groups.pop();
        const both = [...last.marks, ...group.marks];
        add({ at: both.reduce((sum, { minute }) => sum + minute, 0) / both.length / length * 100, marks: both });
    };
    for (const mark of marks) add({ at: mark.minute / length * 100, marks: [mark] });
    return groups;
}

/** Matches in which other players of the team have ratings, from the oldest. */
export function comparedGames(games: PlayerGame[]): PlayerGame[] {
    return games.filter(({ teammates }) => teammates.length > 0).reverse();
}

/** Whole numbers around all ratings of these matches. */
export function ratingRange(games: PlayerGame[]): { low: number; high: number } {
    const ratings = games.flatMap(({ rating, teammates }) => [...(rating !== null ? [rating] : []), ...teammates.map((other) => other.rating)]);
    const low = Math.floor(Math.min(...ratings));
    return { low, high: Math.max(low + 1, Math.ceil(Math.max(...ratings))) };
}

/** Sizes on a phone, where the chart is the lowest. On a computer everything is a little larger. */
const HEIGHT = 240;
const STEP = 10;
const BESIDE = 24;
/** Circles nearer than this would touch the large circle of the player. */
const NEAR = 23;
/** The least distance between two small circles. */
const APART = 7.5;

export interface CirclePlace {
    /** Beside the large circle of the player, on its left or right. */
    side: -1 | 0 | 1;
    /** How many steps to the right, also a half of one. */
    step: number;
}

/** Moves the small circles sideways, so that each of them can be seen. Returns the places in the order of the ratings. */
export function spreadRatings(ratings: number[], own: number | null, { low, high }: { low: number; high: number }): CirclePlace[] {
    const pixels = (difference: number) => difference * HEIGHT / (high - low);
    const placed: { x: number; rating: number }[] = [];
    const isFree = (x: number, rating: number) => placed.every((other) => Math.hypot(other.x - x, pixels(other.rating - rating)) >= APART);
    const result: CirclePlace[] = [];
    const place = (index: number, side: CirclePlace["side"], step: number) => {
        placed.push({ x: side * BESIDE + step * STEP, rating: ratings[index] });
        result[index] = { side, step };
    };

    for (const rating of Array.from(new Set(ratings)).sort((a, b) => b - a)) {
        const same = ratings.flatMap((other, index) => other === rating ? [index] : []);
        if (own !== null && Math.abs(pixels(rating - own)) < NEAR) {
            for (const index of same) {
                const steps = ([-1, 1] as const).map((side) => {
                    let step = 0;
                    while (!isFree(side * (BESIDE + step * STEP), rating)) step += .5;
                    return { side, step };
                });
                const { side, step } = steps[1].step < steps[0].step ? steps[1] : steps[0];
                place(index, side, side * step);
            }
            continue;
        }
        // Equal ratings stand in the middle, unless a circle just above them is in the way.
        const shift = [0, .5, -.5, 1, -1, 1.5, -1.5, 2, -2]
            .find((moved) => same.every((_, order) => isFree((order - (same.length - 1) / 2 + moved) * STEP, rating))) ?? 0;
        same.forEach((index, order) => place(index, 0, order - (same.length - 1) / 2 + shift));
    }
    return result;
}
