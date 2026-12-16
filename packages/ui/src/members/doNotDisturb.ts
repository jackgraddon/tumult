import { computed, onScopeDispose, shallowRef, watch, type ComputedRef } from "vue";
import type { ChatClient, Subscription } from "@tumult/core";
import { PRESENCE_MODE_FIELD_KEY } from "@tumult/core/contract";

/**
 * Whether `userId` advertises Do Not Disturb. Our own state comes from the
 * live feed (it is what silences us); everyone else's is their public
 * presence-mode field, a cached read that is fetched only for the rows and
 * cards actually mounted.
 */
export function useDoNotDisturb(client: ChatClient, userId: () => string): ComputedRef<boolean> {
    const value = shallowRef<unknown>(null);
    let subscription: Subscription | null = null;

    const release = (): void => {
        subscription?.unsubscribe();
        subscription = null;
    };

    watch(
        () => userId(),
        (user) => {
            release();
            if (!user) {
                value.value = null;
                return;
            }
            if (user === client.session.get()?.userId) {
                value.value = client.doNotDisturb.get() ? "dnd" : null;
                subscription = client.doNotDisturb.subscribe((on) => (value.value = on ? "dnd" : null));
                return;
            }
            const feed = client.profileField(user, PRESENCE_MODE_FIELD_KEY);
            value.value = feed.get();
            subscription = feed.subscribe((next) => (value.value = next));
        },
        { immediate: true },
    );
    onScopeDispose(release);

    return computed(() => value.value === "dnd");
}
