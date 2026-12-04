/**
 * MSC2545 event and account-data types. A module of its own, with no SDK
 * import, so the fake client can share the pack writer without linking
 * matrix-js-sdk (the fake build's leak check fails on any SDK module).
 */
export const STABLE_PACK = "m.room.image_pack";
export const LEGACY_PACK = "im.ponies.room_emotes";
export const STABLE_PINS = "m.image_pack.rooms";
export const LEGACY_PINS = "im.ponies.emote_rooms";
/** The user's own pack: account data, so it follows them to every room. */
export const STABLE_USER_PACK = "m.image_pack";
export const LEGACY_USER_PACK = "im.ponies.user_emotes";
