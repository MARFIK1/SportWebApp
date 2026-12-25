import type { Locale } from "./translations";

const ORDER: Intl.LDMLPluralRule[] = ["one", "two", "few", "many", "other"];

/**
 * Picks the form that goes with the number. The forms stand in the order of the rules of the language:
 * "{count} minute|{count} minutes", "{count} minuta|{count} minuty|{count} minut",
 * and for places in English "{count}st|{count}nd|{count}rd|{count}th".
 */
export function countText(forms: string, count: number, locale: Locale, type: Intl.PluralRuleType = "cardinal"): string {
    const rules = new Intl.PluralRules(locale, { type });
    const { pluralCategories } = rules.resolvedOptions();
    const options = forms.split("|");
    const index = ORDER.filter((category) => pluralCategories.includes(category)).indexOf(rules.select(count));
    return options[Math.min(index, options.length - 1)].replace("{count}", String(count));
}
