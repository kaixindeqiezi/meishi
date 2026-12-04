import crypto from 'node:crypto';

const DAY_MS = 24 * 60 * 60 * 1000;
const UNIT_ALIASES = new Map([
  ['公斤', 'kg'], ['千克', 'kg'], ['kg', 'kg'], ['斤', 'jin'], ['克', 'g'], ['g', 'g'],
  ['毫升', 'ml'], ['ml', 'ml'], ['升', 'l'], ['l', 'l'], ['个', 'each'], ['只', 'each'], ['枚', 'each'], ['袋', 'pack'], ['包', 'pack'], ['盒', 'pack']
]);
const UNIT_FACTORS = new Map([
  ['kg', { baseUnit: 'kg', factor: 1 }], ['jin', { baseUnit: 'kg', factor: 0.5 }], ['g', { baseUnit: 'kg', factor: 0.001 }],
  ['l', { baseUnit: 'l', factor: 1 }], ['ml', { baseUnit: 'l', factor: 0.001 }], ['each', { baseUnit: 'each', factor: 1 }], ['pack', { baseUnit: 'pack', factor: 1 }]
]);
const RECEIPT_NOISE = /^(合\s*计|总\s*计|应\s*付|实\s*付|支付|金额|找\s*零|优惠|折扣|现金|微信|支付宝|收银员|小票|商品|数量|单价|欢迎光临|谢谢惠顾|码洋|会员|订单|流水)/i;

