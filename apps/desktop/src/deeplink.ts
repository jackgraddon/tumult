/**
 * Desktop deep-link handling.
 *
 * Tumult registers as a handler for `tumult://` and `matrix:` links (packaged
 * builds; dev registers a best-effort handler). An incoming link is translated
 * into an in-app route so the existing router/shell selects the room.
 *
 * Supported forms:
 * - tumult://dms/<roomId>
 * - tumult://g/<guildId>/<roomId?>
 * - tumult://p/<paneId>
 * - matrix:r/<roomId...>  (matrix.to-style room id, percent-encoded)
 * - matrix:roomid/<roomId...>
 * - https://matrix.to/#/<roomId...>  (room/user links; room ids navigate)
 */

const ROOM_ID_RE = /^![^/\s]+:[^/\s]+$/;

export function encodeRouteSegment(value: string): string {
    return encodeURIComponent(value);
}

function normalizeMatrixId(raw: string): string | null {
    const decoded = safeDecode(raw);
    // matrix.to uses / as separator and encodes slashes in ids; after decode a
    // room/user id is the first segment.
    const id = decoded.split("/")[0] ?? decoded;
    if (ROOM_ID_RE.test(id)) return id;
    if (id.startsWith("#") || id.startsWith("@")) return id;
    return null;
}

function safeDecode(value: string): string {
    try {
        return decodeURIComponent(value);
    } catch {
        return value;
    }
}

export function appRouteForDeepLink(rawUrl: string): string | null {
    let url: URL;
    try {
        url = new URL(rawUrl);
    } catch {
        return null;
    }

    if (url.protocol === "tumult:") {
        // tumult://dms/!room:server or tumult:dms/!room:server
        const host = url.host;
        const parts = [host, ...url.pathname.replace(/^\/+/, "").split("/").filter(Boolean)].filter(Boolean);
        if (parts[0] === "dms") {
            const room = parts[1] ? normalizeMatrixId(parts[1]) : null;
            return room && room.startsWith("!") ? `/dms/${encodeRouteSegment(room)}` : "/dms";
        }
        if (parts[0] === "g") {
            const guild = parts[1] ? normalizeMatrixId(parts[1]) : null;
            const room = parts[2] ? normalizeMatrixId(parts[2]) : null;
            if (guild && guild.startsWith("!")) {
                return room && room.startsWith("!") ? `/g/${encodeRouteSegment(guild)}/${encodeRouteSegment(room)}` : `/g/${encodeRouteSegment(guild)}`;
            }
            return null;
        }
        if (parts[0] === "p" && parts[1]) {
            return `/p/${encodeRouteSegment(safeDecode(parts[1]))}`;
        }
        return null;
    }

    if (url.protocol === "matrix:") {
        // matrix:r/<room> or matrix:roomid/<room> or matrix:u/<user> (no route for users yet)
        const path = rawUrl.slice("matrix:".length).replace(/^\/+/, "");
        const [kind, ...rest] = path.split("/");
        const id = normalizeMatrixId(rest.join("/"));
        if ((kind === "r" || kind === "roomid") && id?.startsWith("!")) return `/dms/${encodeRouteSegment(id)}`;
        return null;
    }

    if (url.protocol === "https:" || url.protocol === "http:") {
        if (url.hostname === "matrix.to") {
            // https://matrix.to/#/!room:server or /#/#alias:server
            const fragment = url.hash.replace(/^#\/?/, "");
            const id = normalizeMatrixId(fragment);
            if (id?.startsWith("!")) return `/dms/${encodeRouteSegment(id)}`;
            // Room aliases/spaces need resolution; ignore for now.
            return null;
        }
    }

    return null;
}

export function extractDeepLink(argv: string[]): string | null {
    for (const arg of argv) {
        if (arg.startsWith("tumult://") || arg.startsWith("matrix:") || arg.startsWith("matrix://")) return arg;
        if (arg.startsWith("https://matrix.to/") || arg.startsWith("http://matrix.to/")) return arg;
    }
    return null;
}
