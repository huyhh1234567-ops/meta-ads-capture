// Synthetic FAKE Google Ads report fixtures (no real customer data).
// Matches real Google Ads XLSX structure: row 1 report title, row 2 date range,
// row 3 column headers, "--" empty cells, string IDs.

const CAMPAIGN_REPORT_ROWS = [
  ['Campaign report'],
  ['Dec 1, 2026 - Dec 17, 2026'],
  ['Campaign', 'Campaign ID', 'Campaign type', 'Campaign status'],
  ['Fake Brand Search', '99000000001', 'Search', 'Enabled'],
  ['Fake Paused Search', '99000000002', 'Search', 'Paused'],
  ['Fake Removed Search', '99000000003', 'Search', 'Removed'],
  ['Fake Video Awareness', '99000000004', 'In-stream video', 'Enabled'],
  ['Fake DemandGen Launch', '99000000005', 'Demand Gen', 'Enabled'],
  ['Fake PMax Shop', '99000000006', 'Performance Max', 'Enabled'],
  ['Fake Mystery Campaign', '99000000007', 'Local Services Mystery', 'Enabled'],
  ['Total: Campaigns', '--', '--', '--']
];

const ADGROUP_REPORT_ROWS = [
  ['Ad group report'],
  ['Dec 1, 2026 - Dec 17, 2026'],
  ['Ad group', 'Ad group ID', 'Ad group status', 'Campaign', 'Campaign ID'],
  ['Core Keywords', '180000000001', 'Enabled', 'Fake Brand Search', '99000000001'],
  ['Paused Keywords', '180000000002', 'Paused', 'Fake Brand Search', '99000000001'],
  ['Removed Keywords', '180000000003', 'Removed', 'Fake Brand Search', '99000000001'],
  ['Enabled Under Paused Camp', '180000000004', 'Enabled', 'Fake Paused Search', '99000000002'],
  ['Enabled Under Removed Camp', '180000000005', 'Enabled', 'Fake Removed Search', '99000000003'],
  ['Video TrueView Group', '180000000006', 'Enabled', 'Fake Video Awareness', '99000000004'],
  ['DG Audience Group', '180000000007', 'Enabled', 'Fake DemandGen Launch', '99000000005'],
  ['Orphan Ad Group', '180000000099', 'Enabled', 'Fake Orphan Campaign', '99000000099'],
  ['Total: Ad groups', '--', '--', '--', '--']
];

const AD_REPORT_ROWS = [
  ['Ad report'],
  ['Dec 1, 2026 - Dec 17, 2026'],
  ['Ad ID', 'Ad type', 'Ad status', 'Status', 'Ad group', 'Ad group ID', 'Campaign', 'Campaign ID', 'Campaign type', 'Final URL', 'Ad name', 'Video', 'Headline 1'],
  // Deliberately unsorted long >53-bit Ad IDs to verify string preservation & numeric sorting.
  ['900719925474099303', 'Responsive search ad', 'Enabled', 'Eligible', 'Core Keywords', '180000000001', 'Fake Brand Search', '99000000001', 'Search', 'https://www.example.test/promo/offer?utm_source=google&gclid=123', '--', '--', 'Fake Promo Headline B'],
  ['900719925474099301', 'Responsive search ad', 'Enabled', 'Eligible', 'Core Keywords', '180000000001', 'Fake Brand Search', '99000000001', 'Search', 'https://example.test/brand/', '--', '--', 'Fake Promo Headline A'],
  ['900719925474099302', 'Responsive search ad', 'Paused', 'Paused', 'Core Keywords', '180000000001', 'Fake Brand Search', '99000000001', 'Search', 'https://example.test/paused', '--', '--', 'Fake Paused Headline'],
  ['900719925474099300', 'Responsive search ad', 'Removed', 'Removed', 'Core Keywords', '180000000001', 'Fake Brand Search', '99000000001', 'Search', '--', '--', '--', 'Removed Ad'],
  ['700000000000000001', 'Responsive search ad', 'Enabled', 'Ad group paused', 'Paused Keywords', '180000000002', 'Fake Brand Search', '99000000001', 'Search', 'https://example.test/under-paused-ag', '--', '--', 'Under Paused AG'],
  ['700000000000000002', 'Responsive search ad', 'Enabled', 'Campaign paused', 'Enabled Under Paused Camp', '180000000004', 'Fake Paused Search', '99000000002', 'Search', 'https://example.test/under-paused-camp', '--', '--', 'Under Paused Camp'],
  ['700000000000000003', 'Responsive search ad', 'Enabled', 'Campaign removed', 'Enabled Under Removed Camp', '180000000005', 'Fake Removed Search', '99000000003', 'Search', 'https://example.test/under-removed-camp', '--', '--', 'Under Removed Camp'],
  ['700000000000000010', 'Skippable in-stream ad', 'Enabled', 'Eligible', 'Video TrueView Group', '180000000006', 'Fake Video Awareness', '99000000004', 'In-stream video', 'https://example.test/video', 'Video Cut 15s', 'https://www.youtube.com/watch?v=fakeVideoId', '--'],
  ['700000000000000020', 'Demand Gen ad', 'Enabled', 'Eligible', 'DG Audience Group', '180000000007', 'Fake DemandGen Launch', '99000000005', 'Demand Gen', 'https://example.test/dg', 'DG Hero Banner', '--', 'DG Headline'],
  ['700000000000000099', 'Responsive search ad', 'Enabled', 'Eligible', 'Missing Ad Group', '180000000888', 'Fake Brand Search', '99000000001', 'Search', 'https://example.test/orphan-ad', '--', '--', 'Orphan Ad'],
  ['Total: Ads', '--', '--', '--', '--', '--', '--', '--', '--', '--', '--', '--', '--']
];

