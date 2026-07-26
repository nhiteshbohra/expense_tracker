'use strict';

/**
 * Hermes free-text parser
 * Implements all rules from the Hermes system prompt.
 */

const EXPENSE_CATS = ['Food','College','Personal','Transportation','Rent','Bills','Internship','Miscellaneous'];
const INCOME_CATS  = ['Work','Return','Gift','Other'];

// Keyword maps for category detection
const FOOD_WORDS = ['chai','tea','coffee','food','meal','lunch','dinner','breakfast','snack','pizza','burger',
  'pani puri','pav bhaji','thali','dosa','idli','samosa','biryani','noodle','chowmin','pasta','maggi',
  'ice cream','icecream','cake','sweet','dessert','shake','juice','lassi','milk','coke','soda','water',
  'restaurant','canteen','cafe','swiggy','zomato','eat','fruit','banana','apple','mango','ladoo','mithai',
  'kulfi','gola','rabari','pineapple','watermelon','buttermilk','electrol','namkeen','chips','biscuit',
  'chocolate','candy','popcorn','waffle','waffel','donut','sandwich','bread','roti','rice','dal',
  'khana','khaana','nariyal'];
const TRANSPORT_WORDS = ['petrol','diesel','fuel','cab','rapido','ola','uber','bus','train','metro','auto',
  'parking','ticket','toll','taxi','bike','scooty','vehicle','towing','railway','airport'];
const COLLEGE_WORDS   = ['college','canteen','nptel','course','stationery','pen','pencil','notebook','fees',
  'hostel','mess'];
const PERSONAL_WORDS  = ['clothes','cloth','dress','shirt','jeans','shoe','shoes','shopping','grooming',
  'salon','haircut','medicine','doctor','hospital','pharmacy','recharge','subscription','amazon','flipkart',
  'myntra','meesho','spectacles','glasses','laundry','repair','stitching','stiching','gift','bag','belt',
  'lock','key','chalk','eraser','book'];
const RENT_WORDS      = ['rent','pg','room','hostel rent','accommodation'];
const BILL_WORDS      = ['recharge','internet','wifi','electricity','water bill','gas','utility','dth'];
const INTERNSHIP_WORDS= ['internship','intern','office','work expense','professional'];

function detectCategory(text, type) {
  const t = text.toLowerCase();
  if (type === 'Income') {
    if (/salary|freelan|gig|work|job/.test(t))   return 'Work';
    if (/return|refund|back|returned/.test(t))    return 'Return';
    if (/gift/.test(t))                           return 'Gift';
    return 'Other';
  }
  // Expense categories
  if (RENT_WORDS.some(w => t.includes(w)))        return 'Rent';
  if (BILL_WORDS.some(w => t.includes(w)))        return 'Bills';
  if (TRANSPORT_WORDS.some(w => t.includes(w)))   return 'Transportation';
  if (COLLEGE_WORDS.some(w => t.includes(w)))     return 'College';
  if (INTERNSHIP_WORDS.some(w => t.includes(w)))  return 'Internship';
  if (PERSONAL_WORDS.some(w => t.includes(w)))    return 'Personal';
  if (FOOD_WORDS.some(w => t.includes(w)))        return 'Food';
  return 'Miscellaneous';
}

function detectWallet(text) {
  const t = text.toLowerCase();
  if (/gpay|phonepe|paytm|upi|online|net\s?banking/.test(t)) return 'UPI';
  if (/cash/.test(t))                                          return 'Cash';
  if (/card|debit|credit|swipe/.test(t))                      return 'Card';
  if (/bank|transfer|neft|imps|rtgs/.test(t))                 return 'Bank Transfer';
  return null; // unknown — caller should default to UPI
}

function detectType(text) {
  const t = text.toLowerCase();
  // Income signals
  if (/\b(got|received|income|earned|salary|paid me|returned to me|refund|credited)\b/.test(t)) return 'Income';
  // Expense signals
  if (/\b(spent|paid|bought|expense|debit|purchased|ordered)\b/.test(t)) return 'Expense';
  return null;
}

function extractAmount(text) {
  // Match patterns: 140, ₹140, Rs.140, 1,400, -140
  const m = text.match(/(?:rs\.?|₹|inr)?\s*-?\s*(\d[\d,]*(?:\.\d{1,2})?)/i);
  if (!m) return null;
  return parseFloat(m[1].replace(/,/g, ''));
}

function nowDateStr() {
  const d   = new Date();
  const pad = n => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Parse a free-text Hermes message.
 * Returns an array of transaction objects (multiple if multi-item).
 * Returns null if the message is not a transaction.
 */
function parse(text) {
  const t = text.trim();
  if (!t || t.length < 3) return null;

  // Check for multi-item (comma or semicolon separated amounts)
  const multiPattern = /(\d[\d,]*(?:\.\d{1,2})?)\s+(?:on\s+)?(.+?)\s+(upi|cash|card|gpay|phonepe|bank)[,;]/gi;
  const multiItems = [...t.matchAll(multiPattern)];
  if (multiItems.length >= 2) {
    const results = [];
    for (const item of multiItems) {
      const amount = parseFloat(item[1].replace(/,/g,''));
      const memo   = item[2].trim();
      const wallet = detectWallet(item[3]) || 'UPI';
      results.push({
        date:     nowDateStr(),
        type:     'Expense',
        category: detectCategory(memo, 'Expense'),
        amount:   -amount,
        currency: 'INR',
        memo,
        wallet,
      });
    }
    return results;
  }

  const amount = extractAmount(t);
  if (!amount) return null;

  let type = detectType(t);

  // If amount in text is explicitly negative, it's expense
  if (/-([\d,]+)/.test(t) && !type) type = 'Expense';
  if (!type) type = 'Expense'; // default

  const wallet   = detectWallet(t) || 'UPI';
  const category = detectCategory(t, type);

  // Extract memo: remove amount + type/wallet keywords, keep the rest
  let memo = t
    .replace(/(?:rs\.?|₹|inr)?\s*-?\s*\d[\d,]*(?:\.\d{1,2})?/gi, '')
    .replace(/\b(spent|paid|bought|got|received|income|earned|upi|cash|card|gpay|phonepe|paytm|bank|transfer|debit|credit|on|for|at|in)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  // If memo is empty or only conjunctions, use a fallback
  if (!memo || memo.length < 2) memo = '';

  const finalAmount = type === 'Expense' ? -Math.abs(amount) : Math.abs(amount);

  return [{
    date:     nowDateStr(),
    type,
    category,
    amount:   finalAmount,
    currency: 'INR',
    memo,
    wallet,
  }];
}

/**
 * Format a parsed transaction for bot reply
 */
function formatReply(txn) {
  const sign = txn.type === 'Expense' ? '-' : '+';
  const memo = txn.memo ? ` | "${txn.memo}"` : '';
  return `✅ Logged: ${txn.type} | ₹${Math.abs(txn.amount)} | ${txn.category} | ${txn.wallet}${memo}`;
}

module.exports = { parse, formatReply, detectCategory, detectWallet, EXPENSE_CATS, INCOME_CATS };
