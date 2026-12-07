const SOFASCORE_API = "https://api.sofascore.app/api/v1";
const SOFASCORE_IMAGE_CDN = "https://img.sofascore.com/api/v1";

export function cachedTeamLogoUrl(teamId: number): string {
    return `/team-logos/${teamId}.png`;
}

export function teamLogoUrl(teamId: number): string {
    return cachedTeamLogoUrl(teamId);
}

export function remoteTeamLogosAllowed(): boolean {
    return process.env.NEXT_PUBLIC_DISABLE_REMOTE_LOGOS !== "1";
}

export function teamLogoUrls(teamId: number, teamName?: string): string[] {
    const remote = remoteTeamLogosAllowed()
        ? [`${SOFASCORE_IMAGE_CDN}/team/${teamId}/image`, `${SOFASCORE_IMAGE_CDN}/team/${teamId}/image/small`]
        : [];
    return [cachedTeamLogoUrl(teamId), ...remote, teamLogoFallbackUrl(teamId, teamName)];
}

export function teamLogoFallbackUrl(teamId: number, teamName?: string): string {
    const params = teamName ? `?name=${encodeURIComponent(teamName)}` : "";
    return `/api/team-logo/${teamId}${params}`;
}

export function playerImageUrl(playerId: number): string {
    return `${SOFASCORE_API}/player/${playerId}/image`;
}
