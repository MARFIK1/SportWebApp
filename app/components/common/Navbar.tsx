"use client";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { SunIcon, MoonIcon } from "@heroicons/react/24/outline";
import SearchBarForm from "./SearchBarForm";
import { useLanguage } from "./LanguageProvider";
import { useTheme } from "./ThemeProvider";

const BUTTON = "flex h-11 min-w-10 shrink-0 items-center justify-center rounded-lg text-gray-600 transition-colors hover:bg-gray-200 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-700 dark:hover:text-white sm:min-w-11";
/** On a phone the link of the open page has a line at the edge of the bar. */
const PAGE = "flex items-center px-2 text-sm text-gray-600 transition-colors hover:text-gray-900 dark:text-gray-400 dark:hover:text-white sm:h-11 max-sm:border-y-[3px] max-sm:border-transparent max-sm:font-medium max-sm:aria-[current]:border-b-emerald-700 max-sm:aria-[current]:font-bold max-sm:aria-[current]:text-gray-900 max-sm:dark:aria-[current]:border-b-emerald-300 max-sm:dark:aria-[current]:text-white";

export default function Navbar() {
    const { locale, setLocale, t } = useLanguage();
    const { theme, toggle } = useTheme();
    const path = usePathname();
    const languageLabel = locale === "en" ? "Zmień na polski" : "Switch to English";
    const themeLabel = t(theme === "dark" ? "theme_to_light" : "theme_to_dark");

    return (
        <div className="flex h-full w-full min-w-0 items-center sm:gap-3">
            <Link href="/" prefetch={false} className="shrink-0 max-sm:-order-1 max-[349px]:hidden" aria-label="SportWebApp home">
                <Image src="/logo.png" alt="SportWebApp logo" width={56} height={56} className="h-10 w-10 object-contain sm:h-12 sm:w-12" />
            </Link>
            <SearchBarForm />
            <nav className="flex max-sm:-order-1 max-sm:mr-auto max-sm:h-full sm:ml-auto">
                <Link href="/" prefetch={false} aria-current={path === "/" ? "page" : undefined} className={`${PAGE} sm:hidden`}>{t("matchday_schedule")}</Link>
                <Link href="/predictions" prefetch={false} aria-current={path === "/predictions" ? "page" : undefined} className={PAGE}>{t("predictions")}</Link>
            </nav>
            <button type="button" onClick={() => setLocale(locale === "en" ? "pl" : "en")} className={`${BUTTON} text-xs font-bold`} title={languageLabel} aria-label={languageLabel}>
                {locale === "en" ? "PL" : "EN"}
            </button>
            <button type="button" onClick={toggle} className={BUTTON} title={themeLabel} aria-label={themeLabel}>
                {theme === "dark" ? <SunIcon className="h-5 w-5" /> : <MoonIcon className="h-5 w-5" />}
            </button>
        </div>
    );
}