const META_EXPORT_ROWS = [
  ['Campaign ID', 'Campaign Name', 'Ad Set ID', 'Ad Set Name', 'Ad ID', 'Ad Name'],
  ['111111111111111', 'Meta Summer Campaign', '222222222222222', 'Meta Ad Set 1', '333333333333333', 'Meta Ad 1']
];

function escapeXml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;'
  })[ch]);
}

function colLetters(index) {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildStoreZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const { name, content } of entries) {
    const nameBytes = Buffer.from(name, 'utf8');
    const dataBytes = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const crc = crc32(dataBytes);

    const local = Buffer.alloc(30 + nameBytes.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8); // store (uncompressed)
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(dataBytes.length, 18);
    local.writeUInt32LE(dataBytes.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    nameBytes.copy(local, 30);
    localParts.push(local, dataBytes);

    const central = Buffer.alloc(46 + nameBytes.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(dataBytes.length, 20);
    central.writeUInt32LE(dataBytes.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBytes.copy(central, 46);
    centralParts.push(central);

    offset += local.length + dataBytes.length;
  }

  const centralSize = centralParts.reduce((sum, b) => sum + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  const combined = Buffer.concat([...localParts, ...centralParts, eocd]);
  return combined.buffer.slice(combined.byteOffset, combined.byteOffset + combined.byteLength);
}

function buildFakeXlsxBuffer(rows, sheetName = 'Sheet0') {
  const shared = [];
  const sharedIdx = new Map();
  const intern = (text) => {
    const str = String(text ?? '');
    if (!sharedIdx.has(str)) {
      sharedIdx.set(str, shared.length);
      shared.push(str);
    }
    return sharedIdx.get(str);
  };

  const rowXml = rows.map((row, rIdx) => {
    const cellsXml = row.map((val, cIdx) => {
      const ref = `${colLetters(cIdx)}${rIdx + 1}`;
      const si = intern(val);
      return `<c r="${ref}" t="s"><v>${si}</v></c>`;
    }).join('');
    return `<row r="${rIdx + 1}">${cellsXml}</row>`;
  }).join('');

  const sharedStringsXml = `<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${shared.length}" uniqueCount="${shared.length}">${shared.map((s) => `<si><t>${escapeXml(s)}</t></si>`).join('')}</sst>`;
  const sheetXml = `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowXml}</sheetData></worksheet>`;
  const workbookXml = `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${escapeXml(sheetName)}" sheetId="1" r:id="rId1"/></sheets></workbook>`;
  const relsXml = `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`;

  return buildStoreZip([
    { name: 'xl/sharedStrings.xml', content: sharedStringsXml },
    { name: 'xl/workbook.xml', content: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', content: relsXml },
    { name: 'xl/worksheets/sheet1.xml', content: sheetXml }
  ]);
}

module.exports = {
  CAMPAIGN_REPORT_ROWS,
  ADGROUP_REPORT_ROWS,
  AD_REPORT_ROWS,
  META_EXPORT_ROWS,
  buildFakeXlsxBuffer
};
