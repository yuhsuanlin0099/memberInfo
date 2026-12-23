/**
 * 計算邏輯測試。執行：在專案資料夾執行 `node tests/run-tests.mjs`（需要 Node.js 18 以上）。
 * 不需要網路，也不會碰到 Firebase。
 */
import assert from 'node:assert/strict';
import * as L from '../js/logic.js';
import * as F from '../js/finance.js';
import * as D from '../js/dates.js';
import { buildXlsx, buildCsv, crc32 } from '../js/export.js';
import * as R from '../js/receipts.js';
import * as M from '../js/remind.js';
import { imagesToPdf, jpegSize } from '../js/pdf.js';

let passed = 0;
/**
 * @param {string} name
 * @param {() => void} fn
 */
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`✓ ${name}`);
}

test('日期：民國與西元轉換', () => {
  assert.equal(D.toRoc('2027-01-05'), '116/01/05');
  assert.equal(D.parseDateInput('116/1/5'), '2027-01-05');
  assert.equal(D.parseDateInput('1160105'), '2027-01-05');
  assert.equal(D.parseDateInput('2027-01-05'), '2027-01-05');
  assert.equal(D.parseDateInput('116/02/30'), null);
  assert.equal(D.addMonths('2027-12-31', 2), '2028-02-29');
  assert.equal(D.addMonths('2027-12-31', 3), '2028-03-31');
  assert.equal(D.rocYearOf('2027-06-01'), 116);
});

/** @returns {import('../js/finance.js').Entry} */
function entry(over) {
  return {
    id: 'x', no: '', date: '2027-01-10', kind: 'expense', amount: 100, account: '郵局存簿', toAccount: '', subject: 'E1', fund: '', grantItem: '',
    project: '', handler: '王', payMethod: '轉帳／匯款', counterparty: '', taxId: '', voucherType: '', voucherNo: '', voucherAmount: null, diffReason: '',
    advance: null, memberKey: '', assetKey: '', summary: '測試', note: '', attachments: [], status: 'normal', voidReason: '', importKey: '',
    currency: '', foreignAmount: null, rate: '', withholding: null, inboxId: '', createdAt: '', createdBy: '', updatedAt: '', updatedBy: '', rev: 0, ...over
  };
}
const accounts = ['郵局存簿', '郵政劃撥', '現金袋'];
const opening = { date: '2026-12-31', balances: { 郵局存簿: 64658, 郵政劃撥: 306031, 現金袋: 3552 }, assets: [{ key: '預付費用', amount: 12960, note: '' }], note: '' };

test('餘額：收入、支出、轉帳、代墊、作廢', () => {
  const list = [
    entry({ id: 'a', kind: 'income', subject: 'I1', amount: 1500, account: '郵政劃撥', date: '2027-01-05' }),
    entry({ id: 'b', amount: 20, account: '郵政劃撥', subject: 'E4', date: '2027-01-05' }),
    entry({ id: 'c', kind: 'transfer', subject: '', amount: 5000, account: '郵政劃撥', toAccount: '現金袋', date: '2027-01-06' }),
    entry({ id: 'd', amount: 800, account: '', payMethod: '代墊', advance: { by: '王', repaidOn: '', repayAccount: '' }, date: '2027-01-07' }),
    entry({ id: 'e', amount: 999, status: 'void', date: '2027-01-08' }),
    entry({ id: 'f', amount: 300, date: '2026-12-20' })
  ];
  const b = F.accountBalances(opening, list, accounts);
  assert.equal(b.郵政劃撥, 306031 + 1500 - 20 - 5000);
  assert.equal(b.現金袋, 3552 + 5000);
  assert.equal(b.郵局存簿, 64658);
  list[3].advance = { by: '王', repaidOn: '2027-01-20', repayAccount: '現金袋' };
  assert.equal(F.accountBalances(opening, list, accounts).現金袋, 3552 + 5000 - 800);
  const sheet = F.balanceSheet(opening, list.map((e) => (e.id === 'd' ? { ...e, advance: { by: '王', repaidOn: '', repayAccount: '' } } : e)), [], F.DEFAULT_SUBJECTS, accounts, '2027-12-31');
  assert.equal(sheet.liabilities.find((l) => l.name === '應付代墊款')?.amount, 800);
  assert.equal(sheet.assets.find((a) => a.name === '預付費用')?.amount, 12960);
});

