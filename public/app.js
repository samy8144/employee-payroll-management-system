// ---------- helpers ----------
const $ = (sel, root = document) => root.querySelector(sel);
const root = $('#root');
const modal = $('#modal');
let me = null;

// html`` escapes every interpolated value unless it is itself the result of html``.
class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
const escape = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const render = (v) =>
  Array.isArray(v) ? v.map(render).join('') : v instanceof Safe ? v.s : v === false ? '' : escape(v);
const html = (parts, ...values) =>
  new Safe(parts.reduce((out, p, i) => out + p + (i < values.length ? render(values[i]) : ''), ''));

async function api(path, method = 'GET', body) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body && JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) {
    if (res.status === 401 && me) { me = null; showLogin(); }
    throw new Error(data.error);
  }
  return data;
}

function toast(message, bad) {
  const el = $('#toast');
  el.textContent = message;
  el.className = bad ? 'show bad' : 'show';
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (el.className = ''), 3500);
}

const money = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
const shortMoney = (n) => (n >= 1e7 ? `₹${(n / 1e7).toFixed(2)}Cr` : n >= 1e5 ? `₹${(n / 1e5).toFixed(1)}L` : money(n));
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDate = (s) => (s ? `${s.slice(8, 10)} ${MONTHS[s.slice(5, 7) - 1]} ${s.slice(0, 4)}` : '—');
const time = (t) => (t ? t.slice(0, 5) : '—');
const code = (id) => `E${String(id).padStart(3, '0')}`;
const fullName = (e) => `${e.first_name} ${e.last_name}`;
const avatar = (e) => html`<span class="avatar a${e.employee_id % 6}">${e.first_name[0]}${e.last_name[0]}</span>`;
const badge = (s) => (s ? html`<span class="badge ${s.replace(' ', '-').toLowerCase()}">${s}</span>` : html`<span class="muted">Not marked</span>`);
const person = (e, sub) => html`<div class="person">${avatar(e)}<div><b>${fullName(e)}</b><small>${sub}</small></div></div>`;
const table = (heads, rows, empty = 'Nothing here yet.') =>
  rows.length
    ? html`<div class="scroll"><table><thead><tr>${heads.map((h) => html`<th>${h}</th>`)}</tr></thead><tbody>${rows}</tbody></table></div>`
    : html`<p class="empty">${empty}</p>`;
const isAdmin = () => me.role === 'admin';

// ---------- forms ----------
function field({ name, label, type = 'text', value = '', options, required = true, ...rest }) {
  const attrs = html`name="${name}" ${required ? new Safe('required') : ''} ${rest.step ? html`step="${rest.step}"` : ''}`;
  const control = options
    ? html`<select ${attrs}>${options.map(([v, t]) => html`<option value="${v}" ${String(v) === String(value ?? '') ? new Safe('selected') : ''}>${t}</option>`)}</select>`
    : html`<input type="${type}" value="${value}" ${attrs}>`;
  return html`<label>${label}${control}</label>`;
}

function openForm(title, fields, onSubmit, submitText = 'Save') {
  modal.innerHTML = html`<form><h2>${title}</h2><div class="grid">${fields.map(field)}</div>
    <p class="error"></p>
    <menu><button type="button" class="ghost" data-close>Cancel</button><button>${submitText}</button></menu></form>`;
  $('[data-close]', modal).onclick = () => modal.close();
  $('form', modal).onsubmit = async (ev) => {
    ev.preventDefault();
    try {
      await onSubmit(Object.fromEntries(new FormData(ev.target)));
      modal.close();
      toast('Saved');
      await route();
    } catch (e) {
      $('.error', modal).textContent = e.message;
    }
  };
  modal.showModal();
}

