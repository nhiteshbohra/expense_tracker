'use strict';

/**
 * Hermes free-text parser
 */
const { EXPENSE_CATS, INCOME_CATS, toIsoDate } = require('./config');

// Keyword maps for category detection with word boundaries
const FOOD_WORDS = [
  'chai','tea','coffee','food','meal','lunch','dinner','breakfast','snack','pizza','burger',
  'pani puri','pav bhaji','thali','dosa','idli','samosa','biryani','noodle','chowmin','pasta','maggi',
  'ice cream','icecream','cake','sweet','dessert','shake','juice','lassi','milk','coke','soda','water',
  'restaurant','canteen','cafe','swiggy','zomato','eat','fruit','banana','apple','mango','ladoo','mithai',
  'kulfi','gola','rabari','pineapple','watermelon','buttermilk','electrol','namkeen','chips','biscuit',
  'chocolate','candy','popcorn','waffle','waffel','donut','sandwich','bread','roti','rice','dal',
  'khana','khaana','nariyal'
];
const TRANSPORT_WORDS = [
  'petrol','diesel','fuel','cab','rapido','ola','uber','bus','train','metro','auto',
  'parking','ticket','toll','taxi','bike','scooty','vehicle','towing','railway','airport'
];
const COLLEGE_WORDS = [
  'college','nptel','course','stationery','pen','pencil','notebook','fees','hostel','mess'
];
const PERSONAL_WORDS = [
  'clothes','cloth','dress','shirt','jeans','shoe','shoes','shopping','grooming',
  'salon','haircut','medicine','doctor','hospital','pharmacy','subscription','amazon','flipkart',
  'myntra','meesho','spectacles','glasses','laundry','repair','stitching','stiching','gift','bag','belt',
  'lock','key','chalk','eraser','book'
];
const RENT_WORDS = ['rent','pg','room','hostel rent','accommodation'];
const BILL_WORDS = ['recharge','internet','wifi','electricity','water bill','gas','utility','dth'];
const INTERNSHIP_WORDS = ['internship','intern','office','work expense','professional'];

function matchKeywordList(text, wordList) {
  const t = text.toLowerCase();
  return wordList.some(w => {
    // If multi-word string, check inclusion; if single word, use word boundary match
    if (w.includes(' ')) return t.includes(w);
    const regex = new RegExp(`\\b${w}\\b`, 'i');
    return regex.test(t);
  });
}

function detectCategory(text, type) {
  const t = text.toLowerCase();
  if (type === 'Income') {
    if (/\b(salary|freelance|gig|work|job)\b/i.test(t)) return 'Work';
    if (/\b(return|refund|back|returned)\b/i.test(t)) return 'Return';
    if (/\b(gift)\b/i.test(t)) return 'Gift';
    return 'Other';
  }

  // Expense categories
  if (matchKeywordList(t, RENT_WORDS)) return 'Rent';
  if (matchKeywordList(t, BILL_WORDS)) return 'Bills';
  if (matchKeywordList(t, TRANSPORT_WORDS)) return 'Transportation';
  if (matchKeywordList(t, COLLEGE_WORDS)) return 'College';
  if (matchKeywordList(t, INTERNSHIP_WORDS)) return 'Internship';
  if (matchKeywordList(t, PERSONAL_WORDS)) return 'Personal';
  if (matchKeywordList(t, FOOD_WORDS)) return 'Food';

  return 'Miscellaneous';
}

function detectWallet(text) {
  const t = text.toLowerCase();
  if (/\b(gpay|phonepe|paytm|upi|online|net\s?banking)\b/i.test(t)) return 'UPI';
  if (/\b(cash)\b/i.test(t)) return 'Cash';
  if (/\b(card|debit|credit|swipe)\b/i.test(t)) return 'Card';
  if (/\b(bank|transfer|neft|imps|rtgs)\b/i.test(t)) return 'Bank Transfer';
  return null;
}

function detectType(text) {
  const t = text.toLowerCase();
  if (/\b(got|received|income|earned|salary|paid me|returned to me|refund|credited)\b/i.test(t)) return 'Income';
  if (/\b(spent|paid|bought|expense|debit|purchased|ordered)\b/i.test(t)) return 'Expense';
  return null;
}

function extractAmount(text) {
  // First priority: Match numbers with explicit currency signs (₹, rs, inr)
  const currencyMatch = text.match(/(?:rs\.?|₹|inr)\s*-?\s*(\d[\d,]*(?:\.\d{1,2})?)/i) ||
                        text.match(/(\d[\d,]*(?:\.\d{1,2})?)\s*(?:rs\.?|₹|inr)/i);
  if (currencyMatch) {
    return parseFloat(currencyMatch[1].replace(/,/g, ''));
  }

  // Second priority: Find all numbers in text
  const matches = [...text.matchAll(/-?\b(\d[\d,]*(?:\.\d{1,2})?)\b/g)];
  if (!matches || matches.length === 0) return null;

  // If multiple numbers are found, pick the largest or non-quantity number
  const nums = matches.map(m => parseFloat(m[1].replace(/,/g, '')));
  if (nums.length === 1) return nums[0];

  // If there are multiple numbers (e.g. "bought 2 items for 500"), prefer numbers > 10 or largest
  const largeNums = nums.filter(n => n > 10);
  if (largeNums.length > 0) return Math.max(...largeNums);

  return nums[nums.length - 1]; // fallback to last number
}

function parse(text) {
  const t = text.trim();
  if (!t || t.length < 3) return null;

  // Check for multi-item (comma or semicolon separated amounts)
  const multiPattern = /(\d[\d,]*(?:\.\d{1,2})?)\s+(?:on\s+)?(.+?)\s+(upi|cash|card|gpay|phonepe|bank)[,;]/gi;
  const multiItems = [...t.matchAll(multiPattern)];
  if (multiItems.length >= 2) {
    const results = [];
    for (const item of multiItems) {
      const amount = parseFloat(item[1].replace(/,/g, ''));
      const memo   = item[2].trim();
      const wallet = detectWallet(item[3]) || 'UPI';
      results.push({
        date:     toIsoDate(new Date()),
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
  if (/-([\d,]+)/.test(t) && !type) type = 'Expense';
  if (!type) type = 'Expense';

  const wallet   = detectWallet(t) || 'UPI';
  const category = detectCategory(t, type);

  let memo = t
    .replace(/(?:rs\.?|₹|inr)?\s*-?\s*\d[\d,]*(?:\.\d{1,2})?/gi, '')
    .replace(/\b(spent|paid|bought|got|received|income|earned|upi|cash|card|gpay|phonepe|paytm|bank|transfer|debit|credit|on|for|at|in)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!memo || memo.length < 2) memo = '';

  const finalAmount = type === 'Expense' ? -Math.abs(amount) : Math.abs(amount);

  return [{
    date:     toIsoDate(new Date()),
    type,
    category,
    amount:   finalAmount,
    currency: 'INR',
    memo,
    wallet,
  }];
}

function formatReply(txn) {
  const memo = txn.memo ? ` | "${txn.memo}"` : '';
  return `✅ Logged: ${txn.type} | ₹${Math.abs(txn.amount)} | ${txn.category} | ${txn.wallet}${memo}`;
}

module.exports = { parse, formatReply, detectCategory, detectWallet, EXPENSE_CATS, INCOME_CATS };