test('憑證編號連續、作廢不重用', () => {
  const list = [entry({ no: '支116-001' }), entry({ no: '支116-002', status: 'void' }), entry({ no: '收116-005', kind: 'income' })];
  assert.equal(F.nextVoucherNo(list, 'expense', 116), '支116-003');
  assert.equal(F.nextVoucherNo(list, 'income', 116), '收116-006');
  assert.equal(F.nextVoucherNo(list, 'expense', 117), '支117-001');
});

const grant = {
  id: 'G', name: '國科會', agency: '國科會', docNo: '', approvedAmount: 283000, appliedAmount: 0, periodStart: '2027-01-01', periodEnd: '2027-12-31',
  payMode: /** @type {const} */ ('結案歸墊'), status: /** @type {const} */ ('執行中'), note: '', rev: 0,
  items: [{ code: 'P1', group: '學術期刊出版經費', name: '人力費', applied: 0, approved: 50000 }, { code: 'A2', group: '學術推廣活動費', name: '耗材', applied: 0, approved: 233000 }]
};

test('檢查：重複發票、補助期間、超支、金額不符、統編', () => {
  const ctx = { entries: [entry({ id: 'old', voucherType: '統一發票', voucherNo: 'AB12345678', fund: 'G', grantItem: 'P1', amount: 45000 })], grants: [grant], subjects: F.DEFAULT_SUBJECTS, accounts, orgTaxId: '14699153' };
  const r = F.checkEntry(entry({ id: 'new', voucherType: '統一發票', voucherNo: 'ab12345678', fund: 'G', grantItem: 'P1', amount: 6000, date: '2026-12-30', taxId: '12345678', voucherAmount: 6500 }), ctx);
  assert.ok(r.errors.some((t) => t.includes('重複')));
  assert.ok(r.errors.some((t) => t.includes('原因')));
  assert.ok(r.warnings.some((t) => t.includes('補助期間')));
  assert.ok(r.warnings.some((t) => t.includes('核定金額')));
  assert.ok(r.warnings.some((t) => t.includes('不是本會統編')));
  const ok = F.checkEntry(entry({ id: 'n2', attachments: [{ driveId: '1', name: 'a', mime: 'image/jpeg', thumb: '', uploadedAt: '' }] }), ctx);
  assert.deepEqual(ok.errors, []);
  assert.equal(F.checkEntry(entry({ fund: 'G', grantItem: '' }), ctx).errors.some((t) => t.includes('補助項目')), true);
});

test('補助案：執行率、歸墊、結餘、繳回、期限', () => {
  const list = [
    entry({ fund: 'G', grantItem: 'P1', amount: 30000 }), entry({ fund: 'G', grantItem: 'A2', amount: 100000 }),
    entry({ fund: 'G', grantItem: 'A2', amount: 5000, status: 'void' })
  ];
  let st = F.grantStatus(grant, list);
  assert.equal(st.spent, 130000);
  assert.equal(st.receivable, 130000);
  assert.equal(st.items[0].remaining, 20000);
  assert.equal(st.reportDue, '2028-03-31');
  assert.equal(st.resultDue, '2028-02-29');
  list.push(entry({ kind: 'income', subject: 'I5', fund: 'G', amount: 141500 }));
  st = F.grantStatus(grant, list);
  assert.equal(st.surplus, 11500);
  list.push(entry({ fund: 'G', grantItem: F.REFUND_ITEM, amount: 11500 }));
  st = F.grantStatus(grant, list);
  assert.equal(st.surplus, 0);
  assert.equal(st.spent, 130000);
});

test('年度報表：決算表與出納表', () => {
  const list = [
    entry({ kind: 'income', subject: 'I1', amount: 3000, account: '郵局存簿', date: '2027-02-01' }),
    entry({ subject: 'E1', amount: 500, date: '2027-03-01' }),
    entry({ kind: 'adjust', subject: 'E4', amount: 12960, account: '', assetKey: '預付費用', date: '2027-01-01' })
  ];
  const bs = F.budgetStatement(F.DEFAULT_SUBJECTS, { I1: 60000, E4: 10000 }, list, 116);
  assert.equal(bs.incomeTotal.actual, 3000);
  assert.equal(bs.expenseTotal.actual, 13460);
  const cs = F.cashStatement(opening, list, accounts, 116);
  assert.equal(cs[0].closing, 64658 + 3000 - 500);
  const sheet = F.balanceSheet(opening, list, [], F.DEFAULT_SUBJECTS, accounts, '2027-12-31');
  assert.equal(sheet.assets.find((a) => a.name === '預付費用')?.amount, 0);
});

