const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const source = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const GoogleAdsReport = require(path.join(root, 'google-report.js'));
const {
  CAMPAIGN_REPORT_ROWS,
  ADGROUP_REPORT_ROWS,
  AD_REPORT_ROWS,
  META_EXPORT_ROWS,
  buildFakeXlsxBuffer
} = require('./google-fixtures.js');

// Minimal XML parser for Node to test xlsx-parser.js end-to-end on generated XLSX buffers.
class MiniXmlElement {
  constructor(tag, attrs = {}, parent = null) {
    this.tagName = tag;
    this.attrs = attrs;
    this.parent = parent;
    this.children = [];
    this.textParts = [];
  }
  get textContent() {
    return this.textParts.join('') + this.children.map((c) => c.textContent).join('');
  }
  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
  }
  getAttributeNS(_ns, local) {
    return this.getAttribute(`r:${local}`) || this.getAttribute(local);
  }
  querySelector() { return null; }
  getElementsByTagName(tag) {
    const out = [];
    const walk = (node) => {
      for (const child of node.children) {
        if (child.tagName === tag || child.tagName.endsWith(`:${tag}`)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
}

class MiniDOMParser {
  parseFromString(xmlText) {
    const unescape = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
    const rootNode = new MiniXmlElement('#document');
    const stack = [rootNode];
    const tokenRe = /<\?[\s\S]*?\?>|<\/([A-Za-z_][\w:.-]*)\s*>|<([A-Za-z_][\w:.-]*)((?:\s+[^<>]*?)?)(\/?)>|([^<]+)/g;
    let match;
    while ((match = tokenRe.exec(xmlText))) {
      if (match[1]) {
        stack.pop();
      } else if (match[2]) {
        const attrs = {};
        const attrRe = /([A-Za-z_:][\w:.-]*)\s*=\s*"([^"]*)"/g;
        let am;
        while ((am = attrRe.exec(match[3] || ''))) attrs[am[1]] = unescape(am[2]);
        const el = new MiniXmlElement(match[2], attrs, stack[stack.length - 1]);
        stack[stack.length - 1].children.push(el);
        if (!match[4]) stack.push(el);
      } else if (match[5]) {
        stack[stack.length - 1].textParts.push(unescape(match[5]));
      }
    }
    return rootNode;
  }
}

// Minimal DOM harness for fake Google Ads HTML fixtures.
function matchesSimpleSelector(el, simple) {
  if (!el || !simple) return false;
  let rest = simple.trim();
  if (rest === '*') return true;

  // Tag prefix (optional)
  const tagMatch = rest.match(/^[a-zA-Z][a-zA-Z0-9-]*/);
  if (tagMatch) {
    if (el.tagName.toLowerCase() !== tagMatch[0].toLowerCase()) return false;
    rest = rest.slice(tagMatch[0].length);
  }

  // Attributes [attr], [attr="val"], [attr^="val"], [attr*="val" i]
  const attrRe = /\[([^\]]+)\]/g;
  let am;
  while ((am = attrRe.exec(rest))) {
    const expr = am[1].trim();
    const m = expr.match(/^([a-zA-Z0-9_-]+)\s*(?:(\^=|\*=|=)\s*"([^"]*)"(?:\s+(i))?)?$/);
    if (!m) return false;
    const [, attrName, op, expected, ci] = m;
    const actual = el.getAttribute(attrName);
    if (actual === null || actual === undefined) return false;
    if (op) {
      const a = ci ? actual.toLowerCase() : actual;
      const b = ci ? expected.toLowerCase() : expected;
      if (op === '=' && a !== b) return false;
      if (op === '^=' && !a.startsWith(b)) return false;
      if (op === '*=' && !a.includes(b)) return false;
    }
  }
  const withoutAttrs = rest.replace(/\[[^\]]+\]/g, '');

  // Classes .foo.bar
  const classMatches = withoutAttrs.match(/\.[a-zA-Z0-9_-]+/g) || [];
  for (const cls of classMatches) {
    if (!el.classes.includes(cls.slice(1))) return false;
  }
  return true;
}

function matchesComplexSelector(el, selector) {
  return selector.split(',').some((part) => {
    const tokens = [];
    let current = '';
    let inBracket = false;
    for (let i = 0; i < part.length; i++) {
      const ch = part[i];
      if (ch === '[') inBracket = true;
      else if (ch === ']') inBracket = false;
      if (!inBracket && ch === '>') {
        if (current.trim()) tokens.push(current.trim());
        tokens.push('>');
        current = '';
      } else if (!inBracket && /\s/.test(ch)) {
        if (current.trim()) { tokens.push(current.trim()); current = ''; }
      } else {
        current += ch;
      }
    }
    if (current.trim()) tokens.push(current.trim());
    if (!tokens.length) return false;

    const matchFrom = (node, idx) => {
      if (!node || !matchesSimpleSelector(node, tokens[idx])) return false;
      if (idx === 0) return true;
      if (tokens[idx - 1] === '>') {
        return matchFrom(node.parentElement, idx - 2);
      }
      for (let p = node.parentElement; p; p = p.parentElement) {
        if (matchFrom(p, idx - 1)) return true;
      }
      return false;
    };
    return matchFrom(el, tokens.length - 1);
  });
}

