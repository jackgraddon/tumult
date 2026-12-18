#!/usr/bin/env node
/**
 * Regenerate the SideStore/AltSource source manifest (`source.json` at the repo
 * root) from the built IPA.
 *
 * The manifest is what SideStore/LiveContainer read when a user adds the
 * source — it points at the IPA asset published on the GitHub release. Keep
 * the downloadURL and `identifier` stable once a source is added; changing
 * the identifier makes SideStore treat it as a different source.
 *
 * Usage:
 *   node scripts/update-source.mjs --version 1.0.0 --tag v1.0.0 [--repo owner/repo]
 *                                  [--ipa <path>] [--assetName <name>]
 *
 * Reads the IPA and computes its size and sha256, so the manifest is never
 * hand-edited for those values. The IPA path and the release asset name are
 * decoupled: the build produces one file, but the published asset is what
 * the downloadURL points at.
 */
import { createHash } from "node:crypto";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const mobileDir = dirname(dirname(fileURLToPath(import.meta.url)));
const repoRoot = join(mobileDir, "..", "..");
const args = Object.fromEntries(
    process.argv.slice(2).reduce((acc, arg, i, arr) => {
        if (arg.startsWith("--")) {
            const key = arg.slice(2);
            const next = arr[i + 1];
            if (next && !next.startsWith("--")) {
                acc.push([key, next]);
                return acc;
            }
            acc.push([key, true]);
        }
        return acc;
    }, []),
);

const ipaPath = args.ipa
    ? join(repoRoot, args.ipa)
    : join(mobileDir, "ios", "build", "Tumult.ipa");
const assetName = args.assetName ?? "Tumult.ipa";
const outPath = join(repoRoot, "source.json");

const version = args.version;
const tag = args.tag ?? (version ? `v${version}` : undefined);
const repo = args.repo ?? "jackgraddon/tumult";

if (!version || !tag) {
    console.error("usage: node scripts/update-source.mjs --version <semver> [--tag v<semver>] [--repo owner/repo] [--ipa <path>] [--assetName <name>]");
    process.exit(1);
}

const stat = statSync(ipaPath);
const size = stat.size;
const sha256 = createHash("sha256").update(readFileSync(ipaPath)).digest("hex");

const downloadURL = `https://github.com/${repo}/releases/download/${tag}/${assetName}`;
const now = new Date().toISOString();

const source = {
    name: "Tumult",
    identifier: "io.github.jackgraddon.tumult",
    subtitle: "Tumult — open-source chat",
    description:
        "Tumult — an open-source, Matrix-based chat client. Builds are published from the official GitHub releases of github.com/jackgraddon/tumult.",
    website: `https://github.com/${repo}`,
    tintColor: "#4f6ef7",
    apps: [
        {
            name: "Tumult",
            bundleIdentifier: "io.github.jackgraddon.tumult",
            developerName: "jackgraddon",
            subtitle: "Open-source chat",
            localizedDescription:
                "Tumult is an open-source, Matrix-based chat client for iOS and Android.\n\nFeatures:\n• End-to-end encrypted chat over Matrix\n• Rooms, timeline and presence\n• Voice and screen sharing\n\nBuilds are published from the official GitHub releases.",
            category: "productivity",
            version,
            versionDate: now,
            versionDescription: `Tumult ${version}`,
            downloadURL,
            size,
            minOSVersion: "15.0",
            versions: [
                {
                    version,
                    buildVersion: "1",
                    date: now,
                    localizedDescription: `Tumult ${version}`,
                    downloadURL,
                    size,
                    sha256,
                    minOSVersion: "15.0",
                },
            ],
        },
    ],
};

writeFileSync(outPath, JSON.stringify(source, null, 2) + "\n");
console.log(`wrote ${outPath}`);
console.log(`  downloadURL: ${downloadURL}`);
console.log(`  size: ${size} bytes, sha256: ${sha256}`);
