import type { ImagePackDraft, ImagePackImage } from "@tumult/core";

/**
 * The pack editor's rules, as pure functions: what a new image is called,
 * what a new pack's state key is, and which images would be refused on save.
 * Core validates again on write (`packContent`); this is the inline half, so
 * the user sees the problem on the tile instead of only after Save.
 */

/** MSC2545 shortcode grammar. */
export const SHORTCODE = /^[a-zA-Z0-9_+-]{1,100}$/;

/** Image types a pack accepts from the file picker. */
export const PACK_IMAGE_ACCEPT = "image/png,image/gif,image/webp,image/jpeg";

function slug(text: string, fallback: string): string {
    const cleaned = text
        .toLowerCase()
        .replace(/[^a-z0-9_+-]+/g, "_")
        .replace(/_+/g, "_")
        .replace(/^_|_$/g, "")
        .slice(0, 100);
    return cleaned || fallback;
}

/** Make `base` unique against `taken` with a `_2`, `_3`… suffix. */
export function uniqueName(base: string, taken: ReadonlySet<string>): string {
    if (!taken.has(base)) return base;
    for (let n = 2; ; n++) {
        const candidate = `${base.slice(0, 100 - String(n).length - 1)}_${n}`;
        if (!taken.has(candidate)) return candidate;
    }
}

/** `Party Parrot.gif` → `party_parrot`, unique within the pack. */
export function shortcodeFromFileName(fileName: string, taken: ReadonlySet<string>): string {
    return uniqueName(slug(fileName.replace(/\.[a-z0-9]+$/i, ""), "emote"), taken);
}

/** A new pack's state key from its name, unique within the room. */
export function packStateKey(displayName: string, taken: ReadonlySet<string>): string {
    return uniqueName(slug(displayName, "pack"), taken);
}

/** Inline errors by image index; empty means the draft would save. */
export function imageErrors(images: readonly ImagePackImage[]): Map<number, string> {
    const errors = new Map<number, string>();
    const counts = new Map<string, number>();
    for (const image of images) counts.set(image.shortcode, (counts.get(image.shortcode) ?? 0) + 1);
    images.forEach((image, index) => {
        if (image.shortcode.length === 0) errors.set(index, "Give it a shortcode.");
        else if (!SHORTCODE.test(image.shortcode)) errors.set(index, "Letters, numbers, _, + and - only.");
        else if ((counts.get(image.shortcode) ?? 0) > 1) errors.set(index, "Another image uses this shortcode.");
    });
    return errors;
}

/** A deep, plain copy: the editor mutates its draft, never the feed's snapshot. */
export function cloneDraft(draft: ImagePackDraft): ImagePackDraft {
    return {
        displayName: draft.displayName,
        avatarUrl: draft.avatarUrl,
        usage: [...draft.usage],
        images: draft.images.map((image) => ({ ...image, usage: [...image.usage] })),
    };
}

/** Whether two drafts would write the same content. */
export function sameDraft(a: ImagePackDraft, b: ImagePackDraft): boolean {
    return JSON.stringify(cloneDraft(a)) === JSON.stringify(cloneDraft(b));
}
