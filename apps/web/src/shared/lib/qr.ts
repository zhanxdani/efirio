import qrcode from "qrcode-generator";

/** QR matrix for a URL: true = dark module. Error correction M. */
export function qrMatrix(text: string): boolean[][] {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => qr.isDark(r, c)));
}

/** One SVG path for all dark modules (1 unit per module), so the QR stays small and crisp. */
export function qrPath(matrix: boolean[][]): string {
  let d = "";
  matrix.forEach((row, r) => {
    let c = 0;
    while (c < row.length) {
      if (!row[c]) { c++; continue; }
      let end = c;
      while (end < row.length && row[end]) end++;
      d += `M${c} ${r}h${end - c}v1h-${end - c}z`;
      c = end;
    }
  });
  return d;
}
