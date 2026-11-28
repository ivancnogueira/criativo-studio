/**
 * Helpers para extração e normalização de imagens coladas via Ctrl+V no composer do chat.
 */

const CLIPBOARD_GENERIC_NAMES = new Set(["image.png", "image.jpg", "image.jpeg", "image.webp", "blob", ""]);

function inferImageExtension(mimeType: string): string {
  const normalized = (mimeType || "").toLowerCase();
  if (normalized.includes("jpeg") || normalized.includes("jpg")) return "jpg";
  if (normalized.includes("webp")) return "webp";
  if (normalized.includes("gif")) return "gif";
  return "png";
}

function normalizeClipboardImageFile(file: File, index: number, stamp: number): File {
  const mimeType = file.type || "image/png";
  const rawName = (file.name || "").trim();
  const isGeneric = CLIPBOARD_GENERIC_NAMES.has(rawName.toLowerCase());
  const finalName = isGeneric
    ? `imagem-colada-${stamp}-${index + 1}.${inferImageExtension(mimeType)}`
    : rawName;
  if (finalName === file.name && file.type) {
    return file;
  }
  return new File([file], finalName, { type: mimeType });
}

/**
 * Extrai apenas arquivos de imagem da área de transferência (`items` ou fallback `files`).
 */
export function extractClipboardImageFiles(
  clipboardData: Pick<DataTransfer, "items" | "files"> | null | undefined,
  now = Date.now(),
): File[] {
  const collected: File[] = [];
  const items = clipboardData?.items;
  if (items && items.length > 0) {
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (!item || item.kind !== "file" || !item.type.startsWith("image/")) continue;
      const file = item.getAsFile();
      if (file) collected.push(file);
    }
  }

  if (collected.length === 0 && clipboardData?.files && clipboardData.files.length > 0) {
    for (let i = 0; i < clipboardData.files.length; i += 1) {
      const file = clipboardData.files[i];
      if (file && file.type.startsWith("image/")) {
        collected.push(file);
      }
    }
  }

  return collected.map((file, idx) => normalizeClipboardImageFile(file, idx, now));
}
