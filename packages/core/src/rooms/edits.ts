import { EventType, MsgType, RelationType, type MatrixClient, type MatrixEvent } from "matrix-js-sdk";
import type { RoomMessageEventContent } from "matrix-js-sdk/lib/@types/events.js";

import type { EmoteRef } from "../contract.ts";
import { formatEmoteBody } from "./emotes.ts";

export interface EditRecord {
    body: string;
    senderId: string;
    /** The edit's own `formatted_body`, so custom emotes survive an edit. */
    formattedBody: string | null;
}

/**
 * Collect `m.replace` edits by target event id. Timeline order decides:
 * later entries overwrite earlier ones, so the last eligible edit wins.
 * Skips redacted edits, malformed payloads and non-message events. Sender
 * matching happens at apply time (the feed knows the target's sender).
 * Exported for tests.
 */
export function collectEdits(events: readonly MatrixEvent[]): ReadonlyMap<string, EditRecord> {
    const out = new Map<string, EditRecord>();
    for (const event of events) {
        if (event.getType() !== EventType.RoomMessage || event.isRedacted()) continue;
        const relation = event.getRelation();
        if (relation?.rel_type !== RelationType.Replace || !relation.event_id) continue;
        const replacement = event.getContent()["m.new_content"];
        const body =
            typeof replacement === "object" && replacement !== null
                ? (replacement as Record<string, unknown>)["body"]
                : undefined;
        const formatted =
            typeof replacement === "object" && replacement !== null
                ? (replacement as Record<string, unknown>)["formatted_body"]
                : undefined;
        const senderId = event.getSender();
        if (typeof body !== "string" || body.length === 0 || !senderId) continue;
        out.set(relation.event_id, {
            body,
            senderId,
            formattedBody: typeof formatted === "string" ? formatted : null,
        });
    }
    return out;
}

/**
 * Send an `m.replace` edit for our message. Thin like `sendTextMessage`:
 * the feed applies it (including the optimistic local echo). Kept separate
 * so the content shape is unit-testable without a homeserver.
 *
 * `emotes` follows `sendTextMessage`: only the supplied shortcodes become
 * images, in `m.new_content`'s `formatted_body`. The fallback `body` stays
 * plain text, so clients without custom-emoji support still read the edit.
 */
export async function sendEditMessage(
    matrix: MatrixClient,
    roomId: string,
    targetEventId: string,
    newBody: string,
    emotes: readonly EmoteRef[] = [],
): Promise<void> {
    const formattedBody = formatEmoteBody(newBody, emotes);
    const newContent = {
        msgtype: MsgType.Text,
        body: newBody,
        ...(formattedBody
            ? { format: "org.matrix.custom.html", formatted_body: formattedBody }
            : {}),
    } as RoomMessageEventContent;
    await matrix.sendMessage(roomId, {
        msgtype: MsgType.Text,
        body: `* ${newBody}`,
        "m.new_content": newContent,
        "m.relates_to": { rel_type: RelationType.Replace, event_id: targetEventId },
    });
}
