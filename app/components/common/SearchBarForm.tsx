"use client";
import { useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useRouter } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import { ArrowPathIcon, MagnifyingGlassIcon, XMarkIcon } from "@heroicons/react/24/outline";
import type { SearchTeam, SearchPlayer } from "@/app/util/data/dataService";
import { playerImageUrl } from "@/app/util/urls";
import { useLanguage } from "./LanguageProvider";
import TeamLogo from "./TeamLogo";

type SearchStatus = "idle" | "loading" | "success" | "error";

export default function SearchBarForm() {
    const router = useRouter();
    const { t } = useLanguage();
    const [searchTerm, setSearchTerm] = useState("");
    const [focusedIndex, setFocusedIndex] = useState(-1);
    const [showFilteredBox, setShowFilteredBox] = useState(false);
    /** On a phone the field is behind a button, and when it is open it covers the whole bar. */
    const [open, setOpen] = useState(false);
    const [teamsData, setTeamsData] = useState<SearchTeam[]>([]);
    const [playersData, setPlayersData] = useState<SearchPlayer[]>([]);
    const [status, setStatus] = useState<SearchStatus>("idle");
    const [retryVersion, setRetryVersion] = useState(0);
    const listRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLInputElement>(null);
    const toggleRef = useRef<HTMLButtonElement>(null);
    const listboxId = useId();
    const panelId = `${listboxId}-panel`;

    const queryIsReady = searchTerm.trim().length >= 2;
    const filteredTeams = queryIsReady ? teamsData : [];
    const filteredPlayers = queryIsReady ? playersData : [];
    const totalResults = filteredTeams.length + filteredPlayers.length;
    const showSearchPanel = queryIsReady && showFilteredBox;
    const showResults = status === "success" && totalResults > 0;

    const openField = () => {
        // The keyboard of a phone comes up only when the field gets the focus during the tap.
        flushSync(() => setOpen(true));
        inputRef.current?.focus();
    };

    const hide = () => {
        setShowFilteredBox(false);
        setOpen(false);
    };

    const finish = () => {
        setSearchTerm("");
        setStatus("idle");
        hide();
    };

    const handleSearchChange = (event: React.ChangeEvent<HTMLInputElement>) => {
        const nextTerm = event.target.value;
        const nextQueryIsReady = nextTerm.trim().length >= 2;

        setSearchTerm(nextTerm);
        setFocusedIndex(-1);
        setShowFilteredBox(true);
        setStatus(nextQueryIsReady ? "loading" : "idle");

        if (!nextQueryIsReady) {
            setTeamsData([]);
            setPlayersData([]);
        }
    };

    const retrySearch = () => {
        setFocusedIndex(-1);
        setStatus("loading");
        setRetryVersion((version) => version + 1);
    };

    const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
        if (event.key === "ArrowDown") {
            event.preventDefault();
            setFocusedIndex((prev) => (prev < totalResults - 1 ? prev + 1 : prev));
        } else if (event.key === "ArrowUp") {
            event.preventDefault();
            setFocusedIndex((prev) => (prev > 0 ? prev - 1 : prev));
        } else if (event.key === "Enter" && focusedIndex !== -1) {
            if (focusedIndex < filteredTeams.length) {
                router.push(`/team/${filteredTeams[focusedIndex].id}`);
            } else {
                router.push(`/player/${filteredPlayers[focusedIndex - filteredTeams.length].id}`);
            }
            finish();
        } else if (event.key === "Escape") {
            hide();
            setFocusedIndex(-1);
            if (open) toggleRef.current?.focus();
        }
    };

    useEffect(() => {
        const handleOutsideClick = (event: MouseEvent) => {
            // The icon of the button changes during the click, so the target itself may be gone from the page by now.
            if (listRef.current && !event.composedPath().includes(listRef.current)) {
                setShowFilteredBox(false);
                setOpen(false);
            }
        };
        document.addEventListener("click", handleOutsideClick);
        return () => document.removeEventListener("click", handleOutsideClick);
    }, []);

    useEffect(() => {
        const q = searchTerm.trim();
        if (q.length < 2) {
            return;
        }

        const controller = new AbortController();
        const timeout = window.setTimeout(async () => {
            try {
                const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`, {
                    signal: controller.signal,
                });
                if (!res.ok) {
                    throw new Error(`Search request failed with status ${res.status}`);
                }

                const data = await res.json() as { teams?: SearchTeam[]; players?: SearchPlayer[] };
                setTeamsData(data.teams ?? []);
                setPlayersData(data.players ?? []);
                setStatus("success");
            } catch (error) {
                if ((error as Error).name !== "AbortError") {
                    setTeamsData([]);
                    setPlayersData([]);
                    setStatus("error");
                }
            }
        }, 180);

        return () => {
            window.clearTimeout(timeout);
            controller.abort();
        };
    }, [retryVersion, searchTerm]);

    return (
        <div
            ref={listRef}
            className={`flex items-center gap-1 sm:relative sm:mx-4 sm:min-w-0 sm:max-w-lg sm:flex-1 ${open ? "max-sm:absolute max-sm:inset-0 max-sm:z-10 max-sm:bg-white max-sm:px-3 max-sm:dark:bg-[#0b1220]" : ""}`}
            onBlur={({ currentTarget, relatedTarget }) => {
                if (relatedTarget && !currentTarget.contains(relatedTarget)) hide();
            }}
        >
            <input
                ref={inputRef}
                type="text"
                value={searchTerm}
                onChange={handleSearchChange}
                onKeyDown={handleKeyDown}
                onFocus={() => {
                    if (queryIsReady) setShowFilteredBox(true);
                }}
                placeholder={t("search_placeholder")}
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={showSearchPanel}
                aria-controls={showSearchPanel ? (showResults ? listboxId : panelId) : undefined}
                aria-activedescendant={showResults && focusedIndex >= 0 ? `${listboxId}-option-${focusedIndex}` : undefined}
                aria-busy={status === "loading"}
                className={`${open ? "" : "max-sm:hidden"} w-full rounded-xl border border-gray-200 bg-gray-100 px-3 py-2.5 text-gray-900 outline-none transition-colors placeholder:text-gray-600 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-gray-700 dark:bg-gray-800 dark:text-white dark:placeholder:text-gray-400`}
            />
            <button
                ref={toggleRef}
                type="button"
                onClick={open ? finish : openField}
                className="flex h-11 w-10 shrink-0 items-center justify-center rounded-lg text-gray-600 transition-colors hover:bg-gray-200 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-700 dark:hover:text-white sm:hidden"
                aria-label={t(open ? "search_close" : "search_open")}
            >
                {open ? <XMarkIcon className="h-6 w-6" aria-hidden="true" /> : <MagnifyingGlassIcon className="h-6 w-6" aria-hidden="true" />}
            </button>
            {showSearchPanel && (
                <div
                    id={panelId}
                    className="absolute inset-x-3 top-full z-[100] mt-1 overflow-hidden rounded-xl border border-gray-200 bg-white shadow-xl shadow-slate-900/10 dark:border-gray-700 dark:bg-gray-900 dark:shadow-black/30 sm:inset-x-0"
                >
                    {status === "loading" && (
                        <div role="status" className="flex min-h-16 items-center gap-3 px-4 py-3 text-sm text-gray-500 dark:text-gray-400">
                            <span className="h-5 w-5 shrink-0 animate-spin rounded-full border-2 border-gray-300 border-t-emerald-500 dark:border-gray-700 dark:border-t-emerald-400" aria-hidden="true" />
                            <span>{t("search_loading")}</span>
                        </div>
                    )}

                    {status === "error" && (
                        <div role="alert" className="flex min-h-16 items-center justify-between gap-3 px-4 py-3">
                            <span className="min-w-0 text-sm text-rose-600 dark:text-rose-300">{t("search_error")}</span>
                            <button
                                type="button"
                                onClick={retrySearch}
                                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-gray-200 text-gray-500 transition-colors hover:border-emerald-500/50 hover:text-emerald-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:border-gray-700 dark:text-gray-400"
                                title={t("retry_search")}
                                aria-label={t("retry_search")}
                            >
                                <ArrowPathIcon className="h-5 w-5" aria-hidden="true" />
                            </button>
                        </div>
                    )}

                    {status === "success" && totalResults === 0 && (
                        <div role="status" className="flex min-h-16 items-center gap-3 px-4 py-3 text-sm text-gray-500 dark:text-gray-400">
                            <MagnifyingGlassIcon className="h-5 w-5 shrink-0" aria-hidden="true" />
                            <span>{t("search_empty")}</span>
                        </div>
                    )}

                    {showResults && (
                        <div id={listboxId} role="listbox">
                            {filteredTeams.length > 0 && (
                                <div className="px-3 pb-1 pt-2 text-xs text-gray-500 dark:text-gray-400">{t("teams")}</div>
                            )}
                            {filteredTeams.map((team, i) => (
                                <Link
                                    href={`/team/${team.id}`}
                                    prefetch={false}
                                    key={team.id}
                                    id={`${listboxId}-option-${i}`}
                                    role="option"
                                    aria-selected={i === focusedIndex}
                                    className={`flex items-center gap-2 px-3 py-2 text-gray-900 transition-colors hover:bg-gray-100 dark:text-white dark:hover:bg-gray-800 ${i === focusedIndex ? "bg-gray-100 dark:bg-gray-800" : ""}`}
                                    onClick={finish}
                                >
                                    <TeamLogo teamId={team.id} alt={team.name} size={24} className="object-contain" style={{ width: "24px", height: "24px" }} />
                                    <span className="min-w-0 truncate text-sm">{team.name}</span>
                                </Link>
                            ))}
                            {filteredPlayers.length > 0 && (
                                <div className="px-3 pb-1 pt-2 text-xs text-gray-500 dark:text-gray-400">{t("players")}</div>
                            )}
                            {filteredPlayers.map((player, i) => (
                                <Link
                                    href={`/player/${player.id}`}
                                    prefetch={false}
                                    key={player.id}
                                    id={`${listboxId}-option-${i + filteredTeams.length}`}
                                    role="option"
                                    aria-selected={i + filteredTeams.length === focusedIndex}
                                    className={`flex items-center gap-2 px-3 py-2 text-gray-900 transition-colors hover:bg-gray-100 dark:text-white dark:hover:bg-gray-800 ${i + filteredTeams.length === focusedIndex ? "bg-gray-100 dark:bg-gray-800" : ""}`}
                                    onClick={finish}
                                >
                                    <Image src={playerImageUrl(player.id)} alt={player.name} width={24} height={24} className="rounded-full object-contain" style={{ width: "24px", height: "24px" }} />
                                    <div className="flex min-w-0 flex-col">
                                        <span className="truncate text-sm">{player.name}</span>
                                        <span className="truncate text-xs text-gray-500 dark:text-gray-400">{player.team}</span>
                                    </div>
                                </Link>
                            ))}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