test('解析存簿明細（依結存判斷方向、合併續上一筆）', () => {
  const text = [
    '交易日期\n交易時間\t摘要\t沖銷記號\t提款金額\t存款金額\t結存金額\t備註\t附言',
    '115/10/19\n01:48:25\t跨行轉入\t\t\t1,500\t53,468\t0001600400203412\t',
    '115/10/19\n01:48:25\t續上一筆\t\t\t0\t53,468\t805遠東銀行\t',
    '115/10/19\n01:48:25\t續上一筆\t\t\t0\t53,468\t805805-00165000\t２０２６秋展',
    '115/11/21\n09:44:28\t網路轉帳\t\t\t4,000\t57,468\t0241*****21651\t',
    '115/11/21\n09:44:28\t續上一筆\t\t\t0\t57,468\t\t林家華會費',
    '115/12/01\n10:00:00\t跨行轉出\t\t3,000\t\t54,468\t012台北富邦\t',
    '115/12/21\n01:56:07\t利　　息\t\t\t190\t54,658\tOF-900000\t'
  ].join('\n');
  const rows = F.parsePassbook(text, '郵局存簿');
  assert.equal(rows.length, 4);
  assert.equal(rows[0].amount, 1500);
  assert.match(rows[0].memo, /秋展/u);
  assert.match(rows[0].ref, /遠東/u);
  assert.equal(rows[1].memo, '林家華會費');
  assert.equal(rows[1].direction, 'in');
  assert.equal(rows[2].direction, 'out');
  assert.equal(rows[2].amount, 3000);
  assert.equal(rows[3].date, '2026-12-21');
  const members = [{ key: 'M0600', name: '林家華' }];
  const s = F.suggestForRow(rows[1], members, {}, accounts);
  assert.equal(s.subject, 'I1');
  assert.equal(s.memberKey, 'M0600');
  assert.equal(F.suggestForRow(rows[0], members, {}, accounts).subject, 'I3');
  assert.equal(F.suggestForRow(rows[3], members, {}, accounts).subject, 'I2');
});

test('解析劃撥詳情單（手續費、續上一筆、詳情單編號）', () => {
  const text = [
    '劃 撥 帳 號：\t19969845\t前單結餘：\t302,825.00',
    '詳情單編號：\t098\t本單結餘：\t304,805.00',
    '序號\t交易日期\t交易內容\t交易次數\t\t收付金額',
    '1\t115/12/18\t劃撥存款\t1\t+\t2,000',
    '2\t115/12/18\t劃撥存款手續費\t1\t－\t20',
    '詳情單編號：095',
    '1\t115/10/28\t網路非約定存簿轉劃撥 45220\t1\t+\t2,000',
    '2\t115/10/28\t續上一筆　基礎造形學報刊登費用陳芳如\t1\t+\t0',
    '3\t115/10/28\t提轉跨匯806001300013225825770\t1\t-\t40,030'
  ].join('\n');
  const rows = F.parseGiro(text, '郵政劃撥');
  assert.equal(rows.length, 4);
  assert.equal(rows[1].direction, 'out');
  assert.equal(rows[1].amount, 20);
  assert.equal(rows[0].importKey, '郵政劃撥|單098|1');
  assert.match(rows[2].memo, /陳芳如/u);
  assert.equal(rows[3].amount, 40030);
  assert.equal(F.suggestForRow(rows[1], [], {}, accounts).subject, F.FEE_SUBJECT);
  assert.equal(F.suggestForRow(rows[2], [], {}, accounts).subject, 'I4');
});

test('金額國字大寫', () => {
  assert.equal(F.toChineseAmount(2500), '貳仟伍佰元整');
  assert.equal(F.toChineseAmount(283000), '貳拾捌萬參仟元整');
  assert.equal(F.toChineseAmount(100005), '壹拾萬零伍元整');
  assert.equal(F.toChineseAmount(40030), '肆萬零參拾元整');
  assert.equal(F.toChineseAmount(1000000), '壹佰萬元整');
});

