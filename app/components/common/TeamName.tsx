import { SHORT_TEAM_NAMES } from "@/app/util/i18n/nationalTeams";
import PhoneText from "./PhoneText";

/**
 * The name of a team in a list, or a pair such as "Colombia / Ghana". Names too long for one line are shorter
 * on phones. A `wide` list has room for 20 letters there.
 */
export default function TeamName({ label, wide }: { label: string; wide?: boolean }) {
    const short = label.split(" / ").map((name) => wide && name.length <= 20 ? name : SHORT_TEAM_NAMES[name] ?? name);
    return <PhoneText full={label} short={short.join(" / ")} />;
}
