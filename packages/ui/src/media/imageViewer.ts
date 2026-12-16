import { inject, shallowRef, type InjectionKey, type ShallowRef } from "vue";
import type { EncryptedAttachment, MessageView } from "@tumult/core";

import { copyText } from "../clipboard.ts";
import { mediaText } from "../timeline/renderers/mediaText.ts";

/** The message the viewer is showing and the link to copy if the image cannot be. */
export interface ViewerTarget {
    message: MessageView;
    link: string | null;
}

/**
 * One per shell (provide/inject, never a singleton). The timeline rows and the
 * viewer overlay both talk to it: a row opens an image or runs Download / Copy
 * from its menu, the overlay renders `current`.
 */
export interface ImageViewerController {
    current: ShallowRef<ViewerTarget | null>;
    open(message: MessageView, link?: string | null): void;
    close(): void;
    /** The full (unthumbnailed) media as a loadable URL; rejects on failure. */
    resolve(message: MessageView): Promise<string>;
    download(message: MessageView): Promise<void>;
    /** Copy the picture; falls back to `link` as text. Rejects when neither worked. */
    copy(message: MessageView, link: string | null): Promise<"image" | "link">;
}

export const ImageViewerKey: InjectionKey<ImageViewerController> = Symbol("tumult/image-viewer");

export function useImageViewer(): ImageViewerController | undefined {
    return inject(ImageViewerKey, undefined);
}

/** Save `url` under `name` through a transient anchor. */
export function saveUrl(url: string, name: string): void {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = name;
    anchor.rel = "noopener";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
}

/** The Clipboard API only takes PNG for images: re-encode anything else. */
async function toPng(blob: Blob): Promise<Blob> {
    if (blob.type === "image/png") return blob;
    const url = URL.createObjectURL(blob);
    try {
        const image = new Image();
        image.src = url;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.naturalWidth || image.width;
        canvas.height = image.naturalHeight || image.height;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("no canvas context");
        context.drawImage(image, 0, 0);
        return await new Promise<Blob>((resolve, reject) =>
            canvas.toBlob((out) => (out ? resolve(out) : reject(new Error("encode failed"))), "image/png"),
        );
    } finally {
        URL.revokeObjectURL(url);
    }
}

export function createImageViewerController(
    resolveDownload: (uri: string) => Promise<string>,
    resolveEncrypted: (file: EncryptedAttachment) => Promise<string>,
): ImageViewerController {
    const current = shallowRef<ViewerTarget | null>(null);

    function resolve(message: MessageView): Promise<string> {
        const file = message.content["file"];
        if (file && typeof file === "object") return resolveEncrypted(file as unknown as EncryptedAttachment);
        const url = message.content["url"];
        if (typeof url === "string" && url.startsWith("mxc://")) return resolveDownload(url);
        return Promise.reject(new Error("message has no media"));
    }

    return {
        current,
        open(message, link = null) {
            current.value = { message, link };
        },
        close() {
            current.value = null;
        },
        resolve,
        async download(message) {
            const url = await resolve(message);
            saveUrl(url, mediaText(message.content, message.body).name);
        },
        async copy(message, link) {
            try {
                const url = await resolve(message);
                const blob = await toPng(await (await fetch(url)).blob());
                await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
                return "image";
            } catch (cause) {
                if (link !== null && (await copyText(link))) return "link";
                throw cause;
            }
        },
    };
}
