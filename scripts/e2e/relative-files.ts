import { existsSync } from "node:fs";
import { mkdir, truncate, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { DESKTOP, launchWebkit, type Browser } from "./browser.ts";
import { startTestBridge, type TestBridge } from "./bridge.ts";
import { writeJournal } from "./scenario.ts";

// The review case for relative files: the pane starts in a folder that contains a repo, while the
// conversation names that repo and then refers to one of its outputs only as `out/clip.mp4`.
// This runs through the real HTTP bridge and a FakeHerdr on its isolated Unix socket.

const { values } = parseArgs({
  options: { port: { type: "string", default: "8794" }, browser: { type: "boolean", default: false } },
});

// A 64 px, five-frame H.264 MP4. Keeping the fixture inline makes the case independent of ffmpeg.
const CLIP = Buffer.from(
  "AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAN1bW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAAMgAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAqB0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAAMgAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAEAAAABAAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAADIAAAEAAABAAAAAAIYbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAAAyAAAACgBVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABw21pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAYNzdGJsAAAAv3N0c2QAAAAAAAAAAQAAAK9hdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAEAAQABIAAAASAAAAAAAAAABFExhdmM2My4xLjEwMSBsaWJ4MjY0AAAAAAAAAAAAAAAAGP//AAAANWF2Y0MBZAAK/+EAGGdkAAqs2UQmwEQAAAMABAAAAwDIPEiWWAEABmjr48siwP34+AAAAAAQcGFzcAAAAAEAAAABAAAAFGJ0cnQAAAAAAAB6MAAAAAAAAAAYc3R0cwAAAAAAAAABAAAABQAAAgAAAAAUc3RzcwAAAAAAAAABAAAAAQAAADhjdHRzAAAAAAAAAAUAAAABAAAEAAAAAAEAAAoAAAAAAQAABAAAAAABAAAAAAAAAAEAAAIAAAAAHHN0c2MAAAAAAAAAAQAAAAEAAAAFAAAAAQAAAChzdHN6AAAAAAAAAAAAAAAFAAAC3AAAAA4AAAAMAAAADAAAAAwAAAAUc3RjbwAAAAAAAAABAAADpQAAAGF1ZHRhAAAAWW1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAG1kaXJhcHBsAAAAAAAAAAAAAAAALGlsc3QAAAAkqXRvbwAAABxkYXRhAAAAAQAAAABMYXZmNjMuMS4xMDEAAAAIZnJlZQAAAxZtZGF0AAACrgYF//+q3EXpvebZSLeWLNgg2SPu73gyNjQgLSBjb3JlIDE2NSByMzIyMiBiMzU2MDVhIC0gSC4yNjQvTVBFRy00IEFWQyBjb2RlYyAtIENvcHlsZWZ0IDIwMDMtMjAyNSAtIGh0dHA6Ly93d3cudmlkZW9sYW4ub3JnL3gyNjQuaHRtbCAtIG9wdGlvbnM6IGNhYmFjPTEgcmVmPTMgZGVibG9jaz0xOjA6MCBhbmFseXNlPTB4MzoweDExMyBtZT1oZXggc3VibWU9NyBwc3k9MSBwc3lfcmQ9MS4wMDowLjAwIG1peGVkX3JlZj0xIG1lX3JhbmdlPTE2IGNocm9tYV9tZT0xIHRyZWxsaXM9MSA4eDhkY3Q9MSBjcW09MCBkZWFkem9uZT0yMSwxMSBmYXN0X3Bza2lwPTEgY2hyb21hX3FwX29mZnNldD0tMiB0aHJlYWRzPTIgbG9va2FoZWFkX3RocmVhZHM9MSBzbGljZWRfdGhyZWFkcz0wIG5yPTAgZGVjaW1hdGU9MSBpbnRlcmxhY2VkPTAgYmx1cmF5X2NvbXBhdD0wIGNvbnN0cmFpbmVkX2ludHJhPTAgYmZyYW1lcz0zIGJfcHlyYW1pZD0yIGJfYWRhcHQ9MSBiX2JpYXM9MCBkaXJlY3Q9MSB3ZWlnaHRiPTEgb3Blbl9nb3A9MCB3ZWlnaHRwPTIga2V5aW50PTI1MCBrZXlpbnRfbWluPTI1IHNjZW5lY3V0PTQwIGludHJhX3JlZnJlc2g9MCByY19sb29rYWhlYWQ9NDAgcmM9Y3JmIG1idHJlZT0xIGNyZj0yMy4wIHFjb21wPTAuNjAgcXBtaW49MCBxcG1heD02OSBxcHN0ZXA9NCBpcF9yYXRpbz0xLjQwIGFxPTE6MS4wMACAAAAAJmWIhAAz//7fMvgU1oUOdEIzZHS8wlx2Nxa/gwKGIfA+t5CWP5CBAAAACkGaJGxCv/44jcAAAAAIQZ5CeIX/CbkAAAAIAZ5hdEK/DDgAAAAIAZ5jakK/DDk=",
  "base64",
);

interface BrowserResult {
  engine: "webkit" | "chromium";
  opened: boolean;
  inline?: { readyState: number; videoWidth: number };
  playback?: { readyState: number; videoWidth: number; currentTime: number; ended: boolean };
  requests: string[];
  screenshot?: string;
  note?: string;
}

async function launchBrowser(engine: "webkit" | "chromium"): Promise<Browser> {
  try {
    return await launchWebkit();
  } catch (error) {
    const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
    if (engine !== "chromium" || !existsSync(chrome)) throw error;
    const specifier = "playwright-core";
    const mod = await import(specifier) as { chromium: { launch(options: { headless: boolean; executablePath: string }): Promise<Browser> } };
    return mod.chromium.launch({ headless: true, executablePath: chrome });
  }
}

async function browserCheck(bridge: TestBridge, pane: string): Promise<BrowserResult> {
  const engine = process.env.NENU_E2E_BROWSER === "chromium" ? "chromium" : "webkit";
  let browser: Browser | null = null;
  try {
    browser = await launchBrowser(engine);
    const context = await browser.newContext(DESKTOP);
    const page = await context.newPage();
    const requests: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/file?")) requests.push(`${request.method()} ${request.url()}`);
    });
    await page.goto(`${bridge.url}/pane/${encodeURIComponent(pane)}`);
    const link = page.getByRole("button", { name: "out/clip.mp4", exact: true }).last();
    await link.waitFor({ timeout: 15_000 });
    await page.locator('figure video[aria-label="clip.mp4"]').waitFor({ timeout: 10_000 });
    const inline = await page.evaluate(async () => {
      const video = document.querySelector<HTMLVideoElement>('figure video[aria-label="clip.mp4"]');
      if (!video) throw new Error("chat did not render the inline video");
      if (video.readyState < HTMLMediaElement.HAVE_METADATA) {
        await new Promise<void>((resolve, reject) => {
          video.addEventListener("loadedmetadata", () => resolve(), { once: true });
          video.addEventListener("error", () => reject(new Error("inline video failed before metadata")), { once: true });
        });
      }
      return { readyState: video.readyState, videoWidth: video.videoWidth };
    }, null);
    if (inline.readyState < 1 || inline.videoWidth === 0) throw new Error(`inline video did not load: ${JSON.stringify(inline)}`);
    await link.click();
    const dialog = page.getByRole("dialog", { name: "clip.mp4" });
    await dialog.waitFor({ timeout: 10_000 });
    await dialog.getByLabel("clip.mp4", { exact: true }).waitFor({ timeout: 10_000 });
    const playback = await page.evaluate(async () => {
      const video = document.querySelector<HTMLVideoElement>('[role="dialog"] video[aria-label="clip.mp4"]');
      if (!video) throw new Error("viewer did not render the video element");
      if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
        await new Promise<void>((resolve, reject) => {
          video.addEventListener("loadeddata", () => resolve(), { once: true });
          video.addEventListener("error", () => reject(new Error("video failed before loadeddata")), { once: true });
        });
      }
      await video.play();
      await new Promise((resolve) => setTimeout(resolve, 300));
      return { readyState: video.readyState, videoWidth: video.videoWidth, currentTime: video.currentTime, ended: video.ended };
    }, null);
    if (playback.readyState < 2 || playback.videoWidth === 0 || (!playback.ended && playback.currentTime === 0)) {
      throw new Error(`video did not play: ${JSON.stringify(playback)}`);
    }
    const screenshot = join(process.env.NENU_E2E_EVIDENCE ?? "/tmp/nenu-pr172-evidence", "relative-files-viewer.png");
    await mkdir(join(screenshot, ".."), { recursive: true });
    await page.screenshot({ path: screenshot, animations: "disabled" });
    const opened = await dialog.getByLabel("clip.mp4", { exact: true }).count() === 1;
    await context.close();
    return { engine, opened, inline, playback, requests, screenshot };
  } catch (error) {
    return { engine, opened: false, requests: [], note: error instanceof Error ? error.message : String(error) };
  } finally {
    await browser?.close();
  }
}

