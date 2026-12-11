// Turning an uploaded drawing into an image the AI service accepts.
//
// Groq takes images (not PDFs) up to about 4 MB as base64. So: a PDF's first page
// is rendered to a canvas with pdf.js, and any image is scaled so its longest side
// is at most MAX_SIDE pixels and saved as JPEG. Drawing text stays readable at
// that size, and the result is typically well under 1 MB.

// pdf.js is large; it is loaded only when someone actually picks a PDF, so the app
// opens fast on a phone.
async function loadPdfJs() {
  const pdfjs = await import("pdfjs-dist");
  const { default: workerUrl } = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  return pdfjs;
}

const MAX_SIDE = 2000;
const JPEG_QUALITY = 0.88;

function canvasToJpeg(canvas: HTMLCanvasElement): string {
  return canvas.toDataURL("image/jpeg", JPEG_QUALITY);
}

function scaledCanvas(width: number, height: number): { canvas: HTMLCanvasElement; scale: number } {
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  return { canvas, scale };
}

async function pdfFirstPage(file: File): Promise<string> {
  const pdfjs = await loadPdfJs();
  const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
  try {
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    // Render at up to MAX_SIDE on the long side.
    const scale = MAX_SIDE / Math.max(base.width, base.height);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("this browser cannot draw the PDF");
    ctx.fillStyle = "#ffffff"; // PDFs are often transparent; JPEG needs a background
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    return canvasToJpeg(canvas);
  } finally {
    void doc.destroy();
  }
}

async function shrinkImage(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("that file is not an image this browser can open"));
      el.src = url;
    });
    const { canvas } = scaledCanvas(img.naturalWidth, img.naturalHeight);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("this browser cannot resize the image");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvasToJpeg(canvas);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** A data: URL (JPEG) for a drawing file, or a sentence saying why not. */
export async function drawingToImage(file: File): Promise<string> {
  const name = file.name.toLowerCase();
  if (/\.(step|stp|iges|igs|stl|sldprt|x_t)$/.test(name)) {
    throw new Error(
      "3D model files are not supported yet — export the 2D drawing as a PDF or image and upload that",
    );
  }
  if (/\.(dxf|dwg)$/.test(name)) {
    throw new Error("DXF/DWG files are not supported yet — export the drawing as a PDF or image");
  }
  if (file.type === "application/pdf" || name.endsWith(".pdf")) return pdfFirstPage(file);
  if (file.type.startsWith("image/")) return shrinkImage(file);
  throw new Error("upload a PDF or an image (PNG, JPG) of the drawing");
}
