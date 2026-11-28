'use strict';

const MERCHANT_CATEGORY_RULES = [
  { re: /\b(swiggy|zomato|domino|mcdonald|kfc|starbucks|blinkit|zepto|instamart|bigbasket|cafe|coffee|chai|tea|bakery|restaurant|hotel|bistro|pizza|burger|canteen|mess|dhaba)\b/i, category: 'Food' },
  { re: /\b(uber|ola|rapido|metro|dmrc|irctc|redbus|indigo|airindia|vistara|makemytrip|fuel|petrol|diesel|hpcl|iocl|bpcl|fastag|parking|auto|cab|taxi|bus|train)\b/i, category: 'Transportation' },
  { re: /\b(amazon|flipkart|myntra|ajio|nykaa|meesho|croma|reliance\s*digital|decathlon|ikea|dmart|mall|mart|store)\b/i, category: 'Personal' },
  { re: /\b(airtel|jio|vi\b|vodafone|bsnl|electricity|bescom|tata\s*power|adani\s*elec|gas|igl|mgl|broadband|act\s*fibernet|wifi|recharge|bill|dth|netflix|spotify|youtube|prime|hotstar|apple\.com|google\s*one)\b/i, category: 'Bills' },
  { re: /\b(rent|nobroker|magicbricks|landlord|pg\b|hostel|maintenance)\b/i, category: 'Rent' },
  { re: /\b(college|university|tuition|exam|udemy|coursera|books|stationery|xerox|print)\b/i, category: 'College' },
  { re: /\b(pharmacy|apollo|1mg|pharmeasy|medplus|hospital|clinic|doctor|lab|diagnostic)\b/i, category: 'Personal' },
  { re: /\b(salary|stipend|payroll|internship|bonus|dividend|interest\s*cr)\b/i, category: 'Work' },
  { re: /\b(refund|cashback|reversal|returned)\b/i, category: 'Return' }
];

function inferCategory(text, type) {
  for (const rule of MERCHANT_CATEGORY_RULES) {
    if (rule.re.test(text)) {
      if (type === 'Income' && !['Work', 'Return', 'Gift', 'Other'].includes(rule.category)) {
        continue;
      }
      return rule.category;
    }
  }
  return type === 'Income' ? 'Other' : 'Miscellaneous';
}

function inferWallet(text) {
  if (/\b(upi|vpa|gpay|google\s*pay|phonepe|paytm|bhim|@[a-z]{2,})\b/i.test(text)) {
    return 'UPI';
  }
  if (/\b(credit\s*card|debit\s*card|card\s*(?:ending|xx|\*{2,}|no\.?)|pos\b|visa|mastercard|rupay)\b/i.test(text)) {
    return 'Card';
  }
  if (/\b(neft|imps|rtgs|a\/c|acct|account|bank|atm)\b/i.test(text)) {
    return 'Bank Account';
  }
  return 'UPI';
}

function extractAmount(text) {
  const patterns = [
    /(?:rs\.?|inr|₹)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i,
    /([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*(?:rs\.?|inr|₹)/i,
    /(?:debited|credited|paid|spent|sent|received)\s+(?:by\s+|with\s+|of\s+|for\s+)?(?:rs\.?|inr|₹)?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m && m[1]) {
      const val = parseFloat(m[1].replace(/,/g, ''));
      if (Number.isFinite(val) && val > 0) return Math.round(val * 100) / 100;
    }
  }
  return null;
}

function extractMerchant(text) {
  const patterns = [
    /(?:paid\s+to|sent\s+to|transferred\s+to|to\s+vpa|to)\s+([A-Za-z0-9][A-Za-z0-9 &._@\-]{1,40}?)(?=\s+(?:on|via|ref|utr|upi|using|from|avail|bal|if\s+not|$)|[.,;\n])/i,
    /(?:spent\s+at|used\s+at|at)\s+([A-Za-z0-9][A-Za-z0-9 &._\-]{1,40}?)(?=\s+(?:on|via|ref|utr|upi|using|from|avail|bal|$)|[.,;\n])/i,
    /(?:received\s+from|from)\s+([A-Za-z0-9][A-Za-z0-9 &._@\-]{1,40}?)(?=\s+(?:on|via|ref|utr|upi|in|to|avail|bal|$)|[.,;\n])/i,
    /info:\s*(?:upi\/[a-z0-9]+\/)?([A-Za-z0-9 &._\-]{2,36})/i
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m && m[1]) {
      const cleaned = m[1].replace(/\s+/g, ' ').trim();
      if (cleaned && !/^(your|a\/c|acct|account|bank|card|rs|inr)$/i.test(cleaned)) {
        return cleaned;
      }
    }
  }
  return '';
}

function parseFinancialSms(rawText) {
  const text = String(rawText || '').replace(/\s+/g, ' ').trim();
  if (!text) {
    return { parsed: false, error: 'Empty text' };
  }

  const amount = extractAmount(text);
  if (!amount) {
    return { parsed: false, error: 'Could not detect a valid transaction amount' };
  }

  const isCredit = /\b(credited|received|refund(?:ed)?|cashback|deposited|cr\b)\b/i.test(text)
    && !/\b(debited|paid|spent|sent|withdrawn|purchase|dr\b)\b/i.test(text.slice(0, 80));
  const type = isCredit ? 'Income' : 'Expense';
  const merchant = extractMerchant(text);
  const wallet = inferWallet(text);
  const category = inferCategory(`${merchant} ${text}`, type);
  const memo = merchant || (type === 'Income' ? 'Received via SMS' : 'UPI / Bank Payment');

  return {
    parsed: true,
    amount,
    type,
    wallet,
    category,
    merchant,
    memo
  };
}

module.exports = { parseFinancialSms };
