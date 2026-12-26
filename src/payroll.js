import { HttpError, monthRange, today } from './util.js';

const round = (n) => Math.round(n * 100) / 100;

// Simplified, illustrative rules. Not statutory tax advice.
export function computeDeductions(salary, lopDays, daysInMonth) {
  const gross = salary.basic_salary + salary.hra + salary.allowance;
  const lop = round((gross / daysInMonth) * lopDays);
  const pf = round(salary.basic_salary * 0.12);
  const professionalTax = gross > 15000 ? 200 : 0;
  const tds = gross * 12 > 1200000 ? round((gross * 12 - 1200000) * 0.1 / 12) : 0;
  const all = {
    'Provident Fund': pf,
    'Professional Tax': professionalTax,
    'Income Tax (TDS)': tds,
    'Loss of Pay': lop,
  };
  // Never deduct more than the employee earns.
  let left = gross;
  return Object.entries(all)
    .map(([type, amount]) => {
      const taken = round(Math.min(amount, left));
      left -= taken;
      return [type, taken];
    })
    .filter(([, amount]) => amount > 0);
}

export async function generatePayroll(db, month, year) {
  if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year) || year < 2000) {
    throw new HttpError(400, 'Choose a valid month and year');
  }
  const { start, end, days } = monthRange(year, month);
  if (start > today()) throw new HttpError(400, 'Payroll cannot be run for a future month');

  return db.tx(async (t) => {
    const employees = await t.all(
      "SELECT employee_id, joining_date FROM employee WHERE status = 'Active' AND joining_date <= ?",
      [end],
    );
    let created = 0;
    let existing = 0;
    let noSalary = 0;
    for (const e of employees) {
      const done = await t.get(
        'SELECT 1 AS x FROM v_payroll WHERE employee_id = ? AND pay_month = ? AND pay_year = ?',
        [e.employee_id, month, year],
      );
      if (done) { existing++; continue; }
      const salary = await t.get(
        `SELECT * FROM salary WHERE employee_id = ? AND effective_from <= ?
           AND (effective_to IS NULL OR effective_to >= ?)
         ORDER BY effective_from DESC LIMIT 1`,
        [e.employee_id, end, start],
      );
      if (!salary) { noSalary++; continue; }

      const { lop } = await t.get(
        `SELECT COALESCE(SUM(CASE status WHEN 'Absent' THEN 1 WHEN 'Half Day' THEN 0.5 ELSE 0 END), 0) AS lop
           FROM attendance WHERE employee_id = ? AND attendance_date BETWEEN ? AND ?`,
        [e.employee_id, start, end],
      );
      // Days before joining are unpaid.
      const beforeJoining = e.joining_date > start ? Number(e.joining_date.slice(8)) - 1 : 0;
      const { id } = await t.run(
        'INSERT INTO payroll (salary_id, pay_month, pay_year) VALUES (?, ?, ?)',
        [salary.salary_id, month, year],
      );
      for (const [type, amount] of computeDeductions(salary, lop + beforeJoining, days)) {
        await t.run(
          'INSERT INTO payroll_deduction (payroll_id, deduction_type, amount) VALUES (?, ?, ?)',
          [id, type, amount],
        );
      }
      created++;
    }
    return { created, existing, noSalary };
  });
}
