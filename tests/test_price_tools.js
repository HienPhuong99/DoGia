// node tests/test_price_tools.js — kiểm tra các hàm thuần trong khối <price-tools> và cú pháp toàn bộ <script> của index.html
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const rootDir = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');

// 1. Đảm bảo toàn bộ <script> chính trong index.html không có lỗi cú pháp
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
assert.ok(scripts.length >= 2, 'Cần có script khởi tạo theme và script chính');
for (let i = 0; i < scripts.length; i++) {
  assert.doesNotThrow(() => new Function(scripts[i]), `Lỗi cú pháp trong <script> #${i + 1}`);
}

// 2. Nạp 2 khối hàm thuần độc lập
const calcMatch = html.match(/\/\* <upgrade-calc>[\s\S]*?\/\* <\/upgrade-calc> \*\//);
const toolsMatch = html.match(/\/\* <price-tools>[\s\S]*?\/\* <\/price-tools> \*\//);
assert.ok(calcMatch, 'Thiếu khối <upgrade-calc>');
assert.ok(toolsMatch, 'Thiếu khối <price-tools>');

const C = new Function(calcMatch[0] + '\nreturn { hkTier, hkLookup, calcPA1, calcThuHK, compareUpgrade, COLOR_MAP };')();
const T = new Function(toolsMatch[0] + '\nreturn { safeHttpUrl, safePct, sanitizeTargets, parseTargetInput, evaluateTarget, targetPresets, parseLocalIsoDate, mergePricePoints, computeChartDomain, sanitizeUpgradePrefs, buildUpgradeLeaderboard, rollSeen, diffSeen, historyCsv };')();

// 3. safeHttpUrl — chặn XSS URL scheme
assert.deepStrictEqual(T.safeHttpUrl('https://www.tam300.com/iphone/iphone-15-series'), {
  href: 'https://www.tam300.com/iphone/iphone-15-series',
  host: 'tam300.com',
});
assert.deepStrictEqual(T.safeHttpUrl('http://example.com/a?b=1'), {
  href: 'http://example.com/a?b=1',
  host: 'example.com',
});
for (const bad of [
  'javascript:alert(1)',
  'JAVASCRIPT:alert(1)',
  'data:text/html,<script>alert(1)</script>',
  'vbscript:msgbox(1)',
  'ftp://example.com/file',
  'file:///etc/passwd',
  'not a url',
  '',
  null,
  undefined,
]) {
  assert.strictEqual(T.safeHttpUrl(bad), null, `Phải chặn URL không an toàn: ${String(bad)}`);
}

// 4. safePct — tránh Infinity / NaN khi base = 0
assert.strictEqual(T.safePct(-500000, 10000000), -0.05);
assert.strictEqual(T.safePct(2000000, 10000000), 0.2);
assert.strictEqual(T.safePct(100, 0), null);
assert.strictEqual(T.safePct(NaN, 100), null);
assert.strictEqual(T.safePct(100, Infinity), null);

// 5. sanitizeTargets — lọc dữ liệu bẩn & chống prototype pollution
const cleanTargets = T.sanitizeTargets({
  'a|b': 17500000.4,
  'c|d': '18000000',
  'zero': 0,
  'neg': -500000,
  'huge': 1e15,
  'bad': 'abc',
  'inf': Infinity,
  'nan': NaN,
  'nul': null,
  '__proto__': 123,
  'constructor': 456,
  'prototype': 789,
  '': 1000,
});
assert.strictEqual(Object.getPrototypeOf(cleanTargets), null);
assert.strictEqual(cleanTargets['a|b'], 17500000);
assert.strictEqual(cleanTargets['c|d'], 18000000);
assert.deepStrictEqual(Object.keys(cleanTargets).sort(), ['a|b', 'c|d']);
assert.deepStrictEqual(Object.keys(T.sanitizeTargets(null)), []);
assert.deepStrictEqual(Object.keys(T.sanitizeTargets([1, 2, 3])), []);

// 6. evaluateTarget
assert.deepStrictEqual(T.evaluateTarget(17000000, 17000000), {
  target: 17000000, diff: 0, pct: 0, reached: true,
});
const evBelow = T.evaluateTarget(16500000, 17000000);
assert.strictEqual(evBelow.reached, true);
assert.strictEqual(evBelow.diff, -500000);
const evAbove = T.evaluateTarget(18000000, 16000000);
assert.strictEqual(evAbove.reached, false);
assert.strictEqual(evAbove.diff, 2000000);
assert.strictEqual(evAbove.pct, 0.125);
assert.strictEqual(T.evaluateTarget(18000000, 0), null);
assert.strictEqual(T.evaluateTarget(18000000, -1), null);
assert.strictEqual(T.evaluateTarget(-100, 1000), null);
assert.strictEqual(T.evaluateTarget(NaN, 1000), null);

// 7. targetPresets
const p1 = T.targetPresets({ v: 18000000, lo: 17200000 });
assert.ok(p1.some(x => x.label === 'Đáy lịch sử' && x.price === 17200000));
assert.ok(p1.every(x => x.price > 0 && x.price < 18000000));
assert.strictEqual(new Set(p1.map(x => x.price)).size, p1.length, 'Presets không được trùng giá');
const pFlat = T.targetPresets({ v: 10000000, lo: 10000000 });
assert.ok(!pFlat.some(x => x.label === 'Đáy lịch sử'));
const pLow = T.targetPresets({ v: 300000, lo: 300000 });
assert.ok(pLow.every(x => x.price > 0 && x.price < 300000));
assert.deepStrictEqual(T.targetPresets({ v: 0, lo: 0 }), []);

// 8. parseLocalIsoDate — local midnight, chặn ngày không tồn tại
const dValid = T.parseLocalIsoDate('2026-11-23');
assert.ok(dValid instanceof Date);
assert.strictEqual(dValid.getFullYear(), 2026);
assert.strictEqual(dValid.getMonth(), 10);
assert.strictEqual(dValid.getDate(), 23);
assert.strictEqual(dValid.getHours(), 0);
assert.strictEqual(T.parseLocalIsoDate('2026-02-31'), null);
assert.strictEqual(T.parseLocalIsoDate('2026-13-01'), null);
assert.strictEqual(T.parseLocalIsoDate(''), null);
assert.strictEqual(T.parseLocalIsoDate('23/11/2026'), null);

// 9. mergePricePoints — dùng dữ liệu thật trong data/
const sheetData = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', '1pXlE41ArlhpHfkVwq83HpsHe2Y5-L6EhdHxBrqOkNdY_0.json'), 'utf8'));
const hist13 = sheetData.history['iPhone 13 Series | iPhone 13 | 128GB | Likenew'];
assert.ok(Array.isArray(hist13) && hist13.length >= 2, 'Cần có lịch sử thật của iPhone 13 128GB');
const mergedReal = T.mergePricePoints(
  [{ t: T.parseLocalIsoDate('2026-11-23'), p: 7100000 }], // giá mới hơn cùng ngày ghi đè history
  hist13.concat([['2026-02-31', 123], ['bad', 456], ['2026-11-10', -5], null])
);
assert.strictEqual(mergedReal[0].t, null, 'Điểm baseline t=null phải đứng đầu');
assert.strictEqual(mergedReal[mergedReal.length - 1].p, 7100000, 'Điểm basePts cùng ngày phải ưu tiên hơn history');
const mergedDup = T.mergePricePoints(
  [{ t: T.parseLocalIsoDate('2026-11-01'), p: 100 }, { t: T.parseLocalIsoDate('2026-11-02'), p: 100 }],
  [['2026-10-31', 100]]
);
assert.strictEqual(mergedDup.length, 1, 'Giá giống hệt liên tiếp phải gộp lại');

// 9b. Hồi quy Claude-Sub #2: basePts có t=null (Giá cũ) KHÔNG được đè baseline t=null của history
const mergedBaseline = T.mergePricePoints(
  [{ t: null, p: 20900000 }, { t: T.parseLocalIsoDate('2026-11-24'), p: 19900000 }],
  [['', 21400000], ['2026-11-18', 20900000], ['2026-11-24', 19900000]]
);
assert.deepStrictEqual(mergedBaseline.map(x => x.p), [21400000, 20900000, 19900000], 'Không được mất baseline 21.4tr từ history');

// 9b2. Hồi quy Claude-Sub (f83b69d): khi tab "Biến động" (basePts) có lịch sử sớm hơn history -> giữ baseline của basePts
const mergedLogOlder = T.mergePricePoints(
  [{ t: null, p: 25000000 }, { t: T.parseLocalIsoDate('2026-10-24'), p: 24300000 }, { t: T.parseLocalIsoDate('2026-11-18'), p: 22400000 }],
  [['', 24300000], ['2026-11-18', 22400000]]
);
assert.deepStrictEqual(mergedLogOlder.map(x => x.p), [25000000, 24300000, 22400000], 'Không được mất baseline 25tr từ tab Biến động');

// 9c. Hồi quy Claude-Sub #4: parseTargetInput hỗ trợ "17,5 triệu", "500k", chặn số mơ hồ "17.5"
assert.strictEqual(T.parseTargetInput('17,5 triệu'), 17500000);
assert.strictEqual(T.parseTargetInput('17.5tr'), 17500000);
assert.strictEqual(T.parseTargetInput('500k'), 500000);
assert.strictEqual(T.parseTargetInput('17.500.000'), 17500000);
assert.strictEqual(T.parseTargetInput('17,500,000'), 17500000);
assert.strictEqual(T.parseTargetInput('17500000đ'), 17500000);
assert.strictEqual(T.parseTargetInput('17.5'), null);
assert.strictEqual(T.parseTargetInput('17,5'), null);
assert.strictEqual(T.parseTargetInput('0'), null);
assert.strictEqual(T.parseTargetInput('abc'), null);
assert.strictEqual(T.parseTargetInput(''), null);

// 9d. Hồi quy Claude-Sub #1 & #3 & UX notes (kiểm tra wire-up trong index.html)
assert.match(html, /HK_INPUTS\[e\.target\.id\][\s\S]{0,400}renderRadar\(\)/, 'HK_INPUTS phải gọi renderRadar() khi gõ ô pin/trừ hình thức');
assert.match(html, /S\.history\s*=\s*same\s*\?\s*\(history\s*\|\|\s*S\.history\)\s*:\s*history;/, 'load() phải giữ S.history khi refresh cùng sheet');
assert.match(html, /if\s*\(S\.hitOnly\s*&&\s*!hitItems\.length\)\s*S\.hitOnly\s*=\s*false;/, 'Phải tự tắt lọc Chạm mục tiêu khi xoá mục tiêu cuối');

// 10. computeChartDomain — không bẹp trục khi mục tiêu quá xa, không NaN khi giá phẳng
const domIn = T.computeChartDomain([18000000, 19000000], 17500000);
assert.strictEqual(domIn.targetYMode, 'in');
assert.ok(domIn.lo < 17500000 && domIn.hi > 19000000);

const domLow = T.computeChartDomain([18000000, 19000000], 1000);
assert.strictEqual(domLow.targetYMode, 'below');
assert.ok(domLow.lo > 10000000, 'Mục tiêu quá thấp không được làm bẹp biểu đồ');

const domHigh = T.computeChartDomain([18000000, 19000000], 999000000);
assert.strictEqual(domHigh.targetYMode, 'above');
assert.ok(domHigh.hi < 30000000, 'Mục tiêu quá cao không được làm bẹp biểu đồ');

const domFlat = T.computeChartDomain([15000000, 15000000], null);
assert.strictEqual(domFlat.targetYMode, 'none');
assert.ok(Number.isFinite(domFlat.lo) && domFlat.hi > domFlat.lo);

const domEmpty = T.computeChartDomain([], 1000);
assert.strictEqual(domEmpty.targetYMode, 'none');
assert.ok(domEmpty.hi > domEmpty.lo);

// 11. sanitizeUpgradePrefs
const up1 = T.sanitizeUpgradePrefs({ type: 'het', pin: 140, pinCase: 'bt', dHinh: -100, dT: '250000', fee: 'invalid', upMode: 'cmp' });
assert.deepStrictEqual(up1, { type: 'het', pin: 100, pinCase: 'bt', dHinh: 0, dT: 250000, fee: 'ext', upMode: 'cmp' });
const up2 = T.sanitizeUpgradePrefs(null);
assert.deepStrictEqual(up2, { type: 'bh', pin: 90, pinCase: '', dHinh: 0, dT: 0, fee: 'ext', upMode: 'pa1' });

// 12. buildUpgradeLeaderboard — dùng dữ liệu thật từ data/hoangkien.json
const hkData = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'hoangkien.json'), 'utf8'));
const hk15 = C.hkLookup(hkData.items, 'iPhone 15 Pro Max', '256GB', 'Xám', 90);
assert.ok(hk15 && hk15.price > 0, 'Cần có giá Hoàng Kiên thật cho 15 Pro Max 256GB Titan tự nhiên Pin Zin 9X');
const candidates = [
  { key: '15pm-256', label: 'iPhone 15 Pro Max · 256GB', group: '15', v: 17700000 },
  { key: '14pm-256', label: 'iPhone 14 Pro Max · 256GB', group: '14', v: 15100000 },
  { key: '16pm-256', label: 'iPhone 16 Pro Max · 256GB', group: '16', v: 20900000 },
  { key: '16pm-512', label: 'iPhone 16 Pro Max · 512GB', group: '16', v: 22400000 },
  { key: '17pm-256', label: 'iPhone 17 Pro Max · 256GB', group: '17', v: 32900000 },
];
const board = T.buildUpgradeLeaderboard({
  srcKey: '15pm-256', srcV: 17700000, O_HK: hk15.price,
  feeMin: 500000, feeMax: 500000, type: 'bh', pin: 90, baoTri: '',
  candidates, compareUpgradeFn: C.compareUpgrade, calcPA1Fn: C.calcPA1,
});
assert.strictEqual(board.length, 3, 'Chỉ giữ máy giá cao hơn máy gốc');
assert.strictEqual(board[0].key, '16pm-256');
assert.strictEqual(board[1].key, '16pm-512');
assert.strictEqual(board[2].key, '17pm-256');
assert.ok(board[0].bestBu[0] <= board[1].bestBu[0] && board[1].bestBu[0] <= board[2].bestBu[0]);

