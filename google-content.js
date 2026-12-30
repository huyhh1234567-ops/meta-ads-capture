(() => {
  if (window.__googleAdsCaptureInstalled) return;
  window.__googleAdsCaptureInstalled = true;

  const GOOGLE_VERSION = '6.9.0';
  const GOOGLE_ACCOUNT_PARAMS = ['ocid', 'euid', '__u', 'uscid', '__c', 'authuser', 'workspaceId', 'ascid'];
  const LEVEL_LABELS = { campaign: 'Campaign', adgroup: 'Ad group', adset: 'Ad group', ad: 'Ad' };
  const ICON_SELECTOR = 'i.material-icon-i, material-icon, .material-icons, .material-icons-extended';
  const PROGRESS_SELECTOR = 'material-progress, [role="progressbar"], [aria-busy="true"]';
  const DRAWER_GLUED_LIGATURE_RE = /(?:expand_less|expand_more|keyboard_arrow_down|keyboard_arrow_up|chevron_right|help_outline|info_outline|error_outline)$/i;
  const BLOCK_TAG_RE = /^(?:DIV|P|SECTION|ARTICLE|LI|TR|H1|H2|H3|H4|H5|H6|BR|HEADER|FOOTER|MATERIAL-EXPANSIONPANEL|EXPANSIONPANEL)$/;

  const FORBIDDEN_EXACT_RE = /^(?:change status|clear filters|save|add to saved filters|apply|publish|pause|remove|delete|edit|enable|lưu|xuất bản|áp dụng|tạm dừng|xóa|chỉnh sửa|bật)$/i;
  const FORBIDDEN_PREFIX_RE = /^(?:edit this ad status|change status|clear filters|add to saved filters)/i;

  // Live-verified Google Ads DOM selectors (2026-12-17, English UI, Search campaigns).
  const GOOGLE_SELECTORS = {
    tableToolbarSearchButton: 'search material-dropdown-select dropdown-button [role="button"]',
    tableToolbarSearchButtonFallback: 'material-button.goto',
    tableFilterSearchbox: 'input[role="searchbox"]',
    filterSuggestionsListbox: '[role="listbox"][aria-label="Suggestions for audience filtering"]',
    filterSuggestionOption: 'material-select-dropdown-item[role="option"]',
    filterBar: 'inline-filter-bar',
    filterCountBadge: 'inline-filter-bar .count-badge',
    viewAllFiltersLabel: 'inline-filter-bar .view-all-label',
    viewAllPopup: 'div[role="dialog"].popup-wrapper .popup-predicate-container',
    viewAllPredicateText: 'span.view-all-predicate-text[role="button"]',
    viewAllPopupClose: 'material-button.close-popup-btn[aria-label="Close"]',
    activeFiltersListOption: 'material-select.active-filters-list [role="option"]',
    activeFilterChip: 'predicate-editor > material-chip.predicateEditorChip[role="row"]',
    filterChipText: '.content span',
    filterChipRemoveButton: '.delete-icon-container [role="button"].delete-button',
    closeFilterPanelButton: '[aria-label="Close filter panel"]',
    addFilterButton: 'inline-filter-bar material-button.add-filter-btn',
    tableRow: '[role="row"]',
    tableRowNameLink: 'ess-cell[essfield="name"] a.ess-cell-link',
    tableRowCampaignIdCell: 'ess-cell[essfield="campaign_id"]',
    entityHeaderName: '.entity-name',
    settingsButton: 'infosnack-settings material-button.setting-button[aria-label="Settings"]',
    settingsDrawer: 'material-drawer.slidealog',
    settingsDrawerBody: 'material-drawer.slidealog div.slidealog-body',
    settingsDrawerClose: 'material-fab.slidealog-close-icon[aria-label="Close"]',
    adRowPreviewLink: 'ess-cell[essfield="ad"] .preview-ads-link',
    sharePreviewButton: 'button.share-preview-button',
    shareableUrl: 'div.shareable-url-container span.shareable-url'
  };

  function createGoogleError(message, code = '', noRetry = false) {
    const error = new Error(message);
    if (code) error.code = code;
    if (noRetry) error.noRetry = true;
    return error;
  }

  function normalizeExactName(value) {
    return String(value ?? '')
      .normalize('NFC')
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // Extract visible label text while stripping Material icon ligatures
  // (e.g. <i class="material-icon-i">search</i> + "Search" -> "Search").
  function visibleLabel(el) {
    if (!el) return '';
    if (typeof el === 'string') return normalizeExactName(el);
    if (typeof el.text === 'string' && !el.childNodes && !el.children?.length) {
      return normalizeExactName(el.text);
    }
    const walk = (node) => {
      if (!node) return '';
      if (node.nodeType === 3) return node.nodeValue || '';
      if (node.matches?.(ICON_SELECTOR)) return '';
      if (node.childNodes && node.childNodes.length) {
        let out = '';
        for (const child of node.childNodes) out += walk(child);
        return out;
      }
      if (node.children && node.children.length) {
        let out = node._text ? `${node._text}` : '';
        for (const child of node.children) out += ` ${walk(child)}`;
        return out;
      }
      return node.textContent || '';
    };
    return normalizeExactName(walk(el));
  }

  // Container-aware text helper: strips Material icon ligatures like visibleLabel,
  // but separates child elements with a single space so adjacent UI labels
  // (e.g. "Ad ID" + close icon + "Value") never glue together.
  function blockText(el) {
    if (!el) return '';
    if (typeof el === 'string') return normalizeExactName(el);
    const walk = (node) => {
      if (!node) return '';
      if (node.nodeType === 3) return node.nodeValue || '';
      if (node.matches?.(ICON_SELECTOR)) return '';
      if (node.childNodes && node.childNodes.length) {
        const parts = [];
        for (const child of node.childNodes) {
          const piece = walk(child);
          if (piece && piece.trim()) parts.push(piece);
        }
        return parts.join(' ');
      }
      if (node.children && node.children.length) {
        const parts = [];
        if (node._text && node._text.trim()) parts.push(node._text);
        for (const child of node.children) {
          const piece = walk(child);
          if (piece && piece.trim()) parts.push(piece);
        }
        return parts.join(' ');
      }
      return node.innerText || node.textContent || '';
    };
    return normalizeExactName(walk(el));
  }

  function parseGoogleUrl(href) {
    const raw = String(href || '');
    const result = {
      href: raw,
      origin: '',
      pathname: '',
      campaignId: '',
      adGroupId: '',
      adId: '',
      accountParams: {},
      isGoogleAds: false,
      isCampaignsTable: false,
      isAdGroupsTable: false,
      isAdsTable: false,
      isRsaAssetDetails: false
    };
    if (!raw) return result;
    try {
      const url = new URL(raw, 'https://ads.google.com');
      result.href = url.toString();
      result.origin = url.origin;
      result.pathname = url.pathname;
      result.isGoogleAds = url.protocol === 'https:' && url.hostname === 'ads.google.com';
      result.campaignId = String(url.searchParams.get('campaignId') || '').trim();
      result.adGroupId = String(url.searchParams.get('adGroupId') || '').trim();
      result.adId = String(url.searchParams.get('adId') || url.searchParams.get('entityId') || '').trim();
      const deepLink = url.searchParams.get('deepLink');
      if (deepLink) {
        try {
          const parsedDeep = JSON.parse(deepLink);
          if (!result.adGroupId && parsedDeep && parsedDeep['2'] != null) result.adGroupId = String(parsedDeep['2']).trim();
          if (!result.adId && parsedDeep && parsedDeep['3'] != null) result.adId = String(parsedDeep['3']).trim();
        } catch {}
      }
      for (const key of GOOGLE_ACCOUNT_PARAMS) {
        const val = url.searchParams.get(key);
        if (val !== null) result.accountParams[key] = val;
      }
      result.isCampaignsTable = /^\/aw\/campaigns\/?$/i.test(url.pathname) && !result.campaignId;
      result.isAdGroupsTable = /^\/aw\/adgroups\/?$/i.test(url.pathname);
      result.isAdsTable = /^\/aw\/ads\/?$/i.test(url.pathname);
      result.isRsaAssetDetails = /^\/aw\/unifiedassetreport\/rsaassetdetails\/?$/i.test(url.pathname);
    } catch {}
    return result;
  }

  function buildGoogleAdsUrl(baseHref, pathname, extraParams = {}) {
    if (/^\/aw\/campaigns\/?$/i.test(pathname) && extraParams?.adGroupId && !extraParams?.campaignId) {
      throw createGoogleError('Không được mở /aw/campaigns có adGroupId mà thiếu campaignId (Google trả Error 500).', 'ID_MISMATCH', true);
    }
    const parsed = parseGoogleUrl(baseHref);
    const next = new URL(pathname, 'https://ads.google.com');
    for (const [key, val] of Object.entries(extraParams || {})) {
      if (val !== undefined && val !== null && val !== '') {
        next.searchParams.set(key, String(val));
      }
    }
    for (const key of GOOGLE_ACCOUNT_PARAMS) {
      if (parsed.accountParams[key] !== undefined) {
        next.searchParams.set(key, parsed.accountParams[key]);
      }
    }
    return next.toString();
  }

  function buildRsaAssetDetailsUrl(baseHref, { campaignId = '', adGroupId = '', adId = '' } = {}) {
    const cId = String(campaignId || '').trim();
    const agId = String(adGroupId || '').trim();
    const aId = String(adId || '').trim();
    if (!cId || !agId || !aId) {
      throw createGoogleError('Thiếu campaignId, adGroupId hoặc adId để mở trang chi tiết RSA.', 'ID_MISMATCH', true);
    }
    return buildGoogleAdsUrl(baseHref, '/aw/unifiedassetreport/rsaassetdetails', {
      campaignId: cId,
      adGroupId: agId,
      entityId: aId,
      adGroupIdForEntity: agId,
      isPMax: 'false',
      adId: aId
    });
  }

  function rowEntityId(row, level) {
    if (row?.id) return String(row.id).trim();
    if (!row?.href) return '';
    const parsed = parseGoogleUrl(row.href);
    if (level === 'campaign') return parsed.campaignId;
    if (level === 'adgroup' || level === 'adset') return parsed.adGroupId;
    if (level === 'ad') return parsed.adId;
    return '';
  }

  function exactRowMatches(rows, targetName, expectedId = '', level = 'campaign') {
    const label = LEVEL_LABELS[level] || level;
    const expectedName = normalizeExactName(targetName);
    const wantedId = String(expectedId || '').trim();
    const candidates = (Array.isArray(rows) ? rows : []).filter(
      (row) => normalizeExactName(row?.name) === expectedName
    );
    if (!candidates.length) {
      throw createGoogleError(
        `Không tìm thấy ${label} "${targetName}" trên Google Ads. Report có thể cũ hoặc khác tài khoản.`,
        'ENTITY_NOT_FOUND',
        true
      );
    }

    if (wantedId) {
      const withIds = candidates.map((row) => ({ row, id: rowEntityId(row, level) }));
      const matchingId = withIds.filter((item) => item.id && item.id === wantedId);
      if (matchingId.length === 1) return matchingId[0].row;
      if (matchingId.length > 1) {
        throw createGoogleError(
          `Có nhiều ${label} trùng tên "${targetName}" và trùng ID ${wantedId}. Tool dừng để không chọn bừa.`,
          'AMBIGUOUS_MATCH',
          true
        );
      }
      const mismatched = withIds.filter((item) => item.id && item.id !== wantedId);
      if (mismatched.length === withIds.length) {
        throw createGoogleError(
          `Tên khớp nhưng ID trên Google (${mismatched[0].id}) khác ID trong report (${wantedId}). Tool dừng để tránh chụp nhầm.`,
          'ID_MISMATCH',
          true
        );
      }
      if (candidates.length > 1) {
        throw createGoogleError(
          `Có nhiều ${label} trùng tên "${targetName}" và không phân biệt được bằng ID. Tool dừng để không chọn bừa.`,
          'AMBIGUOUS_MATCH',
          true
        );
      }
      return candidates[0];
    }

    if (candidates.length > 1) {
      throw createGoogleError(
        `Có nhiều ${label} trùng tên "${targetName}" và không phân biệt được bằng ID. Tool dừng để không chọn bừa.`,
        'AMBIGUOUS_MATCH',
        true
      );
    }
    return candidates[0];
  }

  function matchFilterSuggestionOption(options, targetName, level = 'campaign') {
    const wantedName = normalizeExactName(targetName);
    const prefixes = level === 'adgroup' || level === 'adset'
      ? ['Filter ad groups by ', 'Filter campaigns by ']
      : ['Filter campaigns by '];
    const matches = (Array.isArray(options) ? options : []).filter((opt) => {
      const rawText = normalizeExactName(opt?.text ?? opt?.textContent ?? '');
      // Never select "Or go to" navigation options (icon pageview).
      if (/^or go to\b/i.test(rawText) || /\bpageview\b/i.test(rawText)) return false;
      const containerText = blockText(opt);
      if (!containerText || /^or go to(\s|$)/i.test(containerText)) return false;
      const text = visibleLabel(opt);
      if (!text || /^or go to\b/i.test(text)) return false;
      const cleaned = text.replace(/^filter_alt\s*/i, '').trim();
      return prefixes.some((prefix) => {
        if (!cleaned.toLowerCase().startsWith(prefix.toLowerCase())) return false;
        return normalizeExactName(cleaned.slice(prefix.length)) === wantedName;
      });
    });
    if (matches.length === 1) return { status: 'match', option: matches[0] };
    if (matches.length > 1) return { status: 'ambiguous', count: matches.length };
    return { status: 'none' };
  }

  function findFilterSuggestionOption(options, targetName, level = 'campaign') {
    const result = matchFilterSuggestionOption(options, targetName, level);
    if (result.status === 'match') return result.option;
    if (result.status === 'ambiguous') {
      throw createGoogleError(
        `Có nhiều hơn một tuỳ chọn lọc bảng cho "${targetName}". Tool dừng để không chọn bừa.`,
        'AMBIGUOUS_MATCH',
        true
      );
    }
    throw createGoogleError(
      `Không thấy tuỳ chọn lọc bảng "Filter ... by ${targetName}" trên Google Ads (không dùng "Or go to").`,
      'UI_NOT_FOUND',
      false
    );
  }

  function verifyUrlIds(href, expected = {}) {
    const parsed = parseGoogleUrl(href);
    if (!parsed.isGoogleAds) {
      throw createGoogleError(
        'Google đã chuyển khỏi ads.google.com (có thể sang trang đăng nhập). Tool dừng để tránh chụp nhầm.',
        'ID_MISMATCH',
        true
      );
    }
    const expectedCampaignId = String(expected.campaignId || '').trim();
    const expectedAdGroupId = String(expected.adGroupId || '').trim();
    const expectedAdId = String(expected.adId || '').trim();
    if (expectedCampaignId && parsed.campaignId !== expectedCampaignId) {
      throw createGoogleError(
        `Tên khớp nhưng ID trên Google (${parsed.campaignId || 'không có'}) khác ID trong report (${expectedCampaignId}). Tool dừng để tránh chụp nhầm.`,
        'ID_MISMATCH',
        true
      );
    }
    if (expectedAdGroupId && parsed.adGroupId !== expectedAdGroupId) {
      throw createGoogleError(
        `Tên khớp nhưng ID trên Google (${parsed.adGroupId || 'không có'}) khác ID trong report (${expectedAdGroupId}). Tool dừng để tránh chụp nhầm.`,
        'ID_MISMATCH',
        true
      );
    }
    if (expectedAdId && parsed.adId !== expectedAdId) {
      throw createGoogleError(
        `Google mở Ad khác với report: ID trên URL (${parsed.adId || 'không có'}) khác Ad ID trong report (${expectedAdId}). Tool dừng để tránh chụp nhầm.`,
        'ID_MISMATCH',
        true
      );
    }
    return parsed;
  }

  function readDrawerText(el) {
    if (!el) return '';
    if (typeof el === 'string') return el;
    // Prefer real browser layout-aware innerText when it separates lines,
    // and combine with icon-stripped DOM walk when nodes contain Material icons.
    const rawInner = typeof el.innerText === 'string' ? el.innerText : '';
    const hasIconChild = Boolean(el.querySelector?.(ICON_SELECTOR));
    if (rawInner && rawInner.includes('\n') && !hasIconChild) {
      return rawInner;
    }
    const walk = (node) => {
      if (!node) return '';
      if (node.nodeType === 3) return node.nodeValue || '';
      if (node.matches?.(ICON_SELECTOR)) return '';
      const isBlock = BLOCK_TAG_RE.test(node.tagName || '');
      let out = '';
      if (node.childNodes && node.childNodes.length) {
        for (const child of node.childNodes) out += walk(child);
      } else if (node.children && node.children.length) {
        if (node._text) out += `${node._text}\n`;
        for (const child of node.children) out += walk(child);
      } else {
        out = node.innerText || node.textContent || '';
      }
      return isBlock ? `\n${out}\n` : out;
    };
    const walked = walk(el);
    if (rawInner && rawInner.includes('\n')) {
      return `${rawInner}\n${walked}`;
    }
    return walked && walked.trim() ? walked : (rawInner || el.textContent || '');
  }

  function stripTrailingLigature(value) {
    let out = normalizeExactName(value);
    while (DRAWER_GLUED_LIGATURE_RE.test(out)) {
      const stripped = out.replace(DRAWER_GLUED_LIGATURE_RE, '').trim();
      if (!stripped || stripped === out) break;
      out = stripped;
    }
    return out;
  }

  function extractDrawerSectionLine(drawerText, sectionHeading) {
    const lines = String(drawerText || '')
      .split(/\r?\n/)
      .map(normalizeExactName)
      .filter(Boolean);
    const headingIdx = lines.findIndex((line) => line.toLowerCase() === sectionHeading.toLowerCase());
    if (headingIdx >= 0) {
      const nextLine = lines[headingIdx + 1] || '';
      if (nextLine && !DRAWER_GLUED_LIGATURE_RE.test(nextLine.toLowerCase())) {
        return { found: true, value: nextLine, mode: 'lines' };
      }
      if (nextLine) {
        const cleaned = stripTrailingLigature(nextLine);
        if (cleaned) return { found: true, value: cleaned, mode: 'lines' };
      }
      return { found: false, value: '', mode: 'lines' };
    }
    return { found: false, value: '', mode: 'none' };
  }

  function verifyDrawerEntityName(drawerText, expectedName, level = 'campaign', expectedId = '') {
    const label = LEVEL_LABELS[level] || level;
    const sectionHeading = level === 'adgroup' || level === 'adset' ? 'Ad group name' : 'Campaign name';
    const wanted = normalizeExactName(expectedName);
    const extracted = extractDrawerSectionLine(drawerText, sectionHeading);
    if (extracted.found) {
      const seen = stripTrailingLigature(extracted.value);
      if (seen === wanted) return { ok: true, seenName: seen };
      throw createGoogleError(
        `Google mở ${label} khác với report: đang thấy "${seen || 'không rõ'}", cần "${expectedName}" (ID ${expectedId || 'không rõ'}). Tool dừng để tránh chụp nhầm.`,
        'NAME_MISMATCH',
        true
      );
    }
    // Flat-text fallback (e.g. textContent where icon ligatures like "expand_less" are glued).
    const flat = normalizeExactName(drawerText || '');
    const lowerFlat = flat.toLowerCase();
    const idx = lowerFlat.indexOf(sectionHeading.toLowerCase());
    if (idx >= 0) {
      const after = flat.slice(idx + sectionHeading.length).trim();
      const ligatureSplit = after.split(/(?:expand_less|expand_more|keyboard_arrow_down|keyboard_arrow_up|chevron_right|help_outline|info_outline|error_outline)/i);
      const candidate = normalizeExactName(ligatureSplit[0]);
      if (candidate === wanted) {
        return { ok: true, seenName: wanted };
      }
      throw createGoogleError(
        `Google mở ${label} khác với report: đang thấy "${candidate || 'không rõ'}", cần "${expectedName}" (ID ${expectedId || 'không rõ'}). Tool dừng để tránh chụp nhầm.`,
        'NAME_MISMATCH',
        true
      );
    }
    throw createGoogleError(
      `Drawer Settings chưa tải xong mục ${sectionHeading}.`,
      'UI_NOT_FOUND',
      false
    );
  }

  function verifyScreenBeforeCapture({ href, visibleName = '', drawerText = '', expected = {} }) {
    const level = expected.level || 'campaign';
    const label = LEVEL_LABELS[level] || level;
    const parsed = verifyUrlIds(href, expected);

    if (level === 'ad') {
      const wantedAdId = String(expected.adId || '').trim();
      if (!wantedAdId || parsed.adId !== wantedAdId) {
        throw createGoogleError(
          `Google mở Ad khác với report: đang thấy Ad ID "${parsed.adId || 'không rõ'}", cần Ad ID "${wantedAdId}". Tool dừng để tránh chụp nhầm.`,
          'ID_MISMATCH',
          true
        );
      }
      const wantedAdGroupName = normalizeExactName(expected.adGroupName || '');
      const seenEntity = normalizeExactName(visibleName);
      if (wantedAdGroupName && seenEntity !== wantedAdGroupName) {
        throw createGoogleError(
          `Google mở Ad group khác với report: đang thấy "${seenEntity || 'không rõ'}", cần "${expected.adGroupName}" (ID ${expected.adGroupId || 'không rõ'}). Tool dừng để tránh chụp nhầm.`,
          'NAME_MISMATCH',
          true
        );
      }
      return { ok: true, parsed, seenAdId: parsed.adId, seenEntity };
    }

    const wantedName = normalizeExactName(expected.name || '');
    const seenName = normalizeExactName(visibleName);
    const wantedId = level === 'campaign' ? String(expected.campaignId || '') : String(expected.adGroupId || '');
    if (wantedName && seenName && seenName !== wantedName) {
      throw createGoogleError(
        `Google mở ${label} khác với report: đang thấy "${seenName}", cần "${expected.name}" (ID ${wantedId || 'không rõ'}). Tool dừng để tránh chụp nhầm.`,
        'NAME_MISMATCH',
        true
      );
    }
    if (wantedName && drawerText) {
      verifyDrawerEntityName(drawerText, expected.name, level, wantedId);
    } else if (wantedName && !seenName) {
      throw createGoogleError(
        `Google mở ${label} khác với report: đang thấy "không rõ", cần "${expected.name}" (ID ${wantedId || 'không rõ'}). Tool dừng để tránh chụp nhầm.`,
        'NAME_MISMATCH',
        true
      );
    }
    return { ok: true, parsed, seenName: seenName || wantedName };
  }

  function matchSettingsButtons(buttons, level = 'campaign') {
    const expectedText = level === 'adgroup' || level === 'adset' ? 'Ad group settings' : 'Campaign settings';
    return (Array.isArray(buttons) ? buttons : []).filter((btn) => {
      const aria = normalizeExactName(btn?.getAttribute?.('aria-label') || '');
      const text = visibleLabel(btn);
      if (/change status/i.test(aria) || /change status/i.test(text)) return false;
      return aria.toLowerCase() === 'settings' && text.toLowerCase().includes(expectedText.toLowerCase());
    });
  }

  function findSettingsButton(buttons, level = 'campaign') {
    const expectedText = level === 'adgroup' || level === 'adset' ? 'Ad group settings' : 'Campaign settings';
    const matches = matchSettingsButtons(buttons, level);
    if (matches.length === 0) {
      throw createGoogleError(
        `Không tìm thấy nút "${expectedText}" trên thanh tiêu đề Google Ads.`,
        'UI_NOT_FOUND',
        false
      );
    }
    if (matches.length > 1) {
      throw createGoogleError(
        `Tìm thấy nhiều hơn một nút "${expectedText}" trên Google Ads. Tool dừng để không bấm nhầm.`,
        'AMBIGUOUS_MATCH',
        true
      );
    }
    return matches[0];
  }

  function requireSingleAdRowForPreview(rows, adId) {
    const list = Array.isArray(rows) ? rows : [];
    if (list.length === 0) {
      throw createGoogleError(
        `Lọc Ad ID = ${adId} không trả về hàng quảng cáo nào trên bảng Ads. Report có thể cũ hoặc khác tài khoản.`,
        'ENTITY_NOT_FOUND',
        true
      );
    }
    if (list.length > 1) {
      throw createGoogleError(
        `Lọc Ad ID = ${adId} trả về ${list.length} hàng quảng cáo (cần đúng 1 hàng). Tool dừng để tránh lấy nhầm link Preview.`,
        'AMBIGUOUS_MATCH',
        true
      );
    }
    return list[0];
  }

  function isValidGoogleSharePreviewUrl(value) {
    const raw = normalizeExactName(value);
    if (!raw) return false;
    try {
      const url = new URL(raw);
      return url.protocol === 'https:'
        && url.hostname === 'ads.google.com'
        && /^\/aw_cm\/ExternalPreview$/i.test(url.pathname)
        && Boolean(url.searchParams.get('pt'));
    } catch {
      return false;
    }
  }

  function createFilterTracker() {
    const initialUserKeys = new Set();
    const toolAddedValues = [];
    const chipKey = (chip) => normalizeExactName(typeof chip === 'string' ? chip : (chip?.key || chip?.label || visibleLabel(chip)));

    return {
      captureInitial(chips = []) {
        initialUserKeys.clear();
        for (const chip of chips) {
          const key = chipKey(chip);
          if (key) initialUserKeys.add(key);
        }
        return [...initialUserKeys];
      },
      recordAdded(chipText) {
        const normalized = normalizeExactName(chipText);
        if (normalized && !initialUserKeys.has(normalized) && !toolAddedValues.includes(normalized)) {
          toolAddedValues.push(normalized);
        }
      },
      hasToolFilters() {
        return toolAddedValues.length > 0;
      },
      toolAddedChipsToRemove(currentChips = []) {
        if (!toolAddedValues.length) return [];
        return (Array.isArray(currentChips) ? currentChips : []).filter((chip) => {
          const key = chipKey(chip);
          if (!key || initialUserKeys.has(key)) return false;
          return toolAddedValues.includes(key);
        });
      },
      markRemoved(chipText) {
        const key = normalizeExactName(chipText);
        for (let i = toolAddedValues.length - 1; i >= 0; i--) {
          if (toolAddedValues[i] === key) toolAddedValues.splice(i, 1);
        }
      },
      clearTrackedToolFilters() {
        toolAddedValues.length = 0;
      },
      snapshot() {
        return {
          initialUserKeys: [...initialUserKeys],
          toolAddedValues: [...toolAddedValues]
        };
      }
    };
  }

  const state = {
    settings: {},
    container: null,
    stopped: false,
    running: false,
    name: '',
    level: 'campaign',
    originalTop: 0,
    allowedFilterInput: null,
    allowedClick: null,
    filterTracker: createFilterTracker()
  };

  const sleep = (ms) => chrome.runtime.sendMessage({ type: 'MAC_CONTENT_WAIT', ms });
  const visible = (node) => {
    if (!node) return false;
    const r = node.getBoundingClientRect();
    const style = getComputedStyle(node);
    return r.width > 2 && r.height > 2 && style.display !== 'none' && style.visibility !== 'hidden';
  };

  function hasClass(node, className) {
    if (!node) return false;
    if (node.classList?.contains) return node.classList.contains(className);
    if (Array.isArray(node.classes) && node.classes.includes(className)) return true;
    return new RegExp(`(?:^|\\s)${className}(?:\\s|$)`).test(String(node.getAttribute?.('class') || ''));
  }

  function openDrawers() {
    return [...document.querySelectorAll(GOOGLE_SELECTORS.settingsDrawer)]
      .filter((node) => visible(node) && !hasClass(node, 'mat-drawer-collapsed'));
  }

  function openDrawerBodies() {
    const bodies = [];
    for (const drawer of openDrawers()) {
      for (const body of drawer.querySelectorAll('div.slidealog-body')) {
        if (visible(body)) bodies.push(body);
      }
    }
    return bodies;
  }

  function defaultUiWaitMs() {
    return Math.min(10000, Math.max(2000, Number(state.settings.maxLoadWaitMs) || 10000));
  }

  async function waitFor(predicate, {
    timeoutMs = defaultUiWaitMs(),
    intervalMs = 150,
    timeoutMessage = 'Hết thời gian chờ giao diện Google Ads phản hồi.',
    errorCode = 'UI_NOT_FOUND',
    noRetry = false
  } = {}) {
    const deadline = Date.now() + timeoutMs;
    while (true) {
      if (state.stopped) throw new Error('__MAC_STOPPED__');
      const result = predicate();
      if (result !== null && result !== undefined && result !== false) return result;
      if (Date.now() >= deadline) {
        const msg = typeof timeoutMessage === 'function' ? timeoutMessage() : timeoutMessage;
        throw createGoogleError(msg, errorCode, noRetry);
      }
      await sleep(intervalMs);
    }
  }

  function assertSafeNavigationClick(node, options = {}) {
    if (!node) throw createGoogleError('Không có phần tử để bấm.', 'UI_NOT_FOUND', false);
    const aria = normalizeExactName(node.getAttribute?.('aria-label') || '');
    const labelText = visibleLabel(node);
    const rawText = normalizeExactName(node.textContent || '');
    const title = normalizeExactName(node.getAttribute?.('title') || '');
    const labels = [aria, labelText, title].filter(Boolean);

    if (node.closest?.('.status-picker, [aria-label="Change status"], [aria-label^="Edit this Ad status"]')) {
      throw createGoogleError('Đã chặn bấm nút đổi trạng thái trên Google Ads.', 'FORBIDDEN_ACTION', true);
    }

    const isCloseFab = node.matches?.(GOOGLE_SELECTORS.settingsDrawerClose) || aria.toLowerCase() === 'close';
    if (!isCloseFab && node.closest?.('material-fab') && [...labels, rawText].some((l) => /\bedit\b|chỉnh sửa/i.test(l))) {
      throw createGoogleError('Đã chặn bấm nút bút chì chỉnh sửa (edit FAB) trên Google Ads.', 'FORBIDDEN_ACTION', true);
    }

    for (const label of labels) {
      if (options.allowChipDelete && label.toLowerCase() === 'delete' && node.matches?.(GOOGLE_SELECTORS.filterChipRemoveButton)) {
        continue;
      }
      if (options.allowFilterDialogApply && label.toLowerCase() === 'apply') {
        continue;
      }
      if (FORBIDDEN_EXACT_RE.test(label) || FORBIDDEN_PREFIX_RE.test(label)) {
        throw createGoogleError(`Đã chặn bấm nút "${label}" để bảo đảm chỉ đọc trên Google Ads.`, 'FORBIDDEN_ACTION', true);
      }
    }
    if (node.closest?.('form input, form textarea, form select')) {
      throw createGoogleError('Đã chặn thao tác lên ô thiết lập quảng cáo.', 'FORBIDDEN_ACTION', true);
    }
  }

  function safeNavClick(node, options = {}) {
    assertSafeNavigationClick(node, options);
    state.allowedClick = node;
    try {
      node.click();
    } finally {
      state.allowedClick = null;
    }
  }

  function requireSingle(nodes, description) {
    if (nodes.length === 0) {
      throw createGoogleError(`Không tìm thấy ${description} trên Google Ads.`, 'UI_NOT_FOUND', false);
    }
    if (nodes.length > 1) {
      throw createGoogleError(`Tìm thấy ${nodes.length} phần tử khớp "${description}" (cần đúng 1). Tool dừng để không bấm nhầm.`, 'AMBIGUOUS_MATCH', true);
    }
    return nodes[0];
  }

  async function waitForSingle(finder, description, { timeoutMs = defaultUiWaitMs(), timeoutMessage = null } = {}) {
    return waitFor(() => {
      const nodes = finder();
      if (nodes.length === 1) return nodes[0];
      if (nodes.length > 1) {
        throw createGoogleError(`Tìm thấy ${nodes.length} phần tử khớp "${description}" (cần đúng 1). Tool dừng để không bấm nhầm.`, 'AMBIGUOUS_MATCH', true);
      }
      return null;
    }, {
      timeoutMs,
      timeoutMessage: timeoutMessage || `Không tìm thấy ${description} trên Google Ads.`,
      errorCode: 'UI_NOT_FOUND',
      noRetry: false
    });
  }

  // Read-only protection: never type into settings fields or the top app-bar
  // combobox; only explicitly unlocked table filter inputs may receive input.
  for (const type of ['click', 'beforeinput', 'keydown', 'paste', 'drop']) {
    document.addEventListener(type, (event) => {
      if (!state.running) return;
      if (type === 'click' && state.allowedClick && (event.target === state.allowedClick || state.allowedClick.contains?.(event.target))) {
        return;
      }
      if (state.allowedFilterInput && event.target === state.allowedFilterInput) {
        return;
      }
      if (!event.target?.closest?.('input, textarea, select, [contenteditable="true"], [role="textbox"], [role="searchbox"], [role="switch"], [role="checkbox"], [role="radio"], [role="combobox"]')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
  }

  function container(useSettingsDrawer = false) {
    if (useSettingsDrawer) {
      const drawers = openDrawerBodies();
      return requireSingle(drawers, 'vùng nội dung div.slidealog-body của drawer Settings');
    }
    if (state.settings.scrollSelector) {
      const custom = document.querySelector(state.settings.scrollSelector);
      if (custom) return custom;
      throw new Error('Không tìm thấy vùng cuộn tùy chọn trên Google Ads.');
    }
    const main = document.querySelector('main, [role="main"]') || document.body;
    const candidates = [...main.querySelectorAll('*'), main]
      .filter((node) => {
        const r = node.getBoundingClientRect();
        return visible(node) && r.width > innerWidth * .45 && r.height > innerHeight * .45
          && node.scrollHeight > node.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(node).overflowY);
      }).sort((a, b) => {
        const ar = a.getBoundingClientRect(), br = b.getBoundingClientRect();
        return br.width * br.height - ar.width * ar.height;
      });
    return candidates[0] || document.scrollingElement;
  }

  function pageName() {
    const entity = [...document.querySelectorAll(GOOGLE_SELECTORS.entityHeaderName)].find(visible);
    if (entity) return visibleLabel(entity);
    const heading = [...document.querySelectorAll('h1, [role="heading"][aria-level="1"], h2')].find(visible);
    return String(heading?.textContent || document.title || 'Google Ads').replace(/\s+/g, ' ').trim();
  }

  function snapshot() {
    const el = state.container;
    if (!el?.isConnected) throw new Error('Google đã thay vùng nội dung. Tool sẽ chụp lại từ đầu.');
    const raw = el === document.scrollingElement ? { left: 0, top: 0, width: innerWidth, height: innerHeight } : el.getBoundingClientRect();
    const left = Math.max(0, raw.left), top = Math.max(0, raw.top);
    return {
      name: state.name || pageName(), level: state.level,
      scrollTop: Math.round(el.scrollTop), scrollHeight: el.scrollHeight, clientHeight: el.clientHeight,
      atBottom: el.scrollTop + el.clientHeight >= el.scrollHeight - 5,
      rect: { left, top, width: Math.min(raw.left + raw.width, innerWidth) - left, height: Math.min(raw.top + raw.height, innerHeight) - top },
      viewportWidth: innerWidth, viewportHeight: innerHeight, devicePixelRatio,
      stickyCutoffX: null, advantageHighlight: null, backgroundColor: '#ffffff'
    };
  }

  function visibleProgressIndicators(root) {
    if (!root) return [];
    return [...root.querySelectorAll(PROGRESS_SELECTOR)].filter((node) => {
      const r = node.getBoundingClientRect();
      return visible(node) && r.bottom > 0 && r.top < innerHeight && !node.closest?.('[aria-label*="strength" i]');
    });
  }

  async function stable() {
    const start = Date.now();
    const max = Math.max(10000, Number(state.settings.maxLoadWaitMs) || 30000);
    let last = '', samples = 0;
    while (Date.now() - start < max) {
      if (state.stopped) throw new Error('__MAC_STOPPED__');
      await sleep(350);
      const el = state.container;
      if (!el?.isConnected) throw new Error('Google đang chuyển màn.');
      const scope = el.closest?.(GOOGLE_SELECTORS.settingsDrawer) || el;
      const loaders = visibleProgressIndicators(scope);
      const value = `${el.scrollHeight}:${el.scrollTop}:${(el.innerText || '').slice(0, 18000)}`;
      samples = value === last ? samples + 1 : 0; last = value;
      const minWait = state.settings.capturePace === 'steady' ? Math.max(1000, Number(state.settings.settleMs) || 1800) : 1000;
      if (!loaders.length && samples >= 3 && Date.now() - start >= minWait) return;
    }
    throw new Error('Google Ads chưa tải xong nội dung để chụp.');
  }

  async function prepare(level, name = '', options = {}) {
    state.level = level || state.settings.googleLevel || 'campaign';
    state.name = name;
    state.container = container(options.useSettingsDrawer === true);
    state.originalTop = state.container.scrollTop;
    for (let attempt = 0; attempt < 4; attempt++) {
      state.container.scrollTop = 0;
      await sleep(250);
      if (state.container.scrollTop <= 2) break;
    }
    await stable();
    return snapshot();
  }

  function readEditModeChips() {
    return [...document.querySelectorAll(GOOGLE_SELECTORS.activeFilterChip)]
      .filter(visible)
      .map((el) => {
        const textEl = el.querySelector(GOOGLE_SELECTORS.filterChipText);
        return { el, key: visibleLabel(textEl || el) };
      })
      .filter((chip) => chip.key);
  }

  function readCollapsedFilterOptions() {
    return [...document.querySelectorAll(GOOGLE_SELECTORS.activeFiltersListOption)]
      .filter(visible)
      .map((el) => ({ el, key: visibleLabel(el) }))
      .filter((opt) => opt.key);
  }

  function readViewAllPredicates() {
    const containers = [...document.querySelectorAll(GOOGLE_SELECTORS.viewAllPopup)].filter(visible);
    const nodes = containers.length
      ? containers.flatMap((c) => [...c.querySelectorAll(GOOGLE_SELECTORS.viewAllPredicateText)])
      : [...document.querySelectorAll(GOOGLE_SELECTORS.viewAllPredicateText)];
    return nodes
      .filter(visible)
      .map((el) => ({ el, key: visibleLabel(el) }))
      .filter((item) => item.key);
  }

  async function closeViewAllPopupIfOpen() {
    const closeBtns = [...document.querySelectorAll(GOOGLE_SELECTORS.viewAllPopupClose)].filter(visible);
    if (closeBtns.length === 1) {
      safeNavClick(closeBtns[0]);
      await sleep(150);
    }
  }

  function readFilterCountBadge() {
    const badge = [...document.querySelectorAll(GOOGLE_SELECTORS.filterCountBadge)].find(visible);
    if (!badge) return 0;
    const n = Number.parseInt(visibleLabel(badge), 10);
    return Number.isFinite(n) ? n : 0;
  }

  function findFilterCountButton() {
    const buttons = [...document.querySelectorAll(`${GOOGLE_SELECTORS.filterBar} [aria-label^="Show "][aria-label*="active filter" i]`)].filter(visible);
    if (buttons.length === 1) return buttons[0];
    const badge = [...document.querySelectorAll(GOOGLE_SELECTORS.filterCountBadge)].find(visible);
    return badge?.closest?.('button, [role="button"], material-button') || null;
  }

  async function closeFilterPanelIfOpen() {
    const closeBtns = [...document.querySelectorAll(GOOGLE_SELECTORS.closeFilterPanelButton)].filter(visible);
    if (closeBtns.length === 1) {
      safeNavClick(closeBtns[0]);
      await sleep(150);
    }
  }

  async function initFilters() {
    let chips = readEditModeChips();
    const viewAllLabel = [...document.querySelectorAll(GOOGLE_SELECTORS.viewAllFiltersLabel)].find(visible);
    if (viewAllLabel) {
      safeNavClick(viewAllLabel);
      try {
        const hiddenPredicates = await waitFor(() => {
          const items = readViewAllPredicates();
          return items.length ? items : null;
        }, { timeoutMs: 2500 });
        chips = [...chips, ...hiddenPredicates];
      } catch {}
      await closeViewAllPopupIfOpen();
    } else if (!chips.length && readFilterCountBadge() > 0) {
      const countBtn = findFilterCountButton();
      if (countBtn) {
        safeNavClick(countBtn);
        try {
          chips = await waitFor(() => {
            const editChips = readEditModeChips();
            if (editChips.length) return editChips;
            const collapsed = readCollapsedFilterOptions();
            return collapsed.length ? collapsed : null;
          }, { timeoutMs: 2500 });
        } catch {
          chips = [];
        }
        await closeFilterPanelIfOpen();
      }
    }
    const captured = state.filterTracker.captureInitial(chips);
    return { ok: true, initialFilters: captured };
  }

  async function clearToolFilters() {
    if (!state.filterTracker.hasToolFilters()) {
      await closeViewAllPopupIfOpen();
      await closeFilterPanelIfOpen();
      return { ok: true, removed: 0 };
    }

    let removed = 0;
    const deletedKeys = [];
    const maxPasses = 10;
    for (let pass = 0; pass < maxPasses && state.filterTracker.hasToolFilters(); pass++) {
      let current = readEditModeChips();
      let toRemove = state.filterTracker.toolAddedChipsToRemove(current);

      if (!toRemove.length) {
        // Primary verified path when bar is partially or fully collapsed behind "+ N more":
        // open view-all popup -> click exact tool predicate -> edit mode shows all chips.
        const viewAllLabels = [...document.querySelectorAll(GOOGLE_SELECTORS.viewAllFiltersLabel)].filter(visible);
        if (viewAllLabels.length === 1) {
          safeNavClick(viewAllLabels[0]);
          let predicates = [];
          try {
            predicates = await waitFor(() => {
              const items = readViewAllPredicates();
              return items.length ? items : null;
            }, { timeoutMs: 2500 });
          } catch {}
          const targetPred = state.filterTracker.toolAddedChipsToRemove(predicates)[0];
          if (targetPred) {
            safeNavClick(targetPred.el);
            try {
              await waitFor(() => state.filterTracker.toolAddedChipsToRemove(readEditModeChips()).length > 0, { timeoutMs: 2500 });
            } catch {}
            current = readEditModeChips();
            toRemove = state.filterTracker.toolAddedChipsToRemove(current);
          } else {
            await closeViewAllPopupIfOpen();
          }
        }
      }

      if (!toRemove.length) {
        // Last fallback: filter count button list.
        const countBtn = findFilterCountButton();
        if (countBtn) {
          safeNavClick(countBtn);
          try {
            await waitFor(() => readEditModeChips().length || readCollapsedFilterOptions().length, { timeoutMs: 2500 });
          } catch {}
          current = readEditModeChips();
          toRemove = state.filterTracker.toolAddedChipsToRemove(current);
          if (!toRemove.length) {
            const collapsed = readCollapsedFilterOptions();
            const targetOpt = state.filterTracker.toolAddedChipsToRemove(collapsed)[0];
            if (targetOpt) {
              safeNavClick(targetOpt.el);
              try {
                await waitFor(() => state.filterTracker.toolAddedChipsToRemove(readEditModeChips()).length > 0, { timeoutMs: 2500 });
              } catch {}
              current = readEditModeChips();
              toRemove = state.filterTracker.toolAddedChipsToRemove(current);
            }
          }
        }
      }

      if (!toRemove.length) break;

      const chip = toRemove[0];
      const delBtns = [...chip.el.querySelectorAll(GOOGLE_SELECTORS.filterChipRemoveButton)].filter(visible);
      if (delBtns.length !== 1) {
        await closeViewAllPopupIfOpen();
        await closeFilterPanelIfOpen();
        return {
          ok: false,
          removed,
          error: `Không xoá được bộ lọc tool đã thêm: "${chip.key}". Hãy xoá tay chip này trên bảng.`,
          errorCode: 'UI_NOT_FOUND'
        };
      }
      safeNavClick(delBtns[0], { allowChipDelete: true });
      let stillPresent = false;
      try {
        await waitFor(() => !readEditModeChips().some((c) => c.key === chip.key), { timeoutMs: 4000 });
      } catch (err) {
        if (err.message === '__MAC_STOPPED__') throw err;
        stillPresent = true;
      }
      if (!stillPresent) {
        state.filterTracker.markRemoved(chip.key);
        deletedKeys.push(chip.key);
        removed += 1;
      } else {
        break;
      }
    }

    await closeViewAllPopupIfOpen();
    await closeFilterPanelIfOpen();

    // Verify no tracked tool chips remain in tracker, edit chips, or view-all popup/bar.
    const remainingTracked = state.filterTracker.snapshot().toolAddedValues;
    if (remainingTracked.length) {
      return {
        ok: false,
        removed,
        error: `Không xoá được bộ lọc tool đã thêm: "${remainingTracked[0]}". Hãy xoá tay chip này trên bảng.`,
        errorCode: 'UI_NOT_FOUND'
      };
    }
    if (deletedKeys.length) {
      const findLingered = () => {
        const visibleNow = new Set([
          ...readEditModeChips().map((c) => c.key),
          ...readViewAllPredicates().map((c) => c.key)
        ]);
        return deletedKeys.find((k) => visibleNow.has(k)) || null;
      };
      let lingered = null;
      try {
        await waitFor(() => !findLingered(), { timeoutMs: 3000 });
      } catch (err) {
        if (err.message === '__MAC_STOPPED__') throw err;
        lingered = findLingered();
      }
      if (lingered) {
        state.filterTracker.recordAdded(lingered);
        return {
          ok: false,
          removed,
          error: `Không xoá được bộ lọc tool đã thêm: "${lingered}". Hãy xoá tay chip này trên bảng.`,
          errorCode: 'UI_NOT_FOUND'
        };
      }
    }
    return { ok: true, removed };
  }

  async function closeSettingsDrawerIfOpen() {
    const drawers = openDrawers();
    if (!drawers.length) return { ok: true, closed: false };
    const closeBtns = drawers
      .flatMap((drawer) => [...drawer.querySelectorAll(GOOGLE_SELECTORS.settingsDrawerClose)])
      .filter(visible);
    const closeBtn = requireSingle(closeBtns, 'nút đóng drawer (Close)');
    safeNavClick(closeBtn);
    await sleep(150);
    return { ok: true, closed: true };
  }

  function typeIntoFilterInput(input, value) {
    if (!input) throw createGoogleError('Không tìm thấy ô nhập bộ lọc.', 'UI_NOT_FOUND', false);
    const aria = normalizeExactName(input.getAttribute?.('aria-label') || '');
    const role = normalizeExactName(input.getAttribute?.('role') || '').toLowerCase();
    if (/top performing campaigns/i.test(aria) || input.closest?.('header, [role="banner"], [class*="app-bar"]')) {
      throw createGoogleError('Đã chặn gõ vào ô combobox thanh ứng dụng phía trên.', 'FORBIDDEN_ACTION', true);
    }
    if (input.closest?.(GOOGLE_SELECTORS.settingsDrawer)) {
      throw createGoogleError('Đã chặn gõ vào ô thiết lập quảng cáo.', 'FORBIDDEN_ACTION', true);
    }
    if (role === 'combobox' && aria.toLowerCase() !== 'add filter') {
      throw createGoogleError('Đã chặn gõ vào ô combobox không thuộc bộ lọc bảng.', 'FORBIDDEN_ACTION', true);
    }
    state.allowedFilterInput = input;
    try {
      input.focus?.();
      input.value = String(value ?? '');
      input.dispatchEvent?.(new Event('input', { bubbles: true }));
    } finally {
      state.allowedFilterInput = null;
    }
  }

  function findToolbarSearchButtons() {
    const primary = [...document.querySelectorAll(GOOGLE_SELECTORS.tableToolbarSearchButton)]
      .filter((btn) => visible(btn) && visibleLabel(btn).toLowerCase() === 'search');
    if (primary.length) return primary;
    return [...document.querySelectorAll(GOOGLE_SELECTORS.tableToolbarSearchButtonFallback)]
      .filter((btn) => visible(btn) && visibleLabel(btn).toLowerCase() === 'search');
  }

  async function filterTableAndOpen({ level, name, campaignId = '', adGroupId = '' }) {
    const searchBtn = await waitForSingle(findToolbarSearchButtons, 'nút Search trên thanh công cụ bảng');
    safeNavClick(searchBtn);

    const input = await waitForSingle(
      () => [...document.querySelectorAll(GOOGLE_SELECTORS.tableFilterSearchbox)].filter((el) => {
        if (!visible(el)) return false;
        const aria = normalizeExactName(el.getAttribute?.('aria-label') || '');
        return !/top performing campaigns/i.test(aria);
      }),
      'ô lọc bảng (input[role="searchbox"])'
    );
    typeIntoFilterInput(input, name);

    // Keep polling past initial "Recent campaigns" suggestions until the matching
    // "Filter ... by <name>" option arrives or timeout expires.
    const suggestionOption = await waitFor(() => {
      const listbox = [...document.querySelectorAll(GOOGLE_SELECTORS.filterSuggestionsListbox)].find(visible);
      if (!listbox) return null;
      const opts = [...listbox.querySelectorAll(GOOGLE_SELECTORS.filterSuggestionOption)].filter(visible);
      if (!opts.length) return null;
      const matched = matchFilterSuggestionOption(opts, name, level);
      if (matched.status === 'ambiguous') {
        throw createGoogleError(
          `Có nhiều hơn một tuỳ chọn lọc bảng cho "${name}". Tool dừng để không chọn bừa.`,
          'AMBIGUOUS_MATCH',
          true
        );
      }
      return matched.status === 'match' ? matched.option : null;
    }, {
      timeoutMessage: `Không thấy gợi ý lọc bảng "Filter ... by ${name}" trên Google Ads (không dùng "Or go to").`,
      errorCode: 'UI_NOT_FOUND',
      noRetry: false
    });

    const beforeChips = new Set(readEditModeChips().map((c) => c.key));
    const beforeBadge = readFilterCountBadge();
    safeNavClick(suggestionOption);

    const filterAppliedStart = Date.now();
    let addedChip = null;
    try {
      await waitFor(() => {
        const afterChips = readEditModeChips();
        const fresh = afterChips.find((c) => !beforeChips.has(c.key));
        if (fresh) { addedChip = fresh; return true; }
        if (readFilterCountBadge() !== beforeBadge) return true;
        return Date.now() - filterAppliedStart >= 450;
      }, { timeoutMs: Math.min(4000, defaultUiWaitMs()) });
    } catch {}
    await sleep(150);

    const defaultChipText = level === 'adgroup' || level === 'adset'
      ? `Ad group name contains ${normalizeExactName(name)}`
      : `Campaign name contains ${normalizeExactName(name)}`;
    state.filterTracker.recordAdded(addedChip ? addedChip.key : defaultChipText);

    const domRows = [...document.querySelectorAll(GOOGLE_SELECTORS.tableRow)]
      .filter(visible)
      .map((rowEl) => {
        const link = rowEl.querySelector(GOOGLE_SELECTORS.tableRowNameLink);
        if (!link) return null;
        const idCell = level === 'campaign' ? rowEl.querySelector(GOOGLE_SELECTORS.tableRowCampaignIdCell) : null;
        return {
          el: link,
          name: visibleLabel(link),
          href: link.getAttribute?.('href') || '',
          id: idCell ? visibleLabel(idCell) : ''
        };
      })
      .filter(Boolean);

    const expectedId = level === 'campaign' ? campaignId : adGroupId;
    const match = exactRowMatches(domRows, name, expectedId, level);
    safeNavClick(match.el);

    try {
      await waitFor(() => {
        const parsed = parseGoogleUrl(location.href);
        if (level === 'campaign') return parsed.campaignId ? parsed : null;
        return parsed.adGroupId ? parsed : null;
      }, {
        timeoutMs: Math.max(10000, Number(state.settings.maxLoadWaitMs) || 30000),
        timeoutMessage: `Google Ads chưa chuyển sang trang ${LEVEL_LABELS[level] || level} "${name}".`,
        errorCode: 'UI_NOT_FOUND',
        noRetry: false
      });
    } catch (error) {
      // If URL already navigated with a wrong ID, verifyUrlIds throws ID_MISMATCH; otherwise rethrow slow-load timeout.
      const parsed = parseGoogleUrl(location.href);
      if (parsed.campaignId || parsed.adGroupId) {
        verifyUrlIds(location.href, {
          campaignId,
          adGroupId: level === 'adgroup' || level === 'adset' ? adGroupId : ''
        });
      }
      throw error;
    }

    const verified = verifyUrlIds(location.href, {
      campaignId,
      adGroupId: level === 'adgroup' || level === 'adset' ? adGroupId : ''
    });
    return { ok: true, parsed: verified };
  }

  async function waitForDrawerReady(level = 'campaign') {
    const sectionHeading = level === 'adgroup' || level === 'adset' ? 'Ad group name' : 'Campaign name';
    const timeoutMs = Math.max(20000, Number(state.settings.maxLoadWaitMs) || 30000);
    let lastHeight = -1;
    let stableSince = 0;

    return waitFor(() => {
      const drawers = openDrawers();
      const bodies = openDrawerBodies();
      if (bodies.length !== 1) {
        lastHeight = -1;
        stableSince = 0;
        return null;
      }
      const body = bodies[0];
      const drawerScope = body.closest?.(GOOGLE_SELECTORS.settingsDrawer) || drawers[0] || body;
      if (visibleProgressIndicators(drawerScope).length > 0) {
        lastHeight = -1;
        stableSince = 0;
        return null;
      }
      const text = readDrawerText(body);
      const section = extractDrawerSectionLine(text, sectionHeading);
      if (!section.found) {
        lastHeight = -1;
        stableSince = 0;
        return null;
      }
      const height = body.scrollHeight || 0;
      const now = Date.now();
      if (height !== lastHeight) {
        lastHeight = height;
        stableSince = now;
        return null;
      }
      if (now - stableSince < 800) return null;
      return { body, text };
    }, {
      timeoutMs,
      intervalMs: 150,
      timeoutMessage: `Drawer Settings chưa tải xong mục ${sectionHeading}.`,
      errorCode: 'UI_NOT_FOUND',
      noRetry: false
    });
  }

  async function waitForRsaAssetDetailsReady() {
    const timeoutMs = Math.max(20000, Number(state.settings.maxLoadWaitMs) || 30000);
    let lastSig = '';
    let stableSince = 0;

    return waitFor(() => {
      const entityEl = [...document.querySelectorAll(GOOGLE_SELECTORS.entityHeaderName)].find(visible);
      const entityName = visibleLabel(entityEl);
      if (!entityName) {
        lastSig = '';
        stableSince = 0;
        return null;
      }
      const assetRows = [...document.querySelectorAll(GOOGLE_SELECTORS.tableRow)]
        .filter((row) => visible(row) && row.querySelector?.('ess-cell'));
      if (!assetRows.length) {
        lastSig = '';
        stableSince = 0;
        return null;
      }
      const mainScope = document.querySelector('main, [role="main"]') || document.body;
      if (visibleProgressIndicators(mainScope).length > 0) {
        lastSig = '';
        stableSince = 0;
        return null;
      }
      const scrollEl = document.scrollingElement || document.body;
      const sig = `${assetRows.length}:${scrollEl?.scrollHeight || 0}:${entityName}`;
      const now = Date.now();
      if (sig !== lastSig) {
        lastSig = sig;
        stableSince = now;
        return null;
      }
      if (now - stableSince < 800) return null;
      return { entityName, rowCount: assetRows.length };
    }, {
      timeoutMs,
      intervalMs: 150,
      timeoutMessage: 'Trang chi tiết RSA (rsaassetdetails) chưa tải xong tên Ad group và bảng asset.',
      errorCode: 'UI_NOT_FOUND',
      noRetry: false
    });
  }

  async function openSettingsDrawer({ level, name, campaignId = '', adGroupId = '' }) {
    verifyUrlIds(location.href, {
      campaignId,
      adGroupId: level === 'adgroup' || level === 'adset' ? adGroupId : ''
    });

    const expectedText = level === 'adgroup' || level === 'adset' ? 'Ad group settings' : 'Campaign settings';
    const settingsBtn = await waitForSingle(
      () => matchSettingsButtons([...document.querySelectorAll(GOOGLE_SELECTORS.settingsButton)].filter(visible), level),
      `nút "${expectedText}" trên thanh tiêu đề Google Ads`
    );
    safeNavClick(settingsBtn);

    const { text } = await waitForDrawerReady(level);
    const expectedId = level === 'campaign' ? campaignId : adGroupId;
    verifyDrawerEntityName(text, name, level, expectedId);
    return { ok: true, url: location.href };
  }

  async function verifyCurrentScreen({ level, name = '', campaignId = '', adGroupId = '', adId = '', adGroupName = '' }) {
    if (level === 'ad') {
      // Check URL IDs immediately before waiting for progressive DOM load.
      verifyUrlIds(location.href, { campaignId, adGroupId, adId });
      const ready = await waitForRsaAssetDetailsReady();
      return verifyScreenBeforeCapture({
        href: location.href,
        visibleName: ready.entityName,
        expected: { level: 'ad', campaignId, adGroupId, adId, adGroupName }
      });
    }
    const entityEl = [...document.querySelectorAll(GOOGLE_SELECTORS.entityHeaderName)].find(visible);
    const visibleName = visibleLabel(entityEl);
    const drawerBody = openDrawerBodies()[0];
    let drawerText = '';
    if (drawerBody) {
      const ready = await waitForDrawerReady(level);
      drawerText = ready.text;
    }
    return verifyScreenBeforeCapture({
      href: location.href,
      visibleName,
      drawerText,
      expected: { level, name, campaignId, adGroupId }
    });
  }

  function isApplyButton(btn) {
    if (!visible(btn)) return false;
    const label = visibleLabel(btn).toLowerCase();
    const aria = normalizeExactName(btn.getAttribute?.('aria-label') || '').toLowerCase();
    return label === 'apply' || aria === 'apply';
  }

  function innermostVisibleDialogs() {
    const all = [...document.querySelectorAll('div[role="dialog"], [role="dialog"], .filter-editor-dialog, material-dialog')].filter(visible);
    return all.filter((candidate) => !all.some((other) => other !== candidate && candidate.contains?.(other)));
  }

  function findAdIdValueDialogs() {
    return innermostVisibleDialogs().filter((el) => {
      if (!/(^|\s)Ad ID(\s|$)/i.test(blockText(el))) return false;
      const inputs = [...el.querySelectorAll('input, textarea, [role="textbox"]')].filter(visible);
      if (inputs.length !== 1) return false;
      const applyBtns = [...el.querySelectorAll('button, material-button, [role="button"]')].filter(isApplyButton);
      return applyBtns.length >= 1;
    });
  }

  function describeVisibleDialogs() {
    const dialogs = innermostVisibleDialogs();
    if (!dialogs.length) return 'Thấy 0 dialog';
    const samples = dialogs.slice(0, 3).map((d) => `"${blockText(d).slice(0, 60)}"`).join(', ');
    return `Thấy ${dialogs.length} dialog: ${samples}`;
  }

  async function getAdShareLink({ campaignId = '', adGroupId = '', adId = '' }) {
    const wantedAdId = String(adId || '').trim();
    if (!wantedAdId) {
      throw createGoogleError('Thiếu Ad ID để lấy link Share preview.', 'ID_MISMATCH', true);
    }
    verifyUrlIds(location.href, { campaignId, adGroupId });

    const chipText = `Ad ID = ${wantedAdId}`;
    let shareDialogOpen = false;
    let valueDialogOpen = false;
    let obtainedLink = '';
    try {
      const addBtn = await waitForSingle(
        () => [...document.querySelectorAll(GOOGLE_SELECTORS.addFilterButton)].filter(visible),
        'nút Add filter trên bảng Ads'
      );
      safeNavClick(addBtn);

      const fieldInput = await waitForSingle(
        () => [...document.querySelectorAll('input[aria-label="Add filter"][placeholder="Search"]')].filter(visible),
        'ô tìm trường bộ lọc (aria-label="Add filter", placeholder="Search")'
      );
      typeIntoFilterInput(fieldInput, 'Ad ID');

      const adIdItem = await waitForSingle(
        () => [...document.querySelectorAll('[role="menuitem"], [role="option"]')]
          .filter((el) => visible(el) && visibleLabel(el).toLowerCase() === 'ad id'),
        'mục lọc "Ad ID"'
      );
      safeNavClick(adIdItem);
      valueDialogOpen = true;

      const filterDialog = await waitForSingle(
        findAdIdValueDialogs,
        'hộp thoại nhập giá trị bộ lọc "Ad ID"',
        {
          timeoutMessage: () => `Không tìm thấy hộp thoại nhập giá trị bộ lọc "Ad ID" trên Google Ads. (${describeVisibleDialogs()})`
        }
      );

      const valueInput = await waitForSingle(
        () => [...filterDialog.querySelectorAll('input, textarea, [role="textbox"]')].filter(visible),
        'ô nhập giá trị Ad ID'
      );
      typeIntoFilterInput(valueInput, wantedAdId);

      const applyBtn = await waitForSingle(
        () => [...filterDialog.querySelectorAll('button, material-button, [role="button"]')].filter(isApplyButton),
        'nút Apply của hộp thoại lọc Ad ID'
      );
      // Only Apply allowed: the filter value dialog opened by the tool itself.
      safeNavClick(applyBtn, { allowFilterDialogApply: true });
      valueDialogOpen = false;
      state.filterTracker.recordAdded(chipText);

      await waitFor(() => {
        const activeChips = readEditModeChips();
        const collapsedOpts = activeChips.length ? [] : readCollapsedFilterOptions();
        const viewAllPreds = readViewAllPredicates();
        const allChipTexts = [...activeChips, ...collapsedOpts, ...viewAllPreds].map((c) => c.key);
        return allChipTexts.includes(chipText);
      }, {
        timeoutMessage: `Không xác nhận được chip bộ lọc "${chipText}" trên bảng Ads. Tool dừng để tránh lấy nhầm Preview.`,
        errorCode: 'ID_MISMATCH',
        noRetry: true
      });
      await sleep(150);

      const previewRows = [...document.querySelectorAll(GOOGLE_SELECTORS.tableRow)]
        .filter(visible)
        .map((rowEl) => {
          const previewLink = rowEl.querySelector(GOOGLE_SELECTORS.adRowPreviewLink);
          return previewLink && visible(previewLink) ? { rowEl, previewLink } : null;
        })
        .filter(Boolean);
      const singleRow = requireSingleAdRowForPreview(previewRows, wantedAdId);
      safeNavClick(singleRow.previewLink);

      const shareBtn = await waitForSingle(
        () => [...document.querySelectorAll(GOOGLE_SELECTORS.sharePreviewButton)]
          .filter((btn) => visible(btn) && visibleLabel(btn).toLowerCase() === 'share'),
        'nút Share trong drawer Preview',
        { timeoutMs: Math.max(10000, Number(state.settings.maxLoadWaitMs) || 30000) }
      );
      safeNavClick(shareBtn);
      shareDialogOpen = true;

      const shareUrl = await waitFor(() => {
        const urlNodes = [...document.querySelectorAll(GOOGLE_SELECTORS.shareableUrl)].filter(visible);
        if (urlNodes.length !== 1) return null;
        const candidate = normalizeExactName(urlNodes[0].textContent || '');
        return candidate || null;
      }, {
        timeoutMs: Math.max(10000, Number(state.settings.maxLoadWaitMs) || 30000),
        timeoutMessage: 'Không đọc được link Share preview từ span.shareable-url.',
        errorCode: 'UI_NOT_FOUND',
        noRetry: false
      });
      if (!isValidGoogleSharePreviewUrl(shareUrl)) {
        throw createGoogleError('Link đọc từ span.shareable-url không đúng định dạng ExternalPreview.', 'UI_NOT_FOUND', false);
      }

      const doneBtn = await waitForSingle(
        () => [...document.querySelectorAll('[role="dialog"] button, [role="dialog"] material-button, material-dialog button, material-dialog material-button')]
          .filter((btn) => visible(btn) && visibleLabel(btn).toLowerCase() === 'done'),
        'nút Done trong hộp thoại Share preview'
      );
      safeNavClick(doneBtn);
      shareDialogOpen = false;

      await closeSettingsDrawerIfOpen();
      obtainedLink = shareUrl;
    } finally {
      if (valueDialogOpen) {
        try {
          const matchedDialogs = findAdIdValueDialogs();
          const dialog = matchedDialogs[0] || innermostVisibleDialogs().find((el) => /(^|\s)Ad ID(\s|$)/i.test(blockText(el)));
          const closeBtn = dialog && [...dialog.querySelectorAll('material-button[aria-label="Close"], button, material-button, material-fab, [role="button"]')]
            .find((btn) => visible(btn) && (
              normalizeExactName(btn.getAttribute?.('aria-label') || '').toLowerCase() === 'close'
              || visibleLabel(btn).toLowerCase() === 'close'
            ));
          if (closeBtn) safeNavClick(closeBtn);
        } catch {}
      }
      if (shareDialogOpen) {
        try {
          const doneBtn = [...document.querySelectorAll('[role="dialog"] button, [role="dialog"] material-button, material-dialog button, material-dialog material-button')]
            .find((btn) => visible(btn) && /^(?:done|close)$/i.test(visibleLabel(btn)));
          if (doneBtn) safeNavClick(doneBtn);
        } catch {}
      }
      try { await closeSettingsDrawerIfOpen(); } catch {}
      let cleanupRes = null;
      try { cleanupRes = await clearToolFilters(); } catch (err) { cleanupRes = { ok: false, error: err.message }; }
      if (obtainedLink) {
        return cleanupRes && cleanupRes.ok === false
          ? { ok: true, link: obtainedLink, cleanupWarning: cleanupRes.error }
          : { ok: true, link: obtainedLink };
      }
    }
  }

  chrome.runtime.onMessage.addListener((message, _sender, respond) => {
    if (![
      'MAC_CAPTURE_INIT', 'MAC_DETECT_LEVEL', 'MAC_ENTITY_PREPARE',
      'MAC_PREVIEW_SNAPSHOT', 'MAC_PREVIEW_SCROLL', 'MAC_CONTENT_STOP',
      'MAC_RESTORE', 'MAC_GET_PREVIEW_LINK',
      'MAC_GOOGLE_INIT_FILTERS', 'MAC_GOOGLE_FILTER_AND_OPEN',
      'MAC_GOOGLE_OPEN_SETTINGS', 'MAC_GOOGLE_CLOSE_DRAWER',
      'MAC_GOOGLE_VERIFY_SCREEN', 'MAC_GOOGLE_CLEAR_TOOL_FILTERS',
      'MAC_GOOGLE_GET_AD_SHARE_LINK'
    ].includes(message.type)) return false;
    (async () => {
      if (message.type === 'MAC_CAPTURE_INIT') {
        state.settings = message.settings || {}; state.stopped = false; state.running = true;
        return { ok: true, version: GOOGLE_VERSION };
      }
      if (message.type === 'MAC_DETECT_LEVEL') return { ok: true, level: state.settings.googleLevel || 'campaign' };
      if (message.type === 'MAC_ENTITY_PREPARE') {
        return { ok: true, snapshot: await prepare(message.level, message.name || '', { useSettingsDrawer: message.useSettingsDrawer === true }) };
      }
      if (message.type === 'MAC_PREVIEW_SNAPSHOT') return { ok: true, snapshot: snapshot() };
      if (message.type === 'MAC_PREVIEW_SCROLL') {
        const el = state.container, before = el.scrollTop;
        const target = message.toBottom ? el.scrollHeight - el.clientHeight : before + Math.max(100, Math.floor(el.clientHeight * (1 - (Number(message.overlapRatio) || .25))));
        await window.__captureScrollTo(el, target, () => state.stopped);
        await stable();
        return { ok: true, moved: Math.abs(el.scrollTop - before) > 2, snapshot: snapshot() };
      }
      if (message.type === 'MAC_CONTENT_STOP') { state.stopped = true; return { ok: true }; }
      if (message.type === 'MAC_RESTORE') {
        try { await closeSettingsDrawerIfOpen(); } catch {}
        try { await clearToolFilters(); } catch {}
        state.running = false;
        state.allowedFilterInput = null;
        state.allowedClick = null;
        if (state.container?.isConnected) state.container.scrollTop = state.originalTop;
        return { ok: true };
      }
      if (message.type === 'MAC_GET_PREVIEW_LINK') throw new Error('Dùng MAC_GOOGLE_GET_AD_SHARE_LINK cho Google SEM Preview.');
      if (message.type === 'MAC_GOOGLE_INIT_FILTERS') return initFilters();
      if (message.type === 'MAC_GOOGLE_FILTER_AND_OPEN') return filterTableAndOpen(message);
      if (message.type === 'MAC_GOOGLE_OPEN_SETTINGS') return openSettingsDrawer(message);
      if (message.type === 'MAC_GOOGLE_CLOSE_DRAWER') return closeSettingsDrawerIfOpen();
      if (message.type === 'MAC_GOOGLE_VERIFY_SCREEN') return verifyCurrentScreen(message);
      if (message.type === 'MAC_GOOGLE_CLEAR_TOOL_FILTERS') return clearToolFilters();
      if (message.type === 'MAC_GOOGLE_GET_AD_SHARE_LINK') return getAdShareLink(message);
      return { ok: false, error: 'Thao tác này chưa được hỗ trợ trên Google Ads.' };
    })().then(respond).catch((error) => respond({
      ok: false,
      error: error.message,
      noRetry: error.noRetry === true,
      errorCode: error.code || ''
    }));
    return true;
  });
})();
