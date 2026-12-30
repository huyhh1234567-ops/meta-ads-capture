(() => {
  const GOOGLE_TYPE_ORDER = ['SEM', 'Video', 'Demand Gen', 'Display', 'PMax', 'Khác'];
  const SUPPORTED_GOOGLE_TYPES = ['SEM'];
  const GOOGLE_LEVELS = ['campaign', 'adgroup', 'ad', 'preview'];
  const LEVEL_LABELS = { campaign: 'Campaign', adgroup: 'Ad group', adset: 'Ad group', ad: 'Ad' };
  const NOTHING_SELECTED_ERROR = 'Hãy chọn ít nhất một loại campaign và một cấp.';

  function cleanHeader(value) {
    return String(value ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function cleanCell(value) {
    const trimmed = String(value ?? '').trim();
    return trimmed === '--' ? '' : trimmed;
  }

  function cleanId(value) {
    return cleanCell(value);
  }

  const STRICT_STATUS_VALUES = new Set(['enabled', 'paused', 'removed']);

  function normalizeStatus(raw) {
    const lower = cleanCell(raw).toLowerCase();
    if (!lower) return '';
    if (lower === 'enabled') return 'enabled';
    if (lower === 'paused') return 'paused';
    if (lower === 'removed') return 'removed';
    return lower;
  }

  function normalizeGenericStatusFallback(raw) {
    const lower = normalizeStatus(raw);
    return STRICT_STATUS_VALUES.has(lower) ? lower : '';
  }

  function classifyCampaignType(rawValue) {
    const raw = cleanCell(rawValue).replace(/\s+/g, ' ');
    const lower = raw.toLowerCase();
    if (!lower) return { type: 'Khác', rawType: '' };
    if (lower === 'search') return { type: 'SEM', rawType: raw };
    if (lower === 'demand gen' || lower === 'discovery') return { type: 'Demand Gen', rawType: raw };
    if (lower === 'video' || lower === 'in-stream video' || (lower.includes('video') && !lower.includes('demand gen'))) {
      return { type: 'Video', rawType: raw };
    }
    if (lower === 'display') return { type: 'Display', rawType: raw };
    if (lower === 'performance max') return { type: 'PMax', rawType: raw };
    return { type: 'Khác', rawType: raw };
  }

  function compareNumericId(a, b) {
    const left = cleanId(a);
    const right = cleanId(b);
    if (left === right) return 0;
    const leftDigits = /^\d+$/.test(left);
    const rightDigits = /^\d+$/.test(right);
    if (leftDigits && rightDigits) {
      const l = left.replace(/^0+/, '') || '0';
      const r = right.replace(/^0+/, '') || '0';
      if (l.length !== r.length) return l.length - r.length;
      return l < r ? -1 : l > r ? 1 : 0;
    }
    return left.localeCompare(right);
  }

  function formatAdCode(index) {
    return `Ad${String(index).padStart(2, '0')}`;
  }

  function safeSegment(value, maxLen = 60) {
    return String(value ?? '')
      .replace(/[\\/:*?"<>|]+/g, '-')
      .replace(/\s+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, maxLen) || 'item';
  }

  function buildGoogleFilename(job, { preview = false } = {}) {
    const typePart = safeSegment(job.type || 'SEM', 24);
    const campaignPart = safeSegment(job.campaignName || job.name || 'Campaign', 60);
    if (job.level === 'campaign') {
      return `${typePart}_${campaignPart}_Campaign.png`;
    }
    const adGroupPart = safeSegment(job.adGroupName || job.name || 'Adgroup', 60);
    if (job.level === 'adgroup' || job.level === 'adset') {
      return `${typePart}_${campaignPart}_${adGroupPart}_Adgroup.png`;
    }
    const adPart = safeSegment(job.adCode || job.name || 'Ad01', 32);
    return preview
      ? `${typePart}_${campaignPart}_${adGroupPart}_${adPart}_Preview.png`
      : `${typePart}_${campaignPart}_${adGroupPart}_${adPart}.png`;
  }

  function shortenFinalUrl(rawUrl, maxLen = 60) {
    const raw = cleanCell(rawUrl);
    if (!raw) return '';
    try {
      const parsed = new URL(raw);
      const host = parsed.hostname.replace(/^www\./i, '');
      const pathname = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '');
      const combined = `${host}${pathname}`;
      return combined.length > maxLen ? `${combined.slice(0, maxLen - 1)}…` : combined;
    } catch {
      const stripped = raw.replace(/^https?:\/\/(?:www\.)?/i, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
      return stripped.length > maxLen ? `${stripped.slice(0, maxLen - 1)}…` : stripped;
    }
  }

  function isTotalRow(row) {
    if (!Array.isArray(row)) return true;
    const firstRaw = String(row[0] ?? '').trim();
    if (/^total\b/i.test(firstRaw)) return true;
    const firstNonEmpty = row.map((cell) => cleanCell(cell)).find(Boolean) || '';
    if (!firstNonEmpty) return true;
    return /^total\b/i.test(firstNonEmpty);
  }

  function findHeaderRow(rows, maxScan = 10) {
    const limit = Math.min(Array.isArray(rows) ? rows.length : 0, maxScan);
    for (let i = 0; i < limit; i++) {
      const normalized = (rows[i] || []).map(cleanHeader);
      if (normalized.includes('campaign id')) {
        return { index: i, headers: normalized };
      }
    }
    return null;
  }

  const META_STRONG_HEADERS = [
    'ad set name', 'adset name', 'ad set id', 'adset id', 'ad set',
    'ten nhom quang cao', 'id nhom quang cao'
  ];
  const META_WEAK_HEADERS = [
    'campaign name', 'ad name', 'ten chien dich', 'ten quang cao', 'id chien dich', 'id quang cao'
  ];
  const GOOGLE_STRONG_HEADERS = [
    'ad group id', 'ad group', 'ad group status', 'campaign type', 'final url'
  ];

  function classifyHeaderPlatform(rawHeaders) {
    const headers = (Array.isArray(rawHeaders) ? rawHeaders : []).map(cleanHeader);
    const hasMetaStrong = headers.some((h) => META_STRONG_HEADERS.includes(h));
    const hasGoogleStrong = headers.some((h) => GOOGLE_STRONG_HEADERS.includes(h));
    if (hasMetaStrong && !hasGoogleStrong) return 'meta';
    if (hasGoogleStrong && !hasMetaStrong) return 'google';
    if (hasMetaStrong && hasGoogleStrong) return 'unknown';
    const hasMetaWeak = headers.some((h) => META_WEAK_HEADERS.includes(h));
    if (hasMetaWeak) return 'meta';
    if (headers.includes('campaign id') && headers.includes('campaign')) return 'google';
    return 'unknown';
  }

  function looksLikeMetaHeaders(headers) {
    return classifyHeaderPlatform(headers) === 'meta';
  }

  function detectReportPlatform(rows) {
    const scanLimit = Math.min(Array.isArray(rows) ? rows.length : 0, 10);
    for (let i = 0; i < scanLimit; i++) {
      const platform = classifyHeaderPlatform(rows[i] || []);
      if (platform !== 'unknown') return platform;
    }
    return 'unknown';
  }

  function detectGoogleReportType(rows) {
    const found = findHeaderRow(rows, 10);
    if (!found) {
      if (detectReportPlatform(rows) === 'meta') {
        throw new Error('Đây là file export Meta Ads, không phải file report Google Ads. Hãy chuyển sang nền tảng Meta Ads hoặc chọn file report Google Ads.');
      }
      throw new Error('Không tìm thấy dòng tiêu đề có cột "Campaign ID" trong 10 dòng đầu của file.');
    }
    const { index, headers } = found;
    if (looksLikeMetaHeaders(headers)) {
      throw new Error('Đây là file export Meta Ads, không phải file report Google Ads. Hãy chuyển sang nền tảng Meta Ads hoặc chọn file report Google Ads.');
    }
    const hasAdId = headers.includes('ad id');
    const hasAdGroupId = headers.includes('ad group id');
    const hasCampaignId = headers.includes('campaign id');

    if (hasAdId) return { reportType: 'ad', headerIndex: index, headers };
    if (hasAdGroupId) return { reportType: 'adgroup', headerIndex: index, headers };
    if (hasCampaignId) {
      const hasCampaignCol = headers.includes('campaign') || headers.includes('campaign type') || headers.includes('campaign status');
      if (!hasCampaignCol) {
        throw new Error('File có cột "Campaign ID" nhưng không giống report Google Ads (thiếu cột Campaign / Campaign type / Campaign status).');
      }
      return { reportType: 'campaign', headerIndex: index, headers };
    }
    throw new Error('Không nhận diện được loại report Google Ads.');
  }

  function parseSingleGoogleReport(rows, fileName = '') {
    const { reportType, headerIndex, headers } = detectGoogleReportType(rows);
    const col = (name) => headers.indexOf(name);
    const get = (row, idx) => (idx >= 0 ? cleanCell(row[idx]) : '');

    const cols = {
      campaignId: col('campaign id'),
      campaign: col('campaign'),
      campaignType: col('campaign type'),
      campaignStatus: col('campaign status'),
      adGroupId: col('ad group id'),
      adGroup: col('ad group'),
      adGroupStatus: col('ad group status'),
      adId: col('ad id'),
      adType: col('ad type'),
      adStatus: col('ad status'),
      status: col('status'),
      finalUrl: col('final url'),
      adName: col('ad name'),
      video: col('video'),
      headline1: col('headline 1')
    };

    const records = [];
    for (let i = headerIndex + 1; i < rows.length; i++) {
      const row = rows[i];
      if (!Array.isArray(row) || isTotalRow(row)) continue;
      const campaignId = cleanId(get(row, cols.campaignId));
      const adGroupId = cleanId(get(row, cols.adGroupId));
      const adId = cleanId(get(row, cols.adId));
      const campaignName = get(row, cols.campaign);
      const adGroupName = get(row, cols.adGroup);
      if (!campaignId && !adGroupId && !adId && !campaignName && !adGroupName) continue;

      if (reportType === 'campaign') {
        if (!campaignId && !campaignName) continue;
        const dedicated = cols.campaignStatus >= 0 ? normalizeStatus(get(row, cols.campaignStatus)) : '';
        const genericRaw = cols.status >= 0 ? get(row, cols.status) : '';
        const fallback = normalizeGenericStatusFallback(genericRaw);
        const statusColumnPresent = cols.campaignStatus >= 0 || (cols.status >= 0 && genericRaw !== '');
        records.push({
          campaignId,
          campaignName,
          rawType: get(row, cols.campaignType),
          campaignStatus: dedicated || fallback,
          statusColumnPresent
        });
      } else if (reportType === 'adgroup') {
        if (!adGroupId && !adGroupName) continue;
        const dedicated = cols.adGroupStatus >= 0 ? normalizeStatus(get(row, cols.adGroupStatus)) : '';
        const genericRaw = cols.status >= 0 ? get(row, cols.status) : '';
        const fallback = normalizeGenericStatusFallback(genericRaw);
        const statusColumnPresent = cols.adGroupStatus >= 0 || (cols.status >= 0 && genericRaw !== '');
        records.push({
          campaignId,
          campaignName,
          adGroupId,
          adGroupName,
          adGroupStatus: dedicated || fallback,
          statusColumnPresent
        });
      } else {
        if (!adId) continue;
        const dedicated = cols.adStatus >= 0 ? normalizeStatus(get(row, cols.adStatus)) : '';
        const genericRaw = cols.status >= 0 ? get(row, cols.status) : '';
        const fallback = normalizeGenericStatusFallback(genericRaw);
        const statusColumnPresent = cols.adStatus >= 0 || (cols.status >= 0 && genericRaw !== '');
        records.push({
          campaignId,
          campaignName,
          rawType: get(row, cols.campaignType),
          adGroupId,
          adGroupName,
          adId,
          adType: get(row, cols.adType),
          adStatus: dedicated || fallback,
          statusColumnPresent,
          servingStatus: genericRaw,
          finalUrl: get(row, cols.finalUrl),
          adName: get(row, cols.adName),
          video: get(row, cols.video),
          headline1: get(row, cols.headline1)
        });
      }
    }

    return { reportType, fileName, records };
  }

  function parseGoogleReports(filesInput) {
    const files = Array.isArray(filesInput) ? filesInput : [];
    if (!files.length) throw new Error('Chưa có file report Google Ads nào để đọc.');

    const parsedFiles = files.map((entry, idx) => {
      const rows = Array.isArray(entry) ? entry : entry?.rows;
      const name = Array.isArray(entry) ? `File ${idx + 1}` : (entry?.name || `File ${idx + 1}`);
      return parseSingleGoogleReport(rows, name);
    });

    const hasCampaignFile = parsedFiles.some((f) => f.reportType === 'campaign');
    const hasAdGroupFile = parsedFiles.some((f) => f.reportType === 'adgroup');
    const hasAdFile = parsedFiles.some((f) => f.reportType === 'ad');

    const campaignIdsInCampaignFile = new Set();
    const adGroupIdsInAdGroupFile = new Set();

    const campaignMap = new Map();
    const adGroupMap = new Map();
    const adMap = new Map();
    const warnings = [];
    const warningSet = new Set();
    const addWarning = (msg) => {
      if (msg && !warningSet.has(msg)) {
        warningSet.add(msg);
        warnings.push(msg);
      }
    };

    const ensureCampaign = (campaignId, campaignName, source) => {
      const key = campaignId || `name:${cleanHeader(campaignName || 'unknown')}`;
      let node = campaignMap.get(key);
      if (!node) {
        node = {
          uid: `campaign:${key}`,
          id: campaignId,
          campaignId,
          level: 'campaign',
          name: campaignName || (campaignId ? `Campaign ${campaignId}` : 'Campaign không rõ'),
          type: 'Khác',
          rawType: '',
          typeKnown: false,
          status: '',
          statusColumnPresent: false,
          orphan: false,
          checked: true,
          children: []
        };
        campaignMap.set(key, node);
      } else if (campaignName && (!node.name || node.name === `Campaign ${campaignId}`)) {
        node.name = campaignName;
      }
      if (source === 'campaign') campaignIdsInCampaignFile.add(key);
      return node;
    };

    const ensureAdGroup = (campaignNode, adGroupId, adGroupName, source) => {
      const key = adGroupId || `${campaignNode.uid}:name:${cleanHeader(adGroupName || 'unknown')}`;
      let node = adGroupMap.get(key);
      if (!node) {
        node = {
          uid: `adgroup:${campaignNode.id || campaignNode.uid}:${adGroupId || cleanHeader(adGroupName)}`,
          id: adGroupId,
          campaignId: campaignNode.id,
          adGroupId,
          level: 'adgroup',
          name: adGroupName || (adGroupId ? `Ad group ${adGroupId}` : 'Ad group không rõ'),
          status: '',
          statusColumnPresent: false,
          orphan: false,
          checked: true,
          children: []
        };
        adGroupMap.set(key, node);
        campaignNode.children.push(node);
      } else if (adGroupName && (!node.name || node.name === `Ad group ${adGroupId}`)) {
        node.name = adGroupName;
      }
      if (source === 'adgroup') adGroupIdsInAdGroupFile.add(key);
      return node;
    };

    // Pass 1: Campaign reports first so canonical names, types, and statuses are populated.
    for (const file of parsedFiles) {
      if (file.reportType !== 'campaign') continue;
      for (const rec of file.records) {
        const campaign = ensureCampaign(rec.campaignId, rec.campaignName, 'campaign');
        if (rec.campaignName) campaign.name = rec.campaignName;
        if (rec.rawType) {
          const classified = classifyCampaignType(rec.rawType);
          campaign.type = classified.type;
          campaign.rawType = classified.rawType;
          campaign.typeKnown = true;
        }
        if (rec.campaignStatus) campaign.status = rec.campaignStatus;
        if (rec.statusColumnPresent) campaign.statusColumnPresent = true;
      }
    }

    // Pass 2: Ad group reports.
    for (const file of parsedFiles) {
      if (file.reportType !== 'adgroup') continue;
      for (const rec of file.records) {
        const campaignKey = rec.campaignId || `name:${cleanHeader(rec.campaignName || 'unknown')}`;
        const missingParentCampaign = hasCampaignFile && !campaignIdsInCampaignFile.has(campaignKey);
        const campaign = ensureCampaign(rec.campaignId, rec.campaignName, 'adgroup');
        const adGroup = ensureAdGroup(campaign, rec.adGroupId, rec.adGroupName, 'adgroup');
        if (rec.adGroupName) adGroup.name = rec.adGroupName;
        if (rec.adGroupStatus) adGroup.status = rec.adGroupStatus;
        if (rec.statusColumnPresent) adGroup.statusColumnPresent = true;
        if (missingParentCampaign) {
          adGroup.orphan = true;
          campaign.orphan = true;
          addWarning(`Ad group "${adGroup.name}" (ID ${adGroup.id || 'không rõ'}) thuộc Campaign "${campaign.name}" (ID ${campaign.id || 'không rõ'}) không có trong Campaign report.`);
        }
      }
    }

    // Pass 3: Ad reports (can also supply Campaign type if Campaign report was absent or missing the campaign).
    for (const file of parsedFiles) {
      if (file.reportType !== 'ad') continue;
      for (const rec of file.records) {
        const campaignKey = rec.campaignId || `name:${cleanHeader(rec.campaignName || 'unknown')}`;
        const missingParentCampaign = hasCampaignFile && !campaignIdsInCampaignFile.has(campaignKey);
        const campaign = ensureCampaign(rec.campaignId, rec.campaignName, 'ad');
        if (!campaign.typeKnown && rec.rawType) {
          const classified = classifyCampaignType(rec.rawType);
          campaign.type = classified.type;
          campaign.rawType = classified.rawType;
          campaign.typeKnown = true;
        }
        const adGroupKey = rec.adGroupId || `${campaign.uid}:name:${cleanHeader(rec.adGroupName || 'unknown')}`;
        const missingParentAdGroup = hasAdGroupFile && !adGroupIdsInAdGroupFile.has(adGroupKey);
        const adGroup = ensureAdGroup(campaign, rec.adGroupId, rec.adGroupName, 'ad');

        const adKey = `${adGroup.uid}:${rec.adId}`;
        let ad = adMap.get(adKey);
        if (!ad) {
          ad = {
            uid: `ad:${campaign.id || campaign.uid}:${adGroup.id || adGroup.uid}:${rec.adId}`,
            id: rec.adId,
            campaignId: campaign.id,
            adGroupId: adGroup.id,
            adId: rec.adId,
            level: 'ad',
            name: rec.adName || '',
            adName: rec.adName || '',
            adCode: '',
            adType: rec.adType || '',
            status: rec.adStatus || '',
            statusColumnPresent: rec.statusColumnPresent === true,
            servingStatus: rec.servingStatus || '',
            finalUrl: rec.finalUrl || '',
            shortFinalUrl: shortenFinalUrl(rec.finalUrl || ''),
            video: rec.video || '',
            headline1: rec.headline1 || '',
            orphan: false,
            checked: true,
            children: []
          };
          adMap.set(adKey, ad);
          adGroup.children.push(ad);
        } else {
          if (!ad.status && rec.adStatus) ad.status = rec.adStatus;
          if (rec.statusColumnPresent) ad.statusColumnPresent = true;
          if (!ad.finalUrl && rec.finalUrl) {
            ad.finalUrl = rec.finalUrl;
            ad.shortFinalUrl = shortenFinalUrl(rec.finalUrl);
          }
          if (!ad.adName && rec.adName) ad.adName = rec.adName;
          if (!ad.headline1 && rec.headline1) ad.headline1 = rec.headline1;
        }

        if (missingParentCampaign) {
          ad.orphan = true;
          campaign.orphan = true;
          addWarning(`Ad ID ${ad.id} thuộc Campaign "${campaign.name}" (ID ${campaign.id || 'không rõ'}) không có trong Campaign report.`);
        }
        if (missingParentAdGroup) {
          ad.orphan = true;
          adGroup.orphan = true;
          addWarning(`Ad ID ${ad.id} thuộc Ad group "${adGroup.name}" (ID ${adGroup.id || 'không rõ'}) không có trong Ad group report.`);
        }
      }
    }

    // Finalize tree: sort ads by ascending Ad ID within each ad group, assign stable Ad01/Ad02..., warn on unknown campaign types.
    const tree = [...campaignMap.values()];
    for (const campaign of tree) {
      if (!campaign.typeKnown) {
        campaign.type = 'Khác';
        addWarning(`Không xác định được loại campaign cho "${campaign.name}" (ID ${campaign.id || 'không rõ'}); đã xếp vào nhóm Khác.`);
      }
      for (const adGroup of campaign.children) {
        adGroup.children.sort((a, b) => compareNumericId(a.id, b.id));
        let nonRemovedIndex = 0;
        for (const ad of adGroup.children) {
          if (ad.status !== 'removed') {
            nonRemovedIndex += 1;
            ad.adCode = formatAdCode(nonRemovedIndex);
          } else {
            ad.adCode = '';
          }
          ad.name = ad.adName || ad.adCode || `Ad ${ad.id}`;
        }
      }
    }

    const stats = summarizeGoogleTree(tree);
    return {
      tree,
      warnings,
      stats,
      reportTypes: parsedFiles.map((f) => f.reportType),
      hasCampaignFile,
      hasAdGroupFile,
      hasAdFile
    };
  }

  function summarizeGoogleTree(tree, { excludeRemoved = true } = {}) {
    const byType = Object.fromEntries(GOOGLE_TYPE_ORDER.map((type) => [type, 0]));
    let campaign = 0;
    let adgroup = 0;
    let ad = 0;

    for (const c of tree || []) {
      if (excludeRemoved && c.status === 'removed') continue;
      campaign += 1;
      const t = GOOGLE_TYPE_ORDER.includes(c.type) ? c.type : 'Khác';
      byType[t] = (byType[t] || 0) + 1;
      for (const ag of c.children || []) {
        if (excludeRemoved && ag.status === 'removed') continue;
        adgroup += 1;
        for (const a of ag.children || []) {
          if (excludeRemoved && a.status === 'removed') continue;
          ad += 1;
        }
      }
    }
    return { campaign, adgroup, ad, byType };
  }

  function formatImportSummary(stats) {
    const parts = GOOGLE_TYPE_ORDER
      .filter((type) => (stats.byType?.[type] || 0) > 0)
      .map((type) => `${type} ${stats.byType[type]}`);
    const breakdown = parts.length ? ` (${parts.join(' · ')})` : '';
    return `Đã dựng cây: ${stats.campaign} Campaign, ${stats.adgroup} Ad group, ${stats.ad} Ad${breakdown}`;
  }

  function normalizeSelectedTypes(typesInput) {
    if (Array.isArray(typesInput)) return new Set(typesInput.filter(Boolean));
    if (typesInput instanceof Set) return new Set([...typesInput].filter(Boolean));
    if (typesInput && typeof typesInput === 'object') {
      return new Set(Object.entries(typesInput).filter(([, v]) => v === true).map(([k]) => k));
    }
    return new Set();
  }

  function normalizeSelectedLevels(levelsInput) {
    const raw = levelsInput || {};
    return {
      campaign: raw.campaign === true,
      adgroup: raw.adgroup === true || raw.adset === true,
      ad: raw.ad === true,
      preview: raw.preview === true
    };
  }

  function statusAllowed(status, enabledOnly, statusColumnPresent = false) {
    const normalized = normalizeStatus(status);
    if (normalized === 'removed') return false;
    if (enabledOnly) {
      if (normalized === 'enabled') return true;
      // Empty status passes ONLY when the item's status column is genuinely absent.
      return !normalized && !statusColumnPresent;
    }
    return true;
  }

  function validateSelection(options = {}) {
    const selectedTypes = normalizeSelectedTypes(options.types);
    const levels = normalizeSelectedLevels(options.levels);
    const anyType = selectedTypes.size > 0;
    const anyLevel = levels.campaign || levels.adgroup || levels.ad || levels.preview;
    if (!anyType || !anyLevel) {
      throw new Error(NOTHING_SELECTED_ERROR);
    }
    return { selectedTypes, levels };
  }

  function filterGoogleTree(tree, options = {}) {
    const { selectedTypes, levels } = validateSelection(options);
    const enabledOnly = options.enabledOnly !== false;
    const excludedUids = new Set(options.excludedUids || []);

    const filteredCampaigns = [];
    for (const campaign of tree || []) {
      if (!selectedTypes.has(campaign.type)) continue;
      if (campaign.checked === false || excludedUids.has(campaign.uid)) continue;
      if (!statusAllowed(campaign.status, enabledOnly, campaign.statusColumnPresent === true)) continue;

      const filteredAdGroups = [];
      for (const adGroup of campaign.children || []) {
        if (adGroup.checked === false || excludedUids.has(adGroup.uid)) continue;
        if (!statusAllowed(adGroup.status, enabledOnly, adGroup.statusColumnPresent === true)) continue;

        const filteredAds = [];
        for (const ad of adGroup.children || []) {
          if (ad.checked === false || excludedUids.has(ad.uid)) continue;
          if (!statusAllowed(ad.status, enabledOnly, ad.statusColumnPresent === true)) continue;
          const adEnabled = levels.ad || levels.preview;
          if (adEnabled) {
            filteredAds.push({
              ...ad,
              captureEnabled: true,
              captureImage: levels.ad,
              capturePreview: levels.preview,
              children: []
            });
          }
        }

        const adGroupEnabled = levels.adgroup;
        if (adGroupEnabled || filteredAds.length) {
          filteredAdGroups.push({
            ...adGroup,
            captureEnabled: adGroupEnabled,
            children: filteredAds
          });
        }
      }

      const campaignEnabled = levels.campaign;
      if (campaignEnabled || filteredAdGroups.length) {
        filteredCampaigns.push({
          ...campaign,
          captureEnabled: campaignEnabled,
          children: filteredAdGroups
        });
      }
    }

    return filteredCampaigns;
  }

  function buildGoogleJobs(tree, options = {}) {
    const filteredTree = filterGoogleTree(tree, options);
    const jobs = [];
    const counts = { campaign: 0, adgroup: 0, ad: 0, preview: 0 };

    for (const campaign of filteredTree) {
      if (campaign.captureEnabled) {
        const job = {
          source: 'report',
          uid: campaign.uid,
          parentUid: '',
          depth: 0,
          level: 'campaign',
          label: 'Campaign',
          name: campaign.name,
          campaignId: campaign.id || '',
          campaignName: campaign.name,
          adGroupId: '',
          adGroupName: '',
          adId: '',
          adCode: '',
          type: campaign.type,
          rawType: campaign.rawType || '',
          captureEnabled: true,
          captureImage: true,
          capturePreview: false
        };
        job.filename = buildGoogleFilename(job);
        job.jobId = `${job.type}:campaign:${job.campaignId || job.name}`;
        jobs.push(job);
        counts.campaign += 1;
      }

      for (const adGroup of campaign.children || []) {
        if (adGroup.captureEnabled) {
          const job = {
            source: 'report',
            uid: adGroup.uid,
            parentUid: campaign.uid,
            depth: 1,
            level: 'adgroup',
            label: 'Ad group',
            name: adGroup.name,
            campaignId: campaign.id || '',
            campaignName: campaign.name,
            adGroupId: adGroup.id || '',
            adGroupName: adGroup.name,
            adId: '',
            adCode: '',
            type: campaign.type,
            rawType: campaign.rawType || '',
            captureEnabled: true,
            captureImage: true,
            capturePreview: false
          };
          job.filename = buildGoogleFilename(job);
          job.jobId = `${job.type}:adgroup:${job.campaignId || job.campaignName}:${job.adGroupId || job.name}`;
          jobs.push(job);
          counts.adgroup += 1;
        }

        for (const ad of adGroup.children || []) {
          if (!ad.captureEnabled) continue;
          const adCode = ad.adCode || ad.name || `Ad ${ad.id}`;
          const job = {
            source: 'report',
            uid: ad.uid,
            parentUid: adGroup.uid,
            depth: 2,
            level: 'ad',
            label: 'Ad',
            name: ad.adName || adCode,
            campaignId: campaign.id || '',
            campaignName: campaign.name,
            adGroupId: adGroup.id || '',
            adGroupName: adGroup.name,
            adId: ad.id || '',
            adCode,
            adName: ad.adName || '',
            adType: ad.adType || '',
            finalUrl: ad.finalUrl || '',
            shortFinalUrl: ad.shortFinalUrl || shortenFinalUrl(ad.finalUrl || ''),
            headline1: ad.headline1 || '',
            video: ad.video || '',
            type: campaign.type,
            rawType: campaign.rawType || '',
            captureEnabled: true,
            captureImage: ad.captureImage === true,
            capturePreview: ad.capturePreview === true
          };
          job.filename = buildGoogleFilename(job);
          const modeSuffix = `${job.captureImage ? 'img' : ''}${job.capturePreview ? 'prev' : ''}`;
          job.jobId = `${job.type}:ad:${job.campaignId || job.campaignName}:${job.adGroupId || job.adGroupName}:${job.adId || adCode}:${modeSuffix}`;
          jobs.push(job);
          counts.ad += 1;
          if (job.capturePreview) counts.preview += 1;
        }
      }
    }

    return { jobs, tree: filteredTree, counts };
  }

  function formatStartButtonLabel(counts) {
    const parts = [];
    if (counts.campaign > 0) parts.push(`${counts.campaign} Campaign`);
    if (counts.adgroup > 0) parts.push(`${counts.adgroup} Ad group`);
    if (counts.ad > 0) parts.push(`${counts.ad} Ad`);
    if (!parts.length) return 'Bắt đầu (0 mục)';
    return `Bắt đầu (${parts.join(' · ')})`;
  }

  function formatGoogleCopyReport(tree, mappings) {
    const byUid = new Map((mappings || []).map((item) => [item.uid, item]));
    const lines = [];

    const hasMappedDescendant = (node) => (node.children || []).some((child) => byUid.has(child.uid) || hasMappedDescendant(child));

    for (const campaign of tree || []) {
      const mappedCampaign = byUid.get(campaign.uid);
      if (!mappedCampaign && !hasMappedDescendant(campaign)) continue;
      const typeLabel = campaign.type || 'SEM';
      if (mappedCampaign) {
        lines.push(`[${typeLabel}] Campaign ${campaign.name}: ${mappedCampaign.screenshot}`);
      } else {
        lines.push(`[${typeLabel}] Campaign ${campaign.name}:`);
      }

      for (const adGroup of campaign.children || []) {
        const mappedGroup = byUid.get(adGroup.uid);
        if (!mappedGroup && !hasMappedDescendant(adGroup)) continue;
        if (mappedGroup) {
          lines.push(`  Ad group ${adGroup.name}: ${mappedGroup.screenshot}`);
        } else {
          lines.push(`  Ad group ${adGroup.name}:`);
        }

        for (const ad of adGroup.children || []) {
          const mappedAd = byUid.get(ad.uid);
          if (!mappedAd) continue;
          const adCode = ad.adCode || mappedAd.adCode || ad.name || 'Ad';
          const adId = ad.id || mappedAd.adId || '';
          const idPart = adId ? ` (Ad ID ${adId})` : '';
          const parts = [`    ${adCode}${idPart}`];
          if (!mappedAd.previewOnly && mappedAd.screenshot) {
            parts.push(mappedAd.screenshot);
          }
          if (mappedAd.previewLink) {
            parts.push(`Preview (link, hết hạn sau 14 ngày): ${mappedAd.previewLink}`);
          } else if (mappedAd.previewRequested) {
            parts.push(`Preview (link, hết hạn sau 14 ngày): Không lấy được (${mappedAd.previewError || 'không rõ lỗi'})`);
          }
          const shortUrl = ad.shortFinalUrl || shortenFinalUrl(ad.finalUrl || mappedAd.finalUrl || '');
          if (shortUrl) {
            parts.push(`URL: ${shortUrl}`);
          }
          lines.push(parts.join(' — '));
        }
      }
      lines.push('');
    }

    return lines.join('\n').trim();
  }

  const api = {
    GOOGLE_TYPE_ORDER,
    SUPPORTED_GOOGLE_TYPES,
    GOOGLE_LEVELS,
    LEVEL_LABELS,
    NOTHING_SELECTED_ERROR,
    cleanHeader,
    cleanCell,
    cleanId,
    normalizeStatus,
    normalizeGenericStatusFallback,
    statusAllowed,
    classifyCampaignType,
    compareNumericId,
    formatAdCode,
    safeSegment,
    buildGoogleFilename,
    shortenFinalUrl,
    isTotalRow,
    findHeaderRow,
    looksLikeMetaHeaders,
    detectReportPlatform,
    detectGoogleReportType,
    parseSingleGoogleReport,
    parseGoogleReports,
    summarizeGoogleTree,
    formatImportSummary,
    validateSelection,
    filterGoogleTree,
    buildGoogleJobs,
    formatStartButtonLabel,
    formatGoogleCopyReport
  };

  globalThis.GoogleAdsReport = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
