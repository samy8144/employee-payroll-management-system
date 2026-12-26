import { HttpError, hashPassword, verifyPassword, today, nowTime, monthRange, dayBefore } from './util.js';
import { generatePayroll } from './payroll.js';

export const DEFAULT_PASSWORD = 'Welcome@123';

// ---------- input validation ----------
function text(body, key, { required = true, max = 120 } = {}) {
  const value = String(body[key] ?? '').trim();
  if (!value && required) throw new HttpError(400, `${key.replaceAll('_', ' ')} is required`);
  if (value.length > max) throw new HttpError(400, `${key.replaceAll('_', ' ')} is too long`);
  return value || null;
}
function date(body, key, opts) {
  const value = text(body, key, opts);
  if (value !== null) {
    const parsed = new Date(`${value}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(+parsed) || parsed.toISOString().slice(0, 10) !== value) {
      throw new HttpError(400, `${key.replaceAll('_', ' ')} must be a valid date`);
    }
  }
  return value;
}
function number(body, key, { min = 0 } = {}) {
  const raw = body[key];
  const value = Number(raw);
  if (raw === '' || raw == null || !Number.isFinite(value) || value < min) {
    throw new HttpError(400, `${key.replaceAll('_', ' ')} must be a number of at least ${min}`);
  }
  return value;
}
const isAdmin = (user) => user.role === 'admin';
function selfOrAdmin(user, employeeId) {
  if (!isAdmin(user) && user.employee_id !== employeeId) throw new HttpError(403, 'Not allowed');
}
function monthParams(query) {
  const month = Number(query.get('month') || today().slice(5, 7));
  const year = Number(query.get('year') || today().slice(0, 4));
  if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year)) {
    throw new HttpError(400, 'Invalid month');
  }
  return { month, year, ...monthRange(year, month) };
}

// ---------- employees ----------
async function readEmployee(db, body, id) {
  const e = {
    first_name: text(body, 'first_name', { max: 50 }),
    last_name: text(body, 'last_name', { max: 50 }),
    dob: date(body, 'dob'),
    gender: text(body, 'gender', { max: 10 }),
    email: text(body, 'email').toLowerCase(),
    street: text(body, 'street', { required: false }),
    city: text(body, 'city', { required: false, max: 60 }),
    state: text(body, 'state', { required: false, max: 60 }),
    pin_code: text(body, 'pin_code', { required: false, max: 10 }),
    joining_date: date(body, 'joining_date'),
    designation: text(body, 'designation', { max: 80 }),
    department_id: number(body, 'department_id', { min: 1 }),
    manager_id: body.manager_id ? number(body, 'manager_id', { min: 1 }) : null,
    status: body.status === 'Inactive' ? 'Inactive' : 'Active',
  };
  if (!/^\S+@\S+\.\S+$/.test(e.email)) throw new HttpError(400, 'Enter a valid email');
  if (e.dob >= e.joining_date) throw new HttpError(400, 'Date of birth must be before joining date');

  // A supervisor chain must never loop back to the employee being edited.
  for (let next = e.manager_id, hops = 0; next; hops++) {
    if (next === id || hops > 1000) throw new HttpError(400, 'That manager reports to this employee');
    next = (await db.get('SELECT manager_id FROM employee WHERE employee_id = ?', [next]))?.manager_id;
  }
  const phones = [...new Set(String(body.phones ?? '').split(',').map((p) => p.trim()).filter(Boolean))];
  if (phones.some((p) => !/^\+?[\d\s-]{7,20}$/.test(p))) throw new HttpError(400, 'Invalid phone number');
  return { e, phones };
}

async function savePhones(t, id, phones) {
  await t.run('DELETE FROM employee_phone WHERE employee_id = ?', [id]);
  for (const p of phones) await t.run('INSERT INTO employee_phone (employee_id, phone_number) VALUES (?, ?)', [id, p]);
}

// ---------- departments and projects ----------
const readDepartment = (body) => [
  text(body, 'department_name', { max: 80 }),
  text(body, 'location', { max: 80 }),
];

function readProject(body) {
  const start = date(body, 'start_date');
  const end = date(body, 'end_date', { required: false });
  if (end && end < start) throw new HttpError(400, 'End date is before start date');
  return [text(body, 'project_name', { max: 100 }), start, end, number(body, 'budget'), number(body, 'department_id', { min: 1 })];
}

// ---------- payslips ----------
const PAYROLL_LIST = `
  SELECT p.*, e.first_name, e.last_name, e.designation, d.department_name
  FROM v_payroll p
  JOIN employee e ON e.employee_id = p.employee_id
  JOIN department d ON d.department_id = e.department_id`;

// ---------- route table: [method, path, access, handler] ----------
export const routes = [
  ['POST', '/api/login', 'public', async ({ db, body, startSession }) => {
    const row = await db.get(
      `SELECT u.*, e.status FROM user_account u JOIN employee e ON e.employee_id = u.employee_id WHERE e.email = ?`,
      [String(body.email ?? '').trim().toLowerCase()],
    );
    if (!row || row.status !== 'Active' || !verifyPassword(String(body.password ?? ''), row.password_hash)) {
      throw new HttpError(401, 'Wrong email or password');
    }
    startSession(row.employee_id);
    return { ok: true };
  }],
  ['POST', '/api/logout', 'any', async ({ endSession }) => { endSession(); return { ok: true }; }],
  ['GET', '/api/me', 'any', async ({ user }) => user],
  ['POST', '/api/password', 'any', async ({ db, user, body }) => {
    const row = await db.get('SELECT password_hash FROM user_account WHERE employee_id = ?', [user.employee_id]);
    if (!verifyPassword(String(body.current ?? ''), row.password_hash)) throw new HttpError(400, 'Current password is wrong');
    if (String(body.next ?? '').length < 8) throw new HttpError(400, 'New password needs at least 8 characters');
    await db.run('UPDATE user_account SET password_hash = ? WHERE employee_id = ?', [hashPassword(body.next), user.employee_id]);
    return { ok: true };
  }],

  ['GET', '/api/dashboard', 'any', async ({ db, user }) => {
    const day = today();
    const mine = await db.get('SELECT * FROM v_attendance WHERE employee_id = ? AND attendance_date = ?', [user.employee_id, day]);
    const birthdays = (await db.all("SELECT first_name, last_name, dob FROM employee WHERE status = 'Active'"))
      .filter((e) => e.dob.slice(5, 7) === day.slice(5, 7))
      .map((e) => ({ name: `${e.first_name} ${e.last_name}`, day: e.dob.slice(5) }))
      .sort((a, b) => a.day.localeCompare(b.day));
    const out = { today: day, attendance: mine ?? null, birthdays };
    if (!isAdmin(user)) {
      out.payslip = (await db.get(
        'SELECT * FROM v_payroll WHERE employee_id = ? ORDER BY pay_year DESC, pay_month DESC LIMIT 1',
        [user.employee_id],
      )) ?? null;
      return out;
    }
    out.counts = await db.get(
      `SELECT (SELECT COUNT(*) FROM employee WHERE status = 'Active') AS employees,
              (SELECT COUNT(*) FROM department) AS departments,
              (SELECT COUNT(*) FROM project WHERE end_date IS NULL OR end_date >= ?) AS projects,
              (SELECT COUNT(*) FROM attendance WHERE attendance_date = ? AND status IN ('Present','Half Day')) AS present`,
      [day, day],
    );
    out.headcount = await db.all(
      `SELECT d.department_name AS label, COUNT(e.employee_id) AS value
         FROM department d LEFT JOIN employee e ON e.department_id = d.department_id AND e.status = 'Active'
        GROUP BY d.department_id, d.department_name ORDER BY value DESC, label`,
    );
    out.payrollTrend = (await db.all(
      `SELECT pay_year, pay_month, SUM(net_salary) AS value FROM v_payroll
        GROUP BY pay_year, pay_month ORDER BY pay_year DESC, pay_month DESC LIMIT 6`,
    )).reverse();
    return out;
  }],

  ['GET', '/api/employees', 'any', async ({ db, user }) => {
    const rows = await db.all('SELECT * FROM v_employee ORDER BY first_name, last_name');
    if (isAdmin(user)) return rows;
    // Colleagues only see directory fields, never personal data.
    return rows.filter((r) => r.status === 'Active').map((r) => ({
      employee_id: r.employee_id, first_name: r.first_name, last_name: r.last_name, email: r.email,
      designation: r.designation, department_id: r.department_id, department_name: r.department_name,
      manager_id: r.manager_id, manager_name: r.manager_name, status: r.status,
    }));
  }],
  ['GET', '/api/employees/:id', 'any', async ({ db, user, params: { id } }) => {
    selfOrAdmin(user, id);
    const employee = await db.get('SELECT * FROM v_employee WHERE employee_id = ?', [id]);
    if (!employee) throw new HttpError(404, 'Employee not found');
    return {
      ...employee,
      phones: (await db.all('SELECT phone_number FROM employee_phone WHERE employee_id = ?', [id])).map((p) => p.phone_number),
      salaries: await db.all('SELECT * FROM salary WHERE employee_id = ? ORDER BY effective_from DESC', [id]),
      projects: await db.all(
        'SELECT p.project_id, p.project_name FROM works_on w JOIN project p ON p.project_id = w.project_id WHERE w.employee_id = ?', [id]),
      reports: await db.all(
        "SELECT employee_id, first_name, last_name, designation FROM employee WHERE manager_id = ? AND status = 'Active'", [id]),
    };
  }],
  ['POST', '/api/employees', 'admin', async ({ db, body }) => {
    const { e, phones } = await readEmployee(db, body);
    const cols = Object.keys(e);
    return db.tx(async (t) => {
      const { id } = await t.run(
        `INSERT INTO employee (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, Object.values(e));
      await savePhones(t, id, phones);
      await t.run("INSERT INTO user_account (employee_id, password_hash, role) VALUES (?, ?, 'employee')",
        [id, hashPassword(DEFAULT_PASSWORD)]);
      return { employee_id: id };
    });
  }],
  ['PUT', '/api/employees/:id', 'admin', async ({ db, body, user, params: { id } }) => {
    if (!(await db.get('SELECT 1 AS x FROM employee WHERE employee_id = ?', [id]))) throw new HttpError(404, 'Employee not found');
    const { e, phones } = await readEmployee(db, body, id);
    if (id === user.employee_id && e.status === 'Inactive') throw new HttpError(400, 'You cannot deactivate yourself');
    await db.tx(async (t) => {
      await t.run(`UPDATE employee SET ${Object.keys(e).map((c) => `${c} = ?`).join(', ')} WHERE employee_id = ?`,
        [...Object.values(e), id]);
      await savePhones(t, id, phones);
    });
    return { employee_id: id };
  }],
  ['POST', '/api/employees/:id/salary', 'admin', async ({ db, body, params: { id } }) => {
    const basic = number(body, 'basic_salary', { min: 1 });
    const hra = number(body, 'hra');
    const allowance = number(body, 'allowance');
    const from = date(body, 'effective_from');
    await db.tx(async (t) => {
      const latest = await t.get('SELECT * FROM salary WHERE employee_id = ? ORDER BY effective_from DESC LIMIT 1', [id]);
      if (latest && from <= latest.effective_from) {
        throw new HttpError(400, `A revision must start after ${latest.effective_from}`);
      }
      if (latest) await t.run('UPDATE salary SET effective_to = ? WHERE salary_id = ?', [dayBefore(from), latest.salary_id]);
      await t.run('INSERT INTO salary (employee_id, basic_salary, hra, allowance, effective_from) VALUES (?, ?, ?, ?, ?)',
        [id, basic, hra, allowance, from]);
    });
    return { ok: true };
  }],

  ['GET', '/api/departments', 'any', async ({ db }) => db.all(
    `SELECT d.*, COUNT(e.employee_id) AS headcount
       FROM department d LEFT JOIN employee e ON e.department_id = d.department_id AND e.status = 'Active'
      GROUP BY d.department_id, d.department_name, d.location ORDER BY d.department_name`)],
  ['POST', '/api/departments', 'admin', async ({ db, body }) => {
    await db.run('INSERT INTO department (department_name, location) VALUES (?, ?)', readDepartment(body));
    return { ok: true };
  }],
  ['PUT', '/api/departments/:id', 'admin', async ({ db, body, params: { id } }) => {
    const { changes } = await db.run('UPDATE department SET department_name = ?, location = ? WHERE department_id = ?',
      [...readDepartment(body), id]);
    if (!changes) throw new HttpError(404, 'Department not found');
    return { ok: true };
  }],

  ['GET', '/api/projects', 'any', async ({ db, user }) => {
    const projects = await db.all(
      `SELECT p.*, d.department_name FROM project p JOIN department d ON d.department_id = p.department_id ORDER BY p.start_date DESC`);
    const members = await db.all(
      `SELECT w.project_id, e.employee_id, e.first_name, e.last_name FROM works_on w
         JOIN employee e ON e.employee_id = w.employee_id ORDER BY e.first_name`);
    return projects.map((p) => {
      const out = { ...p, members: members.filter((m) => m.project_id === p.project_id) };
      if (!isAdmin(user)) delete out.budget;
      return out;
    });
  }],
  ['POST', '/api/projects', 'admin', async ({ db, body }) => {
    await db.run('INSERT INTO project (project_name, start_date, end_date, budget, department_id) VALUES (?, ?, ?, ?, ?)',
      readProject(body));
    return { ok: true };
  }],
  ['PUT', '/api/projects/:id', 'admin', async ({ db, body, params: { id } }) => {
    const { changes } = await db.run(
      'UPDATE project SET project_name = ?, start_date = ?, end_date = ?, budget = ?, department_id = ? WHERE project_id = ?',
      [...readProject(body), id]);
    if (!changes) throw new HttpError(404, 'Project not found');
    return { ok: true };
  }],
  ['POST', '/api/projects/:id/members', 'admin', async ({ db, body, params: { id } }) => {
    await db.run('INSERT INTO works_on (employee_id, project_id) VALUES (?, ?)', [number(body, 'employee_id', { min: 1 }), id]);
    return { ok: true };
  }],
  ['DELETE', '/api/projects/:id/members/:employeeId', 'admin', async ({ db, params }) => {
    await db.run('DELETE FROM works_on WHERE project_id = ? AND employee_id = ?', [params.id, params.employeeId]);
    return { ok: true };
  }],

  // Employees get their own month; admins may pick an employee or view everyone on one day.
  ['GET', '/api/attendance', 'any', async ({ db, user, query }) => {
    if (isAdmin(user) && query.get('date')) {
      return db.all(
        `SELECT e.employee_id, e.first_name, e.last_name, a.check_in, a.check_out, a.status, a.working_hours
           FROM employee e LEFT JOIN v_attendance a ON a.employee_id = e.employee_id AND a.attendance_date = ?
          WHERE e.status = 'Active' AND e.joining_date <= ? ORDER BY e.first_name`,
        [date({ date: query.get('date') }, 'date'), query.get('date')]);
    }
    const id = Number(query.get('employee_id') || user.employee_id);
    selfOrAdmin(user, id);
    const { start, end } = monthParams(query);
    return db.all('SELECT * FROM v_attendance WHERE employee_id = ? AND attendance_date BETWEEN ? AND ? ORDER BY attendance_date',
      [id, start, end]);
  }],
  ['POST', '/api/attendance/check-in', 'any', async ({ db, user }) => {
    if (await db.get('SELECT 1 AS x FROM attendance WHERE employee_id = ? AND attendance_date = ?', [user.employee_id, today()])) {
      throw new HttpError(409, 'Today is already recorded');
    }
    await db.run("INSERT INTO attendance (employee_id, attendance_date, check_in, status) VALUES (?, ?, ?, 'Present')",
      [user.employee_id, today(), nowTime()]);
    return { ok: true };
  }],
  ['POST', '/api/attendance/check-out', 'any', async ({ db, user }) => {
    const { changes } = await db.run(
      'UPDATE attendance SET check_out = ? WHERE employee_id = ? AND attendance_date = ? AND check_in IS NOT NULL AND check_out IS NULL',
      [nowTime(), user.employee_id, today()]);
    if (!changes) throw new HttpError(409, 'Check in first (or you have already checked out)');
    return { ok: true };
  }],
  ['PUT', '/api/attendance', 'admin', async ({ db, body }) => {
    const id = number(body, 'employee_id', { min: 1 });
    const day = date(body, 'date');
    if (day > today()) throw new HttpError(400, 'Cannot mark a future date');
    const status = text(body, 'status');
    if (!['Present', 'Absent', 'Half Day', 'Leave'].includes(status)) throw new HttpError(400, 'Unknown status');
    const worked = status === 'Present' || status === 'Half Day';
    const times = ['check_in', 'check_out'].map((key) => {
      const value = worked ? text(body, key, { required: false, max: 8 }) : null;
      if (value && !/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(value)) throw new HttpError(400, 'Times must be HH:MM');
      return value && value.length === 5 ? `${value}:00` : value;
    });
    if (times[0] && times[1] && times[1] <= times[0]) throw new HttpError(400, 'Check-out must be after check-in');
    await db.tx(async (t) => {
      await t.run('DELETE FROM attendance WHERE employee_id = ? AND attendance_date = ?', [id, day]);
      await t.run('INSERT INTO attendance (employee_id, attendance_date, check_in, check_out, status) VALUES (?, ?, ?, ?, ?)',
        [id, day, ...times, status]);
    });
    return { ok: true };
  }],

  ['GET', '/api/payroll', 'any', async ({ db, user, query }) => {
    if (!isAdmin(user)) {
      return db.all(`${PAYROLL_LIST} WHERE p.employee_id = ? ORDER BY p.pay_year DESC, p.pay_month DESC`, [user.employee_id]);
    }
    const { month, year } = monthParams(query);
    return db.all(`${PAYROLL_LIST} WHERE p.pay_month = ? AND p.pay_year = ? ORDER BY e.first_name`, [month, year]);
  }],
  ['POST', '/api/payroll/generate', 'admin', async ({ db, body }) => generatePayroll(db, Number(body.month), Number(body.year))],
  ['POST', '/api/payroll/pay', 'admin', async ({ db, body }) => {
    const { changes } = await db.run(
      "UPDATE payroll SET payment_status = 'Paid', payment_date = ? WHERE pay_month = ? AND pay_year = ? AND payment_status = 'Pending'",
      [today(), number(body, 'month', { min: 1 }), number(body, 'year', { min: 2000 })]);
    return { paid: changes };
  }],
  ['DELETE', '/api/payroll/:id', 'admin', async ({ db, params: { id } }) => {
    const { changes } = await db.run("DELETE FROM payroll WHERE payroll_id = ? AND payment_status = 'Pending'", [id]);
    if (!changes) throw new HttpError(409, 'Only pending payslips can be deleted');
    return { ok: true };
  }],
  ['GET', '/api/payroll/:id', 'any', async ({ db, user, params: { id } }) => {
    const slip = await db.get(`${PAYROLL_LIST} WHERE p.payroll_id = ?`, [id]);
    // Same answer for "missing" and "not yours", so IDs cannot be probed.
    if (!slip || (!isAdmin(user) && slip.employee_id !== user.employee_id)) throw new HttpError(404, 'Payslip not found');
    slip.deductions = await db.all('SELECT deduction_type, amount FROM payroll_deduction WHERE payroll_id = ?', [id]);
    return slip;
  }],
];
