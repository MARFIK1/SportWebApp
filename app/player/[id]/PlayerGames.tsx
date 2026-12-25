"use client";

import Link from "next/link";
import { Fragment, type CSSProperties } from "react";
import { useLanguage } from "@/app/components/common/LanguageProvider";
import PhoneText from "@/app/components/common/PhoneText";
import TeamLogo from "@/app/components/common/TeamLogo";
import TeamName from "@/app/components/common/TeamName";
import { FORM } from "@/app/league/[slug]/LeagueTable";
import { nearDayKey, shortDay } from "@/app/league/[slug]/leagueDisplay";
import { formatPercent } from "@/app/predictions/predictionBoard";
import { gameTitle } from "@/app/team/[id]/TeamGames";
import { formatRating } from "@/app/team/[id]/TeamLineup";
import { PickText, ResultLetter } from "@/app/team/[id]/TeamSummary";
import type { TeamGame } from "@/app/team/[id]/teamView";
import { countText } from "@/app/util/i18n/countText";
import { teamLabel } from "@/app/util/i18n/teamLabel";
import { competitionName, competitionShortName } from "@/app/util/league/competitionName";
import { OUTCOMES } from "@/app/util/predictions/confidence";
import { groupMarks, minutesOf } from "./playerChart";
import type { PlayerGame, PlayerMark, PlayerView } from "./playerView";
import s from "./Player.module.css";

const MARK_KEYS: Record<PlayerMark["kind"], string> = { goal: "goal", assist: "assist", yellow: "yellow_card", red: "red_card" };
const ROLE_KEYS: Record<PlayerGame["role"], string> = { started: "team_started", cameOn: "team_from_bench", bench: "team_unused", absent: "player_not_picked" };

const played = ({ role }: PlayerGame) => role === "started" || role === "cameOn";
const gameLink = ({ id, day }: TeamGame) => `/match/${id}?date=${day}`;

/** The number stands out and stays in one line with the next word. */
function Amount({ text }: { text: string }) {
    const [, number, rest] = text.match(/^(\d+) (.*)$/) ?? [];
    return number ? <><b>{number}</b>{`\u00a0${rest}`}</> : text;
}

export function Amounts({ texts }: { texts: string[] }) {
    return texts.map((text, index) => <Fragment key={text}>{index > 0 && ", "}<Amount text={text} /></Fragment>);
}

/** Both teams of a match, each in its own line with its goals or its chance to win. */
function Sides({ game, teamId, values }: { game: TeamGame; teamId: number | null; values?: Record<"home" | "away", string> }) {
    const { t } = useLanguage();
    return <span className={s.sides}>{(["home", "away"] as const).map((side) => <span key={side} data-own={game[side].id === teamId || undefined}>
        <TeamLogo teamId={game[side].id ?? 0} alt="" size={18} className={s.crest} />
        <span><TeamName label={teamLabel(game[side].name, t)} wide /></span>
        {values ? <b className={s.narrow}>{values[side]}</b> : <b>{game.score?.[side]}</b>}
    </span>)}</span>;
}

function When({ game, label }: { game: TeamGame; label: string }) {
    const { t } = useLanguage();
    const { penalties } = game;
    return <span className={s.when}>
        <time dateTime={game.day}>{label}</time>
        <small><PhoneText full={competitionName(game.competition, t)} short={competitionShortName(game.competition, t)} />{penalties && `, ${t("match_penalties")}\u00a0${penalties.home}:${penalties.away}`}</small>
    </span>;
}

export function NextMatch({ next: { game, probabilities }, teamId, today }: { next: NonNullable<PlayerView["next"]>; teamId: number | null; today: string }) {
    const { t, locale } = useLanguage();
    const chances = probabilities && OUTCOMES.every((outcome) => probabilities[outcome] !== null) ? probabilities : null;
    const near = nearDayKey(game.day, today);
    const chance = (outcome: typeof OUTCOMES[number]) => formatPercent(chances?.[outcome] ?? 0, locale);
    return <Link href={gameLink(game)} prefetch={false} className={s.next}>
        <When game={game} label={[near ? t(near) : shortDay(game.day, locale, { today }), game.time].filter(Boolean).join(", ")} />
        <Sides game={game} teamId={teamId} values={chances ? { home: chance("HOME"), away: chance("AWAY") } : undefined} />
        {chances ? <span className={s.forecast}>
            <span className={s.pick}><PickText game={game} /><span className={s.narrow}>, {t("match_side_draw")}{`\u00a0${chance("DRAW")}`}</span></span>
            <span className={s.bar} aria-hidden="true">{OUTCOMES.map((outcome) =>
                <i key={outcome} data-picked={outcome === game.pick?.outcome || undefined} style={{ flexGrow: chances[outcome] ?? 0 }} />)}</span>
            <span className={s.chances}>{OUTCOMES.map((outcome) => <span key={outcome} data-picked={outcome === game.pick?.outcome || undefined}>
                <b>{chance(outcome)}</b> {outcome === "DRAW" ? t("match_side_draw") : teamLabel(game[outcome === "HOME" ? "home" : "away"].name, t)}
            </span>)}</span>
        </span> : <span className={s.forecast}>{t("match_no_forecast")}</span>}
        <span className={s.open} aria-hidden="true">›</span>
    </Link>;
}

