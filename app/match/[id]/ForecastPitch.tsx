"use client";

import { useLayoutEffect, useRef } from "react";
import { useLanguage } from "@/app/components/common/LanguageProvider";
import { bucketRange, formatPercent, similarPicks } from "@/app/predictions/predictionBoard";
import type { ConsensusConfidenceBucketRow } from "@/app/util/data/predictionService";
import { pickToWin } from "@/app/util/i18n/teamLabel";
import { OUTCOMES } from "@/app/util/predictions/confidence";
import type { ScorePair } from "@/app/util/predictions/matchResult";
import type { MatchResult, PredictionVariantKey } from "@/types/predictions";
import { useMatchPredictionVariant } from "./MatchPredictionVariantProvider";
import { buildStageForecast, modelShortName } from "./stageForecast";
import s from "./Match.module.css";

const SYMBOLS: Record<MatchResult, string> = { HOME: "1", DRAW: "X", AWAY: "2" };
const SIDES: Record<MatchResult, string> = { HOME: "match_side_home", DRAW: "match_side_draw", AWAY: "match_side_away" };

export function PitchMarks() {
    return <span className={s.marks} aria-hidden="true"><i /><i /><i /><i /><i /><i /></span>;
}

export default function ForecastPitch({ homeTeam, awayTeam, status, score90, after90, buckets }: {
    homeTeam: string;
    awayTeam: string;
    status: string;
    score90: ScorePair | null;
    /** The match went past 90 minutes, so the marked result is not the final one. */
    after90: boolean;
    buckets: ConsensusConfidenceBucketRow[];
}) {
    const { t, locale } = useLanguage();
    const { match, bundle, activeVariant, availableVariants, canSwitchVariants, setActiveVariant, withOdds } = useMatchPredictionVariant();
    const pitch = useRef<HTMLDivElement>(null);
    const positions = useRef(new Map<string, DOMRect>());
    const modelMarks = () => Array.from(pitch.current?.querySelectorAll<HTMLElement>("[data-model]") ?? []);

    // The models run to their new zone when the version of the forecast changes.
    useLayoutEffect(() => {
        const previous = positions.current;
        positions.current = new Map();
        if (!previous.size || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        for (const mark of modelMarks()) {
            const from = previous.get(mark.dataset.model ?? "");
            const to = mark.getBoundingClientRect();
            if (!from || (from.x === to.x && from.y === to.y)) continue;
            mark.animate([{ translate: `${from.x - to.x}px ${from.y - to.y}px` }, { translate: "0 0" }],
                { duration: 420, easing: "cubic-bezier(.2,.8,.2,1)" });
        }
    }, [activeVariant]);

    const changeVariant = (variant: PredictionVariantKey) => {
        positions.current = new Map(modelMarks().map(mark => [mark.dataset.model ?? "", mark.getBoundingClientRect()]));
        setActiveVariant(variant);
    };

    const upcoming = status === "upcoming";
    const forecast = buildStageForecast({ match, consensus: bundle.consensus, models: bundle.models, withOdds, upcoming, score90 });
    const team = (outcome: MatchResult) => outcome === "HOME" ? homeTeam : outcome === "AWAY" ? awayTeam : t("match_side_draw");
    const switcher = canSwitchVariants && <div className={s.textSwitch} role="group" aria-label={t("prediction_variant")}>
        {availableVariants.map(variant => <button key={variant} type="button" aria-pressed={variant === activeVariant}
            onClick={() => changeVariant(variant)}>{t(variant)}</button>)}
    </div>;
    if (!forecast) return <div className={s.call}><p className={s.noForecast}>{t("match_no_result_forecast")}</p>{switcher}</div>;

    const { pick, probabilities, models, votes, votedMore, drawByRule, recorded, verdict, actual } = forecast;
    const complete = OUTCOMES.every(outcome => probabilities[outcome] !== null);
    const chance = probabilities[pick];
    const similar = !withOdds && chance !== null ? similarPicks(chance, buckets) : null;
    const similarParts = t("match_similar").split("{hits}");
    return <>
        <div className={s.call}>
            <h2>
                {pick === "DRAW" ? t("match_pick_draw") : pickToWin(team(pick), t)}
                {verdict && <>. <span data-verdict={verdict}>{t(verdict)}.</span></>}
            </h2>
            {switcher}
        </div>
        <div className={s.pitch} ref={pitch}>
            <PitchMarks />
            {OUTCOMES.map(outcome => {
                const value = probabilities[outcome];
                const here = models.filter(([, model]) => model.prediction === outcome);
                return <div key={outcome} className={s.zone} data-picked={outcome === pick || undefined} style={{ flexGrow: complete ? Math.max(value ?? 0, 1) : 1 }}>
                    <p>
                        <b>{value === null ? "–" : formatPercent(value, locale)}</b>
                        <span className={s.zoneName}>{SYMBOLS[outcome]}<span> · {team(outcome)}</span></span>
                        {outcome === actual && <span className={s.zoneActual}>{t(after90 ? "match_result_90" : "match_result_here")}</span>}
                    </p>
                    {here.length > 0 && <div className={s.players} role="img" aria-label={`${t("board_models")}: ${here.map(([name]) => name).join(", ")}`}>
                        {here.map(([name]) => <span key={name} data-model={name} title={name}>{modelShortName(name)}</span>)}
                    </div>}
                </div>;
            })}
        </div>
        <div className={s.under}>
            <p>
                {models.length > 0 && <>
                    <b>{t("match_votes_count").replace("{count}", String(votes[pick])).replace("{total}", String(models.length))}</b> {t("match_votes_back")}
                </>}
                {votedMore && ` ${t("match_votes_elsewhere").replace("{side}", t(SIDES[votedMore]))}`}
                {drawByRule && ` ${t("board_draw_rule")}`}
            </p>
            <p>
                {withOdds ? t(score90 ? "match_odds_unjudged" : "match_odds_uncounted")
                    : !upcoming && !recorded ? t("match_unconfirmed")
                        : similar && <>
                            {similarParts[0].replace("{range}", bucketRange(similar, t))}
                            <b>{t("match_similar_hits").replace("{correct}", String(similar.correct)).replace("{total}", String(similar.total))}</b>
                            {similarParts[1]}{similar.total < 100 && ` ${t("match_small_sample")}`}
                        </>}
            </p>
        </div>
    </>;
}
