import { afterEach, expect, it, vi } from "vitest";
import { prepareTweetImage, TWEET_IMAGE_MAX_UPLOAD_BYTES } from "./tweet-image";

afterEach(() => vi.unstubAllGlobals());

it.each(["oversized PNG", "null", "WebP", "small PNG"])("prepares a story when canvas returns %s", async (mode) => {
  vi.stubGlobal("Image", class {
    naturalWidth = 1600;
    naturalHeight = 1200;
    onload?: () => void;
    set src(_url: string) { this.onload?.(); }
  });
  const first = mode === "null" ? null : new Blob([
    new Uint8Array(mode === "oversized PNG" ? TWEET_IMAGE_MAX_UPLOAD_BYTES + 1 : 10),
  ], { type: mode === "WebP" ? "image/webp" : "image/png" });
  const jpeg = new Blob(["photo"], { type: "image/jpeg" });
  const canvas = {
    getContext: () => ({ drawImage: vi.fn(), fillRect: vi.fn() }),
    toBlob: (done: BlobCallback, type: string) => done(type === "image/jpeg" ? jpeg : first),
  };
  vi.stubGlobal("document", { createElement: () => canvas });
  const file = new File(["photo"], "photo.jpg", { type: "image/jpeg" });
  await expect(prepareTweetImage(file)).resolves.toBe(mode === "null" || mode === "oversized PNG" ? jpeg : first);
});
