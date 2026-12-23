// Rehire: the employment periods, what payroll does with the time away, and the rehire/undo writes run against an
// in-memory stand-in for the database.
const path = require('path')
const E = require('../lib/employment.js')
const { computeSlip } = require('../lib/payroll-calc.js')
let fails = 0
const ok = (c, m) => { console.log(c ? '  ok  ' : '  FAIL', m); if (!c) fails++ }
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// 2030-03-01 is a Friday. Resigned Fri 8 March, back Mon 18 March, Sundays off.
const once = { joiningDate: '2029-01-10', resignedDate: null, pastEmployment: [] }
const gone = { joiningDate: '2029-01-10', resignedDate: '2030-03-08', pastEmployment: [] }
const back = { joiningDate: '2030-03-18', resignedDate: null, pastEmployment: [{ from: '2029-01-10', to: '2030-03-08' }] }

console.log('employment periods')
ok(E.employedOn(once, '2030-03-10') && !E.employedOn(once, '2029-01-09'), 'one period behaves as before: from the joining date')
ok(E.employedOn(gone, '2030-03-08') && !E.employedOn(gone, '2030-03-09'), 'and up to the resigned date')
ok(E.employedOn(back, '2030-03-08') && E.employedOn(back, '2030-03-18'), 'a rehired person has both their old and new days')
ok(!E.employedOn(back, '2030-03-09') && !E.employedOn(back, '2030-03-17'), 'and nothing for the time away')
ok(!E.employedOn(back, '2029-01-09'), 'nor before they first joined')
ok(same(E.gaps(back), [{ from: '2030-03-09', to: '2030-03-17' }]), 'the gap is the days between')
ok(same(E.gaps(gone), []) && same(E.gaps(once), []), 'no gap without a rehire')
const sundays = () => [0]
ok(E.awayWorkdays(back, '2030-03-01', '2030-03-31', sundays) === 7, `9-17 March is 7 working days with Sundays off (got ${E.awayWorkdays(back, '2030-03-01', '2030-03-31', sundays)})`)
ok(E.awayWorkdays(back, '2030-03-01', '2030-03-31', sundays, new Set(['2030-03-11'])) === 6, 'a public holiday is not counted')
ok(E.awayWorkdays(back, '2030-04-01', '2030-04-30', sundays) === 0, 'a later month has no days away')
const twice = { joiningDate: '2030-05-02', resignedDate: null, pastEmployment: [{ from: '2029-01-10', to: '2030-03-08' }, { from: '2030-03-18', to: '2030-04-30' }] }
ok(E.employedOn(twice, '2030-03-20') && !E.employedOn(twice, '2030-05-01') && E.gaps(twice).length === 2, 'rehired twice keeps all three periods')

console.log('rules')
ok(E.rehireProblem(once, '2030-03-18', '2030-03-18'), 'someone still working cannot be rehired')
ok(E.rehireProblem(gone, '2030-03-08', '2030-03-18'), 'the return date must be after the resigned date')
ok(E.rehireProblem(gone, '2030-09-01', '2030-03-18'), 'and not months ahead')
ok(E.rehireProblem(gone, '', '2030-03-18'), 'and filled in')
ok(E.rehireProblem(gone, '2030-03-18', '2030-03-18') === null, 'a good date is accepted')
ok(E.historyProblem(back, '2030-03-01') && E.historyProblem(back, '') && !E.historyProblem(back, '2030-03-19') && !E.historyProblem(once, ''), 'the joining date of a rehired person stays after their earlier period')
ok(!E.countsForBalance(back, '2030-02-10'), 'leave taken before returning does not use the fresh days')
ok(E.countsForBalance(back, '2030-03-20') && E.countsForBalance(back, '2029-06-01') && E.countsForBalance(once, '2030-01-01'), 'later leave, earlier years and everyone else count as before')

console.log('payroll')
const cfg = { workDaysPerMonth: 26, hoursPerDay: 8, exchangeRate: 4000, lateMode: 'none', brackets: [] }
const slip = computeSlip({ salary: 260, awayDays: 7, absentDays: 1, taxExempt: true, nssfExempt: true }, cfg)
ok(slip.absentDeduction === 80 && slip.finalNet === 180 && slip.awayDays === 7 && slip.absentDays === 1, `7 days away and 1 absent cost 8 days of pay (got ${slip.absentDeduction}, ${slip.finalNet})`)
ok(computeSlip({ salary: 260, taxExempt: true, nssfExempt: true }, cfg).absentDeduction === 0, 'nobody else is affected')

