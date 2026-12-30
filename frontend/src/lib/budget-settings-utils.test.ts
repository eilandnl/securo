import { describe, expect, it } from 'vitest'
import type { Budget } from '@/types'
import { parseBudgetDraft, planBudgetChange } from '@/lib/budget-settings-utils'

function budget(overrides: Partial<Budget>): Budget {
  return { id: 'b1', user_id: 'u', category_id: 'food', amount: 100, month: '2026-08-01', is_recurring: true, ...overrides }
}

const month = '2026-10-01'
const plan = (amount: number, recurring: boolean, current?: Budget) =>
  planBudgetChange({ categoryId: 'food', amount, recurring, current, month })

describe('parseBudgetDraft', () => {
  it('reads locale-formatted values and distinguishes invalid input from an empty budget', () => {
    expect(parseBudgetDraft('12,5', 'de-DE')).toBe(12.5)
    expect(parseBudgetDraft('1.200,00', 'de-DE')).toBe(1200)
    expect(parseBudgetDraft('400')).toBe(400)
    expect(parseBudgetDraft('')).toBe(0)
    expect(parseBudgetDraft('abc')).toBeNull()
    expect(parseBudgetDraft('-5')).toBeNull()
  })

  it('reads "10,25" under pt-BR as 10.25 and never "10.25" as 1025', () => {
    expect(parseBudgetDraft('10,25', 'pt-BR')).toBe(10.25)
    expect(parseBudgetDraft('10.25', 'pt-BR')).toBe(10.25)
  })

  it('refuses more than two decimals and amounts past the column', () => {
    expect(parseBudgetDraft('10,255', 'pt-BR')).toBeNull()
    expect(parseBudgetDraft('10000000000000')).toBeNull()
  })
})

describe('planBudgetChange', () => {
  it('does nothing when amount and repetition are unchanged', () => {
    expect(plan(100, true, budget({}))).toEqual([])
    expect(plan(0, true, undefined)).toEqual([])
  })

  it('starts a new recurring amount from this month on', () => {
    expect(plan(150, true, budget({}))).toEqual([{ type: 'update', id: 'b1', data: { amount: 150, effective_month: month } }])
    expect(plan(150, true, undefined)).toEqual([
      { type: 'create', data: { category_id: 'food', amount: 150, month, is_recurring: true } },
    ])
  })

  it('turns a month-only budget into a recurring one', () => {
    expect(plan(100, true, budget({ id: 'o1', month, is_recurring: false }))).toEqual([
      { type: 'delete', id: 'o1' },
      { type: 'create', data: { category_id: 'food', amount: 100, month, is_recurring: true } },
    ])
  })

  it('changes only this month when not repeating', () => {
    expect(plan(80, false, budget({}))).toEqual([
      { type: 'create', data: { category_id: 'food', amount: 80, month, is_recurring: false } },
      { type: 'update', id: 'b1', data: { amount: 0, effective_month: '2026-11-01' } },
    ])
    expect(plan(80, false, budget({ id: 'o1', month, is_recurring: false }))).toEqual([
      { type: 'update', id: 'o1', data: { amount: 80 } },
    ])
  })

  it('stops a recurring budget after this month when repetition is switched off', () => {
    expect(plan(100, false, budget({}))).toEqual([
      { type: 'create', data: { category_id: 'food', amount: 100, month, is_recurring: false } },
      { type: 'update', id: 'b1', data: { amount: 0, effective_month: '2026-11-01' } },
    ])
  })

  it('keeps this month at the new amount and stops later months when repetition is switched off', () => {
    expect(plan(80, false, budget({}))).toEqual([
      { type: 'create', data: { category_id: 'food', amount: 80, month, is_recurring: false } },
      { type: 'update', id: 'b1', data: { amount: 0, effective_month: '2026-11-01' } },
    ])
  })

  it('keeps zero tombstones when clearing one-off and recurring budgets', () => {
    expect(plan(0, true, budget({ id: 'o1', month, is_recurring: false }))).toEqual([{ type: 'update', id: 'o1', data: { amount: 0 } }])
    expect(plan(0, true, budget({ id: 'z1', amount: 0, is_recurring: false }))).toEqual([{ type: 'update', id: 'z1', data: { amount: 0 } }])
    expect(plan(0, true, budget({ month }))).toEqual([{ type: 'update', id: 'b1', data: { amount: 0, effective_month: month } }])
    expect(plan(0, true, budget({ id: 'zr', amount: 0, month }))).toEqual([{ type: 'update', id: 'zr', data: { amount: 0, effective_month: month } }])
  })

  it('keeps a cleared month-only override as a zero tombstone and removes future segments', () => {
    expect(planBudgetChange({
      categoryId: 'food', amount: 0, recurring: false,
      current: budget({ id: 'oct-oneoff', month, is_recurring: false }),
      series: [
        budget({ id: 'aug-series', month: '2026-08-01' }),
        budget({ id: 'oct-oneoff', month, is_recurring: false }),
        budget({ id: 'dec-edit', month: '2026-12-01', amount: 250 }),
      ],
      month,
    })).toEqual([
      { type: 'delete', id: 'dec-edit' },
      { type: 'update', id: 'oct-oneoff', data: { amount: 0 } },
      { type: 'update', id: 'aug-series', data: { amount: 0, effective_month: '2026-11-01' } },
    ])
  })

  it('clearing the start of a series removes later recurring edits', () => {
    expect(planBudgetChange({
      categoryId: 'food', amount: 0, recurring: true,
      current: budget({ id: 'aug-series', month: '2026-08-01' }),
      series: [
        budget({ id: 'aug-series', month: '2026-08-01' }),
        budget({ id: 'dec-edit', month: '2026-12-01', amount: 250 }),
      ],
      month: '2026-08-01',
    })).toEqual([
      { type: 'delete', id: 'dec-edit' },
      { type: 'update', id: 'aug-series', data: { amount: 0, effective_month: '2026-08-01' } },
    ])
  })

  it('keeps earlier months of a recurring budget when clearing this month', () => {
    expect(plan(0, true, budget({}))).toEqual([{ type: 'update', id: 'b1', data: { amount: 0, effective_month: month } }])
    expect(plan(0, false, budget({}))).toEqual([
      { type: 'update', id: 'b1', data: { amount: 0, effective_month: month } },
    ])
  })
})
