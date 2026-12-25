import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Navbar from "@/app/components/common/Navbar";

let path = "/";
jest.mock("next/navigation", () => ({ usePathname: () => path, useRouter: () => ({}) }));
jest.mock("@/app/components/common/ThemeProvider", () => ({ useTheme: () => ({ theme: "dark", toggle: () => undefined }) }));
jest.mock("@/app/components/common/LanguageProvider", () => ({
    useLanguage: () => ({ locale: "pl", t: jest.requireActual("@/app/util/i18n/translations").getTranslations("pl") }),
}));

describe("top bar", () => {
    it("marks the open page", () => {
        const open = (page: string) => {
            path = page;
            return [...renderToStaticMarkup(createElement(Navbar)).matchAll(/<a aria-current="page"[^>]*>(.*?)<\/a>/g)].map(([, name]) => name);
        };
        expect([open("/"), open("/predictions"), open("/team/42")]).toEqual([["Terminarz"], ["Predykcje"], []]);
    });
});
