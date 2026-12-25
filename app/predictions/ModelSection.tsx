"use client";

import { useState, type CSSProperties, type MouseEvent } from "react";
import { flushSync } from "react-dom";
import { useLanguage } from "@/app/components/common/LanguageProvider";
import type { ModelComparisonRow } from "@/app/util/data/predictionService";
import { countText } from "@/app/util/i18n/countText";
import { teamLabel } from "@/app/util/i18n/teamLabel";
import {
    bestModel, comparePicks, CONSENSUS, homeShare, modelScore, share, weeklyShares,
    type ModelComparison, type ModelHistory, type ModelScore,
} from "./modelComparison";
import { countOf, formatPercent } from "./predictionBoard";
import board from "./Predictions.module.css";
import s from "./ModelSection.module.css";

const RESULT_LABELS = { "1": "board_col_home", X: "draw", "2": "board_col_away" };
const GRID = Array.from({ length: 19 }, (_, index) => (index + 1) * 5);

interface Row { name: string; score: ModelScore; archive?: ModelComparisonRow }

function useTexts() {
    const { t, locale } = useLanguage();
    return {
        t,
        locale,
        label: (name: string) => name === CONSENSUS ? t("models_shared") : name,
        percent: (value: number) => formatPercent(value * 100, locale),
        matches: (count: number) => countText(t("models_matches"), count, locale),
        fill: (key: string, values: Record<string, string | number>) =>
            Object.entries(values).reduce((text, [name, value]) => text.replace(`{${name}}`, String(value)), t(key)),
    };
}

const archiveScore = (row: ModelComparisonRow): ModelScore => ({ correct: Math.round(row.liveAccuracy * row.liveMatches), total: row.liveMatches });

/** All models on one scale: a dot for the last weeks, a ring for the archive. */
function Scale({ row, x, ticks, home, recent }: { row: Row; x: (value: number) => string; ticks: number[]; home: number | null; recent: boolean }) {
    const archive = row.archive?.liveAccuracy;
    const value = share(row.score);
    const same = recent && archive !== undefined && Math.abs(value - archive) < .004;
    return <span className={s.scale} aria-hidden="true">
        {ticks.map(tick => <i key={tick} className={s.gridLine} style={{ left: x(tick / 100) }} />)}
        {home !== null && <i className={s.homeLine} style={{ left: x(home) }} />}
        {recent && archive !== undefined && !same && <i className={s.link}
            style={{ left: x(Math.min(value, archive)), right: `calc(100% - ${x(Math.max(value, archive))})` }} />}
        {recent && archive !== undefined && <i className={s.ring} data-same={same || undefined} style={{ left: x(same ? value : archive) }} />}
        <i className={recent ? s.dot : s.ring} data-only={!recent || undefined} style={{ left: x(value) }} />
    </span>;
}

function Score({ a, b, total }: { a: number; b: number; total: number }) {
    const { t, fill } = useTexts();
    return <div className={s.score}>
        <b data-better={a >= b || undefined}>{a}</b>
        <span>{t("models_correct")} <small>{fill("models_of", { total })}</small></span>
        <b data-better={b >= a || undefined}>{b}</b>
        <Bars a={a} b={b} total={total} />
    </div>;
}

/** Two bars that start in the middle. */
function Bars({ a, b, total }: { a: number; b: number; total: number }) {
    return <span className={s.bars} aria-hidden="true">
        <span><i style={{ width: `${a / total * 100}%` }} /></span>
        <span data-second><i style={{ width: `${b / total * 100}%` }} /></span>
    </span>;
}