class FakeEl {
  constructor(tagName, { attrs = {}, classes = [], text = '', visible = true, onClick = null, scrollHeight = 400, clientHeight = 400 } = {}) {
    this.tagName = tagName.toUpperCase();
    this.attrs = { ...attrs };
    this.classes = [...classes];
    if (attrs.class) this.classes.push(...String(attrs.class).split(/\s+/).filter(Boolean));
    this._text = text;
    this._visible = visible;
    this._onClick = onClick;
    this.children = [];
    this.parentElement = null;
    this.isConnected = true;
    this.value = '';
    this.scrollTop = 0;
    this.scrollHeight = scrollHeight;
    this.clientHeight = clientHeight;
    this.clickedCount = 0;
  }
  append(...nodes) {
    for (const node of nodes) {
      node.parentElement = this;
      node.isConnected = this.isConnected;
      this.children.push(node);
    }
    return this;
  }
  remove() {
    if (!this.parentElement) return;
    const idx = this.parentElement.children.indexOf(this);
    if (idx >= 0) this.parentElement.children.splice(idx, 1);
    this.parentElement = null;
    this.isConnected = false;
  }
  get textContent() {
    if (this.children.length) {
      return [this._text, ...this.children.map((c) => c.textContent)].filter(Boolean).join('\n');
    }
    return this._text;
  }
  set textContent(v) { this._text = String(v ?? ''); }
  get innerText() { return this.textContent; }
  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
  }
  matches(selector) { return matchesComplexSelector(this, selector); }
  closest(selector) {
    for (let node = this; node; node = node.parentElement) {
      if (node.matches(selector)) return node;
    }
    return null;
  }
  contains(target) {
    for (let node = target; node; node = node.parentElement) {
      if (node === this) return true;
    }
    return false;
  }
  querySelectorAll(selector) {
    const out = [];
    const walk = (node) => {
      for (const child of node.children) {
        if (child.matches(selector)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  getBoundingClientRect() {
    const hiddenAncestor = (() => {
      for (let n = this; n; n = n.parentElement) if (!n._visible) return true;
      return false;
    })();
    if (hiddenAncestor) return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
    return { left: 10, top: 10, right: 410, bottom: 410, width: 400, height: 400 };
  }
  focus() {}
  dispatchEvent() {}
  click() {
    this.clickedCount += 1;
    if (this._onClick) this._onClick(this);
  }
}

async function runGoogleReportTests() {
  // 1. Real XLSX generation -> xlsx-parser.js -> google-report.js round-trip
  const xlsxCtx = {
    TextDecoder,
    DOMParser: MiniDOMParser,
    Uint8Array,
    DataView,
    Map,
    Array,
    Blob,
    Response,
    DecompressionStream: globalThis.DecompressionStream,
    globalThis: {}
  };
  xlsxCtx.globalThis = xlsxCtx;
  vm.runInNewContext(source('xlsx-parser.js'), xlsxCtx);
  const campaignXlsxBuf = buildFakeXlsxBuffer(CAMPAIGN_REPORT_ROWS, 'Sheet0');
  const adXlsxBuf = buildFakeXlsxBuffer(AD_REPORT_ROWS, 'Sheet0');
  const parsedCampaignSheets = await xlsxCtx.MetaAdsXlsx.parse({ arrayBuffer: async () => campaignXlsxBuf });
  const parsedAdSheets = await xlsxCtx.MetaAdsXlsx.parse({ arrayBuffer: async () => adXlsxBuf });
  assert.equal(parsedCampaignSheets[0].name, 'Sheet0');
  assert.equal(parsedCampaignSheets[0].rows[2][1], 'Campaign ID');
  assert.equal(parsedAdSheets[0].rows[3][0], '900719925474099303', 'XLSX round-trip preserves >53-bit string IDs');
  const fromXlsx = GoogleAdsReport.parseGoogleReports([
    { name: 'random_name_1.xlsx', rows: parsedCampaignSheets[0].rows },
    { name: 'random_name_2.xlsx', rows: parsedAdSheets[0].rows }
  ]);
  assert.equal(fromXlsx.reportTypes[0], 'campaign');
  assert.equal(fromXlsx.reportTypes[1], 'ad');

  // 2. File type detection by headers (not filename), header within first 10 rows
  assert.equal(GoogleAdsReport.detectGoogleReportType(CAMPAIGN_REPORT_ROWS).reportType, 'campaign');
  assert.equal(GoogleAdsReport.detectGoogleReportType(ADGROUP_REPORT_ROWS).reportType, 'adgroup');
  assert.equal(GoogleAdsReport.detectGoogleReportType(AD_REPORT_ROWS).reportType, 'ad');
  const lateHeaderRows = [
    ['Note 1'], ['Note 2'], ['Note 3'], ['Note 4'], ['Note 5'], ['Note 6'], ['Note 7'],
    ['Campaign', 'Campaign ID', 'Campaign type', 'Campaign status'],
    ['Late Header SEM', '9911223344', 'Search', 'Enabled']
  ];
  assert.equal(GoogleAdsReport.detectGoogleReportType(lateHeaderRows).headerIndex, 7);

  // Cross-platform detection
  assert.throws(() => GoogleAdsReport.parseGoogleReports([{ name: 'meta.csv', rows: META_EXPORT_ROWS }]), /file export Meta Ads/i);
  assert.equal(GoogleAdsReport.detectReportPlatform(CAMPAIGN_REPORT_ROWS), 'google');
  assert.equal(GoogleAdsReport.detectReportPlatform(ADGROUP_REPORT_ROWS), 'google');
  assert.equal(GoogleAdsReport.detectReportPlatform(AD_REPORT_ROWS), 'google');
  assert.equal(GoogleAdsReport.detectReportPlatform(META_EXPORT_ROWS), 'meta');

  // 3. Campaign type classification exact table + unknown value kept verbatim
  assert.deepEqual(GoogleAdsReport.classifyCampaignType('Search'), { type: 'SEM', rawType: 'Search' });
  assert.deepEqual(GoogleAdsReport.classifyCampaignType('  search  '), { type: 'SEM', rawType: 'search' });
  assert.deepEqual(GoogleAdsReport.classifyCampaignType('In-stream video'), { type: 'Video', rawType: 'In-stream video' });
  assert.deepEqual(GoogleAdsReport.classifyCampaignType('Video'), { type: 'Video', rawType: 'Video' });
  assert.deepEqual(GoogleAdsReport.classifyCampaignType('Custom Video Reach'), { type: 'Video', rawType: 'Custom Video Reach' });
  assert.deepEqual(GoogleAdsReport.classifyCampaignType('Demand Gen'), { type: 'Demand Gen', rawType: 'Demand Gen' });
  assert.deepEqual(GoogleAdsReport.classifyCampaignType('Demand Gen Video'), { type: 'Khác', rawType: 'Demand Gen Video' });
  assert.deepEqual(GoogleAdsReport.classifyCampaignType('Discovery'), { type: 'Demand Gen', rawType: 'Discovery' });
  assert.deepEqual(GoogleAdsReport.classifyCampaignType('Display'), { type: 'Display', rawType: 'Display' });
  assert.deepEqual(GoogleAdsReport.classifyCampaignType('Performance Max'), { type: 'PMax', rawType: 'Performance Max' });
  assert.deepEqual(GoogleAdsReport.classifyCampaignType('Shopping'), { type: 'Khác', rawType: 'Shopping' });
  assert.deepEqual(GoogleAdsReport.classifyCampaignType('App'), { type: 'Khác', rawType: 'App' });
  assert.deepEqual(GoogleAdsReport.classifyCampaignType('Smart'), { type: 'Khác', rawType: 'Smart' });
  assert.deepEqual(GoogleAdsReport.classifyCampaignType('Local Services Mystery'), { type: 'Khác', rawType: 'Local Services Mystery' });
  assert.deepEqual(GoogleAdsReport.classifyCampaignType('--'), { type: 'Khác', rawType: '' });

  // 4. Audit fix: strict status filtering with enabledOnly=true
  // Values like "Eligible" / "Eligible (Limited)" from generic Status must NOT count as enabled.
  const genericStatusAdRows = [
    ['Ad report'],
    ['Dec 1, 2026 - Dec 17, 2026'],
    ['Ad ID', 'Status', 'Ad group', 'Ad group ID', 'Campaign', 'Campaign ID', 'Campaign type'],
    ['5001', 'Eligible', 'Group A', '4001', 'Camp A', '3001', 'Search'],
    ['5002', 'Eligible (Limited)', 'Group A', '4001', 'Camp A', '3001', 'Search'],
    ['5003', 'Enabled', 'Group A', '4001', 'Camp A', '3001', 'Search'],
    ['5004', 'Paused', 'Group A', '4001', 'Camp A', '3001', 'Search'],
    ['5005', 'Removed', 'Group A', '4001', 'Camp A', '3001', 'Search']
  ];
  const parsedGenericStatus = GoogleAdsReport.parseGoogleReports([genericStatusAdRows]);
  const genericEnabledJobs = GoogleAdsReport.buildGoogleJobs(parsedGenericStatus.tree, {
    types: ['SEM'],
    levels: { campaign: false, adgroup: false, ad: true, preview: false },
    enabledOnly: true
  });
  assert.deepEqual(
    genericEnabledJobs.jobs.map((j) => j.adId),
    ['5003'],
    'Generic Status column: only literal "Enabled" passes enabledOnly; "Eligible" / "Eligible (Limited)" must NOT pass'
  );

  // Present Ad status column with "--" (empty) + Status "Eligible" must NOT pass enabledOnly!
  const blankDedicatedStatusRows = [
    ['Ad report'],
    ['Dec 1, 2026 - Dec 17, 2026'],
    ['Ad ID', 'Ad status', 'Status', 'Ad group', 'Ad group ID', 'Campaign', 'Campaign ID', 'Campaign type'],
    ['6001', '--', 'Eligible', 'Group B', '4002', 'Camp B', '3002', 'Search'],
    ['6002', 'Enabled', 'Eligible', 'Group B', '4002', 'Camp B', '3002', 'Search']
  ];
  const parsedBlankStatus = GoogleAdsReport.parseGoogleReports([blankDedicatedStatusRows]);
  const blankEnabledJobs = GoogleAdsReport.buildGoogleJobs(parsedBlankStatus.tree, {
    types: ['SEM'],
    levels: { campaign: false, adgroup: false, ad: true, preview: false },
    enabledOnly: true
  });
  assert.deepEqual(
    blankEnabledJobs.jobs.map((j) => j.adId),
    ['6002'],
    'When Ad status column exists and cell is "--" while Status is "Eligible", it must NOT pass enabledOnly'
  );
  // Genuinely absent Campaign status / Ad group status in Ad-report-only still allows parent Campaign & Ad group to pass!
  const parentAbsentJobs = GoogleAdsReport.buildGoogleJobs(parsedBlankStatus.tree, {
    types: ['SEM'],
    levels: { campaign: true, adgroup: true, ad: true, preview: false },
    enabledOnly: true
  });
  assert.equal(parentAbsentJobs.counts.campaign, 1, 'Absent Campaign status column in Ad-report-only passes enabledOnly');
  assert.equal(parentAbsentJobs.counts.adgroup, 1, 'Absent Ad group status column in Ad-report-only passes enabledOnly');
  assert.equal(parentAbsentJobs.counts.ad, 1);

  // 5. Ad-report-only builds full 3-level tree without false orphan warnings
  const adOnly = GoogleAdsReport.parseGoogleReports([{ name: 'only_ads.xlsx', rows: AD_REPORT_ROWS }]);
  assert.equal(adOnly.warnings.length, 0, 'Ad report alone builds complete tree with no orphan warnings');
  const adOnlyBrand = adOnly.tree.find((c) => c.id === '99000000001');
  assert.ok(adOnlyBrand && adOnlyBrand.type === 'SEM');
  assert.equal(adOnlyBrand.children.length, 3);
  const adOnlyCore = adOnlyBrand.children.find((ag) => ag.id === '180000000001');
  assert.equal(adOnlyCore.children.length, 4);

  // 6. Any file order (all 6 permutations) yields identical tree, types, numbering, and jobs
  const triples = [
    [CAMPAIGN_REPORT_ROWS, ADGROUP_REPORT_ROWS, AD_REPORT_ROWS],
    [CAMPAIGN_REPORT_ROWS, AD_REPORT_ROWS, ADGROUP_REPORT_ROWS],
    [ADGROUP_REPORT_ROWS, CAMPAIGN_REPORT_ROWS, AD_REPORT_ROWS],
    [ADGROUP_REPORT_ROWS, AD_REPORT_ROWS, CAMPAIGN_REPORT_ROWS],
    [AD_REPORT_ROWS, CAMPAIGN_REPORT_ROWS, ADGROUP_REPORT_ROWS],
    [AD_REPORT_ROWS, ADGROUP_REPORT_ROWS, CAMPAIGN_REPORT_ROWS]
  ];
  const canonicalJobs = (rowsList) => {
    const parsed = GoogleAdsReport.parseGoogleReports(rowsList);
    const built = GoogleAdsReport.buildGoogleJobs(parsed.tree, {
      types: ['SEM', 'Video'],
      levels: { campaign: true, adgroup: true, ad: true, preview: true },
      enabledOnly: true
    });
    return {
      jobIds: built.jobs.map((j) => j.jobId).sort(),
      adCodes: parsed.tree.find((c) => c.id === '99000000001').children.find((ag) => ag.id === '180000000001').children.map((a) => `${a.id}:${a.adCode}`),
      orphanWarnCount: parsed.warnings.length
    };
  };
  const firstPerm = canonicalJobs(triples[0]);
  for (let i = 1; i < triples.length; i++) {
    assert.deepEqual(canonicalJobs(triples[i]), firstPerm, `Permutation ${i} must produce identical jobs and numbering`);
  }

  // 7. Ad group report type inheritance + orphans + Total skipped + "--" empty + long IDs intact
  const agPlusCamp = GoogleAdsReport.parseGoogleReports([ADGROUP_REPORT_ROWS, CAMPAIGN_REPORT_ROWS]);
  assert.equal(agPlusCamp.tree.find((c) => c.id === '99000000001').type, 'SEM');
  assert.equal(agPlusCamp.tree.find((c) => c.id === '99000000004').type, 'Video');
  assert.equal(agPlusCamp.tree.find((c) => c.id === '99000000005').type, 'Demand Gen');
  assert.equal(agPlusCamp.tree.find((c) => c.id === '99000000006').type, 'PMax');
  const mysteryCamp = agPlusCamp.tree.find((c) => c.id === '99000000007');
  assert.equal(mysteryCamp.type, 'Khác');
  assert.equal(mysteryCamp.rawType, 'Local Services Mystery');

  const agPlusAd = GoogleAdsReport.parseGoogleReports([ADGROUP_REPORT_ROWS, AD_REPORT_ROWS]);
  assert.equal(agPlusAd.tree.find((c) => c.id === '99000000001').type, 'SEM');
  const agOnly = GoogleAdsReport.parseGoogleReports([ADGROUP_REPORT_ROWS]);
  assert.equal(agOnly.tree[0].type, 'Khác');
  assert.ok(agOnly.warnings.some((w) => /Không xác định được loại campaign/i.test(w)));

  const full = GoogleAdsReport.parseGoogleReports([CAMPAIGN_REPORT_ROWS, ADGROUP_REPORT_ROWS, AD_REPORT_ROWS]);
  assert.ok(!full.tree.some((c) => /total/i.test(c.name)));
  assert.ok(full.tree.find((c) => c.id === '99000000099')?.orphan);
  assert.ok(full.warnings.some((w) => w.includes('180000000099') && w.includes('99000000099')));
  assert.ok(full.warnings.some((w) => w.includes('700000000000000099') && w.includes('180000000888')));

  const coreAg = full.tree.find((c) => c.id === '99000000001').children.find((ag) => ag.id === '180000000001');
  assert.deepEqual(
    coreAg.children.map((a) => [a.id, a.status, a.adCode]),
    [
      ['900719925474099300', 'removed', ''],
      ['900719925474099301', 'enabled', 'Ad01'],
      ['900719925474099302', 'paused', 'Ad02'],
      ['900719925474099303', 'enabled', 'Ad03']
    ]
  );

  // 8. Filtering combinations, unticked middle level, Enabled-only, Removed always excluded, nothing-ticked error
  assert.throws(
    () => GoogleAdsReport.buildGoogleJobs(full.tree, { types: [], levels: { campaign: true } }),
    /Hãy chọn ít nhất một loại campaign và một cấp\./
  );
  assert.throws(
    () => GoogleAdsReport.buildGoogleJobs(full.tree, { types: ['SEM'], levels: { campaign: false, adgroup: false, ad: false, preview: false } }),
    /Hãy chọn ít nhất một loại campaign và một cấp\./
  );

  const twoByTwo = GoogleAdsReport.buildGoogleJobs(full.tree, {
    types: ['SEM', 'Video'],
    levels: { campaign: true, adgroup: false, ad: true, preview: false },
    enabledOnly: true
  });
  assert.ok(twoByTwo.jobs.some((j) => j.type === 'SEM' && j.level === 'campaign'));
  assert.ok(twoByTwo.jobs.some((j) => j.type === 'Video' && j.level === 'campaign'));
  assert.ok(twoByTwo.jobs.some((j) => j.type === 'SEM' && j.level === 'ad'));
  assert.ok(twoByTwo.jobs.some((j) => j.type === 'Video' && j.level === 'ad'));
  assert.ok(!twoByTwo.jobs.some((j) => j.level === 'adgroup'));
  const semTreeNode = twoByTwo.tree.find((c) => c.id === '99000000001');
  assert.equal(semTreeNode.children[0].captureEnabled, false);
  assert.ok(semTreeNode.children[0].children.length > 0);

  const semEnabledOnly = GoogleAdsReport.buildGoogleJobs(full.tree, {
    types: ['SEM'],
    levels: { campaign: true, adgroup: true, ad: true, preview: true },
    enabledOnly: true
  });
  assert.ok(!semEnabledOnly.jobs.some((j) => j.campaignId === '99000000002'));
  assert.ok(!semEnabledOnly.jobs.some((j) => j.adGroupId === '180000000002'));
  assert.ok(!semEnabledOnly.jobs.some((j) => j.adId === '700000000000000001'));
  assert.ok(!semEnabledOnly.jobs.some((j) => j.adId === '700000000000000002'));
  assert.ok(!semEnabledOnly.jobs.some((j) => j.adId === '900719925474099302'));
  assert.ok(!semEnabledOnly.jobs.some((j) => j.campaignId === '99000000003'));
  assert.ok(!semEnabledOnly.jobs.some((j) => j.adId === '900719925474099300'));

  const semWithPaused = GoogleAdsReport.buildGoogleJobs(full.tree, {
    types: ['SEM'],
    levels: { campaign: true, adgroup: true, ad: true, preview: false },
    enabledOnly: false
  });
  assert.ok(semWithPaused.jobs.some((j) => j.campaignId === '99000000002' && j.level === 'campaign'));
  assert.ok(semWithPaused.jobs.some((j) => j.adId === '700000000000000002'));
  assert.ok(semWithPaused.jobs.some((j) => j.adId === '900719925474099302'));
  assert.ok(!semWithPaused.jobs.some((j) => j.campaignId === '99000000003'));
  assert.ok(!semWithPaused.jobs.some((j) => j.adGroupId === '180000000003'));
  assert.ok(!semWithPaused.jobs.some((j) => j.adGroupId === '180000000005'));
  assert.ok(!semWithPaused.jobs.some((j) => j.adId === '700000000000000003'));
  assert.ok(!semWithPaused.jobs.some((j) => j.adId === '900719925474099300'));

  // 9. File names + Copy report with Share link label ("Preview (link, hết hạn sau 14 ngày)")
  const campJob = semEnabledOnly.jobs.find((j) => j.level === 'campaign' && j.campaignId === '99000000001');
  const agJob = semEnabledOnly.jobs.find((j) => j.level === 'adgroup' && j.adGroupId === '180000000001');
  const adJob = semEnabledOnly.jobs.find((j) => j.level === 'ad' && j.adId === '900719925474099301');
  assert.equal(campJob.filename, 'SEM_Fake_Brand_Search_Campaign.png');
  assert.equal(agJob.filename, 'SEM_Fake_Brand_Search_Core_Keywords_Adgroup.png');
  assert.equal(adJob.filename, 'SEM_Fake_Brand_Search_Core_Keywords_Ad01.png');
  assert.equal(adJob.previewFilename, undefined, 'SEM Preview uses Share link, not preview screenshot filename');

  const fakeShareUrl = 'https://ads.google.com/aw_cm/ExternalPreview?ocid=123456&euid=0&pt=FAKE_TOKEN_ABC';
  const copyReport = GoogleAdsReport.formatGoogleCopyReport(twoByTwo.tree, [
    { uid: campJob.uid, screenshot: 'https://drive.example/camp' },
    {
      uid: semEnabledOnly.jobs.find((j) => j.adId === '900719925474099303').uid,
      screenshot: 'https://drive.example/ad03',
      previewLink: fakeShareUrl,
      previewRequested: true
    }
  ]);
  assert.ok(copyReport.includes('[SEM] Campaign Fake Brand Search: https://drive.example/camp'));
  assert.ok(copyReport.includes('  Ad group Core Keywords:'));
  assert.ok(copyReport.includes(`    Ad03 (Ad ID 900719925474099303) — https://drive.example/ad03 — Preview (link, hết hạn sau 14 ngày): ${fakeShareUrl} — URL: example.test/promo/offer`));

  // 10. background.js: fingerprint, no-retry on mismatch, retry on slow-load, rsaassetdetails + Share link orchestration
  const bgSource = source('background.js');
  const runStart = bgSource.indexOf('async function captureFingerprint(');
  const runEnd = bgSource.indexOf('chrome.runtime.onMessage.addListener', runStart);

  const makeBgContext = (sendImpl, initialUrl = 'https://ads.google.com/aw/campaigns?ocid=999&euid=111&__u=222&uscid=888&__c=333&authuser=0') => {
    const statuses = [];
    const openedUrls = [];
    let currentTabUrl = initialUrl;
    const ctx = {
      GoogleAdsReport,
      DEFAULTS: { backgroundMode: false, uploadDrive: false, filenamePrefix: 'Capture', googleTypes: { SEM: true }, googleLevels: { campaign: true, adgroup: false, ad: false, preview: false }, googleEnabledOnly: true, googleReportTree: [] },
      isGoogleAdsUrl: (u) => /^https:\/\/ads\.google\.com\//i.test(u || ''),
      flattenCaptureTree: () => [],
      googleCaptureJobs: () => [],
      openGoogleCapturePage: async (_tabId, url) => { openedUrls.push(url); currentTabUrl = url; },
      installBackgroundRenderShim: async () => {},
      removeBackgroundRenderShim: async () => {},
      regularCaptureTabs: new Set(), activeCaptureTabs: new Set([1]), backgroundCaptureTabs: new Set(), stopRequestedTabs: new Set(), activeSessions: new Map(), lastKeepAlive: new Map(),
      URL, crypto: require('node:crypto').webcrypto, TextEncoder, Uint8Array,
      chrome: {
        storage: { local: { get: async () => ({}), set: async () => {} } },
        scripting: { executeScript: async () => {} },
        tabs: {
          get: async () => ({ id: 1, url: currentTabUrl }),
          update: async () => {}
        }
      },
      setStatus: async (s) => statuses.push(s),
      send: sendImpl,
      shouldStop: async () => false,
      keepBackgroundTabActive: async () => {},
      captureOneAd: async () => ({ name: 'Fake Brand Search', dataUrl: 'data:image/png;base64,abc', parts: 1, width: 800, height: 600 }),
      downloadData: async () => {},
      safe: (v) => v,
      compactReportLinks: (t) => t,
      richReportHtml: (t) => t,
      notifyCaptureComplete: async () => {},
      openProgressWindow: async () => {},
      statuses,
      openedUrls
    };
    vm.runInNewContext(bgSource.slice(bgSource.indexOf('function hierarchicalReport('), bgSource.indexOf('async function downloadData(')), ctx);
    vm.runInNewContext(bgSource.slice(runStart, runEnd), ctx);
    return ctx;
  };

  // Fingerprint & Error 500 guard & rsaassetdetails URL builder
  const fpCtx = makeBgContext(async () => ({ ok: true }));
  const fp1 = await fpCtx.captureFingerprint({ platform: 'google', captureMode: 'auto' }, 'https://ads.google.com/aw/campaigns?ocid=100&uscid=200', [campJob]);
  const fpSameAccount = await fpCtx.captureFingerprint({ platform: 'google', captureMode: 'auto' }, 'https://ads.google.com/aw/ads?campaignId=99000000001&adGroupId=180000000001&ocid=100&uscid=200', [campJob]);
  const fpDiffJobs = await fpCtx.captureFingerprint({ platform: 'google', captureMode: 'auto' }, 'https://ads.google.com/aw/campaigns?ocid=100&uscid=200', [campJob, agJob]);
  assert.equal(fp1, fpSameAccount);
  assert.notEqual(fp1, fpDiffJobs);
  assert.throws(
    () => fpCtx.googleAccountUrl('https://ads.google.com/aw/campaigns?ocid=100', '/aw/campaigns', { adGroupId: '180000000001' }),
    /Error 500/,
    'Never build /aw/campaigns?adGroupId without campaignId'
  );
  const builtRsa = new URL(fpCtx.googleRsaAssetDetailsUrl(
    'https://ads.google.com/aw/campaigns?ocid=100&euid=200&__u=300&uscid=400&__c=500&authuser=1',
    { campaignId: '99000000001', adGroupId: '180000000001', adId: '900719925474099301' }
  ));
  assert.equal(builtRsa.pathname, '/aw/unifiedassetreport/rsaassetdetails');
  assert.equal(builtRsa.searchParams.get('campaignId'), '99000000001');
  assert.equal(builtRsa.searchParams.get('adGroupId'), '180000000001');
  assert.equal(builtRsa.searchParams.get('entityId'), '900719925474099301');
  assert.equal(builtRsa.searchParams.get('adGroupIdForEntity'), '180000000001');
  assert.equal(builtRsa.searchParams.get('isPMax'), 'false');
  assert.equal(builtRsa.searchParams.get('adId'), '900719925474099301');
  assert.equal(builtRsa.searchParams.get('ocid'), '100');
  assert.equal(builtRsa.searchParams.get('authuser'), '1');

  // Mismatch error is NOT retried + triggers account mismatch with original details on first campaign
  let mismatchAttempts = 0;
  const mismatchCtx = makeBgContext(async (_tabId, msg) => {
    if (msg.type === 'MAC_CAPTURE_INIT') return { ok: true, version: '6.9.0' };
    if (msg.type === 'MAC_GOOGLE_FILTER_AND_OPEN') {
      mismatchAttempts += 1;
      return { ok: false, error: 'Tên khớp nhưng ID trên Google (111) khác ID trong report (99000000001). Tool dừng để tránh chụp nhầm.', noRetry: true, errorCode: 'ID_MISMATCH' };
    }
    return { ok: true };
  });
  await mismatchCtx.runCapture({ id: 1, url: 'https://ads.google.com/aw/campaigns?ocid=999' }, {
    googleReportTree: full.tree,
    googleTypes: { SEM: true },
    googleLevels: { campaign: true, adgroup: false, ad: false, preview: false },
    googleEnabledOnly: true
  });
  assert.equal(mismatchAttempts, 1, 'Campaign click URL ID mismatch must NOT retry 3 times');
  const mismatchErr = mismatchCtx.statuses.find((s) => s.state === 'error')?.error || '';
  assert.ok(mismatchErr.includes('Report có thể thuộc tài khoản khác với tab đang mở.'));
  assert.ok(mismatchErr.includes('Chi tiết:') && mismatchErr.includes('ID trên Google (111)'), 'Account error must append original mismatch details');

  // ENTITY_NOT_FOUND on first campaign -> account error with original details, no retry
  let entityNotFoundAttempts = 0;
  const entityNotFoundCtx = makeBgContext(async (_tabId, msg) => {
    if (msg.type === 'MAC_CAPTURE_INIT') return { ok: true, version: '6.9.0' };
    if (msg.type === 'MAC_GOOGLE_FILTER_AND_OPEN') {
      entityNotFoundAttempts += 1;
      return { ok: false, error: 'Không tìm thấy Campaign "Fake Brand Search" trên Google Ads. Report có thể cũ hoặc khác tài khoản.', noRetry: true, errorCode: 'ENTITY_NOT_FOUND' };
    }
    return { ok: true };
  });
  await entityNotFoundCtx.runCapture({ id: 1, url: 'https://ads.google.com/aw/campaigns?ocid=999' }, {
    googleReportTree: full.tree,
    googleTypes: { SEM: true },
    googleLevels: { campaign: true, adgroup: false, ad: false, preview: false },
    googleEnabledOnly: true
  });
  assert.equal(entityNotFoundAttempts, 1, 'ENTITY_NOT_FOUND must NOT retry 3 times');
  const entityErr = entityNotFoundCtx.statuses.find((s) => s.state === 'error')?.error || '';
  assert.ok(entityErr.includes('Report có thể thuộc tài khoản khác với tab đang mở.'));
  assert.ok(entityErr.includes('Chi tiết:') && entityErr.includes('Không tìm thấy Campaign "Fake Brand Search"'));

  // UI_NOT_FOUND on first campaign -> NOT masked as account mismatch, surfaces its own message and retries 3 times!
  let uiNotFoundAttempts = 0;
  const uiNotFoundCtx = makeBgContext(async (_tabId, msg) => {
    if (msg.type === 'MAC_CAPTURE_INIT') return { ok: true, version: '6.9.0' };
    if (msg.type === 'MAC_GOOGLE_FILTER_AND_OPEN') {
      uiNotFoundAttempts += 1;
      return { ok: false, error: 'Không tìm thấy nút Search trên thanh công cụ bảng trên Google Ads.', noRetry: false, errorCode: 'UI_NOT_FOUND' };
    }
    return { ok: true };
  });
  await uiNotFoundCtx.runCapture({ id: 1, url: 'https://ads.google.com/aw/campaigns?ocid=999' }, {
    googleReportTree: full.tree,
    googleTypes: { SEM: true },
    googleLevels: { campaign: true, adgroup: false, ad: false, preview: false },
    googleEnabledOnly: true
  });
  assert.equal(uiNotFoundAttempts, 3, 'UI_NOT_FOUND timeout must be retryable (slow load)');
  const uiErr = uiNotFoundCtx.statuses.find((s) => s.state === 'error')?.error || '';
  assert.ok(!uiErr.includes('Report có thể thuộc tài khoản khác'), 'UI_NOT_FOUND must NEVER be masked as account mismatch');
  assert.ok(uiErr.includes('Không tìm thấy nút Search trên thanh công cụ bảng'), 'UI_NOT_FOUND must surface its own error message');

  // Slow-load error STILL retries 3 times
  let slowAttempts = 0;
  const slowCtx = makeBgContext(async (_tabId, msg) => {
    if (msg.type === 'MAC_CAPTURE_INIT') return { ok: true, version: '6.9.0' };
    if (msg.type === 'MAC_ENTITY_PREPARE') {
      slowAttempts += 1;
      return { ok: false, error: 'Google Ads chưa tải xong nội dung để chụp.' };
    }
    return { ok: true };
  });
  await slowCtx.runCapture({ id: 1, url: 'https://ads.google.com/aw/campaigns?ocid=999' }, {
    googleReportTree: full.tree,
    googleTypes: { SEM: true },
    googleLevels: { campaign: true, adgroup: false, ad: false, preview: false },
    googleEnabledOnly: true
  });
  assert.equal(slowAttempts, 3, 'Slow-load errors must still retry 3 times');

  // SEM Ad + Preview Share link flow in background.js (uses rsaassetdetails + MAC_GOOGLE_GET_AD_SHARE_LINK, NO preview screenshot!)
  const bgMessages = [];
  const adShareCtx = makeBgContext(async (_tabId, msg) => {
    bgMessages.push(msg);
    if (msg.type === 'MAC_CAPTURE_INIT') return { ok: true, version: '6.9.0' };
    if (msg.type === 'MAC_ENTITY_PREPARE') return { ok: true, snapshot: { name: msg.name, scrollTop: 0 } };
    if (msg.type === 'MAC_GOOGLE_GET_AD_SHARE_LINK') return { ok: true, link: fakeShareUrl };
    return { ok: true };
  });
  const singleAdTree = structuredClone(full.tree).filter((c) => c.id === '99000000001');
  singleAdTree[0].children = singleAdTree[0].children.filter((ag) => ag.id === '180000000001');
  singleAdTree[0].children[0].children = singleAdTree[0].children[0].children.filter((a) => a.id === '900719925474099301');
  await adShareCtx.runCapture({ id: 1, url: 'https://ads.google.com/aw/campaigns?ocid=999&euid=111&__u=222&uscid=888&__c=333&authuser=0' }, {
    googleReportTree: singleAdTree,
    googleTypes: { SEM: true },
    googleLevels: { campaign: false, adgroup: false, ad: true, preview: true },
    googleEnabledOnly: true
  });
  assert.ok(adShareCtx.openedUrls.some((u) => u.includes('/aw/unifiedassetreport/rsaassetdetails') && u.includes('adId=900719925474099301')));
  assert.ok(adShareCtx.openedUrls.some((u) => u.includes('/aw/ads?') && u.includes('adGroupId=180000000001')));
  assert.ok(bgMessages.some((m) => m.type === 'MAC_GOOGLE_GET_AD_SHARE_LINK' && m.adId === '900719925474099301'));
  assert.ok(!bgMessages.some((m) => m.type === 'MAC_GOOGLE_CAPTURE_AD_PREVIEW'), 'Must not use RSA preview screenshot path for SEM');
  const adDone = adShareCtx.statuses.find((s) => s.state === 'done');
  assert.ok(adDone && adDone.result.report.includes(`Preview (link, hết hạn sau 14 ngày): ${fakeShareUrl}`));

  // 11. google-content.js: verified DOM fixtures & live-aligned flows
  function createGoogleContentHarness(initialHref) {
    let googleMsg;
    const listeners = {};
    const docRoot = new FakeEl('body');
    let clock = 0;
    const tickHooks = [];
    const gCtx = {
      window: {},
      URL,
      Event: class { constructor(type) { this.type = type; } },
      Date: { now: () => clock },
      innerWidth: 1200,
      innerHeight: 800,
      devicePixelRatio: 1,
      location: { href: initialHref },
      document: {
        body: docRoot,
        scrollingElement: docRoot,
        title: 'Google Ads',
        addEventListener: (type, fn) => { listeners[type] = fn; },
        querySelectorAll: (sel) => docRoot.querySelectorAll(sel),
        querySelector: (sel) => docRoot.querySelector(sel)
      },
      chrome: {
        runtime: {
          sendMessage: async ({ ms }) => {
            clock += (ms || 0);
            for (const hook of tickHooks) hook(clock);
            return { ok: true };
          },
          onMessage: { addListener(fn) { googleMsg = fn; } }
        }
      },
      getComputedStyle: () => ({ display: 'block', visibility: 'visible', overflowY: 'auto' })
    };
    const gSrc = source('google-content.js').replace(
      '  chrome.runtime.onMessage.addListener(',
      '  window.test = { GOOGLE_SELECTORS, state, createGoogleError, normalizeExactName, visibleLabel, blockText, findAdIdValueDialogs, parseGoogleUrl, buildGoogleAdsUrl, buildRsaAssetDetailsUrl, exactRowMatches, matchFilterSuggestionOption, findFilterSuggestionOption, verifyUrlIds, verifyDrawerEntityName, verifyScreenBeforeCapture, findSettingsButton, requireSingleAdRowForPreview, isValidGoogleSharePreviewUrl, createFilterTracker, assertSafeNavigationClick, typeIntoFilterInput };\n  chrome.runtime.onMessage.addListener('
    );
    vm.runInNewContext(gSrc, gCtx);
    const send = (msg) => new Promise((resolve) => googleMsg(msg, {}, resolve));
    return { gCtx, docRoot, listeners, api: gCtx.window.test, send, onTick: (fn) => tickHooks.push(fn), getClock: () => clock };
  }

  // Helper to build a predicate-editor chip with .content span + .delete-button
  function makeChip(chipText, onDelete) {
    const chip = new FakeEl('material-chip', { classes: ['predicateEditorChip'], attrs: { role: 'row' } });
    const content = new FakeEl('div', { classes: ['content'] });
    content.append(new FakeEl('span', { text: chipText }));
    const delWrap = new FakeEl('div', { classes: ['delete-icon-container'] });
    const delBtn = new FakeEl('div', {
      classes: ['delete-button'],
      attrs: { role: 'button', 'aria-label': 'Delete' },
      onClick: () => { chip.remove(); if (onDelete) onDelete(chipText); }
    });
    delWrap.append(delBtn);
    chip.append(content, delWrap);
    return { chip, delBtn };
  }

  // 11a. Campaign table filter add/remove: keeps user chip, never chooses "Or go to", rejects contains-match, uses ess-cell[essfield=campaign_id], verifies URL!
  {
    const h = createGoogleContentHarness('https://ads.google.com/aw/campaigns?ocid=777&euid=1&__u=2&uscid=3&__c=4&authuser=0');
    assert.equal((await h.send({ type: 'MAC_CAPTURE_INIT', settings: {} })).version, '6.9.0');

    // Top app-bar combobox (must never be typed into!)
    const topCombobox = new FakeEl('input', { attrs: { role: 'combobox', 'aria-label': 'What are my top performing campaigns?' } });
    h.docRoot.append(topCombobox);

    // Filter bar with pre-existing user chip "Ad status: Enabled" + forbidden buttons + Close filter panel
    const filterBar = new FakeEl('inline-filter-bar');
    const predEditor = new FakeEl('predicate-editor');
    const userChip = makeChip('Ad status: Enabled');
    predEditor.append(userChip.chip);
    const clearAllBtn = new FakeEl('material-button', { text: 'Clear filters' });
    const saveFilterBtn = new FakeEl('material-button', { text: 'Save' });
    const addSavedBtn = new FakeEl('material-button', { text: 'Add to saved filters' });
    const closePanelBtn = new FakeEl('material-button', { attrs: { 'aria-label': 'Close filter panel' } });
    filterBar.append(new FakeEl('span', { classes: ['count-badge'], text: '1' }), predEditor, clearAllBtn, saveFilterBtn, addSavedBtn, closePanelBtn);
    h.docRoot.append(filterBar);

    // Init snapshots user chip
    const initRes = await h.send({ type: 'MAC_GOOGLE_INIT_FILTERS' });
    assert.deepEqual([...initRes.initialFilters], ['Ad status: Enabled']);

    // Live-verified toolbar Search control: search > material-dropdown-select > dropdown-button > div[role=button]
    // containing <i class="material-icon-i">search</i> + "Search" (textContent = "searchSearch"),
    // alongside a HIDDEN material-button.goto!
    const hiddenGoto = new FakeEl('material-button', { classes: ['goto'], text: 'Search', visible: false });
    const searchHost = new FakeEl('search');
    const dropdownSelect = new FakeEl('material-dropdown-select', { classes: ['dropdown'] });
    const dropdownButton = new FakeEl('dropdown-button');
    const searchbox = new FakeEl('input', { attrs: { role: 'searchbox', 'aria-label': 'Find campaigns' }, visible: false });
    const listbox = new FakeEl('div', { attrs: { role: 'listbox', 'aria-label': 'Suggestions for audience filtering' }, visible: false });

    // Listbox FIRST shows "Recent campaigns", then after 450 ms shows "Filter campaigns by ..." + "Or go to"!
    const recentOption = new FakeEl('material-select-dropdown-item', { attrs: { role: 'option' }, text: 'Recent campaigns: Fake Old Campaign' });
    listbox.append(recentOption);
    let orGoToClicked = false;
    let typedAt = null;
    const filterOption = new FakeEl('material-select-dropdown-item', {
      attrs: { role: 'option' },
      onClick: () => {
        const added = makeChip('Campaign name contains Fake Brand Search');
        predEditor.append(added.chip);
      }
    });
    filterOption.append(new FakeEl('material-icon', { text: 'filter_alt' }), new FakeEl('span', { text: 'Filter campaigns by Fake Brand Search' }));
    const orGoToOption = new FakeEl('material-select-dropdown-item', {
      attrs: { role: 'option' },
      text: 'Or go to pageview Fake Brand Search',
      onClick: () => { orGoToClicked = true; }
    });
    searchbox.dispatchEvent = () => { typedAt = h.getClock(); };
    h.onTick((now) => {
      if (typedAt !== null && now >= typedAt + 450 && !listbox.children.includes(filterOption)) {
        recentOption.remove();
        listbox.append(filterOption, orGoToOption);
      }
    });

    const toolbarSearchDiv = new FakeEl('div', {
      classes: ['button'],
      attrs: { role: 'button' },
      onClick: () => { searchbox._visible = true; listbox._visible = true; }
    });
    toolbarSearchDiv.append(
      new FakeEl('i', { classes: ['material-icon-i'], text: 'search' }),
      new FakeEl('span', { text: 'Search' })
    );
    dropdownButton.append(toolbarSearchDiv);
    dropdownSelect.append(dropdownButton);
    searchHost.append(dropdownSelect);
    h.docRoot.append(hiddenGoto, searchHost, searchbox, listbox);

    // Table rows: 1 contains-match row, 1 exact-name row with wrong campaign_id, 1 exact-name row with right campaign_id
    const makeCampRow = (name, cid, targetUrl) => {
      const row = new FakeEl('div', { attrs: { role: 'row' } });
      const nameCell = new FakeEl('ess-cell', { attrs: { essfield: 'name' } });
      const link = new FakeEl('a', { classes: ['ess-cell-link'], text: name, onClick: () => { h.gCtx.location.href = targetUrl; } });
      // Real DOM includes "settings" icon text inside the name cell alongside a.ess-cell-link!
      nameCell.append(link, new FakeEl('span', { text: 'settings' }));
      const idCell = new FakeEl('ess-cell', { attrs: { essfield: 'campaign_id' }, text: cid });
      row.append(nameCell, idCell);
      return { row, link };
    };
    const containsRow = makeCampRow('Fake Brand Search - Retargeting', '99000000090', 'https://ads.google.com/aw/adgroups?campaignId=99000000090&ocid=777');
    const wrongIdRow = makeCampRow('Fake Brand Search', '99000000081', 'https://ads.google.com/aw/adgroups?campaignId=99000000081&ocid=777');
    const exactRow = makeCampRow('Fake Brand Search', '99000000001', 'https://ads.google.com/aw/adgroups?campaignId=99000000001&ocid=777');
    h.docRoot.append(containsRow.row, wrongIdRow.row, exactRow.row);

    const openRes = await h.send({ type: 'MAC_GOOGLE_FILTER_AND_OPEN', level: 'campaign', name: 'Fake Brand Search', campaignId: '99000000001' });
    assert.equal(openRes.ok, true);
    assert.equal(hiddenGoto.clickedCount, 0, 'Hidden material-button.goto must never be clicked');
    assert.equal(toolbarSearchDiv.clickedCount, 1, 'Visible search > material-dropdown-select > dropdown-button > div[role=button] clicked');
    assert.equal(orGoToClicked, false, '"Or go to" option must NEVER be chosen');
    assert.equal(topCombobox.value, '', 'Top app-bar combobox must NEVER be typed into');
    assert.equal(containsRow.link.clickedCount, 0, 'Contains-match row must be rejected');
    assert.equal(wrongIdRow.link.clickedCount, 0, 'Duplicate name with wrong campaign_id must not be clicked');
    assert.equal(exactRow.link.clickedCount, 1, 'Exact name + ess-cell[essfield=campaign_id] row clicked');
    assert.equal(openRes.parsed.campaignId, '99000000001');

    // Cleanup deletes ONLY tool chip, preserves user chip "Ad status: Enabled", never clicks Clear filters / Save / Add to saved filters
    const cleanRes = await h.send({ type: 'MAC_GOOGLE_CLEAR_TOOL_FILTERS' });
    assert.equal(cleanRes.ok, true);
    assert.equal(cleanRes.removed, 1);
    const remainingChips = predEditor.querySelectorAll('material-chip .content span').map((s) => s.textContent);
    assert.deepEqual(remainingChips, ['Ad status: Enabled'], 'Pre-existing user chip must remain untouched');
    assert.equal(clearAllBtn.clickedCount, 0, 'Clear filters must NEVER be clicked');
    assert.equal(saveFilterBtn.clickedCount, 0, 'Save must NEVER be clicked');
    assert.equal(addSavedBtn.clickedCount, 0, 'Add to saved filters must NEVER be clicked');
    assert.equal(closePanelBtn.clickedCount, 1, 'Close filter panel clicked');
  }

  // 11b. Campaign click lands on wrong campaignId in URL -> stops with noRetry: true
  {
    const h = createGoogleContentHarness('https://ads.google.com/aw/campaigns?ocid=777');
    await h.send({ type: 'MAC_CAPTURE_INIT', settings: {} });
    const searchbox = new FakeEl('input', { attrs: { role: 'searchbox' }, visible: false });
    const listbox = new FakeEl('div', { attrs: { role: 'listbox', 'aria-label': 'Suggestions for audience filtering' }, visible: false });
    listbox.append(new FakeEl('material-select-dropdown-item', { attrs: { role: 'option' }, text: 'Filter campaigns by Fake Brand Search' }));
    const searchBtn = new FakeEl('material-button', { classes: ['goto'], text: 'Search', onClick: () => { searchbox._visible = true; listbox._visible = true; } });
    // Table has NO campaign_id column; clicking navigates to WRONG campaignId in URL!
    const row = new FakeEl('div', { attrs: { role: 'row' } });
    const nameCell = new FakeEl('ess-cell', { attrs: { essfield: 'name' } });
    nameCell.append(new FakeEl('a', {
      classes: ['ess-cell-link'],
      text: 'Fake Brand Search',
      onClick: () => { h.gCtx.location.href = 'https://ads.google.com/aw/adgroups?campaignId=99999999&ocid=777'; }
    }));
    row.append(nameCell);
    h.docRoot.append(searchBtn, searchbox, listbox, row);

    const res = await h.send({ type: 'MAC_GOOGLE_FILTER_AND_OPEN', level: 'campaign', name: 'Fake Brand Search', campaignId: '99000000001' });
    assert.equal(res.ok, false);
    assert.equal(res.noRetry, true);
    assert.equal(res.errorCode, 'ID_MISMATCH');
    assert.match(res.error, /Tên khớp nhưng ID trên Google \(99999999\) khác ID trong report \(99000000001\)/);
  }

  // 11c. Settings button missing or duplicated -> stop; Change status never clicked; drawer name mismatch -> stop; valid drawer scrolls div.slidealog-body and closes via Close FAB!
  {
    const h = createGoogleContentHarness('https://ads.google.com/aw/adgroups?campaignId=99000000001&ocid=777');
    await h.send({ type: 'MAC_CAPTURE_INIT', settings: {} });
    const changeStatusBtn = new FakeEl('div', { classes: ['status-picker'], attrs: { 'aria-label': 'Change status' }, text: 'Enabled' });
    h.docRoot.append(new FakeEl('div', { classes: ['entity-name'], text: 'Fake Brand Search' }), changeStatusBtn);

    // Missing Settings button -> UI_NOT_FOUND (retryable slow load, surfaces own message)
    const missingRes = await h.send({ type: 'MAC_GOOGLE_OPEN_SETTINGS', level: 'campaign', name: 'Fake Brand Search', campaignId: '99000000001' });
    assert.equal(missingRes.ok, false);
    assert.equal(missingRes.errorCode, 'UI_NOT_FOUND');
    assert.equal(missingRes.noRetry, false, 'UI_NOT_FOUND timeout is retryable for slow loads');
    assert.equal(changeStatusBtn.clickedCount, 0, 'Change status must NEVER be clicked');

    // Duplicated Settings buttons -> stop
    const info1 = new FakeEl('infosnack-settings');
    const sBtn1 = new FakeEl('material-button', { classes: ['setting-button'], attrs: { 'aria-label': 'Settings' }, text: 'Campaign settings' });
    info1.append(sBtn1);
    const info2 = new FakeEl('infosnack-settings');
    const sBtn2 = new FakeEl('material-button', { classes: ['setting-button'], attrs: { 'aria-label': 'Settings' }, text: 'Campaign settings' });
    info2.append(sBtn2);
    h.docRoot.append(info1, info2);
    const dupRes = await h.send({ type: 'MAC_GOOGLE_OPEN_SETTINGS', level: 'campaign', name: 'Fake Brand Search', campaignId: '99000000001' });
    assert.equal(dupRes.ok, false);
    assert.equal(dupRes.noRetry, true);
    assert.equal(dupRes.errorCode, 'AMBIGUOUS_MATCH');
    info2.remove();

    // Single Settings button opens drawer with WRONG name -> stop!
    const drawer = new FakeEl('material-drawer', { classes: ['slidealog'], visible: false });
    const drawerBody = new FakeEl('div', { classes: ['slidealog-body'], text: 'Campaign name\nDifferent Campaign Name\nBudget\n100', scrollHeight: 2560, clientHeight: 600 });
    const closeFab = new FakeEl('material-fab', { classes: ['slidealog-close-icon'], attrs: { 'aria-label': 'Close' }, onClick: () => { drawer._visible = false; } });
    drawer.append(drawerBody, closeFab);
    h.docRoot.append(drawer);
    sBtn1._onClick = () => { drawer._visible = true; };

    const wrongDrawerRes = await h.send({ type: 'MAC_GOOGLE_OPEN_SETTINGS', level: 'campaign', name: 'Fake Brand Search', campaignId: '99000000001' });
    assert.equal(wrongDrawerRes.ok, false);
    assert.equal(wrongDrawerRes.noRetry, true);
    assert.equal(wrongDrawerRes.errorCode, 'NAME_MISMATCH');

    // Drawer with matching name -> opens, prepare scrolls div.slidealog-body (not window), close via Close FAB!
    drawer._visible = false;
    drawerBody.textContent = 'Campaign name\nFake Brand Search\nCampaign status\nEnabled';
    const okDrawerRes = await h.send({ type: 'MAC_GOOGLE_OPEN_SETTINGS', level: 'campaign', name: 'Fake Brand Search', campaignId: '99000000001' });
    assert.equal(okDrawerRes.ok, true);
    const prepRes = await h.send({ type: 'MAC_ENTITY_PREPARE', level: 'campaign', name: 'Fake Brand Search', useSettingsDrawer: true });
    assert.equal(prepRes.ok, true);
    assert.equal(prepRes.snapshot.scrollHeight, 2560, 'Settings capture must scroll div.slidealog-body');
    const closeRes = await h.send({ type: 'MAC_GOOGLE_CLOSE_DRAWER' });
    assert.equal(closeRes.ok, true);
    assert.equal(closeFab.clickedCount, 1);
    assert.equal(drawer._visible, false);
    assert.equal(changeStatusBtn.clickedCount, 0);
  }

  // 11d. rsaassetdetails URL & verification: waits for .entity-name + asset table rows + no progress bar + stable height; mismatched adId or .entity-name stops with noRetry: true
  {
    const h = createGoogleContentHarness('https://ads.google.com/aw/unifiedassetreport/rsaassetdetails?campaignId=99000000001&adGroupId=180000000001&entityId=900719925474099301&adGroupIdForEntity=180000000001&isPMax=false&adId=900719925474099301&ocid=777');
    await h.send({ type: 'MAC_CAPTURE_INIT', settings: {} });
    const mainEl = new FakeEl('main');
    const entityHeader = new FakeEl('div', { classes: ['entity-name'], text: 'Core Keywords', visible: false });
    const progressEl = new FakeEl('material-progress', { attrs: { role: 'progressbar' }, visible: true });
    const assetRow = new FakeEl('div', { attrs: { role: 'row' }, visible: false });
    assetRow.append(new FakeEl('ess-cell', { attrs: { essfield: 'asset' }, text: 'Fake Headline Asset 1' }));
    mainEl.append(entityHeader, progressEl, assetRow);
    h.docRoot.append(mainEl);

    // Wrong adId in URL fails IMMEDIATELY with ID_MISMATCH (no-retry), without waiting for progressive DOM load
    const wrongAdId = await h.send({ type: 'MAC_GOOGLE_VERIFY_SCREEN', level: 'ad', campaignId: '99000000001', adGroupId: '180000000001', adId: '900719925474099999', adGroupName: 'Core Keywords' });
    assert.equal(wrongAdId.ok, false);
    assert.equal(wrongAdId.noRetry, true);
    assert.equal(wrongAdId.errorCode, 'ID_MISMATCH');
    assert.equal(h.getClock(), 0, 'Wrong URL adId fails immediately without waiting');

    // Progressive load: entity header + asset table appear at 1200ms, progress bar clears at 2100ms
    h.onTick((now) => {
      if (now >= 1200) {
        entityHeader._visible = true;
        assetRow._visible = true;
      }
      if (now >= 2100) {
        progressEl._visible = false;
      }
    });
    const okAd = await h.send({ type: 'MAC_GOOGLE_VERIFY_SCREEN', level: 'ad', campaignId: '99000000001', adGroupId: '180000000001', adId: '900719925474099301', adGroupName: 'Core Keywords' });
    assert.equal(okAd.ok, true);
    assert.ok(h.getClock() >= 2900, 'rsaassetdetails verification waits for progress bar removal + >=800ms stability');

    entityHeader.textContent = 'Wrong Ad Group';
    const wrongAgName = await h.send({ type: 'MAC_GOOGLE_VERIFY_SCREEN', level: 'ad', campaignId: '99000000001', adGroupId: '180000000001', adId: '900719925474099301', adGroupName: 'Core Keywords' });
    assert.equal(wrongAgName.ok, false);
    assert.equal(wrongAgName.noRetry, true);
    assert.equal(wrongAgName.errorCode, 'NAME_MISMATCH');
  }

  // 11d2. Progressive Settings drawer loading tests (fake names/IDs):
  // - Drawer initially only has Status/Type/Optimisation score; "Campaign name" appears after delay -> passes
  // - Progress bar still visible inside drawer -> keeps waiting until hidden + scrollHeight stable >= 800ms
  // - Heading never appears -> UI_NOT_FOUND (retryable), NOT NAME_MISMATCH
  // - Heading present with different name -> NAME_MISMATCH (no-retry)
  // - Glued "expand_less" ligature in textContent -> still matches exact name, rejects suffix
  {
    // (a) Progressive drawer load + progress bar + scrollHeight growth
    const h = createGoogleContentHarness('https://ads.google.com/aw/adgroups?campaignId=5511002233&ocid=777');
    await h.send({ type: 'MAC_CAPTURE_INIT', settings: { maxLoadWaitMs: 25000 } });
    const info = new FakeEl('infosnack-settings');
    const drawer = new FakeEl('material-drawer', { classes: ['slidealog'], visible: false });
    const drawerProgress = new FakeEl('material-progress', { attrs: { role: 'progressbar' }, visible: true });
    const drawerBody = new FakeEl('div', {
      classes: ['slidealog-body'],
      text: 'Status: Eligible\nType: Search\nOptimisation score: 73%',
      scrollHeight: 420,
      clientHeight: 600
    });
    drawer.append(drawerProgress, drawerBody);
    let openedAt = null;
    const settingsBtn = new FakeEl('material-button', {
      classes: ['setting-button'],
      attrs: { 'aria-label': 'Settings' },
      text: 'Campaign settings',
      onClick: () => {
        drawer._visible = true;
        openedAt = h.getClock();
      }
    });
    info.append(settingsBtn);
    h.docRoot.append(info, drawer);

    h.onTick((now) => {
      if (openedAt === null) return;
      // At +5000 ms: Campaign name section arrives, but progress bar is STILL visible and scrollHeight grows
      if (now >= openedAt + 5000 && !drawerBody.textContent.includes('Campaign name')) {
        drawerBody.textContent = 'Status: Eligible\nType: Search\nOptimisation score: 73%\nCampaign name\nFake Competitor TROAS\nBudget\n100';
        drawerBody.scrollHeight = 1400;
      }
      // At +7000 ms: progress bar finishes, final sections settle height to 2560
      if (now >= openedAt + 7000 && drawerProgress._visible) {
        drawerProgress._visible = false;
        drawerBody.scrollHeight = 2560;
      }
    });

    const progRes = await h.send({ type: 'MAC_GOOGLE_OPEN_SETTINGS', level: 'campaign', name: 'Fake Competitor TROAS', campaignId: '5511002233' });
    assert.equal(progRes.ok, true, 'Progressive drawer load must wait for Campaign name, progress bar removal, and height stability');
    assert.ok(h.getClock() >= 7800, 'Must keep waiting while progress bar is visible and until scrollHeight stays stable >= 800ms');

    // (b) Heading never appears before timeout -> UI_NOT_FOUND (retryable), NOT NAME_MISMATCH
    const hTimeout = createGoogleContentHarness('https://ads.google.com/aw/adgroups?campaignId=5511002233&ocid=777');
    await hTimeout.send({ type: 'MAC_CAPTURE_INIT', settings: { maxLoadWaitMs: 20000 } });
    const infoT = new FakeEl('infosnack-settings');
    const drawerT = new FakeEl('material-drawer', { classes: ['slidealog'], visible: false });
    drawerT.append(new FakeEl('div', {
      classes: ['slidealog-body'],
      text: 'Status: Eligible\nType: Search\nOptimisation score: 73%',
      scrollHeight: 420
    }));
    infoT.append(new FakeEl('material-button', {
      classes: ['setting-button'],
      attrs: { 'aria-label': 'Settings' },
      text: 'Campaign settings',
      onClick: () => { drawerT._visible = true; }
    }));
    hTimeout.docRoot.append(infoT, drawerT);
    const timeoutRes = await hTimeout.send({ type: 'MAC_GOOGLE_OPEN_SETTINGS', level: 'campaign', name: 'Fake Competitor TROAS', campaignId: '5511002233' });
    assert.equal(timeoutRes.ok, false);
    assert.equal(timeoutRes.errorCode, 'UI_NOT_FOUND', 'Missing heading on timeout must be UI_NOT_FOUND, not NAME_MISMATCH');
    assert.equal(timeoutRes.noRetry, false, 'Drawer heading load timeout must be retryable');
    assert.equal(timeoutRes.error, 'Drawer Settings chưa tải xong mục Campaign name.');

    // (c) Heading present with different name -> NAME_MISMATCH (no-retry)
    const hWrong = createGoogleContentHarness('https://ads.google.com/aw/adgroups?campaignId=5511002233&ocid=777');
    await hWrong.send({ type: 'MAC_CAPTURE_INIT', settings: {} });
    const infoW = new FakeEl('infosnack-settings');
    const drawerW = new FakeEl('material-drawer', { classes: ['slidealog'], visible: false });
    drawerW.append(new FakeEl('div', {
      classes: ['slidealog-body'],
      text: 'Status: Eligible\nCampaign name\nOther Fake Campaign\nBudget\n100',
      scrollHeight: 2000
    }));
    infoW.append(new FakeEl('material-button', {
      classes: ['setting-button'],
      attrs: { 'aria-label': 'Settings' },
      text: 'Campaign settings',
      onClick: () => { drawerW._visible = true; }
    }));
    hWrong.docRoot.append(infoW, drawerW);
    const mismatchRes = await hWrong.send({ type: 'MAC_GOOGLE_OPEN_SETTINGS', level: 'campaign', name: 'Fake Competitor TROAS', campaignId: '5511002233' });
    assert.equal(mismatchRes.ok, false);
    assert.equal(mismatchRes.errorCode, 'NAME_MISMATCH');
    assert.equal(mismatchRes.noRetry, true);

    // (d) Flat textContent with glued "expand_less" ligature still matches exact name, and rejects suffix
    assert.equal(
      h.api.verifyDrawerEntityName('Status Eligible Campaign nameFake Competitor TROASexpand_less Budget 100', 'Fake Competitor TROAS', 'campaign', '5511002233').ok,
      true,
      'Flat textContent with glued expand_less ligature must still match exact name'
    );
    assert.throws(
      () => h.api.verifyDrawerEntityName('Campaign nameFake Competitor TROAS Extraexpand_less', 'Fake Competitor TROAS', 'campaign', '5511002233'),
      (err) => err.code === 'NAME_MISMATCH' && err.noRetry === true,
      'Glued ligature handling must still reject a different suffixed name'
    );
  }

  // 11e. Ads table Preview Share link flow:
  // - Mirrors verified DOM with app-bar combobox, inline-filter-bar "Add filter" combobox, and popup field-search combobox
  // - 0 rows -> stop, 2 rows -> stop, 1 row -> reads span.shareable-url + cleans ONLY "Ad ID = ..." chip + preserves user chip "Ad status: Enabled"
  // - Failure before Apply -> closes value dialog via Close (no Apply), leaves no tool chip
  function setupAdsShareFixture(rowCount, { omitApply = false } = {}) {
    const h = createGoogleContentHarness('https://ads.google.com/aw/ads?campaignId=99000000001&adGroupId=180000000001&ocid=777');
    const appHeader = new FakeEl('header', { classes: ['app-bar-header'] });
    const appBarCombobox = new FakeEl('input', { attrs: { role: 'combobox', 'aria-label': 'What are my top performing campaigns?', placeholder: 'Search' } });
    appHeader.append(appBarCombobox);

    const filterBar = new FakeEl('inline-filter-bar');
    const predEditor = new FakeEl('predicate-editor');
    predEditor.append(makeChip('Ad status: Enabled').chip);
    const inlineAddFilterCombobox = new FakeEl('input', { attrs: { role: 'combobox', placeholder: 'Add filter', 'aria-label': 'Add filter' } });
    const fieldSearch = new FakeEl('input', { attrs: { role: 'combobox', placeholder: 'Search', 'aria-label': 'Add filter' }, visible: false });
    const adIdMenuItem = new FakeEl('div', { attrs: { role: 'menuitem' }, text: 'Ad ID', visible: false });
    const adIdDialog = new FakeEl('div', { attrs: { role: 'dialog' }, text: 'Ad ID', visible: false });
    const valueInput = new FakeEl('input', { attrs: { type: 'text' } });
    const valueDialogCloseBtn = new FakeEl('button', {
      attrs: { 'aria-label': 'Close' },
      text: 'Close',
      onClick: () => { adIdDialog._visible = false; }
    });
    const applyBtn = new FakeEl('material-button', {
      attrs: { 'aria-disabled': 'false' },
      onClick: () => {
        adIdDialog._visible = false;
        predEditor.append(makeChip(`Ad ID = ${valueInput.value}`).chip);
        for (const r of adRows) r._visible = true;
      }
    });
    applyBtn.append(new FakeEl('span', { classes: ['material-icons'], text: 'check' }), new FakeEl('span', { text: 'Apply' }));
    adIdDialog.append(valueInput, valueDialogCloseBtn);
    if (!omitApply) adIdDialog.append(applyBtn);
    adIdMenuItem._onClick = () => { fieldSearch._visible = false; adIdMenuItem._visible = false; adIdDialog._visible = true; };
    const addFilterBtn = new FakeEl('material-button', {
      classes: ['add-filter-btn'],
      onClick: () => { fieldSearch._visible = true; adIdMenuItem._visible = true; }
    });
    addFilterBtn.append(new FakeEl('i', { classes: ['material-icon-i'], text: 'filter_list' }), new FakeEl('span', { text: 'Add filter' }));
    filterBar.append(predEditor, inlineAddFilterCombobox, addFilterBtn);
    h.docRoot.append(appHeader, filterBar, fieldSearch, adIdMenuItem, adIdDialog);

    const previewDrawer = new FakeEl('material-drawer', { classes: ['slidealog'], visible: false });
    const shareDialog = new FakeEl('div', { attrs: { role: 'dialog' }, text: 'Share preview', visible: false });
    const urlContainer = new FakeEl('div', { classes: ['shareable-url-container'] });
    urlContainer.append(new FakeEl('span', { classes: ['shareable-url'], text: fakeShareUrl }));
    const doneBtn = new FakeEl('material-button', { onClick: () => { shareDialog._visible = false; } });
    doneBtn.append(new FakeEl('material-icon', { text: 'done' }), new FakeEl('span', { text: 'Done' }));
    shareDialog.append(urlContainer, doneBtn);
    const shareBtn = new FakeEl('button', { classes: ['share-preview-button'], onClick: () => { shareDialog._visible = true; } });
    shareBtn.append(new FakeEl('i', { classes: ['material-icon-i'], text: 'share' }), new FakeEl('span', { text: 'Share' }));
    const drawerCloseFab = new FakeEl('material-fab', { classes: ['slidealog-close-icon'], attrs: { 'aria-label': 'Close' }, onClick: () => { previewDrawer._visible = false; } });
    previewDrawer.append(new FakeEl('div', { text: 'Preview' }), shareBtn, drawerCloseFab);
    h.docRoot.append(previewDrawer, shareDialog);

    const adRows = [];
    for (let i = 0; i < rowCount; i++) {
      const row = new FakeEl('div', { attrs: { role: 'row' }, visible: false });
      const adCell = new FakeEl('ess-cell', { attrs: { essfield: 'ad' } });
      const editStatusBtn = new FakeEl('button', { attrs: { 'aria-label': 'Edit this Ad status' }, text: 'Enabled' });
      const previewLink = new FakeEl('a', { classes: ['preview-ads-link'], text: 'Preview ads', onClick: () => { previewDrawer._visible = true; } });
      adCell.append(editStatusBtn, previewLink);
      row.append(adCell);
      adRows.push(row);
      h.docRoot.append(row);
    }
    return { h, predEditor, previewDrawer, shareDialog, doneBtn, drawerCloseFab, appBarCombobox, inlineAddFilterCombobox, fieldSearch, adIdDialog, valueDialogCloseBtn, applyBtn };
  }

  // Combobox allow/deny checks: app-bar combobox & unrelated comboboxes blocked; Add filter comboboxes & searchbox allowed
  {
    const fx = setupAdsShareFixture(1);
    assert.throws(
      () => fx.h.api.typeIntoFilterInput(fx.appBarCombobox, 'Ad ID'),
      (err) => err.code === 'FORBIDDEN_ACTION' && err.noRetry === true,
      'App-bar combobox must always be blocked'
    );
    const bannerWrap = new FakeEl('div', { attrs: { role: 'banner' } });
    const bannerAddFilter = new FakeEl('input', { attrs: { role: 'combobox', 'aria-label': 'Add filter' } });
    bannerWrap.append(bannerAddFilter);
    assert.throws(
      () => fx.h.api.typeIntoFilterInput(bannerAddFilter, 'Ad ID'),
      (err) => err.code === 'FORBIDDEN_ACTION' && err.noRetry === true,
      'Any combobox inside role=banner / header / app-bar must be blocked'
    );
    const unrelatedCombobox = new FakeEl('input', { attrs: { role: 'combobox', 'aria-label': 'Bid strategy' } });
    assert.throws(
      () => fx.h.api.typeIntoFilterInput(unrelatedCombobox, 'Ad ID'),
      (err) => err.code === 'FORBIDDEN_ACTION' && err.noRetry === true,
      'Unrelated role=combobox must be blocked'
    );
    assert.doesNotThrow(() => fx.h.api.typeIntoFilterInput(fx.inlineAddFilterCombobox, 'Ad ID'), 'Inline Add filter combobox allowed');
    assert.doesNotThrow(() => fx.h.api.typeIntoFilterInput(fx.fieldSearch, 'Ad ID'), 'Popup field-search Add filter combobox allowed');
    assert.doesNotThrow(() => fx.h.api.typeIntoFilterInput(new FakeEl('input', { attrs: { role: 'searchbox' } }), 'Fake Brand'), 'Table searchbox allowed');
  }

  for (const [badCount, expectedCode] of [[0, 'ENTITY_NOT_FOUND'], [2, 'AMBIGUOUS_MATCH']]) {
    const fx = setupAdsShareFixture(badCount);
    await fx.h.send({ type: 'MAC_CAPTURE_INIT', settings: {} });
    await fx.h.send({ type: 'MAC_GOOGLE_INIT_FILTERS' });
    const res = await fx.h.send({ type: 'MAC_GOOGLE_GET_AD_SHARE_LINK', campaignId: '99000000001', adGroupId: '180000000001', adId: '900719925474099301' });
    assert.equal(res.ok, false, `Ad ID filter returning ${badCount} rows must fail`);
    assert.equal(res.noRetry, true);
    assert.equal(res.errorCode, expectedCode);
    const chipsAfter = fx.predEditor.querySelectorAll('material-chip .content span').map((s) => s.textContent);
    assert.deepEqual(chipsAfter, ['Ad status: Enabled'], 'Even on failure, tool chip is cleaned and user chip stays');
  }

  {
    const fx = setupAdsShareFixture(1);
    await fx.h.send({ type: 'MAC_CAPTURE_INIT', settings: {} });
    await fx.h.send({ type: 'MAC_GOOGLE_INIT_FILTERS' });
    const res = await fx.h.send({ type: 'MAC_GOOGLE_GET_AD_SHARE_LINK', campaignId: '99000000001', adGroupId: '180000000001', adId: '900719925474099301' });
    assert.equal(res.ok, true);
    assert.equal(res.link, fakeShareUrl);
    assert.equal(fx.appBarCombobox.value, '', 'Must never type into app-bar combobox');
    assert.equal(fx.inlineAddFilterCombobox.value, '', 'Must select popup field-search input, not inline placeholder="Add filter"');
    assert.equal(fx.fieldSearch.value, 'Ad ID', 'Typed "Ad ID" into popup field-search combobox');
    assert.equal(fx.doneBtn.clickedCount, 1);
    assert.equal(fx.drawerCloseFab.clickedCount, 1);
    assert.equal(fx.previewDrawer._visible, false);
    assert.equal(fx.shareDialog._visible, false);
    const chipsAfter = fx.predEditor.querySelectorAll('material-chip .content span').map((s) => s.textContent);
    assert.deepEqual(chipsAfter, ['Ad status: Enabled'], 'Only "Ad ID = ..." chip removed; user chip preserved');
  }

  // Failure after clicking "Ad ID" menuitem but BEFORE Apply: closes value dialog via Close (no Apply), leaves no tool chip
  {
    const fx = setupAdsShareFixture(1, { omitApply: true });
    await fx.h.send({ type: 'MAC_CAPTURE_INIT', settings: { maxLoadWaitMs: 2000 } });
    await fx.h.send({ type: 'MAC_GOOGLE_INIT_FILTERS' });
    const res = await fx.h.send({ type: 'MAC_GOOGLE_GET_AD_SHARE_LINK', campaignId: '99000000001', adGroupId: '180000000001', adId: '900719925474099301' });
    assert.equal(res.ok, false);
    assert.equal(res.errorCode, 'UI_NOT_FOUND');
    assert.equal(fx.valueDialogCloseBtn.clickedCount, 1, 'Must close Ad ID value dialog via Close when failing before Apply');
    assert.equal(fx.adIdDialog._visible, false);
    assert.equal(fx.applyBtn.clickedCount, 0, 'Must never click Apply on pre-Apply failure');
    assert.equal(fx.h.api.state.filterTracker.hasToolFilters(), false, 'No tool chip recorded when Apply never ran');
    const chipsAfter = fx.predEditor.querySelectorAll('material-chip .content span').map((s) => s.textContent);
    assert.deepEqual(chipsAfter, ['Ad status: Enabled']);
  }

  // 11f. Cleanup after Stop/error (MAC_RESTORE) closes open drawer and removes ONLY tool-added chips
  {
    const h = createGoogleContentHarness('https://ads.google.com/aw/campaigns?ocid=777');
    await h.send({ type: 'MAC_CAPTURE_INIT', settings: {} });
    const predEditor = new FakeEl('predicate-editor');
    predEditor.append(makeChip('Ad status: Enabled').chip);
    const drawer = new FakeEl('material-drawer', { classes: ['slidealog'], visible: true });
    const closeFab = new FakeEl('material-fab', { classes: ['slidealog-close-icon'], attrs: { 'aria-label': 'Close' }, onClick: () => { drawer._visible = false; } });
    drawer.append(closeFab);
    h.docRoot.append(predEditor, drawer);
    await h.send({ type: 'MAC_GOOGLE_INIT_FILTERS' });
    predEditor.append(makeChip('Campaign name contains Fake Brand Search').chip);
    h.api.state.filterTracker.recordAdded('Campaign name contains Fake Brand Search');

    await h.send({ type: 'MAC_CONTENT_STOP' });
    await h.send({ type: 'MAC_RESTORE' });
    assert.equal(drawer._visible, false, 'Restore closes open drawer after Stop');
    const chipsLeft = predEditor.querySelectorAll('material-chip .content span').map((s) => s.textContent);
    assert.deepEqual(chipsLeft, ['Ad status: Enabled'], 'Restore removes only tool chip and keeps user chip');
  }

  // 11g. Extended forbidden-click guard blocks all dangerous controls (incl. Change status, Edit this Ad status, Clear filters, Save, Add to saved filters, Apply outside filter dialog, edit pencil FAB)
  {
    const h = createGoogleContentHarness('https://ads.google.com/aw/campaigns?ocid=777');
    for (const forbidden of [
      'Change status', 'Edit this Ad status', 'Clear filters', 'Save', 'Add to saved filters',
      'Apply', 'Publish', 'Pause', 'Remove', 'Enable', 'Edit', 'Delete'
    ]) {
      assert.throws(
        () => h.api.assertSafeNavigationClick(new FakeEl('button', { attrs: { 'aria-label': forbidden }, text: forbidden })),
        /Đã chặn/,
        `Must block clicking "${forbidden}"`
      );
    }
    const editFab = new FakeEl('material-fab', { attrs: { 'aria-label': 'Edit ad' }, text: 'edit' });
    assert.throws(() => h.api.assertSafeNavigationClick(editFab), /edit FAB|Đã chặn/);
    const filterApply = new FakeEl('material-button');
    filterApply.append(new FakeEl('span', { classes: ['material-icons-extended'], text: 'check' }), new FakeEl('span', { text: 'Apply' }));
    assert.equal(h.api.visibleLabel(filterApply), 'Apply', 'visibleLabel strips .material-icons-extended ligatures');
    assert.doesNotThrow(
      () => h.api.assertSafeNavigationClick(filterApply, { allowFilterDialogApply: true }),
      'Only Apply inside tool-opened filter value dialog is permitted'
    );
    const ligatureSearch = new FakeEl('div', { attrs: { role: 'button' } });
    ligatureSearch.append(new FakeEl('i', { classes: ['material-icon-i'], text: 'search' }), new FakeEl('span', { text: 'Search' }));
    assert.equal(h.api.visibleLabel(ligatureSearch), 'Search', 'visibleLabel strips i.material-icon-i ligature');
    const ligatureShare = new FakeEl('button');
    ligatureShare.append(new FakeEl('material-icon', { text: 'share' }), new FakeEl('span', { text: 'Share' }));
    assert.equal(h.api.visibleLabel(ligatureShare), 'Share', 'visibleLabel strips material-icon ligature');
    const ligatureDone = new FakeEl('material-button');
    ligatureDone.append(new FakeEl('span', { classes: ['material-icons'], text: 'done' }), new FakeEl('span', { text: 'Done' }));
    assert.equal(h.api.visibleLabel(ligatureDone), 'Done', 'visibleLabel strips .material-icons ligature');
    const ligatureClear = new FakeEl('material-button');
    ligatureClear.append(new FakeEl('i', { classes: ['material-icon-i'], text: 'clear_all' }), new FakeEl('span', { text: 'Clear filters' }));
    assert.throws(() => h.api.assertSafeNavigationClick(ligatureClear), /Đã chặn/, 'Forbidden guard still blocks icon-prefixed Clear filters');
  }

  // 12. Fix 5 tests: partially collapsed filter bar (+ N more popup), unremovable chip failure,
  // collapsed drawers (mat-drawer-collapsed), and honest preview status in background.js.

  // 12a. Partially collapsed filter bar: user chip visible as material-chip, tool chip hidden behind "+ 1 more"
  {
    const h = createGoogleContentHarness('https://ads.google.com/aw/ads?campaignId=99000000001&adGroupId=180000000001&ocid=777');
    await h.send({ type: 'MAC_CAPTURE_INIT', settings: {} });

    const filterBar = new FakeEl('inline-filter-bar');
    const predEditor = new FakeEl('predicate-editor');
    predEditor.append(makeChip('Ad status: Enabled').chip);
    const clearFiltersBtn = new FakeEl('material-button', { text: 'Clear filters', visible: false });
    const addSavedBtn = new FakeEl('material-button', { text: 'Add to saved filters', visible: false });
    const closePanelBtn = new FakeEl('material-button', { attrs: { 'aria-label': 'Close filter panel' }, visible: false });
    const toolChipObj = makeChip('Ad ID = 900719925474099301');
    // Simulate real Google Ads DOM delay: chip disappears 600 ms after Delete click.
    let deleteClickedAt = null;
    toolChipObj.delBtn._onClick = () => { deleteClickedAt = h.getClock(); };
    h.onTick((now) => {
      if (deleteClickedAt !== null && now >= deleteClickedAt + 600 && toolChipObj.chip.parentElement) {
        toolChipObj.chip.remove();
      }
    });

    const viewAllDialog = new FakeEl('div', { classes: ['popup-wrapper'], attrs: { role: 'dialog' }, visible: false });
    const predContainer = new FakeEl('div', { classes: ['popup-predicate-container'] });
    const predText = new FakeEl('span', {
      classes: ['view-all-predicate-text'],
      attrs: { role: 'button' },
      onClick: () => {
        viewAllDialog._visible = false;
        predEditor.append(toolChipObj.chip);
        clearFiltersBtn._visible = true;
        addSavedBtn._visible = true;
        closePanelBtn._visible = true;
      }
    });
    predText.append(new FakeEl('span', { classes: ['predicate-lead'], text: 'Ad ID =' }), new FakeEl('b', { text: '900719925474099301' }));
    const closePopupBtn = new FakeEl('material-button', {
      classes: ['close-popup-btn'],
      attrs: { 'aria-label': 'Close' },
      onClick: () => { viewAllDialog._visible = false; }
    });
    predContainer.append(new FakeEl('div', { text: 'Filters' }), predText, closePopupBtn);
    viewAllDialog.append(predContainer);

    const viewAllLabel = new FakeEl('span', {
      classes: ['view-all-label'],
      text: '+ 1 more',
      onClick: () => { viewAllDialog._visible = true; }
    });
    filterBar.append(new FakeEl('span', { classes: ['count-badge'], text: '2' }), predEditor, viewAllLabel, clearFiltersBtn, addSavedBtn, closePanelBtn);
    h.docRoot.append(filterBar, viewAllDialog);

    // Pre-existing user chip is "Ad status: Enabled"; tool added "Ad ID = 900719925474099301"
    h.api.state.filterTracker.captureInitial(['Ad status: Enabled']);
    h.api.state.filterTracker.recordAdded('Ad ID = 900719925474099301');

    const res = await h.send({ type: 'MAC_GOOGLE_CLEAR_TOOL_FILTERS' });
    assert.equal(res.ok, true);
    assert.equal(res.removed, 1, 'Must expand "+ 1 more" popup, enter edit mode, wait for delayed chip removal (~600ms), and count as removed');
    assert.ok(deleteClickedAt !== null && h.getClock() >= deleteClickedAt + 600, 'Must poll until delayed chip disappears');
    assert.equal(viewAllLabel.clickedCount, 1);
    assert.equal(predText.clickedCount, 1);
    assert.equal(clearFiltersBtn.clickedCount, 0, 'Must NEVER click Clear filters');
    assert.equal(addSavedBtn.clickedCount, 0, 'Must NEVER click Add to saved filters');
    assert.equal(closePanelBtn.clickedCount, 1);
    const chipsLeft = predEditor.querySelectorAll('material-chip .content span').map((s) => s.textContent);
    assert.deepEqual(chipsLeft, ['Ad status: Enabled'], 'User chip must remain intact');
  }

  // 12b. Tool chip cannot be found anywhere -> returns ok:false with clear message, never clicks Clear filters
  {
    const h = createGoogleContentHarness('https://ads.google.com/aw/ads?campaignId=99000000001&adGroupId=180000000001&ocid=777');
    await h.send({ type: 'MAC_CAPTURE_INIT', settings: {} });
    const filterBar = new FakeEl('inline-filter-bar');
    const predEditor = new FakeEl('predicate-editor');
    predEditor.append(makeChip('Ad status: Enabled').chip);
    const clearFiltersBtn = new FakeEl('material-button', { text: 'Clear filters' });
    filterBar.append(predEditor, clearFiltersBtn);
    h.docRoot.append(filterBar);

    h.api.state.filterTracker.captureInitial(['Ad status: Enabled']);
    h.api.state.filterTracker.recordAdded('Ad ID = 900719925474099301');

    const res = await h.send({ type: 'MAC_GOOGLE_CLEAR_TOOL_FILTERS' });
    assert.equal(res.ok, false, 'Unremovable tool chip must return ok:false, not silently succeed');
    assert.equal(res.errorCode, 'UI_NOT_FOUND');
    assert.match(res.error, /Không xoá được bộ lọc tool đã thêm: "Ad ID = 900719925474099301"/);
    assert.equal(clearFiltersBtn.clickedCount, 0, 'Must NEVER click Clear filters when chip is missing');
  }

  // 12c. Collapsed drawers (mat-drawer-collapsed) must NOT be treated as open
  {
    const h = createGoogleContentHarness('https://ads.google.com/aw/ads?campaignId=99000000001&adGroupId=180000000001&ocid=777');
    await h.send({ type: 'MAC_CAPTURE_INIT', settings: {} });
    for (let i = 0; i < 4; i++) {
      // Non-zero rect (visible: true), but collapsed via mat-drawer-collapsed, with NO close FAB.
      const collapsed = new FakeEl('material-drawer', { classes: ['slidealog', 'mat-drawer-collapsed'], visible: true });
      collapsed.append(new FakeEl('div', { classes: ['slidealog-body'], text: `Collapsed drawer ${i}` }));
      h.docRoot.append(collapsed);
    }

    const res = await h.send({ type: 'MAC_GOOGLE_CLOSE_DRAWER' });
    assert.equal(res.ok, true);
    assert.equal(res.closed, false, 'Collapsed drawers with mat-drawer-collapsed must not trigger close or throw');

    // Adding one real open drawer (no mat-drawer-collapsed) closes only that drawer cleanly
    const openDrawer = new FakeEl('material-drawer', { classes: ['slidealog', 'slidealog-size-full'], visible: true });
    const closeFab = new FakeEl('material-fab', {
      classes: ['slidealog-close-icon'],
      attrs: { 'aria-label': 'Close' },
      onClick: () => { openDrawer.classes.push('mat-drawer-collapsed'); }
    });
    openDrawer.append(closeFab);
    h.docRoot.append(openDrawer);
    const closeOpen = await h.send({ type: 'MAC_GOOGLE_CLOSE_DRAWER' });
    assert.equal(closeOpen.ok, true);
    assert.equal(closeOpen.closed, true);
    assert.equal(closeFab.clickedCount, 1);
  }

  // 12d. background.js honest preview status: in-progress, stopped, real error, and cleanup warning preservation
  {
    // (1) In-progress status shows "Đang lấy link Share… (chưa xong)", then succeeds while surfacing cleanup warning without dropping link
    const warnText = 'Không xoá được bộ lọc tool đã thêm: "Ad ID = 900719925474099301". Hãy xoá tay chip này trên bảng.';
    const ctxOk = makeBgContext(async (_tabId, msg) => {
      if (msg.type === 'MAC_CAPTURE_INIT') return { ok: true, version: '6.9.0' };
      if (msg.type === 'MAC_ENTITY_PREPARE') return { ok: true, snapshot: { name: msg.name, scrollTop: 0 } };
      if (msg.type === 'MAC_GOOGLE_GET_AD_SHARE_LINK') return { ok: true, link: fakeShareUrl, cleanupWarning: warnText };
      return { ok: true };
    });
    await ctxOk.runCapture({ id: 1, url: 'https://ads.google.com/aw/campaigns?ocid=999&euid=111&__u=222&uscid=888&__c=333&authuser=0' }, {
      googleReportTree: singleAdTree,
      googleTypes: { SEM: true },
      googleLevels: { campaign: false, adgroup: false, ad: true, preview: true },
      googleEnabledOnly: true
    });
    const inProgressStatus = ctxOk.statuses.find((s) => s.result?.mappings?.some((m) => m.previewError === 'Đang lấy link Share… (chưa xong)'));
    assert.ok(inProgressStatus, 'Intermediate status must show honest in-progress previewError before Share completes');
    assert.ok(inProgressStatus.result.report.includes('Đang lấy link Share… (chưa xong)'));
    const doneStatus = ctxOk.statuses.find((s) => s.state === 'done');
    assert.ok(doneStatus);
    assert.equal(doneStatus.result.mappings[0].previewLink, fakeShareUrl, 'Cleanup warning must not fail already-obtained share link');
    assert.equal(doneStatus.result.mappings[0].previewError, '');
    assert.ok(doneStatus.message.includes(warnText), 'Final status message must surface cleanup warning');

    // (2) Stopped during Share link step -> record.previewError === "Đã dừng trước khi lấy xong link"
    const ctxStop = makeBgContext(async (_tabId, msg) => {
      if (msg.type === 'MAC_CAPTURE_INIT') return { ok: true, version: '6.9.0' };
      if (msg.type === 'MAC_ENTITY_PREPARE') return { ok: true, snapshot: { name: msg.name, scrollTop: 0 } };
      if (msg.type === 'MAC_GOOGLE_GET_AD_SHARE_LINK') throw new Error('__MAC_STOPPED__');
      return { ok: true };
    });
    await ctxStop.runCapture({ id: 1, url: 'https://ads.google.com/aw/campaigns?ocid=999&euid=111&__u=222&uscid=888&__c=333&authuser=0' }, {
      googleReportTree: singleAdTree,
      googleTypes: { SEM: true },
      googleLevels: { campaign: false, adgroup: false, ad: true, preview: true },
      googleEnabledOnly: true
    });
    const stoppedStatus = ctxStop.statuses.find((s) => s.state === 'stopped');
    assert.ok(stoppedStatus);
    assert.equal(stoppedStatus.result.mappings[0].previewError, 'Đã dừng trước khi lấy xong link');
    assert.ok(stoppedStatus.result.report.includes('Đã dừng trước khi lấy xong link'));

    // (3) Real error during Share link step -> record.previewError has exact real error message
    const realPreviewErr = 'Lọc Ad ID = 900719925474099301 không trả về hàng quảng cáo nào trên bảng Ads.';
    const ctxErr = makeBgContext(async (_tabId, msg) => {
      if (msg.type === 'MAC_CAPTURE_INIT') return { ok: true, version: '6.9.0' };
      if (msg.type === 'MAC_ENTITY_PREPARE') return { ok: true, snapshot: { name: msg.name, scrollTop: 0 } };
      if (msg.type === 'MAC_GOOGLE_GET_AD_SHARE_LINK') return { ok: false, error: realPreviewErr, noRetry: true, errorCode: 'ENTITY_NOT_FOUND' };
      return { ok: true };
    });
    await ctxErr.runCapture({ id: 1, url: 'https://ads.google.com/aw/campaigns?ocid=999&euid=111&__u=222&uscid=888&__c=333&authuser=0' }, {
      googleReportTree: singleAdTree,
      googleTypes: { SEM: true },
      googleLevels: { campaign: false, adgroup: false, ad: true, preview: true },
      googleEnabledOnly: true
    });
    const errStatus = ctxErr.statuses.find((s) => s.state === 'error');
    assert.ok(errStatus);
    assert.equal(errStatus.result.mappings[0].previewError, realPreviewErr);
    assert.ok(errStatus.result.report.includes(realPreviewErr));
  }

  // 13. Fix 6 tests: value dialog with separate childNodes (no whitespace between "Ad ID" and "Value"),
  // close icon in between, outer role="dialog" wrapper, and unrelated "Turn off ad blockers" dialog.
  {
    const h = createGoogleContentHarness('https://ads.google.com/aw/ads?campaignId=99000000001&adGroupId=180000000001&ocid=777');
    await h.send({ type: 'MAC_CAPTURE_INIT', settings: {} });

    // Helper attaching real-DOM-style childNodes with ZERO whitespace text nodes between elements.
    const withTightChildNodes = (el, kids) => {
      el.append(...kids);
      el.childNodes = kids;
      return el;
    };
    const textNode = (value) => ({ nodeType: 3, nodeValue: value });

    const filterBar = new FakeEl('inline-filter-bar');
    const predEditor = new FakeEl('predicate-editor');
    predEditor.append(makeChip('Ad status: Enabled').chip);
    const fieldSearch = new FakeEl('input', { attrs: { role: 'combobox', placeholder: 'Search', 'aria-label': 'Add filter' }, visible: false });
    const adIdMenuItem = new FakeEl('material-select-item', { attrs: { role: 'menuitem' }, text: 'Ad ID', visible: false });

    // Unrelated visible dialogs on the page: "Turn off ad blockers" + empty popup-wrapper
    const adBlockerDialog = new FakeEl('div', { attrs: { role: 'dialog' }, text: 'Turn off ad blockers' });
    const emptyPopupDialog = new FakeEl('div', { classes: ['popup-wrapper'], attrs: { role: 'dialog' } });

    // Outer role="dialog" wrapping the real inner div[role="dialog"].popup-wrapper!
    const outerWrapperDialog = new FakeEl('div', { attrs: { role: 'dialog' }, visible: false });
    const innerValueDialog = new FakeEl('div', { classes: ['popup-wrapper', 'mixin', 'shadow', 'visible'], attrs: { role: 'dialog' } });
    const headerEl = new FakeEl('div');
    headerEl.childNodes = [textNode('Ad ID')];
    const closeIcon = new FakeEl('i', { classes: ['material-icon-i'] });
    closeIcon.childNodes = [textNode('close')];
    const closeBtn = withTightChildNodes(
      new FakeEl('material-button', { attrs: { 'aria-label': 'Close' }, onClick: () => { outerWrapperDialog._visible = false; } }),
      [closeIcon]
    );
    const valueLabelEl = new FakeEl('div');
    valueLabelEl.childNodes = [textNode('Value')];
    const valueInput = new FakeEl('input', { classes: ['input', 'input-area'], attrs: { type: 'text', inputmode: 'decimal' } });
    const applyBtn = new FakeEl('material-button', {
      attrs: { 'aria-label': 'Apply', 'aria-disabled': 'false' },
      onClick: () => {
        outerWrapperDialog._visible = false;
        predEditor.append(makeChip(`Ad ID = ${valueInput.value}`).chip);
        adRow._visible = true;
      }
    });
    applyBtn.childNodes = [textNode('Apply')];
    withTightChildNodes(innerValueDialog, [headerEl, closeBtn, valueLabelEl, valueInput, applyBtn]);
    withTightChildNodes(outerWrapperDialog, [innerValueDialog]);

    // Confirm why old visibleLabel failed: it glued "Ad ID" + "Value" + "Apply" with no spaces!
    assert.equal(h.api.visibleLabel(innerValueDialog), 'Ad IDValueApply');
    assert.equal(h.api.blockText(innerValueDialog), 'Ad ID Value Apply');

    adIdMenuItem._onClick = () => {
      fieldSearch._visible = false;
      adIdMenuItem._visible = false;
      outerWrapperDialog._visible = true;
    };
    const addFilterBtn = new FakeEl('material-button', {
      classes: ['add-filter-btn'],
      onClick: () => { fieldSearch._visible = true; adIdMenuItem._visible = true; }
    });
    addFilterBtn.append(new FakeEl('i', { classes: ['material-icon-i'], text: 'filter_list' }), new FakeEl('span', { text: 'Add filter' }));
    filterBar.append(predEditor, addFilterBtn);

    const previewDrawer = new FakeEl('material-drawer', { classes: ['slidealog', 'slidealog-size-full'], visible: false });
    const shareDialog = new FakeEl('div', { attrs: { role: 'dialog' }, text: 'Share preview', visible: false });
    const urlContainer = new FakeEl('div', { classes: ['shareable-url-container'] });
    urlContainer.append(new FakeEl('span', { classes: ['shareable-url'], text: fakeShareUrl }));
    const doneBtn = new FakeEl('material-button', { classes: ['done'], text: 'Done', onClick: () => { shareDialog._visible = false; } });
    shareDialog.append(urlContainer, doneBtn);
    const shareBtn = new FakeEl('button', { classes: ['share-preview-button'], text: 'Share', onClick: () => { shareDialog._visible = true; } });
    const drawerCloseFab = new FakeEl('material-fab', { classes: ['slidealog-close-icon'], attrs: { 'aria-label': 'Close' }, onClick: () => { previewDrawer._visible = false; } });
    previewDrawer.append(new FakeEl('div', { text: 'Preview' }), shareBtn, drawerCloseFab);

    const adRow = new FakeEl('div', { attrs: { role: 'row' }, visible: false });
    const adCell = new FakeEl('ess-cell', { attrs: { essfield: 'ad' } });
    adCell.append(new FakeEl('a', { classes: ['preview-ads-link'], text: 'Preview ads', onClick: () => { previewDrawer._visible = true; } }));
    adRow.append(adCell);

    h.docRoot.append(adBlockerDialog, emptyPopupDialog, filterBar, fieldSearch, adIdMenuItem, outerWrapperDialog, previewDrawer, shareDialog, adRow);

    // Direct finder check: only the INNERMOST Ad ID dialog is selected (drops outer wrapper & unrelated dialogs)
    outerWrapperDialog._visible = true;
    const foundDialogs = h.api.findAdIdValueDialogs();
    assert.equal(foundDialogs.length, 1);
    assert.equal(foundDialogs[0], innerValueDialog, 'Must select innermost Ad ID value dialog, not outer role=dialog wrapper');
    outerWrapperDialog._visible = false;

    // Full getAdShareLink succeeds cleanly on this DOM
    await h.send({ type: 'MAC_GOOGLE_INIT_FILTERS' });
    const shareRes = await h.send({ type: 'MAC_GOOGLE_GET_AD_SHARE_LINK', campaignId: '99000000001', adGroupId: '180000000001', adId: '900719925474099301' });
    assert.equal(shareRes.ok, true, `Expected full getAdShareLink to succeed, got: ${shareRes.error}`);
    assert.equal(shareRes.link, fakeShareUrl);
    const chipsAfter = predEditor.querySelectorAll('material-chip .content span').map((s) => s.textContent);
    assert.deepEqual(chipsAfter, ['Ad status: Enabled']);

    // Diagnostic timeout message includes what visible dialogs were seen (e.g. "Turn off ad blockers")
    adIdMenuItem._onClick = () => { fieldSearch._visible = false; adIdMenuItem._visible = false; };
    await h.send({ type: 'MAC_CAPTURE_INIT', settings: { maxLoadWaitMs: 2000 } });
    const timeoutRes = await h.send({ type: 'MAC_GOOGLE_GET_AD_SHARE_LINK', campaignId: '99000000001', adGroupId: '180000000001', adId: '900719925474099301' });
    assert.equal(timeoutRes.ok, false);
    assert.equal(timeoutRes.errorCode, 'UI_NOT_FOUND');
    assert.match(timeoutRes.error, /Không tìm thấy hộp thoại nhập giá trị bộ lọc "Ad ID" trên Google Ads\. \(Thấy 2 dialog:.*Turn off ad blockers/);
  }

  // 14. Fix 7 tests: Meta export with generic status/type columns is NOT misclassified as Google
  {
    const metaFullWithGenericCols = [
      ['Campaign name', 'Campaign ID', 'Campaign status', 'Ad set name', 'Ad set ID', 'Ad set status', 'Ad name', 'Ad ID', 'Ad status', 'Ad type'],
      ['Fake Meta Brand', '111000000000001', 'ACTIVE', 'Fake Meta Ad Set', '222000000000001', 'ACTIVE', 'Fake Meta Ad 1', '333000000000001', 'ACTIVE', 'Link Ad']
    ];
    assert.equal(GoogleAdsReport.detectReportPlatform(metaFullWithGenericCols), 'meta');
    assert.equal(GoogleAdsReport.looksLikeMetaHeaders(metaFullWithGenericCols[0]), true);
    assert.throws(
      () => GoogleAdsReport.parseGoogleReports([{ name: 'meta_full.xlsx', rows: metaFullWithGenericCols }]),
      /file export Meta Ads/i,
      'Google panel still rejects Meta export containing generic status/type columns'
    );

    // Popup Meta import path (same check as popup.js #importFile handler + buildCaptureTree) succeeds without throwing
    const popupSource = source('popup.js');
    const popupImportCtx = {};
    vm.runInNewContext(popupSource.slice(popupSource.indexOf('const cleanHeader ='), popupSource.indexOf('function walkTree(')), popupImportCtx);
    assert.notEqual(GoogleAdsReport.detectReportPlatform(metaFullWithGenericCols), 'google');
    const metaTree = popupImportCtx.buildCaptureTree(metaFullWithGenericCols);
    assert.equal(metaTree.length, 1);
    assert.equal(metaTree[0].name, 'Fake Meta Brand');
    assert.equal(metaTree[0].children[0].name, 'Fake Meta Ad Set');
    assert.equal(metaTree[0].children[0].children[0].name, 'Fake Meta Ad 1');

    // Meta campaign-only export (Campaign name, Campaign ID, Campaign status) -> 'meta'
    const metaCampaignOnly = [
      ['Campaign name', 'Campaign ID', 'Campaign status'],
      ['Fake Meta Campaign Only', '111000000000002', 'ACTIVE']
    ];
    assert.equal(GoogleAdsReport.detectReportPlatform(metaCampaignOnly), 'meta');
    assert.equal(GoogleAdsReport.looksLikeMetaHeaders(metaCampaignOnly[0]), true);
    assert.throws(
      () => GoogleAdsReport.parseGoogleReports([{ name: 'meta_camp.xlsx', rows: metaCampaignOnly }]),
      /file export Meta Ads/i
    );

    // Meta Vietnamese headers (full + campaign-only) -> 'meta'
    const metaViFull = [
      ['Tên chiến dịch', 'ID chiến dịch', 'Campaign status', 'Tên nhóm quảng cáo', 'ID nhóm quảng cáo', 'Tên quảng cáo', 'Ad status'],
      ['Chiến dịch giả', '111000000000003', 'ACTIVE', 'Nhóm giả', '222000000000003', 'Quảng cáo giả', 'ACTIVE']
    ];
    assert.equal(GoogleAdsReport.detectReportPlatform(metaViFull), 'meta');
    assert.equal(GoogleAdsReport.looksLikeMetaHeaders(metaViFull[0]), true);
    const metaViCampOnly = [
      ['Tên chiến dịch', 'ID chiến dịch', 'Trạng thái chiến dịch'],
      ['Chiến dịch giả 2', '111000000000004', 'ACTIVE']
    ];
    assert.equal(GoogleAdsReport.detectReportPlatform(metaViCampOnly), 'meta');
    assert.equal(GoogleAdsReport.looksLikeMetaHeaders(metaViCampOnly[0]), true);

    // Meta header row not at row 0 (within first 10 rows) -> 'meta'
    const metaDelayedHeader = [
      ['Meta Ads Report'],
      ['Dec 1 - Dec 24, 2026'],
      [],
      ['Campaign name', 'Campaign ID', 'Campaign status', 'Ad set name', 'Ad status'],
      ['Fake Delayed Meta', '111000000000005', 'ACTIVE', 'Fake Delayed Ad Set', 'ACTIVE']
    ];
    assert.equal(GoogleAdsReport.detectReportPlatform(metaDelayedHeader), 'meta');

    // Both META_STRONG and GOOGLE_STRONG present -> 'unknown' (does not block either parser prematurely)
    const mixedStrong = [
      ['Campaign ID', 'Ad set name', 'Ad group ID', 'Campaign status'],
      ['99000000001', 'Mixed Set', '180000000001', 'Enabled']
    ];
    assert.equal(GoogleAdsReport.detectReportPlatform(mixedStrong), 'unknown');
    assert.equal(GoogleAdsReport.looksLikeMetaHeaders(mixedStrong[0]), false);

    // Google Campaign / Ad group / Ad reports (including Campaign report without Campaign type) -> still 'google'
    assert.equal(GoogleAdsReport.detectReportPlatform(CAMPAIGN_REPORT_ROWS), 'google');
    assert.equal(GoogleAdsReport.detectReportPlatform(ADGROUP_REPORT_ROWS), 'google');
    assert.equal(GoogleAdsReport.detectReportPlatform(AD_REPORT_ROWS), 'google');
    assert.equal(GoogleAdsReport.looksLikeMetaHeaders(CAMPAIGN_REPORT_ROWS[2]), false);
    assert.equal(GoogleAdsReport.looksLikeMetaHeaders(ADGROUP_REPORT_ROWS[2]), false);
    assert.equal(GoogleAdsReport.looksLikeMetaHeaders(AD_REPORT_ROWS[2]), false);
    const googleCampNoType = [
      ['Campaign report'],
      ['Dec 1 - Dec 24, 2026'],
      ['Campaign', 'Campaign ID', 'Campaign status'],
      ['Fake Google NoType', '99000000055', 'Enabled']
    ];
    assert.equal(GoogleAdsReport.detectReportPlatform(googleCampNoType), 'google');
    assert.equal(GoogleAdsReport.looksLikeMetaHeaders(googleCampNoType[2]), false);
  }

  // 15. Fix 8 tests: webhook fetch uses credentials:'omit' (popup testWebhook + background uploadThroughWebhook)
  // and non-JSON HTML responses append trimmed <title> (max 80 chars).
  {
    const longTitle = `   ${'Apps Script Multi-Account Error '.repeat(4)}   `;
    const expectedTitle = longTitle.replace(/\s+/g, ' ').trim().slice(0, 80);
    const htmlWithTitle = `<!doctype html><html><head><title>\n${longTitle}\n</title></head><body>Oops</body></html>`;

    // (a) popup.js: appsScriptNonJsonMessage + testWebhook
    const popupSrc = source('popup.js');
    const popupFetchCalls = [];
    const elements = {
      webhookUrl: { value: 'https://script.google.com/macros/s/FAKE_DEPLOY_ID/exec' },
      webhookToken: { value: 'fake-token' },
      driveStatus: { textContent: '' },
      connect: { textContent: '' }
    };
    const popupWebhookCtx = {
      URL,
      $: (id) => elements[id],
      setDriveConnected: () => {},
      showError: () => {},
      fetch: async (url, init) => {
        popupFetchCalls.push({ url, init });
        return { ok: true, status: 200, url, text: async () => htmlWithTitle };
      }
    };
    vm.runInNewContext(
      popupSrc.slice(popupSrc.indexOf('function normalizedWebhookUrl('), popupSrc.indexOf('const cleanHeader =')),
      popupWebhookCtx
    );
    vm.runInNewContext(
      popupSrc.slice(popupSrc.indexOf('async function testWebhook('), popupSrc.indexOf('async function closeToolPanel(')),
      popupWebhookCtx
    );
    const testOk = await popupWebhookCtx.testWebhook(false);
    assert.equal(testOk, false);
    assert.equal(popupFetchCalls.length, 1);
    assert.equal(popupFetchCalls[0].init.credentials, 'omit', 'popup testWebhook must send credentials:"omit"');
    assert.equal(popupFetchCalls[0].init.redirect, 'follow');
    assert.ok(elements.driveStatus.textContent.includes(expectedTitle), 'popup appsScriptNonJsonMessage must append trimmed <title> (max 80 chars)');
    assert.ok(!elements.driveStatus.textContent.includes(longTitle.trim()), 'popup <title> must be truncated to 80 chars');

    // (b) background.js: appsScriptNonJsonMessage + uploadThroughWebhook
    const bgFetchCalls = [];
    const bgWebhookCtx = {
      URL,
      URLSearchParams,
      uploadQueue: Promise.resolve(),
      fetch: async (url, init) => {
        bgFetchCalls.push({ url, init });
        return { ok: true, status: 200, url, text: async () => htmlWithTitle };
      }
    };
    vm.runInNewContext(
      bgSource.slice(bgSource.indexOf('function normalizedWebhookUrl('), bgSource.indexOf('function formatLine(')),
      bgWebhookCtx
    );
    await assert.rejects(
      bgWebhookCtx.uploadThroughWebhook('data:image/png;base64,AA==', 'test.png', {
        webhookUrl: 'https://script.google.com/macros/s/FAKE_DEPLOY_ID/exec',
        webhookToken: 'fake-token'
      }),
      (err) => err.message.includes('HTTP 200') && err.message.includes(expectedTitle)
    );
    assert.equal(bgFetchCalls.length, 1);
    assert.equal(bgFetchCalls[0].init.credentials, 'omit', 'background uploadThroughWebhook must send credentials:"omit"');
    assert.equal(bgFetchCalls[0].init.redirect, 'follow');
  }

  // 16. Meta manual entry: Name + ID boxes per level (pairing, validation, session save/restore,
  // disabled state, updateManualListsFromTree, background job building, fingerprint, HTML uniqueness).
  {
    const popupHtml = source('popup.html');
    const htmlIds = [...popupHtml.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(htmlIds.length, new Set(htmlIds).size, 'All id attributes in popup.html must be unique');
    const notePos = popupHtml.indexOf('<p class="output-note">Kết quả được giữ trong khung Copy; tool không tự tải file TXT.</p>');
    const blockPos = popupHtml.indexOf('id="manualEntryBlock"');
    const googlePos = popupHtml.indexOf('id="googlePanel"');
    assert.ok(notePos > 0 && blockPos > notePos, 'manualEntryBlock must appear directly below the Copy output-note');
    for (const id of ['targetCampaigns', 'targetCampaignIds', 'targetAdsets', 'targetAdsetIds', 'targetAds', 'targetAdIds']) {
      assert.ok(popupHtml.indexOf(`id="${id}"`) > blockPos, `#${id} must be inside #manualEntryBlock`);
    }
    assert.ok(googlePos > 0, 'Google panel remains intact');

    // Load popup manual-entry & session helpers in an isolated VM
    const popupSrc = source('popup.js');
    const fakeFields = {
      targetCampaigns: { value: '', disabled: false },
      targetCampaignIds: { value: '', disabled: false },
      targetAdsets: { value: '', disabled: false },
      targetAdsetIds: { value: '', disabled: false },
      targetAds: { value: '', disabled: false },
      targetAdIds: { value: '', disabled: false },
      includeCampaign: { checked: true },
      includeAdset: { checked: true },
      captureAdImage: { checked: true },
      captureAdPreview: { checked: true },
      sessionHint: { textContent: '' },
      importStatus: { textContent: '' }
    };
    const popupCtx = {
      structuredClone,
      $: (id) => fakeFields[id],
      document: { querySelectorAll: () => [] },
      renderCaptureTree: () => {},
      treeCounts: () => ({ campaign: 0, adset: 0, ad: 0 }),
      captureTree: [],
      importedTree: [],
      activeSessionId: 'session1',
      captureSessions: {}
    };
    vm.runInNewContext(
      popupSrc.slice(popupSrc.indexOf('function emptySession('), popupSrc.indexOf('async function saveSessions(')),
      popupCtx
    );
    vm.runInNewContext(
      popupSrc.slice(popupSrc.indexOf('function updateManualListsFromTree('), popupSrc.indexOf('async function saveCaptureTree(')),
      popupCtx
    );
    vm.runInNewContext(
      popupSrc.slice(popupSrc.indexOf('function navigationTree('), popupSrc.indexOf('function setDriveConnected(')),
      popupCtx
    );

    const plain = (value) => JSON.parse(JSON.stringify(value));

    // (a) Pairing & validation rules
    assert.deepEqual(
      plain(popupCtx.parseManualPairs('Fake Camp A\nFake Camp B\nFake Camp C', ' 120200000000000001 \n\n120200000000000003', 'Campaign')),
      [
        { name: 'Fake Camp A', id: '120200000000000001' },
        { name: 'Fake Camp B', id: '' },
        { name: 'Fake Camp C', id: '120200000000000003' }
      ],
      'Blank ID line in the middle preserves alignment for subsequent rows'
    );
    assert.deepEqual(
      plain(popupCtx.parseManualPairs('Fake Camp A\n\nFake Camp B', '120200000000000001\n\n', 'Campaign')),
      [
        { name: 'Fake Camp A', id: '120200000000000001' },
        { name: 'Fake Camp B', id: '' }
      ]
    );
    assert.throws(
      () => popupCtx.parseManualPairs('Fake Camp A\n\nFake Camp C', '120200000000000001\n120200000000000002\n120200000000000003', 'Campaign'),
      /Dòng 2 ô ID Campaign có ID nhưng thiếu tên\./,
      'ID on a row with empty name must fail with exact Vietnamese error'
    );
    assert.throws(
      () => popupCtx.parseManualPairs('Fake Ad 1', '120200000000000001\n120200000000000002', 'Ad'),
      /Dòng 2 ô ID Ad có ID nhưng thiếu tên\./,
      'More ID lines than name lines must fail with exact Vietnamese error'
    );
    assert.throws(
      () => popupCtx.parseManualPairs('Fake Ad set 1', '1202abc999', 'Ad set'),
      /chỉ được chứa chữ số/,
      'Non-digit ID must fail validation'
    );

    // (b) Session save/restore & disabled state sync & updateManualListsFromTree
    popupCtx.captureSessions.session1 = { ...popupCtx.emptySession(1) };
    fakeFields.targetCampaigns.value = 'Fake Camp A\nFake Camp B';
    fakeFields.targetCampaignIds.value = '120200000000000001\n';
    fakeFields.targetAdsets.value = 'Fake AdSet 1';
    fakeFields.targetAdsetIds.value = '120200000000000010';
    fakeFields.targetAds.value = 'Fake Ad 1';
    fakeFields.targetAdIds.value = '120200000000000100';
    fakeFields.includeCampaign.checked = false;
    fakeFields.captureAdImage.checked = false;
    fakeFields.captureAdPreview.checked = false;
    popupCtx.syncFormToSession();
    assert.equal(popupCtx.captureSessions.session1.targetCampaignIds, '120200000000000001\n');
    assert.equal(popupCtx.captureSessions.session1.targetAdsetIds, '120200000000000010');
    assert.equal(popupCtx.captureSessions.session1.targetAdIds, '120200000000000100');

    // Clear fields, then restore from session -> values and disabled flags restored for BOTH Name and ID boxes
    for (const k of ['targetCampaigns', 'targetCampaignIds', 'targetAdsets', 'targetAdsetIds', 'targetAds', 'targetAdIds']) fakeFields[k].value = '';
    popupCtx.syncSessionToForm();
    assert.equal(fakeFields.targetCampaignIds.value, '120200000000000001\n');
    assert.equal(fakeFields.targetAdsetIds.value, '120200000000000010');
    assert.equal(fakeFields.targetAdIds.value, '120200000000000100');
    assert.equal(fakeFields.targetCampaigns.disabled, true);
    assert.equal(fakeFields.targetCampaignIds.disabled, true, 'Campaign ID box disabled when includeCampaign unchecked');
    assert.equal(fakeFields.targetAdsets.disabled, false);
    assert.equal(fakeFields.targetAdsetIds.disabled, false);
    assert.equal(fakeFields.targetAds.disabled, true);
    assert.equal(fakeFields.targetAdIds.disabled, true, 'Ad ID box disabled when neither image nor preview checked');

    // updateManualListsFromTree populates BOTH name and ID boxes in tree order
    popupCtx.captureTree = [
      {
        level: 'campaign', name: 'Tree Camp 1', id: '120200000000000011',
        children: [{
          level: 'adset', name: 'Tree Set 1', id: '120200000000000022',
          children: [{ level: 'ad', name: 'Tree Ad 1', id: '120200000000000033', children: [] }]
        }]
      }
    ];
    popupCtx.updateManualListsFromTree();
    assert.equal(fakeFields.targetCampaigns.value, 'Tree Camp 1');
    assert.equal(fakeFields.targetCampaignIds.value, '120200000000000011');
    assert.equal(fakeFields.targetAdsets.value, 'Tree Set 1');
    assert.equal(fakeFields.targetAdsetIds.value, '120200000000000022');
    assert.equal(fakeFields.targetAds.value, 'Tree Ad 1');
    assert.equal(fakeFields.targetAdIds.value, '120200000000000033');

    // sessionSettings builds aligned manualTargets & arrays for enabled levels
    popupCtx.captureSessions.session1 = {
      ...popupCtx.emptySession(1),
      targetCampaigns: 'Fake Camp A\nFake Camp B',
      targetCampaignIds: '120200000000000001\n',
      targetAdsets: 'Fake Set 1',
      targetAdsetIds: '120200000000000002',
      targetAds: 'Fake Ad 1',
      targetAdIds: '120200000000000003'
    };
    const metaSettings = plain(popupCtx.sessionSettings({ platform: 'meta', captureMode: 'auto', filenamePrefix: 'MetaAds' }, 'session1', 0));
    assert.deepEqual(metaSettings.targetCampaigns, ['Fake Camp A', 'Fake Camp B']);
    assert.deepEqual(metaSettings.targetCampaignIds, ['120200000000000001', '']);
    assert.deepEqual(metaSettings.manualTargets.campaign, [
      { name: 'Fake Camp A', id: '120200000000000001' },
      { name: 'Fake Camp B', id: '' }
    ]);

    // (c) background.js: manual jobs include id, legacy name-only still works, fingerprint changes on ID edit, MAC_SELECT_TARGET_ENTITY receives id
    const manualBgSent = [];
    const metaBgCtx = makeBgContext(async (_tabId, msg) => {
      manualBgSent.push(msg);
      if (msg.type === 'MAC_CAPTURE_INIT') return { ok: true, version: '6.9.0' };
      return { ok: true, snapshot: { name: msg.name || 'Fake Camp A', scrollTop: 0 } };
    }, 'https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=123456');

    const builtFromPairs = plain(metaBgCtx.buildManualMetaJobs(metaSettings));
    assert.equal(builtFromPairs.length, 4);
    assert.deepEqual(builtFromPairs[0], { level: 'campaign', label: 'Campaign', name: 'Fake Camp A', id: '120200000000000001', depth: 0 });
    assert.deepEqual(builtFromPairs[1], { level: 'campaign', label: 'Campaign', name: 'Fake Camp B', id: '', depth: 0 });
    assert.deepEqual(builtFromPairs[2], { level: 'adset', label: 'Ad set', name: 'Fake Set 1', id: '120200000000000002', depth: 0 });
    assert.deepEqual(builtFromPairs[3], { level: 'ad', label: 'Ad', name: 'Fake Ad 1', id: '120200000000000003', depth: 0 });

    const builtLegacy = plain(metaBgCtx.buildManualMetaJobs({ targetCampaigns: ['Legacy Camp'] }));
    assert.deepEqual(builtLegacy, [{ level: 'campaign', label: 'Campaign', name: 'Legacy Camp', id: '', depth: 0 }]);

    const metaUrl = 'https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=123456';
    const fpManualA = await metaBgCtx.captureFingerprint(metaSettings, metaUrl);
    const changedSettings = {
      ...metaSettings,
      targetCampaignIds: ['120200000000000099', ''],
      manualTargets: { ...metaSettings.manualTargets, campaign: [{ name: 'Fake Camp A', id: '120200000000000099' }, { name: 'Fake Camp B', id: '' }] }
    };
    const fpManualB = await metaBgCtx.captureFingerprint(changedSettings, metaUrl);
    assert.notEqual(fpManualA, fpManualB, 'Checkpoint fingerprint must change when a manual ID changes');

    await metaBgCtx.runCapture({ id: 1, url: metaUrl }, {
      ...metaSettings,
      captureAdPreview: false
    });
    const selectCalls = manualBgSent.filter((m) => m.type === 'MAC_SELECT_TARGET_ENTITY');
    assert.equal(selectCalls.length, 4);
    assert.equal(selectCalls[0].id, '120200000000000001');
    assert.equal(selectCalls[1].id, '');
    assert.equal(selectCalls[2].id, '120200000000000002');
    assert.equal(selectCalls[3].id, '120200000000000003');
  }
}

module.exports = { runGoogleReportTests };