const boardNoHK = T.buildUpgradeLeaderboard({
  srcKey: '15pm-256', srcV: 17700000, O_HK: null,
  feeMin: 500000, feeMax: 500000, candidates, compareUpgradeFn: C.compareUpgrade, calcPA1Fn: C.calcPA1,
});
assert.strictEqual(boardNoHK.length, 3);
assert.strictEqual(boardNoHK[0].bu2, null);
assert.strictEqual(boardNoHK[0].verdict, 'pa1');

// 13. Kiểm tra regex trích xuất <upgrade-calc> của iphone/widget.js vẫn khớp nguyên vẹn
const widgetSrc = fs.readFileSync(path.join(rootDir, 'iphone', 'widget.js'), 'utf8');
assert.ok(widgetSrc.includes('<upgrade-calc>'), 'iphone/widget.js phải giữ hợp đồng <upgrade-calc>');
const reCheck = html.match(/\/\* <upgrade-calc>[\s\S]*?\/\* <\/upgrade-calc> \*\//);
assert.ok(reCheck && reCheck[0].length > 100);

// 13. "Từ lần xem trước": mốc so sánh chỉ đổi khi quay lại sau 30 phút, live và sheet so riêng
const H1 = 36e5, first = T.rollSeen(null, { a: { s: 10, l: 9 }, b: { s: 5, l: null } }, H1);
assert.deepStrictEqual(T.diffSeen(first.base, { a: { s: 10, l: 9 }, b: { s: 5, l: null } }), { changed: [], added: 0, removed: 0 }, 'Lần đầu không báo gì');
const back = { a: { s: 10, l: 8 }, b: { s: 6, l: null }, c: { s: 1, l: null } };
let seen = T.rollSeen(first, back, 2 * H1);
assert.strictEqual(seen.base.t, H1);
assert.deepStrictEqual(T.diffSeen(seen.base, back), { changed: [{ key: 'a', from: 9, to: 8 }, { key: 'b', from: 5, to: 6 }], added: 1, removed: 0 }, 'Giảm xếp trước tăng, đếm mẫu mới');
seen = T.rollSeen(seen, back, 2 * H1 + 6e4);
assert.strictEqual(seen.base.t, H1, 'Tải lại trong 30 phút thì vẫn giữ mốc cũ');
assert.strictEqual(T.rollSeen(seen, back, 4 * H1).base.t, 2 * H1 + 6e4, 'Quay lại sau 30 phút thì mốc là lần xem trước');
// live lỗi: không được báo tăng 8 -> 10, và giá live đã biết phải còn để lần sau so tiếp
const noLive = { a: { s: 10, l: null } }, offline = T.rollSeen(seen, noLive, 4 * H1);
assert.deepStrictEqual(T.diffSeen(offline.base, noLive).changed, [], 'Mất giá live không phải là đổi giá');
assert.deepStrictEqual(T.diffSeen(T.rollSeen(offline, { a: { s: 10, l: 7 } }, 6 * H1).base, { a: { s: 10, l: 7 } }).changed, [{ key: 'a', from: 8, to: 7 }]);
assert.strictEqual(T.diffSeen(first.base, { x: { s: 1, l: null } }).added, 0, 'Sheet đổi hẳn cấu trúc thì coi như lần đầu');
assert.strictEqual(T.rollSeen({ base: 1, last: { t: 'x' } }, noLive, 5).base.t, 5, 'localStorage hỏng thì bắt đầu lại');

// 14. CSV: BOM, số để dạng số, chặn công thức, nhân đôi dấu nháy
assert.strictEqual(T.historyCsv([{ group: '=1+1', label: 'Ống 2" x', pts: [{ t: null, p: 20 }, { t: new Date(2026, 11, 4), p: 15 }] }]),
  '\ufeff"Nhóm","Sản phẩm","Ngày","Giá","Chênh lệch"\r\n"\'=1+1","Ống 2"" x","Trước đó",20,""\r\n"\'=1+1","Ống 2"" x","2026-12-04",15,-5\r\n');

console.log('test_price_tools.js OK');