function RecentPair({ history, a, b, archive }: { history: ModelHistory; a: string; b: string; archive: ModelComparisonRow[] }) {
    const { t, locale, label, percent, fill } = useTexts();
    const pair = comparePicks(history, a, b);
    const row = archive.find(({ model }) => model === a);
    const lowest = archive.filter(({ brierScore }) => brierScore > 0).sort((x, y) => x.brierScore - y.brierScore)[0];
    const brier = (value: number) => value.toLocaleString(locale, { minimumFractionDigits: 3, maximumFractionDigits: 3 });
    const pick = (name: string, index: number) => {
        const correct = history.picks[name][index] === history.results[index];
        return <span className={s.pick}><b>{history.picks[name][index]}</b>{" "}
            <span className={correct ? board.good : board.bad} role="img" aria-label={t(correct ? "correct" : "incorrect")}>{correct ? "✓" : "✗"}</span></span>;
    };
    return <>
        <div>
            <Score a={pair.a} b={pair.b} total={pair.total} />
            {pair.total < history.results.length && <p className={board.note}>{fill("models_both_picked", { total: pair.total })}</p>}
        </div>
        <div className={s.different}>
            <h4>{pair.differing > 0 ? countText(t("models_differ"), pair.differing, locale) : t("models_never_differ")}</h4>
            {pair.differing > 0 && <>
                <div className={s.split} aria-hidden="true">
                    <i style={{ flexGrow: pair.onlyA }} /><i style={{ flexGrow: pair.neither }} /><i style={{ flexGrow: pair.onlyB }} />
                </div>
                <div className={s.splitLabels}>
                    <span><b>{pair.onlyA}</b> {fill("models_only", { model: label(a) })}</span>
                    <span><b>{pair.neither}</b> {t("models_neither")}</span>
                    <span><b>{pair.onlyB}</b> {fill("models_only", { model: label(b) })}</span>
                </div>
                <ul className={s.examples} aria-label={t("models_examples")}>{pair.examples.map(index => {
                    const game = history.examples[index];
                    return <li key={index}>
                        {pick(a, index)}
                        <span>{teamLabel(game.home, t)} <b>{game.score}</b> {teamLabel(game.away, t)}<small>{game.day}</small></span>
                        {pick(b, index)}
                    </li>;
                })}</ul>
            </>}
        </div>
        <div className={s.byResult}>
            <h4>{t("models_by_result")}</h4>
            <ul>{pair.byResult.filter(({ total }) => total > 0).map(({ result, total, a: first, b: second }) => <li key={result}>
                <b data-better={first >= second || undefined}>{first}</b>
                <span>{t(RESULT_LABELS[result]).toLowerCase()}<small>{fill("models_played", { count: total })}</small></span>
                <b data-better={second >= first || undefined}>{second}</b>
                <Bars a={first} b={second} total={total} />
            </li>)}</ul>
            {archive.length > 0 && <p className={board.note}>{row
                ? `${fill("models_archive_row", { model: a, percent: percent(row.liveAccuracy), total: row.liveMatches })} ${row === lowest
                    ? fill("models_brier_lowest", { value: brier(row.brierScore) })
                    : fill("models_brier_row", { value: brier(row.brierScore), model: lowest?.model ?? "–", lowest: brier(lowest?.brierScore ?? 0) })}`
                : t("models_archive_no_shared")}</p>}
        </div>
    </>;
}

function ArchivePair({ a, b }: { a: ModelComparisonRow; b: ModelComparisonRow }) {
    const { t, locale, percent } = useTexts();
    const brier = (value: number) => value.toLocaleString(locale, { minimumFractionDigits: 3, maximumFractionDigits: 3 });
    const [first, second] = [archiveScore(a), archiveScore(b)];
    return <>
        <div>
            <Score a={first.correct} b={second.correct} total={first.total} />
            <div className={s.score} data-small>
                <b data-better={a.testAccuracy >= b.testAccuracy || undefined}>{percent(a.testAccuracy)}</b>
                <span>{t("models_test")}</span>
                <b data-better={b.testAccuracy >= a.testAccuracy || undefined}>{percent(b.testAccuracy)}</b>
                <Bars a={a.testAccuracy} b={b.testAccuracy} total={1} />
            </div>
            <div className={s.score} data-small>
                <b data-better={a.brierScore <= b.brierScore || undefined}>{brier(a.brierScore)}</b>
                <span>{t("models_brier")}</span>
                <b data-better={b.brierScore <= a.brierScore || undefined}>{brier(b.brierScore)}</b>
            </div>
        </div>
        <p className={`${board.note} ${s.different}`}>{t("models_test_note")}</p>
    </>;
}

