import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import PlayerBoard from "@/app/player/[id]/PlayerBoard";
import { groupMarks, minutesOf, ratingRange, spreadRatings } from "@/app/player/[id]/playerChart";
import { buildPlayerView, type PlayerGame, type PlayerMark, type PlayerView } from "@/app/player/[id]/playerView";
import type { PlayerInfo } from "@/app/util/data/dataService";
import type { PlayerLineup } from "@/app/util/data/predictionService";
import { countryName } from "@/app/util/i18n/countryName";
import { countText } from "@/app/util/i18n/countText";
import translations from "@/app/util/i18n/translations";
import { getCompetitionBySlug } from "@/app/util/league/leagueRegistry";
import type { MatchEventSnapshot } from "@/types/matchEvents";
import type { MatchLineupPlayer, MatchLineupSnapshot } from "@/types/matchLineups";
import type { PredictionReport } from "@/types/predictions";
import type { SofascoreMatch } from "@/types/sofascore";

jest.mock("@/app/components/common/LanguageProvider", () => ({
    useLanguage: () => ({ locale: "pl", t: jest.requireActual("@/app/util/i18n/translations").getTranslations("pl") }),
}));

const TODAY = "2026-12-19";
const LEAGUE = "england-premier-league";
const HIM = 8;

const person = (id: number, extra: object = {}) =>
    ({ id, name: `Jan Gracz${id}`, short_name: `J. Gracz${id}`, jersey_number: String(id), position: "M", ...extra }) as MatchLineupPlayer;
/** The formation 4-3-3 with players 1 to 11. Player 8 is the last one from the right in midfield. */
const eleven = (extra: Record<number, object> = {}) => Array.from({ length: 11 }, (_, index) => person(index + 1, { rating: 6.5, ...extra[index + 1] }));
const without = (id: number) => eleven().map((player) => player.id === id ? person(20, { rating: 6.5 }) : player);

let order = 0;
const event = (type: string, minute: number | undefined, extra: object) => ({ id: String(order++), type, source_type: type, source_class: "regular", minute, ...extra });
const goal = (minute: number, player: number, extra: object = {}) => event("goal", minute, { player: person(player), ...extra });
const card = (minute: number, player: number, kind: string, extra: object = {}) => event("card", minute, { player: person(player), source_class: kind, ...extra });
const change = (minute: number, on: number, off: number) => event("substitution", minute, { player_in: person(on), player_out: person(off) });
/** All events of a match with three goals; the ones not given are scored by others. */
const whole = (...given: ReturnType<typeof event>[]) => [
    ...given, ...[31, 32, 33].slice(given.filter(({ type }) => type === "goal").length).map((minute) => goal(minute, 99)),
    event("period", 45, { text: "HT" }), event("period", 90, { text: "FT", added_time: 999 }),
];

interface Played {
    id: number;
    date: string;
    slug?: string;
    /** Changes in the match, which team 1 wins at home 2:1. */
    match?: Partial<SofascoreMatch>;
    /** The team in the lineup. */
    side?: "home" | "away";
    starters?: MatchLineupPlayer[];
    substitutes?: MatchLineupPlayer[];
    formation?: string;
    events?: unknown[];
}
interface Sources {
    playerId?: number;
    profile?: Partial<PlayerInfo> | null;
    reports?: Record<string, unknown[]>;
}