// ---------- charts (single series, so no legend) ----------
function barList(data) {
  const max = Math.max(1, ...data.map((d) => d.value));
  return html`<div class="hbars">${data.map((d) => html`
    <div class="hbar" data-tip="${d.label}: ${d.value} employee${d.value === 1 ? '' : 's'}">
      <span>${d.label}</span><div class="track"><i style="width:${(d.value / max) * 85}%"></i><em>${d.value}</em></div>
    </div>`)}</div>`;
}
function columns(data) {
  if (!data.length) return html`<p class="empty">No payroll has been run yet.</p>`;
  const max = Math.max(...data.map((d) => d.value));
  return html`<div class="cols">${data.map((d) => html`
    <div class="col" data-tip="${d.label}: ${money(d.value)} net pay">
      <em>${shortMoney(d.value)}</em><i style="height:${(d.value / max) * 140}px"></i><span>${d.label}</span>
    </div>`)}</div>
    <details><summary>View as table</summary>${table(['Month', 'Net pay'], data.map((d) => html`<tr><td>${d.label}</td><td>${money(d.value)}</td></tr>`))}</details>`;
}
document.addEventListener('mousemove', (ev) => {
  const target = ev.target.closest?.('[data-tip]');
  const tip = $('#tip');
  tip.style.display = target ? 'block' : 'none';
  if (target) {
    tip.textContent = target.dataset.tip;
    tip.style.left = `${Math.min(ev.clientX + 12, innerWidth - tip.offsetWidth - 8)}px`;
    tip.style.top = `${ev.clientY + 14}px`;
  }
});

