"use client";

import type { CSSProperties } from "react";
import { useLanguage } from "@/app/components/common/LanguageProvider";
import { UprightPitch } from "@/app/team/[id]/TeamLineup";
import { countText } from "@/app/util/i18n/countText";
import { Amounts } from "./PlayerGames";
import type { PlayerView } from "./playerView";
import s from "./Player.module.css";

const spot = ({ along, across }: { along: number; across: number }) => ({ "--along": `${along}%`, "--across": `${across}%` }) as CSSProperties;

/** The places he had in the lineups, in words and on a pitch. */
export default function PlayerPlaces({ places: { formation, onlyFormation, spots, others }, view: { number, games } }: {
    places: NonNullable<PlayerView["places"]>;
    view: PlayerView;
}) {
    const { t, locale } = useLanguage();
    const times = (count: number) => countText(t("player_times"), count, locale);
    const [beforeFormation, afterFormation] = t(onlyFormation ? "player_formation" : "player_formation_most").split("{formation}");
    const single = spots.length === 1;
    return <section className={s.places}>
        <div className={s.heading}><h2>{t("player_where")}</h2></div>
        <div>
            <p className={s.sums}><Amounts texts={spots.map(({ line, side, count }) => `${times(count)} ${t(`player_place_${line}_${side}`)}`)} />.</p>
            <p className={s.key}><span>
                {beforeFormation}<b>{formation}</b>{afterFormation}
                {games.some(({ role }) => role === "cameOn") && ` ${t("player_bench_places")}`}
            </span></p>
        </div>
        <div className={s.pitch} aria-hidden="true">
            <UprightPitch />
            {others.map((other) => <i key={`${other.along} ${other.across}`} style={spot(other)} />)}
            {/* With one place there is room for his number and the words, with more of them only for how many times. */}
            {spots.map((own, index) => <span key={`${own.line} ${own.side}`} data-main={index === 0 || undefined} style={spot(own)}>
                <b>{single && number !== null ? number : `${own.count}×`}</b>
                {single && number !== null && <span>{times(own.count)}</span>}
            </span>)}
        </div>
    </section>;
}