test('會員：狀態、有效會員、會費、編號', () => {
  /** @type {import('../js/logic.js').Member} */
  const m = { key: 'M1', memberNo: 'A114-01', name: '甲', category: '個人會員', joinYear: 114, lastJoinYear: null, rejoin: false, oldNos: '', status: '正常', statusYear: null, note: '', payments: [{ year: 114, item: '常年會費', amount: 1000, category: '個人會員', type: '一般', paidYear: null, paidOn: '', receiptNo: '', note: '' }] };
  assert.equal(L.paymentStatus(m, 115), '待續繳');
  assert.equal(L.isValidMember(m, 115, { prevYears: 2, includeCurrent: false, fromJoin: true }), true);
  assert.equal(L.isValidMember(m, 115, { prevYears: 2, includeCurrent: false, fromJoin: false }), false);
  assert.equal(L.paymentStatus({ ...m, applyStatus: '申請中' }, 115), '申請中');
  const fees = { 116: { 個人會員: { 入會費: 1500, 常年會費: 1500 }, 學生會員: { 入會費: 1000, 常年會費: 1000 } } };
  assert.equal(L.feeFor(fees, 115, '個人會員', '常年會費'), 1000);
  assert.equal(L.feeFor(fees, 117, '學生會員', '入會費'), 1000);
  assert.equal(L.nextMemberNo([m], '個人會員', 114, true), 'A114-02r');
});

test('匯出：CRC、CSV 防公式、xlsx 結構', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  assert.equal(buildCsv([['=1+1', '-5', 3]]), "\uFEFF'=1+1,'-5,3\r\n");
  const x = buildXlsx([{ name: '工作表', rows: [['a', 1], ['b', 2]] }]);
  assert.equal(x[0], 0x50);
  assert.equal(x[1], 0x4b);
});

/** @returns {import('../js/receipts.js').Receipt} */
function receipt(over) {
  return {
    id: 'RE116-0001', no: 'E116-0001', date: '2027-01-12', title: '亞洲大學', titleTaxId: '', payer: '林老師', items: [{ cat: '作品／論文刊登費', text: '2026 秋展', amount: 3500 }],
    total: 3500, payMethod: '匯款／轉帳', paidOn: '2027-01-10', entryIds: ['L1'], memberKey: '', note: '', email: '', verify: 'ABCD-EFGH',
    org: { name: '學會', nameEn: '', taxId: '14699153', address: '', phone: '', email: '', handler: '', stampTaxNote: '', w: 210, h: 148 },
    status: 'issued', voidReason: '', reissues: 0, reissueLog: [], driveId: '', sentAt: '', sentTo: '', outputs: [], createdAt: '', createdBy: '', updatedAt: '', updatedBy: '', rev: 0, ...over
  };
}

test('收據：統編檢查碼、編號、驗證碼', () => {
  assert.equal(R.isValidTaxId('14699153'), true);
  assert.equal(R.isValidTaxId('04595257'), true);
  assert.equal(R.isValidTaxId('14699154'), false);
  assert.equal(R.isValidTaxId('1469915'), false);
  assert.equal(R.nextReceiptNo([], 116), 'E116-0001');
  assert.equal(R.nextReceiptNo([receipt({ no: 'E116-0007' }), receipt({ no: 'E115-0020' })], 116), 'E116-0008');
  assert.equal(R.nextReceiptNo([receipt({ no: 'E116-0007' })], 116, 2), 'E116-0010');
  assert.match(R.makeVerifyCode(), /^[A-Z2-9]{4}-[A-Z2-9]{4}$/u);
  assert.equal(R.receiptYear('E116-0003'), 116);
  assert.equal(R.guessCategory('2026 秋展參展費'), '作品／論文刊登費');
  assert.equal(R.guessCategory('116 年常年會費'), '常年會費');
});