function MarkIcon({ kind }: { kind: PlayerMark["kind"] }) {
    if (kind === "assist") return <i className={s.assist}>A</i>;
    if (kind !== "goal") return <i className={s.card} data-kind={kind} />;
    return <svg className={s.ball} viewBox="0 0 20 20">
        <circle cx="10" cy="10" r="8.6" />
        <path d="M10 6.2l3.6 2.6-1.4 4.2H7.8L6.4 8.8z" />
        <path data-seam d="M10 6.2V1.6M13.6 8.8l4.4-1.5M12.2 13l2.7 3.9M7.8 13l-2.7 3.9M6.4 8.8L2 7.3" />
    </svg>;
}

/** When he came on and left, in words below the line. A text near the right end of the line stands before its place. */
function momentOf({ cameOn, left }: NonNullable<PlayerGame["time"]>, [from, to]: number[], extraTime: boolean, t: (key: string) => string) {
    const key = cameOn === null ? left !== null && "player_off" : left === null ? "player_on" : "player_from_to";
    const text = key ? t(key).replace("{from}", cameOn ?? "").replace("{to}", left ?? "") : "";
    // The line of such a match is longer than the others, which has to be said at its end.
    if (extraTime) return { text: [text, t("player_extra_time")].filter(Boolean).join(", "), at: 100, end: true };
    if (cameOn !== null) return from > 60 ? { text, at: left === null ? 100 : to, end: true } : { text, at: from, end: false };
    return left !== null ? { text, at: Math.max(to, 25), end: true } : null;
}

/** The part of the match he played, with his goals, assists and cards. */
function Timeline({ played: match }: { played: PlayerGame }) {
    const { t } = useLanguage();
    const { time, length, marks, role } = match;
    if (!time) return <span className={s.timeline} data-text={played(match) ? "unknown" : "none"} aria-hidden="true">
        <span>{t(ROLE_KEYS[role]).toLowerCase()}{played(match) && `, ${t("player_no_minutes")}`}</span>
    </span>;
    const at = (minute: number) => Math.min(100, minute / length * 100);
    const [from, to] = [at(time.from), at(time.to)];
    const moment = momentOf(time, [from, to], length > 90, t);
    return <span className={s.timeline} data-marks={marks.length > 0 || undefined} data-moment={moment !== null || undefined}
        style={{ "--break": `${at(45)}%` } as CSSProperties} aria-hidden="true">
        <i className={s.played} style={{ left: `min(${from}%, 100% - 8px)`, width: `${to - from}%` }} />
        {moment && <span className={s.moment} data-end={moment.end || undefined} style={{ left: `${moment.at}%` }}>{moment.text}</span>}
        {groupMarks(marks, length).map((group) => <span key={group.at} className={s.marks} style={{ left: `${group.at}%` }}>
            {group.marks.map(({ kind, label }) => <span key={`${kind} ${label}`}><b>{label}</b><MarkIcon kind={kind} /></span>)}
        </span>)}
    </span>;
}