// ---------- pages ----------
const pages = {
  async dashboard(view) {
    const d = await api('/dashboard');
    const a = d.attendance;
    const punch = html`<section class="card">
      <h3>Today · ${fmtDate(d.today)}</h3>
      <p class="punch">In <b>${time(a?.check_in)}</b> &nbsp; Out <b>${time(a?.check_out)}</b></p>
      ${!a ? html`<button data-act="in">Check in</button>`
        : a.check_in && !a.check_out ? html`<button data-act="out">Check out</button>`
        : html`<p class="muted">${a.status === 'Present' ? `Done for the day · ${a.working_hours} h` : a.status}</p>`}
    </section>`;
    const birthdays = html`<section class="card"><h3>Birthdays this month</h3>
      ${d.birthdays.length ? html`<ul class="list">${d.birthdays.map((b) => html`<li>${b.name}<span>${b.day.slice(3)} ${MONTHS[b.day.slice(0, 2) - 1]}</span></li>`)}</ul>`
        : html`<p class="empty">None this month.</p>`}</section>`;
    const tile = (label, value) => html`<div class="card tile"><small>${label}</small><strong>${value}</strong></div>`;

    view.innerHTML = html`<header><h1>Hello, ${me.first_name} 👋</h1></header>
      ${isAdmin() ? html`
        <div class="tiles">${tile('Active employees', d.counts.employees)}${tile('Present today', d.counts.present)}
          ${tile('Departments', d.counts.departments)}${tile('Running projects', d.counts.projects)}</div>
        <div class="two">
          <section class="card"><h3>Headcount by department</h3>${barList(d.headcount)}</section>
          <section class="card"><h3>Net payroll by month</h3>${columns(d.payrollTrend.map((p) => ({ label: `${MONTHS[p.pay_month - 1]} ${p.pay_year}`, value: p.value })))}</section>
        </div>` : ''}
      <div class="two">${punch}
        ${!isAdmin() ? html`<section class="card"><h3>Latest payslip</h3>
          ${d.payslip ? html`<p class="big">${money(d.payslip.net_salary)}</p>
            <p class="muted">${MONTHS[d.payslip.pay_month - 1]} ${d.payslip.pay_year} · ${d.payslip.payment_status}</p>
            <a class="button ghost" href="#/payslip/${d.payslip.payroll_id}">View payslip</a>` : html`<p class="empty">No payslips yet.</p>`}
        </section>` : ''}
        ${birthdays}</div>`;
    for (const [act, path] of [['in', 'check-in'], ['out', 'check-out']]) {
      $(`[data-act=${act}]`, view)?.addEventListener('click', () => run(() => api(`/attendance/${path}`, 'POST', {})));
    }
  },

  async employees(view) {
    const list = await api('/employees');
    view.innerHTML = html`<header><h1>${isAdmin() ? 'Employees' : 'Directory'}</h1>
      <div class="tools"><input type="search" placeholder="Search name, role, department…" aria-label="Search">
      ${isAdmin() ? html`<button data-add>+ Add employee</button>` : ''}</div></header>
      <section class="card" id="rows"></section>`;
    const draw = (q = '') => {
      const rows = list.filter((e) => `${fullName(e)} ${e.designation} ${e.department_name} ${code(e.employee_id)}`.toLowerCase().includes(q.toLowerCase()));
      $('#rows', view).innerHTML = table(['Employee', 'ID', 'Department', 'Reports to', 'Email', isAdmin() ? 'Status' : ''],
        rows.map((e) => html`<tr>
          <td>${isAdmin() ? html`<a href="#/employee/${e.employee_id}">${person(e, e.designation)}</a>` : person(e, e.designation)}</td>
          <td>${code(e.employee_id)}</td><td>${e.department_name}</td><td>${e.manager_name ?? '—'}</td><td>${e.email}</td>
          <td>${isAdmin() ? badge(e.status) : ''}</td></tr>`), 'No matching employees.');
    };
    draw();
    $('input[type=search]', view).oninput = (ev) => draw(ev.target.value);
    $('[data-add]', view)?.addEventListener('click', () => employeeForm());
  },

  async employee(view, id) {
    const e = await api(`/employees/${id || me.employee_id}`);
    const rows = (pairs) => html`<dl>${pairs.map(([k, v]) => html`<dt>${k}</dt><dd>${v || '—'}</dd>`)}</dl>`;
    view.innerHTML = html`<header>${person(e, `${code(e.employee_id)} · ${e.designation} · ${e.department_name}`)}
        <div class="tools">${isAdmin() ? html`<button class="ghost" data-edit>Edit</button><button data-salary>Revise salary</button>`
          : html`<button class="ghost" data-password>Change password</button>`}</div></header>
      <div class="two">
        <section class="card"><h3>Personal</h3>${rows([['Date of birth', `${fmtDate(e.dob)} (age ${e.age})`], ['Gender', e.gender],
          ['Email', e.email], ['Phone', e.phones.join(', ')], ['Address', [e.street, e.city, e.state, e.pin_code].filter(Boolean).join(', ')]])}</section>
        <section class="card"><h3>Work</h3>${rows([['Joined', fmtDate(e.joining_date)], ['Reports to', e.manager_name],
          ['Direct reports', e.reports.map(fullName).join(', ')], ['Projects', e.projects.map((p) => p.project_name).join(', ')], ['Status', e.status]])}</section>
      </div>
      <section class="card"><h3>Salary history</h3>${table(['Effective from', 'Effective to', 'Basic', 'HRA', 'Allowance', 'Monthly gross'],
        e.salaries.map((s) => html`<tr><td>${fmtDate(s.effective_from)}</td><td>${s.effective_to ? fmtDate(s.effective_to) : 'Current'}</td>
          <td>${money(s.basic_salary)}</td><td>${money(s.hra)}</td><td>${money(s.allowance)}</td>
          <td><b>${money(s.basic_salary + s.hra + s.allowance)}</b></td></tr>`), 'No salary structure yet. Add one to include this person in payroll.')}</section>`;

    $('[data-edit]', view)?.addEventListener('click', () => employeeForm(e));
    $('[data-salary]', view)?.addEventListener('click', () => openForm(`Revise salary · ${fullName(e)}`,
      [{ name: 'basic_salary', label: 'Basic (monthly ₹)', type: 'number' }, { name: 'hra', label: 'HRA', type: 'number' },
        { name: 'allowance', label: 'Allowance', type: 'number' }, { name: 'effective_from', label: 'Effective from', type: 'date' }],
      (body) => api(`/employees/${e.employee_id}/salary`, 'POST', body)));
    $('[data-password]', view)?.addEventListener('click', () => openForm('Change password',
      [{ name: 'current', label: 'Current password', type: 'password' }, { name: 'next', label: 'New password (8+ characters)', type: 'password' }],
      (body) => api('/password', 'POST', body)));
  },

  async org(view) {
    const list = await api('/employees');
    const active = list.filter((e) => e.status === 'Active');
    const ids = new Set(active.map((e) => e.employee_id));
    const node = (e) => {
      const reports = active.filter((r) => r.manager_id === e.employee_id);
      return html`<li><div class="node">${person(e, `${e.designation} · ${e.department_name}`)}</div>
        ${reports.length ? html`<ul>${reports.map(node)}</ul>` : ''}</li>`;
    };
    view.innerHTML = html`<header><h1>Org chart</h1></header>
      <section class="card"><ul class="tree">${active.filter((e) => !ids.has(e.manager_id)).map(node)}</ul></section>`;
  },

  async departments(view) {
    const list = await api('/departments');
    view.innerHTML = html`<header><h1>Departments</h1>${isAdmin() ? html`<button data-add>+ Add department</button>` : ''}</header>
      <div class="cards">${list.map((d) => html`<section class="card"><h3>${d.department_name}</h3>
        <p class="muted">📍 ${d.location}</p><p><b class="big">${d.headcount}</b> employees</p>
        ${isAdmin() ? html`<button class="ghost" data-edit="${d.department_id}">Edit</button>` : ''}</section>`)}</div>`;
    const form = (d) => openForm(d ? `Edit ${d.department_name}` : 'Add department', [
      { name: 'department_name', label: 'Name', value: d?.department_name },
      { name: 'location', label: 'Location', value: d?.location }],
    (body) => api(d ? `/departments/${d.department_id}` : '/departments', d ? 'PUT' : 'POST', body));
    $('[data-add]', view)?.addEventListener('click', () => form());
    view.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => form(list.find((d) => d.department_id === Number(b.dataset.edit)))));
  },

  async projects(view) {
    const [list, employees, departments] = await Promise.all([api('/projects'), api('/employees'), api('/departments')]);
    view.innerHTML = html`<header><h1>Projects</h1>${isAdmin() ? html`<button data-add>+ Add project</button>` : ''}</header>
      <div class="cards">${list.map((p) => html`<section class="card"><h3>${p.project_name}</h3>
        <p class="muted">${p.department_name} · ${fmtDate(p.start_date)} → ${p.end_date ? fmtDate(p.end_date) : 'ongoing'}</p>
        ${isAdmin() ? html`<p>Budget <b>${money(p.budget)}</b></p>` : ''}
        <div class="chips">${p.members.map((m) => html`<span class="chip">${fullName(m)}
          ${isAdmin() ? html`<button data-remove="${p.project_id}/members/${m.employee_id}" aria-label="Remove ${fullName(m)}">×</button>` : ''}</span>`)}</div>
        ${isAdmin() ? html`<button class="ghost" data-assign="${p.project_id}">Assign employee</button>
          <button class="ghost" data-edit="${p.project_id}">Edit</button>` : ''}</section>`)}</div>`;

    const form = (p) => openForm(p ? `Edit ${p.project_name}` : 'Add project', [
      { name: 'project_name', label: 'Project name', value: p?.project_name },
      { name: 'department_id', label: 'Department', value: p?.department_id, options: departments.map((d) => [d.department_id, d.department_name]) },
      { name: 'start_date', label: 'Start date', type: 'date', value: p?.start_date },
      { name: 'end_date', label: 'End date', type: 'date', value: p?.end_date, required: false },
      { name: 'budget', label: 'Budget (₹)', type: 'number', value: p?.budget }],
    (body) => api(p ? `/projects/${p.project_id}` : '/projects', p ? 'PUT' : 'POST', body));
    $('[data-add]', view)?.addEventListener('click', () => form());
    view.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => form(list.find((p) => p.project_id === Number(b.dataset.edit)))));
    view.querySelectorAll('[data-assign]').forEach((b) => (b.onclick = () => {
      const project = list.find((p) => p.project_id === Number(b.dataset.assign));
      const taken = new Set(project.members.map((m) => m.employee_id));
      openForm(`Assign to ${project.project_name}`, [{ name: 'employee_id', label: 'Employee',
        options: employees.filter((e) => e.status === 'Active' && !taken.has(e.employee_id)).map((e) => [e.employee_id, fullName(e)]) }],
      (body) => api(`/projects/${project.project_id}/members`, 'POST', body), 'Assign');
    }));
    view.querySelectorAll('[data-remove]').forEach((b) => (b.onclick = () => run(() => api(`/projects/${b.dataset.remove}`, 'DELETE'))));
  },

  async attendance(view) {
    const state = pages.attendance.state ??= { day: null, month: null, employee: null };
    const { today } = await api('/dashboard');
    state.day ??= today;
    state.month ??= today.slice(0, 7);
    const employees = isAdmin() ? await api('/employees') : [];
    const daily = isAdmin() && !state.employee;
    const [year, month] = state.month.split('-');
    const rows = await api(daily ? `/attendance?date=${state.day}`
      : `/attendance?year=${year}&month=${Number(month)}${state.employee ? `&employee_id=${state.employee}` : ''}`);
    const count = (s) => rows.filter((r) => r.status === s).length;

    view.innerHTML = html`<header><h1>Attendance</h1><div class="tools">
        ${isAdmin() ? html`<select data-employee aria-label="Employee"><option value="">Everyone (one day)</option>
          ${employees.map((e) => html`<option value="${e.employee_id}" ${String(e.employee_id) === state.employee ? new Safe('selected') : ''}>${fullName(e)}</option>`)}</select>` : ''}
        ${daily ? html`<input type="date" data-day value="${state.day}" max="${today}" aria-label="Date">`
          : html`<input type="month" data-month value="${state.month}" aria-label="Month">`}
      </div></header>
      <div class="tiles">${['Present', 'Half Day', 'Leave', 'Absent'].map((s) => html`<div class="card tile"><small>${s}</small><strong>${count(s)}</strong></div>`)}</div>
      <section class="card">${daily
        ? table(['Employee', 'In', 'Out', 'Hours', 'Status', ''], rows.map((r) => html`<tr><td>${person(r, code(r.employee_id))}</td>
            <td>${time(r.check_in)}</td><td>${time(r.check_out)}</td><td>${r.working_hours ?? '—'}</td><td>${badge(r.status)}</td>
            <td><button class="ghost" data-mark="${r.employee_id}">Mark</button></td></tr>`))
        : table(['Date', 'In', 'Out', 'Hours', 'Status'], rows.map((r) => html`<tr><td>${fmtDate(r.attendance_date)}</td>
            <td>${time(r.check_in)}</td><td>${time(r.check_out)}</td><td>${r.working_hours ?? '—'}</td><td>${badge(r.status)}</td></tr>`), 'No records for this month.')}</section>`;

    const bind = (sel, key) => $(sel, view)?.addEventListener('change', (ev) => { state[key] = ev.target.value || null; route(); });
    bind('[data-day]', 'day');
    bind('[data-month]', 'month');
    bind('[data-employee]', 'employee');
    view.querySelectorAll('[data-mark]').forEach((b) => (b.onclick = () => {
      const r = rows.find((x) => x.employee_id === Number(b.dataset.mark));
      openForm(`${fullName(r)} · ${fmtDate(state.day)}`, [
        { name: 'status', label: 'Status', value: r.status ?? 'Present', options: ['Present', 'Absent', 'Half Day', 'Leave'].map((s) => [s, s]) },
        { name: 'check_in', label: 'Check in', type: 'time', value: r.check_in?.slice(0, 5), required: false },
        { name: 'check_out', label: 'Check out', type: 'time', value: r.check_out?.slice(0, 5), required: false }],
      (body) => api('/attendance', 'PUT', { ...body, employee_id: r.employee_id, date: state.day }));
    }));
  },

  async payroll(view) {
    if (!isAdmin()) {
      const slips = await api('/payroll');
      view.innerHTML = html`<header><h1>My payslips</h1></header><section class="card">${table(['Month', 'Gross', 'Deductions', 'Net pay', 'Status', ''],
        slips.map((p) => html`<tr><td>${MONTHS[p.pay_month - 1]} ${p.pay_year}</td><td>${money(p.gross_salary)}</td><td>${money(p.total_deduction)}</td>
          <td><b>${money(p.net_salary)}</b></td><td>${badge(p.payment_status)}</td><td><a href="#/payslip/${p.payroll_id}">View</a></td></tr>`), 'No payslips yet.')}</section>`;
      return;
    }
    pages.payroll.month ??= (await api('/dashboard')).today.slice(0, 7);
    const [year, month] = pages.payroll.month.split('-').map(Number);
    const slips = await api(`/payroll?year=${year}&month=${month}`);
    const sum = (k) => slips.reduce((t, p) => t + p[k], 0);
    const pending = slips.filter((p) => p.payment_status === 'Pending').length;

    view.innerHTML = html`<header><h1>Payroll</h1><div class="tools">
        <input type="month" value="${pages.payroll.month}" aria-label="Pay period">
        <button data-generate>Run payroll</button>
        ${pending ? html`<button class="ghost" data-pay>Mark ${pending} as paid</button>` : ''}</div></header>
      <div class="tiles">
        <div class="card tile"><small>Gross</small><strong>${money(sum('gross_salary'))}</strong></div>
        <div class="card tile"><small>Deductions</small><strong>${money(sum('total_deduction'))}</strong></div>
        <div class="card tile"><small>Net pay</small><strong>${money(sum('net_salary'))}</strong></div></div>
      <section class="card">${table(['Employee', 'Gross', 'Deductions', 'Net pay', 'Status', ''],
        slips.map((p) => html`<tr><td>${person(p, p.designation)}</td><td>${money(p.gross_salary)}</td><td>${money(p.total_deduction)}</td>
          <td><b>${money(p.net_salary)}</b></td><td>${badge(p.payment_status)}</td>
          <td><a href="#/payslip/${p.payroll_id}">Payslip</a>
          ${p.payment_status === 'Pending' ? html` <button class="link" data-delete="${p.payroll_id}">Delete</button>` : ''}</td></tr>`),
        'Payroll has not been run for this month. Click “Run payroll”.')}</section>`;

    $('input[type=month]', view).onchange = (ev) => { if (ev.target.value) { pages.payroll.month = ev.target.value; route(); } };
    $('[data-generate]', view).onclick = () => run(async () => {
      const r = await api('/payroll/generate', 'POST', { month, year });
      toast(`${r.created} created, ${r.existing} already existed${r.noSalary ? `, ${r.noSalary} without salary` : ''}`);
    });
    $('[data-pay]', view)?.addEventListener('click', () => {
      if (confirm(`Mark ${pending} payslips as paid?`)) run(() => api('/payroll/pay', 'POST', { month, year }));
    });
    view.querySelectorAll('[data-delete]').forEach((b) => (b.onclick = () => run(() => api(`/payroll/${b.dataset.delete}`, 'DELETE'))));
  },

  async payslip(view, id) {
    const p = await api(`/payroll/${id}`);
    const line = (k, v) => html`<tr><td>${k}</td><td class="num">${money(v)}</td></tr>`;
    view.innerHTML = html`<header class="noprint"><a href="#/payroll">← Back</a><button data-print>Print / Save PDF</button></header>
      <section class="card payslip"><h2>PeopleDesk · Payslip</h2><p class="muted">${MONTHS[p.pay_month - 1]} ${p.pay_year}</p>
        <dl><dt>Employee</dt><dd>${fullName(p)} (${code(p.employee_id)})</dd><dt>Designation</dt><dd>${p.designation}</dd>
          <dt>Department</dt><dd>${p.department_name}</dd><dt>Status</dt><dd>${p.payment_status}${p.payment_date ? ` on ${fmtDate(p.payment_date)}` : ''}</dd></dl>
        <div class="two">
          <table><thead><tr><th>Earnings</th><th></th></tr></thead><tbody>${line('Basic salary', p.basic_salary)}${line('HRA', p.hra)}${line('Allowance', p.allowance)}
            <tr class="total"><td>Gross</td><td class="num">${money(p.gross_salary)}</td></tr></tbody></table>
          <table><thead><tr><th>Deductions</th><th></th></tr></thead><tbody>${p.deductions.map((d) => line(d.deduction_type, d.amount))}
            <tr class="total"><td>Total</td><td class="num">${money(p.total_deduction)}</td></tr></tbody></table>
        </div>
        <p class="net">Net pay <b>${money(p.net_salary)}</b></p></section>`;
    $('[data-print]', view).onclick = () => print();
  },
};

