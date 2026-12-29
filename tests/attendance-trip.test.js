// A driver's multi-day delivery trip: IN at dawn, OUT when back, up to MAX_TRIP_HOURS (72 h) later.
// Regression: Chay Cheng (PIN 428, 07:00-17:00, Monday off) left Sat 21 Nov 2026 04:41 and came back Mon 23 Nov 13:51 (57 h).
// With a 48 h cap the 13:51 return stood alone and was read as a LATE IN on his day off.
const { dailyRows } = require('../lib/attendance.js')
const { dayScans } = require('../lib/day-scans.js')
let fails = 0
const ok = (c, m) => { console.log(c ? '  ok  ' : '  FAIL', m); if (!c) fails++ }
const settings = { workStart: '08:00', workEnd: '17:30', graceMinutes: 5 }
const emps = { 1: { name: 'Driver', group: 'worker', timeIn: '07:00', timeOut: '17:00', offDays: [1], aliases: [] } }   // Monday off
const get = (rows, date) => rows.find(r => r.date === date)
let n = 0
const P = t => ({ id: 'p' + ++n, pin: '1', time: t, deviceId: 'd' })

// 2030-11-23 is a Saturday, 2030-11-25 a Monday (his day off)
const trip = [P('2030-11-23 04:41:12'), P('2030-11-25 13:51:30')]
const rows = dailyRows(trip, emps, settings, [], '2030-11-22', '2030-11-26')
const sat = get(rows, '2030-11-23'), sun = get(rows, '2030-11-24'), mon = get(rows, '2030-11-25')
ok(mon.status !== 'late' && mon.in === null && mon.out === '13:51', `Mon 13:51 is the trip's OUT, not a late IN (got ${mon.status} in ${mon.in} out ${mon.out})`)
ok(mon.status === 'present', 'the return day reads present (he scanned out)')
ok(sat.status === 'present' && sat.in === '04:41' && !sat.out && sat.missingOut === true, 'Sat shows the departure IN, OUT on a later day')
ok(sat.punches === 1 && sat.allPunches.join() === '04:41', `Sat counts only its own scan (got ${sat.punches}: ${sat.allPunches})`)
ok(sun.status === 'absent', 'the day in between is untouched by the trip (no scans; HR corrects it)')
const satPage = dayScans(trip, rows, '2030-11-23'), monPage = dayScans(trip, rows, '2030-11-25')
ok(satPage.mine.map(p => p.time.slice(11, 16)).join() === '04:41', 'the day page of Sat lists only the departure scan')
ok(monPage.mine.map(p => p.time.slice(11, 16)).join() === '13:51', 'the day page of Mon lists the return scan')