/** The share of correct picks week by week. Phones show the last four weeks. */
function Weekly({ history, a, b }: { history: ModelHistory; a: string; b?: string }) {
    const { t, locale, label, percent, matches, fill } = useTexts();
    const weeks = weeklyShares(history);
    const names = Object.keys(history.picks);
    const values = weeks.flatMap(({ shares, home }) => [home, ...Object.values(shares)]).filter(value => value !== null).map(value => value * 100);
    const low = Math.floor(Math.min(...values) / 5) * 5 - 2;
    const high = Math.ceil(Math.max(...values) / 5) * 5 + 2;
    const x = (index: number) => (index + .5) / weeks.length * 100;
    const y = (value: number) => (high - value * 100) / (high - low) * 100;
    const line = (value: (week: typeof weeks[number]) => number | null) =>
        "M" + weeks.flatMap((week, index) => value(week) === null ? [] : [`${x(index)} ${y(value(week)!)}`]).join("L");
    const points = (name: string, other?: string) => weeks.map(({ shares }, index) => {
        const value = shares[name];
        if (value === null) return null;
        const against = other === undefined ? null : shares[other];
        const above = against === null || value > against || (value === against && name === a);
        const style = { left: `${x(index)}%`, top: `${y(value)}%` };
        return <span key={index} className={s.point} data-second={name === b || undefined} style={style}>
            <b data-below={!above || undefined}>{percent(value)}</b></span>;
    });
    const extreme = (shares: Record<string, number | null>, pick: typeof Math.max) => {
        const all = Object.values(shares).filter(value => value !== null);
        const value = pick(...all);
        const tied = names.filter(name => shares[name] === value).map(label);
        return { models: new Intl.ListFormat(locale, { type: "conjunction" }).format(tied), value: percent(value) };
    };
    const shared = modelScore(history, CONSENSUS);
    const legend = [[a, label(a)], ...(b ? [[b, label(b)]] : [])];

    return <div className={s.weekly}>
        <div>
            <h3>{b ? t("models_weekly") : t("models_weekly_shared")}</h3>
            <p className={board.legend}>
                {b && legend.map(([name, text]) => <span key={name}><i className={s.square} data-second={name === b || undefined} />{text}</span>)}
                {names.length > 2 && <span><i className={s.sampleLine} />{t("models_others")}</span>}
                <span><i className={s.sampleLine} data-dashed />{t("models_always_home")}</span>
            </p>
            <div className={s.plot} style={{ "--weeks": weeks.length } as CSSProperties}>
                <div className={s.levels} aria-hidden="true">{GRID.filter(tick => tick % 10 === 0 && tick > low && tick < high)
                    .map(tick => <small key={tick} style={{ top: `${y(tick / 100)}%` }}>{tick}%</small>)}</div>
                <div className={s.window}><div>
                    <div className={s.area} role="img" aria-label={weeks.map(({ label: week, shares }) =>
                        `${week}: ${legend.map(([name, text]) => `${text} ${shares[name] === null ? "–" : percent(shares[name]!)}`).join(", ")}`).join("; ")}>
                        <svg viewBox="0 0 100 100" preserveAspectRatio="none">
                            {names.filter(name => name !== a && name !== b).map(name => <path key={name} className={s.other} d={line(({ shares }) => shares[name])} />)}
                            <path className={s.home} d={line(({ home }) => home)} />
                            {b && <path className={s.second} d={line(({ shares }) => shares[b])} />}
                            <path className={s.first} d={line(({ shares }) => shares[a])} />
                        </svg>
                        {b && points(b, a)}{points(a, b)}
                    </div>
                    <div className={s.weekLabels}>{weeks.map(week => <span key={week.label}><b>{week.label}</b>{matches(week.matches)}</span>)}</div>
                </div></div>
            </div>
        </div>
        <div className={s.weekList}>{b ? <>
            <h3>{t("models_week_best")}</h3>
            <ul>{weeks.map(({ label: week, shares }) => {
                const [best, worst] = [extreme(shares, Math.max), extreme(shares, Math.min)];
                return <li key={week}><span>{week}</span><span><b>{best.models} {best.value}</b>
                    <small>{fill("models_week_worst", { model: worst.models })} {worst.value}</small></span></li>;
            })}</ul>
        </> : <>
            <h3>{t("models_period_total")}</h3>
            <p className={board.muted}>{fill("models_shared_total", { correct: shared.correct, total: shared.total, percent: percent(share(shared)), home: percent(homeShare(history)) })}</p>
        </>}</div>
    </div>;
}

