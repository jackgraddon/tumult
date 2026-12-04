/**
 * The icons Tumult's own chrome draws, by Material Design Icons name.
 *
 * This list is the single input to `scripts/emit-icons.ts`, which copies just
 * these paths out of `@mdi/js` into `builtin.generated.ts` so first-party icons
 * render synchronously from the main bundle. `@mdi/js` itself is only ever
 * `import()`ed (see `mdi.ts`), so the rest of the library stays a lazy chunk.
 * Add a name here, run `pnpm --filter @tumult/ui emit:icons`, commit the result.
 */
export const BUILTIN_ICON_NAMES = [
    "alert",
    "arrow-collapse-all",
    "arrow-expand-all",
    "account-group",
    "book-open-outline",
    "chevron-down",
    "chevron-left",
    "chevron-right",
    "close",
    "cog",
    "compass",
    "crown",
    "delete",
    "dots-horizontal",
    "emoticon-plus-outline",
    "file-document-outline",
    "file-music-outline",
    "file-outline",
    "file-video-outline",
    "forum",
    "headphones",
    "headphones-off",
    "magnify",
    "microphone",
    "microphone-off",
    "menu",
    "message-plus",
    "message-text",
    "paperclip",
    "pencil",
    "phone",
    "phone-hangup",
    "pin",
    "pin-off",
    "plus",
    "poll",
    "puzzle",
    "reply",
    "shield-check",
    "thumb-up",
    "monitor-share",
    "monitor-off",
    "video",
    "video-off",
    "volume-off",
    "sticker-emoji",
    "emoticon-outline",
    "hand-wave-outline",
    "paw",
    "food-apple-outline",
    "car",
    "soccer",
    "lightbulb-outline",
    "heart-outline",
    "flag-outline",
    "clock-outline",
] as const;

export type BuiltinIconName = (typeof BUILTIN_ICON_NAMES)[number];
