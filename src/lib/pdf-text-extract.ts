import { inflateSync } from "zlib";

function decodePdfLiteralString(raw: string): string {
  return raw
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\r")
    .replace(/\\t/g, "\t")
    .replace(/\\b/g, "\b")
    .replace(/\\f/g, "\f")
    .replace(/\\\(/g, "(")
    .replace(/\\\)/g, ")")
    .replace(/\\\\/g, "\\")
    .replace(/\\([0-7]{1,3})/g, (_, oct: string) =>
      String.fromCharCode(parseInt(oct, 8))
    );
}

function decodeHexString(hex: string): string {
  const clean = hex.replace(/\s+/g, "");
  if (clean.length < 2) return "";
  if (clean.startsWith("FEFF") || clean.startsWith("feff")) {
    let out = "";
    for (let i = 4; i + 3 < clean.length; i += 4) {
      const code = parseInt(clean.slice(i, i + 4), 16);
      if (!Number.isNaN(code) && code >= 32) out += String.fromCharCode(code);
    }
    return out;
  }
  let out = "";
  for (let i = 0; i + 1 < clean.length; i += 2) {
    const code = parseInt(clean.slice(i, i + 2), 16);
    if (!Number.isNaN(code) && code >= 32 && code <= 126) {
      out += String.fromCharCode(code);
    }
  }
  return out;
}

function extractTextFromContentStream(streamText: string): string {
  const chunks: string[] = [];
  const btBlocks = streamText.match(/BT[\s\S]*?ET/g) ?? [streamText];

  for (const block of btBlocks) {
    const tjRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*(?:Tj|'|")/g;
    let m: RegExpExecArray | null;
    while ((m = tjRegex.exec(block)) !== null) {
      if (m[1]) chunks.push(decodePdfLiteralString(m[1]));
    }

    const hexTjRegex = /<([0-9A-Fa-f\s]+)>\s*(?:Tj|'|")/g;
    while ((m = hexTjRegex.exec(block)) !== null) {
      if (m[1]) chunks.push(decodeHexString(m[1]));
    }

    const arrayTjRegex = /\[([\s\S]*?)\]\s*TJ/g;
    while ((m = arrayTjRegex.exec(block)) !== null) {
      const inner = m[1] ?? "";
      const parts: string[] = [];
      const itemRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)|<([0-9A-Fa-f\s]+)>/g;
      let im: RegExpExecArray | null;
      while ((im = itemRegex.exec(inner)) !== null) {
        if (im[1]) parts.push(decodePdfLiteralString(im[1]));
        else if (im[2]) parts.push(decodeHexString(im[2]));
      }
      if (parts.length > 0) chunks.push(parts.join(""));
    }
  }

  return chunks.join(" ");
}

export function extractTextFromPdfBuffer(
  buffer: Buffer,
  maxChars = 14000
): string {
  try {
    const latin = buffer.toString("latin1");
    const collected: string[] = [];
    let cursor = 0;

    while (cursor < latin.length) {
      const streamIdx = latin.indexOf("stream", cursor);
      if (streamIdx === -1) break;

      let dataStart = streamIdx + 6;
      if (latin[dataStart] === "\r" && latin[dataStart + 1] === "\n") {
        dataStart += 2;
      } else if (latin[dataStart] === "\n" || latin[dataStart] === "\r") {
        dataStart += 1;
      } else {
        cursor = dataStart;
        continue;
      }

      const endIdx = latin.indexOf("endstream", dataStart);
      if (endIdx === -1) break;

      let dataEnd = endIdx;
      if (latin[dataEnd - 1] === "\n") dataEnd -= 1;
      if (latin[dataEnd - 1] === "\r") dataEnd -= 1;

      if (dataEnd > dataStart && dataEnd - dataStart < 8 * 1024 * 1024) {
        const slice = buffer.subarray(dataStart, dataEnd);
        let decodedText = "";
        try {
          const inflated = inflateSync(slice);
          decodedText = inflated.toString("latin1");
        } catch {
          decodedText = slice.toString("latin1");
        }

        if (decodedText.includes("Tj") || decodedText.includes("TJ")) {
          const text = extractTextFromContentStream(decodedText);
          if (text.trim()) {
            collected.push(text);
          }
        }
      }

      if (collected.join(" ").length >= maxChars) break;
      cursor = endIdx + 9;
    }

    const cleaned = collected
      .join("\n")
      .replace(/[^\x09\x0A\x0D\x20-\x7E\u0980-\u09FF]+/g, " ")
      .replace(/[ \t]{2,}/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();

    return cleaned.slice(0, maxChars);
  } catch {
    return "";
  }
}