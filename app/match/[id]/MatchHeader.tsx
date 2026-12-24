"use client";

import Link from "next/link";
import { StarIcon as StarOutline } from "@heroicons/react/24/outline";
import { StarIcon } from "@heroicons/react/24/solid";
import { useLanguage } from "@/app/components/common/LanguageProvider";
import TeamLogo from "@/app/components/common/TeamLogo";
import { getTeamFavoriteKey, toggleFavoriteValue } from "@/app/util/favorites/favorites";
import { useStoredFavorites } from "@/app/util/favorites/useStoredFavorites";
import type { FormResult } from "./leagueForm";
import s from "./Match.module.css";

export interface HeaderTeam {
    id: number;
    name: string;
    /** Teams that can still take this place in the bracket; empty when none is known yet. */
    candidates?: { teamId: number }[];
    /** Results of the last league matches, the oldest first. */
    form: FormResult[];
}

const LETTERS = { W: ["wins_short", "match_won"], D: ["draws_short", "match_drawn"], L: ["losses_short", "match_lost"] } as const;

function Team({ team, away, favorite, onFavorite }: {
    team: HeaderTeam; away?: boolean; favorite: boolean; onFavorite: () => void;
}) {
    const { t } = useLanguage();
    const logos = team.candidates ?? [{ teamId: team.id }];
    const known = !team.candidates && team.id > 0;
    return <div className={s.team} data-side={away ? "away" : "home"}>
        {logos.length > 0 && <span className={s.crests}>
            {logos.map(({ teamId }) => <TeamLogo key={teamId} teamId={teamId} alt="" size={104} loading="eager" className={s.crest} />)}
        </span>}
        <p className={s.teamName}>{known ? <Link href={`/team/${team.id}`} prefetch={false}>{team.name}</Link> : team.name}</p>
        <div className={s.teamInfo}>
            {team.form.length > 0 && <span className={s.form} title={t("match_form_title")}>
                <span className={s.hidden}>{t("match_form_title")}: {team.form.map(result => t(LETTERS[result][1])).join(", ")}</span>
                {team.form.map((result, i) => <i key={i} aria-hidden="true" data-result={result}>{t(LETTERS[result][0])}</i>)}
            </span>}
            {!team.candidates && <button type="button" className={s.star} aria-pressed={favorite} onClick={onFavorite}
                aria-label={`${t(favorite ? "unfavorite_team" : "favorite_team")}: ${team.name}`}>
                {favorite ? <StarIcon aria-hidden="true" /> : <StarOutline aria-hidden="true" />}
            </button>}
        </div>
    </div>;
}

export default function MatchHeader({ home, away, main, notes }: {
    home: HeaderTeam; away: HeaderTeam; main: string; notes: string[];
}) {
    const [favorites, setFavorites] = useStoredFavorites();
    const side = (team: HeaderTeam) => {
        const key = getTeamFavoriteKey(team.id > 0 ? team.id : null, team.name);
        return {
            team,
            favorite: favorites.teams.includes(key),
            onFavorite: () => setFavorites(current => ({ ...current, teams: toggleFavoriteValue(current.teams, key) })),
        };
    };
    return <header className={s.versus}>
        <h1 className={s.hidden}>{home.name} – {away.name}</h1>
        <Team {...side(home)} />
        <div className={s.score}>
            <b>{main}</b>
            {notes.map(note => <span key={note}>{note}</span>)}
        </div>
        <Team {...side(away)} away />
    </header>;
}
