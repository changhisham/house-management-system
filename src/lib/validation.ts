import { z } from 'zod'
import { fromCents, isValidMoneyInput, parseMoneyInput } from './money'

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

export const zText = (label: string, max = 200) =>
  z.string().trim().min(1, `${label} is required`).max(max, `${label} is too long`)

export const zOptText = (max = 2000) =>
  z
    .string()
    .trim()
    .max(max, 'Too long')
    .optional()
    .transform((v) => (v ? v : null))

export const zDate = (label = 'Date') => z.string().regex(ISO_DATE, `${label} is required`)

export const zOptDate = () =>
  z
    .string()
    .optional()
    .refine((v) => !v || ISO_DATE.test(v), 'Invalid date')
    .transform((v) => (v ? v : null))

/** Required money → normalized "123.45" string (never a float). */
export const zMoney = (label = 'Amount', { allowZero = false } = {}) =>
  z
    .string()
    .trim()
    .min(1, `${label} is required`)
    .refine(isValidMoneyInput, 'Enter a valid amount, e.g. 120.50')
    .refine((v) => allowZero || parseMoneyInput(v) > 0, `${label} must be greater than zero`)
    .transform((v) => fromCents(parseMoneyInput(v)))

export const zOptMoney = () =>
  z
    .string()
    .trim()
    .optional()
    .refine((v) => !v || isValidMoneyInput(v), 'Enter a valid amount')
    .transform((v) => (v ? fromCents(parseMoneyInput(v)) : null))

export const zOptUuid = () =>
  z
    .string()
    .optional()
    .transform((v) => (v && v !== '__none' ? v : null))

export const zEmail = () =>
  z
    .string()
    .trim()
    .optional()
    .refine((v) => !v || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v), 'Enter a valid email')
    .transform((v) => (v ? v.toLowerCase() : null))

export const zPhone = () =>
  z
    .string()
    .trim()
    .optional()
    .refine((v) => !v || /^[+\d][\d\s-]{6,19}$/.test(v), 'Enter a valid phone number')
    .transform((v) => (v ? v : null))

export const zOptInt = (min: number, max: number) =>
  z
    .string()
    .optional()
    .refine((v) => !v || (/^\d+$/.test(v) && Number(v) >= min && Number(v) <= max), `Enter a whole number ${min}–${max}`)
    .transform((v) => (v ? Number(v) : null))

export const zInt = (label: string, min: number, max: number) =>
  z
    .string()
    .min(1, `${label} is required`)
    .refine((v) => /^\d+$/.test(v) && Number(v) >= min && Number(v) <= max, `${label} must be ${min}–${max}`)
    .transform((v) => Number(v))

export const zDecimal = (label: string, max: number, decimals: number) =>
  z
    .string()
    .min(1, `${label} is required`)
    .refine(
      (v) => new RegExp(`^\\d+(\\.\\d{1,${decimals}})?$`).test(v) && Number(v) <= max,
      `${label} must be a number up to ${max} with at most ${decimals} decimals`,
    )