function RecentLead({ history }: { history: ModelHistory }) {
    const { label, fill } = useTexts();
    const shared = modelScore(history, CONSENSUS);
    const best = bestModel(history)!;
    const sharedWins = share(shared) >= share(best.score);
    const top = sharedWins ? shared : best.score;
    return <>
        <p className={s.lead}>{fill("models_lead", { model: sharedWins ? label(CONSENSUS).toLowerCase() : best.name, ...top })}</p>
        <p className={board.muted}>{fill("models_shared_note", {})} {sharedWins
            ? fill("models_best_single", { model: best.name, correct: best.score.correct })
            : fill("models_shared_got", { correct: shared.correct })}</p>
    </>;
}

function ArchiveLead({ rows }: { rows: Row[] }) {
    const { t, fill } = useTexts();
    const [first, second] = rows;
    return <>
        <p className={s.lead}>{fill("models_archive_lead", { model: first.name, ...first.score })}
            {second && ` ${fill("models_archive_second", { model: second.name, correct: second.score.correct })}`}</p>
        <p className={board.muted}>{t("models_archive_wait")}</p>
    </>;
}

export default function ModelSection({ recent, history, archive }: ModelComparison) {
    const { t, label, percent, matches, fill } = useTexts();
    const [selected, setSelected] = useState("");
    const [compared, setCompared] = useState("");
    /** On narrow screens the comparison opens under a tapped model. */
    const [open, setOpen] = useState(false);

    const rows: Row[] = (recent && history
        ? Object.keys(history.picks).map(name => ({ name, score: modelScore(history, name), archive: archive.find(({ model }) => model === name) }))
        : archive.map(row => ({ name: row.model, score: archiveScore(row), archive: row }))
    ).sort((x, y) => share(y.score) - share(x.score));
    const find = (name: string) => rows.find(row => row.name === name);
    const first = find(selected) ?? rows[0];
    const second = (compared !== first.name ? find(compared) : undefined)
        ?? (recent && first.name !== CONSENSUS ? find(CONSENSUS) : undefined) ?? rows.find(row => row !== first);

    const home = recent && history ? homeShare(history) : null;
    const values = rows.flatMap(row => [share(row.score), ...(row.archive ? [row.archive.liveAccuracy] : [])]).concat(home ?? []);
    const [low, high] = [Math.min(...values) - .012, Math.max(...values) + .012];
    const x = (value: number) => `${((value - low) / (high - low) * 100).toFixed(2)}%`;
    const ticks = GRID.filter(tick => tick / 100 > low && tick / 100 < high);
    const fewer = recent && history ? rows.filter(({ score }) => score.total < history.results.length) : [];
    const archiveMatches = Math.max(0, ...archive.map(({ liveMatches }) => liveMatches));

    const select = (event: MouseEvent<HTMLButtonElement>, name: string) => {
        const button = event.currentTarget;
        const top = button.getBoundingClientRect().top;
        flushSync(() => {
            setSelected(name);
            setOpen(name !== first.name || !open);
        });
        // The comparison above may have closed, so the tapped row has to stay under the finger.
        window.scrollBy(0, button.getBoundingClientRect().top - top);
    };

    return <section className={`${board.panel} ${s.section}`} data-recent={recent || undefined}>
        <header>
            <h2>{t("models_title")}</h2>
            <span>{recent && history ? `${matches(history.results.length)}, ${history.period}` : fill("models_archive_size", { matches: matches(archiveMatches) })}</span>
        </header>
        <div className={s.body}>
            {recent && history ? <RecentLead history={history} /> : <ArchiveLead rows={rows} />}
            <div className={s.table} style={{ "--rows": rows.length + (recent ? 2 : 1) } as CSSProperties}>
                {recent && <p className={`${board.legend} ${s.key}`}>
                    <span><i className={s.dot} />{t("models_last_weeks")}</span>
                    {archive.length > 0 && <span><i className={s.ring} />{fill("models_archive_size", { matches: matches(archiveMatches) })}</span>}
                </p>}
                <div className={s.head}>
                    <span>{t("models_column")}</span>
                    <span className={s.scale} aria-hidden="true">
                        {ticks.map(tick => <small key={tick} style={{ left: x(tick / 100) }}>{tick}%</small>)}
                        {home !== null && <b style={{ "--x": x(home) } as CSSProperties}>{t("models_always_home")} {percent(home)}</b>}
                    </span>
                    <span>{t("models_correct")}</span>
                    {recent && archive.length > 0 && <span>{t("models_archive")}</span>}
                </div>
                {rows.map(row => {
                    const chosen = row === first;
                    return [
                        <button key={row.name} type="button" className={s.row} aria-pressed={chosen} data-open={(chosen && open) || undefined}
                            data-second={row === second || undefined} onClick={event => select(event, row.name)}>
                            <span className={s.name}>{label(row.name)}</span>
                            <Scale row={row} x={x} ticks={ticks} home={home} recent={recent} />
                            <b>{percent(share(row.score))}</b>
                            <span className={s.count}>{countOf(row.score.correct, row.score.total, t)}</span>
                            {recent && archive.length > 0 && <span className={s.archived}>{row.archive ? percent(row.archive.liveAccuracy) : ""}</span>}
                            <span className={s.arrow} aria-hidden="true">›</span>
                        </button>,
                        chosen && second && <div key="pair" className={s.pair} data-open={open || undefined}>
                            <div className={s.pairHead}>
                                <h3><i className={s.square} />{label(first.name)}</h3>
                                <label>{t("models_compared")}<i className={s.square} data-second />
                                    <select value={second.name} onChange={event => setCompared(event.target.value)}>
                                        {rows.filter(other => other !== first).map(other => <option key={other.name} value={other.name}>{label(other.name)}</option>)}
                                    </select></label>
                                <p>{t(`models_about_${first.name.toLowerCase().replaceAll(" ", "_")}`)}</p>
                            </div>
                            {recent && history
                                ? <RecentPair history={history} a={first.name} b={second.name} archive={archive} />
                                : <ArchivePair a={first.archive!} b={second.archive!} />}
                        </div>,
                    ];
                })}
                <p className={board.note}>{recent
                    ? `${t("models_home_note")}${fewer.length > 0 ? ` ${fill("models_fewer", { models: fewer.map(({ name, score }) => `${label(name)} (${score.total})`).join(", ") })}` : ""}`
                    : t("models_archive_note")}</p>
            </div>
            {history && history.weeks.length > 1 && <Weekly history={history} a={recent ? first.name : CONSENSUS} b={recent ? second?.name : undefined} />}
        </div>
    </section>;
}