test('收據：對應收入、金額上限、分開開立', () => {
  const ledger = [entry({ id: 'L1', no: '收116-001', kind: 'income', amount: 4500, date: '2027-01-10', subject: 'I3', account: '郵局存簿' })];
  const ok = R.checkReceipt(receipt({ total: 3000, items: [{ cat: '常年會費', text: '', amount: 3000 }] }), { ledger, receipts: [] });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.warnings.length, 1);
  const first = receipt({ total: 3000, items: [{ cat: '常年會費', text: '', amount: 3000 }] });
  const over = R.checkReceipt(receipt({ id: 'RE116-0002', no: 'E116-0002', total: 2000, items: [{ cat: '常年會費', text: '', amount: 2000 }] }), { ledger, receipts: [first] });
  assert.ok(over.errors.some((t) => t.includes('超過')));
  const voided = R.checkReceipt(receipt({ id: 'RE116-0002', no: 'E116-0002', total: 4500, items: [{ cat: '常年會費', text: '', amount: 4500 }] }), { ledger, receipts: [{ ...first, status: 'void' }] });
  assert.deepEqual(voided.errors, []);
  assert.ok(R.checkReceipt(receipt({ entryIds: [] }), { ledger, receipts: [] }).errors.some((t) => t.includes('收入')));
  assert.ok(R.checkReceipt(receipt({ date: '2027-01-05' }), { ledger, receipts: [] }).errors.some((t) => t.includes('早於')));
  assert.ok(R.checkReceipt(receipt({ titleTaxId: '12345678' }), { ledger, receipts: [] }).errors.length > 0);
  assert.ok(R.checkReceipt(receipt({ total: 100 }), { ledger, receipts: [] }).errors.some((t) => t.includes('加總')));
  const batch = R.checkReceipt(receipt({ id: 'RE116-0002', no: 'E116-0002', total: 2000, items: [{ cat: '常年會費', text: '', amount: 2000 }] }), { ledger, receipts: [], pending: [first] });
  assert.ok(batch.errors.some((t) => t.includes('超過')));
  assert.equal(R.unreceiptedIncome(ledger, [first], '2026-12-31')[0].remaining, 1500);
  assert.equal(R.unreceiptedIncome(ledger, [receipt({ total: 4500 })], '2026-12-31').length, 0);
});

test('收據：宣告文字、補發、檔名', () => {
  const fee = R.receiptNotes(receipt({ items: [{ cat: '常年會費', text: '', amount: 1500 }] }));
  assert.ok(fee.some((t) => t.includes('不得作為所得稅列舉扣除')));
  assert.ok(!R.receiptNotes(receipt()).some((t) => t.includes('列舉扣除')));
  const re = R.receiptNotes(receipt({ reissues: 1, reissueLog: [{ at: '2027-03-02T01:00:00Z', reason: '遺失' }] }));
  assert.ok(re.some((t) => t.includes('補發（第 1 次，116/03/02）')));
  assert.equal(R.receiptFileName(receipt({ title: '亞洲/大學' }), '存根聯'), 'E116-0001_亞洲大學_3500_存根聯');
});

test('PDF：A4、圖片位置', () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x10, 0x00, 0x20, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01, 0xff, 0xd9]);
  assert.deepEqual(jpegSize(jpeg), { width: 32, height: 16 });
  const pdf = new TextDecoder('latin1').decode(imagesToPdf([[{ jpeg, x: 0, y: 4, w: 210, h: 148 }], [{ jpeg, x: 5, y: 5, w: 200, h: 141 }, { jpeg, x: 5, y: 150, w: 200, h: 141 }]], { title: '收據' }));
  assert.ok(pdf.startsWith('%PDF-1.4'));
  assert.ok(pdf.includes('/Count 2'));
  assert.ok(pdf.includes('/MediaBox [0 0 595.28 841.89]'));
  const xref = Number(/startxref\n(\d+)/u.exec(pdf)?.[1]);
  assert.ok(pdf.slice(xref).startsWith('xref'));
});

