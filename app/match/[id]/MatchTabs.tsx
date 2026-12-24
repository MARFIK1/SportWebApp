"use client";

import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useLanguage } from "@/app/components/common/LanguageProvider";
import s from "./Match.module.css";

export interface MatchTab {
    key: string;
    label: string;
    content: ReactNode;
}

export default function MatchTabs({ tabs }: { tabs: MatchTab[] }) {
    const { t } = useLanguage();
    const id = useId();
    const list = useRef<HTMLDivElement>(null);
    const [chosen, setChosen] = useState(tabs[0]?.key);
    const active = tabs.some(tab => tab.key === chosen) ? chosen : tabs[0]?.key;
    if (tabs.length < 2) return <div className={s.single}>{tabs[0]?.content}</div>;

    const move = (event: KeyboardEvent) => {
        const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
        if (!step) return;
        event.preventDefault();
        const next = (tabs.findIndex(tab => tab.key === active) + step + tabs.length) % tabs.length;
        setChosen(tabs[next].key);
        (list.current?.children[next] as HTMLElement | undefined)?.focus();
    };
    return <>
        <div className={s.tabs} role="tablist" aria-label={t("match_more_details")} ref={list} onKeyDown={move}>
            {tabs.map(({ key, label }) => <button key={key} type="button" role="tab" id={`${id}-${key}`} aria-controls={`${id}-${key}-panel`}
                aria-selected={key === active} tabIndex={key === active ? 0 : -1} onClick={() => setChosen(key)}>{label}</button>)}
        </div>
        {tabs.map(({ key, content }) => <div key={key} role="tabpanel" id={`${id}-${key}-panel`} aria-labelledby={`${id}-${key}`}
            hidden={key !== active}>{content}</div>)}
    </>;
}