async function employeeForm(e) {
  const [departments, employees] = await Promise.all([api('/departments'), api('/employees')]);
  const f = (name, label, extra = {}) => ({ name, label, value: e?.[name], ...extra });
  openForm(e ? `Edit ${fullName(e)}` : 'Add employee', [
    f('first_name', 'First name'), f('last_name', 'Last name'), f('email', 'Email', { type: 'email' }),
    f('dob', 'Date of birth', { type: 'date' }),
    f('gender', 'Gender', { options: ['Female', 'Male', 'Other'].map((g) => [g, g]) }),
    { name: 'phones', label: 'Phone numbers (comma separated)', value: e?.phones.join(', '), required: false },
    f('designation', 'Designation'), f('joining_date', 'Joining date', { type: 'date' }),
    f('department_id', 'Department', { options: departments.map((d) => [d.department_id, d.department_name]) }),
    f('manager_id', 'Reports to', { required: false, options: [['', '— None —'],
      ...employees.filter((x) => x.employee_id !== e?.employee_id && x.status === 'Active').map((x) => [x.employee_id, fullName(x)])] }),
    f('street', 'Street', { required: false }), f('city', 'City', { required: false }),
    f('state', 'State', { required: false }), f('pin_code', 'PIN code', { required: false }),
    ...(e ? [f('status', 'Status', { options: [['Active', 'Active'], ['Inactive', 'Inactive']] })] : []),
  ], async (body) => {
    await api(e ? `/employees/${e.employee_id}` : '/employees', e ? 'PUT' : 'POST', body);
    if (!e) alert('Employee added. Their temporary password is Welcome@123.\nNext: open their profile and add a salary.');
  });
}

