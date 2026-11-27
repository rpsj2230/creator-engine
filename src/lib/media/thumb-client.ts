// Makes a small JPEG copy of an image, or of one frame of a video, in the
// browser. The copy is what an AI model looks at to describe the file: it is
// tiny, so it is quick to send and within every provider's size limit, and it
// means a video needs no server-side tooling to be described.

const MAX_SIDE = 768;

function draw(source: CanvasImageSource, width: number, height: number): string {
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser cannot draw the preview.");
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.8);
}

function fromImage(url: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        resolve(draw(img, img.naturalWidth, img.naturalHeight));
      } catch (error) {
        reject(error);
      }
    };
    img.onerror = () => reject(new Error("The image could not be opened."));
    // A stored file may be served from the storage provider's own address.
    if (!url.startsWith("blob:")) img.crossOrigin = "anonymous";
    img.src = url;
  });
}

function fromVideo(url: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    if (!url.startsWith("blob:")) video.crossOrigin = "anonymous";
    const fail = () => reject(new Error("A frame of the video could not be read."));
    const timer = setTimeout(fail, 20_000);
    video.onloadedmetadata = () => {
      // A little way in: the very first frame is often black.
      video.currentTime = Math.min(Math.max(0.5, (video.duration || 2) * 0.15), 5);
    };
    video.onseeked = () => {
      clearTimeout(timer);
      try {
        resolve(draw(video, video.videoWidth, video.videoHeight));
      } catch (error) {
        reject(error);
      }
    };
    video.onerror = () => {
      clearTimeout(timer);
      fail();
    };
    video.src = url;
  });
}

// `source` is a file being uploaded, or the address of one already stored.
export async function makeThumb(source: File | string, kind: "image" | "video"): Promise<string> {
  const url = typeof source === "string" ? source : URL.createObjectURL(source);
  try {
    return kind === "video" ? await fromVideo(url) : await fromImage(url);
  } finally {
    if (typeof source !== "string") URL.revokeObjectURL(url);
  }
}
