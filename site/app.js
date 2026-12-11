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
    root.innerHTML = `<div class="shell"><aside class="sidebar"><div class="brand"><img class="brand-mark" src="icon.svg" alt=""> Gareeb Khata</div><nav class="nav">${nav}</nav><div class="side-bottom"><div class="sync-pill">${isSupabase() ? '✓ Synced with Supabase' : '◉ Demo data stays on this device'}</div><button class="side-action" data-action="settings">⚙️ &nbsp; Settings</button><div class="profile"><div class="avatar">${initials(name)}</div><div><strong>${name}</strong><br><small>${isSupabase() ? escapeHtml(state.user.email || '') : 'Local demo'}</small></div></div></div></aside><main><header class="topline"><div><div class="eyebrow">${state.page === 'overview' ? 'Your loan book' : 'Gareeb Khata'}</div><h1 class="title">${title}</h1><p class="subtitle">${sub}</p></div><div class="actions"><button class="button" data-action="new-person">+ Add person</button><button class="button primary" data-action="new-loan">+ Record a loan</button></div></header>${state.demo && configured ? `<div class="notice">You’re in local demo mode. Sign in whenever you’re ready to sync across devices.</div>` : ''}${state.page === 'overview' ? renderOverview() : state.page === 'loans' ? renderLoans() : state.page === 'contacts' ? renderContacts() : renderReports()}<div class="mobile-nav">${navItems().map(([id, icon, label]) => `<button class="${state.page === id ? 'active' : ''}" data-page="${id}"><span>${icon}</span>${label}</button>`).join('')}<button data-action="settings"><span>⚙️</span>Settings</button></div></main></div>${modal ? renderModal() : ''}`;
  }
  function renderAuth() {
    root.innerHTML = `<div class="auth-screen"><section class="auth-card"><div class="brand"><img class="brand-mark" src="icon.svg" alt=""> Gareeb Khata</div><div class="eyebrow">Your personal loan book</div><h1>${state.authMode === 'signup' ? 'Create your account' : 'Welcome back'}</h1><p>Keep track of money lent, borrowed, and paid back.</p><form class="form" id="auth-form">${state.authMode === 'signup' ? '<div class="field"><label>Your name</label><input name="name" required autocomplete="name" placeholder="e.g. Ayesha Khan"></div>' : ''}<div class="field"><label>Email address</label><input name="email" type="email" required autocomplete="email" placeholder="you@example.com"></div><div class="field"><label>Password</label><input name="password" type="password" required minlength="6" autocomplete="current-password" placeholder="At least 6 characters"></div><div class="form-error" id="auth-error">${escapeHtml(state.authMessage||'')}</div><button class="button primary" type="submit">${state.authMode === 'signup' ? 'Create account' : 'Sign in'}</button></form><p style="margin:18px 0 0;text-align:center"><button class="row-action" data-action="auth-toggle">${state.authMode === 'signup' ? 'Already have an account? Sign in' : 'New here? Create an account'}</button></p><div style="text-align:center;margin-top:16px"><button class="button ghost" data-action="demo">Explore demo first</button></div></section></div>`;
  }
  function renderStats() { const t = totals(); const balance = t.receive - t.pay; return `<section class="cards"><article class="stat"><div class="stat-label">Net balance</div><div class="stat-value">${money(Math.abs(balance))}</div><div class="stat-note">${balance >= 0 ? 'More owed to you than you owe' : 'More you owe than is owed to you'}</div></article><article class="stat receive"><div class="stat-label">Owed to you</div><div class="stat-value">${money(t.receive)}</div><div class="stat-note">Across ${state.loans.filter(l => l.status !== 'settled' && l.direction === 'given').length} open loans</div></article><article class="stat pay"><div class="stat-label">You owe</div><div class="stat-value">${money(t.pay)}</div><div class="stat-note">Across ${state.loans.filter(l => l.status !== 'settled' && l.direction === 'taken').length} open loans</div></article></section>`; }
  function renderOverview() {
    const people = personSummary(state.loans);
    const selected = state.dashboardPerson || 'all';
    const selectedName = selected === 'all' ? null : selected;
    const filtered = selectedName ? state.loans.filter(l => l.person_name === selectedName || state.contacts.find(c => c.id === l.contact_id)?.name === selectedName) : state.loans;
    const t = totals(filtered), total = t.receive + t.pay;
    const receiveShare = total ? Math.round(t.receive / total * 100) : 0;
    const payShare = total ? Math.round(t.pay / total * 100) : 0;
    const options = people.map(p => '<option value="' + escapeHtml(p.name) + '" ' + (selected === p.name ? 'selected' : '') + '>' + escapeHtml(p.name) + '</option>').join('');
    const graph = '<section class="panel balance-panel"><div class="section-head balance-panel-head"><div><h3>Outstanding balances</h3><p>' + (selectedName ? 'Your balance with ' + escapeHtml(selectedName) : 'How your total outstanding balance is split') + '</p></div><select id="dashboard-person" aria-label="Filter balance charts by person"><option value="all" ' + (selected === 'all' ? 'selected' : '') + '>All people</option>' + options + '</select></div><div class="balance-donuts"><article class="balance-donut-card"><div class="donut receive" style="--percent:' + receiveShare + '%"><div class="donut-center"><strong>' + receiveShare + '%</strong><span>of total</span></div></div><div class="donut-label">To receive</div><div class="donut-amount receive-text">' + money(t.receive) + '</div></article><article class="balance-donut-card"><div class="donut pay" style="--percent:' + payShare + '%"><div class="donut-center"><strong>' + payShare + '%</strong><span>of total</span></div></div><div class="donut-label">To give</div><div class="donut-amount pay-text">' + money(t.pay) + '</div></article></div><p class="donut-total">Combined outstanding: <strong>' + money(total) + '</strong></p></section>';
    const rows = personSummary(filtered);
    return renderStats() + graph + '<div class="section-head"><h2>By person</h2><button class="row-action" data-page="reports">View report →</button></div>' + (rows.length ? '<div class="table-wrap"><table class="table"><thead><tr><th>Person</th><th>Owed to you</th><th>You owe</th><th>Open records</th></tr></thead><tbody>' + rows.slice(0,5).map(p=>'<tr><td><div class="person-cell"><span class="person-dot">'+initials(p.name)+'</span>'+escapeHtml(p.name)+'</div></td><td class="amount positive">'+money(p.give)+'</td><td class="amount negative">'+money(p.owe)+'</td><td>'+p.count+'</td></tr>').join('') + '</tbody></table></div>' : empty('No people yet','Add a person when you record a loan.'));
  }  const originalRenderContacts = renderContacts;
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
