import { EventType, RelationType, type MatrixClient } from "matrix-js-sdk";

/**
 * Toggle our `emoji` reaction on a message: redacts our existing reaction
 * when present, otherwise sends a new `m.reaction` annotation. The feed maps
 * the result (including the optimistic local echo); this only issues the
 * request. Kept separate from the client so the routing is unit-testable
 * without a homeserver.
 */
export async function toggleReaction(
    matrix: MatrixClient,
    roomId: string,
    targetEventId: string,
    emoji: string,
    shortcode?: string,
): Promise<void> {
    const room = matrix.getRoom(roomId);
    if (!room) throw new Error(`Unknown room ${roomId}`);
    const ownUserId = matrix.getUserId();
    const existing = room
        .getLiveTimeline()
        .getEvents()
        .find((event) => {
            if (event.getType() !== EventType.Reaction || event.isRedacted()) return false;
            if (event.getSender() !== ownUserId) return false;
            const relation = event.getRelation();
            return (
                relation?.rel_type === RelationType.Annotation &&
                relation.event_id === targetEventId &&
                relation.key === emoji
            );
        });
    const existingId = existing?.getId();
    if (existingId) {
        await matrix.redactEvent(roomId, existingId);
        return;
    }
    await matrix.sendEvent(roomId, EventType.Reaction, reactionContent(targetEventId, emoji, shortcode) as never);
}

/**
 * `m.reaction` content. A custom emote reaction (MSC4027) keys on the emote's
 * `mxc://` URI and labels it with the shortcode, written under both the
 * unstable name Beeper and Element read and the plain `shortcode` Cinny uses.
 * Exported for tests.
 */
export function reactionContent(targetEventId: string, key: string, shortcode?: string): Record<string, unknown> {
    const content: Record<string, unknown> = {
        "m.relates_to": { rel_type: RelationType.Annotation, event_id: targetEventId, key },
    };
    if (key.startsWith("mxc://") && shortcode) {
        const code = `:${shortcode.replace(/^:|:$/g, "")}:`;
        content["shortcode"] = code;
        content["com.beeper.reaction.shortcode"] = code;
    }
    return content;
}

/** The shortcode a custom emote reaction carries, without colons; `null` if none. */
export function reactionShortcode(content: Readonly<Record<string, unknown>>): string | null {
    for (const key of ["com.beeper.reaction.shortcode", "shortcode"]) {
        const raw = content[key];
        if (typeof raw === "string") {
            const code = raw.replace(/^:|:$/g, "");
            if (/^[a-zA-Z0-9_+-]{1,100}$/.test(code)) return code;
        }
    }
    return null;
}
