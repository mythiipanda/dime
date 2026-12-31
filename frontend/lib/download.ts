export function downloadBlob(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename.replace(/[\/\\:*?"<>|\u0000-\u001f]/g, "_");
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadText(filename: string, text: string, type: string) {
  downloadBlob(filename, new Blob([text], { type: type + ";charset=utf-8" }));
}

export function downloadPng(filename: string, canvas: HTMLCanvasElement) {
  canvas.toBlob(blob => {
    if (blob) downloadBlob(filename, blob);
  }, "image/png");
}
