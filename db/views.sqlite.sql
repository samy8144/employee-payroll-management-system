-- SQLite versions of the views in schema.mysql.sql
CREATE VIEW v_employee AS
SELECT e.*,
       CAST(strftime('%Y','now','localtime') AS INT) - CAST(strftime('%Y',e.dob) AS INT)
         - (strftime('%m-%d','now','localtime') < strftime('%m-%d',e.dob)) AS age,
       d.department_name,
       m.first_name || ' ' || m.last_name AS manager_name
FROM employee e
JOIN department d ON d.department_id = e.department_id
LEFT JOIN employee m ON m.employee_id = e.manager_id;

CREATE VIEW v_attendance AS
SELECT a.*, ROUND((strftime('%s', a.check_out) - strftime('%s', a.check_in)) / 3600.0, 2) AS working_hours
FROM attendance a;

CREATE VIEW v_payroll AS
SELECT p.*, s.employee_id, s.basic_salary, s.hra, s.allowance,
       s.basic_salary + s.hra + s.allowance AS gross_salary,
       COALESCE(SUM(d.amount), 0) AS total_deduction,
       s.basic_salary + s.hra + s.allowance - COALESCE(SUM(d.amount), 0) AS net_salary
FROM payroll p
JOIN salary s ON s.salary_id = p.salary_id
LEFT JOIN payroll_deduction d ON d.payroll_id = p.payroll_id
GROUP BY p.payroll_id;
