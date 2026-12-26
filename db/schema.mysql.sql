-- Employee and Payroll Management System (MySQL 8.0+)
-- Normalized to BCNF. See docs/DATABASE.md.

CREATE TABLE department (
  department_id   INT AUTO_INCREMENT PRIMARY KEY,
  department_name VARCHAR(80) NOT NULL UNIQUE,
  location        VARCHAR(80) NOT NULL
);

CREATE TABLE employee (
  employee_id  INT AUTO_INCREMENT PRIMARY KEY,
  first_name   VARCHAR(50)  NOT NULL,
  last_name    VARCHAR(50)  NOT NULL,
  dob          DATE         NOT NULL,
  gender       VARCHAR(10)  NOT NULL,
  email        VARCHAR(120) NOT NULL UNIQUE,      -- candidate key
  street       VARCHAR(120),                      -- composite attribute: address
  city         VARCHAR(60),
  state        VARCHAR(60),
  pin_code     VARCHAR(10),
  joining_date DATE         NOT NULL,
  designation  VARCHAR(80)  NOT NULL,
  status       VARCHAR(10)  NOT NULL DEFAULT 'Active' CHECK (status IN ('Active','Inactive')),
  department_id INT         NOT NULL,             -- EMPLOYS (1:N, total)
  manager_id    INT,                              -- SUPERVISES (recursive 1:N, partial)
  FOREIGN KEY (department_id) REFERENCES department(department_id),
  FOREIGN KEY (manager_id) REFERENCES employee(employee_id)
);

CREATE TABLE employee_phone (                     -- multivalued attribute
  employee_id  INT         NOT NULL,
  phone_number VARCHAR(20) NOT NULL,
  PRIMARY KEY (employee_id, phone_number),
  FOREIGN KEY (employee_id) REFERENCES employee(employee_id) ON DELETE CASCADE
);

CREATE TABLE project (
  project_id    INT AUTO_INCREMENT PRIMARY KEY,
  project_name  VARCHAR(100)  NOT NULL UNIQUE,
  start_date    DATE          NOT NULL,
  end_date      DATE,
  budget        DECIMAL(14,2) NOT NULL CHECK (budget >= 0),
  department_id INT           NOT NULL,           -- MANAGES (1:N)
  FOREIGN KEY (department_id) REFERENCES department(department_id),
  CHECK (end_date IS NULL OR end_date >= start_date)
);

CREATE TABLE works_on (                           -- WORKS_ON (M:N)
  employee_id INT NOT NULL,
  project_id  INT NOT NULL,
  PRIMARY KEY (employee_id, project_id),
  FOREIGN KEY (employee_id) REFERENCES employee(employee_id) ON DELETE CASCADE,
  FOREIGN KEY (project_id) REFERENCES project(project_id) ON DELETE CASCADE
);

CREATE TABLE attendance (
  attendance_id   INT AUTO_INCREMENT PRIMARY KEY,
  employee_id     INT         NOT NULL,
  attendance_date DATE        NOT NULL,
  check_in        TIME,
  check_out       TIME,
  status          VARCHAR(10) NOT NULL CHECK (status IN ('Present','Absent','Half Day','Leave')),
  UNIQUE (employee_id, attendance_date),          -- candidate key
  FOREIGN KEY (employee_id) REFERENCES employee(employee_id)
);

CREATE TABLE salary (                             -- one row per salary revision
  salary_id      INT AUTO_INCREMENT PRIMARY KEY,
  employee_id    INT           NOT NULL,
  basic_salary   DECIMAL(12,2) NOT NULL CHECK (basic_salary > 0),
  hra            DECIMAL(12,2) NOT NULL CHECK (hra >= 0),
  allowance      DECIMAL(12,2) NOT NULL CHECK (allowance >= 0),
  effective_from DATE          NOT NULL,
  effective_to   DATE,
  UNIQUE (employee_id, effective_from),           -- candidate key
  FOREIGN KEY (employee_id) REFERENCES employee(employee_id)
);

-- No employee_id here: salary_id already determines it (keeping both breaks 3NF).
CREATE TABLE payroll (
  payroll_id     INT AUTO_INCREMENT PRIMARY KEY,
  salary_id      INT         NOT NULL,            -- USED_IN (1:N)
  pay_month      INT         NOT NULL CHECK (pay_month BETWEEN 1 AND 12),
  pay_year       INT         NOT NULL,
  payment_date   DATE,
  payment_status VARCHAR(10) NOT NULL DEFAULT 'Pending' CHECK (payment_status IN ('Pending','Paid')),
  UNIQUE (salary_id, pay_month, pay_year),
  FOREIGN KEY (salary_id) REFERENCES salary(salary_id)
);

CREATE TABLE payroll_deduction (                  -- weak entity, owner: payroll
  payroll_id     INT           NOT NULL,
  deduction_type VARCHAR(30)   NOT NULL,          -- partial key
  amount         DECIMAL(12,2) NOT NULL CHECK (amount >= 0),
  PRIMARY KEY (payroll_id, deduction_type),
  FOREIGN KEY (payroll_id) REFERENCES payroll(payroll_id) ON DELETE CASCADE
);

CREATE TABLE user_account (                       -- website login, 1:1 with employee
  employee_id   INT PRIMARY KEY,
  password_hash VARCHAR(200) NOT NULL,
  role          VARCHAR(10)  NOT NULL CHECK (role IN ('admin','employee')),
  FOREIGN KEY (employee_id) REFERENCES employee(employee_id) ON DELETE CASCADE
);

-- VIEWS (derived attributes are computed, never stored)

CREATE VIEW v_employee AS
SELECT e.*, TIMESTAMPDIFF(YEAR, e.dob, CURDATE()) AS age, d.department_name,
       CONCAT(m.first_name, ' ', m.last_name) AS manager_name
FROM employee e
JOIN department d ON d.department_id = e.department_id
LEFT JOIN employee m ON m.employee_id = e.manager_id;

CREATE VIEW v_attendance AS
SELECT a.*, ROUND((TIME_TO_SEC(a.check_out) - TIME_TO_SEC(a.check_in)) / 3600, 2) AS working_hours
FROM attendance a;

CREATE VIEW v_payroll AS
SELECT p.*, s.employee_id, s.basic_salary, s.hra, s.allowance,
       s.basic_salary + s.hra + s.allowance AS gross_salary,
       COALESCE(SUM(d.amount), 0) AS total_deduction,
       s.basic_salary + s.hra + s.allowance - COALESCE(SUM(d.amount), 0) AS net_salary
FROM payroll p
JOIN salary s ON s.salary_id = p.salary_id
LEFT JOIN payroll_deduction d ON d.payroll_id = p.payroll_id
GROUP BY p.payroll_id, p.salary_id, p.pay_month, p.pay_year, p.payment_date, p.payment_status,
         s.employee_id, s.basic_salary, s.hra, s.allowance;
