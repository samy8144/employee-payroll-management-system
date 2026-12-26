# PeopleDesk: Employee and Payroll Management System

An HR portal with HR admin and employee self-service logins. Database design: [docs/DATABASE.md](docs/DATABASE.md).

## Run

Needs Node.js 24 or newer.

```bash
npm install
npm start
```

Open http://localhost:3000. Demo data is created on the first run.

| Role | Email | Password |
|---|---|---|
| HR admin | hr@demo.local | Admin@123 |
| Employee | rahul@demo.local | Welcome@123 |

By default the data is stored in SQLite (`data/hr.db`). Delete that file to reset.

## Use MySQL

With a MySQL 8 server running (PowerShell):

```powershell
$env:DB = "mysql"; $env:MYSQL_USER = "root"; $env:MYSQL_PASSWORD = "your-password"
npm start
```

The `employee_payroll` database and its tables are created automatically. Optional settings: `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_DATABASE`.

## Features

| Area | HR admin | Employee |
|---|---|---|
| Home | Headcount, attendance, payroll trend | Check in/out, latest payslip |
| Employees | Add, edit, deactivate, revise salary | Directory, own profile |
| Org chart and departments | View, add departments | View |
| Projects | Create, assign people, budgets | View |
| Attendance | Daily view, corrections, monthly per person | Own month |
| Payroll | Run a month, delete pending, mark paid | Own payslips, print to PDF |

Deduction rules (PF 12% of basic, ₹200 professional tax, a simplified TDS, loss of pay for absences) are in `src/payroll.js`. They are for demonstration and are not statutory calculations.

This is a local demo: it listens only on this computer, uses published demo passwords, and keeps sign-ins in memory. Change those before hosting it anywhere.

## Test

```bash
npm test
```