// ── rehire and undo ──
class UserError extends Error {}
const row = {}, log = { rotation: [], leave: [], salary: [] }
let profile, structure = { 7: { pin: '7', salary: 200, taxResident: true, dependents: 2, paymentMethod: 'bank' } }
const fresh = () => ({ pin: '7', name: 'Sok', joiningDate: '2029-01-10', resignedDate: '2030-03-08', resignReason: 'family', probationEnd: '2029-04-10', shiftId: 'day', timeIn: '07:00', timeOut: '17:00', pastEmployment: [] })
const apply = (patch) => {
  const map = { past_employment: 'pastEmployment', joining_date: 'joiningDate', resigned_date: 'resignedDate', resign_reason: 'resignReason', probation_end: 'probationEnd', shift_id: 'shiftId', time_in: 'timeIn', time_out: 'timeOut' }
  for (const [k, v] of Object.entries(patch)) profile[map[k]] = v === null && /Date|Reason|probation|shift|time/i.test(map[k]) ? '' : v
}
const from = () => {
  const f = []; let patch
  const api = {
    update(p) { patch = p; return api }, eq(k, v) { f.push([k, v]); return api }, select() { return api },
    then(res, rej) {
      const hit = f.every(([k, v]) => (k === 'pin' ? profile.pin === v : profile.resignedDate === v))
      if (hit) { apply(patch); Object.assign(row, patch) }
      return Promise.resolve({ data: hit ? [{ pin: profile.pin }] : [], error: null }).then(res, rej)
    },
  }
  return api
}
// The stand-ins below must never invent a function, so first check every call against the real modules.
{
  const real = { hr: require('../lib/hr-store'), lv: require('../lib/leave-store'), pay: require('../lib/payroll-store') }
  const src = require('fs').readFileSync(path.join(__dirname, '../lib/rehire.js'), 'utf8')
  const calls = [...new Set(src.match(/\b(hr|lv|pay)(\.[A-Za-z]+)+(?=\()/g))]
  const missing = calls.filter(c => { const [m, ...keys] = c.split('.'); return typeof keys.reduce((v, k) => v && v[k], real[m]) !== 'function' })
  console.log('real functions')
  ok(calls.length >= 10 && !missing.length, `all ${calls.length} functions the rehire code calls exist${missing.length ? ': missing ' + missing.join(', ') : ''}`)
}
const stub = (rel, exports) => { const file = require.resolve(path.join('../lib', rel)); require.cache[file] = { id: file, filename: file, loaded: true, exports } }
stub('supabase.js', { from })
stub('hr-store.js', {
  UserError, rehireReady: async () => true, extended: async () => true,
  staff: { get: async () => ({ ...profile }) },
  shifts: { get: async (id) => (id === 'night' ? { id, start: '17:00', end: '00:00' } : null) },
  assignments: { list: async () => [{ id: 'old', from: '2029-02-01', to: null }, { id: 'done', from: '2029-01-01', to: '2029-01-31' }, { id: 'later', from: '2030-04-01', to: null }], setEnd: async (id, to) => { log.rotation.push([id, to]) } },
})
stub('leave-store.js', {
  types: { list: async () => [{ id: 'al', defaultDays: 18 }, { id: 'sl', defaultDays: 7 }, { id: 'up', defaultDays: null }] },
  entitlements: { forYear: async () => ({ 7: { al: 4.5 } }), saveMany: async (year, entries) => { log.leave.push([year, entries.map(e => `${e.typeId}=${e.days}`).join()]) } },
})
stub('payroll-store.js', { structure: { list: async () => structure, saveMany: async (entries) => { log.salary.push(entries[0]) } } })

;(async () => {
  const R = require('../lib/rehire.js')
  console.log('rehire')
  profile = fresh()
  await R.rehire('7', { returnDate: '2030-03-08' }, '2030-03-18').then(() => ok(false, 'refuses a bad date'), e => ok(e instanceof UserError, 'refuses a bad date: ' + e.message))
  ok(profile.resignedDate === '2030-03-08' && !log.leave.length && !log.rotation.length, 'and changes nothing')

  const r = await R.rehire('7', { returnDate: '2030-03-18', shiftId: 'night', salary: '250', by: 'admin' }, '2030-03-18')
  ok(r.missed.length === 0 && r.from === '2030-03-18' && r.left === '2030-03-08', 'rehired')
  ok(profile.joiningDate === '2030-03-18' && !profile.resignedDate && !profile.resignReason && !profile.probationEnd, 'the current period starts on the return date')
  const h = profile.pastEmployment[0]
  ok(profile.pastEmployment.length === 1 && h.from === '2029-01-10' && h.to === '2030-03-08' && h.reason === 'family' && h.by === 'admin', 'the finished period is kept with its reason')
  ok(profile.shiftId === 'night' && profile.timeIn === '17:00', 'the chosen shift is set')
  ok(same(log.rotation, [['old', '2030-03-08']]), 'only the rotation left open from before is ended')
  ok(same(log.leave, [[2030, 'al=18,sl=7']]), 'leave starts again at the default days; types without one are left alone')
  ok(log.salary.length === 1 && log.salary[0].salary === 250 && log.salary[0].dependents === 2 && log.salary[0].paymentMethod === 'bank', 'the new salary keeps the rest of the pay setup')
  await R.rehire('7', { returnDate: '2030-03-20' }, '2030-03-20').then(() => ok(false, 'cannot rehire twice'), () => ok(true, 'cannot rehire someone who is already back'))

  console.log('undo')
  log.rotation.length = 0; log.leave.length = 0
  const u = await R.undo('7')
  ok(u.missed.length === 0 && profile.joiningDate === '2029-01-10' && profile.resignedDate === '2030-03-08' && profile.resignReason === 'family' && profile.probationEnd === '2029-04-10', 'the record is as before')
  ok(profile.pastEmployment.length === 0 && profile.shiftId === 'day' && profile.timeIn === '07:00', 'with no history and the old shift')
  ok(same(log.rotation, [['old', null]]) && same(log.leave, [[2030, 'al=4.5,sl=']]), 'rotation reopened and leave days put back (none where there were none)')
  await R.undo('7').then(() => ok(false, 'nothing left to undo'), () => ok(true, 'nothing left to undo'))

  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED')
  process.exit(fails ? 1 : 0)
})()
