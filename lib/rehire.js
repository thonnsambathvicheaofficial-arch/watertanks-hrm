// Bringing a resigned person back (and undoing it). Same PIN and record; leave starts fresh.
// Needs migration 013 (employees.past_employment). The rules live in lib/employment.js.
const sb = require('./supabase')
const hr = require('./hr-store')
const lv = require('./leave-store')
const pay = require('./payroll-store')
const E = require('./employment')

const { UserError } = hr
const fail = (m) => { throw new UserError(m) }
const todayPP = () => new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10)

// This year-of-return's entitlement becomes each leave type's default. What was there is returned, so
// an undo can put it back. Types without default days are left alone.
async function freshLeave(pin, year) {
  const [types, have] = await Promise.all([lv.types.list({ activeOnly: true }), lv.entitlements.forYear(year)])
  const before = {}, entries = []
  for (const t of types) {
    if (t.defaultDays == null) continue
    before[t.id] = have[pin] && have[pin][t.id] != null ? have[pin][t.id] : null
    entries.push({ pin, typeId: t.id, days: t.defaultDays })
  }
  return { year, before, entries }
}

const api = {
  // input: { returnDate, shiftId?, salary?, by? }. salary is only passed by a caller allowed to set pay.
  rehire: async (pin, { returnDate, shiftId, salary, by } = {}, today = todayPP()) => {
    pin = String(pin || '').trim()
    if (!(await hr.rehireReady())) fail('Rehire is not switched on yet. Ask the administrator to run migration 013.')
    const me = await hr.staff.get(pin)
    const why = E.rehireProblem(me, returnDate, today)
    if (why) fail(why)
    let shift = null
    if (shiftId && shiftId !== me.shiftId) { shift = await hr.shifts.get(shiftId); if (!shift) fail('That shift no longer exists.') }
    const pay$ = salary === undefined || salary === null || String(salary).trim() === '' ? null : Number(salary)
    if (pay$ !== null && !(Number.isFinite(pay$) && pay$ >= 0)) fail('Salary must be a number of zero or more.')

    // Rotation left open from the old period would override the shift they return on.
    const rotations = (await hr.assignments.list({ pin })).filter(a => a.from <= me.resignedDate && (!a.to || a.to > me.resignedDate))
    const leave = await freshLeave(pin, Number(returnDate.slice(0, 4)))
    const entry = {
      from: me.joiningDate || null, to: me.resignedDate, reason: me.resignReason || '', returned: returnDate, by: by || null, at: new Date().toISOString(),
      probationEnd: me.probationEnd || null,
      shift: shift ? { shiftId: me.shiftId || null, timeIn: me.timeIn || null, timeOut: me.timeOut || null } : null,
      rotations: rotations.map(a => ({ id: a.id, to: a.to || null })),
      leave: { year: leave.year, before: leave.before },
    }
    const row = { past_employment: [...me.pastEmployment, entry], joining_date: returnDate, resigned_date: null }
    if (await hr.extended()) { row.resign_reason = null; row.probation_end = null }
    if (shift) { row.shift_id = shift.id; row.time_in = shift.start; row.time_out = shift.end }
    // Only if they are still resigned on that date: a double click or a second HR user cannot rehire twice.
    const { data, error } = await sb.from('employees').update(row).eq('pin', pin).eq('resigned_date', me.resignedDate).select('pin')
    if (error) throw new Error(error.message)
    if (!data || !data.length) fail('This record changed while you were saving. Reload the page and check it.')

    // The person is rehired from here on; a later step that fails is reported, not thrown away.
    const missed = []
    try { for (const a of rotations) await hr.assignments.setEnd(a.id, me.resignedDate) } catch (e) { missed.push('the old rotation was not ended') }
    try { if (leave.entries.length) await lv.entitlements.saveMany(leave.year, leave.entries) } catch (e) { missed.push(`leave days for ${leave.year} were not reset`) }
    if (pay$ !== null) {
      try {
        const cur = (await pay.structure.list())[pin] || {}
        await pay.structure.saveMany([{ ...cur, pin, salary: pay$ }], by)
      } catch (e) { missed.push('the salary was not saved') }
    }
    return { name: me.name, from: returnDate, left: entry.to, missed }
  },

  // Puts the record back as it was before the last rehire. Salary is not changed.
  undo: async (pin) => {
    pin = String(pin || '').trim()
    if (!(await hr.rehireReady())) fail('Rehire is not switched on yet.')
    const me = await hr.staff.get(pin)
    if (!me) fail('That staff member no longer exists.')
    const entry = me.pastEmployment[me.pastEmployment.length - 1]
    if (!entry) fail('There is no rehire to undo.')
    if (me.resignedDate) fail('They have resigned again since that rehire, so it can no longer be undone.')
    const row = { past_employment: me.pastEmployment.slice(0, -1), joining_date: entry.from, resigned_date: entry.to }
    if (await hr.extended()) { row.resign_reason = entry.reason || null; row.probation_end = entry.probationEnd || null }
    if (entry.shift) { row.shift_id = entry.shift.shiftId; row.time_in = entry.shift.timeIn; row.time_out = entry.shift.timeOut }
    const { error } = await sb.from('employees').update(row).eq('pin', pin)
    if (error) throw new Error(error.message)
    const missed = []
    try { for (const r of entry.rotations || []) await hr.assignments.setEnd(r.id, r.to) } catch (e) { missed.push('the rotation was not restored') }
    try {
      const entries = Object.entries((entry.leave && entry.leave.before) || {}).map(([typeId, days]) => ({ pin, typeId, days: days == null ? '' : days }))
      if (entries.length) await lv.entitlements.saveMany(entry.leave.year, entries)
    } catch (e) { missed.push('the leave days were not restored') }
    return { name: me.name, left: entry.to, missed }
  },
}

module.exports = api
