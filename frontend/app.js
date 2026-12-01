const API = 'http://localhost:3000';
let TOKEN = localStorage.getItem('token') || '';
let ROLE  = localStorage.getItem('role')  || '';
let NAME  = localStorage.getItem('name')  || '';
let INTER = localStorage.getItem('inter') || '';
let monitorTimer = null;
let statsTimer = null; 

function showLanding() {
  document.getElementById('landingView').classList.remove('hidden');
  document.getElementById('adminLoginView').classList.add('hidden');
  document.getElementById('policeLoginView').classList.add('hidden');
  document.getElementById('appView').classList.add('hidden');
  window.scrollTo(0, 0);
}

function showLogin(type) {
  document.getElementById('landingView').classList.add('hidden');
  if (type === 'admin') document.getElementById('adminLoginView').classList.remove('hidden');
  else document.getElementById('policeLoginView').classList.remove('hidden');
}

async function login(type) {
  let username, password, errorDiv;
  if (type === 'admin') {
    username = document.getElementById('adminUser').value.trim();
    password = document.getElementById('adminPass').value;
    errorDiv = document.getElementById('adminError');
  } else {
    username = document.getElementById('policeUser').value.trim();
    password = document.getElementById('policePass').value;
    errorDiv = document.getElementById('policeError');
  }
  errorDiv.textContent = '';
  try {
    const r = await fetch(`${API}/api/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'login failed');
    if (type === 'admin' && d.role !== 'admin') throw new Error("Please use the Police Login portal.");
    if (type === 'police' && d.role !== 'police') throw new Error("Please use the Admin Login portal.");
    TOKEN = d.token; ROLE = d.role; NAME = d.fullname || d.username; INTER = d.intersection_id;
    localStorage.setItem('token', TOKEN); localStorage.setItem('role', ROLE);
    localStorage.setItem('name', NAME); localStorage.setItem('inter', INTER);
    showApp();
  } catch (e) { errorDiv.textContent = e.message; }
}

function logout() {
  localStorage.clear();
  TOKEN = ROLE = NAME = INTER = '';
  if (monitorTimer) clearInterval(monitorTimer);
  if (statsTimer) clearInterval(statsTimer);
  document.getElementById('adminUser').value = ''; document.getElementById('adminPass').value = '';
  document.getElementById('policeUser').value = ''; document.getElementById('policePass').value = '';
  showLanding();
}

function showApp() {
  document.getElementById('landingView').classList.add('hidden');
  document.getElementById('adminLoginView').classList.add('hidden');
  document.getElementById('policeLoginView').classList.add('hidden');
  document.getElementById('appView').classList.remove('hidden');
  document.body.dataset.role = ROLE;
  document.getElementById('userInfo').innerHTML = `<b>${NAME}</b><br/>Role: ${ROLE.toUpperCase()}`;
  buildNav();
  go('dashboard');
}

function buildNav() {
  const items = [
    { key:'dashboard', label:'📊 Dashboard', roles:['admin','police'] },
    { key:'accounts', label:'👤 Police Accounts', roles:['admin'] },
    { key:'intersections', label:'🛣️ Intersections', roles:['admin'] },
    { key:'config', label:'⚙️ Configure Signals', roles:['admin'] },
    { key:'inbox', label:'📥 Admin Inbox', roles:['admin'] },
    { key:'incidents', label:'📝 Incident Reports', roles:['admin','police'] },
    { key:'problems', label:'⚠️ Problem Reports', roles:['admin','police'] },
    { key:'emergency', label:'🚨 Emergency Priority', roles:['admin','police'] },
    { key:'reports', label:'📑 Reports', roles:['admin','police'] }
  ];
  const nav = document.getElementById('navMenu');
  nav.innerHTML = '';
  items.filter(i => i.roles.includes(ROLE)).forEach(i => {
    const b = document.createElement('button');
    b.textContent = i.label; b.dataset.view = i.key;
    b.onclick = () => go(i.key);
    nav.appendChild(b);
  });
}

function configureReportPages() {
  const isAdmin = ROLE === 'admin';
  const incidentForm = document.getElementById('incidentForm');
  const problemForm = document.getElementById('problemForm');
  if (incidentForm) incidentForm.style.display = isAdmin ? 'none' : '';
  if (problemForm) problemForm.style.display = isAdmin ? 'none' : '';
}

function go(view) {
  document.querySelectorAll('.view').forEach(v => v.classList.add('hidden'));
  document.getElementById('view-' + view).classList.remove('hidden');
  if (view === 'incidents' || view === 'problems') configureReportPages();
  document.querySelectorAll('#navMenu button').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  document.getElementById('pageTitle').textContent = document.querySelector(`#navMenu button[data-view="${view}"]`)?.textContent || 'Dashboard';

  if (view === 'accounts') loadPolice();
  if (view === 'intersections') loadIntersections();
  if (view === 'config') loadConfigOptions();
  if (view === 'incidents') loadIncidents();
  if (view === 'problems') loadProblems();
  if (view === 'reports') { loadSummary(); loadEmergencyLogs(); }
  if (view === 'inbox') loadAdminInbox();
  if (view === 'emergency') loadEmergencyOptions();

  if (view === 'dashboard') {
    loadSummary(); startMonitor();
  } else {
    if (monitorTimer) { clearInterval(monitorTimer); monitorTimer = null; }
    if (statsTimer) { clearInterval(statsTimer); statsTimer = null; }
  }
}

async function api(path, opts = {}) {
  opts.headers = { ...(opts.headers || {}), 'Authorization': 'Bearer ' + TOKEN };
  if (opts.body) opts.headers['Content-Type'] = 'application/json';
  const r = await fetch(API + path, opts);
  if (!r.ok) { const t = await r.text(); throw new Error(t); }
  return r.json();
}

async function loadSummary() {
  try {
    const d = await api('/api/reports/summary');
    updateStat('statIncidents', d.incidents); updateStat('statProblems', d.problems);
    updateStat('statEmergency', d.emergency); updateStat('statPending', d.pending);
    updateStat('statInProgress', d.in_progress); updateStat('statResolved', d.resolved);
    if (!document.getElementById('view-dashboard').classList.contains('hidden')) {
      await loadDashboardReports();
    }
  } catch (e) { console.log('Failed to load summary', e); }
}

async function loadDashboardReports() {
  try {
    const rows = await api('/api/reports/recent');
    const tbody = document.querySelector('#dashboardReportsTable tbody');
    if (!tbody) return;
    tbody.innerHTML = rows.map(row => `
      <tr>
        <td>${row.ref}</td><td>${row.report_type}</td><td>${row.subject || ''}</td>
        <td>${row.officer_name || ''}</td><td>${row.level || ''}</td>
        <td>${row.status || 'Pending'}</td><td>${row.created_at}</td>
        ${ROLE === 'admin' ? `<td>${statusSelect(row.report_type === 'Incident' ? 'incident' : 'problem', row.id, row.status || 'Pending')}</td>` : ''}
      </tr>`).join('');
    if (!rows.length) tbody.innerHTML = '<tr><td colspan="8">No reports submitted yet.</td></tr>';
  } catch (e) { console.log('Could not load dashboard reports', e); }
}

function updateStat(id, value) {
  const el = document.getElementById(id);
  if (el && el.textContent !== value.toString()) {
    el.style.opacity = '0.5';
    setTimeout(() => { el.textContent = value; el.style.opacity = '1'; }, 150);
  }
}

function startMonitor() {
  if (monitorTimer) clearInterval(monitorTimer);
  if (statsTimer) clearInterval(statsTimer);
  pollMonitor();
  monitorTimer = setInterval(pollMonitor, 2000);
  statsTimer = setInterval(loadSummary, 3000);
  if (ROLE !== 'admin') document.getElementById('adminControls').classList.add('hidden');
  else document.getElementById('adminControls').classList.remove('hidden');
}

// FIXED: Emergency lights now correctly show based on direction
async function pollMonitor() {
  const id = INTER || 1;
  try {
    const d = await api('/api/monitor/' + id);
    
    // Clear all lamps first
    ['n','s','e','w'].forEach(dir => {
      ['Red','Yel','Grn'].forEach(col => {
        const el = document.getElementById(dir + col);
        if(el) el.classList.remove('active');
      });
    });

    if (d.online) {
      document.getElementById('statusPill').className = 'pill online';
      document.getElementById('statusPill').textContent = '● online';
      
      if (d.mode === 'fixed' || d.mode === 'manual') {
        if (d.phase === 0) {
          document.getElementById('nGrn').classList.add('active'); document.getElementById('sGrn').classList.add('active');
          document.getElementById('eRed').classList.add('active'); document.getElementById('wRed').classList.add('active');
        } else if (d.phase === 1) {
          document.getElementById('nYel').classList.add('active'); document.getElementById('sYel').classList.add('active');
          document.getElementById('eRed').classList.add('active'); document.getElementById('wRed').classList.add('active');
        } else if (d.phase === 2) {
          document.getElementById('nRed').classList.add('active'); document.getElementById('sRed').classList.add('active');
          document.getElementById('eGrn').classList.add('active'); document.getElementById('wGrn').classList.add('active');
        } else if (d.phase === 3) {
          document.getElementById('nRed').classList.add('active'); document.getElementById('sRed').classList.add('active');
          document.getElementById('eYel').classList.add('active'); document.getElementById('wYel').classList.add('active');
        }
      } else if (d.mode === 'emergency') {
        // Turn ALL Red first
        ['n','s','e','w'].forEach(direction => {
          document.getElementById(direction + 'Red').classList.add('active');
        });
        
        // Turn Green based on NS or EW
        const dir = d.direction || 'NS';
        if (dir === 'NS' || dir === 'N' || dir === 'S') {
          document.getElementById('nRed').classList.remove('active'); document.getElementById('nGrn').classList.add('active');
          document.getElementById('sRed').classList.remove('active'); document.getElementById('sGrn').classList.add('active');
        } else if (dir === 'EW' || dir === 'E' || dir === 'W') {
          document.getElementById('eRed').classList.remove('active'); document.getElementById('eGrn').classList.add('active');
          document.getElementById('wRed').classList.remove('active'); document.getElementById('wGrn').classList.add('active');
        }
      }
      
      document.getElementById('mMode').textContent  = d.mode;
      document.getElementById('mCount').textContent = d.countdown;
      document.getElementById('mUpdated').textContent = 'Last update: ' + new Date(d.ts).toLocaleTimeString();
    } else {
      document.getElementById('statusPill').className = 'pill offline';
      document.getElementById('statusPill').textContent = '● offline';
      document.getElementById('mUpdated').textContent = 'ESP32 unreachable';
    }
  } catch {}
}

function statusSelect(kind, id, current) {
  const options = ['Pending', 'In Progress', 'Resolved'];
  return `<select onchange="updateReportStatus('${kind}',${id},this.value)">
    ${options.map(value => `<option value="${value}" ${value === current ? 'selected' : ''}>${value}</option>`).join('')}
  </select>`;
}

async function updateReportStatus(kind, id, newStatus) {
  try {
    await api(`/api/reports/${kind}/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status: newStatus }) });
    await loadSummary(); 
    if (kind === 'incident') await loadIncidents(); else await loadProblems();
    if (!document.getElementById('view-inbox').classList.contains('hidden')) loadAdminInbox();
  } catch (e) { alert('Could not update status: ' + e.message); }
}

async function recordIncident() {
  try {
    const r = await api('/api/incidents', { method:'POST', body: JSON.stringify({ 
      type: document.getElementById('incType').value,
      severity: document.getElementById('incSeverity').value,
      description: document.getElementById('incDesc').value
    }) });
    document.getElementById('incMsg').textContent = '✅ Saved, ref: ' + r.ref;
    loadIncidents(); loadSummary(); 
  } catch (e) { document.getElementById('incMsg').textContent = '❌ ' + e.message; }
}

async function loadIncidents() {
  const data = await api('/api/incidents');
  document.querySelector('#incTable tbody').innerHTML = data.map(i => `
    <tr><td>${i.ref}</td><td>${i.type}</td><td>${i.severity || ''}</td>
        <td>${i.fullname || NAME}</td><td>${i.status || 'Pending'}</td><td>${i.created_at}</td>
        ${ROLE === 'admin' ? `<td>${statusSelect('incident', i.id, i.status || 'Pending')}</td>` : ''}</tr>`).join('');
}

async function reportProblem() {
  try {
    const r = await api('/api/problems', { method:'POST', body: JSON.stringify({ 
      category: document.getElementById('prbCategory').value,
      urgency: document.getElementById('prbUrgency').value,
      details: document.getElementById('prbDetails').value
    }) });
    document.getElementById('prbMsg').textContent = '✅ Submitted, ref: ' + r.ref;
    loadProblems(); loadSummary(); 
  } catch (e) { document.getElementById('prbMsg').textContent = '❌ ' + e.message; }
}

async function loadProblems() {
  const data = await api('/api/problems');
  document.querySelector('#prbTable tbody').innerHTML = data.map(p => `
    <tr><td>${p.ref}</td><td>${p.category}</td><td>${p.urgency || ''}</td>
        <td>${p.fullname || NAME}</td><td>${p.status || 'Pending'}</td><td>${p.created_at}</td>
        ${ROLE === 'admin' ? `<td>${statusSelect('problem', p.id, p.status || 'Pending')}</td>` : ''}</tr>`).join('');
}

async function loadAdminInbox() {
  try {
    const incidents = await api('/api/incidents');
    const problems = await api('/api/problems');
    const allReports = [
      ...incidents.map(i => ({ ...i, reportType: 'Incident', subject: i.type })),
      ...problems.map(p => ({ ...p, reportType: 'Problem', subject: p.category }))
    ].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

    document.querySelector('#inboxTable tbody').innerHTML = allReports.map(r => {
      let badgeColor = r.status === 'Resolved' ? '#2ecc71' : r.status === 'In Progress' ? '#2f80ed' : '#f39c12';
      return `
        <tr>
          <td><b>${r.ref}</b></td>
          <td><span style="color:${r.reportType === 'Incident' ? '#ff5c7a' : '#f39c12'}">${r.reportType}</span><br>${r.subject}</td>
          <td>${r.fullname || 'Officer'}</td><td style="max-width: 250px;">${r.description || r.details}</td>
          <td>${new Date(r.created_at).toLocaleString()}</td>
          <td><span style="background:${badgeColor}; padding: 4px 8px; border-radius: 4px; color: white; font-size: 11px; font-weight: bold;">${r.status || 'Pending'}</span></td>
          <td>${statusSelect(r.reportType === 'Incident' ? 'incident' : 'problem', r.id, r.status || 'Pending')}</td>
        </tr>`;
    }).join('');
  } catch (e) { alert('Failed to load reports: ' + e.message); }
}

async function startEmergency() {
  try {
    await api('/api/emergency/start', { method:'POST', body: JSON.stringify({ 
      direction: document.getElementById('emDirection').value,
      movement: document.getElementById('emMovement').value
    }) });
    document.getElementById('emMsg').textContent = '🚨 Emergency ACTIVE';
    loadSummary();
  } catch (e) { document.getElementById('emMsg').textContent = '❌ ' + e.message; }
}

async function endEmergency() {
  try { 
    await api('/api/emergency/end', { method:'POST' }); 
    document.getElementById('emMsg').textContent = '✅ Emergency ended'; 
  } catch (e) { document.getElementById('emMsg').textContent = '❌ ' + e.message; }
}

async function loadEmergencyOptions() {
  try {
    const intersections = await api('/api/intersections');
    const selector = document.getElementById('emIntersection');
    if (!selector) return;
    const available = ROLE === 'police' ? intersections.filter(intersection => !INTER || intersection.id === +INTER) : intersections;
    selector.innerHTML = available.map(intersection => `<option value="${intersection.id}"${intersection.id === +INTER ? ' selected' : ''}>${intersection.name}</option>`).join('');
  } catch (e) { document.getElementById('emMsg').textContent = '❌ Could not load intersections'; }
}

// FIXED: Save config now reloads the live monitor immediately
async function saveConfig() {
  const id = +document.getElementById('cfgInter').value; 
  const red = +document.getElementById('cfgRed').value;
  const yellow = +document.getElementById('cfgYellow').value; 
  const green = +document.getElementById('cfgGreen').value;
  const maxEmergency = +document.getElementById('cfgMax').value;
  
  try {
    const r = await api('/api/config/' + id, { method:'POST', body: JSON.stringify({ red, yellow, green, maxEmergency }) });
    document.getElementById('cfgMsg').textContent = r.applied ? '✅ Saved & applied' : '⚠️ Saved, ESP32 unreachable';
    
    // Force immediate poll of monitor so countdown changes instantly
    setTimeout(pollMonitor, 1000); 
  } catch (e) { alert('Unsafe config: ' + e.message); }
}

async function loadConfigOptions() {
  const data = await api('/api/intersections'); const sel = document.getElementById('cfgInter');
  sel.innerHTML = data.map(i => `<option value="${i.id}">${i.name}</option>`).join('');
  sel.onchange = () => loadCurrentConfig(+sel.value); loadCurrentConfig(+sel.value || 1);
}

async function loadCurrentConfig(id) {
  const c = await api('/api/config/' + id);
  document.getElementById('cfgRed').value = c.red; 
  document.getElementById('cfgYellow').value = c.yellow;
  document.getElementById('cfgGreen').value = c.green; 
  document.getElementById('cfgMax').value = c.maxEmergency;
}

window.addEventListener('load', () => {
  if (TOKEN && ROLE) showApp(); else showLanding();
});