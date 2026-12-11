(() => {
  const root = document.getElementById('app');
  const config = window.APP_CONFIG || {};
  const configured = Boolean(config.supabaseUrl && config.supabaseAnonKey);
  const currency = 'PKR';
  const today = () => new Date().toISOString().slice(0, 10);
  const uid = () => crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
  let session = JSON.parse(localStorage.getItem('gk-session') || 'null');
  let state = { page: 'overview', contacts: [], loans: [], user: session?.user || null, busy: false, report: { person: 'all', from: '', to: '' } };
  let modal = null;

  const money = value => new Intl.NumberFormat('en-PK', { style: 'currency', currency, maximumFractionDigits: 0 }).format(Number(value || 0));
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const initials = name => String(name || '?').trim().split(/\s+/).slice(0, 2).map(s => s[0] || '').join('').toUpperCase();
  const isSupabase = () => configured && Boolean(session?.access_token);
  const demoKey = 'gk-demo-data';
  const seed = () => ({
    contacts: [{ id: 'c1', name: 'Ayesha Khan', phone: '0300 1234567', email: '' }, { id: 'c2', name: 'Bilal Ahmed', phone: '0312 7654321', email: '' }, { id: 'c3', name: 'Hamza Ali', phone: '0333 5550142', email: '' }],
    loans: [
      { id: 'l1', person_name: 'Ayesha Khan', direction: 'given', amount: 42000, purpose: 'Shop inventory', loan_date: daysAgo(18), due_date: daysAgo(-12), terms: 'Pay back in two parts', edit_access: 'both', status: 'open', repayments: [{ id: 'r1', amount: 10000, payment_date: daysAgo(7) }], disputes: [] },
      { id: 'l2', person_name: 'Bilal Ahmed', direction: 'taken', amount: 28000, purpose: 'Laptop repair', loan_date: daysAgo(11), due_date: daysAgo(19), terms: '', edit_access: 'creator', status: 'open', repayments: [], disputes: [] },
      { id: 'l3', person_name: 'Hamza Ali', direction: 'given', amount: 15000, purpose: 'Travel expenses', loan_date: daysAgo(41), due_date: '', terms: '', edit_access: 'both', status: 'settled', repayments: [{ id: 'r2', amount: 15000, payment_date: daysAgo(22) }], disputes: [] },
      { id: 'l4', person_name: 'Ayesha Khan', direction: 'taken', amount: 8000, purpose: 'Medical bill', loan_date: daysAgo(4), due_date: '', terms: 'Return next month', edit_access: 'both', status: 'open', repayments: [], disputes: [] }
    ]
  });
  function daysAgo(n) { const d = new Date(); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10); }
  function demoData() { try { return JSON.parse(localStorage.getItem(demoKey)) || seed(); } catch { return seed(); } }
  function saveDemo(data) { localStorage.setItem(demoKey, JSON.stringify(data)); }
  async function renewSession() {
    if (!session?.refresh_token) return false;
    const response=await fetch(`${config.supabaseUrl.replace(/\/$/,'')}/auth/v1/token?grant_type=refresh_token`,{method:'POST',headers:{apikey:config.supabaseAnonKey,'Content-Type':'application/json'},body:JSON.stringify({refresh_token:session.refresh_token})});
    const next=await response.json().catch(()=>null); if(!response.ok||!next?.access_token) return false;
    session=next; state.user=next.user||state.user; localStorage.setItem('gk-session',JSON.stringify(session)); return true;
  }
  async function api(path, options = {}) {
    if(session?.expires_at && session.expires_at < Math.floor(Date.now()/1000)+60 && !path.startsWith('/auth/v1/token')) await renewSession();
    const headers = { apikey: config.supabaseAnonKey, Authorization: `Bearer ${session?.access_token || config.supabaseAnonKey}`, 'Content-Type': 'application/json', ...(options.headers || {}) };
    const response = await fetch(`${config.supabaseUrl.replace(/\/$/, '')}${path}`, { ...options, headers });
    const body = response.status === 204 ? null : await response.json().catch(() => null);
    if (!response.ok) throw new Error(body?.msg || body?.message || body?.hint || body?.error_description || body?.error || 'Could not complete that request.');
    return body;
  }
  async function refreshData() {
    if (!isSupabase()) { const data = demoData(); state.contacts = data.contacts; state.loans = data.loans; return; }
    const [contacts, loans, repayments, disputes] = await Promise.all([
      api('/rest/v1/contacts?select=*&order=name.asc'), api('/rest/v1/loans?select=*&order=loan_date.desc'),
      api('/rest/v1/repayments?select=*'), api('/rest/v1/disputes?select=*')
    ]);
    state.contacts = contacts;
    state.loans = loans.map(loan => {
      const isOwner = loan.user_id === state.user?.id;
      return { ...loan, direction: isOwner ? loan.direction : (loan.direction === 'given' ? 'taken' : 'given'), person_name: isOwner ? loan.person_name : (loan.created_by_name || loan.person_name), repayments: repayments.filter(r => r.loan_id === loan.id), disputes: disputes.filter(d => d.loan_id === loan.id), canEdit: isOwner || loan.edit_access === 'both', isOwner };
    });
  }
  async function persistDemo() { saveDemo({ contacts: state.contacts, loans: state.loans }); }
  function remaining(loan) { return Math.max(0, Number(loan.amount || 0) - (loan.repayments || []).reduce((n, r) => n + Number(r.amount || 0), 0)); }
  function totals(loans = state.loans) { return loans.reduce((sum, loan) => { const value = remaining(loan); if (loan.status === 'settled' || value <= 0) return sum; sum[loan.direction === 'given' ? 'receive' : 'pay'] += value; return sum; }, { receive: 0, pay: 0 }); }
  function personSummary(loans) {
    const people = new Map();
    loans.forEach(loan => { const name = loan.person_name || state.contacts.find(c => c.id === loan.contact_id)?.name || 'Unknown contact'; const item = people.get(name) || { name, give: 0, owe: 0, count: 0 }; const amount = remaining(loan); if (loan.status !== 'settled') item[loan.direction === 'given' ? 'give' : 'owe'] += amount; item.count++; people.set(name, item); });
    return [...people.values()].sort((a, b) => b.give + b.owe - a.give - a.owe);
  }
  function pageTitle() { return ({ overview: ['Your money, at a glance', 'A clear picture of what you’ve lent and borrowed.'], loans: ['Loan records', 'Every loan, repayment, and remaining balance.'], contacts: ['People', 'Keep your loan contacts together.'], reports: ['Reports', 'See balances and how they change over time.'] })[state.page]; }
  function navItems() { return [['overview', '◫', 'Overview'], ['loans', '⇄', 'Loans'], ['contacts', '♙', 'People'], ['reports', '▥', 'Reports']]; }
  function render() {
    if (configured && !session?.access_token && !state.demo) return renderAuth();
    const [title, sub] = pageTitle();
    const nav = navItems().map(([id, icon, label]) => `<button class="${state.page === id ? 'active' : ''}" data-page="${id}"><span class="nav-icon">${icon}</span>${label}</button>`).join('');
    const name = escapeHtml(state.user?.user_metadata?.full_name || state.user?.email?.split('@')[0] || 'Demo account');
    root.innerHTML = `<div class="shell"><aside class="sidebar"><div class="brand"><span class="brand-mark">گ</span> Gareeb Khata</div><nav class="nav">${nav}</nav><div class="side-bottom"><div class="sync-pill">${isSupabase() ? '✓ Synced with Supabase' : '◉ Demo data stays on this device'}</div><button class="side-action" data-action="settings">⚙️ &nbsp; Settings</button><div class="profile"><div class="avatar">${initials(name)}</div><div><strong>${name}</strong><br><small>${isSupabase() ? escapeHtml(state.user.email || '') : 'Local demo'}</small></div></div></div></aside><main><header class="topline"><div><div class="eyebrow">${state.page === 'overview' ? 'Your loan book' : 'Gareeb Khata'}</div><h1 class="title">${title}</h1><p class="subtitle">${sub}</p></div><div class="actions"><button class="button" data-action="new-person">+ Add person</button><button class="button primary" data-action="new-loan">+ Record a loan</button></div></header>${state.demo && configured ? `<div class="notice">You’re in local demo mode. Sign in whenever you’re ready to sync across devices.</div>` : ''}${state.page === 'overview' ? renderOverview() : state.page === 'loans' ? renderLoans() : state.page === 'contacts' ? renderContacts() : renderReports()}<div class="mobile-nav">${navItems().map(([id, icon, label]) => `<button class="${state.page === id ? 'active' : ''}" data-page="${id}"><span>${icon}</span>${label}</button>`).join('')}<button data-action="settings"><span>⚙️</span>Settings</button></div></main></div>${modal ? renderModal() : ''}`;
  }
  function renderAuth() {
    root.innerHTML = `<div class="auth-screen"><section class="auth-card"><div class="brand"><span class="brand-mark">گ</span> Gareeb Khata</div><div class="eyebrow">Your personal loan book</div><h1>${state.authMode === 'signup' ? 'Create your account' : 'Welcome back'}</h1><p>Keep track of money lent, borrowed, and paid back.</p><form class="form" id="auth-form">${state.authMode === 'signup' ? '<div class="field"><label>Your name</label><input name="name" required autocomplete="name" placeholder="e.g. Ayesha Khan"></div>' : ''}<div class="field"><label>Email address</label><input name="email" type="email" required autocomplete="email" placeholder="you@example.com"></div><div class="field"><label>Password</label><input name="password" type="password" required minlength="6" autocomplete="current-password" placeholder="At least 6 characters"></div><div class="form-error" id="auth-error">${escapeHtml(state.authMessage||'')}</div><button class="button primary" type="submit">${state.authMode === 'signup' ? 'Create account' : 'Sign in'}</button></form><p style="margin:18px 0 0;text-align:center"><button class="row-action" data-action="auth-toggle">${state.authMode === 'signup' ? 'Already have an account? Sign in' : 'New here? Create an account'}</button></p><div style="text-align:center;margin-top:16px"><button class="button ghost" data-action="demo">Explore demo first</button></div></section></div>`;
  }
  function renderStats() { const t = totals(); const balance = t.receive - t.pay; return `<section class="cards"><article class="stat"><div class="stat-label">Net balance</div><div class="stat-value">${money(Math.abs(balance))}</div><div class="stat-note">${balance >= 0 ? 'More owed to you than you owe' : 'More you owe than is owed to you'}</div></article><article class="stat receive"><div class="stat-label">Owed to you</div><div class="stat-value">${money(t.receive)}</div><div class="stat-note">Across ${state.loans.filter(l => l.status !== 'settled' && l.direction === 'given').length} open loans</div></article><article class="stat pay"><div class="stat-label">You owe</div><div class="stat-value">${money(t.pay)}</div><div class="stat-note">Across ${state.loans.filter(l => l.status !== 'settled' && l.direction === 'taken').length} open loans</div></article></section>`; }
  function renderOverview() {
    const people = personSummary(state.loans).slice(0, 5); const recent = [...state.loans].sort((a,b)=>(b.loan_date||'').localeCompare(a.loan_date||'')).slice(0,5);
    return `${renderStats()}<div class="section-head"><h2>Recent activity</h2><button class="row-action" data-page="loans">See all loans →</button></div>${renderLoanTable(recent)}<div class="section-head"><h2>By person</h2><button class="row-action" data-page="reports">View report →</button></div>${people.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Person</th><th>Owed to you</th><th>You owe</th><th>Open records</th></tr></thead><tbody>${people.map(p=>`<tr><td><div class="person-cell"><span class="person-dot">${initials(p.name)}</span>${escapeHtml(p.name)}</div></td><td class="amount positive">${money(p.give)}</td><td class="amount negative">${money(p.owe)}</td><td>${p.count}</td></tr>`).join('')}</tbody></table></div>` : empty('No people yet','Add a person when you record a loan.')}`;
  }
  function renderLoanTable(loans) {
    if (!loans.length) return empty('No loan records yet','Record money you gave or borrowed to get started.');
    return `<div class="table-wrap"><table class="table"><thead><tr><th>Person</th><th>Purpose</th><th>Date</th><th>Remaining</th><th>Status</th><th></th></tr></thead><tbody>${loans.map(loan=>`<tr><td><div class="person-cell"><span class="person-dot">${initials(loan.person_name)}</span><span>${escapeHtml(loan.person_name || 'Contact')}<small style="display:block;color:#87928c;font-weight:500">${loan.direction === 'given' ? 'You lent' : 'You borrowed'}</small></span></div></td><td>${escapeHtml(loan.purpose || '—')}</td><td>${formatDate(loan.loan_date)}</td><td class="amount ${loan.direction === 'given' ? 'positive' : 'negative'}">${money(remaining(loan))}</td><td><span class="badge ${loan.status}">${loan.status === 'settled' ? 'Settled' : loan.disputes?.some(d=>d.status==='open') ? 'Disputed' : 'Open'}</span></td><td><button class="row-action" data-action="loan-details" data-id="${escapeHtml(loan.id)}">Open</button></td></tr>`).join('')}</tbody></table></div>`;
  }
  function renderLoans() { return `<section class="cards" style="margin-top:0">${renderStats().replace(/^<section class="cards">|<\/section>$/g,'')}</section><div class="section-head"><h2>All records</h2><div class="filters"><select id="loan-filter"><option value="all">All records</option><option value="open">Open only</option><option value="settled">Settled</option><option value="given">Money lent</option><option value="taken">Money borrowed</option></select></div></div><div id="loan-list">${renderLoanTable(state.loans)}</div>`; }
  function renderContacts() { return `<div class="section-head"><h2>Your people</h2><button class="button primary" data-action="new-person">+ Add person</button></div>${state.contacts.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Name</th><th>Phone</th><th>Email</th><th>Open balance</th><th></th></tr></thead><tbody>${state.contacts.map(c=>{ const t=totals(state.loans.filter(l=>l.contact_id===c.id || l.person_name===c.name)); return `<tr><td><div class="person-cell"><span class="person-dot">${initials(c.name)}</span>${escapeHtml(c.name)}</div></td><td>${escapeHtml(c.phone||'—')}</td><td>${escapeHtml(c.email||'—')}</td><td><span class="positive">${money(t.receive)}</span><span class="muted"> / </span><span class="negative">${money(t.pay)}</span></td><td><button class="row-action" data-action="person-edit" data-id="${escapeHtml(c.id)}">Edit</button></td></tr>`}).join('')}</tbody></table></div>` : empty('Your people will show up here','Add a person so you can record loans with them.')}`; }
  function filteredReportLoans() { return state.loans.filter(l => (state.report.person==='all' || l.person_name===state.report.person) && (!state.report.from || l.loan_date>=state.report.from) && (!state.report.to || l.loan_date<=state.report.to)); }
  function renderReports() {
    const loans=filteredReportLoans(), t=totals(loans), people=personSummary(loans); const months=lastSixMonths();
    const vals=months.map(m=>({ ...m, give:loans.filter(l=>l.direction==='given' && l.loan_date?.slice(0,7)===m.key).reduce((n,l)=>n+Number(l.amount),0), owe:loans.filter(l=>l.direction==='taken' && l.loan_date?.slice(0,7)===m.key).reduce((n,l)=>n+Number(l.amount),0) })); const max=Math.max(1,...vals.flatMap(v=>[v.give,v.owe]));
    return `<div class="filters" style="margin:22px 0"><select id="report-person"><option value="all">All people</option>${[...new Set(state.loans.map(l=>l.person_name))].filter(Boolean).map(n=>`<option ${state.report.person===n?'selected':''}>${escapeHtml(n)}</option>`).join('')}</select><input type="date" id="report-from" value="${state.report.from}" aria-label="From date"><input type="date" id="report-to" value="${state.report.to}" aria-label="To date"><button class="button" data-action="clear-report">Clear dates</button></div><section class="cards"><article class="stat receive"><div class="stat-label">Total lent</div><div class="stat-value">${money(t.receive)}</div><div class="stat-note">Outstanding amount</div></article><article class="stat pay"><div class="stat-label">Total borrowed</div><div class="stat-value">${money(t.pay)}</div><div class="stat-note">Outstanding amount</div></article><article class="stat"><div class="stat-label">Records in period</div><div class="stat-value">${loans.length}</div><div class="stat-note">${people.length} ${people.length===1?'person':'people'}</div></article></section><div class="two-col"><section class="panel"><h3>Loan activity</h3><p>Amounts recorded over the last six months</p><div class="chart">${vals.map(v=>`<div class="bar-group"><div class="bar-pair"><div class="bar" title="Lent ${money(v.give)}" style="height:${Math.max(3,v.give/max*100)}%"></div><div class="bar borrow" title="Borrowed ${money(v.owe)}" style="height:${Math.max(3,v.owe/max*100)}%"></div></div>${v.label}</div>`).join('')}</div><div class="legend"><span>Money lent</span><span>Money borrowed</span></div></section><section class="panel"><h3>By person</h3><p>Outstanding balances</p>${people.length ? `<div style="margin-top:14px">${people.map(p=>`<div style="display:flex;justify-content:space-between;gap:12px;padding:12px 0;border-bottom:1px solid var(--line)"><strong>${escapeHtml(p.name)}</strong><span><b class="positive">${money(p.give)}</b> <span class="muted">lent · </span><b class="negative">${money(p.owe)}</b></span></div>`).join('')}</div>` : '<div class="empty">No loan activity for this selection.</div>'}</section></div><div class="section-head"><h2>Included records</h2><button class="button" data-action="export-report">Download CSV</button></div>${renderLoanTable(loans)}</section>`;
  }
  function lastSixMonths() { const arr=[]; for(let i=5;i>=0;i--){const d=new Date();d.setDate(1);d.setMonth(d.getMonth()-i);arr.push({key:d.toISOString().slice(0,7),label:d.toLocaleDateString('en',{month:'short'})})} return arr; }
  function formatDate(value) { if (!value) return '—'; return new Date(`${value}T00:00:00`).toLocaleDateString('en-PK',{day:'numeric',month:'short',year:'numeric'}); }
  function empty(title, hint) { return `<div class="table-wrap empty"><strong>${title}</strong>${hint}<div style="margin-top:16px"><button class="button primary" data-action="new-loan">Record a loan</button></div></div>`; }
  function renderModal() {
    const editLoan=modal.id && state.loans.find(l=>l.id===modal.id); const selectedId=editLoan?.contact_id||state.contacts.find(c=>c.name===editLoan?.person_name)?.id||''; const people=state.contacts.map(c=>`<option value="${escapeHtml(c.id)}" ${c.id===selectedId?'selected':''}>${escapeHtml(c.name)}</option>`).join(''); const detachedPerson=editLoan&&!state.contacts.some(c=>c.id===selectedId)?`<option value="${escapeHtml(selectedId)}" selected>${escapeHtml(editLoan.person_name)}</option>`:'';
    if (modal.type==='loan') { const loan=editLoan; return `<div class="overlay" data-action="close-overlay"><section class="modal"><div class="modal-head"><h2>${loan?'Edit loan':'Record a loan'}</h2><button class="close" data-action="close-modal">×</button></div><form class="form" id="loan-form" data-id="${loan?.id||''}"><div class="tabs"><button type="button" data-direction="given" class="${!loan||loan.direction==='given'?'active':''}">I lent money</button><button type="button" data-direction="taken" class="${loan?.direction==='taken'?'active':''}">I borrowed</button></div><input type="hidden" name="direction" value="${loan?.direction||'given'}"><div class="field"><label>Person</label><div style="display:flex;gap:8px"><select name="contact_id" required style="flex:1"><option value="">Choose a person</option>${detachedPerson}${people}</select><button type="button" class="button" data-action="new-person">+</button></div></div><div class="form-grid"><div class="field"><label>Amount (PKR)</label><input name="amount" type="number" min="1" step="1" required placeholder="0" value="${loan?.amount||''}"></div><div class="field"><label>Date</label><input name="loan_date" type="date" required value="${loan?.loan_date||today()}"></div></div><div class="field"><label>Purpose</label><input name="purpose" maxlength="120" placeholder="What was the loan for?" value="${escapeHtml(loan?.purpose||'')}"></div><div class="form-grid"><div class="field"><label>Due date (optional)</label><input name="due_date" type="date" value="${loan?.due_date||''}"></div><div class="field"><label>Who can edit?</label><select name="edit_access"><option value="creator" ${loan?.edit_access==='creator'?'selected':''}>Only me</option><option value="both" ${loan?.edit_access==='both'?'selected':''}>Both people</option></select></div></div><div class="field"><label>Terms (optional)</label><textarea name="terms" maxlength="500" placeholder="Payment plan or other details">${escapeHtml(loan?.terms||'')}</textarea></div><div class="form-error" id="form-error"></div><div style="display:flex;justify-content:flex-end;gap:8px"><button type="button" class="button" data-action="close-modal">Cancel</button><button class="button primary" type="submit">${loan?'Save changes':'Save loan'}</button></div></form></section></div>`; }
    if (modal.type==='person') { const p=modal.id && state.contacts.find(c=>c.id===modal.id); return `<div class="overlay" data-action="close-overlay"><section class="modal" style="max-width:440px"><div class="modal-head"><h2>${p?'Edit person':'Add a person'}</h2><button class="close" data-action="close-modal">×</button></div><form class="form" id="person-form" data-id="${p?.id||''}"><div class="field"><label>Name</label><input name="name" required maxlength="100" value="${escapeHtml(p?.name||'')}" placeholder="Full name"></div><div class="field"><label>Phone (optional)</label><input name="phone" type="tel" maxlength="40" value="${escapeHtml(p?.phone||'')}" placeholder="03xx xxxxxxx"></div><div class="field"><label>Email (optional)</label><input name="email" type="email" maxlength="254" value="${escapeHtml(p?.email||'')}" placeholder="For matching with their account"></div><div class="form-error" id="form-error"></div><div style="display:flex;justify-content:flex-end;gap:8px"><button type="button" class="button" data-action="close-modal">Cancel</button><button class="button primary" type="submit">Save person</button></div></form></section></div>`; }
    if (modal.type==='repayment') { const l=state.loans.find(x=>x.id===modal.id); return `<div class="overlay" data-action="close-overlay"><section class="modal" style="max-width:440px"><div class="modal-head"><h2>Record repayment</h2><button class="close" data-action="close-modal">×</button></div><p style="color:var(--muted);font-size:14px;margin:-6px 0 18px">${escapeHtml(l?.person_name)} has ${money(remaining(l))} remaining.</p><form class="form" id="repayment-form" data-id="${l.id}"><div class="field"><label>Amount (PKR)</label><input name="amount" type="number" min="1" max="${remaining(l)}" required placeholder="0"></div><div class="field"><label>Payment date</label><input name="payment_date" type="date" value="${today()}" required></div><div class="form-error" id="form-error"></div><div style="display:flex;justify-content:flex-end;gap:8px"><button type="button" class="button" data-action="close-modal">Cancel</button><button class="button primary">Save repayment</button></div></form></section></div>`; }
    if (modal.type==='dispute') { const l=state.loans.find(x=>x.id===modal.id); return `<div class="overlay" data-action="close-overlay"><section class="modal" style="max-width:440px"><div class="modal-head"><h2>Raise a dispute</h2><button class="close" data-action="close-modal">×</button></div><p style="color:var(--muted);font-size:14px;margin:-6px 0 18px">Tell us what looks wrong with the ${escapeHtml(l?.person_name)} record.</p><form class="form" id="dispute-form" data-id="${l.id}"><div class="field"><label>What needs correcting?</label><textarea name="reason" required maxlength="700" placeholder="Describe the issue"></textarea></div><div class="form-error" id="form-error"></div><div style="display:flex;justify-content:flex-end;gap:8px"><button type="button" class="button" data-action="close-modal">Cancel</button><button class="button primary">Submit dispute</button></div></form></section></div>`; }
    if (modal.type==='details') { const l=state.loans.find(x=>x.id===modal.id); if(!l)return ''; const disputed=l.disputes?.find(d=>d.status==='open'); return `<div class="overlay" data-action="close-overlay"><section class="modal"><div class="modal-head"><h2>Loan with ${escapeHtml(l.person_name)}</h2><button class="close" data-action="close-modal">×</button></div><div class="cards" style="grid-template-columns:1fr 1fr;margin-top:0"><div class="stat"><div class="stat-label">Original amount</div><div class="stat-value" style="font-size:21px">${money(l.amount)}</div></div><div class="stat"><div class="stat-label">Remaining</div><div class="stat-value" style="font-size:21px">${money(remaining(l))}</div></div></div><p class="muted" style="font-size:14px;line-height:1.7"><b>${l.direction==='given'?'You lent':'You borrowed'}</b> · ${escapeHtml(l.purpose||'No purpose noted')}<br>Recorded ${formatDate(l.loan_date)}${l.due_date?` · Due ${formatDate(l.due_date)}`:''}<br>${escapeHtml(l.terms||'No additional terms.')}</p>${disputed?`<div class="notice">Dispute: ${escapeHtml(disputed.reason)}<br><small>Submitted ${formatDate(disputed.raised_on)}</small></div>`:''}<div class="section-head"><h2>Repayment history</h2></div>${l.repayments?.length?`<div>${l.repayments.map(r=>`<div style="padding:10px 0;border-bottom:1px solid var(--line);display:flex;justify-content:space-between"><span>${formatDate(r.payment_date)}</span><b class="positive">${money(r.amount)}</b></div>`).join('')}</div>`:'<p class="muted" style="font-size:13px">No repayments recorded.</p>'}<div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:22px"><button class="button primary" data-action="repayment" data-id="${l.id}" ${remaining(l)<=0?'disabled':''}>+ Repayment</button>${l.canEdit!==false?`<button class="button" data-action="edit-loan" data-id="${l.id}">Edit record</button>`:''}<button class="button" data-action="dispute" data-id="${l.id}">Raise dispute</button>${disputed?`<button class="button" data-action="resolve-dispute" data-id="${disputed.id}">Close dispute</button>`:''}</div></section></div>`; }
    if (modal.type==='settings') return `<div class="overlay" data-action="close-overlay"><section class="modal" style="max-width:440px"><div class="modal-head"><h2>Settings</h2><button class="close" data-action="close-modal">×</button></div><div class="notice ${configured?'good':''}">${configured?'Supabase is configured. Your records sync to your account.':'Supabase is not set up yet. You can use demo mode now and connect your project later.'}</div><p style="font-size:13px;color:var(--muted);line-height:1.6;margin:18px 0">Install on mobile from your browser menu using “Add to Home Screen” or “Install app”. On desktop, open in Chrome or Edge and choose “Install”.</p><div style="display:flex;gap:8px;flex-wrap:wrap">${state.demo&&configured?'<button class="button primary" data-action="sync-login">Sign in to sync</button>':''}${isSupabase()?'<button class="button danger" data-action="signout">Sign out</button>':''}<button class="button" data-action="close-modal">Done</button></div></section></div>`;
    return '';
  }
  function closeModal() { modal=null; render(); }
  function showToast(text) { const old=document.querySelector('.toast'); old?.remove(); const node=document.createElement('div');node.className='toast';node.textContent=text;document.body.append(node);setTimeout(()=>node.remove(),2600); }
  async function saveContact(data, id) {
    const row={owner_id:state.user?.id,name:data.name.trim(),phone:data.phone.trim()||null,email:data.email.trim()||null};
    if(isSupabase()) { if(id) await api(`/rest/v1/contacts?id=eq.${encodeURIComponent(id)}`,{method:'PATCH',body:JSON.stringify(row),headers:{Prefer:'return=minimal'}}); else await api('/rest/v1/contacts',{method:'POST',body:JSON.stringify(row),headers:{Prefer:'return=representation'}}); await refreshData(); }
    else { if(id) Object.assign(state.contacts.find(c=>c.id===id),row); else state.contacts.push({id:uid(),...row}); await persistDemo(); }
  }
  async function saveLoan(data, id) {
    const existing=id && state.loans.find(l=>l.id===id);
    const contact=state.contacts.find(c=>c.id===data.contact_id); if(!contact && existing?.isOwner!==false) throw new Error('Add or choose a person first.');
    const paid=existing?.repayments?.reduce((n,r)=>n+Number(r.amount||0),0)||0;
    if(Number(data.amount)<paid) throw new Error(`The amount cannot be less than the ${money(paid)} already repaid.`);
    const direction=existing?.isOwner===false ? (data.direction==='given'?'taken':'given') : data.direction;
    const row={contact_id:existing?.isOwner===false?existing.contact_id:contact.id,person_name:existing?.isOwner===false?existing.person_name:contact.name,direction,amount:Number(data.amount),purpose:data.purpose.trim(),loan_date:data.loan_date,due_date:data.due_date||null,terms:data.terms.trim(),edit_access:data.edit_access,status:Number(data.amount)===paid?'settled':'open'};
    if(isSupabase()) { if(id) await api(`/rest/v1/loans?id=eq.${encodeURIComponent(id)}`,{method:'PATCH',body:JSON.stringify(row),headers:{Prefer:'return=minimal'}}); else { row.user_id=state.user.id; row.created_by_name=state.user.user_metadata?.full_name||state.user.email?.split('@')[0]||''; if(contact.email){const found=await api('/rest/v1/rpc/lookup_user_by_email',{method:'POST',body:JSON.stringify({lookup_email:contact.email})});row.counterparty_user_id=found||null;} await api('/rest/v1/loans',{method:'POST',body:JSON.stringify(row),headers:{Prefer:'return=minimal'}}); } await refreshData(); }
    else { if(id){const l=state.loans.find(x=>x.id===id);Object.assign(l,row);}else state.loans.unshift({id:uid(),...row,repayments:[],disputes:[]});await persistDemo(); }
  }
  async function recordRepayment(id,data) {
    const l=state.loans.find(x=>x.id===id), amount=Number(data.amount); if(amount>remaining(l)) throw new Error('The repayment cannot be greater than the remaining balance.');
    if(isSupabase()) { await api('/rest/v1/repayments',{method:'POST',body:JSON.stringify({loan_id:id,amount,payment_date:data.payment_date}),headers:{Prefer:'return=minimal'}}); await refreshData(); }
    else { l.repayments.push({id:uid(),amount,payment_date:data.payment_date}); if(remaining(l)===0)l.status='settled'; await persistDemo(); }
  }
  async function addDispute(id,reason) { if(isSupabase()){await api('/rest/v1/disputes',{method:'POST',body:JSON.stringify({loan_id:id,reason,status:'open'}),headers:{Prefer:'return=minimal'}});await refreshData();}else{state.loans.find(l=>l.id===id).disputes.push({id:uid(),reason,status:'open',raised_on:today()});await persistDemo();} }
  async function resolveDispute(id) { const resolution=prompt('How was this record resolved?'); if(!resolution)return; if(isSupabase()) await api(`/rest/v1/disputes?id=eq.${encodeURIComponent(id)}`,{method:'PATCH',body:JSON.stringify({status:'resolved',resolution}),headers:{Prefer:'return=minimal'}}); else {const d=state.loans.flatMap(l=>l.disputes).find(x=>x.id===id);d.status='resolved';d.resolution=resolution;} await refreshData();render();showToast('Dispute closed'); }
  function exportCsv() { const rows=[['Person','Direction','Amount','Repaid','Remaining','Purpose','Date','Due date','Status'],...filteredReportLoans().map(l=>[l.person_name,l.direction,l.amount,l.amount-remaining(l),remaining(l),l.purpose,l.loan_date,l.due_date||'',l.status])];const csv=rows.map(row=>row.map(c=>`"${String(c??'').replaceAll('"','""')}"`).join(',')).join('\r\n');const link=document.createElement('a');link.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));link.download='gareeb-khata-report.csv';link.click();URL.revokeObjectURL(link.href); }
  async function doAuth(form) {
    const fd=new FormData(form), email=fd.get('email'), password=fd.get('password'), signup=state.authMode==='signup';
    const error=document.getElementById('auth-error'); error.textContent=''; state.authMessage='';
    try {
      const endpoint=signup ? `/auth/v1/signup?redirect_to=${encodeURIComponent(config.authRedirectUrl || window.location.origin)}` : '/auth/v1/token?grant_type=password';
      const payload=signup ? {email,password,data:{full_name:fd.get('name')}} : {email,password};
      const result=await api(endpoint,{method:'POST',body:JSON.stringify(payload)});
      if(!result.access_token){error.textContent='Check your inbox to confirm your email. Open the link on this website, then sign in.';return;}
      session=result;localStorage.setItem('gk-session',JSON.stringify(session));state.user=result.user;state.demo=false;await refreshData();render();
    } catch(e) { error.textContent=e.message; }
  }
  async function consumeAuthCallback() {
    const params=new URLSearchParams(window.location.hash.replace(/^#/,''));
    const accessToken=params.get('access_token');
    const callbackError=params.get('error_description')||params.get('error');
    if(!accessToken&&!callbackError)return false;
    window.history.replaceState({},document.title,window.location.pathname+window.location.search);
    if(callbackError){state.authMessage=callbackError.replace(/\+/g,' ');return false;}
    const expiresIn=Number(params.get('expires_in')||3600);
    session={access_token:accessToken,refresh_token:params.get('refresh_token'),token_type:params.get('token_type')||'bearer',expires_in:expiresIn,expires_at:Number(params.get('expires_at')||Math.floor(Date.now()/1000)+expiresIn)};
    localStorage.setItem('gk-session',JSON.stringify(session));
    try { const user=await api('/auth/v1/user');session.user=user;state.user=user;state.demo=false;localStorage.setItem('gk-session',JSON.stringify(session));return true; }
    catch(e) { session=null;localStorage.removeItem('gk-session');state.authMessage='Email confirmed, but sign-in did not finish. Please sign in with your email and password.';return false; }
  }
  document.addEventListener('click', async event => {
    const page=event.target.closest('[data-page]'); if(page){state.page=page.dataset.page;render();return;}
    const dir=event.target.closest('[data-direction]'); if(dir){const form=dir.closest('form');form.querySelector('[name="direction"]').value=dir.dataset.direction;form.querySelectorAll('[data-direction]').forEach(b=>b.classList.toggle('active',b===dir));return;}
    const button=event.target.closest('[data-action]'); if(!button)return; const action=button.dataset.action;
    if(action==='close-overlay' && event.target!==button)return;
    if(action==='new-loan'){modal={type:'loan'};render();return;} if(action==='new-person'){const wasLoan=modal?.type==='loan';modal={type:'person',returnToLoan:wasLoan};render();return;}
    if(action==='close-modal'||action==='close-overlay'){closeModal();return;} if(action==='loan-details'){modal={type:'details',id:button.dataset.id};render();return;}
    if(action==='edit-loan'){modal={type:'loan',id:button.dataset.id};render();return;} if(action==='repayment'){modal={type:'repayment',id:button.dataset.id};render();return;}
    if(action==='dispute'){modal={type:'dispute',id:button.dataset.id};render();return;} if(action==='resolve-dispute'){await resolveDispute(button.dataset.id);return;}
    if(action==='person-edit'){modal={type:'person',id:button.dataset.id};render();return;} if(action==='settings'){modal={type:'settings'};render();return;}
    if(action==='clear-report'){state.report={person:'all',from:'',to:''};render();return;} if(action==='export-report'){exportCsv();return;}
    if(action==='auth-toggle'){state.authMode=state.authMode==='signup'?'login':'signup';render();return;} if(action==='demo'){state.demo=true;state.user=null;const data=demoData();state.contacts=data.contacts;state.loans=data.loans;render();return;}
    if(action==='sync-login'){state.demo=false;modal=null;state.authMode='login';render();return;} if(action==='signout'){try{await api('/auth/v1/logout',{method:'POST'});}catch{}session=null;localStorage.removeItem('gk-session');state.user=null;state.demo=false;modal=null;render();return;}
  });
  document.addEventListener('submit', async event => {
    if(event.target.id==='auth-form'){event.preventDefault();await doAuth(event.target);return;}
    const form=event.target, error=document.getElementById('form-error'); if(!['person-form','loan-form','repayment-form','dispute-form'].includes(form.id))return; event.preventDefault();if(error)error.textContent='';
    try{const data=Object.fromEntries(new FormData(form)); if(form.id==='person-form'){await saveContact(data,form.dataset.id||null);const returnToLoan=modal?.returnToLoan;const saved=state.contacts.find(c=>c.name===data.name.trim());modal=returnToLoan?{type:'loan'}:null;render();showToast('Person saved');if(returnToLoan&&saved)document.querySelector('[name="contact_id"]').value=saved.id;}
      if(form.id==='loan-form'){await saveLoan(data,form.dataset.id||null);modal=null;render();showToast(form.dataset.id?'Loan updated':'Loan recorded');}
      if(form.id==='repayment-form'){await recordRepayment(form.dataset.id,data);modal=null;render();showToast('Repayment recorded');}
      if(form.id==='dispute-form'){await addDispute(form.dataset.id,data.reason);modal=null;render();showToast('Dispute submitted');}
    }catch(e){if(error)error.textContent=e.message;else showToast(e.message);}
  });
  document.addEventListener('change', event => {
    if(event.target.id==='loan-filter'){const value=event.target.value;let loans=state.loans;if(value==='open'||value==='settled')loans=loans.filter(l=>l.status===value);if(value==='given'||value==='taken')loans=loans.filter(l=>l.direction===value);document.getElementById('loan-list').innerHTML=renderLoanTable(loans);}
    if(event.target.id==='report-person'){state.report.person=event.target.value;render();} if(event.target.id==='report-from'){state.report.from=event.target.value;render();} if(event.target.id==='report-to'){state.report.to=event.target.value;render();}
  });
  async function startApp() {
    const callbackSignedIn=await consumeAuthCallback();
    if(callbackSignedIn){try{await refreshData();render();showToast('Email confirmed. You are signed in.');}catch(error){render();showToast(`Could not sync: ${error.message}`);}return;}
    if(isSupabase()) refreshData().then(render).catch(error=>{render();showToast(`Could not sync: ${error.message}`);});
    else if(!configured){state.demo=true;const data=demoData();state.contacts=data.contacts;state.loans=data.loans;render();}
    else {state.authMode='login';render();}
  }
  // User-facing enhancements
  function renderOverview() {
    const people = personSummary(state.loans);
    const selected = state.dashboardPerson || 'all';
    const selectedName = selected === 'all' ? null : (state.contacts.find(c => c.id === selected)?.name || selected);
    const filtered = selectedName ? state.loans.filter(l => l.person_name === selectedName || l.contact_id === selected) : state.loans;
    const t = totals(filtered), max = Math.max(t.receive, t.pay, 1);
    const recent = [...filtered].sort((a,b)=>(b.loan_date||'').localeCompare(a.loan_date||'')).slice(0,5);
    const options = people.map(p => '<option value="' + escapeHtml(p.name) + '" ' + (selected === p.name ? 'selected' : '') + '>' + escapeHtml(p.name) + '</option>').join('');
    const graph = '<section class="panel balance-panel"><div class="section-head" style="margin:0 0 18px"><div><h3>Outstanding balances</h3><p>' + (selectedName ? 'Balances with ' + escapeHtml(selectedName) : 'Your total money to receive and repay') + '</p></div><select id="dashboard-person" aria-label="Filter balance graph by person"><option value="all" ' + (selected === 'all' ? 'selected' : '') + '>All people</option>' + options + '</select></div><div class="balance-row"><span>To receive</span><strong class="positive">' + money(t.receive) + '</strong></div><div class="balance-track"><div class="balance-fill receive" style="width:' + (t.receive/max*100) + '%"></div></div><div class="balance-row"><span>To give</span><strong class="negative">' + money(t.pay) + '</strong></div><div class="balance-track"><div class="balance-fill pay" style="width:' + (t.pay/max*100) + '%"></div></div></section>';
    const rows = personSummary(filtered);
    return renderStats() + graph + '<div class="section-head"><h2>Recent activity</h2><button class="row-action" data-page="loans">See all loans →</button></div>' + renderLoanTable(recent) + '<div class="section-head"><h2>By person</h2><button class="row-action" data-page="reports">View report →</button></div>' + (rows.length ? '<div class="table-wrap"><table class="table"><thead><tr><th>Person</th><th>Owed to you</th><th>You owe</th><th>Open records</th></tr></thead><tbody>' + rows.slice(0,5).map(p=>'<tr><td><div class="person-cell"><span class="person-dot">'+initials(p.name)+'</span>'+escapeHtml(p.name)+'</div></td><td class="amount positive">'+money(p.give)+'</td><td class="amount negative">'+money(p.owe)+'</td><td>'+p.count+'</td></tr>').join('') + '</tbody></table></div>' : empty('No people yet','Add a person when you record a loan.'));
  }
  const originalRenderContacts = renderContacts;
  renderContacts = function() {
    const markup = originalRenderContacts();
    const links = state.contacts.map(c => {
      const balance = totals(state.loans.filter(l => l.contact_id === c.id || l.person_name === c.name)).receive;
      if (!c.phone || !balance) return '';
      let phone = String(c.phone).replace(/\D/g, '');
      if (phone.startsWith('0')) phone = '92' + phone.slice(1);
      const message = 'Salam ' + c.name + ', a friendly reminder that ' + money(balance) + ' is still due to me. Please let me know when you can repay. Thank you.';
      return '<a class="button reminder-link" href="https://wa.me/' + phone + '?text=' + encodeURIComponent(message) + '" target="_blank" rel="noopener">Remind ' + escapeHtml(c.name) + ' on WhatsApp</a>';
    }).filter(Boolean).join('');
    return markup + (links ? '<section class="panel reminder-panel"><h3>Payment reminders</h3><p>Review and send a reminder in WhatsApp.</p><div class="reminder-links">' + links + '</div></section>' : '');
  };
  const originalRenderReports = renderReports;
  renderReports = function() {
    return originalRenderReports().replace('<div class="filters" style="margin:22px 0">', '<div class="section-head report-actions"><h2>Export report</h2><button class="button primary" data-action="download-pdf">Download PDF</button><button class="button" data-action="export-report">Download CSV</button></div><div class="filters report-filters" style="margin:22px 0">');
  };
  const originalRenderModal = renderModal;
  renderModal = function() {
    if (modal?.type !== 'settings') return originalRenderModal();
    return '<div class="overlay" data-action="close-overlay"><section class="modal settings-modal"><div class="modal-head"><h2>Settings</h2><button class="close" data-action="close-modal">×</button></div><div class="notice ' + (configured?'good':'') + '">' + (configured?'Supabase is configured. Your records sync to your account.':'Supabase is not set up yet. You can use demo mode now and connect your project later.') + '</div><div class="theme-setting"><div><strong>Appearance</strong><p>Choose a comfortable display theme.</p></div><button class="button" data-action="toggle-theme">' + (document.documentElement.dataset.theme === 'dark' ? 'Use light theme' : 'Use dark theme') + '</button></div>' + (isSupabase() ? '<div class="section-head"><h2>Change password</h2></div><form class="form" id="password-form"><div class="field"><label>New password</label><input type="password" name="password" minlength="8" autocomplete="new-password" required placeholder="At least 8 characters"></div><div class="field"><label>Confirm new password</label><input type="password" name="confirmPassword" minlength="8" autocomplete="new-password" required placeholder="Enter it again"></div><div class="form-error" id="password-error"></div><button class="button primary" type="submit">Update password</button></form>' : '<p class="muted">Sign in to your account to change its password.</p>') + '<p class="install-note">On mobile, use your browser menu and choose “Add to Home Screen” or “Install app”. On desktop, choose “Install” in Chrome or Edge.</p><div class="settings-actions">' + (state.demo&&configured?'<button class="button primary" data-action="sync-login">Sign in to sync</button>':'') + (isSupabase()?'<button class="button danger" data-action="signout">Sign out</button>':'') + '<button class="button" data-action="close-modal">Done</button></div></section></div>';
  };
  const savedTheme = localStorage.getItem('gk-theme') || 'light';
  document.documentElement.dataset.theme = savedTheme;
  function updateThemeColor() {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = document.documentElement.dataset.theme === 'dark' ? '#101820' : '#f7f8f5';
  }
  updateThemeColor();
  document.addEventListener('click', event => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    if (button.dataset.action === 'toggle-theme') {
      const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      document.documentElement.dataset.theme = next;
      localStorage.setItem('gk-theme', next);
      updateThemeColor(); render();
    }
    if (button.dataset.action === 'download-pdf') window.print();
  });
  document.addEventListener('change', event => {
    if (event.target.id === 'dashboard-person') { state.dashboardPerson = event.target.value; render(); }
  });
  document.addEventListener('submit', async event => {
    if (event.target.id !== 'password-form') return;
    event.preventDefault();
    const form = event.target, fd = new FormData(form), password = String(fd.get('password') || '');
    const error = document.getElementById('password-error');
    if (password !== fd.get('confirmPassword')) { error.textContent = 'The passwords do not match.'; return; }
    try {
      await api('/auth/v1/user', { method: 'PUT', body: JSON.stringify({ password }) });
      form.reset(); error.textContent = ''; showToast('Password updated');
    } catch (e) { error.textContent = e.message; }
  });
  startApp();
})();
