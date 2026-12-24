import { buildWorldCupKnockoutRounds, detectWorldCupFormat } from "@/app/match/[id]/bracketConfig";
import type { Competition } from "@/app/util/league/leagueRegistry";
import {
    detectTournamentGroups,
    partitionTournamentMatches,
    withWorldCupLetters,
    type TournamentGroup,
} from "@/app/util/tournament/tournamentGroups";
import type { SofascoreMatch } from "@/types/sofascore";
import { isFinishedMatchStatus } from "@/app/util/data/matchStatus";

export interface CompetitionStage {
    key: string;
    labelKey: string;
    /** Fills {round} in the label. */
    round?: number;
    matches: SofascoreMatch[];
}

export interface CompetitionSections {
    /** Matches of the single table of a league or of a UEFA league phase. */
    tableMatches: SofascoreMatch[] | null;
    groups: TournamentGroup[] | null;
    /** False when the data does not say which letter a group has. */
    groupLettersKnown: boolean;
    /** Parts of a cup or a tournament in the order they are played; a league has none. */
    stages: CompetitionStage[];
}

type StageLabel = Pick<CompetitionStage, "labelKey" | "round">;

const UEFA_CUPS = new Set(["uefa-champions-league", "uefa-europa-league", "uefa-conference-league"]);
/** UEFA cups have one league phase instead of groups since the season 2024/25. */
const FIRST_LEAGUE_PHASE_YEAR = 2024;
/** Sofascore gives the late rounds of every knockout competition the same numbers. */
const KNOCKOUT_ROUNDS: Record<number, { labelKey: string; mostMatches: number }> = {
    6: { labelKey: "round_of_32", mostMatches: 32 },
    5: { labelKey: "round_of_16", mostMatches: 16 },
    27: { labelKey: "quarter_finals", mostMatches: 8 },
    28: { labelKey: "semi_finals", mostMatches: 4 },
    50: { labelKey: "third_place", mostMatches: 1 },
    29: { labelKey: "final", mostMatches: 2 },
};
const LAST_NUMBERED_ROUND = 10;

function firstDate(matches: SofascoreMatch[]): string {
    return matches.reduce((first, { date }) => (date < first ? date : first), matches[0].date);
}

function knockoutLabel(round: number, count: number, otherLabelKey: string): StageLabel {
    const known = KNOCKOUT_ROUNDS[round];
    if (known && count <= known.mostMatches) return { labelKey: known.labelKey };
    return round >= 1 && round <= LAST_NUMBERED_ROUND ? { labelKey: "league_stage_round", round } : { labelKey: otherLabelKey };
}

/** One stage per label, in the order of the first matches. */
function stagesByRound(matches: SofascoreMatch[], label: (round: number, matches: SofascoreMatch[]) => StageLabel): CompetitionStage[] {
    const rounds = new Map<number, SofascoreMatch[]>();
    for (const match of matches) {
        const round = Number(match.round) || 0;
        rounds.set(round, [...(rounds.get(round) ?? []), match]);
    }
    const stages = new Map<string, CompetitionStage>();
    for (const [round, roundMatches] of rounds) {
        const stage = label(round, roundMatches);
        const key = `${stage.labelKey}-${stage.round ?? ""}`;
        const current = stages.get(key);
        if (current) current.matches.push(...roundMatches);
        else stages.set(key, { key, ...stage, matches: [...roundMatches] });
    }
    return Array.from(stages.values()).sort((a, b) => firstDate(a.matches).localeCompare(firstDate(b.matches)));
}

function finishedGroups(matches: SofascoreMatch[]): TournamentGroup[] | null {
    const finished = matches.filter((match) => isFinishedMatchStatus(match.status));
    const groups = detectTournamentGroups(finished, new Set(finished.map((match) => match.event_id)));
    return groups.length > 1 ? groups : null;
}

function mainStage(labelKey: string, matches: SofascoreMatch[]): CompetitionStage[] {
    return matches.length > 0 ? [{ key: labelKey, labelKey, matches }] : [];
}