// the Telegram message and the Live page take in/out from these same rows: the return is announced as a punch OUT
const { engineDirection } = require('../lib/notify.js')
const { TRIP_LOOKBACK_DAYS } = require('../lib/attendance.js')
const rowMap = new Map(rows.map(r => [r.pin + '|' + r.date, r]))
ok(engineDirection('1', '2030-11-25 13:51:30', rowMap) === 'out', 'the notifier labels the Mon 13:51 return Punch out')
ok(engineDirection('1', '2030-11-23 04:41:12', rowMap) === 'in', 'and the Sat 04:41 departure Punch in')
// a report of the return day alone reads scans back TRIP_LOOKBACK_DAYS days (report-data.js), which still holds the departure
ok(TRIP_LOOKBACK_DAYS >= 3, `lookback covers a 72 h trip (got ${TRIP_LOOKBACK_DAYS} days)`)
const back = (d, n) => { const x = new Date(d + 'T00:00:00'); x.setDate(x.getDate() - n); const p = v => String(v).padStart(2, '0'); return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}` }
const fetched = (from, days) => trip.filter(p => p.time.slice(0, 10) >= back(from, days))
const oneDay = dailyRows(fetched('2030-11-25', TRIP_LOOKBACK_DAYS), emps, settings, [], '2030-11-25', '2030-11-25')
ok(oneDay[0].in === null && oneDay[0].out === '13:51', `a report of Mon alone (scans from ${TRIP_LOOKBACK_DAYS} days back) still reads 13:51 as the OUT`)
const oldWay = dailyRows(fetched('2030-11-25', 1), emps, settings, [], '2030-11-25', '2030-11-25')
ok(oldWay[0].in === '13:51', 'with the old 1-day lookback the same report read it as an IN (the bug the lookback fixes)')

// a 2-day trip (within the old 48 h cap) behaves the same as before apart from the departure-day punch count
const two = dailyRows([P('2030-11-20 04:40:00'), P('2030-11-21 16:50:00')], emps, settings, [], '2030-11-19', '2030-11-22')
ok(get(two, '2030-11-21').in === null && get(two, '2030-11-21').out === '16:50' && get(two, '2030-11-20').in === '04:40', 'a 36 h trip: IN on the first day, OUT on the return day')
ok(get(two, '2030-11-20').punches === 1, 'and the departure day counts 1 punch, not 2')

// beyond 72 h nothing is paired: a return 4 days later is its own scan
const long = dailyRows([P('2030-11-20 04:40:00'), P('2030-11-24 13:51:00')], emps, settings, [], '2030-11-19', '2030-11-25')
ok(get(long, '2030-11-24').in === '13:51', 'a scan 105 h later is not paired with the old IN')

// a forgotten OUT followed by the next morning's IN is never merged into a trip
const forgot = dailyRows([P('2030-11-20 06:58:00'), P('2030-11-21 06:55:00'), P('2030-11-21 17:02:00')], emps, settings, [], '2030-11-19', '2030-11-22')
ok(get(forgot, '2030-11-20').in === '06:58' && !get(forgot, '2030-11-20').out, 'forgot to scan out: day 1 keeps its IN with no OUT')
ok(get(forgot, '2030-11-21').in === '06:55' && get(forgot, '2030-11-21').out === '17:02', 'and day 2 is its own normal shift')

// A day driver who leaves ~04:30 and gets back 21:30-23:00 the SAME day (17-18 h): the OUT is his, not a lone late IN.
// Regression: Neb Vanna (PIN 297, 07:00-17:00) 16 Dec 2026, scans 04:33 and 21:48 read as IN, no OUT, 0 h, 883 min late.
const late = dailyRows([P('2030-12-04 04:33:45'), P('2030-12-04 21:48:13')], emps, settings, [], '2030-12-03', '2030-12-05')
const lateDay = get(late, '2030-12-04')
ok(lateDay.in === '04:33' && lateDay.out === '21:48' && lateDay.hours > 17, `04:33 -> 21:48 same day pairs as IN/OUT (got in ${lateDay.in} out ${lateDay.out} hrs ${lateDay.hours})`)
ok(lateDay.status === 'present' && !lateDay.minutesLate, `and he is not marked late (got ${lateDay.status}, ${lateDay.minutesLate} min)`)
const latest = dailyRows([P('2030-12-04 04:30:00'), P('2030-12-04 22:59:00')], emps, settings, [], '2030-12-03', '2030-12-05')
ok(get(latest, '2030-12-04').out === '22:59', 'a 22:59 return (5 h 59 min after the end) still pairs')
// The same late return on a LATER date, after an early departure, closes the trip: OUT on the return day, not a late IN.
// Regression: Sean Thea (PIN 159) and Sean Tong Heang (PIN 215) left 24 Dec 2026 04:44, back 25 Dec 22:07, shown as IN 22:07.
const overnight = dailyRows([P('2030-12-04 04:44:34'), P('2030-12-05 22:07:46')], emps, settings, [], '2030-12-03', '2030-12-06')
const gone = get(overnight, '2030-12-04'), home = get(overnight, '2030-12-05')
ok(gone.in === '04:44' && !gone.out, `departure day keeps IN only (got in ${gone.in} out ${gone.out})`)
ok(home.in === null && home.out === '22:07' && home.status === 'present' && !home.minutesLate, `next-day 22:07 return is the OUT (got ${home.status} in ${home.in} out ${home.out})`)
// limits: after a NORMAL arrival, a later-date evening scan is not taken as the return; and the window is 7 h after the end
const stray = dailyRows([P('2030-12-04 06:55:00'), P('2030-12-05 22:07:00')], emps, settings, [], '2030-12-03', '2030-12-06')
ok(get(stray, '2030-12-05').in === '22:07', 'after a normal 06:55 arrival, a next-day 22:07 scan still stands alone (existing 4 h rule)')
const pastMidnight = dailyRows([P('2030-12-04 04:33:45'), P('2030-12-05 00:20:00')], emps, settings, [], '2030-12-03', '2030-12-06')
ok(!get(pastMidnight, '2030-12-04').out, 'a 00:20 scan after midnight is on the next date, so it is not the same-day return')

console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED')
process.exit(fails ? 1 : 0)
