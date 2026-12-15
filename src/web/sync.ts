import { SLUG } from "../brand.ts";
export type MediaSnapshot = { paused: boolean; time: number };

export type PresentMessage =
  | { type: "state"; index: number; step: number; steps: number; total: number; slideId: string }
  | { type: "cmd"; cmd: "next" | "prev" | "first" | "last" | "goto"; number?: number }
  | { type: "media"; media: MediaSnapshot[] }
  | { type: "hello" };

export function presentChannel(deckId: string) {
  const channel = new BroadcastChannel(`${SLUG}:${deckId}`);
  return {
    post: (message: PresentMessage) => channel.postMessage(message),
    listen: (handler: (message: PresentMessage) => void) => channel.addEventListener("message", (event) => handler(event.data as PresentMessage)),
  };
}

function loopDistance(video: HTMLVideoElement, target: number) {
  const gap = Math.abs(video.currentTime - target);
  return Number.isFinite(video.duration) ? Math.min(gap, video.duration - gap) : gap;
}

export function followMedia(root: ParentNode, media: MediaSnapshot[]) {
  const videos = [...root.querySelectorAll("video")];
  if (videos.length !== media.length) return;
  videos.forEach((video, i) => {
    const source = media[i];
    if (source.paused) {
      if (!video.paused) video.pause();
      return;
    }
    if (loopDistance(video, source.time) > 0.3) video.currentTime = source.time;
    if (video.paused) video.play().catch(() => {});
  });
}

export function mediaSnapshot(root: ParentNode): MediaSnapshot[] {
  return [...root.querySelectorAll("video")].map((video) => ({ paused: video.paused, time: video.currentTime }));
}
