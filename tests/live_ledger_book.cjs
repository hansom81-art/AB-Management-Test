// A made-up workbook in the shape Google exports: data descriptors after each file, shared strings, dates as numbers.
const zlib = require("node:zlib");
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const HEAD = ["", "no", "신청날짜", "신청부서", "신청자", "내선번호", "신청카테고리", "신청내용", "처리여부", "비고"];
const serial = date => Date.parse(date) / 86400000 + 25569;
const ask = (no, date, title, more = {}) => ["", no, serial(date), more.dept ?? "부서 가", more.who ?? "직원 A", 1000, more.kind ?? "수리", title, more.done ?? "       신청중", more.note ?? ""];
function zip(files) {
  const parts = [], list = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.isBuffer(text) ? text : zlib.deflateRawSync(Buffer.from(text)), title = Buffer.from(name), size = Buffer.isBuffer(text) ? 0 : Buffer.byteLength(text), crc = 0; // nobody checks it here
    const head = Buffer.alloc(30), tail = Buffer.alloc(16), entry = Buffer.alloc(46);
    head.writeUInt32LE(0x04034b50); head.writeUInt16LE(0x808, 6); head.writeUInt16LE(8, 8); head.writeUInt16LE(title.length, 26);
    tail.writeUInt32LE(0x08074b50); tail.writeUInt32LE(crc, 4); tail.writeUInt32LE(data.length, 8); tail.writeUInt32LE(size, 12);
    entry.writeUInt32LE(0x02014b50); entry.writeUInt16LE(0x808, 8); entry.writeUInt16LE(8, 10); entry.writeUInt32LE(data.length, 20); entry.writeUInt32LE(size, 24); entry.writeUInt16LE(title.length, 28); entry.writeUInt32LE(at, 42);
    parts.push(head, title, data, tail); list.push(entry, title);
    at += 30 + title.length + data.length + 16;
  }
  const directory = Buffer.concat(list), end = Buffer.alloc(22), n = Object.keys(files).length;
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(n, 8); end.writeUInt16LE(n, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, directory, end]);
}
/** tabs: [[name, rows]]. A tab whose rows are null gets bytes that cannot be unpacked. */
function workbook(tabs, { sparse = false } = {}) {
  const shared = [], letter = i => String.fromCharCode(65 + i);
  const cell = (v, ref) => (v === "" ? `<c r="${ref}" s="1"/>` : typeof v === "number" ? `<c r="${ref}"><v>${v.toFixed(1)}</v></c>` : `<c r="${ref}" s="2" t="s"><v>${shared.push(v) - 1}</v></c>`);
  const files = {};
  tabs.forEach(([, rows], n) => {
    files[`xl/worksheets/sheet${n + 1}.xml`] = rows === null ? Buffer.from("broken") : `<?xml version="1.0"?><worksheet><sheetData>${rows.map((r, y) => (r.length ? `<row r="${y + 1}" ht="21">${r.map((v, x) => cell(v, letter(x) + (y + 1))).join("")}</row>` : sparse ? "" : `<row r="${y + 1}"/>`)).join("")}</sheetData></worksheet>`;
  });
  // Half of each text is bold, as rich text is stored, with a reading aid that is not part of the words.
  files["xl/sharedStrings.xml"] = `<sst>${shared.map(s => { const cut = s.length >> 1; return `<si><r><rPr><b/></rPr><t>${esc(s.slice(0, cut))}</t></r><r><t xml:space="preserve">${esc(s.slice(cut))}</t></r><rPh sb="0" eb="1"><t>읽기</t></rPh></si>`; }).join("")}</sst>`;
  files["xl/workbook.xml"] = `<workbook><sheets>${tabs.map(([name], n) => `<sheet state="visible" name="${esc(name)}" sheetId="${n + 1}" r:id="rId${n + 5}"/>`).join("")}</sheets></workbook>`;
  files["xl/_rels/workbook.xml.rels"] = `<Relationships>${tabs.map((t, n) => `<Relationship Id="rId${n + 5}" Type="worksheet" Target="worksheets/sheet${n + 1}.xml"/>`).join("")}</Relationships>`;
  return zip(files);
}
/** A month's tab: some lines above the header, then the requests. */
const month = (...rows) => [[], ["", "작성 안내"], [], [...HEAD], ...rows];
module.exports = { workbook, month, ask, HEAD };
