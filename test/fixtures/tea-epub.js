// A two-chapter book on tea, built in memory as an EPUB zip (the same book as test/mn9-epub-margin.test.js). Made-up text only.
import { crc32, deflateRawSync } from "node:zlib";

function zip(files) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const { name, data, store } of files) {
    const raw = Buffer.from(data);
    const body = store ? raw : deflateRawSync(raw);
    const nameBuf = Buffer.from(name, "utf8");
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(0x800, 6);
    head.writeUInt16LE(store ? 0 : 8, 8);
    head.writeUInt32LE(crc32(raw), 14);
    head.writeUInt32LE(body.length, 18);
    head.writeUInt32LE(raw.length, 22);
    head.writeUInt16LE(nameBuf.length, 26);
    locals.push(head, nameBuf, body);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x800, 8);
    cd.writeUInt16LE(store ? 0 : 8, 10);
    cd.writeUInt32LE(crc32(raw), 16);
    cd.writeUInt32LE(body.length, 20);
    cd.writeUInt32LE(raw.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, nameBuf);
    offset += 30 + nameBuf.length + body.length;
  }
  const cdBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cdBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, cdBuf, end]));
}

const CH1 = `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Green Tea</h1>
<p>Green leaves are heated soon after picking so they keep their colour.</p>
<p>A second pot can be poured from the same leaves.</p>
<p>Water that is too hot turns the cup bitter.</p></body></html>`;
const CH2 = `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Black Tea</h1>
<p>Black leaves are left to darken before they are dried.</p>
<p>They take boiling water well.</p></body></html>`;
const OPF = `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>A Small Book of Tea</dc:title></metadata>
<manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="c2.xhtml" media-type="application/xhtml+xml"/></manifest>
<spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>`;
export const teaBook = () => zip([
  { name: "mimetype", data: "application/epub+zip", store: true },
  { name: "META-INF/container.xml", data: '<container><rootfiles><rootfile full-path="OEBPS/c.opf"/></rootfiles></container>' },
  { name: "OEBPS/c.opf", data: OPF },
  { name: "OEBPS/c1.xhtml", data: CH1 },
  { name: "OEBPS/c2.xhtml", data: CH2 },
]);

