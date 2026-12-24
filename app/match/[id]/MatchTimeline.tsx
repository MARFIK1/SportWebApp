"use client";

import { ArrowsRightLeftIcon, VideoCameraIcon } from "@heroicons/react/24/outline";
import { useLanguage } from "@/app/components/common/LanguageProvider";
import { isLiveMatchStatus } from "@/app/util/data/matchStatus";
import type { MatchEventSnapshot, MatchTimelineEvent } from "@/types/matchEvents";
import { eventClass, groupTimelineEvents, timelineMinuteLabel } from "./timelineEvents";
import s from "./Match.module.css";

interface MatchTimelineProps {
    snapshot: MatchEventSnapshot;
    homeTeam: string;
    awayTeam: string;
}

function EventMarker({ event }: { event: MatchTimelineEvent }) {
    if (event.type === "card") return <i aria-hidden="true" data-card={eventClass(event).includes("red") ? "red" : "yellow"} />;
    if (event.type === "substitution") return <ArrowsRightLeftIcon aria-hidden="true" />;
    if (event.type === "var") return <VideoCameraIcon aria-hidden="true" />;
    return null;
}

function eventLabel(event: MatchTimelineEvent, t: (key: string) => string): string {
    const sourceClass = eventClass(event);

    if (event.type === "goal") {
        if (sourceClass.includes("missed")) return t("missed_penalty");
        if (sourceClass.includes("own")) return t("own_goal");
        if (sourceClass.includes("penalty")) return t("penalty_goal");
        return t("goal");
    }
    if (event.type === "card") {
        return sourceClass.includes("red") ? t("red_card") : t("yellow_card");
    }
    if (event.type === "substitution") return t("substitution");
    if (event.type === "var") return t("var_decision");
    if (event.type === "shootout") return t("penalty_shootout");
    if (event.type === "injury_time") return event.length ? `${t("additional_time")} +${event.length}'` : t("additional_time");
    return event.text || event.reason || event.source_type;
}

function EventDetails({ event, t }: { event: MatchTimelineEvent; t: (key: string) => string }) {
    const substitution = event.type === "substitution";
    const main = substitution ? event.player_in : event.player;
    const other = substitution ? event.player_out : event.assist;
    const name = main?.short_name ?? main?.name;
    const otherName = other?.short_name ?? other?.name;
    const label = eventLabel(event, t);
    const details = [
        name && !(substitution && otherName) && label,
        otherName && `${t(substitution ? "player_out" : "assist")}: ${otherName}`,
        event.reason && event.reason !== label && event.reason,
    ].filter(Boolean);
    return <p data-goal={event.type === "goal" || undefined}>
        {event.home_score != null && event.away_score != null && <b>{event.home_score}:{event.away_score} </b>}
        <span>{name || label}</span>
        {details.length > 0 && <small>{details.join(", ")}</small>}
    </p>;
}

export default function MatchTimeline({ snapshot, homeTeam, awayTeam }: MatchTimelineProps) {
    const { t } = useLanguage();
    const groups = groupTimelineEvents(snapshot.events);
    if (groups.length === 0) return null;

    return <section className={s.block}>
        <h2>{t("match_timeline")}{isLiveMatchStatus(snapshot.status) && ` (${t("live").toLowerCase()})`}</h2>
        <div className={s.timelineTeams} aria-hidden="true"><span>{homeTeam}</span><span>{awayTeam}</span></div>
        <ol className={s.timeline}>
            {groups.map(({ id, events }) => {
                const first = events[0];
                const minute = timelineMinuteLabel(first);
                if (first.is_home == null) return <li key={id} data-system><span>{minute} {eventLabel(first, t)}</span></li>;
                const side = (home: boolean) => {
                    const own = events.filter(event => event.is_home === home);
                    return <div data-side={home ? "home" : "away"}>
                        {own.length > 0 && <span className={s.hidden}>{home ? homeTeam : awayTeam}: </span>}
                        {own.map(event => <EventDetails key={event.id} event={event} t={t} />)}
                    </div>;
                };
                return <li key={id}>
                    {side(true)}
                    <span><EventMarker event={first} />{minute}</span>
                    {side(false)}
                </li>;
            })}
        </ol>
    </section>;
}