function GameRow({ game: match, today }: { game: PlayerGame; today: string }) {
    const { t, locale } = useLanguage();
    const { game, role, time, marks, rating, rank, teammates } = match;
    const minutes = minutesOf(match);
    const place = rank !== null && teammates.length > 0 ? countText(t("player_rank"), rank, locale, "ordinal") : null;
    const word = (key: string) => t(key).toLowerCase();
    const label = [
        [gameTitle(game, t), game.result && t(FORM[game.result][1]), shortDay(game.day, locale, { today, month: "long" }), competitionName(game.competition, t)],
        [t(ROLE_KEYS[role]).toLowerCase(), played(match) && !time && t("player_no_minutes"),
            minutes !== null && countText(t("player_minutes_count"), minutes, locale), ...marks.map(({ kind, label: minute }) => `${word(MARK_KEYS[kind])} ${minute}`)],
        [rating !== null && `${word("player_rating")} ${formatRating(rating, locale)}`, place],
    ].map((parts) => parts.filter(Boolean).join(", ")).filter(Boolean).join(". ");
    return <Link href={gameLink(game)} prefetch={false} className={s.row} aria-label={label}>
        <When game={game} label={shortDay(game.day, locale, { today })} />
        <Sides game={game} teamId={match.teamId} />
        {game.result ? <ResultLetter result={game.result} /> : <span />}
        <Timeline played={match} />
        <span className={s.minutes} data-empty={minutes === null || undefined}>{minutes ?? (played(match) ? "–" : 0)}<span className={s.narrow}> min</span></span>
        <span className={s.rating} data-empty={!played(match) || undefined}>
            {rating !== null ? formatRating(rating, locale) : "–"}
            {played(match) && <small>{rating === null ? t("player_not_rated") : place}</small>}
        </span>
    </Link>;
}

/** How often he played and what he did, only from the matches with known events. */
function Sums({ games, today }: { games: PlayerGame[]; today: string }) {
    const { t, locale } = useLanguage();
    const count = (key: string, number: number) => number > 0 ? [countText(t(key), number, locale)] : [];
    const role = (name: PlayerGame["role"]) => games.filter((game) => game.role === name).length;
    const known = games.filter(({ time }) => time);
    const unknown = games.filter((game) => played(game) && !game.time);
    const mark = (name: PlayerMark["kind"]) => known.flatMap(({ marks }) => marks).filter(({ kind }) => kind === name).length;
    const who = [
        ...count("player_started_count", role("started")), ...count("player_captain_count", games.filter(({ captain }) => captain).length),
        ...count("player_came_on_count", role("cameOn")), ...count("player_unused_count", role("bench")), ...count("player_not_picked_count", role("absent")),
    ];
    const what = [
        ...count("player_minutes_count", known.reduce((sum, game) => sum + (minutesOf(game) ?? 0), 0)), ...count("player_goals_count", mark("goal")),
        ...count("player_assists_count", mark("assist")), ...count("player_yellow_count", mark("yellow")), ...count("player_red_count", mark("red")),
    ];
    const without = unknown.length === 1
        ? t("player_without_game").replace(" {day}", ` ${shortDay(unknown[0].game.day, locale, { today, month: "long" })}`.replaceAll(" ", "\u00a0"))
        : t("player_without_games").replace("{count} ", `${unknown.length}\u00a0`);
    return <p className={s.sums}>
        <Amounts texts={who} />
        {what.length > 0 && (unknown.length > 0 ? <>. <span>{without}</span> </> : ", ")}
        <Amounts texts={what} />.
    </p>;
}

export default function PlayerGames({ view: { games, inARow }, today }: { view: PlayerView; today: string }) {
    const { t, locale } = useLanguage();
    return <section>
        <h2>{countText(t(inARow ? "player_last_games" : "player_known_games"), games.length, locale)}</h2>
        <Sums games={games} today={today} />
        <div className={s.columns} aria-hidden="true">
            <span className={s.scale}><i>{"0'"}</i><i>{t("player_half_time")}</i><i>{"90'"}</i></span>
            <span>{t("player_minutes")}</span>
            <span>{t("player_rating")}</span>
        </div>
        <ul>{games.map((game) => <li key={game.game.id}><GameRow game={game} today={today} /></li>)}</ul>
        {games.some(({ marks }) => marks.some(({ kind }) => kind === "assist")) && <p className={s.note}>{t("player_assist_note")}</p>}
    </section>;
}

/** For a player without a lineup: the matches of his team. */
export function TeamResults({ view: { name, team, results, resultsHaveLineups }, today }: { view: PlayerView; today: string }) {
    const { t, locale } = useLanguage();
    return <section className={s.results}>
        <h2>{t("player_team_games")}</h2>
        <p className={s.note}>{results.length === 0 ? t("league_no_results")
            : t(resultsHaveLineups ? "player_not_in_lineups" : "player_no_lineups").replace("{player}", name)}</p>
        <ul>{results.map((game) => <li key={game.id}><Link href={gameLink(game)} prefetch={false} className={s.result}>
            <When game={game} label={shortDay(game.day, locale, { today })} />
            <Sides game={game} teamId={team?.id ?? null} />
            {game.result ? <ResultLetter result={game.result} /> : <span />}
            <span className={s.open} aria-hidden="true">›</span>
        </Link></li>)}</ul>
    </section>;
}
