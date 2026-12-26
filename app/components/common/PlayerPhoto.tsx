import Image from "next/image";
import { useCallback, useState } from "react";
import { playerImageUrl } from "@/app/util/urls";

/** A round photo over the initials, which stay when there is no photo. The size comes from the class. */
export default function PlayerPhoto({ id, name, size, loading, className }: {
    id: number;
    name: string;
    size: number;
    loading?: "eager" | "lazy";
    className: string;
}) {
    const [failed, setFailed] = useState(false);
    // A photo that failed before the page became interactive sends no event.
    const check = useCallback((image: HTMLImageElement | null) => {
        if (image?.complete && image.naturalWidth === 0) setFailed(true);
    }, []);
    return <span className={className} aria-hidden="true">
        {name.split(/\s+/).slice(0, 2).map((word) => word.charAt(0)).join("")}
        {!failed && <Image ref={check} src={playerImageUrl(id)} alt="" width={size} height={size} loading={loading} onError={() => setFailed(true)} />}
    </span>;
}
