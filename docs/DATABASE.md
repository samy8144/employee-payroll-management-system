# Employee and Payroll Management System: Database Design

SQL implementation: [`db/schema.mysql.sql`](../db/schema.mysql.sql) (MySQL 8.0+).

## 1. ER diagram

```mermaid
erDiagram
    DEPARTMENT ||--|{ EMPLOYEE : employs
    DEPARTMENT ||--o{ PROJECT : manages
    EMPLOYEE |o--o{ EMPLOYEE : supervises
    EMPLOYEE }o--o{ PROJECT : works_on
    EMPLOYEE ||--o{ EMPLOYEE_PHONE : has_phone
    EMPLOYEE ||--o{ ATTENDANCE : records
    EMPLOYEE ||--o{ SALARY : has
    SALARY ||--o{ PAYROLL : used_in
    PAYROLL ||--o{ PAYROLL_DEDUCTION : includes
```

## 2. Entities and attributes

| Entity | Type | Attributes |
|---|---|---|
| Department | Strong | Department_ID, Department_Name, Location |
| Employee | Strong | Employee_ID, First_Name, Last_Name, DOB, *Age*, Gender, Email, {Phone_Number}, Address (Street, City, State, PIN_Code), Joining_Date, Designation, Status |
| Project | Strong | Project_ID, Project_Name, Start_Date, End_Date, Budget |
| Attendance | Strong (own surrogate key) | Attendance_ID, Attendance_Date, Check_In, Check_Out, Status, *Working_Hours* |
| Salary | Strong (own surrogate key) | Salary_ID, Basic_Salary, HRA, Allowance, Effective_From, Effective_To |
| Payroll | Strong | Payroll_ID, Pay_Month, Pay_Year, *Gross_Salary*, *Total_Deduction*, *Net_Salary*, Payment_Date, Payment_Status |
| Payroll_Deduction | **Weak** (owner: Payroll) | Deduction_Type (partial key), Amount |

- **Composite:** Address.
- **Multivalued:** Phone_Number.
- **Derived** (italics above): Age, Working_Hours, Gross_Salary, Total_Deduction, Net_Salary. They are computed in views and never stored.
- **Simple:** all the others.

## 3. Keys

| Table | Primary key | Other candidate keys | Foreign keys |
|---|---|---|---|
| department | department_id | department_name | none |
| employee | employee_id | email | department_id → department, manager_id → employee |
| employee_phone | (employee_id, phone_number) | | employee_id → employee |
| project | project_id | project_name | department_id → department |
| works_on | (employee_id, project_id) | | employee_id → employee, project_id → project |
| attendance | attendance_id | (employee_id, attendance_date) | employee_id → employee |
| salary | salary_id | (employee_id, effective_from) | employee_id → employee |
| payroll | payroll_id | (salary_id, pay_month, pay_year) | salary_id → salary |
| payroll_deduction | (payroll_id, deduction_type) | | payroll_id → payroll |

## 4. Relationships, cardinality and participation

| Relationship | Ratio | Participation |
|---|---|---|
| Department EMPLOYS Employee | 1:N | Employee total. Department total as a business rule (the database allows a newly created, empty department). |
| Department MANAGES Project | 1:N | Project total, Department partial |
| Employee SUPERVISES Employee (recursive) | 1:N | Partial on both sides (top managers have no supervisor) |
| Employee WORKS_ON Project | M:N | Partial on both sides |
| Employee RECORDS Attendance | 1:N | Attendance total, Employee partial |
| Employee HAS Salary | 1:N | Salary total, Employee partial until a salary is assigned |
| Salary USED_IN Payroll | 1:N | Payroll total, Salary partial |
| Payroll INCLUDES Deduction (identifying) | 1:N | Deduction total, Payroll partial |

- **1:1:** none among the business entities. The website's login table, `user_account`, is 1:1 with employee.
- **Ternary:** none. Every fact in this problem involves at most two entities.

## 5. Relational schemas

Primary keys are in **bold**, foreign keys are marked (FK).

- department(**department_id**, department_name, location)
- employee(**employee_id**, first_name, last_name, dob, gender, email, street, city, state, pin_code, joining_date, designation, status, department_id (FK), manager_id (FK))
- employee_phone(**employee_id** (FK), **phone_number**)
- project(**project_id**, project_name, start_date, end_date, budget, department_id (FK))
- works_on(**employee_id** (FK), **project_id** (FK))
- attendance(**attendance_id**, employee_id (FK), attendance_date, check_in, check_out, status)
- salary(**salary_id**, employee_id (FK), basic_salary, hra, allowance, effective_from, effective_to)
- payroll(**payroll_id**, salary_id (FK), pay_month, pay_year, payment_date, payment_status)
- payroll_deduction(**payroll_id** (FK), **deduction_type**, amount)

## 6. Normalization

- **1NF:** all values are atomic. Phone numbers moved to `employee_phone`, and Address is split into four columns.
- **2NF:** in the tables with composite keys, no non-key attribute depends on only part of the key.
- **3NF / BCNF:** every determinant is a candidate key.
  - The initial design kept both `employee_id` and `salary_id` in Payroll. Since `salary_id → employee_id`, that is a transitive dependency, so `employee_id` was removed. The view `v_payroll` joins it back.
  - Derived salary totals are not stored, so they cannot disagree with their inputs.
  - PIN_Code → (City, State) is deliberately not treated as a dependency, to avoid a separate postcode table.

"One payslip per employee per month" spans two tables, so the application enforces it inside the payroll transaction.
