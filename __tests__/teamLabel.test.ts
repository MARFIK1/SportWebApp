import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import TeamName from "@/app/components/common/TeamName";
import { NATIONAL_TEAMS_PL, PLURAL_TEAMS_PL, SHORT_TEAM_NAMES } from "@/app/util/i18n/nationalTeams";
import { pickToWin, teamLabel } from "@/app/util/i18n/teamLabel";
import { getTranslations } from "@/app/util/i18n/translations";
import { competitionName, competitionShortName } from "@/app/util/league/competitionName";
import { getCompetitionBySlug } from "@/app/util/league/leagueRegistry";

const en = getTranslations("en");
const pl = getTranslations("pl");
const polishNames = Object.values(NATIONAL_TEAMS_PL);

describe("names of teams in both languages", () => {
    it("translates national teams as the data writes them and leaves clubs alone", () => {
        const names = ["Norway", "Bosnia & Herzegovina", "Côte d'Ivoire", "Cabo Verde", "Czechia", "Türkiye", "Ghana", "Arsenal", "Real Madrid"];
        expect(names.map((name) => teamLabel(name, pl))).toEqual([
            "Norwegia", "Bośnia i Hercegowina", "Wybrzeże Kości Słoniowej", "Republika Zielonego Przylądka", "Czechy", "Turcja", "Ghana", "Arsenal", "Real Madrid",
        ]);
        expect(names.map((name) => teamLabel(name, en))).toEqual(names);
    });

    it("keeps a name that is already translated", () => {
        expect(polishNames.map((name) => teamLabel(name, pl))).toEqual(polishNames);
    });

    it("says in Polish that some teams win in the plural", () => {
        expect(["Norway", "Czechia", "USA", "Arsenal"].map((name) => pickToWin(name, pl))).toEqual([
            "Typ: wygra Norwegia", "Typ: wygrają Czechy", "Typ: wygrają USA", "Typ: wygra Arsenal",
        ]);
        expect(["Czechia", "USA"].map((name) => pickToWin(name, en))).toEqual(["Pick: Czechia to win", "Pick: USA to win"]);
        expect([...PLURAL_TEAMS_PL].filter((name) => !polishNames.includes(name))).toEqual(["USA"]);
    });

    it("explains empty places of the bracket", () => {
        expect(["2A", "G1", "3A/3B/3F", "W73", "L101", "TBD", "Winner Match 5"].map((name) => teamLabel(name, pl))).toEqual([
            "2. z grupy A", "1. z grupy G", "3. z jednej z grup A, B, F", "Zwycięzca meczu 73", "Przegrany meczu 101", "Do ustalenia", "Winner Match 5",
        ]);
    });

    it("has shorter names for phones and hides them from screen readers", () => {
        const name = (label: string, wide?: boolean) => renderToStaticMarkup(createElement(TeamName, { label, wide }))
            .replace(/<span aria-hidden="true" class="sm:hidden">(.*?)<\/span>/, " [$1]").replace(/<[^>]+>/g, "");
        expect(name("Wybrzeże Kości Słoniowej")).toBe("Wybrzeże Kości Słoniowej [Wyb. Kości Słon.]");
        expect(name("Bośnia i Hercegowina / Ghana")).toBe("Bośnia i Hercegowina / Ghana [Bośnia i Herceg. / Ghana]");
        expect(["Bośnia i Hercegowina", "Republika Zielonego Przylądka"].map((label) => name(label, true)))
            .toEqual(["Bośnia i Hercegowina", "Republika Zielonego Przylądka [Zielony Przylądek]"]);
        expect(name("Nottingham Forest")).toBe("Nottingham Forest");
        expect(Object.keys(SHORT_TEAM_NAMES).filter((label) => ![...polishNames, "Bosnia & Herzegovina"].includes(label))).toEqual([]);
    });
});

describe("names of competitions on phones", () => {
    it("shortens the ones that do not fit under a date", () => {
        const names = (slug: string, t: typeof pl) => {
            const competition = getCompetitionBySlug(slug)!;
            return [competitionName(competition, t), competitionShortName(competition, t)];
        };
        expect(names("fifa-world-cup", pl)).toEqual(["Mistrzostwa Świata", "MŚ"]);
        expect(names("uefa-euro", pl)).toEqual(["Mistrzostwa Europy", "ME"]);
        expect(names("fifa-world-cup-qualifiers-europe", en)).toEqual(["World Cup qualifiers", "WC qualifiers"]);
        expect(names("scotland-premiership", pl)).toEqual(["Scottish Premiership", "Premiership"]);
        expect(names("uefa-nations-league", pl)).toEqual(["Liga Narodów", "Liga Narodów"]);
    });
});