function view(played: Played[], { playerId = HIM, profile = null, reports = {} }: Sources = {}): PlayerView | null {
    const seasons = new Map<string, SofascoreMatch[]>();
    const snapshots = new Map<number, MatchLineupSnapshot>();
    const lineups: PlayerLineup[] = [];
    for (const { id, date, slug = LEAGUE, match, side = "home", starters, substitutes = [], formation = "4-3-3" } of played) {
        const saved = {
            event_id: id, date, round: 1, season: "26/27", status: "finished", home_score: 2, away_score: 1,
            home_team_id: 1, home_team: "T1", away_team_id: 100 + id, away_team: `R${id}`, ...match,
        } as SofascoreMatch;
        seasons.set(slug, [...(seasons.get(slug) ?? []), saved]);
        if (!starters) continue;
        const none = { starters: [], substitutes: [] };
        snapshots.set(id, { home: none, away: none, [side]: { formation, starters, substitutes } } as unknown as MatchLineupSnapshot);
        const player = [...starters, ...substitutes].find((other) => other.id === playerId);
        if (player) lineups.push({ day: date, eventId: id, side, teamName: saved[`${side}_team`], player });
    }
    return buildPlayerView({
        playerId, profile: profile as PlayerInfo | null, today: TODAY,
        lineups: lineups.sort((a, b) => b.day.localeCompare(a.day)),
        seasons: Array.from(seasons, ([slug, matches]) => ({ competition: getCompetitionBySlug(slug)!, matches })),
        loadReport: (day) => reports[day] ? { matches: reports[day] } as unknown as PredictionReport : null,
        loadLineup: (_, eventId) => snapshots.get(eventId) ?? null,
        loadEvents: (_, eventId) => {
            const events = played.find(({ id }) => id === eventId)?.events;
            return events ? { events } as unknown as MatchEventSnapshot : null;
        },
    });
}
/** One match, by default with player 8 from the start. */
const one = (played: Partial<Played>, sources?: Sources) => view([{ id: 1, date: "2026-12-10", starters: eleven(), events: whole(), ...played }], sources)!.games[0];
const render = (built: PlayerView | null, country: string | null = null) => renderToStaticMarkup(createElement(PlayerBoard, { view: built!, country, today: TODAY }));
/** The texts of the page, with "|" between its elements. */
const text = (html: string) => html.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|").replace(/\u00a0/g, " ").replace(/&#x27;/g, "'");
/** The sentences of the page, also those with some words in bold. */
const words = (html: string) => html.replace(/<[^>]+>/g, "").replace(/\u00a0/g, " ").replace(/&#x27;/g, "'");
const marks = ({ marks: all }: PlayerGame) => all.map(({ kind, label }) => `${kind} ${label}`);

describe("the time of a player in a match", () => {
    it("counts to the change, the end of the match or a red card", () => {
        expect(one({})).toMatchObject({ role: "started", length: 90, time: { from: 0, to: 90, cameOn: null, left: null } });
        expect(one({ events: whole(change(66, 12, 8)) }).time).toEqual({ from: 0, to: 66, cameOn: null, left: "66'" });
        const sentOff = one({ events: whole(card(40, 8, "yellow"), card(55, 8, "yellowRed")) });
        expect(sentOff.time).toMatchObject({ from: 0, to: 55 });
        expect(marks(sentOff)).toEqual(["yellow 40'", "red 55'"]);
        // The referee can take a card back.
        expect(one({ events: whole(card(55, 8, "red", { rescinded: true })) })).toMatchObject({ time: { to: 90 }, marks: [] });
    });

    it("counts a change after the break from the break", () => {
        const bench = { starters: without(8), substitutes: [person(8, { rating: 7 })] };
        const second = one({ ...bench, events: whole(change(46, 8, 20)) });
        expect(second).toMatchObject({ role: "cameOn", time: { from: 45, to: 90, cameOn: "46'" } });
        expect(minutesOf(second)).toBe(45);
        expect(minutesOf(one({ ...bench, events: whole(change(58, 8, 20), change(80, 12, 8)) }))).toBe(22);
        // He played, although only in the added time.
        expect(minutesOf(one({ ...bench, events: whole(change(90, 8, 20)) }))).toBe(1);
    });

    it("shows his goals, assists and cards, but no own goals, missed penalties or cards of a coach", () => {
        const game = one({ events: [
            goal(45, 8, { added_time: 2 }), goal(20, 9, { assist: person(8) }), goal(70, 8, { source_class: "ownGoal" }),
            goal(75, 8, { source_class: "missed" }), card(-5, 8, "yellow"), card(30, 9, "yellow"), ...whole(goal(1, 9), goal(2, 9), goal(3, 9)).slice(3),
        ] });
        expect(marks(game)).toEqual(["assist 20'", "goal 45+2'"]);
    });

    it("knows the players without a number by their names", () => {
        const nameless = { player: { name: "Jan Gracz8" } };
        expect(marks(one({ events: whole(goal(10, 8, nameless)) }))).toEqual(["goal 10'"]);
        expect(marks(one({ events: whole(goal(10, 8, { player: { id: 77, name: "Jan Gracz8" } })) }))).toEqual([]);
    });

    it("does not count anything from incomplete events", () => {
        const saved = whole(change(66, 12, 8), goal(10, 8));
        expect(one({ events: saved.filter(({ minute, type }) => type !== "period" || minute !== 90) })).toMatchObject({ time: null, marks: [] });
        expect(one({ events: saved.filter(({ minute }) => minute !== 33) })).toMatchObject({ time: null, marks: [] });
        expect(one({ events: undefined })).toMatchObject({ role: "started", time: null });
    });

    it("draws a longer line for extra time", () => {
        const extra = { home_score: 2, away_score: 1, home_score_normaltime: 1, away_score_normaltime: 1, home_score_et: 1, away_score_et: 0 };
        const game = one({ slug: "england-fa-cup", match: extra, events: whole(goal(105, 8)) });
        expect(game).toMatchObject({ length: 120, time: { from: 0, to: 120 } });
        const page = text(render(view([{ id: 1, date: "2026-12-10", slug: "england-fa-cup", match: extra, starters: eleven(), events: whole(change(75, 12, 8)) }])));
        expect(page).toContain("|zszedł 75', dogrywka do 120'|");
        // Also when only the events tell about it.
        expect(one({ events: whole(change(104, 12, 8)) })).toMatchObject({ length: 120, time: { to: 104 } });
    });

    it("tells who came on from who stayed on the bench", () => {
        const as = (substitutes: MatchLineupPlayer[], events?: unknown[]) => one({ starters: without(8), substitutes, events }).role;
        expect(as([person(8, { rating: 6.7 })])).toBe("cameOn");
        // The last minutes are often not rated.
        expect(as([person(8)], whole(change(89, 8, 20)))).toBe("cameOn");
        expect(as([person(8)], whole())).toBe("bench");
        const page = text(render(view([
            { id: 1, date: "2026-12-10", starters: without(8), substitutes: [person(8)], events: whole(change(89, 8, 20)) },
            { id: 2, date: "2026-12-05", starters: without(8), substitutes: [person(8)], events: whole() },
            { id: 3, date: "2026-12-01", starters: without(8), events: whole() },
            { id: 4, date: "2026-11-28", starters: eleven(), events: whole() },
        ])));
        expect(page).toContain("|wszedł 89'|1| min|–|bez noty|");
        expect(page).toContain("|na ławce, bez wejścia|0| min|–|");
        expect(page).toContain("|poza kadrą meczową|0| min|–|");
    });
});

describe("the list of matches", () => {
    const start = (id: number, date: string, extra: Partial<Played> = {}): Played => ({ id, date, starters: eleven({ 8: { captain: true } }), events: whole(), ...extra });

    it("sums up only the matches with all events", () => {
        const matches = [
            start(1, "2026-12-09", { events: whole(change(66, 12, 8), goal(13, 8), card(64, 8, "yellow")) }), start(2, "2026-12-06", { events: undefined }),
            start(3, "2026-12-02"), start(4, "2026-11-29", { events: whole(change(58, 12, 8)) }), start(5, "2026-11-24"),
        ];
        const page = words(render(view(matches)));
        expect(page).toContain("Ostatnie 5 meczów5 razy od początku, 5 razy jako kapitan. Bez meczu z 6 grudnia: 304 minuty, 1 gol, 1 żółta kartka.");
        expect(words(render(view([matches[0], matches[1], start(3, "2026-12-02", { events: [] })]))))
            .toContain("Ostatnie 3 mecze3 razy od początku, 3 razy jako kapitan. Bez 2 meczów z niepełnymi danymi: 66 minut, 1 gol, 1 żółta kartka.");
        expect(words(render(view([matches[4]])))).toContain("Ostatni mecz1 raz od początku, 1 raz jako kapitan, 90 minut.");
        expect(words(render(view([matches[1]])))).toContain("Ostatni mecz1 raz od początku, 1 raz jako kapitan.");
    });

    it("describes every match in one sentence for a screen reader", () => {
        const page = render(view([start(1, "2026-12-09", { starters: eleven({ 8: { rating: 7.7 } }), events: whole(change(66, 12, 8), goal(13, 8)) }), start(2, "2026-12-06", { events: undefined })]));
        const labels = Array.from(page.matchAll(/aria-label="([^"]+)"/g), ([, label]) => label.replace(/&#x27;/g, "'"));
        expect(labels[0]).toBe("T1 2:1 R1, wygrana, 9 grudnia, Premier League. od początku, 66 minut, gol 13'. nota 7,7, 1. w drużynie");
        expect(labels[1]).toBe("T1 2:1 R2, wygrana, 6 grudnia, Premier League. od początku, brak minut w danych. nota 6,5, 1. w drużynie");
        expect(page).toContain('href="/match/1?date=2026-12-09"');
    });

    it("joins the matches of the national team, but takes the club for his team", () => {
        const built = view([
            start(1, "2026-12-15", { slug: "fifa-world-cup", side: "away", match: { home_team_id: 50, home_team: "Mexico", away_team_id: 51, away_team: "Norway" } }),
            start(2, "2026-12-10"), { id: 3, date: "2026-12-05", starters: without(8) },
        ]);
        expect(built?.team).toEqual({ id: 1, name: "T1" });
        expect(built?.games.map(({ game, role, teamId }) => [game.id, role, teamId, game.result])).toEqual([[1, "started", 51, "L"], [2, "started", 1, "W"], [3, "absent", 1, "W"]]);
    });

    it("does not blame him for matches from before he came to the club", () => {
        const built = view([
            start(1, "2026-12-10"), { id: 2, date: "2026-12-05", starters: without(8) },
            start(3, "2026-12-01", { match: { home_team_id: 9, home_team: "T9" } }), { id: 4, date: "2026-11-25", starters: without(8) },
            { id: 5, date: "2026-11-20", match: { home_team_id: 9, home_team: "T9" }, starters: without(8) },
        ], { profile: { name: "Jan Gracz8", team: "T9", position: "M" } });
        // The squads still have him in the old club.
        expect(built?.team).toEqual({ id: 1, name: "T1" });
        expect(built?.games.map(({ game, role }) => [game.id, role])).toEqual([[1, "started"], [2, "absent"], [3, "started"]]);
    });

    it("calls them the last matches only when no match between them is without a lineup", () => {
        const [newest, middle, oldest] = [start(1, "2026-12-10"), start(2, "2026-12-05"), start(3, "2026-12-01")];
        const heading = (matches: Played[]) => text(render(view(matches))).match(/\|([^|]* mecz[^|]*)\|\d+\| raz/)?.[1];
        expect(heading([newest, middle, { ...oldest, starters: undefined }])).toBe("Ostatnie 2 mecze");
        expect(heading([newest, { ...middle, starters: undefined }, oldest])).toBe("2 mecze ze znanym składem");
        expect(heading([{ ...newest, starters: undefined }, middle, oldest])).toBe("2 mecze ze znanym składem");
    });

    it("has at most ten matches and none that is not over", () => {
        const matches = Array.from({ length: 12 }, (_, index) => start(index + 1, `2026-11-${10 + index}`));
        expect(view(matches)?.games.map(({ game }) => game.id)).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
        expect(view([start(1, "2026-12-19", { match: { status: "inprogress" } }), start(2, "2026-12-10")])?.games.map(({ game }) => game.id)).toEqual([2]);
    });
});

describe("the ratings of a player", () => {
    it("gives equal ratings the same place in the team", () => {
        const game = one({ starters: eleven({ 8: { rating: 7.2 }, 9: { rating: 7.24 }, 10: { rating: 8 } }) });
        expect(game).toMatchObject({ rating: 7.2, rank: 2, teamAverage: 6.8 });
        expect(game.teammates).toHaveLength(10);
    });

    it("compares them with the team, from the oldest match", () => {
        const rated = (id: number, date: string, rating: number | null): Played =>
            ({ id, date, starters: rating === null ? without(8) : eleven({ 8: { rating } }), events: whole() });
        const page = render(view([rated(3, "2026-12-10", 6), rated(2, "2026-12-05", null), rated(1, "2026-12-01", 7.7)]));
        expect(words(page)).toContain("Najwyższa nota w drużynie: 1 raz. Powyżej średniej: 1 raz na 2.");
        expect(page).toMatch(/aria-label="R1, 1 grudnia, nota 7,7, średnia drużyny 6,6".*aria-label="R2, 5 grudnia, nie grał, średnia drużyny 6,5".*aria-label="R3, 10 grudnia, nota 6,0/);
        // No line over the match that he missed.
        expect(page).not.toContain("<line");
    });

    it("has no chart without his ratings or without the ratings of others", () => {
        const heading = "Noty na tle drużyny";
        expect(render(view([{ id: 1, date: "2026-12-10", starters: eleven({ 8: { rating: undefined } }) }]))).not.toContain(heading);
        const alone = eleven().map((player) => ({ ...player, rating: player.id === 8 ? 7 : undefined }));
        const page = text(render(view([{ id: 1, date: "2026-12-10", starters: alone }])));
        expect(page).not.toContain(heading);
        expect(page).not.toContain("w drużynie");
    });
});

describe("the places of a player", () => {
    const placesOf = (played: Partial<Played>[], playerId = HIM) =>
        view(played.map((match, index) => ({ id: index + 1, date: `2026-12-0${index + 1}`, starters: eleven(), ...match })), { playerId })?.places;

    it("counts them from the lineups of all formations", () => {
        const places = placesOf([{}, {}, { formation: "4-2-3-1" }, { starters: without(8), substitutes: [person(8, { rating: 7 })] }]);
        expect(places).toMatchObject({ formation: "4-3-3", onlyFormation: false });
        expect(places?.spots.map(({ line, side, count }) => [line, side, count])).toEqual([["midfield", "left", 2], ["midfield", "right", 1]]);
        // The other players stand in the most frequent formation, without the places he had.
        expect(places?.others).toHaveLength(9);
        const page = words(render(view([{ id: 1, date: "2026-12-01", starters: eleven() }, { id: 2, date: "2026-12-02", starters: without(8), substitutes: [person(8, { rating: 7 })] }])));
        expect(page).toContain("1 raz po lewej stronie pomocy.Ustawienie 4-3-3, atak w górę. Wejścia z ławki nie mają pozycji w danych.");
    });

    it("knows the goal, the sides of the defence and the centre of the attack", () => {
        const place = (id: number, formation?: string) => placesOf([{ formation }], id)?.spots.map(({ line, side }) => `${line} ${side}`);
        expect(place(1)).toEqual(["goal centre"]);
        expect([2, 3, 4, 5].map((id) => place(id)?.[0])).toEqual(["defence right", "defence centre", "defence centre", "defence left"]);
        expect([9, 10, 11].map((id) => place(id)?.[0])).toEqual(["attack right", "attack centre", "attack left"]);
        // Two forwards are both in the centre.
        expect([10, 11].map((id) => place(id, "4-4-2")?.[0])).toEqual(["attack centre", "attack centre"]);
    });

    it("stays silent when the formation does not fit the lineup", () => {
        expect(placesOf([{ formation: "4-4" }])).toBeNull();
        expect(render(view([{ id: 1, date: "2026-12-10", starters: eleven(), formation: "" }]))).not.toContain("Gdzie grał");
    });
});

describe("the page of a player", () => {
    const profile = { name: "Jan Gracz8", short_name: "J. Gracz8", team: "T1", position: "D", jersey_number: "4", date_of_birth: "1998-12-19", height: 178, country: "Norway" };

    it("introduces him, with the position and number from the lineups", () => {
        const matches = [{ id: 1, date: "2026-12-10", starters: eleven({ 8: { rating: 7.45 } }) }];
        const page = words(render(view(matches, { profile }), "Norwegia"));
        expect(page).toContain("Jan Gracz8Pomocnik, nr 8,T128 lat (ur. 19 grudnia 1998), 178 cm, Norwegia7,5średnia nota z 1 meczu");
        expect(view(matches, { profile: { ...profile, date_of_birth: "1998-12-20" } })?.age).toBe(27);
        // Without the squads it knows less.
        expect(words(render(view(matches)))).toContain("Jan Gracz8Pomocnik, nr 8,T17,5średnia nota");
    });

    it("shows the next match of his club with the forecast", () => {
        const next = { id: 2, date: "2026-12-20", match: { status: "notstarted", home_score: null, away_score: null, time: "17:30" } };
        const matches = [{ id: 1, date: "2026-12-10", starters: eleven() }, next];
        expect(words(render(view(matches)))).toContain("Jutro, 17:30Premier LeagueT1R2Nie mamy prognozy na ten mecz.");
        const forecast = { event_id: 2, predictions: { consensus: { prediction: "HOME", agreement: "8/8", confidence: 66.1, avg_probabilities: { HOME: 66.1, DRAW: 19.8, AWAY: 14.1 } } } };
        const page = render(view(matches, { reports: { "2026-12-20": [forecast] } }));
        expect(words(page)).toContain("Typ: wygra T1 (8 z 8 modeli), remis 19,8%66,1% T119,8% remis14,1% R2");
        expect(page).toContain('href="/match/2?date=2026-12-20"');
    });

    it("says why his matches are not known", () => {
        const matches: Played[] = [{ id: 1, date: "2026-12-10" }, { id: 2, date: "2026-12-05", match: { home_score: 0 } }];
        const page = words(render(view(matches, { profile })));
        expect(page).toContain("Ostatnie mecze drużynyDo tych meczów nie ma składów, więc nie wiadomo, czy Jan Gracz8 w nich grał.10 gruPremier LeagueT12R11W");
        expect(page).not.toContain("Noty na tle drużyny");
        matches[1].starters = without(8);
        expect(words(render(view(matches, { profile })))).toContain("Jan Gracz8 nie występuje w składach zapisanych przy tych meczach.");
        // A team without any saved match has no page of its own.
        const alone = render(view([], { profile }));
        expect(alone).not.toContain('href="/team');
        expect(words(alone)).toContain("Obrońca, nr 4,T1");
    });

    it("has no view for an unknown player", () => {
        expect(view([{ id: 1, date: "2026-12-10", starters: eleven() }], { playerId: 77 })).toBeNull();
    });

    it("has its texts in both languages", () => {
        const keys = (locale: "pl" | "en") => Object.keys(translations[locale]).filter((key) => key.startsWith("player_"));
        expect(keys("pl")).toEqual(keys("en"));
        expect(keys("pl").length).toBeGreaterThan(50);
    });
});

describe("placing marks and circles", () => {
    const mark = (minute: number, label = `${minute}'`): PlayerMark => ({ kind: "goal", minute, label });

    it("puts marks side by side when they would cover each other", () => {
        const groups = groupMarks([mark(23), mark(27), mark(45, "45+2'"), mark(90)], 90);
        expect(groups.map(({ at, marks: all }) => [Math.round(at), all.length])).toEqual([[28, 2], [50, 1], [100, 1]]);
        // A joined pair can reach the next mark.
        expect(groupMarks([mark(20), mark(26), mark(36)], 90).map(({ marks: all }) => all.length)).toEqual([3]);
        // Minutes with three digits need more room than the icons.
        expect(groupMarks([mark(104), mark(118)], 120).map(({ marks: all }) => all.length)).toEqual([2]);
        expect(groupMarks([], 90)).toEqual([]);
    });

    it("moves equal and near ratings so that all of them can be seen", () => {
        const range = { low: 5, high: 9 };
        expect(spreadRatings([8, 6.5, 6.5, 6], null, range)).toEqual([{ side: 0, step: 0 }, { side: 0, step: -.5 }, { side: 0, step: .5 }, { side: 0, step: 0 }]);
        // Next to the large circle of the player there is room only on its sides.
        const beside = spreadRatings([7.3, 7.2, 7.2, 7.1, 6], 7.2, range);
        expect(beside.map(({ side }) => side !== 0)).toEqual([true, true, true, true, false]);
        expect(new Set(beside.map(({ side, step }) => `${side} ${step}`)).size).toBeGreaterThan(3);
    });

    it("chooses whole numbers around all ratings", () => {
        const games = [{ rating: 7.7, teammates: [{ name: "A", rating: 5.4 }] }, { rating: null, teammates: [{ name: "B", rating: 8.2 }] }] as PlayerGame[];
        expect(ratingRange(games)).toEqual({ low: 5, high: 9 });
        expect(ratingRange([{ rating: 7, teammates: [{ name: "A", rating: 7 }] }] as PlayerGame[])).toEqual({ low: 7, high: 8 });
    });
});

describe("numbers and countries in both languages", () => {
    it("picks the form that goes with the number", () => {
        const minutes = [1, 2, 5, 12, 22, 104, 112].map((count) => countText("{count} minuta|{count} minuty|{count} minut", count, "pl"));
        expect(minutes).toEqual(["1 minuta", "2 minuty", "5 minut", "12 minut", "22 minuty", "104 minuty", "112 minut"]);
        expect([1, 2, 0].map((count) => countText("{count} goal|{count} goals", count, "en"))).toEqual(["1 goal", "2 goals", "0 goals"]);
        const places = [1, 2, 3, 4, 11, 21].map((count) => countText("{count}st|{count}nd|{count}rd|{count}th", count, "en", "ordinal"));
        expect(places).toEqual(["1st", "2nd", "3rd", "4th", "11th", "21st"]);
        expect(countText("{count}. w drużynie", 13, "pl", "ordinal")).toBe("13. w drużynie");
    });

    it("translates the names of countries as the data writes them", () => {
        const names = ["Norway", "England", "Côte d'Ivoire", "Bosnia & Herzegovina", "USA", "Türkiye", "Nowhere"].map((name) => countryName(name, "pl"));
        expect(names).toEqual(["Norwegia", "Anglia", "Wybrzeże Kości Słoniowej", "Bośnia i Hercegowina", "USA", "Turcja", "Nowhere"]);
        expect(countryName("Norway", "en")).toBe("Norway");
    });
});