/** Qualifying ends in August and the knockout rounds start in February, but they share round numbers with the main phase. */
function uefaCupSections(matches: SofascoreMatch[]): CompetitionSections {
    const first = firstDate(matches);
    const startYear = Number(first.slice(0, 4)) - (Number(first.slice(5, 7)) < 6 ? 1 : 0);
    const [mainStart, knockoutStart] = [`${startYear}-09-01`, `${startYear + 1}-02-01`];
    const qualifying = matches.filter(({ date }) => date < mainStart);
    const main = matches.filter(({ date }) => date >= mainStart && date < knockoutStart);
    const knockout = matches.filter(({ date }) => date >= knockoutStart);
    const hasLeaguePhase = startYear >= FIRST_LEAGUE_PHASE_YEAR;

    return {
        tableMatches: hasLeaguePhase && main.length > 0 ? main : null,
        groups: hasLeaguePhase ? null : finishedGroups(main),
        groupLettersKnown: false,
        stages: [
            ...stagesByRound(qualifying, (round, roundMatches) => {
                if (round >= 1 && round <= LAST_NUMBERED_ROUND) return { labelKey: "league_stage_qualifying", round };
                return { labelKey: firstDate(roundMatches) < `${startYear}-08-01` ? "league_stage_preliminary" : "league_stage_qualifying_playoff" };
            }),
            ...mainStage(hasLeaguePhase ? "league_stage_league_phase" : "league_stage_groups", main),
            ...stagesByRound(knockout, (round, roundMatches) => knockoutLabel(round, roundMatches.length, "league_stage_knockout_playoff")),
        ],
    };
}

function worldCupSections(matches: SofascoreMatch[]): CompetitionSections {
    const format = detectWorldCupFormat(matches[matches.length - 1], matches);
    const partition = partitionTournamentMatches(matches, format);
    const detected = detectTournamentGroups(partition.matches, partition.groupStageEventIds);
    const lettered = withWorldCupLetters(detected);
    const rounds = buildWorldCupKnockoutRounds(partition.playoffMatches, format);

    return {
        tableMatches: null,
        groups: lettered ?? (detected.length > 1 ? detected : null),
        groupLettersKnown: lettered !== null,
        stages: [
            ...mainStage("league_stage_groups", partition.groupMatches),
            ...(rounds.length > 0
                ? rounds.map(({ stage, labelKey, matches: roundMatches }) => ({ key: stage, labelKey, matches: roundMatches }))
                : mainStage("league_stage_knockout", partition.playoffMatches)),
        ],
    };
}

function tournamentSections(matches: SofascoreMatch[], qualifiers: boolean): CompetitionSections {
    // A final tournament has three group rounds. Its round number 5 is already the round of 16.
    const lastGroupRound = matches.some(({ round }) => Number(round) === 4) ? LAST_NUMBERED_ROUND : 3;
    const isGroupMatch = ({ round }: SofascoreMatch) => Number(round) >= 1 && Number(round) <= lastGroupRound;
    const groupMatches = matches.filter(isGroupMatch);
    const knockout = matches.filter((match) => !isGroupMatch(match));

    return {
        tableMatches: null,
        groups: finishedGroups(groupMatches),
        groupLettersKnown: false,
        stages: [
            ...mainStage("league_stage_groups", groupMatches),
            ...stagesByRound(knockout, (round, roundMatches) =>
                qualifiers ? { labelKey: "playoffs" } : knockoutLabel(round, roundMatches.length, "playoffs")),
        ],
    };
}

/** Splits the matches of a season into a table, groups and stages, depending on the kind of competition. */
export function resolveCompetitionSections(
    matches: SofascoreMatch[],
    competition: Pick<Competition, "slug" | "compType">,
): CompetitionSections {
    const none = { tableMatches: null, groups: null, groupLettersKnown: false, stages: [] };
    if (competition.compType === "league") return { ...none, tableMatches: matches };
    if (matches.length === 0) return none;
    if (competition.slug === "fifa-world-cup") return worldCupSections(matches);
    if (UEFA_CUPS.has(competition.slug)) return uefaCupSections(matches);
    if (competition.compType === "international") return tournamentSections(matches, competition.slug.includes("qualifiers"));
    return { ...none, stages: stagesByRound(matches, (round, roundMatches) => knockoutLabel(round, roundMatches.length, "league_stage_knockout")) };
}
