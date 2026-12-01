import { useMemo } from 'react';
import qrcode from 'qrcode-generator';

/** Crisp SVG QR code (works offline, no external service). */
export function Qr({ text, size = 220, label }: { text: string; size?: number; label?: string }) {
  const svg = useMemo(() => {
    const q = qrcode(0, 'M');
    q.addData(text);
    q.make();
    return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  }, [text]);
  return (
    <div
      className="qr"
      role="img"
      aria-label={label ?? 'QR code'}
      style={{ width: size, height: size }}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