test('扣繳、活動結算、行事曆、外幣檢查', () => {
  const ledger = [
    entry({ id: 'a', no: '支116-001', counterparty: '王講師', withholding: { type: '9A 執行業務所得（講師費、評審費等）', gross: 20000, tax: 2000, nhi: 422 }, amount: 17578, project: '秋展' }),
    entry({ id: 'b', no: '收116-001', kind: 'income', amount: 30000, project: '秋展' }),
    entry({ id: 'c', no: '支116-002', amount: 5000, project: '秋展', fund: 'G' })
  ];
  const w = F.withholdingSummary(ledger, 116);
  assert.equal(w.length, 1);
  assert.equal(w[0].tax, 2000);
  const p = F.projectSummary(ledger, 116);
  assert.deepEqual([p[0].income, p[0].expense, p[0].grantExpense, p[0].net], [30000, 22578, 5000, 7422]);
  const g = { id: 'G', name: '國科會', agency: '', docNo: '', approvedAmount: 1, appliedAmount: 0, periodStart: '2027-01-01', periodEnd: '2027-12-31', payMode: /** @type {const} */ ('結案歸墊'), items: [], projectNo: '', serialNo: '', pi: '', officer: '', reportType: '', checklist: [], status: /** @type {const} */ ('執行中'), note: '', rev: 0 };
  const d = F.yearDeadlines([g], [{ date: '2027-06-20', title: '會員大會' }], 116);
  assert.deepEqual(d.map((x) => x.date), ['2027-01-31', '2027-05-31', '2027-06-20', '2027-07-01', '2028-02-29', '2028-03-31']);
  const ics = F.icsCalendar(d, '20261223T000000Z');
  assert.ok(ics.includes('DTSTART;VALUE=DATE:20270701'));
  assert.ok(ics.includes('TRIGGER:-P7D'));
  const ctx = { entries: [], grants: [], subjects: F.DEFAULT_SUBJECTS, accounts: F.ACCOUNTS, orgTaxId: '14699153' };
  assert.ok(F.checkEntry(entry({ currency: 'KRW', foreignAmount: null }), ctx).errors.some((t) => t.includes('外幣')));
  assert.ok(F.checkEntry(entry({ withholding: { type: '9A', gross: 1000, tax: 100, nhi: 0 }, amount: 950 }), ctx).errors.some((t) => t.includes('扣繳')));
  assert.ok(F.checkEntry(entry({ voucherType: '領據' }), ctx).warnings.some((t) => t.includes('扣繳')));
});

test('會費催繳：分群、範本、成效', () => {
  const pay = (y, paidOn = '') => ({ year: y, item: /** @type {const} */ ('常年會費'), amount: 1500, category: /** @type {const} */ ('個人會員'), type: /** @type {const} */ ('一般'), paidYear: null, paidOn, receiptNo: '', note: '' });
  /** @type {import('../js/logic.js').Member} */
  const base = { key: 'M1', memberNo: 'A110-01', name: '王小明', category: '個人會員', joinYear: 110, lastJoinYear: null, rejoin: false, oldNos: '', status: '正常', statusYear: null, note: '', payments: [] };
  assert.equal(M.remindGroup({ ...base, payments: [pay(115)] }, 116), 'due');
  assert.equal(M.remindGroup({ ...base, payments: [pay(112)] }, 116), 'lapsed');
  assert.equal(M.remindGroup({ ...base, payments: [pay(116)] }, 116), '');
  assert.equal(M.remindGroup({ ...base, joinYear: 116 }, 116), 'new');
  assert.equal(M.remindGroup({ ...base, status: '退會', payments: [pay(115)] }, 116), '');
  const text = M.renderTemplate('{姓名}｜{年度}｜{上次繳費}｜{金額}｜{劃撥帳號}', { ...base, payments: [pay(115)] }, 116, { org: '學會', giroAccount: '12345678', giroName: '', fees: { 116: { 個人會員: { 入會費: 1500, 常年會費: 1500 } } } });
  assert.equal(text, '王小明｜116｜最後一次繳到 115 年度｜1,500｜12345678');
  const reminded = { ...base, reminders: [{ at: '2027-01-05T00:00:00Z', year: 116, channel: 'LINE', template: 'notice' }], payments: [pay(115), pay(116, '2027-01-20')] };
  const st = M.remindStats([reminded, { ...base, key: 'M2', reminders: [{ at: '2027-01-05T00:00:00Z', year: 116, channel: 'Email', template: 'notice' }] }], 116);
  assert.deepEqual([st.reminded, st.paidAfter, st.byChannel.LINE.paidAfter, st.byChannel.Email.paidAfter], [2, 1, 1, 0]);
});

console.log(`\n全部通過（${passed} 項）`);
