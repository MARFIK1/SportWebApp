"use client";

import { useRouter } from "next/navigation";
import { useLanguage } from "@/app/components/common/LanguageProvider";
import { shortSeason } from "./leagueDisplay";
import { searchOfSeason } from "./leagueState";
import s from "./League.module.css";

export default function SeasonSelect({ slug, seasons, selected }: { slug: string; seasons: string[]; selected: string }) {
    const { t } = useLanguage();
    const router = useRouter();
    if (seasons.length < 2) return <p className={s.season}>{t("season")} <b>{shortSeason(selected)}</b></p>;
    return <label className={s.season}>
        <span>{t("season")}</span>
        <select value={selected} onChange={(event) => router.push(`/league/${slug}?${searchOfSeason(event.target.value, window.location.search)}`)}>
            {seasons.toReversed().map((season) => <option key={season} value={season}>{shortSeason(season)}</option>)}
        </select>
    </label>;
}