export function today() { return new Date().toISOString().slice(0, 10); }
export function id(prefix) { return `${prefix}_${crypto.randomUUID()}`; }
export function moneyToCents(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(String(value).replace(/[￥¥,]/g, '').trim());
  return Number.isFinite(number) ? Math.round(number * 100) : null;
}
export function normalizeUnit(value) { return UNIT_ALIASES.get(String(value || '').trim().toLowerCase()) || String(value || '').trim().toLowerCase() || null; }
function normalizedUnitInfo(unit) { return UNIT_FACTORS.get(unit) || { baseUnit: unit || null, factor: 1 }; }
export function normalizeName(value, db) {
  const raw = String(value || '').trim().replace(/^[*＊]+/, '').trim();
  if (!raw) return '';
  const row = db.prepare('SELECT canonical_name FROM ingredient_aliases WHERE alias = ?').get(raw);
  return row?.canonical_name || raw.replace(/[（(].*?[）)]/g, '').trim();
}
export function dateDiffDays(from, to = today()) {
  if (!from) return null;
  const diff = Math.floor((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
  return Math.max(0, diff);
}

export function parseReceiptText(rawText) {
  const lines = String(rawText || '').split(/\r?\n/).map(line => line.replace(/[|｜]/g, ' ').replace(/(?<=[\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/g, '').replace(/\s+/g, ' ').trim()).filter(Boolean);
  let purchasedAt = '';
  const dateMatch = lines.join(' ').match(/(20\s*\d{2})\s*[\/.年-]\s*(\d{1,2})\s*[\/.月-]\s*(\d{1,2})/);
  if (dateMatch) purchasedAt = `${dateMatch[1]}-${String(dateMatch[2]).padStart(2, '0')}-${String(dateMatch[3]).padStart(2, '0')}`;
  let total = null;
  const totalCandidates = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const direct = line.match(/(?:收款|合\s*计|总\s*计|应\s*付|实\s*付|支付|金额|amount)[^\d]{0,14}(\d{1,6}(?:[.,]\d{1,2})?)/i);
    if (direct) totalCandidates.push(direct[1].replace(',', '.'));
    if (/(?:收款|合\s*计|总\s*计|应\s*付|实\s*付|支付)\s*[:：]?\s*$/i.test(line)) {
      for (const next of lines.slice(index + 1, index + 4)) {
        const value = next.match(/(\d{1,6}[.,]\d{1,2})\s*元?/);
        if (value) { totalCandidates.push(value[1].replace(',', '.')); break; }
      }
    }
  }
  if (totalCandidates.length) total = totalCandidates.at(-1);
  const storeName = lines.slice(0, 6).find(line => /超市|便利|商场|市场|生鲜|百货|购物|店|market|mart/i.test(line)) || '';
  const items = [];
  for (const line of lines) {
    if (RECEIPT_NOISE.test(line) || /\d{4}[\/.年-]\d{1,2}[\/.月-]\d{1,2}/.test(line)) continue;
    const priceMatches = [...line.matchAll(/(?:¥|￥)?(\d{1,6}(?:[.,]\d{1,2}))(?!\d)/g)];
    const priceMatch = priceMatches.at(-1);
    if (!priceMatch) continue;
    const beforePrice = line.slice(0, priceMatch.index).trim().replace(/(?:¥|￥)$/, '').trim();
    if (!beforePrice || /^[\d\s.,]+$/.test(beforePrice) || beforePrice.length > 50 || !/[\u4e00-\u9fffA-Za-z]/.test(beforePrice)) continue;
    let name = beforePrice, quantity = null, unit = null;
    const quantitySource = beforePrice.replace(/\s+\d{1,6}[.,]\d{1,2}\s*$/, '').trim();
    const quantityMatch = quantitySource.match(/^(.*?)\s+(\d+(?:[.,]\d+)?)\s*(kg|公斤|斤|克|g|毫升|ml|个|袋|盒|份|件)?$/i);
    if (quantityMatch && quantityMatch[1].trim().length >= 1) { name = quantityMatch[1].trim(); quantity = quantityMatch[2].replace(',', '.'); unit = quantityMatch[3] || null; }
    else {
      const numericTail = [...beforePrice.matchAll(/(\d+(?:[.,]\d+)?)(?:\s*)(kg|公斤|斤|克|g|毫升|ml|个|袋|盒|份|件)?$/gi)].at(-1);
      if (numericTail && numericTail.index > 0) { name = beforePrice.slice(0, numericTail.index).trim(); quantity = numericTail[1].replace(',', '.'); unit = numericTail[2] || null; }
    }
    const quantityNumber = quantity === null ? null : Number(quantity);
    if (name.length < 1 || RECEIPT_NOISE.test(name) || (quantityNumber !== null && (!Number.isFinite(quantityNumber) || quantityNumber > 1000))) continue;
    items.push({ name, quantity, unit, lineTotal: priceMatch[1].replace(',', '.'), confidence: priceMatches.length > 1 ? 70 : 62 });
  }
  const pairedItems = [];
  const seenPairs = new Set();
  const nameLine = line => { const chinese = (line.match(/[\u4e00-\u9fff]/g) || []).length; const digits = (line.match(/[\d]/g) || []).length; return !RECEIPT_NOISE.test(line) && chinese >= 2 && digits <= 4 && line.length <= 32; };
  for (let index = 0; index < lines.length; index += 1) {
    const numericLine = lines[index];
    if (RECEIPT_NOISE.test(numericLine)) continue;
    const values = [...numericLine.matchAll(/(\d{1,6}(?:[.,]\d{1,2}))/g)].map(match => match[1].replace(',', '.'));
    if (!values.length) continue;
    const multiply = numericLine.match(/(\d+(?:[.,]\d+)?)\s*[*x×]\s*(\d+(?:[.,]\d+)?)[^\d]+(\d+(?:[.,]\d+)?)/i);
    if (!multiply) continue;
    const quantityValue = multiply ? Number(multiply[1].replace(',', '.')) : values.length > 1 ? Number(values.at(-2)) : null;
    const unitPrice = multiply ? multiply[2].replace(',', '.') : null;
    const lineTotal = multiply ? multiply[3].replace(',', '.') : values.at(-1);
    for (const offset of [-2, -1]) {
      const neighbor = lines[index + offset];
      const bridge = lines[index - 1] || '';
      if (offset === -2 && !/^[\d\s-]{6,}$/.test(bridge)) continue;
      if (!neighbor || !nameLine(neighbor)) continue;
      let normalizedQuantity = quantityValue;
      let unit = null;
      if (multiply && normalizedQuantity > 20 && Number(unitPrice) > 0 && Number(lineTotal) > 0 && normalizedQuantity * Number(unitPrice) > Number(lineTotal) * 50) { normalizedQuantity /= 1000; unit = 'kg'; }
      if (normalizedQuantity !== null && normalizedQuantity > 1000) continue;
      const key = `${neighbor}|${lineTotal}`;
      if (seenPairs.has(key)) continue;
      seenPairs.add(key);
      pairedItems.push({ name: neighbor, quantity: normalizedQuantity !== null && Number.isFinite(normalizedQuantity) ? String(normalizedQuantity) : null, unit, unitPrice, lineTotal, confidence: multiply ? 72 : 55 });
    }
  }
  const finalItems = pairedItems.length ? pairedItems : items;
  return { rawText: lines.join('\n'), storeName, purchasedAt, total, items: finalItems, confidence: finalItems.length ? Math.max(...finalItems.map(item => item.confidence)) : 0 };
}

export function normalizeItem(item, db, manuallyEdited = false) {
  const rawName = String(item.rawName || item.name || '').trim();
  const rawQuantity = Number(item.quantity);
  const lineTotal = moneyToCents(item.lineTotal ?? item.total);
  const suppliedUnitPrice = moneyToCents(item.unitPrice ?? item.unit_price);
  const rawUnit = normalizeUnit(item.unit); const unitInfo = normalizedUnitInfo(rawUnit);
  const quantity = Number.isFinite(rawQuantity) && rawQuantity > 0 ? Math.round(rawQuantity * unitInfo.factor * 1000) / 1000 : null;
  const unit = unitInfo.baseUnit;
  const unitPrice = suppliedUnitPrice !== null && Number.isFinite(rawQuantity) && rawQuantity > 0 ? Math.round(suppliedUnitPrice / unitInfo.factor) : lineTotal !== null && quantity ? Math.round(lineTotal / quantity) : null;
  const normalizedLineTotal = lineTotal ?? (suppliedUnitPrice !== null && Number.isFinite(rawQuantity) && rawQuantity > 0 ? Math.round(suppliedUnitPrice * rawQuantity) : null);
  return {
    rawName,
    canonicalName: normalizeName(rawName, db),
    quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : null,
    unit,
    unitPriceCents: unitPrice,
    lineTotalCents: normalizedLineTotal,
    confidence: Math.max(0, Math.min(100, Number(item.confidence ?? 0))),
    manuallyEdited: manuallyEdited ? 1 : 0
  };
}

export function normalizeDraft(input, db) {
  const items = (Array.isArray(input.items) ? input.items : []).map(item => normalizeItem(item, db, Boolean(input.manuallyEdited)));
  const suppliedTotal = input.total !== undefined && input.total !== null && input.total !== '' ? moneyToCents(input.total) : Number.isFinite(Number(input.totalCents)) ? Math.round(Number(input.totalCents)) : null;
  return {
    storeName: String(input.storeName || input.store || '').trim(),
    purchasedAt: /^\d{4}-\d{2}-\d{2}$/.test(String(input.purchasedAt || input.purchaseDate || '')) ? String(input.purchasedAt || input.purchaseDate) : today(),
    totalCents: suppliedTotal ?? items.reduce((sum, item) => sum + (item.lineTotalCents || 0), 0),
    currency: String(input.currency || 'CNY'),
    ocrConfidence: Number(input.ocrConfidence ?? input.confidence ?? 0),
    rawText: String(input.rawText || ''),
    items
  };
}

function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = (sorted.length - 1) * p;
  const lower = Math.floor(index), upper = Math.ceil(index);
  return Math.round(sorted[lower] + (sorted[upper] - sorted[lower]) * (index - lower));
}

export function buildPriceTrends(db, deviceId, ingredient = '', days = 90) {
  const since = new Date(Date.now() - Math.max(1, Number(days) || 90) * DAY_MS).toISOString().slice(0, 10);
  const rows = db.prepare(`SELECT ri.canonical_name, ri.unit_price_cents, ri.unit, r.purchased_at, r.scanned_at, r.store_name, r.id AS receipt_id
    FROM receipt_items ri JOIN receipts r ON r.id = ri.receipt_id
    WHERE r.device_id = ? AND r.status = 'confirmed' AND r.purchased_at >= ? AND ri.unit_price_cents IS NOT NULL
    ${ingredient ? 'AND ri.canonical_name = ?' : ''} ORDER BY r.purchased_at ASC, r.scanned_at ASC, r.id ASC`).all(...(ingredient ? [deviceId, since, ingredient] : [deviceId, since]));
  const grouped = new Map();
  rows.forEach(row => { if (!row.unit || !(row.unit_price_cents > 0)) return; const unitInfo = normalizedUnitInfo(normalizeUnit(row.unit)); const name = normalizeName(row.canonical_name, db); const comparable = { ...row, canonical_name:name, unit: unitInfo.baseUnit || row.unit, unit_price_cents: Math.round(row.unit_price_cents / unitInfo.factor) }; const key = `${name}|${comparable.unit || ''}`; if (!grouped.has(key)) grouped.set(key, []); grouped.get(key).push(comparable); });
  return [...grouped].map(([nameWithUnit, observations]) => {
    const name = observations[0].canonical_name;
    const prices = observations.map(row => row.unit_price_cents);
    const latest = observations.at(-1);
    const average = Math.round(prices.reduce((a, b) => a + b, 0) / prices.length);
    const baseline = prices.length > 1 ? Math.round(prices.slice(0, -1).reduce((a, b) => a + b, 0) / (prices.length - 1)) : average;
    const deltaPct = baseline ? Math.round(((latest.unit_price_cents - baseline) / baseline) * 1000) / 10 : 0;
    const p25 = percentile(prices, .25), p75 = percentile(prices, .75);
    let advice = '样本不足';
    const purchaseCount = new Set(observations.map(row => row.receipt_id)).size;
    if (purchaseCount >= 3) advice = Math.min(...prices) === Math.max(...prices) ? '价格正常' : latest.unit_price_cents <= p25 ? '适合入手' : latest.unit_price_cents >= p75 ? '近期偏贵' : '价格正常';
    return { ingredient: name, unit: latest.unit || '', sampleCount: prices.length, purchaseCount, history: observations.map(row=>({date:row.purchased_at,priceCents:row.unit_price_cents,store:row.store_name})), latestPriceCents: latest.unit_price_cents, averagePriceCents: average, minPriceCents: Math.min(...prices), p25PriceCents: p25, p75PriceCents: p75, deltaPct, advice, latestDate: latest.purchased_at, latestStore: latest.store_name };
  });
}

export function listLots(db, deviceId) {
  return db.prepare(`SELECT id, canonical_name AS ingredient, display_name AS displayName, quantity, remaining_quantity AS remainingQuantity, unit, purchased_at AS purchasedAt, source_receipt_id AS sourceReceiptId, status,
    CASE WHEN purchased_at IS NULL THEN NULL ELSE MAX(0, CAST(julianday(date('now', '+8 hours')) - julianday(purchased_at) AS INTEGER)) END AS storedDays
    FROM pantry_lots WHERE device_id = ? ORDER BY status = 'in_stock' DESC, purchased_at ASC`).all(deviceId);
}
