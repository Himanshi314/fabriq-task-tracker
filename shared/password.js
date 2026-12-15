// One password rule for the whole app (sign-up, change password, admin resets), like most apps use:
// at least 8 characters with a letter, a number and a special character.
export const PASSWORD_RULES = [
  { id: 'length', label: 'At least 8 characters', test: (value) => value.length >= 8 },
  { id: 'letter', label: 'A letter', test: (value) => /\p{L}/u.test(value) },
  { id: 'number', label: 'A number', test: (value) => /\p{N}/u.test(value) },
  { id: 'special', label: 'A special character, like ! @ # $', test: (value) => /[^\p{L}\p{N}\s]/u.test(value) },
];
export const PASSWORD_MAX = 128;

export function passwordProblem(value) {
  if (typeof value !== 'string') return 'Enter a password.';
  if (value.length > PASSWORD_MAX) return `Use ${PASSWORD_MAX} characters or fewer.`;
  const missing = PASSWORD_RULES.filter((rule) => !rule.test(value));
  if (!missing.length) return '';
  if (missing[0].id === 'length') return 'Use at least 8 characters.';
  return `Add ${missing.map((rule) => rule.label.toLowerCase().replace(/, like.*$/, '')).join(', ')}.`;
}
