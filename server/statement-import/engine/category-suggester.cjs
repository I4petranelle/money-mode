const INCOME_CATEGORIES = Object.freeze(['Salary', 'Gig work', 'Freelance', 'Business income', 'Money owed received', 'Gifts', 'Other income']);
const EXPENSE_CATEGORIES = Object.freeze(['Food', 'Groceries', 'Snacks', 'Snacks & drinks', 'Gas and transportation', 'Transportation', 'Car expenses', 'Housing', 'Utilities', 'Gym membership', 'Fitness', 'Clothing', 'Shoes', 'Personal care', 'Loan repayment', 'Loans & debt', 'Giving & donations', 'Entertainment', 'Subscriptions', 'Travel', 'Shopping', 'Family', 'Other']);
const RESTRICTED_CATEGORIES = new Set(['Money owed received', 'Loan repayment', 'Loans & debt']);

function suggestCategory(description, direction) {
  const text = String(description || '').toLowerCase();
  const allowed = direction === 'credit' ? INCOME_CATEGORIES : direction === 'debit' ? EXPENSE_CATEGORIES : [];
  if (!allowed.length) return { category: '', confidence: 0, requiresReview: true };
  const suggestions = direction === 'credit'
    ? [
      [/\b(payroll|salary|wages?)\b/, 'Salary', 0.94],
      [/\b(gig|delivery|freelance)\b/, 'Gig work', 0.85],
      [/\b(gift|donation received)\b/, 'Gifts', 0.8]
    ]
    : [
      [/\b(grocery|supermarket|mass y|price smart)\b/, 'Groceries', 0.9],
      [/\b(restaurant|cafe|coffee|dining)\b/, 'Food', 0.83],
      [/\b(fuel|gas station|petrol)\b/, 'Transportation', 0.85],
      [/\b(atm|cash withdrawal)\b/, 'Other', 0.84],
      [/\b(bank charge|service charge|fee)\b/, 'Other', 0.86],
      [/\b(electricity|water|utility|t&tec|was[a])\b/, 'Utilities', 0.88],
      [/\b(shop|store|marketplace)\b/, 'Shopping', 0.7]
    ];
  const match = suggestions.find(([pattern, category]) => pattern.test(text) && allowed.includes(category));
  if (match) return { category: match[1], confidence: match[2], requiresReview: match[2] < 0.75 };
  const transfer = /\b(transfer|deposit|credit)\b/.test(text);
  return {
    category: direction === 'credit' ? 'Other income' : 'Other',
    confidence: 0.35,
    requiresReview: true,
    reason: transfer ? 'A transfer or deposit needs your confirmation.' : 'Category suggestion is uncertain.'
  };
}

function isAllowedCategory(category, type) {
  const allowed = type === 'income' ? INCOME_CATEGORIES : type === 'expense' ? EXPENSE_CATEGORIES : [];
  return allowed.includes(category) && !RESTRICTED_CATEGORIES.has(category);
}

module.exports = { INCOME_CATEGORIES, EXPENSE_CATEGORIES, suggestCategory, isAllowedCategory };
