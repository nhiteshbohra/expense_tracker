'use strict';

/**
 * Canonical constants, categories, wallets, colors, currencies, and seed defaults.
 * Preserves 'Intership' to match CSV_2026_11_28_12_27_20.csv (260 rows) and 'Bank Account'.
 */

const EXPENSE_CATS = [
  'Food',
  'Personal',
  'Transportation',
  'College',
  'Intership',
  'Rent',
  'Bills',
  'Miscellaneous'
];

const INCOME_CATS = ['Work', 'Return', 'Gift', 'Other'];

const WALLETS = ['UPI', 'Cash', 'Bank Account', 'Card'];

const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'SGD'];
const DEFAULT_CURRENCY = 'INR';
const DEFAULT_WALLET = 'UPI';
const OVERALL_BUDGET_CATEGORY = 'Overall';

const VALID_TRANSACTION_TYPES = ['Expense', 'Income', 'Transfer'];
const VALID_CATEGORY_TYPES = ['Expense', 'Income'];
const VALID_RECURRING_FREQUENCIES = ['daily', 'weekly', 'monthly', 'yearly'];
const VALID_DEBT_TYPES = ['Lent', 'Borrowed'];
const VALID_DEBT_STATUSES = ['Pending', 'Partially Paid', 'Settled'];

const CAT_COLORS = {
  Food: '#f59e0b',
  College: '#6366f1',
  Personal: '#ec4899',
  Transportation: '#14b8a6',
  Rent: '#f43f5e',
  Bills: '#3b82f6',
  Intership: '#8b5cf6',
  Internship: '#8b5cf6',
  Miscellaneous: '#64748b',
  Work: '#10b981',
  Return: '#22d3ee',
  Gift: '#f97316',
  Other: '#94a3b8',
  Transfer: '#64748b',
  Overall: '#8b5cf6'
};

const DEFAULT_GOAL_IMAGE_URL =
  'https://images.unsplash.com/photo-1579621970563-ebec7560ff3e?auto=format&fit=crop&w=800&q=80';

const DEFAULT_WALLETS = [
  { name: 'UPI', color: '#8b5cf6', icon: 'smartphone', initial_balance: 0.0, exclude_from_total: 0 },
  { name: 'Cash', color: '#10b981', icon: 'cash', initial_balance: 0.0, exclude_from_total: 0 },
  { name: 'Bank Account', color: '#3b82f6', icon: 'building-columns', initial_balance: 0.0, exclude_from_total: 0 },
  { name: 'Card', color: '#ec4899', icon: 'credit-card', initial_balance: 0.0, exclude_from_total: 0 }
];

const DEFAULT_CATEGORIES = [
  { name: 'Food', type: 'Expense', color: '#f59e0b', icon: 'utensils' },
  { name: 'Personal', type: 'Expense', color: '#ec4899', icon: 'user' },
  { name: 'Transportation', type: 'Expense', color: '#14b8a6', icon: 'car' },
  { name: 'College', type: 'Expense', color: '#6366f1', icon: 'graduation-cap' },
  { name: 'Intership', type: 'Expense', color: '#8b5cf6', icon: 'briefcase' },
  { name: 'Rent', type: 'Expense', color: '#f43f5e', icon: 'house' },
  { name: 'Bills', type: 'Expense', color: '#3b82f6', icon: 'receipt' },
  { name: 'Miscellaneous', type: 'Expense', color: '#64748b', icon: 'sparkles' },
  { name: 'Work', type: 'Income', color: '#10b981', icon: 'briefcase' },
  { name: 'Return', type: 'Income', color: '#22d3ee', icon: 'arrow-left-right' },
  { name: 'Gift', type: 'Income', color: '#f97316', icon: 'gift' },
  { name: 'Other', type: 'Income', color: '#94a3b8', icon: 'tag' }
];

const DEFAULT_TEMPLATES = [
  { name: 'Chai / Tea', type: 'Expense', category: 'Food', amount: 20, wallet: 'UPI', memo: 'chai' },
  { name: 'Canteen Meal', type: 'Expense', category: 'Food', amount: 80, wallet: 'UPI', memo: 'canteen' },
  { name: 'Metro / Taxi', type: 'Expense', category: 'Transportation', amount: 50, wallet: 'UPI', memo: 'taxi' },
  { name: 'Petrol', type: 'Expense', category: 'Transportation', amount: 200, wallet: 'UPI', memo: 'petrol' },
  { name: 'Snacks', type: 'Expense', category: 'Personal', amount: 100, wallet: 'Cash', memo: 'snacks' }
];

const DEFAULT_GOALS = [
  {
    name: 'Emergency Fund',
    target_amount: 50000,
    saved_amount: 15000,
    target_date: '2027-12-31',
    image_url: 'https://images.unsplash.com/photo-1579621970563-ebec7560ff3e?auto=format&fit=crop&w=800&q=80'
  },
  {
    name: 'New Laptop / Gadget',
    target_amount: 80000,
    saved_amount: 30000,
    target_date: '2027-06-30',
    image_url: 'https://images.unsplash.com/photo-1496181133206-80ce9b88a853?auto=format&fit=crop&w=800&q=80'
  }
];

const DEFAULT_BUDGETS = [
  { category: 'Food', monthly_limit: 6000 },
  { category: 'Personal', monthly_limit: 5000 },
  { category: 'Transportation', monthly_limit: 3000 },
  { category: 'Intership', monthly_limit: 10000 }
];

module.exports = {
  EXPENSE_CATS,
  INCOME_CATS,
  WALLETS,
  CURRENCIES,
  DEFAULT_CURRENCY,
  DEFAULT_WALLET,
  OVERALL_BUDGET_CATEGORY,
  VALID_TRANSACTION_TYPES,
  VALID_CATEGORY_TYPES,
  VALID_RECURRING_FREQUENCIES,
  VALID_DEBT_TYPES,
  VALID_DEBT_STATUSES,
  CAT_COLORS,
  DEFAULT_GOAL_IMAGE_URL,
  DEFAULT_WALLETS,
  DEFAULT_CATEGORIES,
  DEFAULT_TEMPLATES,
  DEFAULT_GOALS,
  DEFAULT_BUDGETS
};
