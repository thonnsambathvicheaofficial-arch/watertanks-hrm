// Employment periods: who was employed when. Pure (no database, no clock), so it can be tested.
//
// A person has one CURRENT period (joiningDate .. resignedDate, either may be empty) and, once rehired,
// a list of finished ones in pastEmployment: [{ from, to, ... }] oldest first. With no past periods every
// answer here is exactly the old single joining/resigned window.
const YMD = /^\d{4}-\d{2}-\d{2}$/

const addDays = (date, n) => { const d = new Date(date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const weekday = (date) => new Date(date + 'T00:00:00Z').getUTCDay()
const past = (emp) => (emp && Array.isArray(emp.pastEmployment) ? emp.pastEmployment : [])
const rehired = (emp) => past(emp).length > 0

const within = (date, from, to) => (!from || date >= from) && (!to || date <= to)
const employedOn = (emp, date) => !emp || within(date, emp.joiningDate, emp.resignedDate) || past(emp).some(p => within(date, p.from, p.to))

// The stretches between one period ending and the next starting: [{ from, to }] (both days away).
function gaps(emp) {
  const periods = [...past(emp), ...(rehired(emp) ? [{ from: emp.joiningDate }] : [])]
  const out = []
  for (let i = 1; i < periods.length; i++) {
    const from = addDays(periods[i - 1].to, 1), to = addDays(periods[i].from, -1)
    if (from <= to) out.push({ from, to })
  }
  return out
}

// Scheduled working days inside [from, to] on which the person had left and not yet come back.
// offDaysOn(date) gives the weekly days off in force then; public holidays are not working days.
function awayWorkdays(emp, from, to, offDaysOn, holidays = new Set()) {
  let n = 0
  for (const g of gaps(emp)) {
    for (let d = g.from > from ? g.from : from; d <= g.to && d <= to; d = addDays(d, 1)) {
      if (!holidays.has(d) && !offDaysOn(d).includes(weekday(d))) n++
    }
  }
  return n
}

// Leave taken before the return date does not count against the fresh entitlement of the year they
// came back. Earlier years still show what was really used then.
const countsForBalance = (emp, leaveFrom) => !rehired(emp) || !emp.joiningDate || leaveFrom >= emp.joiningDate || leaveFrom.slice(0, 4) !== emp.joiningDate.slice(0, 4)

// How far ahead a return date may be entered (HR often records it a little before the first day).
const MAX_DAYS_AHEAD = 60
// Why a return date cannot be used, or null.
function rehireProblem(emp, returnDate, today) {
  if (!emp) return 'That staff member no longer exists.'
  if (!emp.resignedDate) return 'This person has not resigned, so there is nothing to rehire.'
  if (!YMD.test(returnDate || '') || Number.isNaN(Date.parse(returnDate))) return 'Choose the date they come back to work.'
  if (returnDate <= emp.resignedDate) return `The return date must be after the resigned date (${emp.resignedDate}).`
  if (returnDate > addDays(today, MAX_DAYS_AHEAD)) return `The return date is more than ${MAX_DAYS_AHEAD} days ahead.`
  return null
}

// Keeps an edited profile consistent with the history: the current period must start after the last one ended.
function historyProblem(emp, joiningDate) {
  const last = past(emp)[past(emp).length - 1]
  if (!last) return null
  if (!joiningDate) return 'This person was rehired, so the joining date (their return date) cannot be empty.'
  if (joiningDate <= last.to) return `The joining date must be after ${last.to}, when their earlier employment ended.`
  return null
}

module.exports = { MAX_DAYS_AHEAD, addDays, past, rehired, employedOn, gaps, awayWorkdays, countsForBalance, rehireProblem, historyProblem }
