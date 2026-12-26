// End-to-end API test. Runs on an in-memory SQLite database, or on MySQL with DB=mysql
// (use a throwaway MYSQL_DATABASE: the test writes into it).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { seed } from '../src/seed.js';
import { createApp } from '../src/app.js';
import { today } from '../src/util.js';

process.env.SQLITE_FILE = ':memory:';
let db, server, base, admin, employee;

async function call(cookie, method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: { ...(cookie && { Cookie: cookie }), ...(body && { 'Content-Type': 'application/json' }) },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, data: await res.json(), cookie: res.headers.get('set-cookie')?.split(';')[0] };
}
const login = async (email, password) => (await call(null, 'POST', '/api/login', { email, password })).cookie;

before(async () => {
  db = await openDb();
  await seed(db);
  server = createApp(db).listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
  admin = await login('hr@demo.local', 'Admin@123');
  employee = await login('rahul@demo.local', 'Welcome@123');
});
after(async () => {
  server.closeAllConnections();
  server.close();
  await db.close();
});

test('authentication and authorization', async () => {
  assert.equal((await call(null, 'GET', '/api/employees')).status, 401);
  assert.equal((await call(null, 'POST', '/api/login', { email: 'hr@demo.local', password: 'no' })).status, 401);
  assert.equal((await call(employee, 'POST', '/api/payroll/generate', { month: 1, year: 2026 })).status, 403);
  assert.equal((await call(employee, 'GET', '/api/employees/1')).status, 403);
  const directory = (await call(employee, 'GET', '/api/employees')).data;
  assert.ok(directory.every((e) => !('dob' in e) && !('street' in e)), 'directory leaks personal data');
  assert.ok((await call(employee, 'GET', '/api/projects')).data.every((p) => !('budget' in p)));
});

test('derived attributes and dashboard', async () => {
  const me = (await call(employee, 'GET', '/api/employees/3')).data;
  assert.ok(me.age > 25 && me.age < 40);
  assert.equal(me.manager_name, 'Priya Nair');
  const dash = (await call(admin, 'GET', '/api/dashboard')).data;
  assert.equal(dash.counts.employees, 14);
  assert.equal(dash.payrollTrend.length, 3);
});

test('payslip totals add up and are private', async () => {
  const [slip] = (await call(employee, 'GET', '/api/payroll')).data;
  const full = (await call(employee, 'GET', `/api/payroll/${slip.payroll_id}`)).data;
  const deducted = full.deductions.reduce((t, d) => t + d.amount, 0);
  assert.equal(full.gross_salary, full.basic_salary + full.hra + full.allowance);
  assert.ok(Math.abs(full.total_deduction - deducted) < 0.01);
  assert.ok(Math.abs(full.net_salary - (full.gross_salary - deducted)) < 0.01);
  const other = await db.get('SELECT payroll_id FROM v_payroll WHERE employee_id = 2 LIMIT 1');
  assert.equal((await call(employee, 'GET', `/api/payroll/${other.payroll_id}`)).status, 404);
});

test('new employee -> salary -> payroll -> paid', async () => {
  const person = {
    first_name: 'Test', last_name: 'Person', email: 'test@demo.local', dob: '1999-01-01', gender: 'Other',
    joining_date: '2026-01-01', designation: 'Intern', department_id: 2, manager_id: 4, phones: '+91 99999 11111, +91 99999 22222',
  };
  const created = await call(admin, 'POST', '/api/employees', person);
  assert.equal(created.status, 200, created.data.error);
  const id = created.data.employee_id;
  assert.equal((await call(admin, 'POST', '/api/employees', person)).status, 409, 'duplicate email');
  assert.equal((await call(admin, 'GET', `/api/employees/${id}`)).data.phones.length, 2);

  const salary = { basic_salary: 20000, hra: 8000, allowance: 2000, effective_from: '2026-01-01' };
  assert.equal((await call(admin, 'POST', `/api/employees/${id}/salary`, salary)).status, 200);
  assert.equal((await call(admin, 'POST', `/api/employees/${id}/salary`, salary)).status, 400, 'overlapping revision');

  const [year, month] = today().split('-').map(Number);
  const first = (await call(admin, 'POST', '/api/payroll/generate', { month, year })).data;
  assert.equal(first.created, 15);
  const again = (await call(admin, 'POST', '/api/payroll/generate', { month, year })).data;
  assert.equal(again.created, 0);
  assert.equal((await call(admin, 'POST', '/api/payroll/pay', { month, year })).data.paid, 15);
  assert.equal((await call(admin, 'POST', '/api/payroll/generate', { month: 1, year: year + 1 })).status, 400);
});

test('supervision cannot loop', async () => {
  const vikram = (await call(admin, 'GET', '/api/employees/2')).data;
  const res = await call(admin, 'PUT', '/api/employees/2', { ...vikram, phones: '', manager_id: 3 });
  assert.equal(res.status, 400);
});

test('attendance check-in, check-out and HR correction', async () => {
  assert.equal((await call(employee, 'POST', '/api/attendance/check-in', {})).status, 200);
  assert.equal((await call(employee, 'POST', '/api/attendance/check-in', {})).status, 409);
  assert.equal((await call(employee, 'POST', '/api/attendance/check-out', {})).status, 200);
  const fix = { employee_id: 3, date: today(), status: 'Present', check_in: '09:00', check_out: '17:30' };
  assert.equal((await call(admin, 'PUT', '/api/attendance', fix)).status, 200);
  const day = (await call(admin, 'GET', `/api/attendance?date=${today()}`)).data;
  assert.equal(day.find((r) => r.employee_id === 3).working_hours, 8.5);
});

test('projects (M:N) and departments', async () => {
  assert.equal((await call(admin, 'POST', '/api/projects/1/members', { employee_id: 2 })).status, 200);
  assert.equal((await call(admin, 'POST', '/api/projects/1/members', { employee_id: 2 })).status, 409);
  assert.equal((await call(admin, 'DELETE', '/api/projects/1/members/2')).status, 200);
  assert.equal((await call(admin, 'POST', '/api/departments', { department_name: 'Legal', location: 'Delhi' })).status, 200);
});

test('static site is served', async () => {
  for (const path of ['/', '/app.js', '/style.css']) assert.equal((await fetch(base + path)).status, 200);
});

test('departments and projects can be edited', async () => {
  assert.equal((await call(admin, 'PUT', '/api/departments/3', { department_name: 'Finance', location: 'Pune' })).status, 200);
  assert.equal((await call(admin, 'PUT', '/api/departments/999', { department_name: 'X', location: 'Y' })).status, 404);
  assert.equal((await call(employee, 'PUT', '/api/departments/3', { department_name: 'Finance', location: 'Pune' })).status, 403);
  const project = { project_name: 'Payroll System', start_date: '2026-02-02', end_date: '2027-01-31', budget: 1600000, department_id: 2 };
  assert.equal((await call(admin, 'PUT', '/api/projects/1', project)).status, 200);
  assert.equal((await call(admin, 'PUT', '/api/projects/1', { ...project, end_date: '2025-01-01' })).status, 400);
});
