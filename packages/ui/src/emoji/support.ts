/**
 * Which emoji this system's fonts can actually draw.
 *
 * emojibase ships the newest Unicode set, which is ahead of most installed
 * emoji fonts: an emoji the font lacks renders as an empty "tofu" box, or as
 * its pieces side by side (a ZWJ sequence the font cannot join). Offering
 * either in a picker is a broken promise, so unsupported emoji are dropped.
 *
 * The probe is the colour trick: draw the character twice, in two fill
 * colours. A colour emoji glyph is a bitmap that ignores `fillStyle`, so both
 * renders match; tofu and monochrome fallbacks are tinted and differ. A
 * sequence the font cannot join is wider than one glyph, which the width check
 * catches. Pure detection — no font request, no network.
 */

/** Detects support for one emoji character; `null` means "cannot tell". */
export type EmojiSupportProbe = (unicode: string) => boolean;

const SIZE = 20;

/** Used when the theme's `--font-emoji` cannot be read (no stylesheet yet). */
const FALLBACK_STACK = '"Apple Color Emoji", "Tumult Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';

/**
 * A probe backed by an offscreen canvas, or `null` outside a browser.
 *
 * It draws with the theme's own emoji stack (`--font-emoji`), so it judges
 * the fonts the app will actually use — Apple Color Emoji where it exists,
 * else the bundled Noto, else the system emoji font. A canvas never triggers a web-font download, so
 * `sample` (every character that will be probed) is loaded first: the
 * browser fetches exactly the unicode-range slices that text touches.
 */
export async function canvasProbe(sample = ""): Promise<EmojiSupportProbe | null> {
    if (typeof document === "undefined") return null;
    const stack = getComputedStyle(document.documentElement).getPropertyValue("--font-emoji").trim() || FALLBACK_STACK;
    const font = `${SIZE - 4}px ${stack}`;
    try {
        if (sample && document.fonts) await document.fonts.load(font, sample);
    } catch {
        // A failed slice just means those emoji fall back to the system font,
        // which the probe then judges like any other.
    }
    const canvas = document.createElement("canvas");
    canvas.width = SIZE * 2;
    canvas.height = SIZE;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.font = font;
    ctx.textBaseline = "top";
    // The width of one known-good emoji: anything much wider is a split ZWJ.
    const single = ctx.measureText("\u{1F600}").width;

    const draw = (unicode: string, color: string): Uint8ClampedArray => {
        ctx.clearRect(0, 0, SIZE * 2, SIZE);
        ctx.fillStyle = color;
        ctx.fillText(unicode, 0, 0);
        return ctx.getImageData(0, 0, SIZE, SIZE).data;
    };

    return (unicode) => {
        if (single > 0 && ctx.measureText(unicode).width > single * 1.5) return false;
        const blue = draw(unicode, "#0000ff");
        const red = draw(unicode, "#ff0000");
        let painted = false;
        for (let i = 0; i < blue.length; i += 4) {
            if (blue[i + 3]! > 0) painted = true;
            if (blue[i] !== red[i] || blue[i + 1] !== red[i + 1] || blue[i + 2] !== red[i + 2]) return false;
        }
        return painted;
    };
}
