import type { MatchTimelineEvent } from "@/types/matchEvents";

function normalizedAddedTime(event: MatchTimelineEvent): number {
    const addedTime = event.added_time ?? 0;
    return addedTime > 0 && addedTime < 100 ? addedTime : 0;
}

function eventOrder(event: MatchTimelineEvent): number {
    const minuteOffset = event.type === "period" ? 99 : normalizedAddedTime(event);
    return (event.minute ?? -1) * 100 + minuteOffset;
}

export function eventClass(event: MatchTimelineEvent): string {
    return (event.source_class ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function isDisplayableEvent(event: MatchTimelineEvent): boolean {
    if (event.type !== "unknown") return true;
    return Boolean(event.player?.name || event.text || event.reason);
}

export function visibleTimelineEvents(events: MatchTimelineEvent[]): MatchTimelineEvent[] {
    return events
        .map((event, index) => ({ event, index }))
        .filter(({ event }) => isDisplayableEvent(event))
        .sort((left, right) => eventOrder(right.event) - eventOrder(left.event) || right.index - left.index)
        .map(({ event }) => event);
}

export interface TimelineEventGroup {
    id: string;
    kind: "event" | "substitutions";
    events: MatchTimelineEvent[];
}

function substitutionGroupKey(event: MatchTimelineEvent): string {
    if (event.minute == null) return event.id;
    return [event.period ?? "", event.minute, normalizedAddedTime(event)].join(":");
}

export function groupTimelineEvents(events: MatchTimelineEvent[]): TimelineEventGroup[] {
    const groups: TimelineEventGroup[] = [];
    const substitutionsByMoment = new Map<string, TimelineEventGroup>();

    for (const event of visibleTimelineEvents(events)) {
        if (event.type !== "substitution" || event.is_home == null) {
            groups.push({ id: event.id, kind: "event", events: [event] });
            continue;
        }

        const key = substitutionGroupKey(event);
        const existingGroup = substitutionsByMoment.get(key);
        if (existingGroup) {
            existingGroup.events.push(event);
            continue;
        }

        const group: TimelineEventGroup = {
            id: `substitutions-${key}`,
            kind: "substitutions",
            events: [event],
        };
        substitutionsByMoment.set(key, group);
        groups.push(group);
    }

    return groups;
}

export function timelineMinuteLabel(event: MatchTimelineEvent): string {
    if (event.minute == null) return "";
    const addedTime = normalizedAddedTime(event);
    return addedTime
        ? `${event.minute}+${addedTime}'`
        : `${event.minute}'`;
}
