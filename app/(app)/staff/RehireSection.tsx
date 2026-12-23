import { ConfirmButton } from '@/components/ConfirmButton'
import { Table, TableWrap, Td, Th } from '@/components/Table'
import { Button, Field, Input, MigrationNotice, Select } from '@/components/ui'
import { rehireStaff, undoRehireStaff } from './actions'

type Past = { from: string | null; to: string; reason: string; returned: string; by: string | null }
type Profile = { pin: string; name: string; joiningDate: string; resignedDate: string; shiftId: string; pastEmployment: Past[] }

// Shown on a resigned person's profile: bring them back under the same PIN.
export function RehireForm({ profile, ready, shifts, salary, showSalary, defaults }: {
  profile: Profile; ready: boolean; shifts: { id: string; name: string }[]; salary: number | null; showSalary: boolean
  defaults: { returnDate?: string; shiftId?: string; salary?: string }
}) {
  return (
    <section className="mb-10 max-w-[820px] rounded border border-line-strong bg-raised p-5" aria-labelledby="rehire-h">
      <h2 id="rehire-h" className="text-[15px] font-semibold">Rehire</h2>
      <p className="mb-4 mt-1 max-w-[62ch] text-[14px] text-ink-soft">
        Resigned on <span className="num">{profile.resignedDate}</span>. If they are back, rehire them here instead of adding a new person. They keep PIN <span className="num">{profile.pin}</span> and their history, the time away is not marked absent or paid, and their leave days start again. If the fingerprint device no longer has them, enrol them again under the same PIN.
      </p>
      {!ready ? <MigrationNotice file="013_rehire.sql" /> : (
        <form action={rehireStaff} className="grid items-end gap-4 sm:grid-cols-2">
          <input type="hidden" name="pin" value={profile.pin} />
          <Field label="First day back"><Input type="date" name="returnDate" min={profile.resignedDate} defaultValue={defaults.returnDate} required /></Field>
          <Field label="Shift">
            <Select name="shiftId" defaultValue={defaults.shiftId ?? profile.shiftId}>
              {!profile.shiftId && <option value="">Keep their current hours</option>}
              {shifts.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </Field>
          {showSalary && <Field label="Monthly salary (USD)" hint={salary == null ? 'No salary is set yet.' : 'Leave empty to keep the salary they had.'}><Input type="number" name="salary" min={0} step="0.01" placeholder={salary == null ? '' : String(salary)} defaultValue={defaults.salary} /></Field>}
          <div className="sm:col-span-2"><Button type="submit" variant="primary">Rehire</Button></div>
        </form>
      )}
    </section>
  )
}

// Earlier periods of someone who has been rehired, with a way back if it was done by mistake.
export function EmploymentHistory({ profile, canEdit }: { profile: Profile; canEdit: boolean }) {
  return (
    <section className="mt-12 max-w-[820px] border-t border-line pt-6" aria-labelledby="hist-h">
      <h2 id="hist-h" className="mb-3 text-[15px] font-semibold">Employment history</h2>
      <TableWrap>
        <Table wide={false}>
          <thead><tr><Th>Joined</Th><Th>Left</Th><Th>Reason for leaving</Th></tr></thead>
          <tbody>
            <tr>
              <Td className="num whitespace-nowrap">{profile.joiningDate}</Td>
              <Td className="num whitespace-nowrap">{profile.resignedDate || <span className="text-ink-soft">Still working</span>}</Td>
              <Td />
            </tr>
            {[...profile.pastEmployment].reverse().map(p => (
              <tr key={p.to}>
                <Td className="num whitespace-nowrap">{p.from || <span className="text-ink-soft">Not recorded</span>}</Td>
                <Td className="num whitespace-nowrap">{p.to}</Td>
                <Td className="text-ink-soft" >{p.reason}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </TableWrap>
      {canEdit && !profile.resignedDate && (
        <form action={undoRehireStaff} className="mt-3 flex flex-wrap items-center gap-3">
          <input type="hidden" name="pin" value={profile.pin} />
          <ConfirmButton variant="danger" message={`Undo the rehire of ${profile.name}? They will show as resigned on ${profile.pastEmployment[profile.pastEmployment.length - 1]?.to} again.`}>Undo last rehire</ConfirmButton>
          <span className="text-[13px] text-ink-soft">Only for a rehire entered by mistake. A salary changed at rehire is not changed back.</span>
        </form>
      )}
    </section>
  )
}
