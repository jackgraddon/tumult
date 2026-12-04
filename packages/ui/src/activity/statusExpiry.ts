/**
 * "Clear after" for the status message. The expiry is remembered next to the
 * message it applies to, so a status changed elsewhere (another device, the
 * activity mirror) is never cleared by a timer that was meant for an older one.
 */

export type ClearAfter = "never" | "30m" | "1h" | "4h" | "today";

export const CLEAR_AFTER_OPTIONS: ReadonlyArray<{ id: ClearAfter; label: string }> = [
    { id: "never", label: "Don't clear" },
    { id: "30m", label: "30 minutes" },
    { id: "1h", label: "1 hour" },
    { id: "4h", label: "4 hours" },
    { id: "today", label: "Today" },
];

/** Epoch ms when the status should clear, or null for "never". */
export function expiryFor(choice: ClearAfter, now = Date.now()): number | null {
    switch (choice) {
        case "30m":
            return now + 30 * 60_000;
        case "1h":
            return now + 60 * 60_000;
        case "4h":
            return now + 4 * 60 * 60_000;
        case "today": {
            const end = new Date(now);
            end.setHours(24, 0, 0, 0);
            return end.getTime();
        }
        default:
            return null;
    }
}

export interface StoredStatusExpiry {
    message: string;
    expiresAt: number;
}

export function parseStatusExpiry(value: unknown): StoredStatusExpiry | null {
    if (typeof value !== "object" || value === null) return null;
    const { message, expiresAt } = value as { message?: unknown; expiresAt?: unknown };
    return typeof message === "string" && message !== "" && typeof expiresAt === "number" && Number.isFinite(expiresAt)
        ? { message, expiresAt }
        : null;
}
