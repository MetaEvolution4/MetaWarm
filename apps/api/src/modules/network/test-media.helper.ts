import * as zlib from 'zlib';

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

/**
 * Generates a valid, lightweight 320x180 PNG image buffer using Node's built-in zlib.
 * Zero external network calls or binary dependencies.
 */
function buildSolidGradientPng(
  width: number,
  height: number,
  r1: number,
  g1: number,
  b1: number,
  r2: number,
  g2: number,
  b2: number,
): Buffer {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const rowSize = 1 + width * 3;
  const raw = Buffer.alloc(rowSize * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * rowSize;
    raw[rowStart] = 0; // filter type None
    const ty = y / Math.max(1, height - 1);
    for (let x = 0; x < width; x++) {
      const tx = x / Math.max(1, width - 1);
      const t = (tx + ty) / 2;
      const idx = rowStart + 1 + x * 3;
      // Draw a subtle centered white card rectangle for a crisp visual look
      const inBox = x > 40 && x < width - 40 && y > 35 && y < height - 35;
      if (inBox && (x < 46 || x > width - 46 || y < 41 || y > height - 41)) {
        raw[idx] = 255;
        raw[idx + 1] = 255;
        raw[idx + 2] = 255;
      } else {
        raw[idx] = Math.round(r1 + (r2 - r1) * t);
        raw[idx + 1] = Math.round(g1 + (g2 - g1) * t);
        raw[idx + 2] = Math.round(b1 + (b2 - b1) * t);
      }
    }
  }

  const compressed = zlib.deflateSync(raw);
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const TEST_IMAGE_THEMES = [
  {
    caption: '[Teste de Mídia MetaWarm] Comprovante visual de conectividade — cartão roxo.',
    colors: [124, 58, 237, 76, 29, 149] as const,
  },
  {
    caption: '[Teste de Mídia MetaWarm] Validação de entrega de imagem — status operacional.',
    colors: [16, 185, 129, 6, 95, 70] as const,
  },
  {
    caption: '[Teste de Mídia MetaWarm] Imagem técnica de conferência do catálogo comercial.',
    colors: [37, 99, 235, 30, 58, 138] as const,
  },
  {
    caption: '[Teste de Mídia MetaWarm] Banner de verificação multimídia na rede autorizada.',
    colors: [236, 72, 153, 124, 58, 237] as const,
  },
];

let cachedBuffers: Array<{ buffer: Buffer; caption: string }> | null = null;

export function pickRandomTestImage(): { buffer: Buffer; caption: string } {
  if (!cachedBuffers) {
    cachedBuffers = TEST_IMAGE_THEMES.map((t) => ({
      buffer: buildSolidGradientPng(
        320,
        180,
        t.colors[0],
        t.colors[1],
        t.colors[2],
        t.colors[3],
        t.colors[4],
        t.colors[5],
      ),
      caption: t.caption,
    }));
  }
  return cachedBuffers[Math.floor(Math.random() * cachedBuffers.length)];
}
