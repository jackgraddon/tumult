/**
 * Keep a desktop launcher pointed at the AppImage after an update.
 *
 * `AppImageUpdater` replaces the running file. When the old filename contains
 * a version (our release artifacts do), it writes the new version under a NEW
 * name and emits `appimage-filename-updated`. A launcher created by AppImage
 * integration still names the old path, so the next click would run the old
 * binary. This module rewrites the `Exec`/`TryExec` lines of user `.desktop`
 * files that name the old path. It is pure except for the small filesystem
 * walk, so the rewrite itself is unit-testable.
 */
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

/** Desktop entries use quoted, escaped paths in `Exec` and `TryExec`. */
export function quoteExecPath(path: string): string {
    return `"${path.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

/**
 * Repoint `Exec`/`TryExec` lines that name `oldPath`. Other lines — including
 * `Icon`, whose value may happen to contain the same text — are left alone.
 * Returns the new contents, or null when there was nothing to change.
 */
export function repointDesktopLauncher(contents: string, oldPath: string, newPath: string): string | null {
    if (!oldPath || oldPath === newPath) return null;
    const quotedOld = quoteExecPath(oldPath);
    const quotedNew = quoteExecPath(newPath);
    let changed = false;
    const lines = contents.split("\n").map((line) => {
        if (!/^(?:Exec|TryExec)=/.test(line)) return line;
        if (!line.includes(oldPath)) return line;
        changed = true;
        return line.replaceAll(quotedOld, quotedNew).replaceAll(oldPath, quotedNew);
    });
    return changed ? lines.join("\n") : null;
}

function applicationsDir(env: Record<string, string | undefined>): string {
    const root = env.XDG_DATA_HOME?.trim();
    return root ? join(root, "applications") : join(homedir(), ".local", "share", "applications");
}

function autostartDir(env: Record<string, string | undefined>): string {
    const config = env.XDG_CONFIG_HOME?.trim();
    return config ? join(config, "autostart") : join(homedir(), ".config", "autostart");
}

async function repairDesktopEntriesInDir(dir: string, oldPath: string, newPath: string): Promise<string[]> {
    let entries: string[];
    try {
        entries = await readdir(dir);
    } catch {
        return [];
    }
    const changed: string[] = [];
    for (const entry of entries) {
        if (!entry.endsWith(".desktop")) continue;
        const file = join(dir, entry);
        try {
            const before = await readFile(file, "utf8");
            const after = repointDesktopLauncher(before, oldPath, newPath);
            if (after === null) continue;
            await writeFile(file, after, "utf8");
            changed.push(entry);
        } catch (error) {
            console.warn(`[tumult] could not repair launcher ${entry}`, error);
        }
    }
    return changed;
}

/**
 * Rewrite every user desktop entry that launches `oldPath`. A missing
 * applications directory (headless Linux, a fresh profile) is normal and is
 * not an error. Returns the filenames that were actually changed.
 */
export async function repairAppImageLaunchers(oldPath: string, newPath: string, env: Record<string, string | undefined> = process.env): Promise<string[]> {
    if (!oldPath || oldPath === newPath) return [];
    const appDir = applicationsDir(env);
    const autoDir = autostartDir(env);
    const [apps, autos] = await Promise.all([
        repairDesktopEntriesInDir(appDir, oldPath, newPath),
        repairDesktopEntriesInDir(autoDir, oldPath, newPath),
    ]);
    return [...apps.map((n) => `applications/${n}`), ...autos.map((n) => `autostart/${n}`)];
}

export function autostartDesktopEntry(execPath: string, name = "Tumult", args: string[] = []): string {
    const exec = [quoteExecPath(execPath), ...args].join(" ");
    return [
        "[Desktop Entry]",
        "Type=Application",
        `Name=${name}`,
        `Exec=${exec}`,
        `TryExec=${quoteExecPath(execPath)}`,
        "Terminal=false",
        "X-GNOME-Autostart-enabled=true",
        "",
    ].join("\n");
}

export async function syncLinuxAutostart(options: {
    enabled: boolean;
    execPath: string;
    args?: string[];
    env?: Record<string, string | undefined>;
    filename?: string;
}): Promise<void> {
    const env = options.env ?? process.env;
    const dir = autostartDir(env);
    const file = join(dir, options.filename ?? "tumult.desktop");
    if (!options.enabled) {
        try { await rm(file, { force: true }); } catch { /* ignore */ }
        return;
    }
    await mkdir(dir, { recursive: true });
    await writeFile(file, autostartDesktopEntry(options.execPath, "Tumult", options.args ?? []), "utf8");
}
