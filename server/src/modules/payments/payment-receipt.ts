import { existsSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import type { ReceiptData } from './payment-result.service.js';

const asset = (name: string) =>
  readFileSync(new URL(`./assets/${name}`, import.meta.url)).toString('base64');
const escape = (value: string | number) =>
  String(value).replace(
    /[&<>"']/g,
    (char) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        char
      ]!,
  );

function money(minor: bigint, currency: string, locale: string) {
  const fraction = new Intl.NumberFormat(locale, {
    useGrouping: false,
    minimumIntegerDigits: 2,
  }).format(minor % 100n);
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    currencyDisplay: 'code',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
    .formatToParts(minor / 100n)
    .map((part) => (part.type === 'fraction' ? fraction : part.value))
    .join('');
}

const copy = {
  en: {
    title: 'Payment receipt',
    test: 'TEST PAYMENT — NOT REAL MONEY',
    reference: 'Receipt reference',
    investor: 'Investor',
    payment: 'Payment reference',
    transaction: 'Provider transaction reference',
    investment: 'Investment reference',
    farm: 'Farm',
    opportunity: 'Investment opportunity',
    units: 'Purchased units',
    price: 'Historical price per unit',
    amount: 'Verified paid amount',
    method: 'Payment method',
    card: 'Card · Paymob',
    paid: 'Verified payment date',
    paymentStatus: 'Payment status',
    investmentStatus: 'Investment status',
    successful: 'Successful',
    confirmed: 'Confirmed',
    review: 'Payment received. Investment confirmation is under review.',
    status: {
      PENDING_PAYMENT: 'Pending payment',
      CONFIRMED: 'Confirmed',
      CANCELLED: 'Cancelled',
      EXPIRED: 'Expired',
      REFUNDED: 'Refunded',
    },
  },
  ar: {
    title: 'إيصال الدفع',
    test: 'دفع تجريبي — بدون أموال حقيقية',
    reference: 'مرجع الإيصال',
    investor: 'المستثمر',
    payment: 'مرجع الدفع',
    transaction: 'مرجع معاملة مزود الدفع',
    investment: 'مرجع الاستثمار',
    farm: 'المزرعة',
    opportunity: 'الفرصة الاستثمارية',
    units: 'الوحدات المشتراة',
    price: 'سعر الوحدة وقت الحجز',
    amount: 'المبلغ المدفوع والمؤكد',
    method: 'طريقة الدفع',
    card: 'بطاقة · باي موب',
    paid: 'تاريخ التحقق من الدفع',
    paymentStatus: 'حالة الدفع',
    investmentStatus: 'حالة الاستثمار',
    successful: 'ناجح',
    confirmed: 'مؤكد',
    review: 'تم استلام الدفع. تأكيد الاستثمار قيد المراجعة.',
    status: {
      PENDING_PAYMENT: 'بانتظار الدفع',
      CONFIRMED: 'مؤكد',
      CANCELLED: 'ملغى',
      EXPIRED: 'منتهي',
      REFUNDED: 'مسترد',
    },
  },
};

export function receiptHtml(data: ReceiptData, language: 'en' | 'ar') {
  const t = copy[language];
  const locale = language === 'ar' ? 'ar-EG' : 'en-EG';
  if (
    !data.verifiedAt ||
    !data.transactionId ||
    !data.verified ||
    !data.receiptEligible
  )
    throw new Error('Unverified payment receipt');
  const total = money(BigInt(data.amountMinor), data.currency, locale);
  const [whole, fraction = ''] = data.investment.unitPrice.split('.');
  const price = money(
    BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0')),
    data.currency,
    locale,
  );
  const confirmed =
    data.investment.status === 'CONFIRMED' && !data.reconciliationRequired;
  const rows: [string, string | number][] = [
    [t.reference, data.receiptReference],
    [t.investor, data.investorName],
    [t.payment, data.id],
    [t.transaction, data.transactionId],
    [t.investment, data.investment.id],
    [t.farm, data.investment.farm.name],
    [t.opportunity, data.investment.title],
    [t.units, new Intl.NumberFormat(locale).format(data.investment.units)],
    [t.price, price],
    [t.amount, total],
    [t.method, t.card],
    [
      t.paid,
      new Intl.DateTimeFormat(locale, {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Africa/Cairo',
      }).format(data.verifiedAt),
    ],
    [t.paymentStatus, t.successful],
    [
      t.investmentStatus,
      confirmed
        ? t.confirmed
        : data.reconciliationRequired
          ? t.review
          : t.status[data.investment.status],
    ],
  ];
  const fonts = ['arabic', 'latin']
    .flatMap((subset) =>
      [400, 600].map(
        (weight) =>
          `@font-face{font-family:Plex${subset};font-weight:${weight};src:url(data:font/woff2;base64,${asset(`ibm-plex-sans-arabic-${subset}-${weight}-normal.woff2`)}) format('woff2');}`,
      ),
    )
    .join('');
  return `<!doctype html><html lang="${language}" dir="${language === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><title>${escape(t.title)}</title><style>
    ${fonts}
    @page { size: A4; margin: 14mm; }
    *{box-sizing:border-box} body{font-family:Plexarabic,Plexlatin,sans-serif;color:#10291e;margin:0;font-size:10pt;line-height:1.45}
    header{background:#0c3c28;color:white;display:flex;align-items:center;gap:18px;padding:16px 22px;border-radius:8px} header img{width:92px;height:65px;object-fit:contain} h1{font-size:23pt;margin:0} .test{background:#f8e0a8;color:#563e10;padding:8px 14px;text-align:center;font-weight:600;margin:14px 0;border-radius:5px} .total{font-size:24pt;font-weight:600;margin:6px 0 12px} .total-label{color:#505b54} dl{margin:0} .row{display:grid;grid-template-columns: 39% minmax(0,61%);border-bottom:1px solid #e7e2d8;gap:10px;padding:7px 0;break-inside:avoid} dt{color:#526058;font-weight:600} dd{margin:0;overflow-wrap:anywhere;text-align:start} footer{margin-top:16px;border-top:1px solid #e7e2d8;padding-top:10px;color:#526058;font-size:9pt;break-inside:avoid} .review{padding:8px;background:#f8f4ea;margin-top:12px;break-inside:avoid} bdi{unicode-bidi:isolate}
    </style></head><body><header><img alt="HASAEL" src="data:image/webp;base64,${asset('hasael-logo-light.webp')}"><div><h1>${escape(t.title)}</h1><div>HASAEL</div></div></header><div class="test">${escape(t.test)}</div><div class="total-label">${escape(t.amount)}</div><div class="total"><bdi>${escape(total)}</bdi></div><dl>${rows.map(([label, value]) => `<div class="row"><dt>${escape(label)}</dt><dd><bdi dir="auto">${escape(value)}</bdi></dd></div>`).join('')}</dl>${confirmed ? '' : `<p class="review">${escape(t.review)}</p>`}<footer>${escape(t.test)} · HASAEL</footer></body></html>`;
}

export async function renderPaymentReceipt(
  data: ReceiptData,
  language: 'en' | 'ar',
  signal?: AbortSignal,
): Promise<Buffer> {
  const html = receiptHtml(data, language);
  signal?.throwIfAborted();
  const browser = await chromium.launch({
    headless: true,
    timeout: 15000,
    ...(existsSync(chromium.executablePath()) ? {} : { channel: 'chrome' }),
  });
  // Aborting (timeout or shutdown) closes the browser, which ends any pending
  // page operation; the finally block below still runs.
  const abort = () => void browser.close().catch(() => undefined);
  signal?.addEventListener('abort', abort, { once: true });
  try {
    signal?.throwIfAborted();
    const page = await browser.newPage({ javaScriptEnabled: false });
    await page.route('**/*', (route) => route.abort());
    await page.setContent(html, { waitUntil: 'load', timeout: 15000 });
    return await page.pdf({
      format: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
    });
  } finally {
    signal?.removeEventListener('abort', abort);
    await browser.close();
  }
}
