import { ConnectionError, EventStatus, MsgType, type MatrixClient, type MatrixEvent, type Room } from "matrix-js-sdk";
import type { RoomMessageEventContent } from "matrix-js-sdk/lib/@types/events.js";

import type { EmoteRef } from "../contract.ts";
import { formatEmoteBody } from "./emotes.ts";

/**
 * Build the spec's rich-reply fallback body: each line of the original
 * prefixed `> ` (the first one carrying the sender's mxid in angle brackets),
 * a blank line, then the reply. Clients that don't understand relations
 * render this as a quoted block; ours strips it before display.
 * Exported for tests.
 */
export function buildReplyBody(original: string, reply: string, senderId: string): string {
    const mention = senderId.length > 0 ? `<${senderId}> ` : "";
    const quoted = original
        .split("\n")
        .map((line, i) => `> ${i === 0 ? mention : ""}${line}`)
        .join("\n");
    return `${quoted}\n\n${reply}`;
}

/**
 * Send one plaintext message. Thin on purpose: the SDK owns the local echo
 * lifecycle (insert → status flips → remote-echo replacement), and the feed
 * maps every transition. Kept separate from the client so the content shape
 * is unit-testable without a homeserver.
 *
 * With `replyToEventId` this sends a rich reply. The replied-to event is
 * looked up in the room to build the fallback quote and the mention — it is
 * on screen (that is where the reply affordance lives), so that is the normal
 * path; a missing target still sends a valid relation, just without fallback
 * text for old clients.
 *
 * `emotes` are the custom emotes the user explicitly picked; they upgrade the
 * matching `:shortcode:` tokens to MSC2545 images in `formatted_body`. The
 * plain `body` keeps the shortcode text (and the reply fallback) for clients
 * that do not understand custom emotes.
 */
export async function sendTextMessage(
    matrix: MatrixClient,
    roomId: string,
    body: string,
    replyToEventId?: string,
    emotes: readonly EmoteRef[] = [],
): Promise<void> {
    if (!replyToEventId) {
        const formattedBody = formatEmoteBody(body, emotes);
        await matrix.sendMessage(
            roomId,
            formattedBody
                ? {
                      msgtype: MsgType.Text,
                      body,
                      format: "org.matrix.custom.html",
                      formatted_body: formattedBody,
                  }
                : { msgtype: MsgType.Text, body },
        );
        return;
    }
    const target = matrix.getRoom(roomId)?.findEventById(replyToEventId);
    const targetSender = target?.getSender() ?? "";
    let quoted = body;
    if (target && !target.isRedacted()) {
        // getContent() reads the decrypted body on encrypted events.
        const original = target.getContent()["body"];
        if (typeof original === "string" && original.length > 0) {
            quoted = buildReplyBody(original, body, targetSender);
        }
    }
    // Built from the reply text, not the quoted fallback: the quote is the
    // plain `body`'s job, and repeating it in formatted_body would render it
    // twice in clients that honour HTML.
    const formattedBody = formatEmoteBody(body, emotes);
    const content = {
        msgtype: MsgType.Text,
        body: quoted,
        ...(formattedBody
            ? { format: "org.matrix.custom.html", formatted_body: formattedBody }
            : {}),
        "m.relates_to": { "m.in_reply_to": { event_id: replyToEventId } },
        // Spec: replying mentions the replied-to user so they get notified,
        // even when the reply text doesn't spell out their name.
        ...(targetSender ? { "m.mentions": { user_ids: [targetSender] } } : {}),
    } as RoomMessageEventContent;
    await matrix.sendMessage(roomId, content);
}

/**
 * Retry a failed plaintext send. The failed send is a pending event the SDK
 * left in `NOT_SENT` after its scheduler gave up — `resendEvent` re-sends that
 * event directly, and its content (body, reply relation, mention) is already
 * correct. The SDK's own backoff scheduler then retries it again, so this
 * respects the SDK's cycle instead of duplicating a send. The echo transition
 * (SENDING → SENT/failed) republishes through the feed.
 */
export function retryTextMessage(
    matrix: MatrixClient,
    roomId: string,
    eventId: string,
): Promise<void> {
    const room = matrix.getRoom(roomId);
    if (!room) return Promise.reject(new Error(`No such room ${roomId}`));
    const failed = unsentEvents(room).find((e) => e.getId() === eventId);
    if (!failed) return Promise.reject(new Error(`No failed event ${eventId}`));
    // `resendEvent` returns void in SDK v43 — the echo transition (SENDING →
    // SENT/failed) republishes through the feed, not this promise.
    matrix.resendEvent(failed, room);
    return Promise.resolve();
}

/**
 * Resend every message that failed because the NETWORK was down, once it is
 * back. Typing into a dead connection used to leave the message "not sent"
 * forever — after the outage it still needed the user to notice and press
 * "try again" (found by the network-outage browser test). Only a
 * ConnectionError is retried: a message the SERVER refused (a MatrixError —
 * forbidden, too large, rate-limited past the SDK's own retries) would only
 * fail again, so it stays "not sent" for the user to decide. Returns how many
 * were resent.
 */
export function resendAfterOutage(matrix: MatrixClient): number {
    let resent = 0;
    for (const room of matrix.getRooms()) {
        for (const event of unsentEvents(room)) {
            if (!(event.error instanceof ConnectionError)) continue;
            matrix.resendEvent(event, room);
            resent += 1;
        }
    }
    return resent;
}

/**
 * The messages the SDK gave up sending in `room`. The client runs with the
 * SDK's default `pendingEventOrdering: "chronological"` (client.ts: echoes stay
 * inline, so the UI can show "sending"), and in that mode a local echo lives in
 * the LIVE TIMELINE — `room.getPendingEvents()` exists only in "detached" mode
 * and THROWS otherwise. Both retry paths used it, so "try again" never worked
 * and the outage resend threw inside the SDK's sync-state emitter. Thread
 * replies keep their echoes in their thread's timeline and are not covered.
 */
function unsentEvents(room: Room): MatrixEvent[] {
    return room.getLiveTimeline().getEvents().filter((event) => event.status === EventStatus.NOT_SENT);
}
