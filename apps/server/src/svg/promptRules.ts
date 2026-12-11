import { ALLOWED_ATTRIBUTES, ALLOWED_ELEMENTS, ALLOWED_STYLE_PROPERTIES } from './sanitize';

/** Thai prompt lines describing what the SVG sanitizer accepts; shared by every SVG-generating prompt. */
export function svgRuleLines(): string[] {
  return [
    '## ข้อจำกัดของ SVG (ถ้าผิดจะถูกปฏิเสธและต้องวาดใหม่)',
    '- ทุกชิ้นเป็น SVG fragment (ไม่มี <svg> ครอบ ไม่มี <?xml ไม่มี DOCTYPE) ที่เป็น XML สมบูรณ์',
    `- ใช้เฉพาะ element: ${[...ALLOWED_ELEMENTS].join(', ')}`,
    `- ใช้เฉพาะ attribute: ${[...ALLOWED_ATTRIBUTES].join(', ')}`,
    `- style="" ใช้ได้เฉพาะ property: ${[...ALLOWED_STYLE_PROPERTIES].join(', ')} ค่าห้ามมีเครื่องหมายคำพูด`,
    '- ฟังก์ชัน CSS ที่ใช้ได้มีแค่ url(#id), rgb(), rgba(), hsl(), hsla() (transform ใช้ translate/rotate/scale/matrix/skewX/skewY ได้) ห้าม image-set(), path(), linear-gradient() ฯลฯ',
    '- mask และ clip-path ใช้ได้เฉพาะ none หรือ url(#id)',
    '- ห้ามมีคอมเมนต์ <!-- --> ห้าม CDATA และห้ามใช้ entity ชื่ออื่นนอกจาก &amp; &lt; &gt; &quot; &apos; และ &#123; แบบตัวเลข (รวมถึงห้ามพิมพ์ใหญ่ เช่น &AMP;)',
    '- url() ใช้ได้เฉพาะ url(#id) ที่อยู่ใน fragment เดียวกัน ห้าม script, style element, href, onXXX, javascript:',
  ];
}
