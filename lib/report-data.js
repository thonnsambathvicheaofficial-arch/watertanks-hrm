// Report data assembly shared by the Next.js pages. Same logic the legacy
// Express server uses in reportData(): fetch a +-1 day margin so shifts that
// cross midnight pair correctly, canonicalise PINs (device remap, then aliases),
// then roll up. Kept in lib/ so every screen and export reads one path.
const store = require('./store')
const { dailyRows, summaryRows, aliasToPrimary, TRIP_LOOKBACK_DAYS } = require('./attendance')
const { applyPinRemaps } = require('./pinremap')
const hr = require('./hr-store')
const leave = require('./leave-store')
const { matchesDepartment, matchesGroup } = require('./staff-filter')
const { normalizeRange } = require('./validate')
const { employedOn } = require('./employment')

const pad = n => String(n).padStart(2, '0')
const fmt = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const todayStr = () => fmt(new Date())
const monthStartStr = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-01` }
const shiftDate = (s, delta) => { const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + delta); return fmt(d) }

function canonPunches(punches, employees) {
  punches = applyPinRemaps(punches)
  const a = aliasToPrimary(employees)
  return Object.keys(a).length ? punches.map(p => (a[p.pin] ? { ...p, pin: a[p.pin] } : p)) : punches
}

async function reportData(q = {}) {
  // A missing or invalid date means the default; a range longer than ~13 months is cut short (and says so in `note`).
  const { from, to, note } = normalizeRange(q.from, q.to, { from: monthStartStr(), to: todayStr() })
  // Rotation plans and per-shift grace ride along on each employee (no-op until the migration is run).
  // Every read below is independent of the others, so they run together: two rounds of waiting on
  // the database instead of nine. (Each round trip is slow from here, so this is most of the page time.)
  const [rawEmployees, rawPunches, settings, rangeOverrides] = await Promise.all([
    store.employees.get(),
    // Back far enough for a driver's multi-day trip (its IN can be up to 3 days before its OUT); +1 day after for night shifts.
    store.punches.query({ deviceId: q.deviceId, from: shiftDate(from, -TRIP_LOOKBACK_DAYS), to: shiftDate(to, 1) }),
    store.settings.get(),
    q.skipOverrides ? [] : store.overrides.query({ from, to }),
  ])
  // Rotation plans and holidays/leave both need the staff list; they read different tables.
  const [allEmployees, extraAll] = await Promise.all([hr.decorate(rawEmployees), leave.extraFor(from, to, rawEmployees)])
  const extra = q.skipLeave ? { ...extraAll, leaves: null } : extraAll   // skipLeave: the days as the scans alone show them (no approved leave)
  let punches = canonPunches(rawPunches, allEmployees)
  // Narrow to a group (office / worker) and/or a department. Both may be given; a person must match every one given.
  const group = q.group || null
  const dept = q.departmentId || q.department || null
  const allowed = (group || dept)
    ? new Set(Object.keys(allEmployees).filter(p => matchesGroup(group, allEmployees[p].group) && matchesDepartment(dept, allEmployees[p].departmentId)))
    : null
  const pin = q.pin ? (aliasToPrimary(allEmployees)[String(q.pin)] || String(q.pin)) : null
  if (allowed) punches = punches.filter(p => allowed.has(p.pin))
  if (pin) punches = punches.filter(p => p.pin === pin)
  let employees = allEmployees
  if (pin) employees = Object.fromEntries(Object.entries(employees).filter(([k]) => k === pin))
  if (allowed) employees = Object.fromEntries(Object.entries(employees).filter(([k]) => allowed.has(k)))
  const overrides = pin ? rangeOverrides.filter(o => o.pin === pin) : rangeOverrides
  let daily = dailyRows(punches, employees, settings, overrides, from, to, extra)
  // Employment window: no rows before the joining date or after the resigned date.
  // A rehired person has earlier periods too (lib/employment.js); the time between them has no rows.
  daily = daily.filter(r => employedOn(allEmployees[r.pin], r.date))
  const scoped = punches.filter(p => { const d = p.time.slice(0, 10); return d >= from && d <= to })
  // `around` = the scans of the +-1 day margin too (only the roster day page reads it, to list a night shift's scans across midnight).
  return { from, to, note, punches: scoped, around: q.withAround ? punches : undefined, daily, summary: summaryRows(daily), employees: allEmployees, names: Object.fromEntries(Object.entries(allEmployees).map(([k, e]) => [k, e.name || ''])) }
}

const defaultRange = () => ({ from: monthStartStr(), to: todayStr() })

module.exports = { reportData, canonPunches, todayStr, monthStartStr, shiftDate, fmt, defaultRange }