async function run(): Promise<void> {
  const bridge = await startTestBridge({ port: Number(values.port), fake: true });
  try {
    const pane = bridge.herd!.idle;
    const repo = join(bridge.dir, "repo");
    const clipPath = join(repo, "out", "clip.mp4");
    const wavPath = join(repo, "out", "audio.wav");
    const pdfPath = join(repo, "out", "large.pdf");
    await mkdir(join(repo, "out"), { recursive: true });
    await writeFile(clipPath, CLIP);
    await writeFile(wavPath, "RIFF");
    await writeFile(pdfPath, "%PDF-1.7\n");
    await truncate(pdfPath, 20 * 1024 * 1024 + 1);
    await writeJournal(bridge.herd!.journals.get(pane)!, [
      ["user", `Work in the repository at ${repo}.`],
      ["assistant", "Done. The rendered video is [out/clip.mp4](out/clip.mp4), the audio is out/audio.wav, and the report is out/large.pdf."],
    ], bridge.now());

    const fileUrl = `${bridge.url}/api/pane/${encodeURIComponent(pane)}/file?path=${encodeURIComponent("out/clip.mp4")}`;
    const range = await fetch(fileUrl, { headers: { range: "bytes=0-127" } });
    const rangeBytes = Buffer.from(await range.arrayBuffer());
    const expectedRange = `bytes 0-127/${CLIP.length}`;
    if (range.status !== 206 || range.headers.get("content-range") !== expectedRange || rangeBytes.length !== 128 || !rangeBytes.equals(CLIP.subarray(0, 128))) {
      throw new Error(`range mismatch: status=${range.status} content-range=${range.headers.get("content-range")} bytes=${rangeBytes.length}`);
    }

    // The viewer's fallback for an unpreviewable named file: /file keeps the relative 404, inspect
    // returns the full path, and the real grant endpoint accepts that resolved path.
    const fallbacks = [];
    for (const [name, expected] of [["out/audio.wav", wavPath], ["out/large.pdf", pdfPath]] as const) {
      const file = await fetch(`${bridge.url}/api/pane/${encodeURIComponent(pane)}/file?path=${encodeURIComponent(name)}`);
      const inspect = await fetch(`${bridge.url}/api/pane/${encodeURIComponent(pane)}/files?inspect=${encodeURIComponent(name)}`);
      const metadata = await inspect.json() as Array<{ state: string; resolved?: string }>;
      const resolved = metadata[0]?.resolved;
      const grant = await fetch(`${bridge.url}/api/files/grant`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: bridge.url },
        body: JSON.stringify({ paneId: pane, path: resolved }),
      });
      if (file.status !== 404 || inspect.status !== 200 || metadata[0]?.state !== "preview" || resolved !== expected || grant.status !== 200) {
        throw new Error(`fallback mismatch for ${name}: file=${file.status} inspect=${inspect.status} metadata=${JSON.stringify(metadata)} grant=${grant.status}`);
      }
      fallbacks.push({ path: name, fileStatus: file.status, inspectStatus: inspect.status, metadata: metadata[0], grantStatus: grant.status });
    }

    const browser = values.browser ? await browserCheck(bridge, pane) : undefined;
    console.log(JSON.stringify({
      isolation: { bridge: bridge.url, pane, paneCwd: bridge.dir, repo, livePortUsed: false, unexpectedWrites: bridge.fake!.writes() },
      range: { status: range.status, contentRange: range.headers.get("content-range"), contentType: range.headers.get("content-type"), bytes: rangeBytes.length, path: "out/clip.mp4" },
      fallbacks,
      browser,
    }, null, 2));
    if (values.browser && (!browser?.opened || !browser.inline || !browser.playback)) process.exitCode = 1;
  } finally {
    await bridge.stop();
  }
}

await run();
