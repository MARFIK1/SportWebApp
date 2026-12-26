import Link from "next/link";
import type { ReactNode } from "react";
import type { SearchResponse } from "@/app/api/search/route";
import type { SearchTeam } from "@/app/util/data/dataService";
import { teamLabel } from "@/app/util/i18n/teamLabel";
import { competitionName, competitionShortName } from "@/app/util/league/competitionName";
import { splitByMatch } from "@/app/util/searchMatch";
import { useLanguage } from "./LanguageProvider";
import PlayerPhoto from "./PlayerPhoto";
import TeamLogo from "./TeamLogo";

export type SearchGroup = "teams" | "players";
export type Results = SearchResponse & { query: string };

/** One line of the list, in the order of the arrow keys. A line without a link shows the rest of its group. */
export interface SearchRow {
    group: SearchGroup;
    href?: string;
    id?: number;
}

const FIRST_ROWS = 5;
const PHOTO = "relative flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-full bg-gray-200 text-[11px] font-semibold text-gray-600 dark:bg-gray-700 dark:text-gray-300 [&>img]:absolute [&>img]:inset-0 [&>img]:h-full [&>img]:w-full [&>img]:object-cover";
const ROW = "flex w-full items-center gap-3 px-3 py-2 text-left transition-colors hover:bg-gray-100 dark:hover:bg-gray-800";

export function searchRows(results: Results, open: SearchGroup[]): SearchRow[] {
    return (["teams", "players"] as const).flatMap((group) => {
        const items: SearchRow[] = results[group].map(({ id }) => ({ group, id, href: `/${group === "teams" ? "team" : "player"}/${id}` }));
        // A button that hides a single line would take as much room as the line.
        return open.includes(group) || items.length <= FIRST_ROWS + 1 ? items : [...items.slice(0, FIRST_ROWS), { group }];
    });
}

/** "Premier League, England" for a league, the name of the cup for a club from outside the leagues. */
export function teamPlace({ compType, country, ...competition }: SearchTeam["competition"], t: (key: string) => string): string {
    if (compType === "international") return t("search_national_team");
    if (compType !== "league") return competitionName(competition, t);
    const name = country === "usa" ? "USA" : country.replace(/(^|_)(.)/g, (_, gap, letter) => (gap && " ") + letter.toUpperCase());
    return `${competitionShortName(competition, t)}, ${t(name)}`;
}

function Name({ text, query }: { text: string; query: string }) {
    const [before, match, after] = splitByMatch(text, query);
    return <>{before}{match && <b className="font-bold text-emerald-700 dark:text-emerald-300">{match}</b>}{after}</>;
}

/** The place stands next to the name, and on a narrow screen under it. */
function Line({ picture, name, place }: { picture: ReactNode; name: ReactNode; place: string }) {
    return <>
        {picture}
        <span className="grid min-w-0 flex-1 gap-x-4 md:grid-cols-[minmax(0,1fr)_minmax(0,11.5rem)] md:items-baseline">
            <span className="truncate text-[15px] text-gray-900 dark:text-white">{name}</span>
            <span className="truncate text-[13px] text-gray-600 dark:text-gray-400">{place}</span>
        </span>
    </>;
}

export default function SearchResults({ results, rows, focused, listId, onOpen, onMore }: {
    results: Results;
    rows: SearchRow[];
    focused: number;
    listId: string;
    onOpen: () => void;
    onMore: (group: SearchGroup) => void;
}) {
    const { t } = useLanguage();

    const line = (group: SearchGroup, id: number) => {
        if (group === "teams") {
            const team = results.teams.find((candidate) => candidate.id === id)!;
            return <Line
                picture={<TeamLogo teamId={id} alt="" size={28} className="h-7 w-7 shrink-0 object-contain" />}
                name={<Name text={teamLabel(team.name, t)} query={results.query} />}
                place={teamPlace(team.competition, t)}
            />;
        }
        const player = results.players.find((candidate) => candidate.id === id)!;
        return <Line
            picture={<PlayerPhoto id={id} name={player.name} size={28} className={PHOTO} />}
            name={<Name text={player.name} query={results.query} />}
            place={teamLabel(player.team, t)}
        />;
    };

    return (
        <div id={listId} role="listbox" className="divide-y divide-gray-200 dark:divide-gray-700">
            {(["teams", "players"] as const).filter((group) => results[group].length > 0).map((group) => {
                const shown = rows.filter((row) => row.group === group && row.href).length;
                const total = results.totals[group];
                return (
                    <div key={group} role="group" aria-labelledby={`${listId}-${group}`} className="py-1.5">
                        <div id={`${listId}-${group}`} className="px-3 pb-1 pt-1.5 text-[13px] text-gray-600 dark:text-gray-400">
                            {t(group)} <b className="ml-1 font-semibold text-gray-900 dark:text-white">{total}</b>
                        </div>
                        {rows.map((row, index) => {
                            if (row.group !== group) return null;
                            const common = {
                                id: `${listId}-option-${index}`,
                                role: "option",
                                "aria-selected": index === focused,
                                className: `${ROW} ${index === focused ? "bg-gray-100 dark:bg-gray-800" : ""}`,
                            };
                            return row.href
                                ? <Link key={row.href} {...common} href={row.href} prefetch={false} onClick={onOpen}>{line(group, row.id!)}</Link>
                                : (
                                    <button key="more" {...common} className={`${common.className} min-h-11`} type="button" onClick={() => onMore(group)}>
                                        <span className="pl-10 text-sm font-medium text-emerald-700 underline decoration-1 underline-offset-4 dark:text-emerald-300">{t(`search_more_${group}`)}</span>
                                    </button>
                                );
                        })}
                        {shown === results[group].length && total > shown && (
                            <p className="py-2 pl-[52px] pr-3 text-[13px] text-gray-600 dark:text-gray-400">
                                {t("search_shown").replace("{shown}", String(shown)).replace("{total}", String(total))}
                            </p>
                        )}
                    </div>
                );
            })}
        </div>
    );
}
