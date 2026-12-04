import { shallowRef } from "vue";
import type { ShallowRef } from "vue";

import { loadEmojiData } from "./data.ts";
import {
    DEFAULT_QUICK_REACTIONS,
    quickReactionsFor,
    readQuickReactionSetting,
    readRecent,
    readSkinTone,
    writeQuickReactionSetting,
} from "./preferences.ts";
import type { QuickReactionSetting } from "./preferences.ts";
import { tonedUnicode } from "./shortcode.ts";

/**
 * The quick-reaction bar, live.
 *
 * The setting is a DEVICE preference in localStorage — global to the page by
 * nature — so one shared ref is honest here (it is not a registry; nothing
 * per-shell plugs into it). Readers call {@link refreshQuickReactions} when
 * they open (a context menu, a reaction popover): the recents change with
 * every pick, and re-reading them then is cheaper than watching storage.
 *
 * `recent` mode needs the emoji dataset — a recent is stored as a hexcode,
 * which drops the variation selector a reaction key keeps (`2764` vs `❤️`) —
 * so it loads the (cached, lazy) dataset. Until it answers, the bar shows what
 * it showed last.
 */
const setting = shallowRef<QuickReactionSetting>(readQuickReactionSetting());
const current = shallowRef<readonly string[]>(quickReactionsFor(setting.value, []));
let generation = 0;

export function quickReactionSetting(): ShallowRef<QuickReactionSetting> {
    return setting;
}

export function quickReactions(): ShallowRef<readonly string[]> {
    return current;
}

export function setQuickReactionSetting(next: QuickReactionSetting): void {
    writeQuickReactionSetting(next);
    setting.value = readQuickReactionSetting();
    refreshQuickReactions();
}

export function refreshQuickReactions(): void {
    const run = ++generation;
    const now = setting.value;
    if (now.mode === "custom") {
        current.value = quickReactionsFor(now, []);
        return;
    }
    const keys = readRecent().filter((key) => key.startsWith("u:"));
    if (keys.length === 0) {
        current.value = quickReactionsFor(now, []);
        return;
    }
    loadEmojiData().then(
        (data) => {
            if (run !== generation) return;
            const byHex = new Map(data.entries.map((entry) => [entry.hexcode, entry]));
            const tone = readSkinTone();
            const recent: string[] = [];
            for (const key of keys) {
                const entry = byHex.get(key.slice(2));
                if (entry) recent.push(tonedUnicode(entry, tone));
            }
            current.value = quickReactionsFor(now, recent);
        },
        () => {
            // No dataset, no recents to resolve: the defaults are honest.
            if (run === generation) current.value = [...DEFAULT_QUICK_REACTIONS];
        },
    );
}
