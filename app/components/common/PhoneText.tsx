/** A text with a shorter form for phones. Screen readers always get the full one. */
export default function PhoneText({ full, short }: { full: string; short: string }) {
    if (short === full) return full;
    return <>
        <span className="max-sm:sr-only">{full}</span>
        <span aria-hidden="true" className="sm:hidden">{short}</span>
    </>;
}
