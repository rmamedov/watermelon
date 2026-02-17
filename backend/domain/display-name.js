import { hashStringToSeed } from './rng.js';

const ALLOWED_PATTERN = /^[\p{Script=Latin}\p{Script=Cyrillic}0-9 _.-]+$/u;

export function normalizeDisplayName(raw) {
  if (typeof raw !== 'string') {
    return '';
  }

  return raw.trim().replace(/\s+/g, ' ');
}

function isRepetitiveName(value) {
  const stripped = value.replace(/[\s._-]/g, '').toLowerCase();
  if (stripped.length < 4) {
    return false;
  }

  return new Set(stripped).size === 1;
}

function hasHtmlLikePayload(value) {
  return /<|>|javascript:/i.test(value);
}

export function validateDisplayName(raw, config) {
  const normalized = normalizeDisplayName(raw);

  if (!normalized) {
    return {
      ok: false,
      normalized,
      reason: 'EMPTY',
      message: 'Імʼя не може бути порожнім.',
    };
  }

  if (normalized.length < config.displayNameMinLength || normalized.length > config.displayNameMaxLength) {
    return {
      ok: false,
      normalized,
      reason: 'LENGTH',
      message: `Імʼя має бути від ${config.displayNameMinLength} до ${config.displayNameMaxLength} символів.`,
    };
  }

  if (!ALLOWED_PATTERN.test(normalized)) {
    return {
      ok: false,
      normalized,
      reason: 'CHARSET',
      message: 'Дозволено тільки літери, цифри, пробіл і символи _ - .',
    };
  }

  if (hasHtmlLikePayload(normalized)) {
    return {
      ok: false,
      normalized,
      reason: 'UNSAFE',
      message: 'Імʼя містить заборонені символи.',
    };
  }

  if (isRepetitiveName(normalized)) {
    return {
      ok: false,
      normalized,
      reason: 'REPETITIVE',
      message: 'Імʼя виглядає як спам. Спробуй інший варіант.',
    };
  }

  const lower = normalized.toLowerCase();
  const hasBannedWord = (config.displayNameBannedWords || []).some((word) => lower.includes(word.toLowerCase()));

  if (hasBannedWord) {
    return {
      ok: false,
      normalized,
      reason: 'BANNED_WORD',
      message: 'Імʼя не пройшло модерацію.',
    };
  }

  return {
    ok: true,
    normalized,
  };
}

export function buildFallbackDisplayName(userId, config) {
  const seed = hashStringToSeed(userId);
  const digits = String(seed % 10 ** config.fallbackDigits).padStart(config.fallbackDigits, '0');
  return `${config.fallbackPrefix} #${digits}`;
}
