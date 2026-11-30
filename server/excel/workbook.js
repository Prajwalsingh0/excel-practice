const ExcelJS = require('exceljs');
const JSZip = require('jszip');

// Load an uploaded workbook safely. We only parse it — never execute macros/VBA.
async function loadWorkbook(buffer) {
  const wb = new ExcelJS.Workbook();
  wb.xlsx.readOnly = false;
  await wb.xlsx.load(buffer);
  return wb;
}

function getCell(ws, addr) {
  if (!ws) return null;
  return ws.getCell(addr);
}

// Returns { value, formula, result, numFmt, font, fill, alignment, border }
function inspectCell(cell) {
  if (!cell) return null;
  const v = cell.value;
  let value = v, formula = null, result;
  if (v && typeof v === 'object') {
    if (v.formula !== undefined) {
      formula = String(v.formula).replace(/^=/, '');
      result = v.result;
      value = result !== undefined ? result : null;
    } else if (v.richText) {
      value = v.richText.map(r => r.text).join('');
    } else if (v.text !== undefined) {
      value = v.text;
    } else if (v instanceof Date) {
      value = v;
    }
  }
  return {
    value,
    formula,
    result,
    isFormula: formula !== null,
    numFmt: cell.numFmt || null,
    font: {
      bold: !!(cell.font && cell.font.bold),
      size: cell.font ? cell.font.size : null,
      color: cell.font && cell.font.color ? cell.font.color.argb : null,
      name: cell.font ? cell.font.name : null,
    },
    fill: cell.fill && cell.fill.fgColor ? cell.fill.fgColor.argb : null,
    fillType: cell.fill ? cell.fill.type : null,
    alignment: cell.alignment ? {
      horizontal: cell.alignment.horizontal || null,
      vertical: cell.alignment.vertical || null,
    } : null,
    border: cell.border ? {
      top: cell.border.top && cell.border.top.style,
      bottom: cell.border.bottom && cell.border.bottom.style,
      left: cell.border.left && cell.border.left.style,
      right: cell.border.right && cell.border.right.style,
    } : null,
  };
}

function sheetNames(wb) {
  return wb.worksheets.map(w => w.name);
}

function getSheet(wb, name) {
  if (!name) return wb.worksheets[0] || null;
  return wb.getWorksheet(name) || null;
}

// Get raw values for a range like "A1:C10" or "A:C"/"1:5" (column/row ranges limited support)
function rangeValues(ws, range) {
  const m = String(range).match(/^([A-Z]+\d+):([A-Z]+\d+)$/i);
  if (!m) return null;
  const out = [];
  const decode = (addr) => {
    const mm = addr.match(/([A-Z]+)(\d+)/i);
    let col = 0;
    for (const ch of mm[1].toUpperCase()) col = col * 26 + (ch.charCodeAt(0) - 64);
    return { row: parseInt(mm[2], 10), col };
  };
  const a = decode(m[1]), b = decode(m[2]);
  for (let r = Math.min(a.row, b.row); r <= Math.max(a.row, b.row); r++) {
    const rowArr = [];
    for (let c = Math.min(a.col, b.col); c <= Math.max(a.col, b.col); c++) {
      const cell = ws.getCell(r, c);
      const info = inspectCell(cell);
      rowArr.push(info ? info.value : null);
    }
    out.push(rowArr);
  }
  return out;
}

// ---- ZIP-based inspection (pivot tables, charts, conditional formatting parts) ----
async function getZip(buffer) {
  const JSZip = require('jszip');
  return JSZip.loadAsync(buffer);
}

async function listZipFiles(buffer, regex) {
  const zip = await getZip(buffer);
  const names = Object.keys(zip.files).filter(n => regex.test(n));
  const contents = {};
  for (const n of names) {
    contents[n] = await zip.file(n).async('string');
  }
  return contents;
}

function xmlTag(xml, tag) {
  const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'g');
  const out = [];
  let m;
  while ((m = re.exec(xml))) out.push(m[1]);
  return out;
}

function xmlAttr(xml, tag, attr) {
  const re = new RegExp(`<${tag}[^>]*\\b${attr}="([^"]*)"`, 'g');
  const out = [];
  let m;
  while ((m = re.exec(xml))) out.push(m[1]);
  return out;
}

// Extract text inside <t>...</t> of a shared string or inline str
function sharedStrings(zip) {
  return zip.file('xl/sharedStrings.xml')
    ? zip.file('xl/sharedStrings.xml').async('string').then(xml => {
      const items = xmlTag(xml, 'si').map(si =>
        (si.match(/<t[^>]*>([\s\S]*?)<\/t>/g) || []).map(t => t.replace(/<\/?t[^>]*>/g, '')).join('')
      );
      return items;
    })
    : Promise.resolve([]);
}

// Map a worksheet name to its XML part path inside the xlsx zip
async function sheetXmlPath(zip, sheetName) {
  const wbXml = await zip.file('xl/workbook.xml').async('string');
  const relsXml = await zip.file('xl/_rels/workbook.xml.rels').async('string');
  const sheetTags = [...wbXml.matchAll(/<sheet\b[^>]*>/g)].map(m => m[0]);
  const relMap = {};
  for (const m of relsXml.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = (m[0].match(/\bId="([^"]+)"/) || [])[1];
    const target = (m[0].match(/\bTarget="([^"]+)"/) || [])[1];
    if (id && target) relMap[id] = target;
  }
  for (const tag of sheetTags) {
    const name = (tag.match(/\bname="([^"]+)"/) || [])[1];
    const rid = (tag.match(/\br:id="([^"]+)"/) || [])[1];
    if (name === sheetName && rid && relMap[rid]) {
      const t = relMap[rid].replace(/^\//, '');
      return t.startsWith('xl/') ? t : `xl/${t}`;
    }
  }
  return null;
}

module.exports = {
  loadWorkbook, inspectCell, sheetNames, getSheet, rangeValues,
  getZip, listZipFiles, xmlTag, xmlAttr, sharedStrings, sheetXmlPath,
};
