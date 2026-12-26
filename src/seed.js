// Demo data, loaded once into an empty database.
import { hashPassword, ymd, today } from './util.js';
import { generatePayroll } from './payroll.js';
import { DEFAULT_PASSWORD } from './routes.js';

const departments = [
  ['Human Resources', 'Mumbai'], ['Engineering', 'Pune'], ['Finance', 'Mumbai'],
  ['Sales', 'Bengaluru'], ['Operations', 'Hyderabad'],
];

// first, last, gender, dob, department, designation, manager (row number), basic
const people = [
  ['Anita', 'Sharma', 'Female', '1984-12-30', 1, 'HR Manager', null, 90000],
  ['Vikram', 'Mehta', 'Male', '1980-03-14', 2, 'Engineering Director', null, 160000],
  ['Rahul', 'Verma', 'Male', '1995-07-21', 2, 'Software Engineer', 4, 60000],
  ['Priya', 'Nair', 'Female', '1992-12-08', 2, 'Tech Lead', 2, 98000],
  ['Aman', 'Gupta', 'Male', '1997-01-19', 2, 'Software Engineer', 4, 55000],
  ['Sneha', 'Iyer', 'Female', '1996-05-02', 2, 'QA Engineer', 4, 48000],
  ['Karan', 'Singh', 'Male', '1990-09-11', 3, 'Finance Manager', null, 95000],
  ['Meera', 'Joshi', 'Female', '1994-12-17', 3, 'Accountant', 7, 45000],
  ['Arjun', 'Reddy', 'Male', '1988-04-25', 4, 'Sales Manager', null, 85000],
  ['Divya', 'Kulkarni', 'Female', '1998-08-30', 4, 'Sales Executive', 9, 32000],
  ['Imran', 'Shaikh', 'Male', '1993-02-06', 4, 'Account Executive', 9, 40000],
  ['Neha', 'Das', 'Female', '1999-10-15', 1, 'HR Executive', 1, 30000],
  ['Rohit', 'Patil', 'Male', '1987-06-09', 5, 'Operations Lead', null, 70000],
  ['Pooja', 'Menon', 'Female', '1995-11-23', 5, 'Operations Analyst', 13, 38000],
];

const projects = [
  ['Payroll System', '2026-02-02', null, 1500000, 2, [3, 4, 6, 8]],
  ['Attendance System', '2026-05-04', null, 900000, 2, [3, 5, 4]],
  ['CRM Rollout', '2026-01-12', '2026-09-30', 650000, 4, [9, 10, 11]],
  ['Warehouse Audit', '2026-10-05', '2027-03-31', 250000, 5, [13, 14]],
];

export async function seed(db) {
  if ((await db.get('SELECT COUNT(*) AS n FROM employee')).n > 0) return;
  const password = hashPassword(DEFAULT_PASSWORD);
  const adminPassword = hashPassword('Admin@123');

  await db.tx(async (t) => {
    for (const d of departments) await t.run('INSERT INTO department (department_name, location) VALUES (?, ?)', d);

    for (const [i, [first, last, gender, dob, dept, title, , basic]] of people.entries()) {
      const email = i === 0 ? 'hr@demo.local' : `${first.toLowerCase()}@demo.local`;
      const city = departments[dept - 1][1];
      const { id } = await t.run(
        `INSERT INTO employee (first_name, last_name, dob, gender, email, street, city, state, pin_code,
           joining_date, designation, department_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [first, last, dob, gender, email, `${12 + i} MG Road`, city,
          { Mumbai: 'Maharashtra', Pune: 'Maharashtra', Bengaluru: 'Karnataka', Hyderabad: 'Telangana' }[city],
          String(400001 + i), `2024-0${1 + (i % 8)}-01`, title, dept],
      );
      await t.run('INSERT INTO employee_phone (employee_id, phone_number) VALUES (?, ?)', [id, `+91 90000 000${String(i + 10)}`]);
      await t.run('INSERT INTO user_account (employee_id, password_hash, role) VALUES (?, ?, ?)',
        [id, i === 0 ? adminPassword : password, i === 0 ? 'admin' : 'employee']);
      await t.run('INSERT INTO salary (employee_id, basic_salary, hra, allowance, effective_from) VALUES (?, ?, ?, ?, ?)',
        [id, basic, basic * 0.4, basic * 0.2, `2024-0${1 + (i % 8)}-01`]);
    }
    // Managers are set afterwards so that every referenced row exists.
    for (const [i, p] of people.entries()) {
      if (p[6]) await t.run('UPDATE employee SET manager_id = ? WHERE employee_id = ?', [p[6], i + 1]);
    }
    for (const [name, start, end, budget, dept, members] of projects) {
      const { id } = await t.run(
        'INSERT INTO project (project_name, start_date, end_date, budget, department_id) VALUES (?, ?, ?, ?, ?)',
        [name, start, end, budget, dept]);
      for (const m of members) await t.run('INSERT INTO works_on (employee_id, project_id) VALUES (?, ?)', [m, id]);
    }

    // Weekday attendance for the last three months, up to yesterday.
    const now = new Date();
    for (let d = new Date(now.getFullYear(), now.getMonth() - 3, 1); ymd(d) < today(); d.setDate(d.getDate() + 1)) {
      if (d.getDay() % 6 === 0) continue;
      for (let id = 1; id <= people.length; id++) {
        const n = (d.getDate() * 7 + d.getMonth() * 13 + id * 11) % 53;
        const status = n === 0 ? 'Absent' : n === 1 ? 'Half Day' : n === 2 ? 'Leave' : 'Present';
        const worked = status === 'Present' || status === 'Half Day';
        const minute = String((n * 3) % 40).padStart(2, '0');
        await t.run('INSERT INTO attendance (employee_id, attendance_date, check_in, check_out, status) VALUES (?, ?, ?, ?, ?)',
          [id, ymd(d), worked ? `09:${minute}:00` : null,
            worked ? (status === 'Half Day' ? '13:30:00' : `18:${minute}:00`) : null, status]);
      }
    }
  });

  // Previous three months are already processed and paid.
  const now = new Date();
  for (let back = 3; back >= 1; back--) {
    const d = new Date(now.getFullYear(), now.getMonth() - back, 1);
    const month = d.getMonth() + 1;
    await generatePayroll(db, month, d.getFullYear());
    await db.run("UPDATE payroll SET payment_status = 'Paid', payment_date = ? WHERE pay_month = ? AND pay_year = ?",
      [ymd(new Date(d.getFullYear(), month, 0)), month, d.getFullYear()]);
  }
}
