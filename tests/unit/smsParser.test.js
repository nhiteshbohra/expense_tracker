'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseFinancialSms } = require('../../src/utils/smsParser');

test('parseFinancialSms parses Indian UPI & Bank SMS accurately', () => {
  const hdfcUpi = parseFinancialSms('Rs.450.50 debited from A/c XX1234 via UPI to SWIGGY on 28-11-26. Ref 123456789');
  assert.equal(hdfcUpi.parsed, true);
  assert.equal(hdfcUpi.amount, 450.5);
  assert.equal(hdfcUpi.type, 'Expense');
  assert.equal(hdfcUpi.wallet, 'UPI');
  assert.equal(hdfcUpi.category, 'Food');
  assert.match(hdfcUpi.merchant, /SWIGGY/i);

  const sbiCredit = parseFinancialSms('Your A/c XX9876 is credited with INR 25,000.00 on 28-11-26 for Salary NEFT');
  assert.equal(sbiCredit.parsed, true);
  assert.equal(sbiCredit.amount, 25000);
  assert.equal(sbiCredit.type, 'Income');
  assert.equal(sbiCredit.wallet, 'Bank Account');
  assert.equal(sbiCredit.category, 'Work');

  const cardSpend = parseFinancialSms('INR 1,299 spent on your ICICI Credit Card XX4455 at AMAZON INDIA on 28-Nov');
  assert.equal(cardSpend.parsed, true);
  assert.equal(cardSpend.amount, 1299);
  assert.equal(cardSpend.type, 'Expense');
  assert.equal(cardSpend.wallet, 'Card');
  assert.equal(cardSpend.category, 'Personal');

  const uberRide = parseFinancialSms('Paid ₹185 to UBER via PhonePe UPI. UTR 987654321');
  assert.equal(uberRide.parsed, true);
  assert.equal(uberRide.amount, 185);
  assert.equal(uberRide.wallet, 'UPI');
  assert.equal(uberRide.category, 'Transportation');

  const refund = parseFinancialSms('Refund of Rs 320 credited to your bank account from ZOMATO');
  assert.equal(refund.parsed, true);
  assert.equal(refund.amount, 320);
  assert.equal(refund.type, 'Income');
  assert.equal(refund.category, 'Return');

  const invalid = parseFinancialSms('Hello, your OTP is 458912');
  assert.equal(invalid.parsed, false);
});