// ---------- shell and routing ----------
async function run(action) {
  try {
    await action();
    await route();
  } catch (e) {
    toast(e.message, true);
  }
}

async function route() {
  if (!me) return;
  const [name = 'dashboard', id] = location.hash.slice(2).split('/').filter(Boolean);
  const page = pages[name] ? name : 'dashboard';
  const links = [['dashboard', '🏠', 'Home'], ['employees', '👥', isAdmin() ? 'Employees' : 'Directory'],
    ...(isAdmin() ? [] : [['employee', '👤', 'My profile']]), ['org', '🌳', 'Org chart'], ['departments', '🏢', 'Departments'],
    ['projects', '📁', 'Projects'], ['attendance', '🕘', 'Attendance'], ['payroll', '💰', isAdmin() ? 'Payroll' : 'Payslips']];
  if (!$('main', root)) {
    root.innerHTML = html`<div class="shell"><aside><div class="brand">People<span>Desk</span></div><nav></nav>
      <div class="who">${person(me, isAdmin() ? 'HR admin' : me.designation)}<button class="ghost" data-logout>Sign out</button></div></aside><main></main></div>`;
    $('[data-logout]', root).onclick = async () => { await api('/logout', 'POST', {}); me = null; location.hash = ''; showLogin(); };
  }
  $('nav', root).innerHTML = html`${links.map(([key, icon, label]) => html`<a href="#/${key}" class="${key === page ? 'active' : ''}"><i>${icon}</i>${label}</a>`)}`;
  const view = document.createElement('div');
  try {
    await pages[page](view, id);
  } catch (e) {
    view.innerHTML = html`<p class="empty">${e.message}</p>`;
  }
  $('main', root)?.replaceChildren(view);
}

function showLogin() {
  modal.close();
  root.innerHTML = html`<div class="login"><section class="hero"><div class="brand">People<span>Desk</span></div>
      <h1>Employee and Payroll Management System</h1></section>
    <form class="card"><h2>Sign in</h2>
      ${field({ name: 'email', label: 'Work email', type: 'email' })}${field({ name: 'password', label: 'Password', type: 'password' })}
      <p class="error"></p><button>Sign in</button></form></div>`;
  $('form', root).onsubmit = async (ev) => {
    ev.preventDefault();
    try {
      await api('/login', 'POST', Object.fromEntries(new FormData(ev.target)));
      await start();
    } catch (e) {
      $('.error', root).textContent = e.message;
    }
  };
}

async function start() {
  try {
    me = await api('/me');
  } catch {
    return showLogin();
  }
  root.innerHTML = '';
  pages.attendance.state = pages.payroll.month = undefined;
  await route();
}

addEventListener('hashchange', route);
start();
