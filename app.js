const ADMIN_PASSWORD = "M@nu2398";

// --- Configuração Supabase ---
let client = null;
try {
    console.log('Tentando inicializar Supabase...');
    if (typeof supabase !== 'undefined') {
        client = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
        console.log('Cliente Supabase inicializado com sucesso!');
    } else {
        console.error('Erro: A biblioteca Supabase não foi carregada corretamente via CDN.');
    }
} catch (e) {
    console.error('Falha crítica ao inicializar Supabase:', e);
}

// --- Elementos DOM ---
const vehicleList = document.getElementById('vehicleList');
const searchInput = document.getElementById('searchInput');

// Modais e Forms
const addModal = document.getElementById('addModal');
const addForm = document.getElementById('addForm');
const driverModal = document.getElementById('driverModal');
const driverForm = document.getElementById('driverForm');
const editModal = document.getElementById('editModal');
const editForm = document.getElementById('editForm');

// Dropdowns
const driverSelect = document.getElementById('addCondutorPrincipalId');

// --- Estado Global ---
let vehicles = [];
let drivers = [];
let oficinas = [];
let fuelTypes = [];
let maintLogs = [];
let isAdmin = true;
let currentSort = {
    dashboard: { key: 'placa', dir: 'asc' },
    vehicles: { key: 'placa', dir: 'asc' },
    drivers: { key: 'nome_completo', dir: 'asc' }
};
let currentStatusFilters = []; // Multi-select: MANUTENCAO, GARAGEM, DISPONIVEL
let currentClassificationFilters = []; // Multi-select: PROPRIO, TERCEIRO, etc.
let currentVehicleStatusFilter = 'ATIVO'; // 'ATIVO', 'INATIVO', 'TODOS'
window.currentVehicleStatusFilter = currentVehicleStatusFilter;
let whatsappConfig = { api_type: 'evolution', api_url: '', instance: '', apikey: '' };
let whatsappDestinatarios = [];
let inativoMotivos = [];
let veiculoMarcas = [];
let veiculoSeguradoras = [];
let seguroFormasPagamento = [];
let selectedFuelTypes = [];
let currentInsuranceVehicle = null;

// --- Filtro de Alertas da Frota (Seguro a Vencer / Vencido) ---
let isVehicleAlertsFilterActive = false;
window.isVehicleAlertsFilterActive = isVehicleAlertsFilterActive;

function getVehicleAlertInfo(vehicle) {
    if (!vehicle || !vehicle.vencimento_seguro) return null;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const venc = new Date(vehicle.vencimento_seguro + 'T00:00:00');
    if (isNaN(venc.getTime())) return null;
    const diffTime = venc - today;
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

    if (diffDays < 0) {
        const absDays = Math.abs(diffDays);
        return {
            type: 'expired',
            diffDays: diffDays,
            label: absDays === 1 ? 'Vencido há 1 dia' : `Vencido há ${absDays} dias`,
            shortLabel: `Vencido há ${absDays}d`,
            fullTitle: 'Seguro Vencido',
            icon: '🔴',
            color: '#ef4444',
            bg: 'rgba(239, 68, 68, 0.12)',
            border: 'rgba(239, 68, 68, 0.35)'
        };
    } else if (diffDays <= 30) {
        let label = '';
        if (diffDays === 0) label = 'Vence hoje';
        else if (diffDays === 1) label = 'Vence amanhã';
        else label = `Vence em ${diffDays} dias`;

        const shortLabel = diffDays === 0 ? 'Vence hoje' : `Vence em ${diffDays}d`;

        return {
            type: 'warning',
            diffDays: diffDays,
            label: label,
            shortLabel: shortLabel,
            fullTitle: 'Seguro a Vencer',
            icon: '🟠',
            color: '#f59e0b',
            bg: 'rgba(245, 158, 11, 0.12)',
            border: 'rgba(245, 158, 11, 0.35)'
        };
    }
    return null;
}
window.getVehicleAlertInfo = getVehicleAlertInfo;

function updateVehicleAlertsCount() {
    let count = 0;
    vehicles.forEach(v => {
        if (getVehicleAlertInfo(v)) count++;
    });
    const el = document.getElementById('count-veh-alertas');
    if (el) el.innerText = count;
    return count;
}
window.updateVehicleAlertsCount = updateVehicleAlertsCount;

function toggleVehicleAlertsFilter() {
    isVehicleAlertsFilterActive = !isVehicleAlertsFilterActive;
    window.isVehicleAlertsFilterActive = isVehicleAlertsFilterActive;

    const btn = document.getElementById('filter-veh-alertas');
    if (btn) {
        if (isVehicleAlertsFilterActive) {
            btn.classList.add('active');
        } else {
            btn.classList.remove('active');
        }
    }
    renderFullVehicles();
}
window.toggleVehicleAlertsFilter = toggleVehicleAlertsFilter;

// ==============================================================================
//  PENDÊNCIAS & NOTAS GERAIS DO VEÍCULO (ALOCAÇÕES, FROTA, DETALHES E APP)
// ==============================================================================
let vehiclePendenciasMap = {};
let isAlocPendenciasFilterActive = false;
let isVehPendenciasFilterActive = false;
let currentPendenciasVehicleId = null;
let currentPendenciasTab = 'ABERTAS';
let editingPendenciaId = null;
let pendenciaDraftFiles = [];
let pendenciaExistingAnexos = [];
window._pendenciasSchemaMissing = false;

const PENDENCIA_PRIORITIES = {
    URGENTE: { rank: 0, label: 'Urgente', bg: 'rgba(239,68,68,0.14)',   color: '#dc2626', border: 'rgba(239,68,68,0.36)' },
    NORMAL:  { rank: 1, label: 'Normal',  bg: 'rgba(245,158,11,0.14)',  color: '#b45309', border: 'rgba(245,158,11,0.36)' },
    LEVE:    { rank: 2, label: 'Leve',    bg: 'rgba(13,148,136,0.13)',  color: '#0f766e', border: 'rgba(13,148,136,0.34)' }
};

function summarizeVehiclePendencias(list) {
    const arr = Array.isArray(list) ? list : [];
    let openCount = 0;
    let urgentCount = 0;
    let normalCount = 0;
    let leveCount = 0;
    let infoCount = 0;
    let doneCount = 0;
    arr.forEach(p => {
        const tipo = String(p?.tipo || 'PENDENCIA').toUpperCase();
        const status = String(p?.status || 'ABERTA').toUpperCase();
        const prio = String(p?.prioridade || 'NORMAL').toUpperCase();
        if (status === 'CONCLUIDA') {
            doneCount++;
        } else if (tipo === 'INFORMATIVO') {
            infoCount++;
        } else {
            openCount++;
            if (prio === 'URGENTE') urgentCount++;
            else if (prio === 'LEVE') leveCount++;
            else normalCount++;
        }
    });
    const badgeState = urgentCount > 0 ? 'urgent' : (normalCount > 0 ? 'pending' : (leveCount > 0 ? 'low' : (infoCount > 0 ? 'info' : 'none')));
    const badgeCount = openCount > 0 ? openCount : (infoCount > 0 ? infoCount : 0);
    return { openCount, urgentCount, normalCount, leveCount, infoCount, doneCount, badgeState, badgeCount };
}

window._vehiclePendenciasHelpers = {
    summarizeVehiclePendencias,
    PENDENCIA_PRIORITIES
};

function escapePendHtml(str) {
    return String(str == null ? '' : str)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function getPendenciaUserName() {
    return (window.currentUserAccess?.nome_completo || window.currentUserAccess?.nome || window.currentUser?.email || localStorage.getItem('user_email') || 'Sistema');
}

function canWriteVehiclePendencia() {
    if (String(window.currentUserRole || '').toLowerCase() === 'admin') return true;
    if (typeof canDo === 'function') {
        return !!(canDo('frota_alocacoes', 'edit') || canDo('frota_alocacoes', 'add') || canDo('frota_veiculos', 'edit') || canDo('frota_veiculos', 'add'));
    }
    return true;
}

function getVehiclePendenciasList(vehicleId) {
    return vehiclePendenciasMap[String(vehicleId)] || [];
}

function getVehiclePendenciasSummary(vehicleId) {
    return summarizeVehiclePendencias(getVehiclePendenciasList(vehicleId));
}

function renderVehiclePendenciasDesktopBtn(vehicleId) {
    const s = getVehiclePendenciasSummary(vehicleId);
    const stateCls = s.badgeState === 'urgent' ? 'has-urgent' : (s.badgeState === 'pending' ? 'has-pending' : (s.badgeState === 'low' ? 'has-low' : (s.badgeState === 'info' ? 'has-info-only' : '')));
    const iconName = s.badgeState === 'urgent' ? 'alert-circle' : 'clipboard-list';
    const badgeHtml = s.badgeCount > 0 ? `<span class="veh-pend-badge ${s.badgeState}">${s.badgeCount}</span>` : '';
    const prioParts = [];
    if (s.urgentCount > 0) prioParts.push(`${s.urgentCount} urgente`);
    if (s.normalCount > 0) prioParts.push(`${s.normalCount} normal`);
    if (s.leveCount > 0) prioParts.push(`${s.leveCount} leve`);
    const prioTxt = prioParts.length > 0 ? ` (${prioParts.join(', ')})` : '';
    const titleTxt = s.openCount > 0
        ? `${s.openCount} pendência(s) aberta(s)${prioTxt}${s.infoCount > 0 ? ` • ${s.infoCount} nota(s)` : ''}`
        : (s.infoCount > 0 ? `${s.infoCount} nota(s) informativa(s) — clique para ver` : 'Pendências e Notas do Veículo');
    return `<button type="button" class="btn-edit veh-pend-btn ${stateCls}" onclick="event.stopPropagation(); openVehiclePendenciasModal('${vehicleId}')" title="${escapePendHtml(titleTxt)}">
        <i data-lucide="${iconName}" style="width: 16px;"></i>${badgeHtml}
    </button>`;
}

function renderVehiclePendenciasMobileBtn(vehicleId) {
    const s = getVehiclePendenciasSummary(vehicleId);
    const stateCls = s.badgeState === 'urgent' ? 'has-urgent' : (s.badgeState === 'pending' ? 'has-pending' : (s.badgeState === 'low' ? 'has-low' : (s.badgeState === 'info' ? 'has-info-only' : '')));
    const iconName = s.badgeState === 'urgent' ? 'alert-circle' : 'clipboard-list';
    const labelTxt = s.openCount > 0 ? 'Pend.' : 'Notas';
    const countHtml = s.badgeCount > 0 ? `<span class="mob-pend-count">${s.badgeCount}</span>` : '';
    return `<button type="button" class="mob-pend-btn ${stateCls}" onclick="event.stopPropagation(); openVehiclePendenciasModal('${vehicleId}')" title="Pendências e Notas do Veículo">
        <i data-lucide="${iconName}" style="width: 13px; height: 13px;"></i>
        <span>${labelTxt}</span>
        ${countHtml}
    </button>`;
}

async function fetchVehiclePendencias() {
    if (!client) return;
    try {
        const { data, error } = await client
            .from('veiculo_pendencias')
            .select('*')
            .order('created_at', { ascending: false });
        if (error) {
            const code = String(error.code || '').toUpperCase();
            if (code === '42P01' || code === 'PGRST205') {
                window._pendenciasSchemaMissing = true;
                vehiclePendenciasMap = {};
                return;
            }
            console.warn('[Pendências] Aviso ao buscar:', error.message);
            return;
        }
        window._pendenciasSchemaMissing = false;
        const map = {};
        (data || []).forEach(row => {
            const key = String(row.veiculo_id);
            if (!map[key]) map[key] = [];
            map[key].push(row);
        });
        vehiclePendenciasMap = map;
    } catch (err) {
        console.warn('[Pendências] Erro inesperado:', err);
    }
}

window.toggleAlocPendenciasFilter = function () {
    isAlocPendenciasFilterActive = !isAlocPendenciasFilterActive;
    const btn = document.getElementById('filter-PENDENCIAS');
    if (btn) btn.classList.toggle('active', isAlocPendenciasFilterActive);
    renderVehicles();
};

window.toggleVehiclePendenciasFilter = function () {
    isVehPendenciasFilterActive = !isVehPendenciasFilterActive;
    const btn = document.getElementById('filter-veh-pendencias');
    if (btn) btn.classList.toggle('active', isVehPendenciasFilterActive);
    renderFullVehicles();
};

window.onPendenciaTipoChange = function (tipo) {
    const prioGrp = document.getElementById('vpPrioridadeGroup');
    if (prioGrp) prioGrp.style.display = tipo === 'INFORMATIVO' ? 'none' : 'block';
    const submitBtn = document.getElementById('vpSubmitBtn');
    if (submitBtn && !editingPendenciaId) {
        submitBtn.textContent = tipo === 'INFORMATIVO' ? 'Adicionar Nota' : 'Adicionar Pendência';
    }
};

function renderVpFilePreview() {
    const el = document.getElementById('vpFilePreview');
    if (!el) return;
    const existingHtml = pendenciaExistingAnexos.map((a, idx) => `
        <span class="vp-file-pill" title="Anexo salvo">
            <i data-lucide="paperclip" style="width:11px; height:11px;"></i>
            <span style="max-width:120px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapePendHtml(a.nome || 'Anexo')}</span>
            <button type="button" onclick="removeVpExistingAnexo(${idx})" style="background:none; border:none; color:#dc2626; font-weight:900; cursor:pointer; padding:0 2px;">&times;</button>
        </span>
    `).join('');
    const draftHtml = pendenciaDraftFiles.map((f, idx) => `
        <span class="vp-file-pill" style="background:rgba(16,185,129,0.1); border-color:rgba(16,185,129,0.35);">
            <i data-lucide="upload" style="width:11px; height:11px; color:#059669;"></i>
            <span style="max-width:120px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapePendHtml(f.name)}</span>
            <button type="button" onclick="removeVpDraftFile(${idx})" style="background:none; border:none; color:#dc2626; font-weight:900; cursor:pointer; padding:0 2px;">&times;</button>
        </span>
    `).join('');
    el.innerHTML = existingHtml + draftHtml;
    if (window.lucide) lucide.createIcons();
}

window.handleVpFileSelect = function (files) {
    if (!files || files.length === 0) return;
    Array.from(files).forEach(f => {
        if (f && f.size <= 15 * 1024 * 1024) pendenciaDraftFiles.push(f);
        else alert(`O arquivo "${f?.name}" excede 15 MB e foi ignorado.`);
    });
    const inp = document.getElementById('vpFileInput');
    if (inp) inp.value = '';
    renderVpFilePreview();
};

window.handleVpDrop = function (e) {
    e.preventDefault();
    e.currentTarget?.classList.remove('dragover');
    if (e.dataTransfer?.files?.length) window.handleVpFileSelect(e.dataTransfer.files);
};

window.removeVpDraftFile = function (idx) {
    pendenciaDraftFiles.splice(idx, 1);
    renderVpFilePreview();
};

window.removeVpExistingAnexo = function (idx) {
    pendenciaExistingAnexos.splice(idx, 1);
    renderVpFilePreview();
};

function handleVpPasteEvent(e) {
    const modal = document.getElementById('vehiclePendenciasModal');
    if (!modal || !modal.classList.contains('active')) return;
    const items = e.clipboardData?.items;
    if (!items) return;
    const files = [];
    for (const it of items) {
        if (it.kind === 'file') {
            const f = it.getAsFile();
            if (f) files.push(f);
        }
    }
    if (files.length > 0) window.handleVpFileSelect(files);
}

window.switchVehiclePendenciasTab = function (tab) {
    currentPendenciasTab = tab || 'ABERTAS';
    const setAct = (id, active) => { const el = document.getElementById(id); if (el) el.classList.toggle('active', active); };
    setAct('vpTabAbertas', currentPendenciasTab === 'ABERTAS');
    setAct('vpTabNotas', currentPendenciasTab === 'NOTAS');
    setAct('vpTabConcluidas', currentPendenciasTab === 'CONCLUIDAS');
    renderVehiclePendenciasList();
};

function renderVehiclePendenciasList() {
    const listEl = document.getElementById('vpList');
    if (!listEl || !currentPendenciasVehicleId) return;
    const all = getVehiclePendenciasList(currentPendenciasVehicleId);
    const s = summarizeVehiclePendencias(all);

    const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    setTxt('vpCountAbertas', s.openCount);
    setTxt('vpCountNotas', s.infoCount);
    setTxt('vpCountConcluidas', s.doneCount);

    let items = [];
    if (currentPendenciasTab === 'ABERTAS') {
        const getPrioRank = (p) => (PENDENCIA_PRIORITIES[String(p?.prioridade || 'NORMAL').toUpperCase()] || PENDENCIA_PRIORITIES.NORMAL).rank;
        items = all.filter(p => p.status !== 'CONCLUIDA' && p.tipo !== 'INFORMATIVO')
            .sort((a, b) => getPrioRank(a) - getPrioRank(b) || new Date(b.created_at) - new Date(a.created_at));
    } else if (currentPendenciasTab === 'NOTAS') {
        items = all.filter(p => p.status !== 'CONCLUIDA' && p.tipo === 'INFORMATIVO');
    } else {
        items = all.filter(p => p.status === 'CONCLUIDA')
            .sort((a, b) => new Date(b.concluido_em || b.updated_at || b.created_at) - new Date(a.concluido_em || a.updated_at || a.created_at));
    }

    if (items.length === 0) {
        const emptyMsg = currentPendenciasTab === 'ABERTAS'
            ? 'Nenhuma pendência aberta para este veículo.'
            : (currentPendenciasTab === 'NOTAS' ? 'Nenhuma nota informativa registrada.' : 'Nenhuma pendência concluída ainda.');
        listEl.innerHTML = `<div style="text-align:center; padding:2.25rem 1rem; color:var(--text-muted); font-size:0.82rem; border:1px dashed var(--border-card); border-radius:12px;">${emptyMsg}</div>`;
        return;
    }

    const canWrite = canWriteVehiclePendencia();
    listEl.innerHTML = items.map(p => {
        const isInfo = p.tipo === 'INFORMATIVO';
        const isDone = p.status === 'CONCLUIDA';
        const prioKey = String(p.prioridade || 'NORMAL').toUpperCase();
        const prioMeta = PENDENCIA_PRIORITIES[prioKey] || PENDENCIA_PRIORITIES.NORMAL;
        const cardCls = isDone ? 'is-done' : (isInfo ? 'is-info' : (prioKey === 'URGENTE' ? 'is-urgent' : (prioKey === 'LEVE' ? 'is-low' : '')));
        const createdStr = p.created_at ? new Date(p.created_at).toLocaleString('pt-BR', { day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit' }) : '';
        const doneStr = p.concluido_em ? new Date(p.concluido_em).toLocaleString('pt-BR', { day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit' }) : '';

        const anexos = Array.isArray(p.anexos) ? p.anexos : [];
        const anexosHtml = anexos.length > 0 ? `<div style="display:flex; flex-wrap:wrap; gap:0.35rem; margin-top:2px;">` + anexos.map(a => {
            const isPdf = String(a.tipo || a.nome || '').toLowerCase().includes('pdf') || String(a.url || '').toLowerCase().endsWith('.pdf');
            const safeUrl = escapePendHtml(a.url || '');
            const safeNome = escapePendHtml(a.nome || 'Anexo');
            return `<span class="vp-file-pill" onclick="window.openMaintLightbox('${safeUrl}', '${safeNome}', '${isPdf ? 'pdf' : 'image'}')" title="Visualizar anexo">
                <i data-lucide="${isPdf ? 'file-text' : 'image'}" style="width:12px; height:12px; color:#0284c7;"></i>
                <span style="max-width:150px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${safeNome}</span>
            </span>`;
        }).join('') + `</div>` : '';

        return `
            <div class="vp-item-card ${cardCls}">
                <div style="display:flex; flex-wrap:wrap; gap:0.35rem; align-items:center;">
                    ${isInfo ? `<span class="vp-chip" style="background:rgba(2,132,199,0.12); color:#0284c7; border:1px solid rgba(2,132,199,0.3);">Informativo</span>` : `<span class="vp-chip" style="background:${prioMeta.bg}; color:${prioMeta.color}; border:1px solid ${prioMeta.border};">${escapePendHtml(prioMeta.label)}</span>`}
                    ${isDone ? `<span class="vp-chip" style="background:rgba(16,185,129,0.14); color:#059669; border:1px solid rgba(16,185,129,0.34);">Concluída</span>` : ''}
                </div>
                <div class="vp-item-desc">${escapePendHtml(p.descricao || '')}</div>
                ${anexosHtml}
                <div class="vp-item-meta">
                    <span>Criado por <strong>${escapePendHtml(p.criado_por || 'Sistema')}</strong>${createdStr ? ` em ${createdStr}` : ''}</span>
                    ${isDone ? `<span>• Concluída por <strong>${escapePendHtml(p.concluido_por || 'Sistema')}</strong>${doneStr ? ` em ${doneStr}` : ''}</span>` : ''}
                </div>
                ${canWrite ? `
                    <div class="vp-actions">
                        ${!isInfo && !isDone ? `<button type="button" class="vp-act-btn done" onclick="toggleCompleteVehiclePendencia('${p.id}', true)"><i data-lucide="check" style="width:13px; height:13px;"></i> Concluir</button>` : ''}
                        ${isDone ? `<button type="button" class="vp-act-btn" onclick="toggleCompleteVehiclePendencia('${p.id}', false)"><i data-lucide="rotate-ccw" style="width:13px; height:13px;"></i> Reabrir</button>` : ''}
                        <button type="button" class="vp-act-btn" onclick="editVehiclePendencia('${p.id}')"><i data-lucide="edit-2" style="width:12px; height:12px;"></i> Editar</button>
                        <button type="button" class="vp-act-btn del" onclick="deleteVehiclePendencia('${p.id}')"><i data-lucide="trash-2" style="width:12px; height:12px;"></i> Excluir</button>
                    </div>
                ` : ''}
            </div>
        `;
    }).join('');
    if (window.lucide) lucide.createIcons();
}

window.openVehiclePendenciasModal = async function (vehicleId) {
    const v = vehicles.find(x => String(x.id) === String(vehicleId));
    if (!v) return;
    currentPendenciasVehicleId = v.id;
    window.cancelEditVehiclePendencia(true);

    const tag = document.getElementById('vpModalVehicleTag');
    if (tag) tag.textContent = `${v.placa} • ${v.modelo || ''}`;

    const banner = document.getElementById('vpSchemaMissingBanner');
    if (banner) banner.style.display = window._pendenciasSchemaMissing ? 'block' : 'none';

    const form = document.getElementById('vpForm');
    if (form) form.style.display = canWriteVehiclePendencia() ? 'flex' : 'none';

    const s = getVehiclePendenciasSummary(v.id);
    currentPendenciasTab = s.openCount > 0 ? 'ABERTAS' : (s.infoCount > 0 ? 'NOTAS' : 'ABERTAS');
    window.switchVehiclePendenciasTab(currentPendenciasTab);

    const modal = document.getElementById('vehiclePendenciasModal');
    if (modal) {
        modal.style.display = 'flex';
        modal.classList.add('active');
    }
    document.addEventListener('paste', handleVpPasteEvent);
    if (window.lucide) lucide.createIcons();
};

window.closeVehiclePendenciasModal = function () {
    const modal = document.getElementById('vehiclePendenciasModal');
    if (modal) {
        modal.style.display = 'none';
        modal.classList.remove('active');
    }
    document.removeEventListener('paste', handleVpPasteEvent);
    currentPendenciasVehicleId = null;
    window.cancelEditVehiclePendencia(true);
};

window.cancelEditVehiclePendencia = function (silent = false) {
    editingPendenciaId = null;
    pendenciaDraftFiles = [];
    pendenciaExistingAnexos = [];
    const form = document.getElementById('vpForm');
    if (form) form.reset();
    const tipoEl = document.getElementById('vpTipo');
    if (tipoEl) tipoEl.value = 'PENDENCIA';
    const prioEl = document.getElementById('vpPrioridade');
    if (prioEl) prioEl.value = 'NORMAL';
    window.onPendenciaTipoChange('PENDENCIA');
    const titleEl = document.getElementById('vpFormTitle');
    if (titleEl) titleEl.textContent = 'Nova Pendência / Nota';
    const cancelBtn = document.getElementById('vpCancelEditBtn');
    if (cancelBtn) cancelBtn.style.display = 'none';
    renderVpFilePreview();
    if (!silent) document.getElementById('vpDescricao')?.focus();
};

window.editVehiclePendencia = function (pendId) {
    if (!currentPendenciasVehicleId) return;
    const p = getVehiclePendenciasList(currentPendenciasVehicleId).find(x => String(x.id) === String(pendId));
    if (!p) return;
    editingPendenciaId = p.id;
    pendenciaDraftFiles = [];
    pendenciaExistingAnexos = Array.isArray(p.anexos) ? [...p.anexos] : [];

    document.getElementById('vpTipo').value = p.tipo || 'PENDENCIA';
    document.getElementById('vpPrioridade').value = p.prioridade || 'NORMAL';
    document.getElementById('vpDescricao').value = p.descricao || '';
    window.onPendenciaTipoChange(p.tipo || 'PENDENCIA');

    const titleEl = document.getElementById('vpFormTitle');
    if (titleEl) titleEl.textContent = 'Editando Registro';
    const submitBtn = document.getElementById('vpSubmitBtn');
    if (submitBtn) submitBtn.textContent = 'Salvar Alteração';
    const cancelBtn = document.getElementById('vpCancelEditBtn');
    if (cancelBtn) cancelBtn.style.display = 'inline-block';

    renderVpFilePreview();
    document.getElementById('vpDescricao')?.focus();
};

window.saveVehiclePendencia = async function (e) {
    if (e) e.preventDefault();
    if (!client || !currentPendenciasVehicleId) return;
    if (!canWriteVehiclePendencia()) {
        alert('Você não tem permissão para registrar pendências.');
        return;
    }
    if (window._pendenciasSchemaMissing) {
        alert('Execute o script sql/69_veiculo_pendencias_notas.sql no SQL Editor do Supabase antes de salvar.');
        return;
    }

    const tipo = document.getElementById('vpTipo')?.value || 'PENDENCIA';
    const prioridade = tipo === 'INFORMATIVO' ? 'NORMAL' : (document.getElementById('vpPrioridade')?.value || 'NORMAL');
    const descricao = (document.getElementById('vpDescricao')?.value || '').trim();
    if (!descricao) return;

    const btn = document.getElementById('vpSubmitBtn');
    if (btn) btn.disabled = true;

    try {
        // Upload de novos anexos no bucket veiculo-historico
        const uploadedAnexos = [];
        for (const f of pendenciaDraftFiles) {
            const safeName = String(f.name || 'anexo').replace(/[^a-zA-Z0-9._-]/g, '_');
            const path = `pendencias/${currentPendenciasVehicleId}/${Date.now()}_${Math.random().toString(36).slice(2, 6)}_${safeName}`;
            const { error: upErr } = await client.storage.from('veiculo-historico').upload(path, f, { upsert: true });
            if (upErr) {
                console.warn('[Pendências] Falha no upload de anexo:', upErr.message);
                continue;
            }
            const { data: pubData } = client.storage.from('veiculo-historico').getPublicUrl(path);
            uploadedAnexos.push({
                nome: f.name,
                tipo: f.type || '',
                path,
                url: pubData?.publicUrl || ''
            });
        }

        const finalAnexos = [...pendenciaExistingAnexos, ...uploadedAnexos];
        const userNome = getPendenciaUserName();
        const nowIso = new Date().toISOString();
        const key = String(currentPendenciasVehicleId);
        if (!vehiclePendenciasMap[key]) vehiclePendenciasMap[key] = [];

        if (editingPendenciaId) {
            const { data: saved, error } = await client
                .from('veiculo_pendencias')
                .update({ tipo, prioridade, descricao, anexos: finalAnexos, updated_at: nowIso })
                .eq('id', editingPendenciaId)
                .select()
                .single();
            if (error) throw error;
            const idx = vehiclePendenciasMap[key].findIndex(x => String(x.id) === String(editingPendenciaId));
            if (idx !== -1) vehiclePendenciasMap[key][idx] = saved;
        } else {
            const { data: saved, error } = await client
                .from('veiculo_pendencias')
                .insert([{
                    veiculo_id: currentPendenciasVehicleId,
                    tipo,
                    categoria: 'GERAL',
                    prioridade,
                    descricao,
                    status: 'ABERTA',
                    anexos: finalAnexos,
                    criado_por: userNome,
                    empresa_id: window.currentEmpresaId || null
                }])
                .select()
                .single();
            if (error) throw error;
            vehiclePendenciasMap[key].unshift(saved);
            currentPendenciasTab = tipo === 'INFORMATIVO' ? 'NOTAS' : 'ABERTAS';
        }

        const vehObj = vehicles.find(v => String(v.id) === key);
        if (typeof window.registrarLog === 'function') {
            window.registrarLog('frota', editingPendenciaId ? 'ALTERAÇÃO' : 'INCLUSÃO', `${editingPendenciaId ? 'Editou' : 'Registrou'} ${tipo === 'INFORMATIVO' ? 'nota informativa' : 'pendência'} no veículo ${vehObj?.placa || key}: ${descricao}`);
        }

        window.cancelEditVehiclePendencia(true);
        window.switchVehiclePendenciasTab(currentPendenciasTab);
        renderAll();
    } catch (err) {
        if (String(err?.message || '').includes('veiculo_pendencias_prioridade_check')) {
            alert('Execute o script sql/70_pendencias_prioridade_leve.sql no SQL Editor do Supabase para habilitar a prioridade "Leve".');
        } else {
            alert('Erro ao salvar pendência/nota: ' + (err.message || err));
        }
    } finally {
        if (btn) btn.disabled = false;
    }
};

window.toggleCompleteVehiclePendencia = async function (pendId, markDone) {
    if (!client || !currentPendenciasVehicleId) return;
    if (!canWriteVehiclePendencia()) return;
    const key = String(currentPendenciasVehicleId);
    const list = vehiclePendenciasMap[key] || [];
    const target = list.find(x => String(x.id) === String(pendId));
    if (!target) return;

    const nowIso = new Date().toISOString();
    const userNome = getPendenciaUserName();
    const payload = markDone
        ? { status: 'CONCLUIDA', concluido_por: userNome, concluido_em: nowIso, updated_at: nowIso }
        : { status: 'ABERTA', concluido_por: null, concluido_em: null, updated_at: nowIso };

    try {
        const { data: saved, error } = await client
            .from('veiculo_pendencias')
            .update(payload)
            .eq('id', pendId)
            .select()
            .single();
        if (error) throw error;
        const idx = list.findIndex(x => String(x.id) === String(pendId));
        if (idx !== -1) list[idx] = saved;

        const vehObj = vehicles.find(v => String(v.id) === key);
        if (typeof window.registrarLog === 'function') {
            window.registrarLog('frota', 'ALTERAÇÃO', `${markDone ? 'Concluiu' : 'Reabriu'} pendência no veículo ${vehObj?.placa || key}: ${target.descricao}`);
        }

        renderVehiclePendenciasList();
        renderAll();
    } catch (err) {
        alert('Erro ao atualizar status da pendência: ' + (err.message || err));
    }
};

window.deleteVehiclePendencia = async function (pendId) {
    if (!client || !currentPendenciasVehicleId) return;
    if (!canWriteVehiclePendencia()) return;
    if (!confirm('Excluir este registro permanentemente?')) return;

    const key = String(currentPendenciasVehicleId);
    const list = vehiclePendenciasMap[key] || [];
    const target = list.find(x => String(x.id) === String(pendId));
    try {
        const paths = (target?.anexos || []).map(a => a.path).filter(Boolean);
        if (paths.length > 0) {
            try { await client.storage.from('veiculo-historico').remove(paths); } catch (_) {}
        }
        const { error } = await client.from('veiculo_pendencias').delete().eq('id', pendId);
        if (error) throw error;
        vehiclePendenciasMap[key] = list.filter(x => String(x.id) !== String(pendId));
        if (editingPendenciaId === pendId) window.cancelEditVehiclePendencia(true);
        renderVehiclePendenciasList();
        renderAll();
    } catch (err) {
        alert('Erro ao excluir registro: ' + (err.message || err));
    }
};

// --- Seleção de Veículos para Exportação (PDF / Excel) ---
let selectedVehicleIds = new Set();
window.selectedVehicleIds = selectedVehicleIds;

function updateVehicleSelectionUI() {
    const count = selectedVehicleIds.size;
    const pdfLabel = document.getElementById('pdfBtnLabel');
    if (pdfLabel) {
        pdfLabel.innerHTML = count > 0
            ? `<i data-lucide="file-text" style="width: 14px;"></i> PDF (${count})`
            : `<i data-lucide="file-text" style="width: 14px;"></i> PDF`;
    }

    const excelLabel = document.getElementById('excelBtnLabel');
    if (excelLabel) {
        excelLabel.innerHTML = count > 0
            ? `<i data-lucide="file-spreadsheet" style="width: 14px;"></i> Excel (${count})`
            : `<i data-lucide="file-spreadsheet" style="width: 14px;"></i> Excel`;
    }

    const badge = document.getElementById('selectionBadge-vehicles');
    const badgeText = document.getElementById('selectionCountText-vehicles');
    if (badge && badgeText) {
        if (count > 0) {
            badge.style.display = 'inline-flex';
            badgeText.innerText = `${count} ${count === 1 ? 'veículo selecionado' : 'veículos selecionados'}`;
        } else {
            badge.style.display = 'none';
        }
    }

    // Atualizar estado do checkbox do cabeçalho
    const selectAll = document.getElementById('selectAllVehicles');
    if (selectAll) {
        const visibleVehicles = typeof getFilteredVehicles === 'function' ? getFilteredVehicles() : [];
        if (visibleVehicles.length === 0) {
            selectAll.checked = false;
            selectAll.indeterminate = false;
        } else {
            const allVisibleSelected = visibleVehicles.every(v => selectedVehicleIds.has(String(v.id)));
            const someVisibleSelected = visibleVehicles.some(v => selectedVehicleIds.has(String(v.id)));

            selectAll.checked = allVisibleSelected;
            selectAll.indeterminate = !allVisibleSelected && someVisibleSelected;
        }
    }

    if (window.lucide) lucide.createIcons();
}
window.updateVehicleSelectionUI = updateVehicleSelectionUI;

function toggleVehicleSelection(id, isChecked) {
    const sId = String(id);
    if (isChecked) {
        selectedVehicleIds.add(sId);
    } else {
        selectedVehicleIds.delete(sId);
    }

    const cb = document.querySelector(`.vehicle-checkbox[value="${id}"]`);
    if (cb) {
        const row = cb.closest('tr');
        if (row) {
            if (isChecked) row.classList.add('row-selected');
            else row.classList.remove('row-selected');
        }
    }

    updateVehicleSelectionUI();
}
window.toggleVehicleSelection = toggleVehicleSelection;

function toggleSelectAllVehicles(isChecked) {
    const visibleVehicles = typeof getFilteredVehicles === 'function' ? getFilteredVehicles() : [];
    visibleVehicles.forEach(v => {
        const sId = String(v.id);
        if (isChecked) {
            selectedVehicleIds.add(sId);
        } else {
            selectedVehicleIds.delete(sId);
        }
    });

    renderFullVehicles();
}
window.toggleSelectAllVehicles = toggleSelectAllVehicles;

function clearVehicleSelection() {
    selectedVehicleIds.clear();
    renderFullVehicles();
}
window.clearVehicleSelection = clearVehicleSelection;

// ============================================================
//  COLUMN MANAGER
// ============================================================

const SYSTEM_DEFAULT_COL_DEFS = {
    dashboard: [
        { key: 'placa', label: 'Placa', visible: true },
        { key: 'modelo', label: 'Modelo', visible: true },
        { key: 'km_atual', label: 'KM Atual', visible: true },
        { key: 'condutor', label: 'Alocação Atual', visible: true },
        { key: 'whats', label: 'WhatsApp', visible: true },
        { key: 'actions', label: 'Ações', visible: true },
    ],
    vehicles: [
        { key: 'placa', label: 'Placa', visible: true },
        { key: 'marca_modelo', label: 'Marca/Modelo', visible: true },
        { key: 'motorista_alocado', label: 'Alocação', visible: true },
        { key: 'proprietario', label: 'Proprietário', visible: true },
        { key: 'venc_seguro', label: 'Venc. Seguro', visible: true },
        { key: 'tipo_seguro', label: 'Tipo de Seguro', visible: false },
        { key: 'seguradora', label: 'Seguradora', visible: false },
        { key: 'numero_apolice', label: 'Nº Apólice', visible: false },
        { key: 'valor_premio', label: 'Valor Prêmio', visible: false },
        { key: 'valor_franquia', label: 'Valor Franquia', visible: false },
        { key: 'forma_pagamento', label: 'Forma Pgto.', visible: false },
        { key: 'corretor_seguro', label: 'Corretor', visible: false },
        { key: 'proponente_seguro', label: 'Proponente', visible: false },
        { key: 'endosso_proposta', label: 'Endosso', visible: false },
        { key: 'ci_seguro', label: 'CI Seguro', visible: false },
        { key: 'parcelas_pagamento', label: 'Parcelas', visible: false },
        { key: 'classificacao', label: 'Classificação', visible: false },
        { key: 'tipo_combustivel', label: 'Combustível', visible: true },
        { key: 'status', label: 'Status', visible: false },
        { key: 'cor', label: 'Cor', visible: false },
        { key: 'ano_fabricacao', label: 'Ano Fab.', visible: false },
        { key: 'ano_modelo', label: 'Ano Modelo', visible: false },
        { key: 'renavam', label: 'RENAVAM', visible: false },
        { key: 'chassi', label: 'Chassi', visible: false },
        { key: 'numero_motor', label: 'Nº Motor', visible: false },
        { key: 'codigo_fipe', label: 'Cód. FIPE', visible: false },
        { key: 'valor_fipe_mes', label: 'Valor FIPE', visible: false },
        { key: 'nome_documento', label: 'Nome Doc.', visible: false },
        { key: 'cpf_cnpj', label: 'CPF/CNPJ', visible: false },
        { key: 'canvas_url', label: 'Canvas Avarias', visible: false },
        { key: 'condutor_principal', label: 'Condutor Seguro', visible: false },
        { key: 'data_aquisicao_nf', label: 'Dt. Aquisição', visible: false },
        { key: 'data_saida_nf', label: 'Dt. Saída', visible: false },
        { key: 'fornecedor_aquisicao', label: 'Fornecedor', visible: false },
        { key: 'actions', label: 'Ações', visible: true },
    ],
    drivers: [
        { key: 'nome_completo', label: 'Nome Completo', visible: true },
        { key: 'cpf', label: 'CPF', visible: true },
        { key: 'tipo_contrato', label: 'Tipo (PF/PJ)', visible: false },
        { key: 'pj_razao_social', label: 'Razão Social (PJ)', visible: false },
        { key: 'pj_cnpj', label: 'CNPJ (PJ)', visible: false },
        { key: 'pj_nome_fantasia', label: 'Nome Fantasia (PJ)', visible: false },
        { key: 'pj_pix', label: 'Chave PIX (PJ)', visible: false },
        { key: 'cnh_cat', label: 'CNH / Categoria', visible: true },
        { key: 'vencimento_cnh', label: 'Vencimento CNH', visible: true },
        { key: 'idade', label: 'Idade', visible: true },
        { key: 'vinculos_seguro', label: 'Qtd. Seguros Principal', visible: true },
        { key: 'contato_whatsapp', label: 'WhatsApp', visible: false },
        { key: 'data_nascimento', label: 'Nascimento', visible: false },
        { key: 'status', label: 'Status', visible: true },
        { key: 'actions', label: 'Ações', visible: true },
    ],
};

function cloneColList(list) {
    return (list || []).map(c => ({ key: c.key, label: c.label, visible: !!c.visible }));
}

function cloneAllColDefs(defs) {
    const out = {};
    ['dashboard', 'vehicles', 'drivers'].forEach(tab => {
        if (defs && Array.isArray(defs[tab])) out[tab] = cloneColList(defs[tab]);
    });
    return out;
}

let COL_DEFS = cloneAllColDefs(SYSTEM_DEFAULT_COL_DEFS);
let USER_DEFAULT_COL_DEFS = {};
let colCloudSyncTimer = null;

function getCurrentColUserEmail() {
    const email = (window.currentUser?.email || window.currentUserAccess?.email || localStorage.getItem('user_email') || 'default').toLowerCase().trim();
    return email || 'default';
}

function getColStorageKey() {
    return 'frotalink_cols_v3_' + getCurrentColUserEmail();
}

function mergeTabCols(tab, savedTabCols) {
    const sysCols = SYSTEM_DEFAULT_COL_DEFS[tab] || [];
    if (!Array.isArray(savedTabCols) || savedTabCols.length === 0) {
        return cloneColList(sysCols);
    }
    const sysMap = new Map(sysCols.map(c => [c.key, c]));
    const savedKeys = new Set();
    const merged = [];

    savedTabCols.forEach(sc => {
        if (!sc || !sc.key || !sysMap.has(sc.key) || savedKeys.has(sc.key)) return;
        savedKeys.add(sc.key);
        const sys = sysMap.get(sc.key);
        merged.push({ key: sc.key, label: sys.label, visible: !!sc.visible });
    });

    sysCols.forEach(sys => {
        if (!savedKeys.has(sys.key)) {
            merged.push({ key: sys.key, label: sys.label, visible: !!sys.visible });
        }
    });

    if (tab === 'dashboard' || tab === 'vehicles' || tab === 'drivers') {
        const idx = merged.findIndex(c => c.key === 'actions');
        if (idx !== -1) {
            const [actionCol] = merged.splice(idx, 1);
            actionCol.visible = true;
            merged.push(actionCol);
        } else {
            merged.push({ key: 'actions', label: 'Ações', visible: true });
        }
    }
    return merged;
}

function showColToast(msg, type = 'success') {
    if (typeof document === 'undefined' || !document.body) return;
    const existing = document.getElementById('frotalink-col-toast');
    if (existing) existing.remove();
    const toast = document.createElement('div');
    toast.id = 'frotalink-col-toast';
    toast.style.cssText = `position:fixed;bottom:24px;right:24px;z-index:99999;padding:0.75rem 1.15rem;border-radius:10px;font-size:0.84rem;font-weight:700;color:#fff;box-shadow:0 10px 25px rgba(0,0,0,0.2);display:flex;align-items:center;gap:8px;background:${type === 'info' ? '#0284c7' : '#059669'};transition:opacity 0.25s ease;`;
    toast.textContent = msg;
    document.body.appendChild(toast);
    setTimeout(() => { toast.style.opacity = '0'; setTimeout(() => toast.remove(), 260); }, 2800);
}

function ensureActionsAtEnd(tab) {
    if (!COL_DEFS[tab]) return;
    if (tab !== 'dashboard' && tab !== 'vehicles' && tab !== 'drivers') return;
    const idx = COL_DEFS[tab].findIndex(c => c.key === 'actions');
    if (idx !== -1) {
        const [actionCol] = COL_DEFS[tab].splice(idx, 1);
        actionCol.visible = true; // sempre visível na tabela
        COL_DEFS[tab].push(actionCol);
    } else {
        COL_DEFS[tab].push({ key: 'actions', label: 'Ações', visible: true });
    }
}

function loadColConfig() {
    COL_DEFS = cloneAllColDefs(SYSTEM_DEFAULT_COL_DEFS);
    USER_DEFAULT_COL_DEFS = {};
    try {
        const saved = localStorage.getItem(getColStorageKey());
        if (saved) {
            const parsed = JSON.parse(saved);
            const currentSource = (parsed && parsed.current) ? parsed.current : parsed;
            const defaultsSource = (parsed && parsed.defaults) ? parsed.defaults : {};
            ['dashboard', 'vehicles', 'drivers'].forEach(tab => {
                if (currentSource && Array.isArray(currentSource[tab])) {
                    COL_DEFS[tab] = mergeTabCols(tab, currentSource[tab]);
                }
                if (defaultsSource && Array.isArray(defaultsSource[tab])) {
                    USER_DEFAULT_COL_DEFS[tab] = mergeTabCols(tab, defaultsSource[tab]);
                }
                ensureActionsAtEnd(tab);
            });
        } else {
            ensureActionsAtEnd('dashboard');
            ensureActionsAtEnd('vehicles');
            ensureActionsAtEnd('drivers');
        }
    } catch (e) {
        ensureActionsAtEnd('dashboard');
        ensureActionsAtEnd('vehicles');
        ensureActionsAtEnd('drivers');
    }
}

async function pushColConfigToCloud(payloadToSave) {
    const sb = (typeof window !== 'undefined' && window.authClient) || client;
    const email = getCurrentColUserEmail();
    if (!sb || !email || email === 'default') return;
    try {
        const payload = payloadToSave || {
            current: COL_DEFS,
            defaults: USER_DEFAULT_COL_DEFS,
            updatedAt: new Date().toISOString()
        };
        const { error } = await sb
            .from('user_column_preferences')
            .upsert({
                user_email: email,
                user_id: (typeof window !== 'undefined' && window.currentUser?.id) || null,
                empresa_id: (typeof window !== 'undefined' && window.currentEmpresaId) || null,
                modulo: 'frota',
                current_cols: payload.current,
                default_cols: payload.defaults,
                updated_at: payload.updatedAt
            }, { onConflict: 'user_email,modulo' });
        if (error) console.warn('[ColPrefs] Cloud save skipped:', error.message);
    } catch (e) {
        console.warn('[ColPrefs] Cloud save exception:', e);
    }
}

async function syncColConfigFromCloud() {
    const sb = (typeof window !== 'undefined' && window.authClient) || client;
    if (!sb) return;

    let email = getCurrentColUserEmail();
    if (email === 'default') {
        for (let i = 0; i < 12 && email === 'default'; i++) {
            await new Promise(r => setTimeout(r, 150));
            email = getCurrentColUserEmail();
        }
        if (email !== 'default') loadColConfig();
    }
    if (!email || email === 'default') return;

    try {
        const { data, error } = await sb
            .from('user_column_preferences')
            .select('current_cols, default_cols, updated_at')
            .eq('user_email', email)
            .eq('modulo', 'frota')
            .maybeSingle();

        if (error) {
            console.warn('[ColPrefs] Cloud load skipped:', error.message);
            return;
        }

        const storageKey = getColStorageKey();
        const localRaw = localStorage.getItem(storageKey);
        const localParsed = localRaw ? JSON.parse(localRaw) : null;

        if (data) {
            const cloudTime = data.updated_at ? new Date(data.updated_at).getTime() : 0;
            const localTime = localParsed?.updatedAt ? new Date(localParsed.updatedAt).getTime() : 0;

            if (!localParsed || cloudTime >= localTime) {
                ['dashboard', 'vehicles', 'drivers'].forEach(tab => {
                    if (data.current_cols && Array.isArray(data.current_cols[tab])) {
                        COL_DEFS[tab] = mergeTabCols(tab, data.current_cols[tab]);
                    }
                    if (data.default_cols && Array.isArray(data.default_cols[tab])) {
                        USER_DEFAULT_COL_DEFS[tab] = mergeTabCols(tab, data.default_cols[tab]);
                    } else {
                        delete USER_DEFAULT_COL_DEFS[tab];
                    }
                    ensureActionsAtEnd(tab);
                });
                localStorage.setItem(storageKey, JSON.stringify({
                    current: COL_DEFS,
                    defaults: USER_DEFAULT_COL_DEFS,
                    updatedAt: data.updated_at || new Date().toISOString()
                }));
                if (typeof renderAll === 'function') renderAll();
                ['dashboard', 'vehicles', 'drivers'].forEach(tab => {
                    const panel = document.getElementById('colPanel-' + tab);
                    if (panel && panel.style.display !== 'none') renderColPanel(tab);
                });
            } else {
                await pushColConfigToCloud(localParsed);
            }
        } else if (localParsed) {
            await pushColConfigToCloud(localParsed);
        }
    } catch (e) {
        console.warn('[ColPrefs] Cloud sync error:', e);
    }
}

function saveColConfig(immediateCloud = false) {
    const payload = {
        current: COL_DEFS,
        defaults: USER_DEFAULT_COL_DEFS,
        updatedAt: new Date().toISOString()
    };
    localStorage.setItem(getColStorageKey(), JSON.stringify(payload));
    if (immediateCloud) {
        if (colCloudSyncTimer) clearTimeout(colCloudSyncTimer);
        pushColConfigToCloud(payload);
    } else {
        if (colCloudSyncTimer) clearTimeout(colCloudSyncTimer);
        colCloudSyncTimer = setTimeout(() => pushColConfigToCloud(payload), 300);
    }
}

function getActiveCols(tab) {
    ensureActionsAtEnd(tab);
    const active = COL_DEFS[tab].filter(c => c.visible && c.key !== 'actions');
    if (COL_DEFS[tab].some(c => c.key === 'actions') || tab === 'vehicles' || tab === 'drivers') {
        active.push({ key: 'actions', label: 'Ações', visible: true });
    }
    return active;
}

// ---------- Panel UI ----------

function toggleColPanel(tab) {
    const panel = document.getElementById('colPanel-' + tab);
    if (!panel) return;
    const isOpen = panel.style.display !== 'none';
    panel.style.display = isOpen ? 'none' : 'block';
    if (!isOpen) renderColPanel(tab);
}

function renderColPanel(tab) {
    const list = document.getElementById('colList-' + tab);
    if (!list) return;

    ensureActionsAtEnd(tab);

    const hasUserDefault = !!(USER_DEFAULT_COL_DEFS && Array.isArray(USER_DEFAULT_COL_DEFS[tab]));
    const badgeEl = document.getElementById('colDefaultBadge-' + tab);
    const sysBtnEl = document.getElementById('btnColSystemReset-' + tab);
    if (badgeEl) badgeEl.style.display = hasUserDefault ? 'inline-flex' : 'none';
    if (sysBtnEl) sysBtnEl.style.display = hasUserDefault ? 'inline-block' : 'none';

    list.innerHTML = COL_DEFS[tab].map((col, idx) => {
        const isActions = col.key === 'actions';
        if (isActions) {
            return `
                <div class="col-chip"
                     style="background: rgba(16, 185, 129, 0.12); border-color: rgba(16, 185, 129, 0.35); color: #10b981; font-weight: 700; cursor: default;"
                     data-tab="${tab}"
                     data-idx="${idx}"
                     id="chip-${tab}-${idx}"
                     title="Coluna fixa sempre no final da tabela">
                    <span style="font-size: 0.8rem;">📌</span>
                    <span>${col.label} <small style="font-size: 0.68rem; opacity: 0.85;">(Sempre no final)</small></span>
                    <button class="col-chip-eye" style="opacity: 0.8; cursor: not-allowed;" title="A coluna de ações é sempre visível como a última coluna da tabela" type="button" disabled>
                        👁
                    </button>
                </div>
            `;
        }

        return `
            <div class="col-chip ${col.visible ? '' : 'hidden-col'}"
                 draggable="true"
                 data-tab="${tab}"
                 data-idx="${idx}"
                 id="chip-${tab}-${idx}"
                 ondragstart="onChipDragStart(event)"
                 ondragover="onChipDragOver(event)"
                 ondrop="onChipDrop(event)"
                 ondragleave="onChipDragLeave(event)"
                 ondragend="onChipDragEnd(event)">
                <span class="col-chip-grip">⠿</span>
                <span>${col.label}</span>
                <button class="col-chip-eye" title="${col.visible ? 'Ocultar coluna' : 'Mostrar coluna'}"
                        onclick="toggleColVisibility('${tab}', ${idx})" type="button">
                    ${col.visible ? '👁' : '🚫'}
                </button>
            </div>
        `;
    }).join('');

    if (typeof window !== 'undefined' && window.lucide) window.lucide.createIcons();
}

function toggleColVisibility(tab, idx) {
    if (COL_DEFS[tab][idx]?.key === 'actions') return; // Coluna de ações é sempre visível
    COL_DEFS[tab][idx].visible = !COL_DEFS[tab][idx].visible;
    ensureActionsAtEnd(tab);
    saveColConfig();
    renderColPanel(tab);
    renderAll();
}

function saveAsMyDefaultColumns(tab) {
    if (!COL_DEFS[tab]) return;
    ensureActionsAtEnd(tab);
    USER_DEFAULT_COL_DEFS[tab] = cloneColList(COL_DEFS[tab]);
    saveColConfig(true);
    renderColPanel(tab);
    showColToast('Modelo atual definido como seu padrão nesta aba!');
}
if (typeof window !== 'undefined') window.saveAsMyDefaultColumns = saveAsMyDefaultColumns;

function resetColumns(tab) {
    if (!SYSTEM_DEFAULT_COL_DEFS[tab]) return;
    const hasPersonalDefault = !!(USER_DEFAULT_COL_DEFS && Array.isArray(USER_DEFAULT_COL_DEFS[tab]));
    COL_DEFS[tab] = hasPersonalDefault
        ? mergeTabCols(tab, USER_DEFAULT_COL_DEFS[tab])
        : cloneColList(SYSTEM_DEFAULT_COL_DEFS[tab]);
    ensureActionsAtEnd(tab);
    saveColConfig(true);
    renderColPanel(tab);
    renderAll();
    showColToast(
        hasPersonalDefault
            ? 'Colunas redefinidas para o seu padrão pessoal!'
            : 'Colunas redefinidas para o padrão do sistema!',
        'info'
    );
}
if (typeof window !== 'undefined') window.resetColumns = resetColumns;

function resetColumnsToSystemDefault(tab) {
    if (!SYSTEM_DEFAULT_COL_DEFS[tab]) return;
    delete USER_DEFAULT_COL_DEFS[tab];
    COL_DEFS[tab] = cloneColList(SYSTEM_DEFAULT_COL_DEFS[tab]);
    ensureActionsAtEnd(tab);
    saveColConfig(true);
    renderColPanel(tab);
    renderAll();
    showColToast('Padrão original do sistema restaurado para esta aba.', 'info');
}
if (typeof window !== 'undefined') window.resetColumnsToSystemDefault = resetColumnsToSystemDefault;

// ---------- Drag & Drop ----------

let dragSrcTab = null;
let dragSrcIdx = null;

function onChipDragStart(e) {
    dragSrcTab = e.currentTarget.dataset.tab;
    dragSrcIdx = parseInt(e.currentTarget.dataset.idx);
    e.currentTarget.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
}

function onChipDragOver(e) {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    e.currentTarget.classList.add('drag-over');
}

function onChipDragLeave(e) {
    e.currentTarget.classList.remove('drag-over');
}

function onChipDragEnd(e) {
    e.currentTarget.classList.remove('dragging');
    document.querySelectorAll('.col-chip').forEach(c => c.classList.remove('drag-over'));
}

function onChipDrop(e) {
    e.preventDefault();
    let targetIdx = parseInt(e.currentTarget.dataset.idx);
    const targetTab = e.currentTarget.dataset.tab;

    if (dragSrcTab !== targetTab || dragSrcIdx === targetIdx) return;

    const cols = COL_DEFS[targetTab];
    // Ações nunca pode ser arrastada
    if (cols[dragSrcIdx]?.key === 'actions') return;

    // Se o destino for a coluna de ações, posiciona imediatamente antes dela
    if (cols[targetIdx]?.key === 'actions') {
        targetIdx = Math.max(0, targetIdx - 1);
    }

    const [moved] = cols.splice(dragSrcIdx, 1);
    cols.splice(targetIdx, 0, moved);

    ensureActionsAtEnd(targetTab);

    saveColConfig();
    renderColPanel(targetTab);
    renderAll();
}

// ---------- Dynamic thead render ----------

function renderThead(tab) {
    const thead = document.getElementById('thead-' + tab);
    if (!thead) return;
    const active = getActiveCols(tab);
    const sort = currentSort[tab];

    let checkCol = '';
    if (tab === 'vehicles') {
        checkCol = `
            <th class="col-checkbox" style="width: 38px; text-align: center;">
                <input type="checkbox" id="selectAllVehicles" class="checkbox-custom" onchange="toggleSelectAllVehicles(this.checked)" title="Selecionar todos os veículos visíveis">
            </th>`;
    }

    thead.innerHTML = '<tr>' + checkCol + active.map(c => {
        const isSorted = sort.key === c.key;
        const icon = isSorted ? (sort.dir === 'asc' ? 'chevron-up' : 'chevron-down') : 'chevrons-up-down';
        const isSortable = c.key !== 'actions';

        return `
            <th ${isSortable ? `onclick="handleSort('${tab}', '${c.key}')" style="cursor:pointer; user-select:none;"` : ''} 
                class="col-${c.key} ${isSortable ? 'sortable-header' : ''} ${isSorted ? 'active-sort' : ''} ${c.key === 'actions' ? 'col-actions' : ''}" data-col="${c.key}">
                <div class="th-content" style="display: flex; align-items: center; gap: 0.35rem; justify-content: ${c.key === 'actions' ? 'center' : 'flex-start'}">
                    <span class="th-label">${c.label}</span>
                    ${isSortable ? `<i data-lucide="${icon}" class="sort-icon" style="width:12px; height:12px; flex-shrink:0; opacity:${isSorted ? 1 : 0.4}"></i>` : ''}
                </div>
            </th>`;
    }).join('') + '</tr>';
    if (window.lucide) lucide.createIcons();
}

function handleSort(tab, key) {
    if (currentSort[tab].key === key) {
        currentSort[tab].dir = currentSort[tab].dir === 'asc' ? 'desc' : 'asc';
    } else {
        currentSort[tab].key = key;
        currentSort[tab].dir = 'asc';
    }
    renderAll();
}

function getVehicleAllocationDisplay(v) {
    if (!v) return '';
    const d1 = v.motorista_alocado?.nome_completo;
    const d2 = v.motorista_alocado_2?.nome_completo;
    if (d1 && d2) return `${d1} / ${d2}`;
    if (d1) return d1;
    if (d2) return d2;

    const statusAlocUpper = (v.status_alocacao || '').toUpperCase().trim();
    if (['GARAGEM', 'MANUTENCAO', 'DISPONIVEL'].includes(statusAlocUpper)) {
        return statusAlocUpper;
    }
    return 'DISPONÍVEL';
}

function sortVehiclesList(list, sort) {
    if (!list || !Array.isArray(list)) return [];
    if (!sort) return list;
    return list.sort((a, b) => {
        let valA, valB;
        if (sort.key === 'condutor_principal') {
            valA = (a.motoristas?.nome_completo || '').toLowerCase();
            valB = (b.motoristas?.nome_completo || '').toLowerCase();
        } else if (sort.key === 'motorista_alocado') {
            valA = getVehicleAllocationDisplay(a).toLowerCase();
            valB = getVehicleAllocationDisplay(b).toLowerCase();
        } else if (sort.key === 'marca_modelo') {
            valA = ((a.marca || '') + ' ' + (a.modelo || '')).toLowerCase();
            valB = ((b.marca || '') + ' ' + (b.modelo || '')).toLowerCase();
        } else if (sort.key === 'venc_seguro') {
            valA = a.vencimento_seguro ? new Date(a.vencimento_seguro).getTime() : 0;
            valB = b.vencimento_seguro ? new Date(b.vencimento_seguro).getTime() : 0;
            return sort.dir === 'asc' ? valA - valB : valB - valA;
        } else if (typeof a[sort.key] === 'number') {
            valA = a[sort.key] || 0;
            valB = b[sort.key] || 0;
            return sort.dir === 'asc' ? valA - valB : valB - valA;
        } else {
            valA = (a[sort.key] || '').toString().toLowerCase();
            valB = (b[sort.key] || '').toString().toLowerCase();
        }
        const cmp = sort.dir === 'asc'
            ? valA.localeCompare(valB, 'pt-BR', { sensitivity: 'base' })
            : valB.localeCompare(valA, 'pt-BR', { sensitivity: 'base' });
        if (cmp !== 0) return cmp;
        return (a.placa || '').localeCompare(b.placa || '');
    });
}

// --- Funções de UI ---

function switchView(viewName) {
    // Alternar botões desktop
    document.querySelectorAll('.tab-btn').forEach(btn => {
        btn.classList.remove('active');
        if (btn.getAttribute('onclick') && btn.getAttribute('onclick').includes(viewName)) btn.classList.add('active');
    });

    // Alternar botões mobile bottom nav
    document.querySelectorAll('.mob-nav-item').forEach(btn => {
        btn.classList.toggle('active', btn.getAttribute('data-tab') === viewName);
    });

    // Alternar seções
    document.querySelectorAll('.view-section').forEach(section => {
        section.classList.remove('active');
    });
    const targetSection = document.getElementById(viewName + 'View');
    if (targetSection) targetSection.classList.add('active');
}

window.switchMobileNav = function (tab) {
    if (tab === 'setup') tab = 'dashboard';
    switchView(tab);
    if (window.innerWidth <= 768) {
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }
};

function renderAll() {
    renderVehicles();
    renderFullVehicles();
    renderFullDrivers();
    checkNotifications(); // 🔔 Atualiza notificações sempre que renderizar
    updateUnlinkedDrivers(); // 👥 Atualiza motoristas sem veículo
    updateMaintenanceDropdown();
    // ⚠️ fetchWhatsAppConfig() removido daqui para evitar duplicidade de notificações.
    // É carregado apenas uma vez no init e ao salvar/abrir as configs.
}

// ============================================================
//  NOTIFICAÇÕES
// ============================================================

function toggleNotiPanel(e) {
    if (e) {
        if (typeof e.stopPropagation === 'function') e.stopPropagation();
        if (typeof e.preventDefault === 'function') e.preventDefault();
    }
    const panel = document.getElementById('notiPanel');
    const uPanel = document.getElementById('unlinkedPanel');
    if (uPanel && uPanel.classList.contains('active')) {
        uPanel.classList.remove('active');
    }
    if (panel) {
        panel.classList.toggle('active');
    }
}
window.toggleNotiPanel = toggleNotiPanel;

function checkNotifications() {
    if (!drivers.length && !vehicles.length) return;

    const alerts = [];
    const today = new Date();
    today.setHours(0, 0, 0, 0); // Considerar apenas a data

    // CNH Alerts (Drivers) - 2 meses antes (60 dias aprox)
    drivers.forEach(d => {
        if (!d.vencimento_cnh) return;
        const venc = new Date(d.vencimento_cnh + 'T00:00:00'); // Garantir timezone local
        const diffTime = venc - today;
        const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

        if (diffDays < 0) {
            alerts.push({
                type: 'expired',
                title: 'CNH Vencida 🔴',
                desc: `Motorista: ${d.nome_completo}`,
                date: formatDate(d.vencimento_cnh),
                itemType: 'driver',
                id: d.id,
                diffDays: diffDays
            });
        } else if (diffDays <= 60) {
            alerts.push({
                type: 'warning',
                title: 'CNH a Vencer 🟠',
                desc: `Motorista: ${d.nome_completo} em ${diffDays} dias`,
                date: formatDate(d.vencimento_cnh),
                itemType: 'driver',
                id: d.id,
                diffDays: diffDays
            });
        }
    });

    // Seguro Alerts (Vehicles) - 1 mês antes (30 dias aprox)
    vehicles.forEach(v => {
        if (!v.vencimento_seguro) return;
        const venc = new Date(v.vencimento_seguro + 'T00:00:00');
        const diffTime = venc - today;
        const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

        if (diffDays < 0) {
            alerts.push({
                type: 'expired',
                title: 'Seguro Vencido 🔴',
                desc: `Veículo: ${v.placa} (${v.modelo})`,
                date: formatDate(v.vencimento_seguro),
                itemType: 'vehicle',
                id: v.id,
                diffDays: diffDays
            });
        } else if (diffDays <= 30) {
            alerts.push({
                type: 'warning',
                title: 'Seguro a Vencer 🟠',
                desc: `Veículo: ${v.placa} em ${diffDays} dias`,
                date: formatDate(v.vencimento_seguro),
                itemType: 'vehicle',
                id: v.id,
                diffDays: diffDays
            });
        }
    });

    // Ordenar alertas: primeiro os vencidos (negativos menores), depois os mais próximos (positivos menores)
    alerts.sort((a, b) => a.diffDays - b.diffDays);

    updateNotiUI(alerts);
    updateVehicleAlertsCount();
}

function updateNotiUI(alerts) {
    const badge = document.getElementById('notiBadge');
    const mobileBadge = document.getElementById('mobileNotiBadge');
    const list = document.getElementById('notiList');
    if (!list) return;

    if (alerts.length > 0) {
        if (badge) {
            badge.innerText = alerts.length;
            badge.style.display = 'flex';
        }
        if (mobileBadge) {
            mobileBadge.innerText = alerts.length;
            mobileBadge.style.display = 'flex';
        }

        list.innerHTML = alerts.map(a => `
            <div class="noti-item noti-type-${a.type}" onclick="focusNotiItem('${a.itemType}', '${a.id}')">
                <div class="noti-item-title">${a.title}</div>
                <div class="noti-item-desc">${a.desc}</div>
                <div class="noti-date">Data: ${a.date}</div>
            </div>
        `).join('');
    } else {
        if (badge) badge.style.display = 'none';
        if (mobileBadge) mobileBadge.style.display = 'none';
        list.innerHTML = '<div class="noti-empty">Nenhuma pendência encontrada ✨</div>';
    }
}

function focusNotiItem(type, id) {
    if (type === 'driver') {
        switchView('drivers');
        const searchInput = document.getElementById('searchInput');
        const driver = drivers.find(d => d.id === id);
        if (driver && searchInput) {
            searchInput.value = driver.nome_completo;
            renderAll();
        }
    } else {
        switchView('vehicles');
        const searchInput = document.getElementById('searchInput');
        const vehicle = vehicles.find(v => v.id === id);
        if (vehicle && searchInput) {
            searchInput.value = vehicle.placa;
            renderAll();
        }
    }
    toggleNotiPanel();
}

// --- Motoristas Sem Veículo ---

function toggleUnlinkedPanel(e) {
    if (e) {
        if (typeof e.stopPropagation === 'function') e.stopPropagation();
        if (typeof e.preventDefault === 'function') e.preventDefault();
    }
    const panel = document.getElementById('unlinkedPanel');
    const notiPanel = document.getElementById('notiPanel');
    if (notiPanel && notiPanel.classList.contains('active')) {
        notiPanel.classList.remove('active');
    }
    if (panel) panel.classList.toggle('active');
}
window.toggleUnlinkedPanel = toggleUnlinkedPanel;

function updateUnlinkedDrivers() {
    const badge = document.getElementById('unlinkedBadge');
    const mobileBadge = document.getElementById('mobileUnlinkedBadge');
    const list = document.getElementById('unlinkedList');
    if (!list) return;

    // Motoristas ativos que não estão em NENHUMA alocação operacional de veículo ativo (1º ou 2º condutor)
    const occupiedDriverIds = vehicles
        .filter(v => v.status === 'ATIVO' || !v.status)
        .flatMap(v => {
            const ids = [];
            if (v.motorista_alocado_id) ids.push(v.motorista_alocado_id);
            if (v.motorista_alocado_2_id) ids.push(v.motorista_alocado_2_id);
            return ids;
        })
        .filter(id => id);

    const unlinked = drivers.filter(d => d.status === 'ATIVO' && !occupiedDriverIds.includes(d.id));

    if (unlinked.length > 0) {
        if (badge) {
            badge.innerText = unlinked.length;
            badge.style.display = 'flex';
        }
        if (mobileBadge) {
            mobileBadge.innerText = unlinked.length;
            mobileBadge.style.display = 'flex';
        }

        list.innerHTML = unlinked.map(d => `
            <div class="noti-item" style="border-left: 4px solid #818cf8; cursor: default;">
                <div class="noti-item-title" style="color: #818cf8;">Motorista Disponível</div>
                <div class="noti-item-desc">${d.nome_completo}</div>
                <div class="noti-date">CPF: ${d.cpf || '-'} ${d.contato_whatsapp ? '• ' + d.contato_whatsapp : ''}</div>
            </div>
        `).join('');
    } else {
        if (badge) badge.style.display = 'none';
        if (mobileBadge) mobileBadge.style.display = 'none';
        list.innerHTML = '<div class="noti-empty">Todos os motoristas estão alocados ✨</div>';
    }
}

function focusUnlinkedDriver(id) {
    switchView('drivers');
    const searchInput = document.getElementById('searchInput');
    const driver = drivers.find(d => d.id === id);
    if (driver && searchInput) {
        searchInput.value = driver.nome_completo;
        renderAll();
    }
    toggleUnlinkedPanel();
}

// ============================================================
//  DETALHAMENTO (POP-UPS)
// ============================================================

window.navigateToVehicleModule = function(modulo, placa) {
    const cleanPlaca = String(placa || '').trim().toUpperCase();
    if (!cleanPlaca) return;
    const enc = encodeURIComponent(cleanPlaca);
    const routes = {
        abastecimento: `abastecimento.html?placa=${enc}`,
        manutencao: `manutencao.html?placa=${enc}`,
        compras: `compras.html?placa=${enc}`,
        estoque: `estoque.html?tab=history&tipo=SAIDA&placa=${enc}`,
        fechamento: `fechamento.html?placa=${enc}`
    };
    const targetUrl = routes[modulo];
    if (targetUrl) {
        window.location.href = targetUrl;
    }
};

function openVehicleDetail(id) {
    const v = vehicles.find(item => item.id === id);
    if (!v) return;

    const modal = document.getElementById('vehicleDetailModal');
    const content = document.getElementById('vehicleDetailContent');
    const title = document.getElementById('vehicleDetailTitle');

    if (!modal || !content || !title) return;

    title.innerHTML = `Detalhes: <span style="font-family:'JetBrains Mono',monospace; color:#2d9e6b; font-weight:800;">${v.placa}</span> <small style="font-size:0.85rem; font-weight:600; color:var(--text-muted); margin-left:0.5rem;">${v.marca || ''} ${v.modelo || ''}</small>`;

    // Combustíveis múltiplos como badges
    let fuelHtml = '-';
    if (v.tipo_combustivel) {
        const fList = v.tipo_combustivel.split(',').map(s => s.trim()).filter(Boolean);
        if (fList.length > 0) {
            fuelHtml = fList.map(f => `<span class="badge" style="background: rgba(45,158,107,0.12); color: #15803d; border: 1px solid rgba(45,158,107,0.25); font-weight:700; padding:2px 7px; border-radius:6px; font-size:0.75rem;">${f}</span>`).join(' ');
        }
    }

    const safePlacaArg = escapeMaintHtml(String(v.placa || '').trim().toUpperCase());

    content.innerHTML = `
        <!-- Atalhos Rápidos para Módulos Filtrados pela Placa -->
        ${safePlacaArg ? `
        <div class="vehicle-quick-modules">
            <div class="vehicle-quick-modules-title">
                <i data-lucide="external-link" style="width: 13px; height: 13px; color: #2d9e6b;"></i>
                Acessar registros de ${safePlacaArg} nos módulos
            </div>
            <div class="vehicle-quick-modules-grid">
                <button type="button" class="vqm-btn" onclick="navigateToVehicleModule('abastecimento', '${safePlacaArg}')"
                    style="--vqm-color: #c2410c; --vqm-border: rgba(234, 88, 12, 0.28); --vqm-hover-bg: #fff7ed;"
                    title="Abrir Abastecimento filtrado por ${safePlacaArg}">
                    <i data-lucide="fuel"></i>
                    <span class="vqm-label-full">Abastecimento</span><span class="vqm-label-short">Abast.</span>
                </button>
                <button type="button" class="vqm-btn" onclick="navigateToVehicleModule('manutencao', '${safePlacaArg}')"
                    style="--vqm-color: #1d4ed8; --vqm-border: rgba(37, 99, 235, 0.28); --vqm-hover-bg: #eff6ff;"
                    title="Abrir Manutenção filtrada por ${safePlacaArg}">
                    <i data-lucide="wrench"></i>
                    <span class="vqm-label-full">Manutenção</span><span class="vqm-label-short">Manut.</span>
                </button>
                <button type="button" class="vqm-btn" onclick="navigateToVehicleModule('compras', '${safePlacaArg}')"
                    style="--vqm-color: #6d28d9; --vqm-border: rgba(109, 40, 217, 0.28); --vqm-hover-bg: #f5f3ff;"
                    title="Abrir Compras filtradas por ${safePlacaArg}">
                    <i data-lucide="shopping-cart"></i>
                    <span class="vqm-label-full">Compras</span><span class="vqm-label-short">Compras</span>
                </button>
                <button type="button" class="vqm-btn" onclick="navigateToVehicleModule('estoque', '${safePlacaArg}')"
                    style="--vqm-color: #b91c1c; --vqm-border: rgba(220, 38, 38, 0.28); --vqm-hover-bg: #fef2f2;"
                    title="Abrir Saídas de Estoque filtradas por ${safePlacaArg}">
                    <i data-lucide="package-minus"></i>
                    <span class="vqm-label-full">Saídas Estoque</span><span class="vqm-label-short">Estoque</span>
                </button>
                <button type="button" class="vqm-btn" onclick="navigateToVehicleModule('fechamento', '${safePlacaArg}')"
                    style="--vqm-color: #15803d; --vqm-border: rgba(21, 128, 61, 0.28); --vqm-hover-bg: #f0fdf4;"
                    title="Abrir Fechamento filtrado por ${safePlacaArg}">
                    <i data-lucide="calculator"></i>
                    <span class="vqm-label-full">Fechamento</span><span class="vqm-label-short">Fech.</span>
                </button>
            </div>
        </div>
        ` : ''}

        <!-- Identificação Geral -->
        <div class="detail-item full-width"><strong>Marca / Modelo</strong>${v.marca || ''} ${v.modelo || '-'}</div>
        <div class="detail-item"><strong>Placa</strong><span style="font-family:'JetBrains Mono',monospace; color:#2d9e6b; font-weight:800;">${v.placa}</span></div>
        <div class="detail-item"><strong>Status</strong><span class="badge ${v.status === 'ATIVO' ? 'success' : (v.status === 'ATIVO - NÃO ALOCAR' ? 'warning' : 'danger')}" style="width:fit-content;">${v.status || 'ATIVO'}</span></div>
        <div class="detail-item"><strong>RENAVAM</strong>${v.renavam || '-'}</div>
        <div class="detail-item"><strong>Cor</strong>${v.cor || '-'}</div>
        <div class="detail-item"><strong>Ano</strong>${v.ano_fabricacao || '-'}/${v.ano_modelo || '-'}</div>
        <div class="detail-item"><strong>Classificação</strong>${v.classificacao || '-'}</div>
        <div class="detail-item"><strong>Proprietário</strong>${v.proprietario || '-'}</div>
        <div class="detail-item"><strong>Combustível</strong>${fuelHtml}</div>
        <div class="detail-item"><strong>Chassi</strong>${v.chassi || '-'}</div>
        <div class="detail-item"><strong>Nº Motor</strong>${v.numero_motor || '-'}</div>

        ${v.status === 'INATIVO' ? `
        <div class="form-section-header" style="color: #ef4444; grid-column: 1 / -1; display:flex; align-items:center; gap:0.4rem;">
            <i data-lucide="alert-triangle" style="width:16px;"></i> Dados da Inativação
        </div>
        <div class="detail-item full-width"><strong>Motivo da Inativação</strong>${v.inativo_motivo || '-'}</div>
        <div class="detail-item"><strong>Data</strong>${formatDate(v.inativo_data)}</div>
        <div class="detail-item"><strong>Valor</strong>${v.inativo_valor ? 'R$ ' + Number(v.inativo_valor).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '-'}</div>
        <div class="detail-item full-width"><strong>Beneficiário / Destino</strong>${v.inativo_beneficiario || '-'}</div>
        ` : ''}
        
        <!-- Bloco de Seguro com Botão WhatsApp -->
        <div class="form-section-header" style="grid-column: 1 / -1; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 0.5rem; margin-top: 1rem;">
            <span style="display: flex; align-items: center; gap: 0.4rem;">
                <i data-lucide="shield-check" style="width: 17px; height: 17px; color: var(--primary);"></i> Seguro
            </span>
            <div style="display:flex; gap:0.4rem; flex-wrap:wrap; align-items:center;">
                ${renderVehiclePendenciasMobileBtn(v.id)}
                <button type="button" class="btn btn-secondary" onclick="openVehicleInsuranceModal('${v.id}')" 
                    style="height: 30px; padding: 0 0.85rem; font-size: 0.76rem; font-weight: 700; color: #15803d; border-color: rgba(45,158,107,0.3); background: rgba(45,158,107,0.1); display: inline-flex; align-items: center; gap: 0.35rem;">
                    <i data-lucide="copy" style="width: 13px; height: 13px;"></i> Copiar Dados do Seguro (WhatsApp)
                </button>
            </div>
        </div>
        <div class="detail-item full-width"><strong>Condutor Principal (Seguro)</strong>${v.motoristas?.nome_completo ? `<span style="color:#059669; font-weight:700;">${v.motoristas.nome_completo}</span>` : '-'}</div>
        <div class="detail-item"><strong>Tipo de Seguro</strong>${renderTipoSeguroBadge(v.tipo_seguro)}</div>
        <div class="detail-item"><strong>Seguradora</strong>${v.seguradora || '-'}</div>
        <div class="detail-item"><strong>Contato do Seguro</strong>${(() => { const c = getSeguradoraContatoForVehicle(v.seguradora, v.contato_seguro); return c ? maskContato0800Dynamic(c) : '-'; })()}</div>
        <div class="detail-item"><strong>Vencimento Seguro</strong>${formatDate(v.vencimento_seguro)}</div>
        <div class="detail-item"><strong>Nº Apólice</strong>${v.numero_apolice || '-'}</div>
        <div class="detail-item"><strong>Proponente</strong>${v.proponente_seguro || '-'}</div>
        <div class="detail-item"><strong>CPF / CNPJ do Proponente</strong>${v.proponente_seguro_cnpj ? maskCpfCnpjDynamic(v.proponente_seguro_cnpj) : '-'}</div>
        <div class="detail-item"><strong>Corretor</strong>${v.corretor_seguro || '-'}</div>
        <div class="detail-item"><strong>CI Seguro</strong>${v.ci_seguro || '-'}</div>
        <div class="detail-item"><strong>Endosso / Proposta</strong>${v.endosso_proposta || '-'}</div>
        <div class="detail-item"><strong>Forma de Pagamento</strong>${v.forma_pagamento_seguro || v.forma_pagamento || '-'}</div>
        <div class="detail-item"><strong>Parcelas</strong>${v.parcelas_pagamento || '-'}</div>
        <div class="detail-item full-width" style="background: rgba(45,158,107,0.08); border-color: rgba(45,158,107,0.25);">
            <strong style="color: #15803d;">Valor por Parcela</strong>${(v.valor_premio && v.parcelas_pagamento && v.parcelas_pagamento > 0) ? '<span style="color:#15803d; font-weight:800;">R$ ' + (v.valor_premio / v.parcelas_pagamento).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '</span>' : '-'}
        </div>
        <div class="detail-item"><strong>Valor Prêmio</strong>${v.valor_premio ? 'R$ ' + Number(v.valor_premio).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '-'}</div>
        <div class="detail-item"><strong>Valor Franquia</strong>${v.valor_franquia ? 'R$ ' + Number(v.valor_franquia).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '-'}</div>
        
        <!-- Documentação & FIPE -->
        <div class="form-section-header" style="grid-column: 1 / -1; margin-top: 1rem;">Documentação, Canvas & FIPE</div>
        <div class="detail-item"><strong>Nome no Documento</strong>${v.nome_documento || '-'}</div>
        <div class="detail-item"><strong>CPF / CNPJ no Documento</strong>${v.cpf_cnpj || '-'}</div>
        <div class="detail-item"><strong>Código FIPE</strong>${v.codigo_fipe || '-'}</div>
        <div class="detail-item"><strong>Valor FIPE Mês</strong>${v.valor_fipe_mes ? 'R$ ' + Number(v.valor_fipe_mes).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '-'}</div>
        <div class="detail-item full-width"><strong>Pasta de Documentos</strong>${v.drive_folder_url ? `<a href="${v.drive_folder_url}" target="_blank" style="color: #3b82f6; text-decoration: none; font-weight: 700; display: inline-flex; align-items: center; gap: 4px;"><i data-lucide="folder" style="width:13px;"></i> Abrir no Google Drive</a>` : '-'}</div>
        <div class="detail-item full-width"><strong>Registro de Avarias</strong>${v.canvas_url ? `<a href="${v.canvas_url}" target="_blank" style="color: #f59e0b; text-decoration: none; font-weight: 700; display: inline-flex; align-items: center; gap: 4px;"><i data-lucide="file-warning" style="width:13px;"></i> Abrir Canvas Avarias</a>` : '-'}</div>
        <div class="detail-item full-width"><strong>Controle de Média</strong>${v.ignorar_media ? '<span class="badge danger" style="width:fit-content;">IGNORADO</span>' : '<span class="badge success" style="width:fit-content;">ATIVO</span>'}</div>

        <!-- Aquisição -->
        <div class="form-section-header" style="grid-column: 1 / -1; margin-top: 1rem;">Dados de Aquisição</div>
        <div class="detail-item"><strong>Data Aquisição NF</strong>${formatDate(v.data_aquisicao_nf)}</div>
        <div class="detail-item"><strong>Data Saída NF</strong>${formatDate(v.data_aquisicao_nf ? v.data_saida_nf : null)}</div>
        <div class="detail-item full-width"><strong>Fornecedor Aquisição</strong>${v.fornecedor_aquisicao || '-'}</div>
    `;

    modal.style.display = 'flex';
    if (window.lucide) lucide.createIcons();
}

function closeVehicleDetail() {
    const modal = document.getElementById('vehicleDetailModal');
    if (modal) modal.style.display = 'none';
}

// ============================================================
// 🛡️ Informações do Seguro para Envio no WhatsApp
// ============================================================
window.openVehicleInsuranceModal = function(vehicleId) {
    const v = vehicles.find(item => item.id === vehicleId);
    if (!v) return;
    currentInsuranceVehicle = v;

    const modal = document.getElementById('vehicleInsuranceModal');
    const title = document.getElementById('insuranceModalTitle');
    const codeBlock = document.getElementById('insuranceCodeBlock');
    const copyBtnText = document.getElementById('copyInsuranceBtnText');
    const sendWaBtn = document.getElementById('btnSendInsuranceWa');
    if (!modal || !codeBlock) return;

    if (copyBtnText) copyBtnText.innerText = 'Copiar Texto';
    if (title) {
        title.innerHTML = `<i data-lucide="shield-check" style="width: 19px; height: 19px; color: #2d9e6b;"></i> Seguro: <span style="color:#2d9e6b; font-weight:800; margin-left:4px;">${v.placa}</span> · ${v.marca || ''} ${v.modelo || ''}`;
    }

    const placa = v.placa || '-';
    const marcaModelo = `${v.marca || ''} ${v.modelo || ''}`.trim() || '-';
    const tipoSeguro = v.tipo_seguro ? formatTipoSeguroLabel(v.tipo_seguro) : 'Não informado';
    const seguradora = v.seguradora || 'Não informada';
    const contatoRaw = getSeguradoraContatoForVehicle(v.seguradora, v.contato_seguro);
    const contato = contatoRaw ? maskContato0800Dynamic(contatoRaw) : 'Não informado';
    const apolice = v.numero_apolice || 'Não informada';
    const proponente = v.proponente_seguro || 'Não informado';
    const cnpjProponente = v.proponente_seguro_cnpj ? maskCpfCnpjDynamic(v.proponente_seguro_cnpj) : '-';
    const vigencia = formatDate(v.vencimento_seguro);

    const waText = 
`🛡️ *INFORMAÇÕES DO SEGURO - NEW CARGO*
🚗 *Veículo:* ${placa} · ${marcaModelo}
📋 *Tipo de Seguro:* ${tipoSeguro}
🏢 *Seguradora:* ${seguradora}
📞 *Contato Seguro:* ${contato}
📄 *Nº Apólice:* ${apolice}
👤 *Proponente:* ${proponente}
🆔 *CPF/CNPJ Proponente:* ${cnpjProponente}
📅 *Vigência da Apólice:* ${vigencia}`;

    codeBlock.innerText = waText;

    // Atualiza tooltip/botão de envio direto priorizando o motorista atualmente alocado
    const driverPhone = v.motorista_alocado?.contato_whatsapp || v.motoristas?.contato_whatsapp || v.motoristas?.telefone || '';
    const driverName = v.motorista_alocado?.nome_completo || v.motoristas?.nome_completo || 'Condutor';
    if (sendWaBtn) {
        if (driverPhone) {
            sendWaBtn.title = `Enviar diretamente para ${driverName} (${driverPhone})`;
        } else {
            sendWaBtn.title = 'Abrir WhatsApp para enviar a qualquer contato';
        }
    }

    modal.style.display = 'flex';
    if (window.lucide) lucide.createIcons();
};

window.closeVehicleInsuranceModal = function() {
    const modal = document.getElementById('vehicleInsuranceModal');
    if (modal) modal.style.display = 'none';
    currentInsuranceVehicle = null;
};

window.copyInsuranceText = async function() {
    const codeBlock = document.getElementById('insuranceCodeBlock');
    const copyBtnText = document.getElementById('copyInsuranceBtnText');
    if (!codeBlock) return;

    try {
        await navigator.clipboard.writeText(codeBlock.innerText);
        if (copyBtnText) copyBtnText.innerText = '✓ Copiado!';
        setTimeout(() => {
            if (copyBtnText) copyBtnText.innerText = 'Copiar Texto';
        }, 2500);
    } catch (err) {
        const range = document.createRange();
        range.selectNodeContents(codeBlock);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        document.execCommand('copy');
        if (copyBtnText) copyBtnText.innerText = '✓ Copiado!';
        setTimeout(() => {
            if (copyBtnText) copyBtnText.innerText = 'Copiar Texto';
        }, 2500);
    }
};

window.sendInsuranceWhatsApp = function() {
    const codeBlock = document.getElementById('insuranceCodeBlock');
    if (!codeBlock) return;
    const text = encodeURIComponent(codeBlock.innerText);
    const v = currentInsuranceVehicle;
    let phoneDigits = '';
    const targetPhone = v?.motorista_alocado?.contato_whatsapp || v?.motoristas?.contato_whatsapp || v?.motoristas?.telefone || '';
    if (targetPhone) {
        phoneDigits = targetPhone.replace(/\D/g, '');
    }

    if (phoneDigits) {
        const fullPhone = phoneDigits.startsWith('55') ? phoneDigits : `55${phoneDigits}`;
        window.open(`https://wa.me/${fullPhone}?text=${text}`, '_blank');
    } else {
        window.open(`https://api.whatsapp.com/send?text=${text}`, '_blank');
    }
};

let currentDriverFichaId = null;
let currentDriverFichaTab = 'dados';
let currentDriverFichaData = { abastecimentos: [], manutencoes: [], financeiro: [], compras: [], loaded: false, loading: false };
let pendingDriverEditPhotoFile = null;
let pendingDriverEditRemovePhoto = false;

function getDriverInitials(nome) {
    const parts = String(nome || '').trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return 'CD';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function getDriverCnhAlertInfo(vencimentoIso, todayIso = null) {
    const raw = String(vencimentoIso || '').trim().slice(0, 10);
    if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
        return { status: 'none', label: 'CNH não informada', diffDays: null };
    }
    const baseToday = todayIso || (() => {
        const now = new Date();
        return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    })();
    const [ty, tm, td] = baseToday.split('-').map(Number);
    const [vy, vm, vd] = raw.split('-').map(Number);
    const diffDays = Math.round((new Date(vy, vm - 1, vd).getTime() - new Date(ty, tm - 1, td).getTime()) / 86400000);
    if (diffDays < 0) return { status: 'expired', label: `CNH vencida há ${Math.abs(diffDays)}d`, diffDays };
    if (diffDays <= 30) return { status: 'soon', label: diffDays === 0 ? 'CNH vence hoje' : `CNH vence em ${diffDays}d`, diffDays };
    return { status: 'ok', label: 'CNH em dia', diffDays };
}

function fmtMoneyBrl(val) {
    return (Number(val) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function renderDriverAvatarInner(driver) {
    if (driver?.foto_url) {
        return `<img src="${escapeMaintHtml(driver.foto_url)}" alt="${escapeMaintHtml(driver.nome_completo || 'Condutor')}" class="driver-ficha-avatar">`;
    }
    return `<div class="driver-ficha-avatar">${escapeMaintHtml(getDriverInitials(driver?.nome_completo))}</div>`;
}

function renderDriverEditPhotoPreview(driver = null, localPreviewUrl = null) {
    const el = document.getElementById('driverEditPhotoPreview');
    const remBtn = document.getElementById('btnRemoveDriverEditPhoto');
    if (!el) return;
    if (localPreviewUrl) {
        el.innerHTML = `<img src="${localPreviewUrl}" alt="Foto">`;
        if (remBtn) remBtn.style.display = 'inline-flex';
    } else if (!pendingDriverEditRemovePhoto && driver?.foto_url) {
        el.innerHTML = `<img src="${escapeMaintHtml(driver.foto_url)}" alt="Foto">`;
        if (remBtn) remBtn.style.display = 'inline-flex';
    } else {
        const nomeVal = document.getElementById('driverNome')?.value || driver?.nome_completo || '';
        el.textContent = getDriverInitials(nomeVal);
        if (remBtn) remBtn.style.display = 'none';
    }
}

window.handleDriverEditPhotoSelected = (event) => {
    const file = event?.target?.files?.[0];
    if (!file) return;
    if (!file.type || !file.type.startsWith('image/')) {
        alert('Selecione apenas arquivos de imagem (JPG, PNG, WEBP).');
        return;
    }
    if (file.size > 5 * 1024 * 1024) {
        alert('A foto deve ter no máximo 5 MB.');
        return;
    }
    pendingDriverEditPhotoFile = file;
    pendingDriverEditRemovePhoto = false;
    const reader = new FileReader();
    reader.onload = (ev) => renderDriverEditPhotoPreview(null, ev.target.result);
    reader.readAsDataURL(file);
};

window.removeDriverEditPhoto = () => {
    pendingDriverEditPhotoFile = null;
    pendingDriverEditRemovePhoto = true;
    const inp = document.getElementById('driverEditPhotoInput');
    if (inp) inp.value = '';
    renderDriverEditPhotoPreview(null, null);
};

async function uploadDriverPhotoFile(driverId, file) {
    if (!driverId || !file) return null;
    if (!file.type || !file.type.startsWith('image/')) {
        throw new Error('Envie apenas arquivos de imagem (JPG, PNG, WEBP).');
    }
    if (file.size > 5 * 1024 * 1024) {
        throw new Error('A foto deve ter no máximo 5 MB.');
    }
    const cleanName = String(file.name || 'foto.jpg').replace(/[^a-zA-Z0-9._-]/g, '_');
    const storagePath = `condutores/${driverId}/${Date.now()}_${cleanName}`;
    const { error: upErr } = await client.storage
        .from('veiculo-historico')
        .upload(storagePath, file, { cacheControl: '3600', upsert: false });
    if (upErr) throw upErr;

    const { data: pubData } = client.storage.from('veiculo-historico').getPublicUrl(storagePath);
    const foto_url = pubData?.publicUrl || '';

    const oldDriver = drivers.find(x => x.id === driverId);
    const oldPath = oldDriver?.foto_path || null;

    const { error: dbErr } = await client
        .from('motoristas')
        .update({ foto_url, foto_path: storagePath })
        .eq('id', driverId);

    if (dbErr) {
        if (isMissingMaintLogColError(dbErr)) {
            throw new Error('Execute sql/64_frota_whatsapp_e_ficha_condutor.sql no Supabase para salvar fotos de condutores.');
        }
        throw dbErr;
    }

    if (oldPath && oldPath !== storagePath) {
        try { await client.storage.from('veiculo-historico').remove([oldPath]); } catch {}
    }

    if (oldDriver) {
        oldDriver.foto_url = foto_url;
        oldDriver.foto_path = storagePath;
    }
    return { foto_url, foto_path: storagePath };
}

async function removeDriverPhotoFromDb(driverId) {
    const d = drivers.find(x => x.id === driverId);
    if (!d) return;
    const oldPath = d.foto_path;
    const { error } = await client
        .from('motoristas')
        .update({ foto_url: null, foto_path: null })
        .eq('id', driverId);
    if (error && !isMissingMaintLogColError(error)) throw error;
    if (oldPath) {
        try { await client.storage.from('veiculo-historico').remove([oldPath]); } catch {}
    }
    d.foto_url = null;
    d.foto_path = null;
}

window.handleDriverFichaPhotoSelected = async (event) => {
    const file = event?.target?.files?.[0];
    if (!file || !currentDriverFichaId) return;
    try {
        await uploadDriverPhotoFile(currentDriverFichaId, file);
        if (event.target) event.target.value = '';
        renderDriverFichaModal();
        renderDrivers();
    } catch (err) {
        alert('Erro ao enviar foto: ' + (err.message || err));
    }
};

window.removeCurrentDriverFichaPhoto = async (event) => {
    if (event) event.stopPropagation();
    if (!currentDriverFichaId) return;
    if (!confirm('Remover a foto deste condutor?')) return;
    try {
        await removeDriverPhotoFromDb(currentDriverFichaId);
        renderDriverFichaModal();
        renderDrivers();
    } catch (err) {
        alert('Erro ao remover foto: ' + (err.message || err));
    }
};

if (!window._driverPhotoPasteListener) {
    window._driverPhotoPasteListener = true;
    document.addEventListener('paste', async (e) => {
        const fichaOpen = document.getElementById('driverDetailModal')?.style.display === 'flex';
        const editOpen = document.getElementById('driverModal')?.style.display === 'flex';
        if (!fichaOpen && !editOpen) return;
        const items = e.clipboardData?.items;
        if (!items) return;
        for (const it of items) {
            if (it.type && it.type.startsWith('image/')) {
                const file = it.getAsFile();
                if (!file) continue;
                if (fichaOpen && currentDriverFichaId) {
                    try {
                        await uploadDriverPhotoFile(currentDriverFichaId, file);
                        renderDriverFichaModal();
                        renderDrivers();
                    } catch (err) {
                        alert('Erro ao colar foto: ' + (err.message || err));
                    }
                } else if (editOpen) {
                    pendingDriverEditPhotoFile = file;
                    pendingDriverEditRemovePhoto = false;
                    const reader = new FileReader();
                    reader.onload = (ev) => renderDriverEditPhotoPreview(null, ev.target.result);
                    reader.readAsDataURL(file);
                }
                break;
            }
        }
    });
}

function getDriverAllocatedVehicles(driverId) {
    return (vehicles || []).filter(v =>
        v.motorista_alocado_id === driverId || v.motorista_alocado_2_id === driverId
    );
}

async function loadDriverFichaLinkedData(d) {
    currentDriverFichaData = { abastecimentos: [], manutencoes: [], financeiro: [], compras: [], loaded: false, loading: true };
    const allocVehs = getDriverAllocatedVehicles(d.id);
    const allocIds = allocVehs.map(v => v.id).filter(Boolean);
    const cleanNome = String(d.nome_completo || '').trim();

    const tasks = [
        client.from('abastecimentos')
            .select('id, veiculo_id, data, km_atual, litros, valor_total, tipo_combustivel, media_calculada')
            .eq('motorista_id', d.id)
            .order('data', { ascending: false })
            .limit(50),
        allocIds.length > 0
            ? client.from('manutencoes')
                .select('id, veiculo_id, data, km_atual, status, proxima_troca_km, manutencao_itens(descricao, valor_pecas, valor_servicos)')
                .in('veiculo_id', allocIds)
                .order('data', { ascending: false })
                .limit(15)
            : Promise.resolve({ data: [] }),
        cleanNome
            ? client.from('fin_lancamentos')
                .select('id, tipo, descricao, entidade_nome, valor_total, valor_pago, data_vencimento, status')
                .ilike('entidade_nome', `%${cleanNome}%`)
                .order('data_vencimento', { ascending: false })
                .limit(15)
            : Promise.resolve({ data: [] }),
        cleanNome
            ? client.from('compra_itens')
                .select('id, descricao, quantidade, valor_unitario, pessoa, created_at')
                .ilike('pessoa', `%${cleanNome}%`)
                .order('created_at', { ascending: false })
                .limit(10)
            : Promise.resolve({ data: [] })
    ];

    const [abRes, mRes, fRes, cRes] = await Promise.allSettled(tasks);
    if (currentDriverFichaId !== d.id) return;

    currentDriverFichaData = {
        abastecimentos: (abRes.status === 'fulfilled' && !abRes.value?.error) ? (abRes.value.data || []) : [],
        manutencoes: (mRes.status === 'fulfilled' && !mRes.value?.error) ? (mRes.value.data || []) : [],
        financeiro: (fRes.status === 'fulfilled' && !fRes.value?.error) ? (fRes.value.data || []) : [],
        compras: (cRes.status === 'fulfilled' && !cRes.value?.error) ? (cRes.value.data || []) : [],
        loaded: true,
        loading: false
    };
    renderDriverFichaModal();
}

window.switchDriverFichaTab = (tab) => {
    currentDriverFichaTab = tab || 'dados';
    renderDriverFichaModal();
};

function renderDriverFichaTabContent(d) {
    const allocVehs = getDriverAllocatedVehicles(d.id);
    const insVehs = (vehicles || []).filter(v => v.condutor_principal_id === d.id);
    const vehById = {};
    (vehicles || []).forEach(v => { vehById[v.id] = v; });

    if (currentDriverFichaTab === 'dados') {
        const allocHtml = allocVehs.length === 0
            ? '<div style="color:var(--text-muted); font-size:0.8rem;">Nenhum veículo alocado atualmente.</div>'
            : allocVehs.map(v => {
                const roleLabel = v.motorista_alocado_id === d.id ? '1º Condutor' : '2º Condutor';
                return `
                    <div class="driver-ficha-row">
                        <div><strong>${escapeMaintHtml(v.placa)}</strong> · ${escapeMaintHtml(v.modelo || '')} <span class="badge" style="font-size:0.65rem; margin-left:6px;">${roleLabel}</span></div>
                        <div style="display:flex; gap:0.4rem;">
                            <a href="abastecimento.html?placa=${encodeURIComponent(v.placa || '')}" class="driver-ficha-btn">Abastecimento</a>
                            <a href="manutencao.html?placa=${encodeURIComponent(v.placa || '')}" class="driver-ficha-btn">Manutenção</a>
                        </div>
                    </div>`;
            }).join('');

        const insHtml = insVehs.length > 0
            ? `<div style="margin-top:0.7rem; font-size:0.76rem; color:var(--text-muted);"><strong>Condutor principal no seguro (${insVehs.length}):</strong> ${insVehs.map(v => escapeMaintHtml(v.placa)).join(', ')}</div>`
            : '';

        const pjHtml = (d.is_pj || d.pj_cnpj) ? `
            <div class="form-section-header" style="color: #818cf8; margin-top: 1rem;">Pessoa Jurídica (PJ)</div>
            <div class="detail-grid">
                <div class="detail-item full-width"><strong>Razão Social</strong>${escapeMaintHtml(d.pj_razao_social || '-')}</div>
                <div class="detail-item"><strong>CNPJ</strong>${escapeMaintHtml(maskCnpjDriver(d.pj_cnpj) || '-')}</div>
                <div class="detail-item"><strong>Nome Fantasia</strong>${escapeMaintHtml(d.pj_nome_fantasia || '-')}</div>
                <div class="detail-item"><strong>Inscrição Estadual</strong>${escapeMaintHtml(d.pj_inscricao_estadual || '-')}</div>
                <div class="detail-item"><strong>E-mail PJ</strong>${escapeMaintHtml(d.pj_email || '-')}</div>
                <div class="detail-item full-width"><strong>Chave PIX (PJ)</strong>${escapeMaintHtml(d.pj_pix || '-')}</div>
            </div>` : '';

        return `
            <div class="form-section-header" style="margin-top:0;">Veículo(s) Vinculado(s)</div>
            <div class="driver-ficha-list">${allocHtml}</div>
            ${insHtml}

            <div class="form-section-header" style="margin-top:1rem;">Dados Pessoais &amp; Habilitação</div>
            <div class="detail-grid">
                <div class="detail-item"><strong>CPF</strong>${escapeMaintHtml(maskCpfDriver(d.cpf) || '-')}</div>
                <div class="detail-item"><strong>WhatsApp</strong>${escapeMaintHtml(maskTelefoneDriver(d.contato_whatsapp) || '-')}</div>
                <div class="detail-item"><strong>Nascimento</strong>${formatDate(d.data_nascimento)} (${calcAge(d.data_nascimento)})</div>
                <div class="detail-item"><strong>Status</strong>${escapeMaintHtml(d.status || '-')}</div>
                <div class="detail-item"><strong>Registro CNH</strong>${escapeMaintHtml(maskCnhDriver(d.registro_cnh) || '-')}</div>
                <div class="detail-item"><strong>Categoria / Venc.</strong>${escapeMaintHtml(d.categoria_cnh || '-')} · ${formatDate(d.vencimento_cnh)}</div>
            </div>
            ${pjHtml}
        `;
    }

    if (currentDriverFichaData.loading) {
        return '<div style="text-align:center; padding:2rem; color:var(--text-muted); font-size:0.84rem;">Carregando registros vinculados...</div>';
    }

    if (currentDriverFichaTab === 'abast') {
        const list = currentDriverFichaData.abastecimentos || [];
        const cutoff = new Date();
        cutoff.setDate(cutoff.getDate() - 90);
        const recent = list.filter(a => a.data && new Date(a.data + 'T12:00:00') >= cutoff);
        const base = recent.length > 0 ? recent : list;
        const totalGasto = base.reduce((s, a) => s + (Number(a.valor_total) || 0), 0);
        const totalLitros = base.reduce((s, a) => s + (Number(a.litros) || 0), 0);
        const medias = base.map(a => Number(a.media_calculada)).filter(x => x > 0 && x < 60);
        const avgMedia = medias.length > 0 ? medias.reduce((s, x) => s + x, 0) / medias.length : null;

        return `
            <div class="driver-ficha-kpi-grid">
                <div class="driver-ficha-kpi"><span>Total (${recent.length > 0 ? '90d' : 'hist.'})</span><strong>${fmtMoneyBrl(totalGasto)}</strong></div>
                <div class="driver-ficha-kpi"><span>Litros</span><strong>${totalLitros.toFixed(1)} L</strong></div>
                <div class="driver-ficha-kpi"><span>Média Geral</span><strong>${avgMedia !== null ? avgMedia.toFixed(2) + ' km/L' : '—'}</strong></div>
                <div class="driver-ficha-kpi"><span>Registros</span><strong>${list.length}</strong></div>
            </div>
            <div class="driver-ficha-list">
                ${list.length === 0 ? '<div style="color:var(--text-muted); font-size:0.8rem; text-align:center; padding:1rem;">Nenhum abastecimento vinculado a este condutor.</div>' : list.slice(0, 12).map(a => `
                    <div class="driver-ficha-row">
                        <div><strong>${formatDate(a.data)}</strong> · ${escapeMaintHtml(vehById[a.veiculo_id]?.placa || '-')} · ${escapeMaintHtml(a.tipo_combustivel || '')}</div>
                        <div>${(Number(a.litros) || 0).toFixed(2)} L · <strong>${fmtMoneyBrl(a.valor_total)}</strong>${Number(a.media_calculada) > 0 ? ` · ${Number(a.media_calculada).toFixed(2)} km/L` : ''}</div>
                    </div>`).join('')}
            </div>`;
    }

    if (currentDriverFichaTab === 'manut') {
        const list = currentDriverFichaData.manutencoes || [];
        return `
            <div class="driver-ficha-list">
                ${list.length === 0 ? '<div style="color:var(--text-muted); font-size:0.8rem; text-align:center; padding:1rem;">Nenhuma manutenção recente encontrada para o(s) veículo(s) alocado(s).</div>' : list.map(m => {
                    const itens = Array.isArray(m.manutencao_itens) ? m.manutencao_itens : [];
                    const desc = itens.map(i => i.descricao).filter(Boolean).slice(0, 2).join(' · ') || 'Manutenção';
                    const total = itens.reduce((s, i) => s + (Number(i.valor_pecas) || 0) + (Number(i.valor_servicos) || 0), 0);
                    return `
                        <div class="driver-ficha-row">
                            <div><strong>${escapeMaintHtml(vehById[m.veiculo_id]?.placa || '-')}</strong> · ${formatDate(m.data)}<div style="font-size:0.72rem; color:var(--text-muted);">${escapeMaintHtml(desc)}</div></div>
                            <div style="text-align:right;"><strong>${fmtMoneyBrl(total)}</strong><div style="font-size:0.68rem; color:var(--text-muted);">${escapeMaintHtml(m.status || '-')}</div></div>
                        </div>`;
                }).join('')}
            </div>`;
    }

    const fin = currentDriverFichaData.financeiro || [];
    const comp = currentDriverFichaData.compras || [];
    return `
        <div class="form-section-header" style="margin-top:0;">Lançamentos Financeiros (${fin.length})</div>
        <div class="driver-ficha-list">
            ${fin.length === 0 ? '<div style="color:var(--text-muted); font-size:0.78rem;">Nenhum lançamento financeiro encontrado pelo nome do condutor.</div>' : fin.map(f => `
                <div class="driver-ficha-row">
                    <div><strong>${escapeMaintHtml(f.descricao || f.entidade_nome || '-')}</strong><div style="font-size:0.7rem; color:var(--text-muted);">Venc.: ${formatDate(f.data_vencimento)} · ${escapeMaintHtml(f.tipo || '')}</div></div>
                    <div style="text-align:right;"><strong>${fmtMoneyBrl(f.valor_total)}</strong><div style="font-size:0.68rem; color:var(--text-muted);">${escapeMaintHtml(f.status || '-')}</div></div>
                </div>`).join('')}
        </div>
        <div class="form-section-header" style="margin-top:1rem;">Itens de Compras Vinculados (${comp.length})</div>
        <div class="driver-ficha-list">
            ${comp.length === 0 ? '<div style="color:var(--text-muted); font-size:0.78rem;">Nenhum item de compra vinculado a este condutor.</div>' : comp.map(c => `
                <div class="driver-ficha-row">
                    <div><strong>${escapeMaintHtml(c.descricao || '-')}</strong></div>
                    <div>Qtd: ${c.quantidade || 1} · <strong>${fmtMoneyBrl((Number(c.quantidade) || 1) * (Number(c.valor_unitario) || 0))}</strong></div>
                </div>`).join('')}
        </div>`;
}

function renderDriverFichaModal() {
    const content = document.getElementById('driverDetailContent');
    const title = document.getElementById('driverDetailTitle');
    const d = drivers.find(x => x.id === currentDriverFichaId);
    if (!content || !d) return;

    if (title) title.textContent = 'Ficha de Registro do Condutor';
    const cnhAlert = getDriverCnhAlertInfo(d.vencimento_cnh);
    const cnhBadgeStyle = cnhAlert.status === 'expired'
        ? 'background:rgba(239,68,68,0.16); color:#f87171; border:1px solid rgba(239,68,68,0.35);'
        : (cnhAlert.status === 'soon'
            ? 'background:rgba(245,158,11,0.16); color:#fbbf24; border:1px solid rgba(245,158,11,0.35);'
            : 'background:rgba(16,185,129,0.14); color:#34d399; border:1px solid rgba(16,185,129,0.35);');

    const waClean = String(d.contato_whatsapp || '').replace(/\D/g, '');
    const waHref = waClean ? `https://wa.me/${waClean.startsWith('55') ? waClean : '55' + waClean}` : '';
    const isPj = !!(d.is_pj || d.pj_cnpj);

    content.innerHTML = `
        <div class="driver-ficha-hero">
            <div class="driver-ficha-avatar-wrap" id="driverFichaDropWrap"
                 onclick="document.getElementById('driverFichaPhotoInput').click()"
                 ondragover="event.preventDefault(); this.classList.add('drag-active');"
                 ondragleave="this.classList.remove('drag-active');"
                 ondrop="event.preventDefault(); this.classList.remove('drag-active'); if(event.dataTransfer.files[0]) handleDriverFichaPhotoSelected({ target: { files: event.dataTransfer.files } });"
                 title="Clique, arraste ou cole (Ctrl+V) uma foto">
                ${renderDriverAvatarInner(d)}
                <div class="driver-ficha-avatar-overlay">${d.foto_url ? 'Trocar foto' : 'Adicionar foto'}</div>
            </div>
            <div class="driver-ficha-hero-info">
                <h3 class="driver-ficha-name">${escapeMaintHtml(d.nome_completo)}</h3>
                <div class="driver-ficha-badges">
                    <span class="badge ${d.status === 'ATIVO' ? 'success' : 'danger'}">${escapeMaintHtml(d.status || 'ATIVO')}</span>
                    ${isPj ? `<span class="badge" style="background:rgba(99,102,241,0.16); color:#818cf8; border:1px solid rgba(99,102,241,0.35);">PJ</span>` : ''}
                    <span class="badge" style="${cnhBadgeStyle}">${escapeMaintHtml(cnhAlert.label)}</span>
                </div>
                <div class="driver-ficha-actions">
                    ${waHref ? `<a href="${waHref}" target="_blank" class="driver-ficha-btn wa"><i data-lucide="message-circle" style="width:13px; height:13px;"></i> WhatsApp</a>` : ''}
                    <button type="button" class="driver-ficha-btn" onclick="closeDriverDetail(); editDriver('${d.id}');"><i data-lucide="edit-2" style="width:13px; height:13px;"></i> Editar Cadastro</button>
                    <button type="button" class="driver-ficha-btn primary" onclick="printDriverFicha('${d.id}')"><i data-lucide="printer" style="width:13px; height:13px;"></i> Imprimir Ficha</button>
                    ${d.foto_url ? `<button type="button" class="driver-ficha-btn" style="color:#ef4444;" onclick="removeCurrentDriverFichaPhoto(event)">Remover Foto</button>` : ''}
                </div>
            </div>
        </div>

        <div class="driver-ficha-tabs">
            <button type="button" class="driver-ficha-tab ${currentDriverFichaTab === 'dados' ? 'active' : ''}" onclick="switchDriverFichaTab('dados')">Dados &amp; Veículo</button>
            <button type="button" class="driver-ficha-tab ${currentDriverFichaTab === 'abast' ? 'active' : ''}" onclick="switchDriverFichaTab('abast')">Abastecimentos (${currentDriverFichaData.abastecimentos.length})</button>
            <button type="button" class="driver-ficha-tab ${currentDriverFichaTab === 'manut' ? 'active' : ''}" onclick="switchDriverFichaTab('manut')">Manutenções (${currentDriverFichaData.manutencoes.length})</button>
            <button type="button" class="driver-ficha-tab ${currentDriverFichaTab === 'fin' ? 'active' : ''}" onclick="switchDriverFichaTab('fin')">Financeiro &amp; Compras (${currentDriverFichaData.financeiro.length + currentDriverFichaData.compras.length})</button>
        </div>

        <div>${renderDriverFichaTabContent(d)}</div>
    `;
    if (window.lucide) lucide.createIcons();
}

window.printDriverFicha = function(driverId) {
    const d = drivers.find(x => x.id === driverId);
    if (!d) return;
    const allocVehs = getDriverAllocatedVehicles(d.id);
    const photoHtml = d.foto_url
        ? `<img src="${escapeMaintHtml(d.foto_url)}" style="width:88px;height:88px;border-radius:12px;object-fit:cover;border:1px solid #cbd5e1;">`
        : `<div style="width:88px;height:88px;border-radius:12px;background:#16a34a;color:#fff;display:flex;align-items:center;justify-content:center;font-size:28px;font-weight:800;">${escapeMaintHtml(getDriverInitials(d.nome_completo))}</div>`;
    const w = window.open('', '_blank', 'width=820,height=900');
    if (!w) return alert('Permita pop-ups para imprimir a ficha.');
    w.document.write(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Ficha - ${escapeMaintHtml(d.nome_completo)}</title>
        <style>body{font-family:Segoe UI,Arial,sans-serif;padding:28px;color:#0f172a}h1{font-size:20px;margin:0}h2{font-size:13px;text-transform:uppercase;color:#15803d;border-bottom:1px solid #cbd5e1;padding-bottom:4px;margin-top:20px}.hero{display:flex;gap:16px;align-items:center;margin-bottom:18px}.grid{display:grid;grid-template-columns:1fr 1fr;gap:10px;font-size:13px}.cell strong{display:block;font-size:10px;color:#64748b;text-transform:uppercase}</style>
        </head><body>
        <div class="hero">${photoHtml}<div><h1>${escapeMaintHtml(d.nome_completo)}</h1><div>Status: <strong>${escapeMaintHtml(d.status || '-')}</strong></div><div>Emitido em: ${new Date().toLocaleString('pt-BR')}</div></div></div>
        <h2>Dados Pessoais & Habilitação</h2>
        <div class="grid">
            <div class="cell"><strong>CPF</strong>${escapeMaintHtml(maskCpfDriver(d.cpf) || '-')}</div>
            <div class="cell"><strong>WhatsApp</strong>${escapeMaintHtml(maskTelefoneDriver(d.contato_whatsapp) || '-')}</div>
            <div class="cell"><strong>Data de Nascimento</strong>${formatDate(d.data_nascimento)} (${calcAge(d.data_nascimento)})</div>
            <div class="cell"><strong>CNH / Categoria</strong>${escapeMaintHtml(maskCnhDriver(d.registro_cnh) || '-')} (${escapeMaintHtml(d.categoria_cnh || '-')})</div>
            <div class="cell"><strong>Vencimento CNH</strong>${formatDate(d.vencimento_cnh)}</div>
        </div>
        ${(d.is_pj || d.pj_cnpj) ? `<h2>Dados PJ</h2><div class="grid">
            <div class="cell"><strong>Razão Social</strong>${escapeMaintHtml(d.pj_razao_social || '-')}</div>
            <div class="cell"><strong>CNPJ</strong>${escapeMaintHtml(maskCnpjDriver(d.pj_cnpj) || '-')}</div>
            <div class="cell"><strong>Nome Fantasia</strong>${escapeMaintHtml(d.pj_nome_fantasia || '-')}</div>
            <div class="cell"><strong>PIX</strong>${escapeMaintHtml(d.pj_pix || '-')}</div>
        </div>` : ''}
        <h2>Veículo(s) Alocado(s)</h2>
        <div>${allocVehs.length === 0 ? 'Nenhum veículo alocado.' : allocVehs.map(v => `<div>• <strong>${escapeMaintHtml(v.placa)}</strong> — ${escapeMaintHtml(v.modelo || '')}</div>`).join('')}</div>
        <script>window.onload=()=>window.print();<\/script></body></html>`);
    w.document.close();
};

function openDriverDetail(id) {
    if (!id || id === 'garagem' || id === 'manutencao' || id === 'disponivel') return;
    const d = drivers.find(item => item.id === id);
    if (!d) return;
    const modal = document.getElementById('driverDetailModal');
    if (!modal) return;

    currentDriverFichaId = id;
    currentDriverFichaTab = 'dados';
    currentDriverFichaData = { abastecimentos: [], manutencoes: [], financeiro: [], compras: [], loaded: false, loading: true };
    renderDriverFichaModal();
    modal.style.display = 'flex';
    loadDriverFichaLinkedData(d);
}

function closeDriverDetail() {
    const modal = document.getElementById('driverDetailModal');
    if (modal) modal.style.display = 'none';
    currentDriverFichaId = null;
}

// Fechar painel ao clicar fora
document.addEventListener('click', (e) => {
    const panel = document.getElementById('notiPanel');
    if (panel && panel.classList.contains('active')) {
        const clickedInside = panel.contains(e.target);
        const clickedBtn = e.target.closest && (e.target.closest('#notiBtn') || e.target.closest('#mobileNotiBtn'));
        if (!clickedInside && !clickedBtn) {
            panel.classList.remove('active');
        }
    }

    const uPanel = document.getElementById('unlinkedPanel');
    if (uPanel && uPanel.classList.contains('active')) {
        const clickedInsideU = uPanel.contains(e.target);
        const clickedUBtn = e.target.closest && (e.target.closest('#unlinkedDriversBtn') || e.target.closest('#mobileUnlinkedBtn'));
        if (!clickedInsideU && !clickedUBtn) {
            uPanel.classList.remove('active');
        }
    }

    // Também fechar modais de detalhe ao clicar no overlay
    const vModal = document.getElementById('vehicleDetailModal');
    const dModal = document.getElementById('driverDetailModal');
    const mModal = document.getElementById('maintenanceModal');
    if (e.target === vModal) closeVehicleDetail();
    if (e.target === dModal) closeDriverDetail();
    if (mModal && mModal.style.display === 'flex' && e.target === mModal) {
        closeMaintenanceModal();
    }
});



function formatDate(dateStr) {
    if (!dateStr) return '-';
    // Se a data já vier formatada ou for nula, retornar padrão
    try {
        const [year, month, day] = dateStr.split('-');
        if (!day) return dateStr; // Caso não seja no formato YYYY-MM-DD
        return `${day}/${month}/${year}`;
    } catch (e) {
        return dateStr;
    }
}

function openEditModal(id) {
    const v = vehicles.find(v => v.id === id);
    if (!v) return;

    document.getElementById('editId').value = v.id;
    document.getElementById('editPlaca').value = v.placa;

    // Descobrir quais motoristas já estão ocupados em outros veículos
    const occupiedDriverIds = vehicles
        .filter(veh => veh.condutor_principal_id && veh.id !== id)
        .map(veh => veh.condutor_principal_id);

    const select = document.getElementById('editMotoristaSelect');
    if (select) {
        let options = '<option value="">Desvincular (Nenhum)</option>';

        drivers.forEach(d => {
            const isOccupied = occupiedDriverIds.includes(d.id);
            if (!isOccupied && d.status === 'ATIVO') {
                const isCurrent = d.id === v.condutor_principal_id;
                options += `<option value="${d.id}" ${isCurrent ? 'selected' : ''}>${d.nome_completo} (${d.cpf || 'Sem CPF'})</option>`;
            }
        });

        select.innerHTML = options;
    }

    editModal.style.display = 'flex';
}

async function handleEditAllocation(e) {
    e.preventDefault();
    if (!client) return;

    const vehicleId = document.getElementById('editId').value;
    const newDriverId = document.getElementById('editMotoristaSelect').value || null;

    try {
        const { error } = await client
            .from('veiculos')
            .update({ condutor_principal_id: newDriverId })
            .eq('id', vehicleId);

        if (error) throw error;

        closeModal();
        fetchVehicles();
        alert('Alocação atualizada com sucesso!');
    } catch (err) {
        console.error('Erro na alocação:', err);
        alert('Falha ao atualizar alocação: ' + err.message);
    }
}

function calculateAge() {
    const birthday = document.getElementById('driverNascimento').value;
    if (!birthday) return;
    const today = new Date();
    const birthDate = new Date(birthday);
    let age = today.getFullYear() - birthDate.getFullYear();
    const m = today.getMonth() - birthDate.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < birthDate.getDate())) {
        age--;
    }
    document.getElementById('driverIdade').value = age + ' anos';
}

function getDriverOptions(v, activeDrivers, occupiedDriverIds) {
    let options = '<option value="">-- Vincular Motorista --</option>';
    options += `<option value="MANUTENCAO" ${v.status_alocacao === 'MANUTENCAO' ? 'selected' : ''}>Manutenção</option>`;
    options += `<option value="GARAGEM" ${v.status_alocacao === 'GARAGEM' ? 'selected' : ''}>Garagem</option>`;
    options += `<option value="DISPONIVEL" ${v.status_alocacao === 'DISPONIVEL' ? 'selected' : ''}>Disponível</option>`;
    activeDrivers.forEach(d => {
        const isCurrent1 = d.id === v.motorista_alocado_id;
        const isCurrent2 = d.id === v.motorista_alocado_2_id;
        const isOccupiedByAnother = occupiedDriverIds.includes(d.id) && !isCurrent1 && !isCurrent2;

        if (!isOccupiedByAnother && !isCurrent2) {
            options += `<option value="${d.id}" ${isCurrent1 ? 'selected' : ''}>${d.nome_completo}</option>`;
        }
    });

    let options2 = '<option value="">-- 2º Condutor (Compartilhado) --</option>';
    if (v.motorista_alocado_id) {
        activeDrivers.forEach(d => {
            const isCurrent1 = d.id === v.motorista_alocado_id;
            const isCurrent2 = d.id === v.motorista_alocado_2_id;
            const isOccupiedByAnother = occupiedDriverIds.includes(d.id) && !isCurrent1 && !isCurrent2;

            if (!isOccupiedByAnother && !isCurrent1) {
                options2 += `<option value="${d.id}" ${isCurrent2 ? 'selected' : ''}>${d.nome_completo}</option>`;
            }
        });
    }

    return { options, options2 };
}

function renderVehicles() {
    const searchTerm = searchInput.value.toLowerCase();
    const list = document.getElementById('vehicleList');
    if (!list) return;

    renderThead('dashboard');

    // Filtra apenas veículos ativos para o Dashboard de alocação
    // Exclui INATIVO e ATIVO - NÃO ALOCAR
    const activeVehicles = vehicles.filter(v => (v.status === 'ATIVO' || !v.status));
    updateStatusCounts();

    const searchWords = searchTerm.split(/\s+/).filter(w => w);
    const filtered = activeVehicles.filter(v => {
        // Filtro de Pendências Abertas (Alocações)
        if (isAlocPendenciasFilterActive && getVehiclePendenciasSummary(v.id).openCount === 0) {
            return false;
        }

        // Filtro por Status rápido (Botões - Seleção Múltipla)
        if (currentStatusFilters.length > 0) {
            let currentStatus = (v.status_alocacao || 'DISPONIVEL').toUpperCase();
            if (currentStatus === 'DISPONÍVEL') currentStatus = 'DISPONIVEL';

            // Se possuir motorista alocado (1º ou 2º), não está disponível
            const hasDriver = !!v.motorista_alocado_id || !!v.motorista_alocado_2_id;
            if (currentStatus === 'DISPONIVEL' && hasDriver) {
                currentStatus = 'ALOCADO';
            }

            if (!currentStatusFilters.includes(currentStatus)) return false;
        }

        const isMainStatus = ['GARAGEM', 'MANUTENCAO', 'DISPONIVEL'].includes((v.status_alocacao || '').toUpperCase());
        const d1Name = v.motorista_alocado ? v.motorista_alocado.nome_completo : null;
        const d2Name = v.motorista_alocado_2 ? v.motorista_alocado_2.nome_completo : null;

        let condutorAtual = '';
        if (d1Name && d2Name) {
            condutorAtual = `${d1Name} / ${d2Name}`;
        } else if (d1Name) {
            condutorAtual = d1Name;
        } else if (d2Name) {
            condutorAtual = d2Name;
        } else {
            condutorAtual = isMainStatus ? v.status_alocacao : 'DISPONÍVEL';
        }

        // Texto consolidado para busca (Null-safe)
        const searchableText = [
            v.placa,
            v.modelo,
            condutorAtual,
            d1Name,
            d2Name,
            v.chassi
        ].map(val => (val || '').toLowerCase()).join(' ');

        return searchWords.every(word => searchableText.includes(word));
    });

    const activeCols = getActiveCols('dashboard');
    const sort = currentSort.dashboard;

    // Sorteia os dados filtrados
    filtered.sort((a, b) => {
        let valA, valB;
        if (sort.key === 'condutor') {
            valA = getVehicleAllocationDisplay(a).toLowerCase();
            valB = getVehicleAllocationDisplay(b).toLowerCase();
        } else if (typeof a[sort.key] === 'number') {
            valA = a[sort.key] || 0;
            valB = b[sort.key] || 0;
            return sort.dir === 'asc' ? valA - valB : valB - valA;
        } else {
            valA = (a[sort.key] || '').toString().toLowerCase();
            valB = (b[sort.key] || '').toString().toLowerCase();
        }
        const cmp = sort.dir === 'asc'
            ? valA.localeCompare(valB, 'pt-BR', { sensitivity: 'base' })
            : valB.localeCompare(valA, 'pt-BR', { sensitivity: 'base' });
        if (cmp !== 0) return cmp;
        return (a.placa || '').localeCompare(b.placa || '');
    });

    if (activeVehicles.length === 0) {
        list.innerHTML = `<tr><td colspan="${activeCols.length}" style="text-align:center; padding: 2rem;">Vazio ou sem veículos ativos...</td></tr>`;
        return;
    }

    // Descobrir quais motoristas já estão ocupados (1º ou 2º condutor em veículos ativos)
    const occupiedDriverIds = vehicles
        .filter(v => (v.status === 'ATIVO' || !v.status))
        .flatMap(v => {
            const ids = [];
            if (v.motorista_alocado_id) ids.push(v.motorista_alocado_id);
            if (v.motorista_alocado_2_id) ids.push(v.motorista_alocado_2_id);
            return ids;
        });

    const activeDrivers = drivers.filter(d => d.status === 'ATIVO');

    list.innerHTML = filtered.map(v => {
        const specialStatus = JSON.parse(localStorage.getItem('vehicleStatus')) || {};
        const currentSpecial = specialStatus[v.id];

        const { options, options2 } = getDriverOptions(v, activeDrivers, occupiedDriverIds);

        const cells = activeCols.map(col => {
            switch (col.key) {
                case 'placa':
                    return `<td class="col-placa"><span class="plate" onclick="event.stopPropagation(); openVehicleDetail('${v.id}')" style="cursor: pointer; transition: transform 0.2s; display: inline-block;" onmouseover="this.style.transform='scale(1.05)'" onmouseout="this.style.transform='scale(1)'">${v.placa}</span></td>`;
                case 'modelo': return `<td class="col-modelo">${v.modelo}</td>`;
                case 'km_atual':
                    const displayKm = (v.km_atual || 0).toLocaleString('pt-BR');
                    return `<td class="col-km_atual"><span style="font-weight: 700; color: var(--text-main);">${displayKm} <small style="color: var(--text-muted); font-weight: 400;">km</small></span></td>`;
                case 'condutor':
                    if (isAdmin) {
                        const statusAlocUpper = (v.status_alocacao || '').toUpperCase();
                        const currentVal = v.motorista_alocado_id || statusAlocUpper;
                        const sClass = getStatusClass(currentVal);
                        const isMaint = currentVal === 'MANUTENCAO';

                        const logs = v.veiculo_situacoes_log || [];
                        const sortedAllLogs = sortMaintLogsDesc(logs);
                        const sortedLogs = sortedAllLogs.slice(0, 2);
                        const latestLog = sortedAllLogs[0] || null;
                        const situacaoHtml = sortedLogs.length > 0
                            ? sortedLogs.map(l => {
                                const ts = formatMaintLogTimestamp(l);
                                const horaTxt = ts ? ` às ${ts.timeStr}` : '';
                                return `• ${formatDate(l.data)}${horaTxt}: ${escapeMaintHtml(l.descricao)}`;
                            }).join('<br>')
                            : '-';

                        const hasLogs = logs.length > 0;
                        const showInfo = isAdmin || isMaint || hasLogs;
                        const infoColor = isMaint ? '#f87171' : '#60a5fa'; // Red for maint, Blue for history
                        const prazoTagHtml = latestLog?.prazo
                            ? `<span style="cursor: pointer;" onclick="event.stopPropagation(); openMaintenanceModal('${v.id}')">${renderMaintPrazoTag(latestLog.prazo, false)}</span>`
                            : '';

                        const maintInfo = (showInfo || prazoTagHtml) ? `
                            <div class="maint-aloc-subrow">
                                ${showInfo ? `
                                <div class="maint-tooltip-trigger" style="font-size: 0.7rem; color: ${infoColor}; display: flex; align-items: center; gap: 4px; cursor: pointer; position: relative;" onclick="event.stopPropagation(); openMaintenanceModal('${v.id}')">
                                    <i data-lucide="info" style="width: 12px; height: 12px;"></i>
                                    <span>${isMaint ? (v.fornecedores?.nome || v.manutencao_oficina_id || 'Oficina não inf.') : (hasLogs ? 'Ver Histórico' : 'Registrar Ocorrência')}</span>
                                    <div class="maint-tooltip">
                                        ${isMaint ? `<strong>Oficina:</strong> ${v.fornecedores?.nome || v.manutencao_oficina_id || '-'}<br>
                                        <strong>Motivo:</strong> ${v.manutencao_motivo || '-'}<br>` : ''}
                                        ${latestLog?.prazo ? `<strong>Prazo:</strong> ${formatDate(latestLog.prazo)}<br>` : ''}
                                        <strong>Últimas Situações:</strong><br>
                                        ${situacaoHtml}
                                    </div>
                                </div>` : ''}
                                ${prazoTagHtml}
                            </div>
                        ` : '';
                        const hasEditPerm = canDo('frota_alocacoes', 'edit');
                        const disabledAttr = hasEditPerm ? '' : 'disabled';

                        const select2Html = v.motorista_alocado_id ? `
                            <select class="direct-select direct-select-secondary ${v.motorista_alocado_2_id ? 'status-alocado' : ''}" ${disabledAttr} onchange="updateVehicleDriver('${v.id}', this.value, true); renderAll();">${options2}</select>
                        ` : '';

                        return `<td class="col-condutor">
                            <select class="direct-select ${sClass}" ${disabledAttr} onchange="updateVehicleDriver('${v.id}', this.value, false); renderAll();">${options}</select>
                            ${select2Html}
                            ${maintInfo}
                        </td>`;
                    } else {
                        const statusAloc = (v.status_alocacao || '').toUpperCase();
                        const isMaint = statusAloc === 'MANUTENCAO';
                        const isMainStatus = ['GARAGEM', 'MANUTENCAO', 'DISPONIVEL'].includes(statusAloc);
                        const d1Name = v.motorista_alocado ? v.motorista_alocado.nome_completo : null;
                        const d2Name = v.motorista_alocado_2 ? v.motorista_alocado_2.nome_completo : null;
                        const sClass = getStatusClass(v.motorista_alocado_id || statusAloc);

                        const logs = v.veiculo_situacoes_log || [];
                        const sortedAllLogs = sortMaintLogsDesc(logs);
                        const sortedLogs = sortedAllLogs.slice(0, 2);
                        const latestLog = sortedAllLogs[0] || null;
                        const situacaoHtml = sortedLogs.length > 0
                            ? sortedLogs.map(l => {
                                const ts = formatMaintLogTimestamp(l);
                                const horaTxt = ts ? ` às ${ts.timeStr}` : '';
                                return `• ${formatDate(l.data)}${horaTxt}: ${escapeMaintHtml(l.descricao)}`;
                            }).join('<br>')
                            : '-';

                        const hasLogs = logs.length > 0;
                        const showInfo = isMaint || hasLogs;
                        const infoColor = isMaint ? '#f87171' : '#60a5fa';
                        const prazoTagHtml = latestLog?.prazo
                            ? `<span style="cursor: pointer;" onclick="event.stopPropagation(); openMaintenanceModal('${v.id}')">${renderMaintPrazoTag(latestLog.prazo, false)}</span>`
                            : '';

                        const maintDetail = (showInfo || prazoTagHtml) ? `
                            <div class="maint-aloc-subrow">
                                ${showInfo ? `
                                <div class="maint-tooltip-trigger" style="font-size: 0.7rem; color: ${infoColor}; display: flex; align-items: center; gap: 4px; cursor: pointer; position: relative;" onclick="event.stopPropagation(); openMaintenanceModal('${v.id}')">
                                    <i data-lucide="info" style="width: 12px; height: 12px;"></i>
                                    <span>${isMaint ? (v.fornecedores?.nome || v.manutencao_oficina_id || 'Oficina não inf.') : 'Histórico'}</span>
                                    <div class="maint-tooltip">
                                        ${isMaint ? `<strong>Oficina:</strong> ${v.fornecedores?.nome || v.manutencao_oficina_id || '-'}<br>
                                        <strong>Motivo:</strong> ${v.manutencao_motivo || '-'}<br>` : ''}
                                        ${latestLog?.prazo ? `<strong>Prazo:</strong> ${formatDate(latestLog.prazo)}<br>` : ''}
                                        <strong>Situação:</strong><br>
                                        ${situacaoHtml}
                                    </div>
                                </div>` : ''}
                                ${prazoTagHtml}
                            </div>
                        ` : '';

                        let driverDisplay = '';
                        if (d1Name && d2Name) {
                            driverDisplay = `
                                <span class="clickable-driver ${sClass}" onclick="event.stopPropagation(); openDriverDetail('${v.motorista_alocado_id}')" style="cursor: pointer; font-weight: 600; display: block;">
                                    ${d1Name.toUpperCase()}
                                </span>
                                <span class="clickable-driver ${sClass}" onclick="event.stopPropagation(); openDriverDetail('${v.motorista_alocado_2_id}')" style="cursor: pointer; font-weight: 600; display: block; font-size: 0.8rem; margin-top: 2px; opacity: 0.9;">
                                    🤝 2º: ${d2Name.toUpperCase()}
                                </span>
                            `;
                        } else if (d1Name) {
                            driverDisplay = `
                                <span class="clickable-driver ${sClass}" onclick="event.stopPropagation(); openDriverDetail('${v.motorista_alocado_id}')" style="cursor: pointer; font-weight: 600;">
                                    ${d1Name.toUpperCase()}
                                </span>
                            `;
                        } else {
                            const nameText = isMainStatus ? statusAloc : 'DISPONÍVEL';
                            driverDisplay = `<span class="${sClass}" style="font-weight: 600;">${nameText}</span>`;
                        }

                        return `<td class="col-condutor">
                            ${driverDisplay}
                            ${maintDetail}
                        </td>`;
                    }
                case 'whats':
                    let whatsItems = [];
                    const waIcon = `<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" style="display:inline-block; vertical-align:-2px; margin-right:4px; color:#25d366;"><path d="M12.012 2c-5.506 0-9.989 4.478-9.989 9.984 0 1.76.459 3.474 1.33 4.988l-1.413 5.163 5.281-1.385c1.455.794 3.09 1.218 4.791 1.218 5.507 0 9.99-4.478 9.99-9.984 0-5.506-4.483-9.984-9.99-9.984zm5.836 14.166c-.244.688-1.201 1.26-1.954 1.425-.516.113-1.19.205-3.456-.732-2.899-1.2-4.759-4.148-4.903-4.34-.144-.192-1.168-1.554-1.168-2.96 0-1.406.735-2.099.997-2.383.262-.284.571-.355.761-.355.19 0 .38.002.547.01.178.008.417-.067.652.496.244.587.83 2.03.902 2.176.072.146.12.316.024.507-.096.191-.144.31-.286.478-.144.168-.303.376-.433.504-.144.144-.295.302-.127.591.168.289.747 1.233 1.603 1.996 1.101.981 2.03 1.286 2.318 1.43.288.144.456.12.624-.072.168-.192.72-0.838.912-1.126.192-.288.384-.24.648-.144.264.096 1.679.791 1.967.935.288.144.48.216.552.336.072.12.072.696-.172 1.384z"/></svg>`;
                    if (v.motorista_alocado && v.motorista_alocado.contato_whatsapp) {
                        const raw1 = v.motorista_alocado.contato_whatsapp;
                        const num1 = raw1.replace(/\D/g, '');
                        whatsItems.push(`<a href="https://wa.me/${num1}" target="_blank">${waIcon}${raw1}</a>`);
                    }
                    if (v.motorista_alocado_2 && v.motorista_alocado_2.contato_whatsapp) {
                        const raw2 = v.motorista_alocado_2.contato_whatsapp;
                        const num2 = raw2.replace(/\D/g, '');
                        whatsItems.push(`<a href="https://wa.me/${num2}" target="_blank">${waIcon}${raw2}</a>`);
                    }
                    if (whatsItems.length > 0) {
                        return `<td class="col-whats contact">${whatsItems.join('<br>')}</td>`;
                    } else {
                        return `<td class="col-whats contact">-</td>`;
                    }
                case 'actions':
                    return `<td class="col-actions" style="text-align: center;">
                        <div class="table-actions" style="justify-content: center;">
                            ${renderVehiclePendenciasDesktopBtn(v.id)}
                            <button class="btn-edit" onclick="event.stopPropagation(); openVehicleInsuranceModal('${v.id}')" title="Dados do Seguro (Copiar para WhatsApp)" style="color: #10b981; border-color: rgba(16, 185, 129, 0.3); background: rgba(16, 185, 129, 0.08);">
                                <i data-lucide="shield-check" style="width: 16px;"></i>
                            </button>
                        </div>
                    </td>`;
                default: return `<td class="col-${col.key}">-</td>`;
            }
        }).join('');

        return `<tr data-id="${v.id}">${cells}</tr>`;
    }).join('');

    // --- Renderização Mobile Cards (Alocações) ---
    const mobAllocList = document.getElementById('mobileAllocationList');
    if (mobAllocList) {
        // Motoristas sem veículo (disponíveis para alocação)
        const unlinkedDrivers = activeDrivers.filter(d => !occupiedDriverIds.includes(d.id));
        let unlinkedAccordionHtml = '';
        if (unlinkedDrivers.length > 0) {
            unlinkedAccordionHtml = `
                <div class="mob-unlinked-accordion" id="mobUnlinkedAccordion">
                    <div class="mob-unlinked-header" onclick="toggleMobUnlinkedAccordion(event)">
                        <div class="mob-unlinked-title-group">
                            <span class="mob-unlinked-icon-wrap">
                                <i data-lucide="users" style="width: 14px; height: 14px;"></i>
                            </span>
                            <span class="mob-unlinked-title">Condutores sem Veículo</span>
                            <span class="mob-unlinked-badge">${unlinkedDrivers.length}</span>
                        </div>
                        <div class="mob-unlinked-arrow">
                            <i data-lucide="chevron-down" id="mobUnlinkedChevron" style="width: 16px; height: 16px;"></i>
                        </div>
                    </div>
                    <div class="mob-unlinked-content" id="mobUnlinkedContent" style="display: none;">
                        <div class="mob-unlinked-list">
                            ${unlinkedDrivers.map(d => `
                                <div class="mob-unlinked-item">
                                    <div class="mob-unlinked-item-info">
                                        <span class="mob-unlinked-item-name">${d.nome_completo}</span>
                                        <span class="mob-unlinked-item-sub">${d.cpf ? 'CPF: ' + d.cpf : (d.contato_whatsapp || 'Disponível')}</span>
                                    </div>
                                    <span class="mob-unlinked-item-tag">Disponível</span>
                                </div>
                            `).join('')}
                        </div>
                    </div>
                </div>
            `;
        }

        if (filtered.length === 0) {
            mobAllocList.innerHTML = unlinkedAccordionHtml + '<div style="text-align:center; padding: 2.5rem 1rem; color: var(--text-muted); font-size: 0.85rem;">Nenhum veículo encontrado na alocação.</div>';
        } else {
            const hasEditPerm = canDo('frota_alocacoes', 'edit');
            const disabledAttr = hasEditPerm ? '' : 'disabled';

            const vehicleCardsHtml = filtered.map(v => {
                const { options, options2 } = getDriverOptions(v, activeDrivers, occupiedDriverIds);
                const statusAlocUpper = (v.status_alocacao || '').toUpperCase();
                const currentVal = v.motorista_alocado_id || statusAlocUpper;
                const sClass = getStatusClass(currentVal);
                const isMaint = statusAlocUpper === 'MANUTENCAO';
                const oficinaName = v.fornecedores?.nome || v.manutencao_oficina_id || '';

                let statusClass = 'mob-status-avail';
                let statusBadge = 'Disponível';
                if (isMaint) {
                    statusClass = 'mob-status-maint';
                    statusBadge = 'Manutenção';
                } else if (statusAlocUpper === 'GARAGEM') {
                    statusClass = 'mob-status-garage';
                    statusBadge = 'Garagem';
                } else if (v.motorista_alocado_id || v.motorista_alocado_2_id) {
                    statusClass = 'mob-status-aloc';
                    statusBadge = 'Alocado';
                }

                const logs = v.veiculo_situacoes_log || [];
                const hasLogs = logs.length > 0;
                const latestLogMob = getLatestMaintLogForVehicle(v);
                const prazoTagMob = latestLogMob?.prazo
                    ? `<div style="margin-top: 4px; cursor: pointer;" onclick="event.stopPropagation(); openMaintenanceModal('${v.id}')">${renderMaintPrazoTag(latestLogMob.prazo, true)}</div>`
                    : '';

                // WhatsApp links
                let waBtn = '';
                if (v.motorista_alocado?.contato_whatsapp) {
                    const waClean = v.motorista_alocado.contato_whatsapp.replace(/\D/g, '');
                    waBtn = `<a href="https://wa.me/${waClean}" target="_blank" class="mob-wa-btn" title="Conversar no WhatsApp" onclick="event.stopPropagation();">
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" style="color:#25d366;"><path d="M12.012 2c-5.506 0-9.989 4.478-9.989 9.984 0 1.76.459 3.474 1.33 4.988l-1.413 5.163 5.281-1.385c1.455.794 3.09 1.218 4.791 1.218 5.507 0 9.99-4.478 9.99-9.984 0-5.506-4.483-9.984-9.99-9.984zm5.836 14.166c-.244.688-1.201 1.26-1.954 1.425-.516.113-1.19.205-3.456-.732-2.899-1.2-4.759-4.148-4.903-4.34-.144-.192-1.168-1.554-1.168-2.96 0-1.406.735-2.099.997-2.383.262-.284.571-.355.761-.355.19 0 .38.002.547.01.178.008.417-.067.652.496.244.587.83 2.03.902 2.176.072.146.12.316.024.507-.096.191-.144.31-.286.478-.144.168-.303.376-.433.504-.144.144-.295.302-.127.591.168.289.747 1.233 1.603 1.996 1.101.981 2.03 1.286 2.318 1.43.288.144.456.12.624-.072.168-.192.72-0.838.912-1.126.192-.288.384-.24.648-.144.264.096 1.679.791 1.967.935.288.144.48.216.552.336.072.12.072.696-.172 1.384z"/></svg>
                    </a>`;
                }

                let waBtn2 = '';
                if (v.motorista_alocado_2?.contato_whatsapp) {
                    const waClean2 = v.motorista_alocado_2.contato_whatsapp.replace(/\D/g, '');
                    waBtn2 = `<a href="https://wa.me/${waClean2}" target="_blank" class="mob-wa-btn" title="Conversar no WhatsApp" onclick="event.stopPropagation();">
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" style="color:#25d366;"><path d="M12.012 2c-5.506 0-9.989 4.478-9.989 9.984 0 1.76.459 3.474 1.33 4.988l-1.413 5.163 5.281-1.385c1.455.794 3.09 1.218 4.791 1.218 5.507 0 9.99-4.478 9.99-9.984 0-5.506-4.483-9.984-9.99-9.984zm5.836 14.166c-.244.688-1.201 1.26-1.954 1.425-.516.113-1.19.205-3.456-.732-2.899-1.2-4.759-4.148-4.903-4.34-.144-.192-1.168-1.554-1.168-2.96 0-1.406.735-2.099.997-2.383.262-.284.571-.355.761-.355.19 0 .38.002.547.01.178.008.417-.067.652.496.244.587.83 2.03.902 2.176.072.146.12.316.024.507-.096.191-.144.31-.286.478-.144.168-.303.376-.433.504-.144.144-.295.302-.127.591.168.289.747 1.233 1.603 1.996 1.101.981 2.03 1.286 2.318 1.43.288.144.456.12.624-.072.168-.192.72-0.838.912-1.126.192-.288.384-.24.648-.144.264.096 1.679.791 1.967.935.288.144.48.216.552.336.072.12.072.696-.172 1.384z"/></svg>
                    </a>`;
                }

                return `
                    <div class="mob-card" onclick="openVehicleDetail('${v.id}')">
                        <div class="mob-card-head">
                            <div class="mob-card-plate-col">
                                <div class="mob-plate-row">
                                    <span class="mob-plate">${v.placa}</span>
                                    <span class="mob-cat-badge">${v.classificacao || 'FROTA'}</span>
                                </div>
                                <span class="mob-model-text">${v.modelo || 'Modelo não inf.'}</span>
                            </div>
                            <div class="mob-card-status-col">
                                <span class="mob-status-pill ${statusClass}">${statusBadge}</span>
                                <span class="mob-km-text"><strong>${(v.km_atual || 0).toLocaleString('pt-BR')}</strong> km</span>
                            </div>
                        </div>

                        <!-- Seletor de Condutor / Alocação Ativo no Celular -->
                        <div class="mob-alloc-control" onclick="event.stopPropagation();">
                            <div class="mob-select-line">
                                <select class="direct-select mob-select-driver ${sClass}" ${disabledAttr} onchange="updateVehicleDriver('${v.id}', this.value, false); renderAll();">
                                    ${options}
                                </select>
                                ${waBtn}
                            </div>
                            ${v.motorista_alocado_id ? `
                                <div class="mob-select-line">
                                    <select class="direct-select direct-select-secondary mob-select-driver ${v.motorista_alocado_2_id ? 'status-alocado' : ''}" ${disabledAttr} onchange="updateVehicleDriver('${v.id}', this.value, true); renderAll();">
                                        ${options2}
                                    </select>
                                    ${waBtn2}
                                </div>
                            ` : ''}
                        </div>

                        <div class="mob-card-foot" style="margin-top: 2px;">
                            <div class="mob-driver-col">
                                ${isMaint ? `
                                    <div class="mob-driver-row" style="color: #ef4444; cursor: pointer;" onclick="event.stopPropagation(); openMaintenanceModal('${v.id}')">
                                        <i data-lucide="wrench" style="width: 12px; height: 12px; flex-shrink: 0;"></i>
                                        <span class="mob-driver-name">${oficinaName || 'Em Manutenção'}</span>
                                        ${v.manutencao_motivo ? `<span class="mob-dot">•</span><span class="mob-sub-detail">${v.manutencao_motivo}</span>` : ''}
                                    </div>
                                ` : `
                                    <div class="mob-driver-row" style="color: ${hasLogs ? '#60a5fa' : 'var(--text-muted)'}; cursor: pointer;" onclick="event.stopPropagation(); openMaintenanceModal('${v.id}')">
                                        <i data-lucide="${hasLogs ? 'file-text' : 'plus-circle'}" style="width: 12px; height: 12px; flex-shrink: 0;"></i>
                                        <span class="mob-sub-detail" style="font-weight: 600;">${hasLogs ? 'Ver Histórico' : 'Registrar Ocorrência'}</span>
                                    </div>
                                `}
                                ${prazoTagMob}
                            </div>
                            <div style="display: flex; align-items: center; gap: 0.4rem;">
                                ${renderVehiclePendenciasMobileBtn(v.id)}
                                <button type="button" onclick="event.stopPropagation(); openVehicleInsuranceModal('${v.id}')"
                                    title="Dados do Seguro (Copiar para WhatsApp)"
                                    style="display: inline-flex; align-items: center; gap: 4px; height: 28px; padding: 0 0.65rem; border-radius: 999px; background: #ecfdf5; border: 1px solid #a7f3d0; color: #059669; font-size: 0.72rem; font-weight: 800; cursor: pointer;">
                                    <i data-lucide="shield-check" style="width: 13px; height: 13px;"></i>
                                    <span>Seguro</span>
                                </button>
                                <div class="mob-card-chevron">
                                    <i data-lucide="chevron-right" style="width: 16px; height: 16px; color: var(--text-muted);"></i>
                                </div>
                            </div>
                        </div>
                    </div>
                `;
            }).join('');

            mobAllocList.innerHTML = unlinkedAccordionHtml + vehicleCardsHtml;
        }
    }

    // Aplica as cores nos selects após renderizar tudo
    document.querySelectorAll('.direct-select').forEach(select => {
        applySelectColor(select);
    });

    if (window.lucide) lucide.createIcons();
}

window.toggleMobUnlinkedAccordion = function (e) {
    if (e && e.stopPropagation) e.stopPropagation();
    const content = document.getElementById('mobUnlinkedContent');
    const chevron = document.getElementById('mobUnlinkedChevron');
    if (!content) return;
    const isHidden = content.style.display === 'none';
    content.style.display = isHidden ? 'block' : 'none';
    if (chevron) {
        chevron.style.transform = isHidden ? 'rotate(180deg)' : 'rotate(0deg)';
        chevron.style.transition = 'transform 0.2s ease';
    }
};

function toggleStatusFilter(status) {
    const index = currentStatusFilters.indexOf(status);
    if (index > -1) {
        currentStatusFilters.splice(index, 1);
    } else {
        currentStatusFilters.push(status);
    }

    // Atualiza visual dos botões
    ['MANUTENCAO', 'GARAGEM', 'DISPONIVEL'].forEach(s => {
        const btn = document.getElementById(`filter-${s}`);
        if (btn) {
            if (currentStatusFilters.includes(s)) {
                btn.classList.add('active');
            } else {
                btn.classList.remove('active');
            }
        }
    });

    renderVehicles();
}

function toggleClassificationFilter(classif) {
    if (isVehicleAlertsFilterActive) {
        isVehicleAlertsFilterActive = false;
        window.isVehicleAlertsFilterActive = false;
        const btnAlertas = document.getElementById('filter-veh-alertas');
        if (btnAlertas) btnAlertas.classList.remove('active');
    }

    const index = currentClassificationFilters.indexOf(classif);
    if (index > -1) {
        currentClassificationFilters.splice(index, 1);
        document.getElementById(`filter-full-${classif}`).classList.remove('active');
    } else {
        currentClassificationFilters.push(classif);
        document.getElementById(`filter-full-${classif}`).classList.add('active');
    }

    renderFullVehicles();
}

function setVehicleStatusFilter(status) {
    if (isVehicleAlertsFilterActive) {
        isVehicleAlertsFilterActive = false;
        window.isVehicleAlertsFilterActive = false;
        const btnAlertas = document.getElementById('filter-veh-alertas');
        if (btnAlertas) btnAlertas.classList.remove('active');
    }

    currentVehicleStatusFilter = status;
    window.currentVehicleStatusFilter = status;

    const btns = {
        'ATIVO': document.getElementById('filter-veh-status-ATIVO'),
        'INATIVO': document.getElementById('filter-veh-status-INATIVO'),
        'TODOS': document.getElementById('filter-veh-status-TODOS')
    };

    for (const [key, btn] of Object.entries(btns)) {
        if (btn) {
            if (key === status) btn.classList.add('active');
            else btn.classList.remove('active');
        }
    }

    renderFullVehicles();
}
window.setVehicleStatusFilter = setVehicleStatusFilter;

function updateVehicleStatusCounts() {
    let ativos = 0;
    let inativos = 0;
    let todos = vehicles.length;

    vehicles.forEach(v => {
        if (v.status === 'INATIVO') {
            inativos++;
        } else {
            ativos++;
        }
    });

    const elAtivos = document.getElementById('count-veh-status-ATIVO');
    if (elAtivos) elAtivos.innerText = ativos;

    const elInativos = document.getElementById('count-veh-status-INATIVO');
    if (elInativos) elInativos.innerText = inativos;

    const elTodos = document.getElementById('count-veh-status-TODOS');
    if (elTodos) elTodos.innerText = todos;

    // Atualiza também a contagem de alertas de veículos
    updateVehicleAlertsCount();
}

// --- Filtros de Status Operacional para Motoristas / Equipe ---
let currentDriverStatusFilter = 'ATIVO';
window.currentDriverStatusFilter = 'ATIVO';

function setDriverStatusFilter(status) {
    currentDriverStatusFilter = status;
    window.currentDriverStatusFilter = status;

    const btns = {
        'ATIVO': document.getElementById('filter-drv-status-ATIVO'),
        'INATIVO': document.getElementById('filter-drv-status-INATIVO'),
        'TODOS': document.getElementById('filter-drv-status-TODOS')
    };

    for (const [key, btn] of Object.entries(btns)) {
        if (btn) {
            if (key === status) btn.classList.add('active');
            else btn.classList.remove('active');
        }
    }

    renderFullDrivers();
}
window.setDriverStatusFilter = setDriverStatusFilter;
window.renderDrivers = renderFullDrivers;

function updateDriverStatusCounts() {
    let ativos = 0;
    let inativos = 0;
    let todos = drivers.length;

    drivers.forEach(d => {
        if (d.status === 'INATIVO') {
            inativos++;
        } else {
            ativos++;
        }
    });

    const elAtivos = document.getElementById('count-drv-status-ATIVO');
    if (elAtivos) elAtivos.innerText = ativos;

    const elInativos = document.getElementById('count-drv-status-INATIVO');
    if (elInativos) elInativos.innerText = inativos;

    const elTodos = document.getElementById('count-drv-status-TODOS');
    if (elTodos) elTodos.innerText = todos;
}
window.updateDriverStatusCounts = updateDriverStatusCounts;

const KNOWN_CLASSIFICATIONS = ['PROPRIO', 'TERCEIRO', 'ALUGADO', 'DIRETORIA', 'ESPECIAL', 'OUTRO'];

function updateClassificationCounts() {
    const counts = {
        PROPRIO: 0,
        TERCEIRO: 0,
        ALUGADO: 0,
        DIRETORIA: 0,
        ESPECIAL: 0,
        OUTRO: 0
    };

    // Calcula classificação respeitando o filtro de status selecionado (Ativos / Inativos / Todos)
    const targetVehicles = currentVehicleStatusFilter === 'TODOS'
        ? vehicles
        : (currentVehicleStatusFilter === 'INATIVO'
            ? vehicles.filter(v => v.status === 'INATIVO')
            : vehicles.filter(v => v.status !== 'INATIVO'));

    targetVehicles.forEach(v => {
        const classif = v.classificacao;
        if (classif && counts.hasOwnProperty(classif)) {
            counts[classif]++;
        } else {
            // null, empty or unknown classification → bucket as OUTRO
            counts.OUTRO++;
        }
    });

    for (const [key, value] of Object.entries(counts)) {
        const el = document.getElementById(`count-${key}`);
        if (el) el.innerText = value;
    }
}

function updateStatusCounts() {
    const counts = {
        MANUTENCAO: 0,
        GARAGEM: 0,
        DISPONIVEL: 0
    };

    // Filtra apenas veículos ativos para o Dashboard de alocação (Exclui INATIVO e ATIVO - NÃO ALOCAR)
    const activeVehicles = vehicles.filter(v => (v.status === 'ATIVO' || !v.status));

    activeVehicles.forEach(v => {
        let status = (v.status_alocacao || 'DISPONIVEL').toUpperCase();
        if (status === 'DISPONÍVEL') status = 'DISPONIVEL';

        // Se possuir motorista alocado, não está disponível
        const hasDriver = !!v.motorista_alocado_id || !!v.motorista_alocado_2_id;
        if (status === 'DISPONIVEL' && hasDriver) {
            status = 'ALOCADO';
        }

        if (counts.hasOwnProperty(status)) {
            counts[status]++;
        }
    });

    for (const [key, value] of Object.entries(counts)) {
        const el = document.getElementById(`count-status-${key}`);
        if (el) el.innerText = value;
    }
    const pendCountEl = document.getElementById('count-status-PENDENCIAS');
    if (pendCountEl) {
        pendCountEl.innerText = activeVehicles.filter(v => getVehiclePendenciasSummary(v.id).openCount > 0).length;
    }
}

/**
 * Atualiza um veículo no array em memória sem rebuscar o banco.
 * Chame após operações simples de escrita para evitar re-fetch completo.
 */
function updateVehicleInMemory(vehicleId, partialData) {
    const idx = vehicles.findIndex(v => v.id === vehicleId);
    if (idx !== -1) {
        vehicles[idx] = { ...vehicles[idx], ...partialData };
        renderAll();
    }
}

async function updateVehicleDriver(vehicleId, driverId, isSecondDriver = false) {
    if (!client) return;

    // Se for manutenção (somente no seletor principal), abre o modal antes de salvar o status básico
    if (!isSecondDriver && driverId === "MANUTENCAO") {
        openMaintenanceModal(vehicleId, "MANUTENCAO");
        return; // O salvamento será feito pelo modal
    }

    try {
        let updateData = {};

        if (!isSecondDriver) {
            if (driverId === "GARAGEM" || driverId === "DISPONIVEL") {
                updateData = {
                    motorista_alocado_id: null,
                    motorista_alocado_2_id: null,
                    status_alocacao: driverId
                };
            } else {
                updateData = {
                    motorista_alocado_id: driverId || null,
                    status_alocacao: null
                };
                if (!driverId) {
                    updateData.motorista_alocado_2_id = null;
                }
            }
        } else {
            updateData = {
                motorista_alocado_2_id: driverId || null
            };
        }

        const { error } = await client
            .from('veiculos')
            .update(updateData)
            .eq('id', vehicleId);

        if (error) {
            console.error(error);
            alert('Erro ao atualizar alocação');
            return;
        }

        // Log de auditoria
        if (window.registrarLog) {
            const v = vehicles.find(item => item.id === vehicleId);
            const placa = v ? v.placa : vehicleId;
            let descLog = '';
            if (isSecondDriver) {
                const d = drivers.find(item => item.id === driverId);
                descLog = driverId
                    ? `Alocou 2º motorista (${d ? d.nome_completo : driverId}) no veículo ${placa}`
                    : `Removeu 2º motorista do veículo ${placa}`;
            } else {
                if (driverId === "GARAGEM" || driverId === "DISPONIVEL") {
                    descLog = `Alterou alocação do veículo ${placa} para ${driverId}`;
                } else {
                    const d = drivers.find(item => item.id === driverId);
                    const motoristaNome = d ? d.nome_completo : driverId;
                    descLog = `Alocou motorista ${motoristaNome} no veículo ${placa}`;
                }
            }
            window.registrarLog('frota', 'ALTERAÇÃO', descLog);
        }

        // Atualiza apenas o veículo afetado em memória (sem re-fetch completo)
        const vIdx = vehicles.findIndex(v => v.id === vehicleId);
        if (vIdx !== -1) {
            const currentV = vehicles[vIdx];
            let newMotorista1 = currentV.motorista_alocado;
            let newMotorista2 = currentV.motorista_alocado_2;

            if (!isSecondDriver) {
                if (!driverId || ['GARAGEM', 'DISPONIVEL', 'MANUTENCAO'].includes(driverId)) {
                    newMotorista1 = null;
                    newMotorista2 = null;
                } else {
                    const d1 = drivers.find(d => d.id === driverId);
                    newMotorista1 = d1 ? { nome_completo: d1.nome_completo, contato_whatsapp: d1.contato_whatsapp } : null;
                }
            } else {
                if (!driverId) {
                    newMotorista2 = null;
                } else {
                    const d2 = drivers.find(d => d.id === driverId);
                    newMotorista2 = d2 ? { nome_completo: d2.nome_completo, contato_whatsapp: d2.contato_whatsapp } : null;
                }
            }

            updateVehicleInMemory(vehicleId, {
                ...updateData,
                motorista_alocado: newMotorista1,
                motorista_alocado_2: newMotorista2
            });
        }

    } catch (err) {
        console.error(err);
    }
}

// --- Maintenance Status Handlers ---

function openMaintenanceModal(vehicleId, intendedStatus = null) {
    const v = vehicles.find(item => item.id === vehicleId);
    if (!v) return;

    // Check permissions
    const hasAdd = window.canDo ? window.canDo('frota_alocacoes', 'add') : true;
    const hasEdit = window.canDo ? window.canDo('frota_alocacoes', 'edit') : true;
    const hasDelete = window.canDo ? window.canDo('frota_alocacoes', 'delete') : true;
    const isAdmin = window.currentUserRole === 'admin';

    // Header can only be edited/saved if user can edit/add/delete (write access)
    const canSaveHeader = hasEdit || hasAdd || hasDelete || isAdmin;

    document.getElementById('maintVehicleId').value = vehicleId;
    document.getElementById('maintPendingStatus').value = intendedStatus || '';

    // Atualiza título do modal com Placa e Modelo
    const modalTitle = document.getElementById('maintModalTitle');
    if (modalTitle) {
        const placa = v.placa || 'Veículo';
        const modelo = v.modelo ? ` · ${v.modelo}` : '';
        modalTitle.innerHTML = `Situação Atual e Histórico <span class="maint-title-vehicle-badge"><i data-lucide="truck"></i> ${placa}${modelo}</span>`;
    }

    const oficinaInput = document.getElementById('maintOficinaSelect');
    const motivoInput = document.getElementById('maintMotivo');
    const saveHeaderBtn = document.getElementById('btnSaveMaintHeader');

    if (oficinaInput) {
        oficinaInput.value = v.fornecedores?.nome || v.manutencao_oficina_id || '';
        oficinaInput.disabled = !canSaveHeader;
    }
    if (motivoInput) {
        motivoInput.value = v.manutencao_motivo || '';
        motivoInput.disabled = !canSaveHeader;
    }
    if (saveHeaderBtn) {
        saveHeaderBtn.style.display = canSaveHeader ? '' : 'none';
    }

    // Toggle New Log section based on ADD permission
    const newLogHeader = document.getElementById('maintNewLogHeader');
    const newLogGrid = document.getElementById('maintNewLogGrid');
    if (newLogHeader && newLogGrid) {
        if (hasAdd || isAdmin) {
            newLogHeader.style.display = '';
            newLogGrid.style.display = '';
        } else {
            newLogHeader.style.display = 'none';
            newLogGrid.style.display = 'none';
        }
    }

    // Reset novo log e anexos
    document.getElementById('newLogDate').value = new Date().toISOString().split('T')[0];
    document.getElementById('newLogDesc').value = '';
    const newLogPrazoEl = document.getElementById('newLogPrazo');
    const newLogSemPrazoEl = document.getElementById('newLogSemPrazo');
    if (newLogPrazoEl) newLogPrazoEl.value = '';
    if (newLogSemPrazoEl) newLogSemPrazoEl.checked = true;
    selectedMaintFiles = [];
    renderSelectedMaintFiles();

    // Reset busca no histórico
    currentMaintLogSearchQuery = '';
    const searchInp = document.getElementById('maintLogSearchInput');
    if (searchInp) searchInp.value = '';
    const clearBtn = document.getElementById('maintLogClearSearch');
    if (clearBtn) clearBtn.style.display = 'none';

    const newLogCard = document.getElementById('maintNewLogCard');
    if (newLogCard) newLogCard.classList.remove('maint-drag-active');
    if (typeof window.initMaintLogDragAndDrop === 'function') {
        window.initMaintLogDragAndDrop();
    }

    maintLogsLoadedVehicleId = null;
    renderMaintCurrentPrazoHint(vehicleId);

    document.getElementById('maintenanceModal').style.display = 'flex';
    if (window.lucide) lucide.createIcons();
    fetchMaintLogs(vehicleId);
}

// ============================================================
//  ANEXOS E TIMELINE DE HISTÓRICO DE VEÍCULOS
// ============================================================
let selectedMaintFiles = [];
let selectedMaintPreviewUrls = [];
let editMaintExistingAnexos = [];
let editMaintRemovedAnexos = [];
let editMaintNewFiles = [];
let editMaintPreviewUrls = [];
let currentMaintLogSearchQuery = '';

function isAllowedMaintFile(file) {
    if (!file) return false;
    const type = String(file.type || '').toLowerCase();
    const name = String(file.name || '').toLowerCase();
    if (type.startsWith('image/') || type === 'application/pdf') return true;
    return /\.(png|jpe?g|webp|gif|bmp|heic|pdf)$/i.test(name);
}
window.isAllowedMaintFile = isAllowedMaintFile;

function normalizeMaintFile(rawFile, source = 'select', idx = 0) {
    let finalFile = rawFile;
    const lowerName = String(rawFile.name || '').toLowerCase();
    if (source === 'paste' && (!rawFile.name || lowerName === 'image.png' || lowerName === 'blob')) {
        const now = new Date();
        const pad = (n) => String(n).padStart(2, '0');
        const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
        const ext = (rawFile.type && rawFile.type.split('/')[1]) ? rawFile.type.split('/')[1].replace('jpeg', 'jpg') : 'png';
        const uniqueName = `print_${stamp}_${idx + 1}.${ext}`;
        try {
            finalFile = new File([rawFile], uniqueName, { type: rawFile.type || 'image/png' });
        } catch {
            finalFile = rawFile;
        }
    }
    return finalFile;
}

function appendValidatedMaintFiles(targetArray, fileList, source = 'select') {
    const incoming = Array.from(fileList || []);
    if (!incoming.length) return false;

    let rejectedCount = 0;
    incoming.forEach((rawFile, idx) => {
        if (!isAllowedMaintFile(rawFile)) {
            rejectedCount++;
            return;
        }
        const finalFile = normalizeMaintFile(rawFile, source, idx);
        const exists = targetArray.some(cur => cur.name === finalFile.name && cur.size === finalFile.size);
        if (!exists) {
            targetArray.push(finalFile);
        }
    });

    if (rejectedCount > 0) {
        alert('Apenas imagens e arquivos PDF são aceitos como anexo.');
    }
    return true;
}

function formatMaintFileSize(bytes) {
    const num = Number(bytes);
    if (!Number.isFinite(num) || num <= 0) return '';
    const sizeKb = Math.round(num / 1024);
    return sizeKb > 1024 ? (sizeKb / 1024).toFixed(1) + ' MB' : sizeKb + ' KB';
}

window.addMaintLogFiles = function(fileList, source = 'select') {
    if (!appendValidatedMaintFiles(selectedMaintFiles, fileList, source)) return;
    renderSelectedMaintFiles();
};

function bindMaintDropZone(cardEl, cardSelector, modalEl, canAcceptFn, onFilesDropped) {
    const hasFilePayload = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');

    if (cardEl && cardEl.dataset.dndBound !== '1') {
        cardEl.dataset.dndBound = '1';
        let dragDepth = 0;

        cardEl.addEventListener('dragenter', (e) => {
            if (!hasFilePayload(e) || !canAcceptFn()) return;
            e.preventDefault();
            e.stopPropagation();
            dragDepth++;
            cardEl.classList.add('maint-drag-active');
        });

        cardEl.addEventListener('dragover', (e) => {
            if (!hasFilePayload(e) || !canAcceptFn()) return;
            e.preventDefault();
            e.stopPropagation();
            if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
            cardEl.classList.add('maint-drag-active');
        });

        cardEl.addEventListener('dragleave', (e) => {
            if (!hasFilePayload(e)) return;
            e.preventDefault();
            e.stopPropagation();
            dragDepth = Math.max(0, dragDepth - 1);
            if (dragDepth === 0) {
                cardEl.classList.remove('maint-drag-active');
            }
        });

        cardEl.addEventListener('drop', (e) => {
            if (!hasFilePayload(e) || !canAcceptFn()) return;
            e.preventDefault();
            e.stopPropagation();
            dragDepth = 0;
            cardEl.classList.remove('maint-drag-active');
            if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                onFilesDropped(e.dataTransfer.files);
            }
        });
    }

    if (modalEl && modalEl.dataset.dndModalBound !== '1') {
        modalEl.dataset.dndModalBound = '1';
        modalEl.addEventListener('dragover', (e) => {
            if (!hasFilePayload(e)) return;
            e.preventDefault();
            if (e.dataTransfer && !e.target.closest(cardSelector)) {
                e.dataTransfer.dropEffect = 'none';
            }
        });
        modalEl.addEventListener('drop', (e) => {
            if (!hasFilePayload(e)) return;
            if (!e.target.closest(cardSelector)) {
                e.preventDefault();
            }
        });
    }
}

window.initEditMaintLogDragAndDrop = function() {
    const editCard = document.getElementById('editMaintLogCard');
    const editModal = document.getElementById('editMaintLogModal');
    bindMaintDropZone(
        editCard,
        '#editMaintLogCard',
        editModal,
        () => !!(editModal && editModal.style.display === 'flex'),
        (files) => window.addEditMaintLogFiles(files, 'drop')
    );
};

window.initMaintLogDragAndDrop = function() {
    const newLogCard = document.getElementById('maintNewLogCard');
    const maintModal = document.getElementById('maintenanceModal');
    const canAddInModal = () => {
        const grid = document.getElementById('maintNewLogGrid');
        return !grid || grid.style.display !== 'none';
    };

    bindMaintDropZone(
        newLogCard,
        '#maintNewLogCard',
        maintModal,
        canAddInModal,
        (files) => window.addMaintLogFiles(files, 'drop')
    );

    window.initEditMaintLogDragAndDrop();

    if (!window._maintPasteBound) {
        window._maintPasteBound = true;
        document.addEventListener('paste', (e) => {
            const items = Array.from(e.clipboardData?.items || []);
            const pastedFiles = items
                .filter(it => it.kind === 'file')
                .map(it => it.getAsFile())
                .filter(Boolean);

            if (pastedFiles.length === 0) return;

            const editModal = document.getElementById('editMaintLogModal');
            if (editModal && editModal.style.display === 'flex') {
                e.preventDefault();
                window.addEditMaintLogFiles(pastedFiles, 'paste');
                return;
            }

            const modal = document.getElementById('maintenanceModal');
            if (!modal || modal.style.display !== 'flex') return;
            if (!canAddInModal()) return;

            e.preventDefault();
            window.addMaintLogFiles(pastedFiles, 'paste');
        });
    }
};

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', window.initMaintLogDragAndDrop);
} else {
    window.initMaintLogDragAndDrop();
}

window.filterMaintLogs = function(query) {
    currentMaintLogSearchQuery = (query || '').trim().toLowerCase();
    const clearBtn = document.getElementById('maintLogClearSearch');
    if (clearBtn) {
        clearBtn.style.display = currentMaintLogSearchQuery ? 'block' : 'none';
    }
    renderMaintLogs();
};

window.clearMaintLogSearch = function() {
    const input = document.getElementById('maintLogSearchInput');
    if (input) input.value = '';
    currentMaintLogSearchQuery = '';
    const clearBtn = document.getElementById('maintLogClearSearch');
    if (clearBtn) clearBtn.style.display = 'none';
    renderMaintLogs();
};

function getRelativeTimeString(dateStr) {
    if (!dateStr) return '';
    try {
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const parts = dateStr.split('-');
        let targetDate;
        if (parts.length === 3) {
            targetDate = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
        } else {
            targetDate = new Date(dateStr);
            targetDate.setHours(0, 0, 0, 0);
        }

        const diffTime = today - targetDate;
        const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24));

        if (diffDays === 0) return 'Hoje';
        if (diffDays === 1) return 'Ontem';
        if (diffDays > 1 && diffDays < 30) return `Há ${diffDays} dias`;
        if (diffDays >= 30 && diffDays < 365) {
            const months = Math.floor(diffDays / 30);
            return `Há ${months} ${months === 1 ? 'mês' : 'meses'}`;
        }
        if (diffDays >= 365) {
            const years = Math.floor(diffDays / 365);
            return `Há ${years} ${years === 1 ? 'ano' : 'anos'}`;
        }
        return '';
    } catch {
        return '';
    }
}

window.handleMaintLogFilesSelected = function(event) {
    window.addMaintLogFiles(event?.target?.files, 'select');
    if (event?.target) event.target.value = '';
};

window.removeSelectedMaintFile = function(index) {
    selectedMaintFiles.splice(index, 1);
    renderSelectedMaintFiles();
};

function renderSelectedMaintFiles() {
    const container = document.getElementById('maintSelectedFilesContainer');
    if (!container) return;

    if (selectedMaintPreviewUrls.length > 0) {
        selectedMaintPreviewUrls.forEach(url => {
            try { URL.revokeObjectURL(url); } catch {}
        });
        selectedMaintPreviewUrls = [];
    }

    if (selectedMaintFiles.length === 0) {
        container.style.display = 'none';
        container.innerHTML = '';
        return;
    }

    container.style.display = 'flex';
    container.innerHTML = selectedMaintFiles.map((file, idx) => {
        const isPdf = file.name.toLowerCase().endsWith('.pdf') || file.type === 'application/pdf';
        const sizeKb = (file.size / 1024).toFixed(0);
        const sizeStr = sizeKb > 1024 ? (sizeKb / 1024).toFixed(1) + ' MB' : sizeKb + ' KB';
        const safeTitle = String(file.name || '').replace(/"/g, '&quot;').replace(/</g, '&lt;');
        const escapedJsName = String(file.name || '').replace(/'/g, "\\'").replace(/"/g, '&quot;');

        let mediaHtml = '';
        if (isPdf) {
            mediaHtml = `<div class="maint-file-preview-pdf-icon" title="Arquivo PDF"><i data-lucide="file-text" style="width: 18px; height: 18px;"></i></div>`;
        } else {
            const previewUrl = URL.createObjectURL(file);
            selectedMaintPreviewUrls.push(previewUrl);
            mediaHtml = `<img class="maint-file-preview-thumb" src="${previewUrl}" alt="${safeTitle}" title="Clique para ampliar" onclick="openMaintLightbox('${previewUrl}', '${escapedJsName}', 'image')">`;
        }

        return `
            <div class="maint-file-preview-item" title="${safeTitle}">
                ${mediaHtml}
                <div class="maint-file-preview-meta">
                    <span class="maint-file-preview-name">${safeTitle}</span>
                    <span class="maint-file-preview-size">${sizeStr}</span>
                </div>
                <button type="button" class="maint-file-preview-remove" onclick="removeSelectedMaintFile(${idx})" title="Remover anexo">&times;</button>
            </div>
        `;
    }).join('');

    if (window.lucide) lucide.createIcons();
}

window.openMaintLightbox = function(url, nome = 'Visualização do Anexo', type = 'image') {
    const modal = document.getElementById('maintImageLightbox');
    const img = document.getElementById('maintLightboxImg');
    const pdf = document.getElementById('maintLightboxPdf');
    const titleEl = document.getElementById('maintViewerTitle');
    const iconEl = document.getElementById('maintViewerIcon');
    const dlBtn = document.getElementById('maintViewerDownloadBtn');
    const extBtn = document.getElementById('maintViewerExternalBtn');
    if (!modal) return;

    if (titleEl) titleEl.textContent = nome || 'Visualização do Anexo';
    if (dlBtn) {
        dlBtn.href = url;
        dlBtn.download = nome || (type === 'image' ? 'imagem.png' : 'documento.pdf');
    }
    if (extBtn) extBtn.href = url;

    const isPdf = type === 'pdf' || /\.pdf$/i.test(url);
    if (isPdf) {
        if (img) { img.style.display = 'none'; img.src = ''; }
        if (pdf) { pdf.style.display = 'block'; pdf.src = url; }
        if (iconEl) iconEl.innerHTML = '<i data-lucide="file-text" style="width: 17px; height: 17px; color: #ef4444;"></i>';
    } else {
        if (pdf) { pdf.style.display = 'none'; pdf.src = ''; }
        if (img) { img.style.display = 'block'; img.src = url; }
        if (iconEl) iconEl.innerHTML = '<i data-lucide="image" style="width: 17px; height: 17px; color: #2d9e6b;"></i>';
    }

    if (window.lucide) lucide.createIcons();
    modal.style.display = 'flex';
};

window.closeMaintLightbox = function() {
    const modal = document.getElementById('maintImageLightbox');
    const img = document.getElementById('maintLightboxImg');
    const pdf = document.getElementById('maintLightboxPdf');
    if (modal) modal.style.display = 'none';
    if (img) { img.src = ''; img.style.display = 'none'; }
    if (pdf) { pdf.src = ''; pdf.style.display = 'none'; }
};

// Fechar viewer com a tecla Escape
if (!window._maintLightboxEscListener) {
    window._maintLightboxEscListener = true;
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            const prazoModal = document.getElementById('maintPrazoDecisionModal');
            if (prazoModal && prazoModal.style.display === 'flex') {
                closeMaintPrazoDecisionModal();
                return;
            }
            const modal = document.getElementById('maintImageLightbox');
            if (modal && modal.style.display === 'flex') {
                closeMaintLightbox();
            }
        }
    });
}

let pendingMaintDiscardAction = null;

function inspectMaintDraftState({ desc = '', prazo = '', semPrazo = true, filesCount = 0 } = {}) {
    const trimmedDesc = String(desc || '').trim();
    const hasDesc = trimmedDesc.length > 0;
    const count = Math.max(0, Number(filesCount) || 0);
    const trimmedPrazo = String(prazo || '').trim();
    const hasPrazo = !semPrazo && trimmedPrazo.length > 0;
    const hasDraft = hasDesc || count > 0 || hasPrazo;

    const summaryItems = [];
    if (hasDesc) {
        const snippet = trimmedDesc.length > 80 ? `${trimmedDesc.slice(0, 77)}...` : trimmedDesc;
        summaryItems.push(`Descrição: "${snippet}"`);
    }
    if (hasPrazo) {
        const pts = trimmedPrazo.slice(0, 10).split('-');
        const dateBr = pts.length === 3 ? `${pts[2]}/${pts[1]}/${pts[0]}` : trimmedPrazo;
        summaryItems.push(`Prazo definido: ${dateBr}`);
    }
    if (count > 0) {
        summaryItems.push(`${count} anexo(s) selecionado(s)`);
    }

    return {
        hasDraft,
        hasDesc,
        hasPrazo,
        filesCount: count,
        summaryItems
    };
}

function hasPendingMaintNewLogDraft() {
    const modal = document.getElementById('maintenanceModal');
    if (!modal || modal.style.display !== 'flex') {
        return inspectMaintDraftState({});
    }
    const newLogGrid = document.getElementById('maintNewLogGrid');
    if (newLogGrid && newLogGrid.style.display === 'none') {
        return inspectMaintDraftState({});
    }

    const desc = document.getElementById('newLogDesc')?.value || '';
    const prazo = document.getElementById('newLogPrazo')?.value || '';
    const semPrazoEl = document.getElementById('newLogSemPrazo');
    const semPrazo = semPrazoEl ? !!semPrazoEl.checked : true;
    const filesCount = Array.isArray(selectedMaintFiles) ? selectedMaintFiles.length : 0;

    return inspectMaintDraftState({ desc, prazo, semPrazo, filesCount });
}

function resetMaintNewLogDraftFields() {
    const descEl = document.getElementById('newLogDesc');
    if (descEl) {
        descEl.value = '';
        descEl.style.height = 'auto';
    }
    const prazoEl = document.getElementById('newLogPrazo');
    if (prazoEl) prazoEl.value = '';
    const semPrazoEl = document.getElementById('newLogSemPrazo');
    if (semPrazoEl) semPrazoEl.checked = true;
    selectedMaintFiles = [];
    renderSelectedMaintFiles();
}

function openMaintDiscardConfirmModal(mode = 'close') {
    const modal = document.getElementById('maintDiscardConfirmModal');
    const info = hasPendingMaintNewLogDraft();
    if (!modal || !info.hasDraft) return false;

    pendingMaintDiscardAction = mode;

    const titleEl = document.getElementById('maintDiscardTitle');
    const msgEl = document.getElementById('maintDiscardMsg');
    const summaryEl = document.getElementById('maintDiscardSummary');
    const addSaveBtn = document.getElementById('btnMaintDiscardAddAndSave');
    const confirmBtn = document.getElementById('btnMaintDiscardConfirm');

    const isSaveHeader = mode === 'save_header';
    const hasAddPerm = window.canDo ? window.canDo('frota_alocacoes', 'add') : true;
    const isAdmin = window.currentUserRole === 'admin';

    if (titleEl) {
        titleEl.textContent = isSaveHeader
            ? 'Situação preenchida ainda não adicionada'
            : 'Descartar situação preenchida?';
    }
    if (msgEl) {
        msgEl.textContent = isSaveHeader
            ? 'Você preencheu informações em "Novo Registro de Situação", mas clicou em "Salvar Cabeçalho" antes de clicar em "+ Adicionar Situação". O que deseja fazer?'
            : 'Você preencheu informações em "Novo Registro de Situação" e ainda não clicou em "+ Adicionar Situação". Se sair agora, esses dados serão perdidos.';
    }
    if (summaryEl) {
        summaryEl.innerHTML = info.summaryItems
            .map(item => `<div>• ${escapeMaintHtml(item)}</div>`)
            .join('');
    }
    if (addSaveBtn) {
        addSaveBtn.style.display = (isSaveHeader && (hasAddPerm || isAdmin)) ? 'inline-flex' : 'none';
    }
    if (confirmBtn) {
        confirmBtn.textContent = isSaveHeader
            ? 'Descartar situação e salvar só o cabeçalho'
            : 'Descartar e fechar';
    }

    modal.style.display = 'flex';
    if (window.lucide) lucide.createIcons();
    return true;
}

window.closeMaintDiscardConfirmModal = function(shouldFocusDesc = true) {
    const modal = document.getElementById('maintDiscardConfirmModal');
    if (modal) modal.style.display = 'none';
    pendingMaintDiscardAction = null;
    if (shouldFocusDesc) {
        setTimeout(() => {
            const descEl = document.getElementById('newLogDesc');
            if (descEl && document.getElementById('maintenanceModal')?.style.display === 'flex') {
                descEl.focus();
            }
        }, 40);
    }
};

window.confirmMaintDiscardAndProceed = async function() {
    const mode = pendingMaintDiscardAction || 'close';
    window.closeMaintDiscardConfirmModal(false);
    resetMaintNewLogDraftFields();

    if (mode === 'save_header') {
        await executeMaintenanceHeaderSave();
    } else {
        closeMaintenanceModal(true);
    }
};

window.confirmMaintAddLogAndSaveHeader = async function() {
    window.closeMaintDiscardConfirmModal(false);
    const result = await addMaintLog({ afterSaveHeader: true });
    if (result === true) {
        await executeMaintenanceHeaderSave();
    } else if (result !== 'pending_prazo') {
        const descEl = document.getElementById('newLogDesc');
        if (descEl) descEl.focus();
    }
};

function closeMaintenanceModal(force = false) {
    if (!force && hasPendingMaintNewLogDraft().hasDraft) {
        openMaintDiscardConfirmModal('close');
        return false;
    }
    const discardModal = document.getElementById('maintDiscardConfirmModal');
    if (discardModal) discardModal.style.display = 'none';
    pendingMaintDiscardAction = null;

    const prazoModal = document.getElementById('maintPrazoDecisionModal');
    if (prazoModal) prazoModal.style.display = 'none';
    pendingMaintPrazoDecision = null;

    document.getElementById('maintPendingStatus').value = '';
    document.getElementById('maintenanceModal').style.display = 'none';
    resetMaintNewLogDraftFields();
    renderAll();
    return true;
}

function escapeMaintHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function isMissingMaintLogColError(err) {
    const msg = String(err?.message || err?.details || err?.hint || '').toLowerCase();
    const code = String(err?.code || '').toUpperCase();
    return code === '42703' || code === 'PGRST204' ||
        msg.includes('oficina') || msg.includes('motivo_entrada') || msg.includes('prazo') ||
        msg.includes('tipo_seguro') || msg.includes('created_at') ||
        msg.includes('whatsapp_enviado') || msg.includes('whatsapp_envios') ||
        msg.includes('foto_url') || msg.includes('foto_path') ||
        (msg.includes('column') && msg.includes('does not exist'));
}

function parseLocalIsoDate(dateStr) {
    if (!dateStr) return null;
    const match = String(dateStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) return null;
    const year = parseInt(match[1], 10);
    const month = parseInt(match[2], 10) - 1;
    const day = parseInt(match[3], 10);
    const d = new Date(year, month, day);
    return isNaN(d.getTime()) ? null : d;
}

function getMaintPrazoInfo(prazoStr) {
    const prazoDate = parseLocalIsoDate(prazoStr);
    if (!prazoDate) return null;
    const WEEKDAYS_SHORT = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
    const weekday = WEEKDAYS_SHORT[prazoDate.getDay()];
    const now = new Date();
    const todayLocal = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const diffDays = Math.round((prazoDate.getTime() - todayLocal.getTime()) / 86400000);
    const dateLabel = formatDate(prazoStr);
    const dateWithWeekday = `${dateLabel} (${weekday})`;

    if (diffDays < 0) {
        const daysPast = Math.abs(diffDays);
        return {
            status: 'expired',
            diffDays,
            weekday,
            className: 'maint-prazo-expired',
            icon: 'alert-triangle',
            label: `Vencido há ${daysPast}d · ${dateWithWeekday}`,
            shortLabel: `Vencido · ${dateWithWeekday}`,
            title: `Prazo vencido há ${daysPast} ${daysPast === 1 ? 'dia' : 'dias'} (${dateWithWeekday})`
        };
    }
    if (diffDays === 0) {
        return {
            status: 'today',
            diffDays: 0,
            weekday,
            className: 'maint-prazo-today',
            icon: 'clock',
            label: `Vence hoje · ${dateWithWeekday}`,
            shortLabel: `Hoje · ${dateWithWeekday}`,
            title: `Prazo vence hoje (${dateWithWeekday})`
        };
    }
    return {
        status: 'ok',
        diffDays,
        weekday,
        className: 'maint-prazo-ok',
        icon: 'calendar-clock',
        label: `Prazo: ${dateWithWeekday}`,
        shortLabel: `Prazo: ${dateWithWeekday}`,
        title: `No prazo — ${diffDays === 1 ? 'falta 1 dia' : `faltam ${diffDays} dias`} (${dateWithWeekday})`
    };
}

function renderMaintPrazoTag(prazoStr, compact = false) {
    const info = getMaintPrazoInfo(prazoStr);
    if (!info) return '';
    return `<span class="maint-prazo-tag ${info.className}" title="${escapeMaintHtml(info.title)}"><i data-lucide="${info.icon}" style="width: 11px; height: 11px; flex-shrink: 0;"></i> ${compact ? info.shortLabel : info.label}</span>`;
}

function getLatestMaintLogForVehicle(vehicle) {
    const logs = vehicle?.veiculo_situacoes_log;
    if (!Array.isArray(logs) || logs.length === 0) return null;
    return sortMaintLogsDesc(logs)[0] || null;
}

let maintLogsLoadedVehicleId = null;
let pendingMaintPrazoDecision = null;

function getPreviousMaintPrazoFromLogs(logs) {
    const sorted = sortMaintLogsDesc(logs || []);
    const raw = sorted[0]?.prazo;
    return raw ? String(raw).trim().slice(0, 10) : null;
}

function getCurrentVehicleMaintPrazo(vehicleId) {
    if (!vehicleId) return null;
    if (maintLogsLoadedVehicleId === vehicleId) {
        return getPreviousMaintPrazoFromLogs(maintLogs);
    }
    const v = (vehicles || []).find(item => item.id === vehicleId);
    return getPreviousMaintPrazoFromLogs(v?.veiculo_situacoes_log || []);
}

function shouldPromptPreviousMaintPrazo({ formPrazoVal = null, prevPrazo = null, prazoResolved = false } = {}) {
    return !prazoResolved && !formPrazoVal && Boolean(prevPrazo);
}

function renderMaintCurrentPrazoHint(vehicleId) {
    const hintEl = document.getElementById('maintCurrentPrazoHint');
    if (!hintEl) return;
    const prevPrazo = getCurrentVehicleMaintPrazo(vehicleId);
    if (!prevPrazo) {
        hintEl.style.display = 'none';
        hintEl.innerHTML = '';
        return;
    }
    const safePrazo = escapeMaintHtml(prevPrazo);
    hintEl.innerHTML = `
        <div class="maint-current-prazo-hint-inner">
            <span class="maint-current-prazo-hint-label">Prazo vigente:</span>
            ${renderMaintPrazoTag(prevPrazo, true)}
            <button type="button" class="maint-current-prazo-use-btn" onclick="applyPreviousMaintPrazo('${safePrazo}')" title="Preencher este prazo no novo registro">Usar</button>
        </div>
    `;
    hintEl.style.display = 'block';
    if (window.lucide) lucide.createIcons();
}

window.applyPreviousMaintPrazo = function(prazoIso) {
    const dateInp = document.getElementById('newLogPrazo');
    const chk = document.getElementById('newLogSemPrazo');
    if (!dateInp || !prazoIso) return;
    dateInp.value = String(prazoIso).trim().slice(0, 10);
    if (chk) chk.checked = false;
    dateInp.focus();
};

function openMaintPrazoDecisionModal(prevPrazo, afterSaveHeader = false) {
    const modal = document.getElementById('maintPrazoDecisionModal');
    if (!modal || !prevPrazo) return false;
    pendingMaintPrazoDecision = { prevPrazo, afterSaveHeader: Boolean(afterSaveHeader) };

    const curBox = document.getElementById('maintPrazoDecisionCurrentBox');
    if (curBox) {
        curBox.innerHTML = renderMaintPrazoTag(prevPrazo, false);
    }
    const keepBtn = document.getElementById('btnMaintPrazoKeep');
    if (keepBtn) {
        keepBtn.textContent = `Manter prazo (${formatDate(prevPrazo)})`;
    }
    const newDateEl = document.getElementById('maintPrazoDecisionNewDate');
    if (newDateEl) newDateEl.value = '';
    const errEl = document.getElementById('maintPrazoDecisionError');
    if (errEl) {
        errEl.textContent = '';
        errEl.style.display = 'none';
    }

    modal.style.display = 'flex';
    if (window.lucide) lucide.createIcons();
    return true;
}

window.clearMaintPrazoDecisionError = function() {
    const errEl = document.getElementById('maintPrazoDecisionError');
    if (errEl) {
        errEl.textContent = '';
        errEl.style.display = 'none';
    }
};

window.closeMaintPrazoDecisionModal = function(shouldFocusForm = true) {
    const modal = document.getElementById('maintPrazoDecisionModal');
    if (modal) modal.style.display = 'none';
    pendingMaintPrazoDecision = null;
    if (shouldFocusForm) {
        setTimeout(() => {
            const descEl = document.getElementById('newLogDesc');
            if (descEl && document.getElementById('maintenanceModal')?.style.display === 'flex') {
                descEl.focus();
            }
        }, 40);
    }
};

window.confirmMaintPrazoDecision = async function(choice) {
    const state = pendingMaintPrazoDecision;
    if (!state) return;

    let resolvedPrazo = null;
    if (choice === 'keep') {
        resolvedPrazo = state.prevPrazo;
    } else if (choice === 'none') {
        resolvedPrazo = null;
    } else if (choice === 'custom') {
        const newDateEl = document.getElementById('maintPrazoDecisionNewDate');
        const customVal = (newDateEl?.value || '').trim();
        if (!customVal) {
            const errEl = document.getElementById('maintPrazoDecisionError');
            if (errEl) {
                errEl.textContent = 'Informe a nova data do prazo antes de salvar.';
                errEl.style.display = 'block';
            }
            if (newDateEl) newDateEl.focus();
            return;
        }
        resolvedPrazo = customVal;
    } else {
        return;
    }

    window.closeMaintPrazoDecisionModal(false);
    const added = await addMaintLog({ prazoResolved: true, resolvedPrazo });
    if (added && state.afterSaveHeader) {
        await executeMaintenanceHeaderSave();
    }
};

window.handleMaintPrazoToggle = function(prefix) {
    const isEdit = prefix === 'edit';
    const chk = document.getElementById(isEdit ? 'editMaintLogSemPrazo' : 'newLogSemPrazo');
    const dateInp = document.getElementById(isEdit ? 'editMaintLogPrazo' : 'newLogPrazo');
    if (chk && chk.checked && dateInp) {
        dateInp.value = '';
    }
};

window.handleMaintPrazoDateInput = function(prefix) {
    const isEdit = prefix === 'edit';
    const chk = document.getElementById(isEdit ? 'editMaintLogSemPrazo' : 'newLogSemPrazo');
    const dateInp = document.getElementById(isEdit ? 'editMaintLogPrazo' : 'newLogPrazo');
    if (chk && dateInp) {
        chk.checked = !dateInp.value;
    }
};

function formatTipoSeguroLabel(val) {
    const up = String(val || '').trim().toUpperCase();
    if (!up) return '-';
    if (up === 'SEGURO COMPLETO') return 'Seguro Completo';
    if (up === 'TERCEIROS (RCFV)' || up === 'TERCEIROS' || up === 'RCFV') return 'Terceiros (RCFV)';
    return String(val).trim();
}

function renderTipoSeguroBadge(val) {
    const up = String(val || '').trim().toUpperCase();
    if (!up) return '-';
    if (up === 'SEGURO COMPLETO') {
        return '<span style="display:inline-flex; align-items:center; gap:4px; padding:2px 8px; border-radius:6px; font-size:0.74rem; font-weight:700; background:rgba(16,185,129,0.12); color:#15803d; border:1px solid rgba(16,185,129,0.28);">Seguro Completo</span>';
    }
    if (up === 'TERCEIROS (RCFV)' || up === 'TERCEIROS' || up === 'RCFV') {
        return '<span style="display:inline-flex; align-items:center; gap:4px; padding:2px 8px; border-radius:6px; font-size:0.74rem; font-weight:700; background:rgba(59,130,246,0.12); color:#1d4ed8; border:1px solid rgba(59,130,246,0.28);">Terceiros (RCFV)</span>';
    }
    return escapeMaintHtml(String(val).trim());
}

function sortMaintLogsDesc(list) {
    return [...(list || [])].sort((a, b) => {
        const da = a?.data || '';
        const db = b?.data || '';
        if (da !== db) return db.localeCompare(da);
        const ca = a?.created_at ? new Date(a.created_at).getTime() : 0;
        const cb = b?.created_at ? new Date(b.created_at).getTime() : 0;
        if (ca !== cb) return cb - ca;
        return String(b?.id || '').localeCompare(String(a?.id || ''));
    });
}

function formatMaintLogTimestamp(log) {
    const raw = log?.created_at;
    if (!raw) return null;
    const d = new Date(raw);
    if (isNaN(d.getTime())) return null;

    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const timeStr = `${hh}:${mm}`;

    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const createdDateIso = `${y}-${m}-${day}`;
    const createdDateBr = `${day}/${m}/${y}`;

    const logDataIso = log?.data ? String(log.data).trim().slice(0, 10) : '';
    const sameDay = !logDataIso || createdDateIso === logDataIso;
    const fullBr = `${createdDateBr} às ${timeStr}`;

    return {
        timeStr,
        createdDateIso,
        createdDateBr,
        sameDay,
        fullBr,
        footerLabel: sameDay ? `às ${timeStr}` : `em ${fullBr}`
    };
}

function formatMaintWhatsappBadge(log) {
    const rawTs = log?.whatsapp_enviado_em;
    const count = parseInt(log?.whatsapp_envios_count, 10) || (rawTs ? 1 : 0);
    if (!rawTs && count <= 0) return null;

    let shortDate = '';
    let fullBr = '';
    if (rawTs) {
        const d = new Date(rawTs);
        if (!isNaN(d.getTime())) {
            const dd = String(d.getDate()).padStart(2, '0');
            const mm = String(d.getMonth() + 1).padStart(2, '0');
            const yyyy = d.getFullYear();
            const hh = String(d.getHours()).padStart(2, '0');
            const min = String(d.getMinutes()).padStart(2, '0');
            shortDate = `${dd}/${mm} ${hh}:${min}`;
            fullBr = `${dd}/${mm}/${yyyy} às ${hh}:${min}`;
        }
    }
    const senderShort = log?.whatsapp_enviado_por ? String(log.whatsapp_enviado_por).split('@')[0] : '';
    const countSuffix = count > 1 ? ` (${count}x)` : '';
    const shortLabel = shortDate ? `WhatsApp · ${shortDate}${countSuffix}` : `Enviado via WhatsApp${countSuffix}`;
    const titleParts = ['Enviado via WhatsApp'];
    if (fullBr) titleParts.push(`em ${fullBr}`);
    if (senderShort) titleParts.push(`por ${senderShort}`);
    if (count > 1) titleParts.push(`(${count} envio(s))`);

    return { shortLabel, title: titleParts.join(' '), count };
}

async function markMaintLogsAsWhatsappSent(logIds) {
    const ids = [...new Set((logIds || []).filter(Boolean))];
    if (!client || ids.length === 0) return;

    const nowIso = new Date().toISOString();
    const userEmail = window.currentUser?.email || localStorage.getItem('user_email') || 'sistema';

    for (const logId of ids) {
        const memLog = maintLogs.find(l => l.id === logId);
        let prevCount = parseInt(memLog?.whatsapp_envios_count, 10) || 0;
        if (!memLog) {
            try {
                const { data: cur } = await client
                    .from('veiculo_situacoes_log')
                    .select('whatsapp_envios_count')
                    .eq('id', logId)
                    .single();
                if (cur) prevCount = parseInt(cur.whatsapp_envios_count, 10) || 0;
            } catch {}
        }
        const nextCount = prevCount + 1;
        const { error } = await client
            .from('veiculo_situacoes_log')
            .update({
                whatsapp_enviado_em: nowIso,
                whatsapp_enviado_por: userEmail,
                whatsapp_envios_count: nextCount
            })
            .eq('id', logId);

        if (error) {
            if (isMissingMaintLogColError(error)) {
                console.warn('Execute sql/64_frota_whatsapp_e_ficha_condutor.sql para registrar envios do WhatsApp no histórico.');
                return;
            }
            console.warn('Aviso ao marcar log como enviado via WhatsApp:', error.message);
            continue;
        }

        if (memLog) {
            memLog.whatsapp_enviado_em = nowIso;
            memLog.whatsapp_enviado_por = userEmail;
            memLog.whatsapp_envios_count = nextCount;
        }
    }

    if (document.getElementById('maintenanceModal')?.style.display === 'flex') {
        renderMaintLogs();
    }
}

async function fetchMaintLogs(vehicleId) {
    const container = document.getElementById('maintLogHistory');
    if (!container) return;

    try {
        let res = await client
            .from('veiculo_situacoes_log')
            .select('id, data, descricao, usuario_email, anexos, oficina, motivo_entrada, prazo, created_at, whatsapp_enviado_em, whatsapp_enviado_por, whatsapp_envios_count')
            .eq('veiculo_id', vehicleId)
            .order('data', { ascending: false })
            .order('created_at', { ascending: false })
            .limit(50);

        if (res.error && isMissingMaintLogColError(res.error)) {
            console.warn('Colunas extras ainda não disponíveis no schema. Usando consulta base:', res.error.message);
            res = await client
                .from('veiculo_situacoes_log')
                .select('id, data, descricao, usuario_email, anexos, oficina, motivo_entrada, prazo, created_at')
                .eq('veiculo_id', vehicleId)
                .order('data', { ascending: false })
                .limit(50);
            if (res.error && isMissingMaintLogColError(res.error)) {
                res = await client
                    .from('veiculo_situacoes_log')
                    .select('id, data, descricao, usuario_email, anexos')
                    .eq('veiculo_id', vehicleId)
                    .order('data', { ascending: false })
                    .limit(50);
            }
        }

        if (res.error) throw res.error;

        maintLogs = sortMaintLogsDesc(res.data || []);
        maintLogsLoadedVehicleId = vehicleId;
        renderMaintLogs();
    } catch (err) {
        console.error('Erro ao buscar logs:', err);
        container.innerHTML = '<p style="color: var(--danger);">Erro ao carregar histórico.</p>';
    }
}

function renderMaintLogs() {
    const container = document.getElementById('maintLogHistory');
    const countBadge = document.getElementById('maintLogCountBadge');
    if (!container) return;

    // Atualiza contagem total no cabeçalho
    if (countBadge) {
        countBadge.innerText = `${maintLogs.length} ${maintLogs.length === 1 ? 'registro' : 'registros'}`;
    }

    renderMaintCurrentPrazoHint(document.getElementById('maintVehicleId')?.value);

    if (maintLogs.length === 0) {
        container.innerHTML = `
            <div style="text-align: center; color: var(--text-muted); padding: 2.2rem 1rem; font-size: 0.88rem; display: flex; flex-direction: column; align-items: center; gap: 0.5rem;">
                <i data-lucide="clock" style="width: 28px; height: 28px; opacity: 0.4;"></i>
                <span>Nenhuma ocorrência registrada para este veículo.</span>
            </div>
        `;
        if (window.lucide) lucide.createIcons();
        return;
    }

    // Filtro dinâmico por texto em tempo real
    let filteredLogs = [...maintLogs];
    if (currentMaintLogSearchQuery) {
        filteredLogs = filteredLogs.filter(l => {
            const desc = (l.descricao || '').toLowerCase();
            const date = (formatDate(l.data) || '').toLowerCase();
            const author = (l.usuario_email || '').toLowerCase();
            const oficina = (l.oficina || '').toLowerCase();
            const motivo = (l.motivo_entrada || '').toLowerCase();
            const prazoInfo = getMaintPrazoInfo(l.prazo);
            const prazoSearch = prazoInfo ? `${formatDate(l.prazo)} ${prazoInfo.label}`.toLowerCase() : '';
            const tsInfo = formatMaintLogTimestamp(l);
            const timeSearch = tsInfo ? `${tsInfo.timeStr} ${tsInfo.createdDateBr}`.toLowerCase() : '';
            const waBadgeSearch = formatMaintWhatsappBadge(l) ? 'whatsapp enviado compartilhado' : '';
            const atts = l.anexos && Array.isArray(l.anexos) ? l.anexos.map(a => (a.nome || '').toLowerCase()).join(' ') : '';
            return desc.includes(currentMaintLogSearchQuery) || 
                   date.includes(currentMaintLogSearchQuery) || 
                   author.includes(currentMaintLogSearchQuery) ||
                   oficina.includes(currentMaintLogSearchQuery) ||
                   motivo.includes(currentMaintLogSearchQuery) ||
                   prazoSearch.includes(currentMaintLogSearchQuery) ||
                   timeSearch.includes(currentMaintLogSearchQuery) ||
                   waBadgeSearch.includes(currentMaintLogSearchQuery) ||
                   atts.includes(currentMaintLogSearchQuery);
        });
    }

    if (filteredLogs.length === 0) {
        container.innerHTML = `
            <div style="text-align: center; color: var(--text-muted); padding: 2rem 1rem; font-size: 0.85rem; display: flex; flex-direction: column; align-items: center; gap: 0.4rem;">
                <i data-lucide="search-x" style="width: 26px; height: 26px; opacity: 0.5;"></i>
                <span>Nenhum registro encontrado para "<strong>${currentMaintLogSearchQuery}</strong>"</span>
            </div>
        `;
        if (window.lucide) lucide.createIcons();
        return;
    }

    // Check permissions
    const hasEdit = window.canDo ? window.canDo('frota_alocacoes', 'edit') : true;
    const hasDelete = window.canDo ? window.canDo('frota_alocacoes', 'delete') : true;
    const isAdmin = window.currentUserRole === 'admin';
    const currentUserEmail = window.currentUser?.email || '';

    // Garante ordem: mais recente primeiro (com desempate por created_at/id)
    const sortedLogs = sortMaintLogsDesc(filteredLogs);

    container.innerHTML = sortedLogs.map(log => {
        const isOwner = log.usuario_email && log.usuario_email.toLowerCase() === currentUserEmail.toLowerCase();
        const canEditLog = hasEdit && (!log.usuario_email || isOwner || isAdmin);
        const canDeleteLog = hasDelete && (!log.usuario_email || isOwner || isAdmin);

        const hasAttachments = log.anexos && Array.isArray(log.anexos) && log.anexos.length > 0;
        const relativeTime = getRelativeTimeString(log.data);
        const tsInfo = formatMaintLogTimestamp(log);

        // Badge indicativo de anexos no topo do card
        let attCountBadge = '';
        if (hasAttachments) {
            attCountBadge = `
                <span class="maint-timeline-att-badge" title="${log.anexos.length} anexo(s) neste registro">
                    <i data-lucide="paperclip" style="width: 11px; height: 11px;"></i> ${log.anexos.length} ${log.anexos.length === 1 ? 'anexo' : 'anexos'}
                </span>
            `;
        }

        // Miniaturas de fotos e PDFs em quadradinhos (64x64px)
        let attachmentsHtml = '';
        if (hasAttachments) {
            attachmentsHtml = `
                <div class="maint-log-attachments">
                    ${log.anexos.map(att => {
                        const isImg = (att.tipo && att.tipo.startsWith('image/')) || /\.(jpg|jpeg|png|webp|gif)$/i.test(att.nome || att.url);
                        const safeUrl = (att.url || '').replace(/'/g, "\\'");
                        const safeNome = (att.nome || (isImg ? 'Foto Anexa' : 'Documento PDF')).replace(/'/g, "\\'");
                        if (isImg) {
                            return `
                                <div class="maint-attach-thumb" onclick="openMaintLightbox('${safeUrl}', '${safeNome}', 'image')" title="${att.nome || 'Visualizar Foto'} (clique para expandir)">
                                    <img src="${att.url}" alt="${att.nome || 'Anexo'}" loading="lazy">
                                    <div class="maint-attach-thumb-overlay">
                                        <i data-lucide="maximize-2" style="width: 17px; height: 17px;"></i>
                                    </div>
                                </div>
                            `;
                        } else {
                            return `
                                <div class="maint-attach-pdf-thumb" onclick="openMaintLightbox('${safeUrl}', '${safeNome}', 'pdf')" title="${att.nome || 'Documento PDF'} (clique para visualizar)">
                                    <i data-lucide="file-text" style="width: 22px; height: 22px; color: #ef4444;"></i>
                                    <span>${att.nome || 'PDF'}</span>
                                    <div class="maint-attach-thumb-overlay">
                                        <i data-lucide="eye" style="width: 17px; height: 17px;"></i>
                                    </div>
                                </div>
                            `;
                        }
                    }).join('')}
                </div>
            `;
        }

        const authorName = escapeMaintHtml(log.usuario_email ? log.usuario_email.split('@')[0] : 'Sistema');
        const waBadge = formatMaintWhatsappBadge(log);
        const safeOficina = (log.oficina || '').trim();
        const safeMotivo = (log.motivo_entrada || '').trim();
        const prazoChipHtml = log.prazo ? renderMaintPrazoTag(log.prazo, false) : '';
        let metaChipsHtml = '';
        if (safeOficina || safeMotivo || prazoChipHtml) {
            metaChipsHtml = `<div class="maint-timeline-meta-chips">
                ${safeOficina ? `<span class="maint-meta-chip maint-meta-oficina" title="Oficina / Localização"><i data-lucide="map-pin" style="width: 11px; height: 11px; flex-shrink: 0;"></i> ${escapeMaintHtml(safeOficina)}</span>` : ''}
                ${safeMotivo ? `<span class="maint-meta-chip maint-meta-motivo" title="Motivo da Entrada"><i data-lucide="alert-circle" style="width: 11px; height: 11px; flex-shrink: 0;"></i> ${escapeMaintHtml(safeMotivo)}</span>` : ''}
                ${prazoChipHtml}
            </div>`;
        }

        return `
        <div class="maint-timeline-item">
            <!-- Marcador lateral da Linha do Tempo -->
            <div class="maint-timeline-marker">
                <div class="maint-timeline-node" title="Registro em ${formatDate(log.data)}${tsInfo ? ` • lançado ${tsInfo.footerLabel}` : ''}">
                    <i data-lucide="${hasAttachments ? 'paperclip' : 'wrench'}" style="width: 12px; height: 12px;"></i>
                </div>
                <div class="maint-timeline-line"></div>
            </div>

            <!-- Card de Conteúdo Clean -->
            <div class="maint-timeline-card">
                <div class="maint-timeline-card-header">
                    <div class="maint-timeline-date-wrap">
                        <span class="maint-timeline-date">
                            <i data-lucide="calendar" style="width: 13px; height: 13px;"></i> ${formatDate(log.data)}
                        </span>
                        ${tsInfo ? `<span class="maint-timeline-time" title="Registrado em ${tsInfo.fullBr}"><i data-lucide="clock" style="width: 11px; height: 11px;"></i> ${tsInfo.timeStr}</span>` : ''}
                        ${relativeTime ? `<span class="maint-timeline-relative">${relativeTime}</span>` : ''}
                        ${attCountBadge}
                    </div>
                    <div class="maint-timeline-actions">
                        <button type="button" class="btn-edit" onclick="sendMaintLogNotification('${log.id}', event)" title="${waBadge ? 'Reenviar no WhatsApp' : 'Compartilhar no WhatsApp'}" style="color: #25D366; border-color: rgba(37,211,102,0.3); background: rgba(37,211,102,0.08); width: 28px; height: 28px; padding: 0; display: inline-flex; align-items: center; justify-content: center; border-radius: 6px;">
                            <i data-lucide="send" style="width: 13px; height: 13px;"></i>
                        </button>
                        ${canEditLog ? `
                        <button type="button" class="btn-edit" onclick="editMaintLog('${log.id}')" title="Editar Situação" style="width: 28px; height: 28px; padding: 0; display: inline-flex; align-items: center; justify-content: center; border-radius: 6px;">
                            <i data-lucide="edit-2" style="width: 13px; height: 13px;"></i>
                        </button>` : ''}
                        ${canDeleteLog ? `
                        <button type="button" class="btn-edit btn-delete" onclick="deleteMaintLog('${log.id}')" title="Excluir Situação" style="width: 28px; height: 28px; padding: 0; display: inline-flex; align-items: center; justify-content: center; border-radius: 6px;">
                            <i data-lucide="trash-2" style="width: 13px; height: 13px;"></i>
                        </button>` : ''}
                    </div>
                </div>
                <div class="maint-timeline-body">
                    ${metaChipsHtml}
                    <p class="maint-timeline-text">${escapeMaintHtml(log.descricao)}</p>
                    ${attachmentsHtml}
                </div>
                <div class="maint-timeline-footer">
                    <span class="maint-timeline-author">
                        <i data-lucide="user" style="width: 11px; height: 11px; opacity: 0.7;"></i> Registrado por: <strong>${authorName}</strong>${tsInfo ? `<span class="maint-timeline-footer-time" title="Registrado em ${tsInfo.fullBr}">• ${tsInfo.footerLabel}</span>` : ''}
                    </span>
                    ${waBadge ? `<span class="maint-timeline-wa-badge" title="${escapeMaintHtml(waBadge.title)}"><i data-lucide="check-check" style="width: 12px; height: 12px;"></i> ${escapeMaintHtml(waBadge.shortLabel)}</span>` : ''}
                </div>
            </div>
        </div>
        `;
    }).join('');

    if (window.lucide) lucide.createIcons();
}

async function sendMaintLogNotification(logId, event) {
    const log = maintLogs.find(l => l.id === logId);
    if (!log) return;

    const vehicleId = document.getElementById('maintVehicleId').value;
    const v = vehicles.find(item => item.id === vehicleId);
    const placa = v ? v.placa : '?';

    const oficinaNome = (log.oficina || '').trim() || document.getElementById('maintOficinaSelect').value || 'Não informado';
    const motivo = (log.motivo_entrada || '').trim() || document.getElementById('maintMotivo').value || 'Não informado';

    let statusMsgText = '';
    if (v) {
        const ns = (v.status_alocacao || '').toUpperCase();
        if (['MANUTENCAO', 'GARAGEM', 'DISPONIVEL'].includes(ns)) {
            statusMsgText = ns;
        } else if (v.motorista_alocado) {
            statusMsgText = v.motorista_alocado.nome_completo;
        } else {
            statusMsgText = 'DISPONÍVEL';
        }
    }

    let anexosMsg = '';
    if (log.anexos && Array.isArray(log.anexos) && log.anexos.length > 0) {
        anexosMsg = `\n📎 *Anexos:* ${log.anexos.map(a => `${a.nome || 'Arquivo'} (${a.url})`).join('\n')}`;
    }

    const tsInfo = formatMaintLogTimestamp(log);
    const dataHoraWhatsApp = tsInfo
        ? (tsInfo.sameDay
            ? `${formatDate(log.data)} às ${tsInfo.timeStr}`
            : `${formatDate(log.data)} _(registrado em ${tsInfo.fullBr})_`)
        : formatDate(log.data);

    const msg = `🚗 *FROTALINK - ATUALIZAÇÃO DO VEÍCULO* 🚗\n\n*${placa}*\n\n📅 *Data:* ${dataHoraWhatsApp}\n📝 *Histórico:* ${log.descricao}${anexosMsg}\n\n🔧 *Status Atual:* ${statusMsgText.toUpperCase()}\n📍 *Local:* ${oficinaNome}\n⚠️ *Motivo:* ${motivo}\n\n----------------------------------------------`;

    const btn = event?.currentTarget;
    if (btn && btn.disabled) return;
    if (btn) btn.disabled = true;

    try {
        await sendWhatsAppNotification(msg);
        await markMaintLogsAsWhatsappSent([log.id]);
        alert('✅ Notificação enviada!');
    } catch (err) {
        console.error(err);
        alert('❌ Erro ao enviar notificação.');
    } finally {
        if (btn) btn.disabled = false;
    }
}

async function addMaintLog(options = {}) {
    const vehicleId = document.getElementById('maintVehicleId').value;
    const data = document.getElementById('newLogDate').value;
    const desc = (document.getElementById('newLogDesc').value || '').trim();

    if (!desc) {
        alert('Descreva a situação.');
        return false;
    }

    // Check permissions
    const hasAdd = window.canDo ? window.canDo('frota_alocacoes', 'add') : true;
    const isAdmin = window.currentUserRole === 'admin';
    if (!hasAdd && !isAdmin) {
        alert('Você não tem permissão para adicionar históricos.');
        return false;
    }

    const newSemPrazo = document.getElementById('newLogSemPrazo')?.checked;
    const formPrazoVal = newSemPrazo ? null : ((document.getElementById('newLogPrazo')?.value || '').trim() || null);
    const prevPrazo = getCurrentVehicleMaintPrazo(vehicleId);

    if (shouldPromptPreviousMaintPrazo({ formPrazoVal, prevPrazo, prazoResolved: Boolean(options?.prazoResolved) })) {
        openMaintPrazoDecisionModal(prevPrazo, Boolean(options?.afterSaveHeader));
        return 'pending_prazo';
    }

    const prazoVal = options?.prazoResolved ? (options.resolvedPrazo || null) : formPrazoVal;

    const btnAdd = document.getElementById('btnAddMaintLog');
    const origBtnHtml = btnAdd ? btnAdd.innerHTML : '';
    if (btnAdd) {
        btnAdd.disabled = true;
        btnAdd.style.opacity = '0.6';
    }

    try {
        const uploadedAnexos = [];

        // Upload de arquivos para o Supabase Storage se houver
        if (selectedMaintFiles && selectedMaintFiles.length > 0) {
            for (let i = 0; i < selectedMaintFiles.length; i++) {
                const file = selectedMaintFiles[i];
                if (btnAdd) {
                    btnAdd.innerHTML = `<i data-lucide="loader" class="spin"></i> Enviando ${i + 1}/${selectedMaintFiles.length}...`;
                    if (window.lucide) lucide.createIcons();
                }

                const cleanName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
                const storagePath = `${vehicleId}/${Date.now()}_${Math.random().toString(36).substring(2, 7)}_${cleanName}`;

                const { data: upData, error: upError } = await client.storage
                    .from('veiculo-historico')
                    .upload(storagePath, file, { cacheControl: '3600', upsert: false });

                if (upError) {
                    console.error('Erro no upload do anexo:', upError);
                    throw new Error(`Falha ao enviar arquivo "${file.name}": ` + upError.message);
                }

                const { data: pubData } = client.storage
                    .from('veiculo-historico')
                    .getPublicUrl(storagePath);

                uploadedAnexos.push({
                    url: pubData.publicUrl,
                    path: storagePath,
                    nome: file.name,
                    tipo: file.type || (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg'),
                    tamanho: file.size
                });
            }
        }

        const userEmail = window.currentUser?.email || '';
        const oficinaVal = (document.getElementById('maintOficinaSelect')?.value || '').trim();
        const motivoVal = (document.getElementById('maintMotivo')?.value || '').trim();

        const baseLogRow = {
            veiculo_id: vehicleId,
            data,
            descricao: desc,
            usuario_email: userEmail,
            anexos: uploadedAnexos
        };

        let usedFallbackNoMeta = false;
        let insertRes = await client
            .from('veiculo_situacoes_log')
            .insert([{
                ...baseLogRow,
                oficina: oficinaVal || null,
                motivo_entrada: motivoVal || null,
                prazo: prazoVal
            }])
            .select();

        if (insertRes.error && isMissingMaintLogColError(insertRes.error)) {
            usedFallbackNoMeta = true;
            console.warn('Salvando log sem oficina/motivo_entrada/prazo (execute sql/58_frota_prazo_e_tipo_seguro.sql):', insertRes.error.message);
            insertRes = await client
                .from('veiculo_situacoes_log')
                .insert([baseLogRow])
                .select();
        }

        if (insertRes.error) throw insertRes.error;
        const insertedLog = Array.isArray(insertRes.data) && insertRes.data[0] ? insertRes.data[0] : null;

        // Sincroniza Oficina e Motivo do cabeçalho do veículo automaticamente se informados/alterados
        const vCurrent = vehicles.find(item => item.id === vehicleId);
        const curOficina = (vCurrent?.manutencao_oficina_id || '').trim();
        const curMotivo = (vCurrent?.manutencao_motivo || '').trim();
        if (vCurrent && (oficinaVal !== curOficina || motivoVal !== curMotivo)) {
            try {
                const headerUpdate = {
                    manutencao_oficina_id: oficinaVal || null,
                    manutencao_motivo: motivoVal || null
                };
                const { error: headerErr } = await client
                    .from('veiculos')
                    .update(headerUpdate)
                    .eq('id', vehicleId);
                if (!headerErr) {
                    updateVehicleInMemory(vehicleId, headerUpdate);
                }
            } catch (syncErr) {
                console.warn('Aviso ao sincronizar cabeçalho do veículo:', syncErr);
            }
        }

        if (window.registrarLog) {
            const v = vehicles.find(item => item.id === vehicleId);
            const placa = v ? v.placa : vehicleId;
            const qtdAnexos = uploadedAnexos.length ? ` com ${uploadedAnexos.length} anexo(s)` : '';
            const metaInfo = [oficinaVal ? `Oficina: ${oficinaVal}` : '', motivoVal ? `Motivo: ${motivoVal}` : ''].filter(Boolean).join(' | ');
            const metaSuffix = metaInfo ? ` [${metaInfo}]` : '';
            window.registrarLog('frota', 'INCLUSÃO', `Adicionou registro no histórico de manutenção do veículo ${placa}${qtdAnexos}${metaSuffix}: "${desc}"`);
        }

        document.getElementById('newLogDesc').value = '';
        const newLogDescEl = document.getElementById('newLogDesc');
        if (newLogDescEl) newLogDescEl.style.height = 'auto';
        const newLogPrazoEl = document.getElementById('newLogPrazo');
        const newLogSemPrazoEl = document.getElementById('newLogSemPrazo');
        if (newLogPrazoEl) newLogPrazoEl.value = '';
        if (newLogSemPrazoEl) newLogSemPrazoEl.checked = true;

        selectedMaintFiles = [];
        renderSelectedMaintFiles();

        fetchMaintLogs(vehicleId);
        // Atualiza o log do veículo em memória para refletir no tooltip do dashboard
        const vMem = vehicles.find(item => item.id === vehicleId);
        if (vMem) {
            if (!vMem.veiculo_situacoes_log) vMem.veiculo_situacoes_log = [];
            vMem.veiculo_situacoes_log.unshift(insertedLog || {
                id: Date.now().toString(),
                data,
                descricao: desc,
                anexos: uploadedAnexos,
                oficina: oficinaVal || null,
                motivo_entrada: motivoVal || null,
                prazo: prazoVal,
                created_at: new Date().toISOString()
            });
            renderAll();
        }
        if (usedFallbackNoMeta) {
            alert('Situação salva! Aviso: execute sql/56_veiculo_situacoes_log_oficina_motivo.sql e sql/58_frota_prazo_e_tipo_seguro.sql no Supabase para gravar Oficina, Motivo e Prazo em cada registro.');
        }
        return true;
    } catch (err) {
        alert('Erro ao salvar log: ' + err.message);
        return false;
    } finally {
        if (btnAdd) {
            btnAdd.disabled = false;
            btnAdd.style.opacity = '1';
            btnAdd.innerHTML = origBtnHtml || '<i data-lucide="plus"></i> Adicionar Situação';
            if (window.lucide) lucide.createIcons();
        }
    }
}

async function deleteMaintLog(logId) {
    const log = maintLogs.find(l => l.id === logId);
    if (!log) return;

    // Check permissions & ownership
    const hasDelete = window.canDo ? window.canDo('frota_alocacoes', 'delete') : true;
    const isAdmin = window.currentUserRole === 'admin';
    const currentUserEmail = window.currentUser?.email || '';

    const isOwner = log.usuario_email && log.usuario_email.toLowerCase() === currentUserEmail.toLowerCase();

    if (!hasDelete || (!isOwner && !isAdmin && log.usuario_email)) {
        alert('Você não tem permissão para excluir este histórico.');
        return;
    }

    if (!confirm('Excluir este registro do histórico?')) return;
    try {
        // Se houver anexos no Storage, remove
        if (log.anexos && Array.isArray(log.anexos) && log.anexos.length > 0) {
            const paths = log.anexos.map(a => a.path).filter(p => p);
            if (paths.length > 0) {
                try {
                    await client.storage.from('veiculo-historico').remove(paths);
                } catch (stErr) {
                    console.warn('Erro ao remover arquivos do storage:', stErr);
                }
            }
        }

        const { error } = await client.from('veiculo_situacoes_log').delete().eq('id', logId);
        if (error) throw error;

        const vehicleId = document.getElementById('maintVehicleId').value;
        if (window.registrarLog && log) {
            const v = vehicles.find(item => item.id === vehicleId);
            const placa = v ? v.placa : vehicleId;
            window.registrarLog('frota', 'EXCLUSÃO', `Excluiu registro do histórico de manutenção do veículo ${placa}: "${log.descricao}"`);
        }

        fetchMaintLogs(vehicleId);
        // Remove o log do veículo em memória
        const vMem = vehicles.find(item => item.id === vehicleId);
        if (vMem && vMem.veiculo_situacoes_log) {
            vMem.veiculo_situacoes_log = vMem.veiculo_situacoes_log.filter(l => l.id !== logId);
            renderAll();
        }
    } catch (err) {
        alert('Erro ao excluir: ' + err.message);
    }
}

function revokeEditMaintPreviewUrls() {
    if (editMaintPreviewUrls.length > 0) {
        editMaintPreviewUrls.forEach(url => {
            try { URL.revokeObjectURL(url); } catch {}
        });
        editMaintPreviewUrls = [];
    }
}

window.addEditMaintLogFiles = function(fileList, source = 'select') {
    if (!appendValidatedMaintFiles(editMaintNewFiles, fileList, source)) return;
    renderEditMaintFiles();
};

window.handleEditMaintLogFilesSelected = function(event) {
    window.addEditMaintLogFiles(event?.target?.files, 'select');
    if (event?.target) event.target.value = '';
};

window.removeEditExistingAnexo = function(index) {
    const removed = editMaintExistingAnexos.splice(index, 1);
    if (removed && removed.length > 0) {
        editMaintRemovedAnexos.push(removed[0]);
    }
    renderEditMaintFiles();
};

window.removeEditNewFile = function(index) {
    editMaintNewFiles.splice(index, 1);
    renderEditMaintFiles();
};

function renderEditMaintFiles() {
    const container = document.getElementById('editMaintFilesContainer');
    const hintEl = document.getElementById('editMaintRemovedHint');
    revokeEditMaintPreviewUrls();

    if (container) {
        if (editMaintExistingAnexos.length === 0 && editMaintNewFiles.length === 0) {
            container.style.display = 'none';
            container.innerHTML = '';
        } else {
            container.style.display = 'flex';

            const existingHtml = editMaintExistingAnexos.map((att, idx) => {
                const rawName = att.nome || 'Anexo';
                const isPdf = (att.tipo && att.tipo.toLowerCase() === 'application/pdf') || /\.pdf$/i.test(rawName || att.url || '');
                const sizeStr = formatMaintFileSize(att.tamanho) || (isPdf ? 'PDF' : 'Imagem');
                const safeTitle = String(rawName).replace(/"/g, '&quot;').replace(/</g, '&lt;');
                const escapedJsName = String(rawName).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '&quot;');
                const escapedJsUrl = String(att.url || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");

                const mediaHtml = isPdf
                    ? `<div class="maint-file-preview-pdf-icon" style="cursor:pointer;" title="Clique para visualizar PDF" onclick="openMaintLightbox('${escapedJsUrl}', '${escapedJsName}', 'pdf')"><i data-lucide="file-text" style="width: 18px; height: 18px;"></i></div>`
                    : `<img class="maint-file-preview-thumb" src="${att.url}" alt="${safeTitle}" title="Clique para ampliar" onclick="openMaintLightbox('${escapedJsUrl}', '${escapedJsName}', 'image')">`;

                return `
                    <div class="maint-file-preview-item" title="${safeTitle}">
                        ${mediaHtml}
                        <div class="maint-file-preview-meta">
                            <span class="maint-file-preview-name">${safeTitle}</span>
                            <span class="maint-file-preview-size">${sizeStr}</span>
                        </div>
                        <button type="button" class="maint-file-preview-remove" onclick="removeEditExistingAnexo(${idx})" title="Remover anexo">&times;</button>
                    </div>
                `;
            }).join('');

            const newHtml = editMaintNewFiles.map((file, idx) => {
                const isPdf = file.name.toLowerCase().endsWith('.pdf') || file.type === 'application/pdf';
                const sizeStr = formatMaintFileSize(file.size);
                const safeTitle = String(file.name || '').replace(/"/g, '&quot;').replace(/</g, '&lt;');
                const escapedJsName = String(file.name || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '&quot;');
                const previewUrl = URL.createObjectURL(file);
                editMaintPreviewUrls.push(previewUrl);

                const mediaHtml = isPdf
                    ? `<div class="maint-file-preview-pdf-icon" style="cursor:pointer;" title="Clique para visualizar PDF" onclick="openMaintLightbox('${previewUrl}', '${escapedJsName}', 'pdf')"><i data-lucide="file-text" style="width: 18px; height: 18px;"></i></div>`
                    : `<img class="maint-file-preview-thumb" src="${previewUrl}" alt="${safeTitle}" title="Clique para ampliar" onclick="openMaintLightbox('${previewUrl}', '${escapedJsName}', 'image')">`;

                return `
                    <div class="maint-file-preview-item" title="${safeTitle}">
                        ${mediaHtml}
                        <div class="maint-file-preview-meta">
                            <span class="maint-file-preview-name">${safeTitle}</span>
                            <span class="maint-file-preview-size">${sizeStr}<span class="maint-file-badge-new">Novo</span></span>
                        </div>
                        <button type="button" class="maint-file-preview-remove" onclick="removeEditNewFile(${idx})" title="Remover anexo">&times;</button>
                    </div>
                `;
            }).join('');

            container.innerHTML = existingHtml + newHtml;
        }
    }

    if (hintEl) {
        const remCount = editMaintRemovedAnexos.length;
        if (remCount > 0) {
            hintEl.textContent = `${remCount} ${remCount === 1 ? 'anexo marcado' : 'anexos marcados'} para exclusão ao salvar (clique em Cancelar para desfazer).`;
            hintEl.style.display = 'block';
        } else {
            hintEl.textContent = '';
            hintEl.style.display = 'none';
        }
    }

    if (window.lucide) lucide.createIcons();
}

async function editMaintLog(logId) {
    const log = maintLogs.find(l => l.id === logId);
    if (!log) return;

    // Check permissions & ownership
    const hasEdit = window.canDo ? window.canDo('frota_alocacoes', 'edit') : true;
    const isAdmin = window.currentUserRole === 'admin';
    const currentUserEmail = window.currentUser?.email || '';
    const isOwner = log.usuario_email && log.usuario_email.toLowerCase() === currentUserEmail.toLowerCase();

    if (!hasEdit || (!isOwner && !isAdmin && log.usuario_email)) {
        alert('Você não tem permissão para editar este histórico.');
        return;
    }

    const modal = document.getElementById('editMaintLogModal');
    const idInput = document.getElementById('editMaintLogId');
    const dateInput = document.getElementById('editMaintLogDate');
    const oficinaInput = document.getElementById('editMaintLogOficina');
    const motivoInput = document.getElementById('editMaintLogMotivo');
    const descInput = document.getElementById('editMaintLogDesc');

    if (!modal || !descInput) {
        // Fallback caso o modal não esteja presente
        const novaDesc = prompt('Editar descrição:', log.descricao);
        if (!novaDesc || novaDesc === log.descricao) return;
        return executeSaveMaintLog(logId, log.data, novaDesc, log.descricao, log.oficina || '', log.motivo_entrada || '');
    }

    idInput.value = logId;
    dateInput.value = log.data || '';
    const editPrazoInput = document.getElementById('editMaintLogPrazo');
    const editSemPrazoChk = document.getElementById('editMaintLogSemPrazo');
    if (editPrazoInput) editPrazoInput.value = log.prazo || '';
    if (editSemPrazoChk) editSemPrazoChk.checked = !log.prazo;
    if (oficinaInput) oficinaInput.value = log.oficina || '';
    if (motivoInput) motivoInput.value = log.motivo_entrada || '';
    descInput.value = log.descricao || '';
    descInput.style.height = 'auto';

    editMaintExistingAnexos = Array.isArray(log.anexos) ? log.anexos.map(a => ({ ...a })) : [];
    editMaintRemovedAnexos = [];
    editMaintNewFiles = [];

    const editFileInput = document.getElementById('editMaintLogFileInput');
    if (editFileInput) editFileInput.value = '';
    const editCard = document.getElementById('editMaintLogCard');
    if (editCard) editCard.classList.remove('maint-drag-active');

    modal.style.display = 'flex';
    window.initEditMaintLogDragAndDrop();
    renderEditMaintFiles();

    setTimeout(() => {
        descInput.style.height = (descInput.scrollHeight) + 'px';
        descInput.focus();
        if (window.lucide) lucide.createIcons();
    }, 50);
}

function closeEditMaintLogModal() {
    revokeEditMaintPreviewUrls();
    editMaintExistingAnexos = [];
    editMaintRemovedAnexos = [];
    editMaintNewFiles = [];

    const editFileInput = document.getElementById('editMaintLogFileInput');
    if (editFileInput) editFileInput.value = '';
    const editCard = document.getElementById('editMaintLogCard');
    if (editCard) editCard.classList.remove('maint-drag-active');

    const container = document.getElementById('editMaintFilesContainer');
    if (container) {
        container.style.display = 'none';
        container.innerHTML = '';
    }
    const hintEl = document.getElementById('editMaintRemovedHint');
    if (hintEl) {
        hintEl.textContent = '';
        hintEl.style.display = 'none';
    }

    const modal = document.getElementById('editMaintLogModal');
    if (modal) modal.style.display = 'none';
}

async function saveEditMaintLog() {
    const logId = document.getElementById('editMaintLogId').value;
    const novaData = document.getElementById('editMaintLogDate').value;
    const semPrazo = document.getElementById('editMaintLogSemPrazo')?.checked;
    const novoPrazo = semPrazo ? null : ((document.getElementById('editMaintLogPrazo')?.value || '').trim() || null);
    const novaOficina = (document.getElementById('editMaintLogOficina')?.value || '').trim();
    const novoMotivo = (document.getElementById('editMaintLogMotivo')?.value || '').trim();
    const novaDesc = document.getElementById('editMaintLogDesc').value.trim();

    if (!novaDesc) {
        alert('A descrição não pode ficar vazia.');
        return;
    }

    const log = maintLogs.find(l => l.id === logId);
    const descAntiga = log ? log.descricao : '';
    const saved = await executeSaveMaintLog(logId, novaData, novaDesc, descAntiga, novaOficina, novoMotivo, novoPrazo);
    if (saved) {
        closeEditMaintLogModal();
    }
}

async function executeSaveMaintLog(logId, data, novaDesc, descAntiga, novaOficina = null, novoMotivo = null, novoPrazo = null) {
    const btnSave = document.getElementById('btnSaveEditMaintLog');
    const origBtnHtml = btnSave ? btnSave.innerHTML : '';
    if (btnSave) {
        btnSave.disabled = true;
        btnSave.style.opacity = '0.7';
        btnSave.innerHTML = '<i data-lucide="loader" class="spin" style="width:14px; height:14px;"></i> Salvando...';
        if (window.lucide) lucide.createIcons();
    }

    try {
        const vehicleId = document.getElementById('maintVehicleId').value;
        const hasModalAnexos = Boolean(document.getElementById('editMaintFilesContainer'));
        const uploadedNewAnexos = [];

        if (hasModalAnexos && editMaintNewFiles.length > 0) {
            for (let i = 0; i < editMaintNewFiles.length; i++) {
                const file = editMaintNewFiles[i];
                if (btnSave) {
                    btnSave.innerHTML = `<i data-lucide="loader" class="spin" style="width:14px; height:14px;"></i> Enviando ${i + 1}/${editMaintNewFiles.length}...`;
                    if (window.lucide) lucide.createIcons();
                }

                const cleanName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
                const storagePath = `${vehicleId}/${Date.now()}_${Math.random().toString(36).substring(2, 7)}_${cleanName}`;

                const { error: upError } = await client.storage
                    .from('veiculo-historico')
                    .upload(storagePath, file, { cacheControl: '3600', upsert: false });

                if (upError) {
                    console.error('Erro no upload do anexo em edição:', upError);
                    throw new Error(`Falha ao enviar arquivo "${file.name}": ` + upError.message);
                }

                const { data: pubData } = client.storage
                    .from('veiculo-historico')
                    .getPublicUrl(storagePath);

                uploadedNewAnexos.push({
                    url: pubData.publicUrl,
                    path: storagePath,
                    nome: file.name,
                    tipo: file.type || (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg'),
                    tamanho: file.size
                });
            }
        }

        if (btnSave) {
            btnSave.innerHTML = '<i data-lucide="loader" class="spin" style="width:14px; height:14px;"></i> Salvando...';
            if (window.lucide) lucide.createIcons();
        }

        const payload = { descricao: novaDesc };
        if (data) payload.data = data;
        let finalAnexos = null;
        if (hasModalAnexos) {
            finalAnexos = [...editMaintExistingAnexos, ...uploadedNewAnexos];
            payload.anexos = finalAnexos;
        }
        const hasOficinaInput = Boolean(document.getElementById('editMaintLogOficina'));
        const hasMotivoInput = Boolean(document.getElementById('editMaintLogMotivo'));
        const hasPrazoInput = Boolean(document.getElementById('editMaintLogPrazo'));
        if (hasOficinaInput) payload.oficina = novaOficina || null;
        if (hasMotivoInput) payload.motivo_entrada = novoMotivo || null;
        if (hasPrazoInput) payload.prazo = novoPrazo || null;

        let updateRes = await client
            .from('veiculo_situacoes_log')
            .update(payload)
            .eq('id', logId);

        if (updateRes.error && isMissingMaintLogColError(updateRes.error)) {
            console.warn('Update fallback sem oficina/motivo_entrada/prazo:', updateRes.error.message);
            const fallbackPayload = { descricao: novaDesc };
            if (data) fallbackPayload.data = data;
            if (hasModalAnexos && finalAnexos !== null) fallbackPayload.anexos = finalAnexos;
            updateRes = await client
                .from('veiculo_situacoes_log')
                .update(fallbackPayload)
                .eq('id', logId);
        }

        if (updateRes.error) throw updateRes.error;

        if (hasModalAnexos && editMaintRemovedAnexos.length > 0) {
            const pathsToRemove = editMaintRemovedAnexos.map(a => a.path).filter(Boolean);
            if (pathsToRemove.length > 0) {
                try {
                    await client.storage.from('veiculo-historico').remove(pathsToRemove);
                } catch (stErr) {
                    console.warn('Erro ao remover anexos excluídos do storage:', stErr);
                }
            }
        }

        if (window.registrarLog) {
            const v = vehicles.find(item => item.id === vehicleId);
            const placa = v ? v.placa : vehicleId;
            const attachNotes = [];
            if (uploadedNewAnexos.length > 0) attachNotes.push(`+${uploadedNewAnexos.length} anexo(s)`);
            if (editMaintRemovedAnexos.length > 0) attachNotes.push(`-${editMaintRemovedAnexos.length} removido(s)`);
            const attachSuffix = attachNotes.length > 0 ? ` (${attachNotes.join(', ')})` : '';
            window.registrarLog('frota', 'ALTERAÇÃO', `Editou registro no histórico de manutenção do veículo ${placa}${attachSuffix}. Antigo: "${descAntiga}" -> Novo: "${novaDesc}"`);
        }

        fetchMaintLogs(vehicleId);
        // Atualiza o log em memória
        const vMem = vehicles.find(item => item.id === vehicleId);
        if (vMem && vMem.veiculo_situacoes_log) {
            const logIdx = vMem.veiculo_situacoes_log.findIndex(l => l.id === logId);
            if (logIdx !== -1) {
                vMem.veiculo_situacoes_log[logIdx].descricao = novaDesc;
                if (data) vMem.veiculo_situacoes_log[logIdx].data = data;
                if (finalAnexos !== null) vMem.veiculo_situacoes_log[logIdx].anexos = finalAnexos;
                if (hasOficinaInput) vMem.veiculo_situacoes_log[logIdx].oficina = novaOficina || null;
                if (hasMotivoInput) vMem.veiculo_situacoes_log[logIdx].motivo_entrada = novoMotivo || null;
                if (hasPrazoInput) vMem.veiculo_situacoes_log[logIdx].prazo = novoPrazo || null;
            }
            renderAll();
        }
        return true;
    } catch (err) {
        alert('Erro ao editar: ' + err.message);
        return false;
    } finally {
        if (btnSave) {
            btnSave.disabled = false;
            btnSave.style.opacity = '1';
            btnSave.innerHTML = origBtnHtml || 'Salvar Alteração';
            if (window.lucide) lucide.createIcons();
        }
    }
}

async function handleMaintenanceSubmit(e) {
    e.preventDefault();
    if (!client) return;

    if (hasPendingMaintNewLogDraft().hasDraft) {
        openMaintDiscardConfirmModal('save_header');
        return;
    }

    await executeMaintenanceHeaderSave();
}

async function executeMaintenanceHeaderSave() {
    if (!client) return;

    const vehicleId = document.getElementById('maintVehicleId').value;
    const oficinaInput = document.getElementById('maintOficinaSelect');
    const oficinaNome = oficinaInput ? oficinaInput.value : 'Não informado';
    const motivo = document.getElementById('maintMotivo').value;

    try {
        const v = vehicles.find(item => item.id === vehicleId);
        const currentStatus = v ? v.status_alocacao : null;
        const pendingStatus = document.getElementById('maintPendingStatus').value;

        let newStatus = pendingStatus || currentStatus;

        const { error } = await client
            .from('veiculos')
            .update({
                status_alocacao: newStatus,
                motorista_alocado_id: newStatus === 'MANUTENCAO' ? null : (v ? v.motorista_alocado_id : null),
                motorista_alocado_2_id: newStatus === 'MANUTENCAO' ? null : (v ? v.motorista_alocado_2_id : null),
                manutencao_oficina_id: oficinaNome || null,
                manutencao_motivo: motivo
            })
            .eq('id', vehicleId);

        if (error) throw error;

        if (window.registrarLog) {
            window.registrarLog('frota', 'ALTERAÇÃO', `Atualizou informações de manutenção do veículo ${v ? v.placa : vehicleId}. Oficina: ${oficinaNome}. Motivo: ${motivo}`);
        }

        alert('Informações atualizadas com sucesso!');
        closeMaintenanceModal(true);
        // Atualiza o veículo em memória com os novos dados de manutenção
        updateVehicleInMemory(vehicleId, {
            status_alocacao: newStatus,
            motorista_alocado_id: newStatus === 'MANUTENCAO' ? null : (v ? v.motorista_alocado_id : null),
            motorista_alocado_2_id: newStatus === 'MANUTENCAO' ? null : (v ? v.motorista_alocado_2_id : null),
            manutencao_oficina_id: oficinaNome || null,
            manutencao_motivo: motivo
        });
        renderAll();
    } catch (err) {
        console.error('Erro ao salvar manutenção:', err);
        alert('Falha ao salvar: ' + err.message);
    }
}

function updateMaintenanceDropdown() {
    const select = document.getElementById('maintOficinaSelect');
    if (!select || select.tagName !== 'SELECT') return;

    const currentVal = select.value;

    let options = '<option value="">Selecione uma oficina...</option>';
    oficinas.forEach(o => {
        options += `<option value="${o.id}">${o.nome} (${o.cidade || 'Sem cidade'})</option>`;
    });
    select.innerHTML = options;

    if (currentVal) select.value = currentVal;
}

async function fetchOficinas() {
    if (!client) return;
    try {
        const { data, error } = await client
            .from('fornecedores')
            .select('id, nome, cidade')  // apenas campos usados no dropdown e modal
            .eq('categoria', 'OFICINA')
            .order('nome');

        if (error) throw error;
        oficinas = data || [];
        updateMaintenanceDropdown();
    } catch (err) {
        console.error('Erro ao buscar oficinas:', err);
    }
}

function updateDriverDropdown() {
    if (driverSelect) {
        driverSelect.innerHTML = '<option value="">Selecione um motorista...</option>' +
            drivers.map(d => `<option value="${d.id}">${d.nome_completo} (${d.cpf})</option>`).join('');
    }
}

function renderFullVehicles() {
    const list = document.getElementById('fullVehicleList');
    if (!list) return;

    updateVehicleStatusCounts(); // 📊 Atualiza contadores de status Ativos, Inativos e Todos
    updateClassificationCounts(); // 📊 Atualiza os contadores de classificação
    renderThead('vehicles');

    const searchTerm = searchInput.value.toLowerCase();

    const searchWords = searchTerm.split(/\s+/).filter(w => w);
    const filtered = vehicles.filter(v => {
        // Se filtro exclusivo de pendências estiver ativo:
        if (isVehPendenciasFilterActive && getVehiclePendenciasSummary(v.id).openCount === 0) {
            return false;
        }

        // Se filtro exclusivo de alertas estiver ativo:
        if (isVehicleAlertsFilterActive) {
            const alertInfo = getVehicleAlertInfo(v);
            if (!alertInfo) return false;
        } else {
            // Filtro por Status Operacional do Veículo (ATIVO / INATIVO / TODOS)
            if (typeof currentVehicleStatusFilter !== 'undefined') {
                if (currentVehicleStatusFilter === 'ATIVO') {
                    if (v.status === 'INATIVO') return false;
                } else if (currentVehicleStatusFilter === 'INATIVO') {
                    if (v.status !== 'INATIVO') return false;
                }
            }

            // Filtro por Classificação (Multi-seleção)
            if (currentClassificationFilters.length > 0) {
                // Treat null/empty/unknown classification as 'OUTRO'
                const effectiveClass = (v.classificacao && KNOWN_CLASSIFICATIONS.includes(v.classificacao))
                    ? v.classificacao
                    : 'OUTRO';
                if (!currentClassificationFilters.includes(effectiveClass)) return false;
            }
        }

        const searchableText = [
            v.placa,
            v.modelo,
            v.marca,
            v.chassi,
            v.motoristas?.nome_completo,
            v.motorista_alocado?.nome_completo,
            v.motorista_alocado_2?.nome_completo,
            v.status_alocacao,
            v.tipo_seguro,
            v.seguradora,
            v.numero_apolice,
            v.corretor_seguro
        ].map(val => (val || '').toLowerCase()).join(' ');

        return searchWords.every(word => searchableText.includes(word));
    });

    const activeCols = getActiveCols('vehicles');
    const sort = currentSort.vehicles;

    // Sorteia os dados filtrados
    if (isVehicleAlertsFilterActive && sort.key === 'placa' && sort.dir === 'asc') {
        filtered.sort((a, b) => {
            const infoA = getVehicleAlertInfo(a);
            const infoB = getVehicleAlertInfo(b);
            const diffA = infoA ? infoA.diffDays : 9999;
            const diffB = infoB ? infoB.diffDays : 9999;
            if (diffA !== diffB) return diffA - diffB;
            return (a.placa || '').localeCompare(b.placa || '');
        });
    } else {
        sortVehiclesList(filtered, sort);
    }

    const actionsHtml = (v) => {
        const driveUrl = v.drive_folder_url || '';
        const driveBtn = driveUrl
            ? `<button class="btn-edit" onclick="window.open('${driveUrl}', '_blank')" title="Abrir Documentos (Google Drive)" style="color: #3b82f6; border-color: rgba(59, 130, 246, 0.3); background: rgba(59, 130, 246, 0.08);">
                <i data-lucide="folder-git-2" style="width: 16px;"></i>
               </button>`
            : `<button class="btn-edit" onclick="alert('Nenhuma pasta de documentos cadastrada para este veículo.')" title="Sem pasta cadastrada" style="opacity: 0.35; cursor: not-allowed;">
                <i data-lucide="folder" style="width: 16px;"></i>
               </button>`;

        const canvasUrl = v.canvas_url || '';
        const canvasBtn = canvasUrl
            ? `<button class="btn-edit" onclick="window.open('${canvasUrl}', '_blank')" title="Abrir Registro de Avarias (Canvas)" style="color: #f59e0b; border-color: rgba(245, 158, 11, 0.3); background: rgba(245, 158, 11, 0.08);">
                <i data-lucide="file-warning" style="width: 16px;"></i>
               </button>`
            : `<button class="btn-edit" onclick="alert('Nenhum link de avarias (Canvas) cadastrado para este veículo.')" title="Sem registro de avarias" style="opacity: 0.35; cursor: not-allowed;">
                <i data-lucide="file-warning" style="width: 16px;"></i>
               </button>`;

        const insuranceBtn = `<button class="btn-edit" onclick="openVehicleInsuranceModal('${v.id}')" title="Dados do Seguro (Copiar para WhatsApp)" style="color: #10b981; border-color: rgba(16, 185, 129, 0.3); background: rgba(16, 185, 129, 0.08);">
            <i data-lucide="shield-check" style="width: 16px;"></i>
        </button>`;

        return `<div class="table-actions">
            ${renderVehiclePendenciasDesktopBtn(v.id)}
            ${insuranceBtn}
            ${driveBtn}
            ${canvasBtn}
            <button class="btn-edit" onclick="editVehicle('${v.id}')" title="Editar" data-perm="frota_veiculos:edit">
                <i data-lucide="edit-2" style="width: 16px;"></i>
            </button>
            <button class="btn-edit btn-delete" onclick="deleteVehicle('${v.id}')" title="Excluir" data-perm="frota_veiculos:delete">
                <i data-lucide="x-circle" style="width: 16px;"></i>
            </button>
        </div>`;
    };

    if (filtered.length === 0) {
        list.innerHTML = `<tr><td colspan="${activeCols.length + 1}" style="text-align: center; padding: 3rem; color: var(--text-muted);">Nenhum veículo encontrado.</td></tr>`;
        const mobVehList = document.getElementById('mobileVehiclesList');
        if (mobVehList) mobVehList.innerHTML = '<div style="text-align: center; padding: 2.5rem 1rem; color: var(--text-muted); font-size: 0.85rem;">Nenhum veículo encontrado.</div>';
        if (window.lucide) lucide.createIcons();
        updateVehicleSelectionUI();
        return;
    }

    list.innerHTML = filtered.map(v => {
        const isSelected = selectedVehicleIds.has(String(v.id));
        const checkCell = `<td class="col-checkbox" style="text-align: center;">
            <input type="checkbox" class="checkbox-custom vehicle-checkbox" value="${v.id}" ${isSelected ? 'checked' : ''} onchange="toggleVehicleSelection('${v.id}', this.checked)">
        </td>`;

        const cells = activeCols.map(col => {
            switch (col.key) {
                case 'placa': return `<td class="col-placa"><span class="plate" onclick="event.stopPropagation(); openVehicleDetail('${v.id}')" style="cursor: pointer; transition: transform 0.2s; display: inline-block;" onmouseover="this.style.transform='scale(1.05)'" onmouseout="this.style.transform='scale(1)'" title="Clique para ver detalhes e atalhos dos módulos">${v.placa}</span></td>`;
                case 'marca_modelo': return `<td class="col-marca_modelo">${v.marca || ''} ${v.modelo}</td>`;
                case 'proprietario': return `<td class="col-proprietario">${v.proprietario || '-'}</td>`;
                case 'venc_seguro': {
                    const alertInfo = getVehicleAlertInfo(v);
                    const dateFormatted = formatDate(v.vencimento_seguro);
                    if (!v.vencimento_seguro) {
                        return `<td class="col-venc_seguro">-</td>`;
                    }
                    if (alertInfo) {
                        return `<td class="col-venc_seguro">
                            <span style="display:inline-flex; align-items:center; gap:5px; font-weight:700; color:${alertInfo.color}; background:${alertInfo.bg}; border:1px solid ${alertInfo.border}; padding:3px 8px; border-radius:6px; font-size:0.75rem;" title="${alertInfo.fullTitle} (${alertInfo.label})">
                                <span>${alertInfo.icon}</span> ${dateFormatted} <small style="font-weight:800; opacity:0.9;">(${alertInfo.shortLabel})</small>
                            </span>
                        </td>`;
                    }
                    return `<td class="col-venc_seguro">${dateFormatted}</td>`;
                }
                case 'tipo_seguro': return `<td class="col-tipo_seguro">${renderTipoSeguroBadge(v.tipo_seguro)}</td>`;
                case 'seguradora': return `<td class="col-seguradora">${v.seguradora || '-'}</td>`;
                case 'numero_apolice': return `<td class="col-numero_apolice">${v.numero_apolice || '-'}</td>`;
                case 'valor_premio': return `<td class="col-valor_premio">${v.valor_premio ? 'R$ ' + Number(v.valor_premio).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '-'}</td>`;
                case 'valor_franquia': return `<td class="col-valor_franquia">${v.valor_franquia ? 'R$ ' + Number(v.valor_franquia).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '-'}</td>`;
                case 'forma_pagamento': return `<td class="col-forma_pagamento">${v.forma_pagamento || '-'}</td>`;
                case 'corretor_seguro': return `<td class="col-corretor_seguro">${v.corretor_seguro || '-'}</td>`;
                case 'proponente_seguro': return `<td class="col-proponente_seguro">${v.proponente_seguro || '-'}</td>`;
                case 'endosso_proposta': return `<td class="col-endosso_proposta">${v.endosso_proposta || '-'}</td>`;
                case 'ci_seguro': return `<td class="col-ci_seguro">${v.ci_seguro || '-'}</td>`;
                case 'parcelas_pagamento': return `<td class="col-parcelas_pagamento">${v.parcelas_pagamento || '-'}</td>`;
                case 'classificacao': return `<td class="col-classificacao">${v.classificacao || '-'}</td>`;
                case 'tipo_combustivel': return `<td class="col-tipo_combustivel"><span style="font-size: 0.75rem; font-weight: 600; background: rgba(255,255,255,0.05); padding: 2px 6px; border-radius: 4px;">${v.tipo_combustivel || '-'}</span></td>`;
                case 'condutor_principal': return `<td class="col-condutor_principal"><span style="font-weight:600;">${v.motoristas ? v.motoristas.nome_completo : '-'}</span></td>`;
                case 'motorista_alocado':
                    const dName = getVehicleAllocationDisplay(v);
                    return `<td class="col-motorista_alocado"><span style="font-weight:600; color: var(--primary);">${dName}</span></td>`;
                case 'status':
                    let bClass = 'danger';
                    if (v.status === 'ATIVO' || !v.status) bClass = 'success';
                    else if (v.status === 'ATIVO - NÃO ALOCAR') bClass = 'warning';
                    return `<td class="col-status"><span class="badge ${bClass} badge-status-cell">${v.status || 'ATIVO'}</span></td>`;
                case 'cor': return `<td class="col-cor">${v.cor || '-'}</td>`;
                case 'ano_fabricacao': return `<td class="col-ano_fabricacao">${v.ano_fabricacao || '-'}</td>`;
                case 'ano_modelo': return `<td class="col-ano_modelo">${v.ano_modelo || '-'}</td>`;
                case 'renavam': return `<td class="col-renavam">${v.renavam || '-'}</td>`;
                case 'chassi': return `<td class="col-chassi">${v.chassi || '-'}</td>`;
                case 'numero_motor': return `<td class="col-numero_motor">${v.numero_motor || '-'}</td>`;
                case 'codigo_fipe': return `<td class="col-codigo_fipe">${v.codigo_fipe || '-'}</td>`;
                case 'valor_fipe_mes': return `<td class="col-valor_fipe_mes">${v.valor_fipe_mes ? 'R$ ' + Number(v.valor_fipe_mes).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '-'}</td>`;
                case 'nome_documento': return `<td class="col-nome_documento">${v.nome_documento || '-'}</td>`;
                case 'cpf_cnpj': return `<td class="col-cpf_cnpj">${v.cpf_cnpj || '-'}</td>`;
                case 'canvas_url': return `<td class="col-canvas_url">${v.canvas_url ? `<a href="${v.canvas_url}" target="_blank" style="color:#f59e0b;">Canvas Avarias</a>` : '-'}</td>`;
                case 'data_aquisicao_nf': return `<td class="col-data_aquisicao_nf">${formatDate(v.data_aquisicao_nf)}</td>`;
                case 'data_saida_nf': return `<td class="col-data_saida_nf">${formatDate(v.data_saida_nf)}</td>`;
                case 'fornecedor_aquisicao': return `<td class="col-fornecedor_aquisicao">${v.fornecedor_aquisicao || '-'}</td>`;
                case 'actions': return `<td class="col-actions">${actionsHtml(v)}</td>`;
                default: return `<td class="col-${col.key}">-</td>`;
            }
        }).join('');
        return `<tr class="${isSelected ? 'row-selected' : ''}">${checkCell}${cells}</tr>`;
    }).join('');

    // Render Mobile Cards para Frota
    const mobVehList = document.getElementById('mobileVehiclesList');
    if (mobVehList) {
        mobVehList.innerHTML = filtered.map(v => {
            let statusClass = 'mob-status-avail';
            let statusBadge = v.status || 'ATIVO';
            if (v.status === 'INATIVO') {
                statusClass = 'mob-status-maint';
            } else if (v.status === 'ATIVO - NÃO ALOCAR') {
                statusClass = 'mob-status-garage';
            }

            const driveUrl = v.drive_folder_url || '';
            const canvasUrl = v.canvas_url || '';
            const alertInfo = getVehicleAlertInfo(v);

            return `
                <div class="mob-card" onclick="openVehicleDetail('${v.id}')">
                    <div class="mob-card-head">
                        <div class="mob-card-plate-col">
                            <div class="mob-plate-row">
                                <span class="mob-plate">${v.placa}</span>
                                <span class="mob-cat-badge">${v.classificacao || 'FROTA'}</span>
                            </div>
                            <span class="mob-model-text">${v.marca ? v.marca + ' ' : ''}${v.modelo || 'Modelo não inf.'}</span>
                        </div>
                        <div class="mob-card-status-col">
                            <span class="mob-status-pill ${statusClass}">${statusBadge}</span>
                            <span class="mob-km-text"><strong>${(v.km_atual || 0).toLocaleString('pt-BR')}</strong> km</span>
                        </div>
                    </div>

                    ${alertInfo ? `
                        <div style="margin: 6px 0; padding: 4px 8px; background: ${alertInfo.bg}; border: 1px solid ${alertInfo.border}; border-radius: 6px; display: flex; align-items: center; justify-content: space-between;">
                            <span style="font-size: 0.7rem; font-weight: 800; color: ${alertInfo.color}; display: inline-flex; align-items: center; gap: 4px;">
                                <span>${alertInfo.icon}</span> ${alertInfo.fullTitle}
                            </span>
                            <span style="font-size: 0.68rem; font-weight: 700; color: ${alertInfo.color};">
                                ${formatDate(v.vencimento_seguro)} (${alertInfo.shortLabel})
                            </span>
                        </div>
                    ` : ''}

                    <div class="mob-card-foot">
                        <div class="mob-driver-col">
                            <div class="mob-driver-row">
                                <i data-lucide="info" style="width: 12px; height: 12px; flex-shrink: 0; color: var(--primary);"></i>
                                <span class="mob-driver-name" style="color: var(--text-muted); font-size: 0.72rem;">
                                    ${v.ano_fabricacao || v.ano_modelo ? `${v.ano_fabricacao || ''}/${v.ano_modelo || ''} • ` : ''}${v.tipo_combustivel || 'Flex'} • Chassi: ${(v.chassi || '---').slice(-6)}
                                </span>
                            </div>
                            <div class="mob-driver-row" style="margin-top: 6px; gap: 6px; flex-wrap: wrap; align-items: center;">
                                ${renderVehiclePendenciasMobileBtn(v.id)}
                                <button type="button" onclick="event.stopPropagation(); openVehicleInsuranceModal('${v.id}')" style="display:inline-flex; align-items:center; gap:3px; height:28px; padding:0 0.6rem; border-radius:999px; background:#ecfdf5; border:1px solid #a7f3d0; font-size:0.7rem; color:#059669; font-weight:800; cursor:pointer;"><i data-lucide="shield-check" style="width:12px; height:12px;"></i> Seguro</button>
                                ${driveUrl ? `<a href="${driveUrl}" target="_blank" onclick="event.stopPropagation();" style="display:inline-flex; align-items:center; gap:3px; font-size:0.68rem; color:#3b82f6; text-decoration:none; font-weight:700;"><i data-lucide="folder" style="width:11px; height:11px;"></i> Drive</a>` : ''}
                                ${canvasUrl ? `<a href="${canvasUrl}" target="_blank" onclick="event.stopPropagation();" style="display:inline-flex; align-items:center; gap:3px; font-size:0.68rem; color:#f59e0b; text-decoration:none; font-weight:700;"><i data-lucide="file-warning" style="width:11px; height:11px;"></i> Avarias</a>` : ''}
                            </div>
                        </div>
                        <div class="mob-card-chevron">
                            <i data-lucide="chevron-right" style="width: 16px; height: 16px; color: var(--text-muted);"></i>
                        </div>
                    </div>
                </div>
            `;
        }).join('');
    }

    if (window.lucide) lucide.createIcons();
    const vehPendCountEl = document.getElementById('count-veh-pendencias');
    if (vehPendCountEl) {
        vehPendCountEl.innerText = vehicles.filter(v => {
            if (typeof currentVehicleStatusFilter !== 'undefined') {
                if (currentVehicleStatusFilter === 'ATIVO' && v.status === 'INATIVO') return false;
                if (currentVehicleStatusFilter === 'INATIVO' && v.status !== 'INATIVO') return false;
            }
            return getVehiclePendenciasSummary(v.id).openCount > 0;
        }).length;
    }
    updateVehicleSelectionUI();
}

function renderFullDrivers() {
    const list = document.getElementById('fullDriverList');
    if (!list) return;

    updateDriverStatusCounts(); // 📊 Atualiza contadores de status Ativos, Inativos e Todos
    renderThead('drivers');

    const searchTerm = searchInput.value.toLowerCase();
    const searchWords = searchTerm.split(/\s+/).filter(w => w);
    const filtered = drivers.filter(d => {
        // Filtro por Status Operacional do Motorista (ATIVO / INATIVO / TODOS)
        if (typeof currentDriverStatusFilter !== 'undefined') {
            if (currentDriverStatusFilter === 'ATIVO') {
                if (d.status === 'INATIVO') return false;
            } else if (currentDriverStatusFilter === 'INATIVO') {
                if (d.status !== 'INATIVO') return false;
            }
        }

        const searchableText = [
            d.nome_completo,
            d.cpf,
            d.registro_cnh,
            d.pj_razao_social,
            d.pj_cnpj,
            d.pj_nome_fantasia
        ].map(val => (val || '').toLowerCase()).join(' ');

        return searchWords.every(word => searchableText.includes(word));
    });

    const activeCols = getActiveCols('drivers');
    const sort = currentSort.drivers;

    // Sorteia os dados filtrados
    filtered.sort((a, b) => {
        let valA, valB;
        if (sort.key === 'idade') {
            valA = a.data_nascimento || '';
            valB = b.data_nascimento || '';
            // Ordem invertida para idade (data de nascimento)
            if (valA > valB) return sort.dir === 'asc' ? -1 : 1;
            if (valA < valB) return sort.dir === 'asc' ? 1 : -1;
        } else if (sort.key === 'vinculos_seguro') {
            valA = vehicles.filter(v => v.condutor_principal_id === a.id).length;
            valB = vehicles.filter(v => v.condutor_principal_id === b.id).length;
            if (valA < valB) return sort.dir === 'asc' ? -1 : 1;
            if (valA > valB) return sort.dir === 'asc' ? 1 : -1;
        } else {
            valA = (a[sort.key] || '').toString().toLowerCase();
            valB = (b[sort.key] || '').toString().toLowerCase();
        }
        if (valA < valB) return sort.dir === 'asc' ? -1 : 1;
        if (valA > valB) return sort.dir === 'asc' ? 1 : -1;
        return 0;
    });

    const actionsHtml = (id) => `
        <div class="table-actions">
            <button class="btn-edit" onclick="event.stopPropagation(); editDriver('${id}')" title="Editar" data-perm="frota_motoristas:edit">
                <i data-lucide="edit-2" style="width: 16px;"></i>
            </button>
            <button class="btn-edit btn-delete" onclick="event.stopPropagation(); deleteDriver('${id}')" title="Excluir" data-perm="frota_motoristas:delete">
                <i data-lucide="x-circle" style="width: 16px;"></i>
            </button>
        </div>`;

    if (filtered.length === 0) {
        list.innerHTML = `<tr><td colspan="${activeCols.length}" style="text-align: center; padding: 3rem; color: var(--text-muted);">Nenhum motorista encontrado.</td></tr>`;
        const mobDrivList = document.getElementById('mobileDriversList');
        if (mobDrivList) mobDrivList.innerHTML = '<div style="text-align: center; padding: 2.5rem 1rem; color: var(--text-muted); font-size: 0.85rem;">Nenhum motorista encontrado.</div>';
        if (window.lucide) lucide.createIcons();
        return;
    }

    list.innerHTML = filtered.map(d => {
        // Calcula vínculos de seguro manualmente para garantir que sempre funcione
        const vinculosCount = vehicles.filter(v => v.condutor_principal_id === d.id).length;

        const isPj = !!(d.is_pj || d.pj_cnpj);
        const pjBadge = isPj ? '<span class="badge" style="margin-left: 6px; font-size: 0.65rem; background: rgba(99, 102, 241, 0.15); color: #818cf8; border: 1px solid rgba(99, 102, 241, 0.3); padding: 1px 6px; border-radius: 4px; font-weight: 700;">PJ</span>' : '';
        // Razão social movida para title/tooltip (evita expandir a linha)
        const pjTooltip = isPj && d.pj_razao_social ? ` title="${d.pj_razao_social}"` : '';

        const avatarMini = d.foto_url
            ? `<img src="${escapeMaintHtml(d.foto_url)}" class="driver-table-avatar" alt="">`
            : `<span class="driver-table-avatar">${escapeMaintHtml(getDriverInitials(d.nome_completo))}</span>`;
        const cells = activeCols.map(col => {
            switch (col.key) {
                case 'nome_completo': return `<td class="col-nome_completo driver"${pjTooltip}><div class="driver-name-wrap" style="display:flex; align-items:center; gap:0.5rem;">${avatarMini}<span>${d.nome_completo}</span> ${pjBadge}</div></td>`;
                case 'cpf': return `<td class="col-cpf">${maskCpfDriver(d.cpf) || '-'}</td>`;
                case 'tipo_contrato': return `<td class="col-tipo_contrato">${isPj ? '<span class="badge" style="background: rgba(99, 102, 241, 0.15); color: #818cf8; border: 1px solid rgba(99, 102, 241, 0.3);">PJ</span>' : '<span class="badge" style="background: rgba(148, 163, 184, 0.1); color: var(--text-muted);">PF</span>'}</td>`;
                case 'pj_razao_social': return `<td class="col-pj_razao_social">${d.pj_razao_social || '-'}</td>`;
                case 'pj_cnpj': return `<td class="col-pj_cnpj">${maskCnpjDriver(d.pj_cnpj) || '-'}</td>`;
                case 'pj_nome_fantasia': return `<td class="col-pj_nome_fantasia">${d.pj_nome_fantasia || '-'}</td>`;
                case 'pj_pix': return `<td class="col-pj_pix">${d.pj_pix || '-'}</td>`;
                case 'cnh_cat': return `<td class="col-cnh_cat">${maskCnhDriver(d.registro_cnh) || '-'} (${d.categoria_cnh || '-'})</td>`;
                case 'vencimento_cnh': return `<td class="col-vencimento_cnh">${formatDate(d.vencimento_cnh)}</td>`;
                case 'idade': return `<td class="col-idade">${calcAge(d.data_nascimento)}</td>`;
                case 'vinculos_seguro': return `<td class="col-vinculos_seguro" style="font-weight:700;">${vinculosCount} veícs.</td>`;
                case 'contato_whatsapp': return `<td class="col-contato_whatsapp">${maskTelefoneDriver(d.contato_whatsapp) || '-'}</td>`;
                case 'data_nascimento': return `<td class="col-data_nascimento">${formatDate(d.data_nascimento)}</td>`;
                case 'status':
                    let bdClass = 'danger';
                    if (d.status === 'ATIVO') bdClass = 'success';
                    else if (d.status === 'ATIVO - NÃO ALOCAR') bdClass = 'warning';
                    return `<td class="col-status"><span class="badge ${bdClass} badge-status-cell">${d.status}</span></td>`;
                case 'actions': return `<td class="col-actions">${actionsHtml(d.id)}</td>`;
                default: return `<td class="col-${col.key}">-</td>`;
            }
        }).join('');
        return `<tr onclick="openDriverDetail('${d.id}')" style="cursor: pointer;" title="Clique para abrir a Ficha do Condutor">${cells}</tr>`;
    }).join('');

    // Render Mobile Cards para Equipe
    const mobDrivList = document.getElementById('mobileDriversList');
    if (mobDrivList) {
        mobDrivList.innerHTML = filtered.map(d => {
            let statusClass = 'mob-status-avail';
            let statusBadge = d.status || 'ATIVO';
            if (d.status === 'INATIVO') {
                statusClass = 'mob-status-maint';
            } else if (d.status === 'ATIVO - NÃO ALOCAR') {
                statusClass = 'mob-status-garage';
            }

            // WhatsApp link
            let waBtn = '';
            if (d.contato_whatsapp) {
                const waClean = d.contato_whatsapp.replace(/\D/g, '');
                waBtn = `<a href="https://wa.me/${waClean}" target="_blank" class="mob-wa-link" title="WhatsApp" onclick="event.stopPropagation();"><svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" style="display:inline-block; vertical-align:-2px; color:#25d366;"><path d="M12.012 2c-5.506 0-9.989 4.478-9.989 9.984 0 1.76.459 3.474 1.33 4.988l-1.413 5.163 5.281-1.385c1.455.794 3.09 1.218 4.791 1.218 5.507 0 9.99-4.478 9.99-9.984 0-5.506-4.483-9.984-9.99-9.984zm5.836 14.166c-.244.688-1.201 1.26-1.954 1.425-.516.113-1.19.205-3.456-.732-2.899-1.2-4.759-4.148-4.903-4.34-.144-.192-1.168-1.554-1.168-2.96 0-1.406.735-2.099.997-2.383.262-.284.571-.355.761-.355.19 0 .38.002.547.01.178.008.417-.067.652.496.244.587.83 2.03.902 2.176.072.146.12.316.024.507-.096.191-.144.31-.286.478-.144.168-.303.376-.433.504-.144.144-.295.302-.127.591.168.289.747 1.233 1.603 1.996 1.101.981 2.03 1.286 2.318 1.43.288.144.456.12.624-.072.168-.192.72-0.838.912-1.126.192-.288.384-.24.648-.144.264.096 1.679.791 1.967.935.288.144.48.216.552.336.072.12.072.696-.172 1.384z"/></svg></a>`;
            }

            // Veículo atualmente alocado
            const allocatedVeh = vehicles.find(v => v.motorista_alocado_id === d.id || v.motorista_alocado_2_id === d.id);
            const vehInfo = allocatedVeh
                ? `🚗 ${allocatedVeh.placa} • ${allocatedVeh.modelo}`
                : 'Sem veículo alocado';

            const isPj = !!(d.is_pj || d.pj_cnpj);
            const pjBadge = isPj ? '<span class="badge" style="margin-left: 6px; font-size: 0.65rem; background: rgba(99, 102, 241, 0.15); color: #818cf8; border: 1px solid rgba(99, 102, 241, 0.3); padding: 1px 5px; border-radius: 4px; font-weight: 700;">PJ</span>' : '';
            const pjLabel = isPj && d.pj_razao_social ? ` • PJ: ${d.pj_razao_social}` : '';

            return `
                <div class="mob-card" onclick="openDriverDetail('${d.id}')">
                    <div class="mob-card-head">
                        <div class="mob-card-plate-col">
                            <div class="mob-plate-row" style="align-items:center;">
                                <span class="mob-driver-name" style="font-size:0.88rem; font-weight:700; color:var(--text-main);">${d.nome_completo}${pjBadge}</span>
                                ${waBtn}
                            </div>
                            <span class="mob-model-text">CNH ${d.categoria_cnh || '-'} • Val: ${formatDate(d.vencimento_cnh)}${pjLabel}</span>
                        </div>
                        <div class="mob-card-status-col">
                            <span class="mob-status-pill ${statusClass}">${statusBadge}</span>
                            <span class="mob-km-text" style="font-size:0.72rem; color:var(--text-muted);">${calcAge(d.data_nascimento)}</span>
                        </div>
                    </div>

                    <div class="mob-card-foot">
                        <div class="mob-driver-col">
                            <div class="mob-driver-row">
                                <i data-lucide="truck" style="width: 12px; height: 12px; flex-shrink: 0; color: var(--primary);"></i>
                                <span class="mob-driver-name" style="color: ${allocatedVeh ? 'var(--text-main)' : 'var(--text-muted)'}; font-size: 0.72rem;">
                                    ${vehInfo}
                                </span>
                            </div>
                        </div>
                        <div class="mob-card-chevron">
                            <i data-lucide="chevron-right" style="width: 16px; height: 16px; color: var(--text-muted);"></i>
                        </div>
                    </div>
                </div>
            `;
        }).join('');
    }

    if (window.lucide) lucide.createIcons();
}

// Helper: calcula idade a partir da data de nascimento
function calcAge(birthDateStr) {
    if (!birthDateStr) return '-';
    const today = new Date();
    const birth = new Date(birthDateStr);
    let age = today.getFullYear() - birth.getFullYear();
    const m = today.getMonth() - birth.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < birth.getDate())) age--;
    return age + ' anos';
}

// --- Funções Supabase ---

async function fetchDrivers() {
    if (!client) return;
    try {
        console.log('Buscando motoristas...');
        // Busca direto da tabela motoristas com todos os campos (incluindo inativação e PJ)
        // A view view_motoristas_vinculos é usada para o campo quantidade_vinculo_seguro,
        // mas pode não ter as colunas novas em cache; buscamos tudo da tabela + count manual.
        const baseMotCols = [
            'id', 'nome_completo', 'cpf', 'contato_whatsapp',
            'registro_cnh', 'categoria_cnh', 'vencimento_cnh', 'data_nascimento',
            'status', 'empresa_id', 'created_at',
            'inativo_motivo', 'inativo_data', 'inativo_obs',
            'is_pj', 'pj_razao_social', 'pj_cnpj', 'pj_nome_fantasia',
            'pj_inscricao_estadual', 'pj_email', 'pj_pix'
        ];
        let { data: motData, error: motError } = await client
            .from('motoristas')
            .select([...baseMotCols, 'foto_url', 'foto_path'].join(', '))
            .order('nome_completo');

        if (motError && isMissingMaintLogColError(motError)) {
            console.warn('Colunas foto_url/foto_path ainda não disponíveis. Usando consulta base:', motError.message);
            const fbRes = await client
                .from('motoristas')
                .select(baseMotCols.join(', '))
                .order('nome_completo');
            motData = fbRes.data;
            motError = fbRes.error;
        }

        if (motError) throw motError;

        // Tenta enriquecer com count de vínculos da view se ela existir
        let { data: viewData, error: viewError } = await client
            .from('view_motoristas_vinculos')
            .select('id, quantidade_vinculo_seguro');

        const countMap = {};
        if (!viewError && viewData) {
            viewData.forEach(v => { countMap[v.id] = v.quantidade_vinculo_seguro || 0; });
        }

        drivers = (motData || []).map(m => ({
            ...m,
            quantidade_vinculo_seguro: countMap[m.id] ?? 0
        }));

        updateDriverDropdown();
        renderAll();
    } catch (err) {
        console.error('Erro ao buscar motoristas:', err);
    }
}

async function fetchVehicles() {
    if (!client) return;
    try {
        console.log('Buscando veículos...');

        // Colunas necessárias para o dashboard, listagens, notificações e modais
        // Campos pesados e raros (chassi, motor, FIPE, dados de NF) são buscados
        // individualmente ao abrir o modal de edição, não nesta query geral.
        const VEICULOS_FIELDS = `
            id, placa, modelo, marca, proprietario, classificacao, status,
            tipo_combustivel, cor, ano_fabricacao, ano_modelo, renavam,
            chassi, numero_motor, codigo_fipe, valor_fipe_mes,
            nome_documento, drive_folder_url, canvas_url, cpf_cnpj, data_aquisicao_nf, data_saida_nf, fornecedor_aquisicao,
            vencimento_seguro, tipo_seguro, seguradora, numero_apolice, corretor_seguro,
            valor_premio, valor_franquia, parcelas_pagamento, forma_pagamento, forma_pagamento_seguro,
            proponente_seguro, proponente_seguro_cnpj, contato_seguro, endosso_proposta, ci_seguro,
            condutor_principal_id, motorista_alocado_id, motorista_alocado_2_id, status_alocacao,
            manutencao_oficina_id, manutencao_motivo, ignorar_media,
            inativo_motivo, inativo_data, inativo_beneficiario, inativo_valor,
            motoristas:condutor_principal_id(nome_completo, contato_whatsapp),
            motorista_alocado:motorista_alocado_id(nome_completo, contato_whatsapp),
            motorista_alocado_2:motorista_alocado_2_id(nome_completo, contato_whatsapp),
            veiculo_situacoes_log(id, data, descricao, prazo, created_at)
        `;

        const VEICULOS_FIELDS_FALLBACK = `
            id, placa, modelo, marca, proprietario, classificacao, status,
            tipo_combustivel, cor, ano_fabricacao, ano_modelo, renavam,
            chassi, numero_motor, codigo_fipe, valor_fipe_mes,
            nome_documento, drive_folder_url, canvas_url, cpf_cnpj, data_aquisicao_nf, data_saida_nf, fornecedor_aquisicao,
            vencimento_seguro, seguradora, numero_apolice, corretor_seguro,
            valor_premio, valor_franquia, parcelas_pagamento, forma_pagamento, forma_pagamento_seguro,
            proponente_seguro, proponente_seguro_cnpj, contato_seguro, endosso_proposta, ci_seguro,
            condutor_principal_id, motorista_alocado_id, status_alocacao,
            manutencao_oficina_id, manutencao_motivo, ignorar_media,
            inativo_motivo, inativo_data, inativo_beneficiario, inativo_valor,
            motoristas:condutor_principal_id(nome_completo, contato_whatsapp),
            motorista_alocado:motorista_alocado_id(nome_completo, contato_whatsapp),
            veiculo_situacoes_log(id, data, descricao)
        `;

        let data;
        let mainQuery = await client
            .from('veiculos')
            .select(VEICULOS_FIELDS)
            .order('placa', { ascending: true });

        if (mainQuery.error) {
            console.warn('Query principal com 2º condutor falhou (schema/relacionamento pendente). Executando fallback seguro...', mainQuery.error.message);
            const fallbackQuery = await client
                .from('veiculos')
                .select(VEICULOS_FIELDS_FALLBACK)
                .order('placa', { ascending: true });

            if (fallbackQuery.error) throw fallbackQuery.error;
            data = fallbackQuery.data;
        } else {
            data = mainQuery.data;
        }

        vehicles = data || [];

        // --- Injeção do KM Atual via View otimizada (1 única query no lugar do loop) ---
        try {
            // Tenta usar a view view_veiculo_km_atual (criada em 18_performance_views_indexes.sql)
            const { data: kmData, error: kmError } = await client
                .from('view_veiculo_km_atual')
                .select('veiculo_id, km_atual');

            if (!kmError && kmData && kmData.length > 0) {
                const kmMap = Object.fromEntries(kmData.map(r => [r.veiculo_id, parseFloat(r.km_atual) || 0]));
                vehicles.forEach(v => {
                    v.km_atual = kmMap[v.id] ?? v.km_atual ?? 0;
                });
                console.log('KM Atual injetado via view (1 query):', Object.keys(kmMap).length, 'vínculos.');
            } else if (kmError) {
                // Fallback: busca paginada caso a view ainda não exista
                console.warn('view_veiculo_km_atual não encontrada, usando fallback paginado. Execute sql/18_performance_views_indexes.sql no Supabase.');
                let allAbastecimentos = [];
                let from = 0;
                let finished = false;
                while (!finished) {
                    const { data: page, error: pageErr } = await client
                        .from('abastecimentos')
                        .select('veiculo_id, km_atual, data, horario')
                        .order('data', { ascending: true })
                        .order('horario', { ascending: true })
                        .range(from, from + 999);
                    if (pageErr || !page || page.length === 0) { finished = true; break; }
                    allAbastecimentos = allAbastecimentos.concat(page);
                    if (page.length < 1000) finished = true;
                    else from += 1000;
                }
                if (allAbastecimentos.length > 0) {
                    const kmMap = {};
                    allAbastecimentos.forEach(ab => {
                        kmMap[ab.veiculo_id] = parseFloat(ab.km_atual) || 0;
                    });
                    vehicles.forEach(v => { v.km_atual = kmMap[v.id] || v.km_atual || 0; });
                }
            }
        } catch (kmErr) {
            console.error('Falha na injeção de KM:', kmErr);
        }

        await fetchVehiclePendencias();
        renderAll();
    } catch (err) {
        console.error('Erro ao buscar veículos:', err);
    }
}

// --- Funções de Exportação e Importação ---

async function fetchFuelTypes() {
    if (!client) return;
    try {
        const { data, error } = await client
            .from('tipos_combustivel')
            .select('id, descricao, unidade')  // apenas campos usados no dropdown
            .order('descricao');
        if (error) throw error;
        fuelTypes = data || [];
        updateFuelTypeDropdown();
    } catch (err) {
        console.error('Erro ao buscar combustíveis:', err);
    }
}

const DEFAULT_FUEL_TYPES = ['DIESEL S-10', 'DIESEL COMUM', 'GASOLINA', 'ETANOL', 'GNV', 'FLEX', 'ELETRICO', 'HIBRIDO'];

function renderFuelTypeBadges(selectedList = []) {
    const container = document.getElementById('fuelTypeBadgesContainer');
    const hiddenInput = document.getElementById('addTipoCombustivel');

    if (Array.isArray(selectedList)) {
        selectedFuelTypes = selectedList.map(s => String(s).trim().toUpperCase()).filter(Boolean);
    }

    if (hiddenInput) {
        hiddenInput.value = selectedFuelTypes.join(', ');
    }

    if (!container) return;

    const available = [];
    const seen = new Set();

    if (Array.isArray(fuelTypes) && fuelTypes.length > 0) {
        fuelTypes.forEach(f => {
            const name = (f.descricao || f.nome || '').trim().toUpperCase();
            if (name && !seen.has(name)) {
                seen.add(name);
                available.push(name);
            }
        });
    }
    DEFAULT_FUEL_TYPES.forEach(name => {
        if (!seen.has(name)) {
            seen.add(name);
            available.push(name);
        }
    });

    selectedFuelTypes.forEach(name => {
        if (!seen.has(name)) {
            seen.add(name);
            available.push(name);
        }
    });

    container.innerHTML = available.map(tipo => {
        const isSelected = selectedFuelTypes.includes(tipo);
        return `<button type="button" class="fuel-badge-item ${isSelected ? 'active' : ''}" onclick="toggleFuelTypeBadge('${tipo}')">${tipo}</button>`;
    }).join('');
}

window.toggleFuelTypeBadge = function(tipo) {
    const cleanTipo = String(tipo).trim().toUpperCase();
    const idx = selectedFuelTypes.indexOf(cleanTipo);
    if (idx >= 0) {
        selectedFuelTypes.splice(idx, 1);
    } else {
        selectedFuelTypes.push(cleanTipo);
    }
    renderFuelTypeBadges(selectedFuelTypes);
};

function updateFuelTypeDropdown() {
    renderFuelTypeBadges(selectedFuelTypes);
}

function getFilteredVehicles() {
    const searchTerm = searchInput ? searchInput.value.toLowerCase() : '';
    const searchWords = searchTerm.split(/\s+/).filter(w => w);

    let filtered = vehicles.filter(v => {
        // Se filtro exclusivo de pendências estiver ativo:
        if (isVehPendenciasFilterActive && getVehiclePendenciasSummary(v.id).openCount === 0) {
            return false;
        }

        // Se filtro exclusivo de alertas estiver ativo:
        if (isVehicleAlertsFilterActive) {
            const alertInfo = getVehicleAlertInfo(v);
            if (!alertInfo) return false;
        } else {
            // Filtro por Status Operacional do Veículo (ATIVO / INATIVO / TODOS)
            if (typeof currentVehicleStatusFilter !== 'undefined') {
                if (currentVehicleStatusFilter === 'ATIVO') {
                    if (v.status === 'INATIVO') return false;
                } else if (currentVehicleStatusFilter === 'INATIVO') {
                    if (v.status !== 'INATIVO') return false;
                }
            }

            // Filtro por Classificação (Multi-seleção)
            if (typeof currentClassificationFilters !== 'undefined' && currentClassificationFilters.length > 0) {
                const effectiveClass = (v.classificacao && KNOWN_CLASSIFICATIONS.includes(v.classificacao))
                    ? v.classificacao
                    : 'OUTRO';
                if (!currentClassificationFilters.includes(effectiveClass)) return false;
            }
        }

        const searchableText = [
            v.placa,
            v.modelo,
            v.marca,
            v.chassi,
            v.motoristas?.nome_completo,
            v.motorista_alocado?.nome_completo,
            v.motorista_alocado_2?.nome_completo,
            v.status_alocacao,
            v.tipo_seguro,
            v.seguradora,
            v.numero_apolice,
            v.corretor_seguro
        ].map(val => (val || '').toLowerCase()).join(' ');

        return searchWords.every(word => searchableText.includes(word));
    });

    const sort = currentSort.vehicles;
    if (isVehicleAlertsFilterActive && sort.key === 'placa' && sort.dir === 'asc') {
        filtered.sort((a, b) => {
            const infoA = getVehicleAlertInfo(a);
            const infoB = getVehicleAlertInfo(b);
            const diffA = infoA ? infoA.diffDays : 9999;
            const diffB = infoB ? infoB.diffDays : 9999;
            if (diffA !== diffB) return diffA - diffB;
            return (a.placa || '').localeCompare(b.placa || '');
        });
    } else {
        sortVehiclesList(filtered, sort);
    }

    return filtered;
}

function getFilteredAllocations() {
    const searchTerm = searchInput ? searchInput.value.toLowerCase() : '';
    const activeVehicles = vehicles.filter(v => (v.status === 'ATIVO' || !v.status));

    const searchWords = searchTerm.split(/\s+/).filter(w => w);
    const filtered = activeVehicles.filter(v => {
        if (currentStatusFilters.length > 0) {
            let currentStatus = (v.status_alocacao || 'DISPONIVEL').toUpperCase();
            if (currentStatus === 'DISPONÍVEL') currentStatus = 'DISPONIVEL';

            const hasDriver = !!v.motorista_alocado_id || !!v.motorista_alocado_2_id;
            if (currentStatus === 'DISPONIVEL' && hasDriver) {
                currentStatus = 'ALOCADO';
            }

            if (!currentStatusFilters.includes(currentStatus)) return false;
        }

        const isMainStatus = ['GARAGEM', 'MANUTENCAO', 'DISPONIVEL'].includes((v.status_alocacao || '').toUpperCase());
        const d1Name = v.motorista_alocado ? v.motorista_alocado.nome_completo : null;
        const d2Name = v.motorista_alocado_2 ? v.motorista_alocado_2.nome_completo : null;

        let condutorAtual = '';
        if (d1Name && d2Name) {
            condutorAtual = `${d1Name} / ${d2Name}`;
        } else if (d1Name) {
            condutorAtual = d1Name;
        } else if (d2Name) {
            condutorAtual = d2Name;
        } else {
            condutorAtual = isMainStatus ? v.status_alocacao : 'DISPONÍVEL';
        }

        const searchableText = [
            v.placa,
            v.modelo,
            condutorAtual,
            d1Name,
            d2Name,
            v.chassi
        ].map(val => (val || '').toLowerCase()).join(' ');

        return searchWords.every(word => searchableText.includes(word));
    });

    const sort = currentSort.dashboard;
    filtered.sort((a, b) => {
        let valA, valB;
        if (sort.key === 'condutor') {
            valA = getVehicleAllocationDisplay(a).toLowerCase();
            valB = getVehicleAllocationDisplay(b).toLowerCase();
        } else if (typeof a[sort.key] === 'number') {
            valA = a[sort.key] || 0;
            valB = b[sort.key] || 0;
            return sort.dir === 'asc' ? valA - valB : valB - valA;
        } else {
            valA = (a[sort.key] || '').toString().toLowerCase();
            valB = (b[sort.key] || '').toString().toLowerCase();
        }
        const cmp = sort.dir === 'asc'
            ? valA.localeCompare(valB, 'pt-BR', { sensitivity: 'base' })
            : valB.localeCompare(valA, 'pt-BR', { sensitivity: 'base' });
        if (cmp !== 0) return cmp;
        return (a.placa || '').localeCompare(b.placa || '');
    });

    return filtered;
}

function exportAllocationsToExcel() {
    const filtered = getFilteredAllocations();
    if (filtered.length === 0) return alert('Nenhuma alocação encontrada com os filtros atuais.');

    const exportData = filtered.map(v => {
        const isMainStatus = ['GARAGEM', 'MANUTENCAO', 'DISPONIVEL'].includes((v.status_alocacao || '').toUpperCase());
        const d1Name = v.motorista_alocado ? v.motorista_alocado.nome_completo : null;
        const d2Name = v.motorista_alocado_2 ? v.motorista_alocado_2.nome_completo : null;

        let alocacaoAtual = '';
        if (d1Name && d2Name) {
            alocacaoAtual = `${d1Name} / 2º: ${d2Name}`;
        } else if (d1Name) {
            alocacaoAtual = d1Name;
        } else if (d2Name) {
            alocacaoAtual = d2Name;
        } else {
            alocacaoAtual = isMainStatus ? v.status_alocacao : 'DISPONÍVEL';
        }

        let whatsApp = [];
        if (v.motorista_alocado && v.motorista_alocado.contato_whatsapp) whatsApp.push(v.motorista_alocado.contato_whatsapp);
        if (v.motorista_alocado_2 && v.motorista_alocado_2.contato_whatsapp) whatsApp.push(v.motorista_alocado_2.contato_whatsapp);

        return {
            'Placa': v.placa,
            'Marca/Modelo': `${v.marca || ''} ${v.modelo}`.trim(),
            'KM Atual': v.km_atual || 0,
            'Alocação Atual': alocacaoAtual,
            'Oficina / Motivo': (v.status_alocacao === 'MANUTENCAO') ? `${v.fornecedores?.nome || v.manutencao_oficina_id || '-'} (${v.manutencao_motivo || '-'})` : '-',
            'WhatsApp Contato': whatsApp.join(' / ') || '-'
        };
    });

    const ws = XLSX.utils.json_to_sheet(exportData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Alocações_Frota");
    XLSX.writeFile(wb, `FrotaLink_Alocacoes_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

function exportAllocationsToPDF() {
    const filtered = getFilteredAllocations();
    if (filtered.length === 0) return alert('Nenhuma alocação encontrada com os filtros atuais.');

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF('l', 'mm', 'a4');

    const searchTerm = searchInput ? searchInput.value.trim() : '';

    doc.setFontSize(15);
    doc.text("Relatório de Alocações da Frota - FROTALINK", 14, 15);
    doc.setFontSize(9);
    doc.text(`Gerado em: ${new Date().toLocaleString('pt-BR')}`, 14, 21);

    let subTitle = `Total de veículos: ${filtered.length}`;
    if (currentStatusFilters.length > 0) subTitle += ` | Filtro Status: ${currentStatusFilters.join(', ')}`;
    if (searchTerm) subTitle += ` | Busca: "${searchTerm}"`;
    doc.text(subTitle, 14, 26);

    const head = [['Placa', 'Marca / Modelo', 'KM Atual', 'Alocação Atual', 'WhatsApp Contato']];
    const body = filtered.map(v => {
        const isMainStatus = ['GARAGEM', 'MANUTENCAO', 'DISPONIVEL'].includes((v.status_alocacao || '').toUpperCase());
        const d1Name = v.motorista_alocado ? v.motorista_alocado.nome_completo : null;
        const d2Name = v.motorista_alocado_2 ? v.motorista_alocado_2.nome_completo : null;

        let alocacaoAtual = '';
        if (d1Name && d2Name) {
            alocacaoAtual = `${d1Name} (2º: ${d2Name})`;
        } else if (d1Name) {
            alocacaoAtual = d1Name;
        } else if (d2Name) {
            alocacaoAtual = d2Name;
        } else {
            alocacaoAtual = isMainStatus ? v.status_alocacao : 'DISPONÍVEL';
        }

        if (v.status_alocacao === 'MANUTENCAO' && v.manutencao_motivo) {
            alocacaoAtual += ` [${v.manutencao_motivo}]`;
        }

        let whatsApp = [];
        if (v.motorista_alocado && v.motorista_alocado.contato_whatsapp) whatsApp.push(v.motorista_alocado.contato_whatsapp);
        if (v.motorista_alocado_2 && v.motorista_alocado_2.contato_whatsapp) whatsApp.push(v.motorista_alocado_2.contato_whatsapp);

        return [
            v.placa,
            `${v.marca || ''} ${v.modelo}`.trim(),
            (v.km_atual || 0).toLocaleString('pt-BR') + ' km',
            alocacaoAtual,
            whatsApp.join(' / ') || '-'
        ];
    });

    doc.autoTable({
        startY: 30,
        head: head,
        body: body,
        theme: 'striped',
        headStyles: { fillColor: [5, 150, 105] },
        styles: { fontSize: 9, cellPadding: 3 }
    });

    doc.save(`FrotaLink_Alocacoes_${new Date().toISOString().split('T')[0]}.pdf`);
}

// ─── DROPDOWN DO BOTÃO EXCEL ────────────────────────────────────────────────

function toggleExcelDropdown(e) {
    const menu = document.getElementById('excelDropdownMenu');
    if (!menu) return;
    const isOpen = menu.style.display === 'block';
    menu.style.display = isOpen ? 'none' : 'block';
    if (!isOpen) {
        // Fecha ao clicar fora
        setTimeout(() => {
            function closeOnOutside(ev) {
                const wrapper = document.getElementById('excelDropdownWrapper');
                if (wrapper && !wrapper.contains(ev.target)) {
                    menu.style.display = 'none';
                    document.removeEventListener('click', closeOnOutside);
                }
            }
            document.addEventListener('click', closeOnOutside);
        }, 10);
    }
    if (window.lucide) lucide.createIcons();
}

// ─── EXPORTAÇÃO EXCEL: DADOS FILTRADOS (colunas e veículos da tela) ─────────

function exportFleetToExcelFiltered() {
    if (typeof XLSX === 'undefined') { alert('Biblioteca Excel não carregada.'); return; }

    let filtered;
    let isManualSelection = false;

    if (selectedVehicleIds && selectedVehicleIds.size > 0) {
        filtered = vehicles.filter(v => selectedVehicleIds.has(String(v.id)));
        isManualSelection = true;
    } else {
        filtered = getFilteredVehicles();
    }

    if (filtered.length === 0) return alert('Nenhum veículo encontrado para exportação.');

    // Ordenar conforme a ordenação da tela
    sortVehiclesList(filtered, currentSort.vehicles);

    // Usar apenas as colunas visíveis na tela (exceto a coluna de Ações)
    const activeCols = getActiveCols('vehicles').filter(c => c.key !== 'actions');

    // Helper para mapear cada chave ao valor correto do veículo
    function colValue(v, key) {
        switch (key) {
            case 'placa': return v.placa || '-';
            case 'marca_modelo': return `${v.marca || ''} ${v.modelo || ''}`.trim() || '-';
            case 'proprietario': return v.proprietario || '-';
            case 'venc_seguro': return formatDate(v.vencimento_seguro);
            case 'tipo_seguro': return formatTipoSeguroLabel(v.tipo_seguro);
            case 'seguradora': return v.seguradora || '-';
            case 'numero_apolice': return v.numero_apolice || '-';
            case 'valor_premio': return v.valor_premio ? Number(v.valor_premio) : '-';
            case 'valor_franquia': return v.valor_franquia ? Number(v.valor_franquia) : '-';
            case 'forma_pagamento': return v.forma_pagamento || '-';
            case 'corretor_seguro': return v.corretor_seguro || '-';
            case 'proponente_seguro': return v.proponente_seguro || '-';
            case 'endosso_proposta': return v.endosso_proposta || '-';
            case 'ci_seguro': return v.ci_seguro || '-';
            case 'parcelas_pagamento': return v.parcelas_pagamento || '-';
            case 'classificacao': return v.classificacao || '-';
            case 'status': return v.status || 'ATIVO';
            case 'cor': return v.cor || '-';
            case 'ano_fabricacao': return v.ano_fabricacao || '-';
            case 'ano_modelo': return v.ano_modelo || '-';
            case 'renavam': return v.renavam || '-';
            case 'chassi': return v.chassi || '-';
            case 'numero_motor': return v.numero_motor || '-';
            case 'codigo_fipe': return v.codigo_fipe || '-';
            case 'valor_fipe_mes': return v.valor_fipe_mes ? Number(v.valor_fipe_mes) : '-';
            case 'nome_documento': return v.nome_documento || '-';
            case 'cpf_cnpj': return v.cpf_cnpj || '-';
            case 'condutor_principal': return v.motoristas ? v.motoristas.nome_completo : '-';
            case 'motorista_alocado': return getVehicleAllocationDisplay(v);
            case 'data_aquisicao_nf': return formatDate(v.data_aquisicao_nf);
            case 'data_saida_nf': return formatDate(v.data_saida_nf);
            case 'fornecedor_aquisicao': return v.fornecedor_aquisicao || '-';
            case 'tipo_combustivel': return v.tipo_combustivel || '-';
            default: return v[key] !== undefined && v[key] !== null ? v[key] : '-';
        }
    }

    // Gerar dados respeitando a ordem e visibilidade das colunas
    const exportData = filtered.map(v => {
        const row = {};
        activeCols.forEach(col => {
            row[col.label] = colValue(v, col.key);
        });
        return row;
    });

    const ws = XLSX.utils.json_to_sheet(exportData, { header: activeCols.map(c => c.label) });

    // Estilizar largura das colunas
    ws['!cols'] = activeCols.map(() => ({ wch: 20 }));

    const wb = XLSX.utils.book_new();
    const sheetName = isManualSelection ? 'Frota_Selecionados' : 'Frota_Filtrada';
    XLSX.utils.book_append_sheet(wb, ws, sheetName);
    const fileSuffix = isManualSelection ? 'Selecionados' : 'Filtrada';
    XLSX.writeFile(wb, `Frota_${fileSuffix}_${new Date().toISOString().split('T')[0]}.xlsx`);
}

// ─── EXPORTAÇÃO EXCEL: TODOS OS DADOS (todos os campos, sem filtro de colunas) ──

function exportFleetToExcelFull() {
    if (typeof XLSX === 'undefined') { alert('Biblioteca Excel não carregada.'); return; }

    let filtered;
    let isManualSelection = false;

    if (selectedVehicleIds && selectedVehicleIds.size > 0) {
        filtered = vehicles.filter(v => selectedVehicleIds.has(String(v.id)));
        isManualSelection = true;
    } else {
        filtered = getFilteredVehicles();
    }

    if (filtered.length === 0) return alert('Nenhum veículo encontrado para exportação.');

    sortVehiclesList(filtered, currentSort.vehicles);

    const exportData = filtered.map(v => ({
        'Placa': v.placa,
        'Marca': v.marca,
        'Modelo': v.modelo,
        'Status': v.status,
        'Proprietário': v.proprietario,
        'Classificação': v.classificacao,
        'Alocação Atual': getVehicleAllocationDisplay(v),
        'RENAVAM': v.renavam,
        'Chassi': v.chassi,
        'Nº Motor': v.numero_motor,
        'Ano Fabricação': v.ano_fabricacao,
        'Ano Modelo': v.ano_modelo,
        'Cor': v.cor,
        'Tipo Combustível': v.tipo_combustivel,
        'Tipo de Seguro': formatTipoSeguroLabel(v.tipo_seguro),
        'Seguradora': v.seguradora,
        'Venc. Seguro': formatDate(v.vencimento_seguro),
        'Proponente': v.proponente_seguro,
        'Corretor': v.corretor_seguro,
        'Nº Apólice': v.numero_apolice,
        'Endosso/Proposta': v.endosso_proposta,
        'CI Seguro': v.ci_seguro,
        'Valor Franquia': v.valor_franquia ? Number(v.valor_franquia) : '',
        'Valor Prêmio': v.valor_premio ? Number(v.valor_premio) : '',
        'Parcelas': v.parcelas_pagamento,
        'Forma Pagamento': v.forma_pagamento,
        'Código FIPE': v.codigo_fipe,
        'Valor FIPE': v.valor_fipe_mes ? Number(v.valor_fipe_mes) : '',
        'CPF/CNPJ Documento': v.cpf_cnpj,
        'Nome no Documento': v.nome_documento,
        'Condutor Principal': v.motoristas ? v.motoristas.nome_completo : '',
        'Fornecedor': v.fornecedor_aquisicao,
        'Data Aquisição': formatDate(v.data_aquisicao_nf),
        'Data Saída': formatDate(v.data_saida_nf),
    }));

    const ws = XLSX.utils.json_to_sheet(exportData);
    ws['!cols'] = Object.keys(exportData[0] || {}).map(() => ({ wch: 20 }));

    const wb = XLSX.utils.book_new();
    const sheetName = isManualSelection ? 'Frota_Selecionados_Full' : 'Frota_Completa';
    XLSX.utils.book_append_sheet(wb, ws, sheetName);
    const fileSuffix = isManualSelection ? 'Selecionados_Completo' : 'Completo';
    XLSX.writeFile(wb, `Frota_${fileSuffix}_${new Date().toISOString().split('T')[0]}.xlsx`);
}

// Alias mantido por compatibilidade (caso algum lugar ainda chame a função antiga)
function exportFleetToExcel() { exportFleetToExcelFiltered(); }

function exportFleetToPDF() {
    let filtered;
    let isManualSelection = false;

    if (selectedVehicleIds && selectedVehicleIds.size > 0) {
        filtered = vehicles.filter(v => selectedVehicleIds.has(String(v.id)));
        isManualSelection = true;
    } else {
        filtered = getFilteredVehicles();
    }

    if (filtered.length === 0) return alert('Nenhum veículo encontrado para exportação.');

    // Ordenar de acordo com a ordenação da tela
    const sort = currentSort.vehicles;
    sortVehiclesList(filtered, sort);

    const { jsPDF } = window.jspdf;

    // Obter colunas ativas na tela (removendo a coluna de ações)
    const activeCols = getActiveCols('vehicles').filter(c => c.key !== 'actions');

    // Determinar orientação baseada no número de colunas
    const doc = new jsPDF(activeCols.length > 7 ? 'l' : 'p', 'mm', 'a4');

    const searchTerm = searchInput ? searchInput.value.trim() : '';

    doc.setFontSize(16);
    doc.text("Relatório da Frota", 14, 18);
    doc.setFontSize(9);
    doc.text(`Gerado em: ${new Date().toLocaleString()}`, 14, 25);

    let subTitle = `Total: ${filtered.length} ${filtered.length === 1 ? 'veículo' : 'veículos'}`;
    if (isManualSelection) {
        subTitle += ` (Seleção manual de ${filtered.length} ${filtered.length === 1 ? 'item' : 'itens'})`;
        const distinctClasses = [...new Set(filtered.map(v => v.classificacao || 'OUTRO'))];
        if (distinctClasses.length > 0) subTitle += ` | Classificação: ${distinctClasses.join(', ')}`;
    } else {
        if (searchTerm) subTitle += ` | Busca: "${searchTerm}"`;
        if (isVehicleAlertsFilterActive) {
            subTitle += ` | Filtro: ALERTAS (Seguro a Vencer / Vencido)`;
        } else {
            if (typeof currentVehicleStatusFilter !== 'undefined') {
                subTitle += ` | Status: ${currentVehicleStatusFilter === 'ATIVO' ? 'Ativos' : (currentVehicleStatusFilter === 'INATIVO' ? 'Inativos' : 'Todos')}`;
            }
            if (typeof currentClassificationFilters !== 'undefined' && currentClassificationFilters.length > 0) {
                subTitle += ` | Filtro: ${currentClassificationFilters.join(', ')}`;
            }
        }
    }
    doc.text(subTitle, 14, 30);

    const head = [activeCols.map(c => c.label)];
    const body = filtered.map(v => {
        const alertInfo = getVehicleAlertInfo(v);
        return activeCols.map(col => {
            switch (col.key) {
                case 'placa': return v.placa;
                case 'marca_modelo': return `${v.marca || ''} ${v.modelo}`;
                case 'proprietario': return v.proprietario || '-';
                case 'venc_seguro': {
                    const dateStr = formatDate(v.vencimento_seguro);
                    if (!v.vencimento_seguro) return '-';
                    if (alertInfo) return `${dateStr} (${alertInfo.shortLabel})`;
                    return dateStr;
                }
                case 'tipo_seguro': return formatTipoSeguroLabel(v.tipo_seguro);
                case 'seguradora': return v.seguradora || '-';
                case 'numero_apolice': return v.numero_apolice || '-';
                case 'valor_premio': return v.valor_premio ? 'R$ ' + Number(v.valor_premio).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '-';
                case 'valor_franquia': return v.valor_franquia ? 'R$ ' + Number(v.valor_franquia).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '-';
                case 'forma_pagamento': return v.forma_pagamento || '-';
                case 'corretor_seguro': return v.corretor_seguro || '-';
                case 'classificacao': return v.classificacao || '-';
                case 'tipo_combustivel': return v.tipo_combustivel || '-';
                case 'status': return v.status || 'ATIVO';
                case 'cor': return v.cor || '-';
                case 'ano_fabricacao': return v.ano_fabricacao || '-';
                case 'ano_modelo': return v.ano_modelo || '-';
                case 'renavam': return v.renavam || '-';
                case 'chassi': return v.chassi || '-';
                case 'codigo_fipe': return v.codigo_fipe || '-';
                case 'condutor_principal': return v.motoristas ? v.motoristas.nome_completo : '-';
                case 'motorista_alocado':
                    return getVehicleAllocationDisplay(v);
                case 'data_aquisicao_nf': return formatDate(v.data_aquisicao_nf);
                case 'data_saida_nf': return formatDate(v.data_saida_nf);
                case 'numero_motor': return v.numero_motor || '-';
                case 'proponente_seguro': return v.proponente_seguro || '-';
                case 'endosso_proposta': return v.endosso_proposta || '-';
                case 'ci_seguro': return v.ci_seguro || '-';
                case 'parcelas_pagamento': return v.parcelas_pagamento || '-';
                case 'valor_fipe_mes': return v.valor_fipe_mes ? 'R$ ' + Number(v.valor_fipe_mes).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '-';
                case 'nome_documento': return v.nome_documento || '-';
                case 'cpf_cnpj': return v.cpf_cnpj || '-';
                case 'fornecedor_aquisicao': return v.fornecedor_aquisicao || '-';
                default: return '-';
            }
        });
    });

    doc.autoTable({
        startY: 34,
        head: head,
        body: body,
        theme: 'striped',
        headStyles: { fillColor: [79, 70, 229] },
        styles: { fontSize: 8, cellPadding: 2 }
    });

    const fileSuffix = isManualSelection ? "Selecionados" : "Filtrada";
    doc.save(`Frota_${fileSuffix}_${new Date().toISOString().split('T')[0]}.pdf`);
}

function exportDriversToExcel() {
    if (drivers.length === 0) return alert('Não há motoristas para exportar.');

    let dataToExport = drivers.filter(d => {
        if (typeof currentDriverStatusFilter !== 'undefined') {
            if (currentDriverStatusFilter === 'ATIVO') {
                if (d.status === 'INATIVO') return false;
            } else if (currentDriverStatusFilter === 'INATIVO') {
                if (d.status !== 'INATIVO') return false;
            }
        }
        return true;
    });

    const exportData = dataToExport.map(d => ({
        'Nome Completo': d.nome_completo,
        'Tipo': (d.is_pj || d.pj_cnpj) ? 'PJ' : 'PF',
        'Razão Social (PJ)': d.pj_razao_social || '',
        'CNPJ (PJ)': maskCnpjDriver(d.pj_cnpj) || '',
        'Nome Fantasia (PJ)': d.pj_nome_fantasia || '',
        'IE (PJ)': d.pj_inscricao_estadual || '',
        'E-mail PJ': d.pj_email || '',
        'PIX (PJ)': d.pj_pix || '',
        'CPF': d.cpf || '',
        'Idade': calcAge(d.data_nascimento),
        'Data Nascimento': formatDate(d.data_nascimento),
        'WhatsApp': d.contato_whatsapp || '',
        'Registro CNH': d.registro_cnh || '',
        'Categoria CNH': d.categoria_cnh || '',
        'Vencimento CNH': formatDate(d.vencimento_cnh),
        'Status': d.status || 'ATIVO',
        'Motivo Inativação': d.inativo_motivo || '',
        'Data Inativação': formatDate(d.inativo_data) || '',
        'Obs Inativação': d.inativo_obs || ''
    }));

    const ws = XLSX.utils.json_to_sheet(exportData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Equipe_Completa");
    XLSX.writeFile(wb, `Equipe_Veritas_${new Date().toLocaleDateString()}.xlsx`);
}

function exportDriversToPDF() {
    if (drivers.length === 0) return alert('Não há motoristas para exportar.');

    const { jsPDF } = window.jspdf;

    // 1. Aplicar a mesma filtragem da visualização
    const searchTerm = searchInput.value.toLowerCase();
    const searchWords = searchTerm.split(/\s+/).filter(w => w);
    let filtered = drivers.filter(d => {
        if (typeof currentDriverStatusFilter !== 'undefined') {
            if (currentDriverStatusFilter === 'ATIVO') {
                if (d.status === 'INATIVO') return false;
            } else if (currentDriverStatusFilter === 'INATIVO') {
                if (d.status !== 'INATIVO') return false;
            }
        }
        const searchableText = [
            d.nome_completo,
            d.cpf,
            d.registro_cnh,
            d.pj_razao_social,
            d.pj_cnpj,
            d.pj_nome_fantasia
        ].map(val => (val || '').toLowerCase()).join(' ');

        return searchWords.every(word => searchableText.includes(word));
    });

    // 2. Aplicar a mesma ordenação
    const sort = currentSort.drivers;
    filtered.sort((a, b) => {
        let valA, valB;
        if (sort.key === 'idade') {
            valA = a.data_nascimento || '';
            valB = b.data_nascimento || '';
            if (valA > valB) return sort.dir === 'asc' ? -1 : 1;
            if (valA < valB) return sort.dir === 'asc' ? 1 : -1;
        } else if (sort.key === 'vinculos_seguro') {
            valA = vehicles.filter(v => v.condutor_principal_id === a.id).length;
            valB = vehicles.filter(v => v.condutor_principal_id === b.id).length;
            if (valA < valB) return sort.dir === 'asc' ? -1 : 1;
            if (valA > valB) return sort.dir === 'asc' ? 1 : -1;
        } else {
            valA = (a[sort.key] || '').toString().toLowerCase();
            valB = (b[sort.key] || '').toString().toLowerCase();
        }
        if (valA < valB) return sort.dir === 'asc' ? -1 : 1;
        if (valA > valB) return sort.dir === 'asc' ? 1 : -1;
        return 0;
    });

    // 3. Obter colunas ativas (removendo ações)
    const activeCols = getActiveCols('drivers').filter(c => c.key !== 'actions');

    // Determinar orientação
    const doc = new jsPDF(activeCols.length > 7 ? 'l' : 'p', 'mm', 'a4');

    doc.setFontSize(18);
    doc.text("Relatório de Equipe - VERITAS", 14, 20);
    doc.setFontSize(10);
    doc.text(`Gerado em: ${new Date().toLocaleString()}`, 14, 28);
    if (searchTerm) {
        doc.text(`Filtro aplicado: "${searchTerm}"`, 14, 33);
    }

    const head = [activeCols.map(c => c.label)];
    const body = filtered.map(d => {
        const vinculosCount = vehicles.filter(v => v.condutor_principal_id === d.id).length;
        return activeCols.map(col => {
            switch (col.key) {
                case 'nome_completo': return d.nome_completo;
                case 'cpf': return d.cpf || '-';
                case 'tipo_contrato': return (d.is_pj || d.pj_cnpj) ? 'PJ' : 'PF';
                case 'pj_razao_social': return d.pj_razao_social || '-';
                case 'pj_cnpj': return maskCnpjDriver(d.pj_cnpj) || '-';
                case 'pj_nome_fantasia': return d.pj_nome_fantasia || '-';
                case 'pj_pix': return d.pj_pix || '-';
                case 'cnh_cat': return `${d.registro_cnh || '-'} (${d.categoria_cnh || '-'})`;
                case 'vencimento_cnh': return formatDate(d.vencimento_cnh);
                case 'idade': return calcAge(d.data_nascimento);
                case 'vinculos_seguro': return `${vinculosCount} veícs.`;
                case 'contato_whatsapp': return d.contato_whatsapp || '-';
                case 'data_nascimento': return formatDate(d.data_nascimento);
                case 'status': return d.status || 'ATIVO';
                default: return '-';
            }
        });
    });

    doc.autoTable({
        startY: searchTerm ? 38 : 35,
        head: head,
        body: body,
        theme: 'striped',
        headStyles: { fillColor: [79, 70, 229] },
        styles: { fontSize: 9, cellPadding: 2 }
    });

    doc.save(`Equipe_Veritas_${new Date().toISOString().split('T')[0]}.pdf`);
}

function importFleetFromExcel(input) {
    if (!isAdmin) return alert('Modo Edição deve estar ativo para importar dados.');

    const file = input.files[0];
    if (!file || !client) return;

    const reader = new FileReader();
    reader.onload = async (e) => {
        try {
            const data = new Uint8Array(e.target.result);
            const workbook = XLSX.read(data, { type: 'array' });
            const firstSheetName = workbook.SheetNames[0];
            const worksheet = workbook.Sheets[firstSheetName];
            const jsonData = XLSX.utils.sheet_to_json(worksheet);

            if (jsonData.length === 0) return alert('O arquivo está vazio.');

            // Mapear colunas do Excel para o Banco (exemplo básico)
            const vehiclesToInsert = jsonData.map(row => ({
                placa: (row['Placa'] || row['placa'] || '').toUpperCase(),
                modelo: row['Modelo'] || row['modelo'] || 'Não Informado',
                marca: row['Marca'] || row['marca'] || '',
                proprietario: row['Proprietário'] || row['proprietario'] || '',
                status: 'ATIVO',
                classificacao: 'CASA'
            })).filter(v => v.placa !== '');

            console.log('Importando:', vehiclesToInsert);

            const { error } = await client.from('veiculos').upsert(vehiclesToInsert, { onConflict: 'placa' });

            if (error) throw error;

            alert(`${vehiclesToInsert.length} veículos importados/atualizados com sucesso!`);
            fetchVehicles();
        } catch (err) {
            console.error('Erro na importação:', err);
            alert('Falha ao importar Excel. Verifique se as colunas estão corretas (Placa, Modelo, Marca).');
        } finally {
            input.value = ''; // Reset input
        }
    };
    reader.readAsArrayBuffer(file);
}

// --- Handlers de Cadastro ---

async function handleAddVehicle(e) {
    e.preventDefault();
    if (!client) {
        alert('Supabase não configurado. Adicione sua URL e Key no topo do app.js');
        return;
    }

    const vehicleId = document.getElementById('addVehicleId').value;
    if (vehicleId && !canDo('frota_veiculos', 'edit')) {
        alert('Você não tem permissão para editar veículos.');
        return;
    }
    if (!vehicleId && !canDo('frota_veiculos', 'add')) {
        alert('Você não tem permissão para cadastrar novos veículos.');
        return;
    }

    const getVal = (id) => {
        const el = document.getElementById(id);
        return el && el.value.trim() !== '' ? el.value.trim() : null;
    };

    const getNum = (id) => {
        const val = document.getElementById(id).value;
        return val !== '' ? parseFloat(val) : 0;
    };

    const getInt = (id) => {
        const val = document.getElementById(id).value;
        return val !== '' ? parseInt(val) : null;
    };

    // Pega a placa ou gera erro se nula
    const rawPlaca = getVal('addPlaca');
    if (!rawPlaca) {
        alert('A Placa é obrigatória para o cadastro.');
        return;
    }

    const vehicleData = {
        placa: rawPlaca.toUpperCase(),
        renavam: getVal('addRenavam'),
        proprietario: getVal('addProprietario'),
        classificacao: getVal('addClassificacao'),
        tipo_combustivel: (selectedFuelTypes && selectedFuelTypes.length > 0) ? selectedFuelTypes.join(', ') : (getVal('addTipoCombustivel') || 'DIESEL S-10'),
        tipo_seguro: getVal('addTipoSeguro'),
        seguradora: getVal('addSeguradora'),
        vencimento_seguro: getVal('addVencimentoSeguro'),
        proponente_seguro: getVal('addProponenteSeguro'),
        proponente_seguro_cnpj: getVal('addProponenteSeguroCnpj'),
        contato_seguro: getVal('addContatoSeguro'),
        condutor_principal_id: getVal('addCondutorPrincipalId'),
        corretor_seguro: getVal('addCorretorSeguro'),
        numero_apolice: getVal('addNumeroApolice'),
        endosso_proposta: getVal('addEndosso'),
        ci_seguro: getVal('addCiSeguro'),
        valor_franquia: getNum('addValorFranquia'),
        valor_premio: getNum('addValorPremio'),
        forma_pagamento: getVal('addFormaPagamento'),
        forma_pagamento_seguro: getVal('addFormaPagamento'),
        parcelas_pagamento: getInt('addParcelas'),
        nome_documento: getVal('addNomeDocumento'),
        drive_folder_url: getVal('addDriveFolderUrl'),
        canvas_url: getVal('addCanvasUrl'),
        cpf_cnpj: getVal('addCpfCnpj'),
        codigo_fipe: getVal('addCodigoFipe'),
        valor_fipe_mes: getNum('addValorFipeMes'),
        chassi: getVal('addChassi'),
        numero_motor: getVal('addNumeroMotor'),
        ano_fabricacao: getInt('addAnoFabricacao'),
        ano_modelo: getInt('addAnoModelo'),
        marca: getVal('addMarca'),
        modelo: getVal('addModelo') || 'Sem Modelo', // Deixar pelo menos um nome pra tabela
        cor: getVal('addCor'),
        data_aquisicao_nf: getVal('addDataAquisicaoNF'),
        data_saida_nf: getVal('addDataSaidaNF'),
        fornecedor_aquisicao: getVal('addFornecedorAquisicao'),
        status: getVal('addStatus') || 'ATIVO',
        inativo_motivo: getVal('addStatus') === 'INATIVO' ? getVal('addInativoMotivo') : null,
        inativo_data: getVal('addStatus') === 'INATIVO' ? getVal('addInativoData') : null,
        inativo_beneficiario: getVal('addStatus') === 'INATIVO' ? getVal('addInativoBeneficiario') : null,
        inativo_valor: getVal('addStatus') === 'INATIVO' ? getNum('addInativoValor') : null,
        ignorar_media: document.getElementById('addIgnorarMedia').checked
    };

    if (vehicleData.status === 'INATIVO' && !vehicleData.inativo_motivo) {
        alert('Por favor, informe o Motivo da Inativação do veículo.');
        const motEl = document.getElementById('addInativoMotivo');
        if (motEl) motEl.focus();
        return;
    }

    console.log('Tentando salvar veículo:', vehicleData);

    try {
        const id = document.getElementById('addVehicleId').value;
        let result;
        let usedFallbackNoTipoSeguro = false;

        if (id) {
            // Update
            result = await client.from('veiculos').update(vehicleData).eq('id', id);
        } else {
            // Insert
            result = await client.from('veiculos').insert([vehicleData]);
        }

        if (result.error && isMissingMaintLogColError(result.error)) {
            usedFallbackNoTipoSeguro = true;
            console.warn('Coluna tipo_seguro ainda não disponível no schema. Salvando sem tipo_seguro (execute sql/58_frota_prazo_e_tipo_seguro.sql):', result.error.message);
            const fallbackVehicleData = { ...vehicleData };
            delete fallbackVehicleData.tipo_seguro;
            result = id
                ? await client.from('veiculos').update(fallbackVehicleData).eq('id', id)
                : await client.from('veiculos').insert([fallbackVehicleData]);
        }

        if (result.error) throw result.error;

        if (window.registrarLog) {
            if (id) {
                window.registrarLog('frota', 'ALTERAÇÃO', `Atualizou veículo de placa ${vehicleData.placa}`);
            } else {
                window.registrarLog('frota', 'INCLUSÃO', `Cadastrou novo veículo de placa ${vehicleData.placa}`);
            }
        }

        closeAddModal();
        fetchVehicles();
        if (usedFallbackNoTipoSeguro) {
            alert((id ? 'Veículo atualizado!' : 'Veículo cadastrado!') + '\n\nAviso: execute sql/58_frota_prazo_e_tipo_seguro.sql no Supabase para gravar o campo Tipo de Seguro.');
        } else {
            alert(id ? 'Veículo atualizado!' : 'Veículo cadastrado!');
        }
    } catch (err) {
        console.error('Falha na operação:', err);
        alert('Erro ao cadastrar veículo: ' + (err.message || 'Verifique o console (F12) para detalhes.'));
    }
}

async function handleAddDriver(e) {
    e.preventDefault();
    if (!client) return;

    const driverId = document.getElementById('driverId').value;
    if (driverId && !canDo('frota_motoristas', 'edit')) {
        alert('Você não tem permissão para editar motoristas.');
        return;
    }
    if (!driverId && !canDo('frota_motoristas', 'add')) {
        alert('Você não tem permissão para cadastrar novos motoristas.');
        return;
    }

    const getVal = (id) => {
        const el = document.getElementById(id);
        return el && el.value.trim() !== '' ? el.value.trim() : null;
    };

    const nome = getVal('driverNome');
    if (!nome) {
        alert('O Nome Completo é necessário.');
        return;
    }

    const driverStatusVal = getVal('driverStatus') || 'ATIVO';
    const inativoMotivoVal = driverStatusVal === 'INATIVO' ? getVal('driverInativoMotivo') : null;
    const inativoDataVal = driverStatusVal === 'INATIVO' ? getVal('driverInativoData') : null;
    const inativoObsVal = driverStatusVal === 'INATIVO' ? getVal('driverInativoObs') : null;

    if (driverStatusVal === 'INATIVO' && !inativoMotivoVal) {
        alert('Por favor, selecione o Motivo da Inativação do motorista.');
        const motEl = document.getElementById('driverInativoMotivo');
        if (motEl) motEl.focus();
        return;
    }

    const isPj = document.getElementById('driverIsPj')?.value === 'true';
    const pjRazao = getVal('driverPjRazaoSocial');
    const pjCnpj = getVal('driverPjCnpj');

    if (isPj) {
        if (!pjRazao) {
            alert('A Razão Social é obrigatória quando a opção Pessoa Jurídica está habilitada.');
            const rEl = document.getElementById('driverPjRazaoSocial');
            if (rEl) rEl.focus();
            return;
        }
        if (!pjCnpj) {
            alert('O CNPJ é obrigatório quando a opção Pessoa Jurídica está habilitada.');
            const cEl = document.getElementById('driverPjCnpj');
            if (cEl) cEl.focus();
            return;
        }
    }

    const driverData = {
        nome_completo: nome,
        contato_whatsapp: getVal('driverWhats'),
        cpf: getVal('driverCpf'),
        registro_cnh: getVal('driverCnh'),
        vencimento_cnh: getVal('driverCnhVenc'),
        categoria_cnh: getVal('driverCategoria'),
        data_nascimento: getVal('driverNascimento'),
        status: driverStatusVal,
        inativo_motivo: inativoMotivoVal,
        inativo_data: inativoDataVal,
        inativo_obs: inativoObsVal,
        is_pj: isPj,
        pj_razao_social: isPj ? pjRazao : null,
        pj_cnpj: isPj ? pjCnpj : null,
        pj_nome_fantasia: isPj ? getVal('driverPjNomeFantasia') : null,
        pj_inscricao_estadual: isPj ? getVal('driverPjIE') : null,
        pj_email: isPj ? getVal('driverPjEmail') : null,
        pj_pix: isPj ? getVal('driverPjPix') : null
    };

    console.log('Tentando salvar motorista:', driverData);

    try {
        const id = document.getElementById('driverId').value;
        let result;
        let savedDriverId = id;

        if (id) {
            // Update
            result = await client.from('motoristas').update(driverData).eq('id', id);
        } else {
            // Insert
            result = await client.from('motoristas').insert([driverData]).select('id').single();
            if (!result.error && result.data?.id) savedDriverId = result.data.id;
        }

        if (result.error) throw result.error;

        if (savedDriverId) {
            if (pendingDriverEditPhotoFile) {
                try {
                    await uploadDriverPhotoFile(savedDriverId, pendingDriverEditPhotoFile);
                } catch (pErr) {
                    alert('Condutor salvo, mas houve aviso na foto: ' + (pErr.message || pErr));
                }
            } else if (pendingDriverEditRemovePhoto && id) {
                try {
                    await removeDriverPhotoFromDb(savedDriverId);
                } catch (rErr) {
                    console.warn('Aviso ao remover foto:', rErr);
                }
            }
        }

        if (window.registrarLog) {
            if (id) {
                window.registrarLog('frota', 'ALTERAÇÃO', `Atualizou cadastro do motorista ${driverData.nome_completo}`);
            } else {
                window.registrarLog('frota', 'INCLUSÃO', `Cadastrou novo motorista ${driverData.nome_completo}`);
            }
        }

        closeDriverModal();
        fetchDrivers();
        alert(id ? 'Motorista atualizado com sucesso!' : 'Motorista cadastrado com sucesso!');
    } catch (err) {
        console.error('Falha na operação:', err);
        alert('Erro ao salvar motorista: ' + (err.message || 'Erro de conexão ou CPF duplicado.'));
    }
}

// --- Funções de Exclusão ---
async function deleteVehicle(id) {
    if (!canDo('frota_veiculos', 'delete')) { alert('Você não tem permissão para excluir veículos.'); return; }
    if (!confirm('Deseja realmente excluir este veículo? Esta ação não pode ser desfeita.')) return;

    try {
        const v = vehicles.find(item => item.id === id);
        const placa = v ? v.placa : id;
        const { error } = await client.from('veiculos').delete().eq('id', id);
        if (error) throw error;

        if (window.registrarLog) {
            window.registrarLog('frota', 'EXCLUSÃO', `Excluiu veículo de placa ${placa}`);
        }

        alert('Veículo excluído com sucesso!');
        fetchVehicles();
    } catch (err) {
        alert('Erro ao excluir: ' + err.message);
    }
}

async function deleteDriver(id) {
    if (!canDo('frota_motoristas', 'delete')) { alert('Você não tem permissão para excluir motoristas.'); return; }
    if (!confirm('Deseja realmente excluir este motorista?')) return;

    try {
        const d = drivers.find(item => item.id === id);
        const nome = d ? d.nome_completo : id;
        const { error } = await client.from('motoristas').delete().eq('id', id);
        if (error) throw error;

        if (window.registrarLog) {
            window.registrarLog('frota', 'EXCLUSÃO', `Excluiu motorista ${nome}`);
        }

        alert('Motorista excluído com sucesso!');
        fetchDrivers();
    } catch (err) {
        alert('Erro ao excluir: Verifique se ele não está vinculado a algum veículo.');
    }
}

// --- Funções de Edição (Preenchimento) ---
function editVehicle(id) {
    const v = vehicles.find(item => item.id === id);
    if (!v) return;

    document.getElementById('vehicleModalTitle').innerText = 'Editar Veículo';
    document.getElementById('addVehicleId').value = v.id;
    document.getElementById('addPlaca').value = v.placa;
    document.getElementById('addRenavam').value = v.renavam || '';
    document.getElementById('addProprietario').value = v.proprietario || '';
    document.getElementById('addClassificacao').value = v.classificacao || 'CASA';
    document.getElementById('addTipoCombustivel').value = v.tipo_combustivel || 'DIESEL S-10';

    // Combustíveis Múltiplos
    const currentFuels = v.tipo_combustivel ? v.tipo_combustivel.split(',').map(s => s.trim().toUpperCase()).filter(Boolean) : [];
    renderFuelTypeBadges(currentFuels);

    // Seguradora e Contato Dinâmicos (sempre prioriza o contato atualizado do cadastro da seguradora)
    const tipoSeguroEl = document.getElementById('addTipoSeguro');
    if (tipoSeguroEl) tipoSeguroEl.value = v.tipo_seguro || '';
    updateSeguradoraDropdown(v.seguradora || '');
    const contatoInput = document.getElementById('addContatoSeguro');
    if (contatoInput) {
        const contatoAtualizado = getSeguradoraContatoForVehicle(v.seguradora, v.contato_seguro);
        contatoInput.value = contatoAtualizado ? maskContato0800Dynamic(contatoAtualizado) : '';
    }

    document.getElementById('addVencimentoSeguro').value = v.vencimento_seguro || '';
    document.getElementById('addProponenteSeguro').value = v.proponente_seguro || '';
    if (document.getElementById('addProponenteSeguroCnpj')) {
        document.getElementById('addProponenteSeguroCnpj').value = maskCpfCnpjDynamic(v.proponente_seguro_cnpj || '');
    }
    document.getElementById('addCondutorPrincipalId').value = v.condutor_principal_id || '';
    document.getElementById('addCorretorSeguro').value = v.corretor_seguro || '';
    document.getElementById('addNumeroApolice').value = v.numero_apolice || '';
    document.getElementById('addEndosso').value = v.endosso_proposta || '';
    document.getElementById('addCiSeguro').value = v.ci_seguro || '';
    document.getElementById('addValorFranquia').value = v.valor_franquia || 0;
    document.getElementById('addValorPremio').value = v.valor_premio || 0;

    // Formas de Pagamento Dinâmicas
    updateSeguroFormaPagamentoDropdown(v.forma_pagamento_seguro || v.forma_pagamento || '');

    document.getElementById('addParcelas').value = v.parcelas_pagamento || 0;
    document.getElementById('addNomeDocumento').value = v.nome_documento || '';
    document.getElementById('addDriveFolderUrl').value = v.drive_folder_url || '';
    if (document.getElementById('addCanvasUrl')) document.getElementById('addCanvasUrl').value = v.canvas_url || '';
    document.getElementById('addCpfCnpj').value = maskCpfCnpjDynamic(v.cpf_cnpj || '');
    document.getElementById('addCodigoFipe').value = v.codigo_fipe || '';
    document.getElementById('addValorFipeMes').value = v.valor_fipe_mes || 0;
    document.getElementById('addChassi').value = v.chassi || '';
    document.getElementById('addNumeroMotor').value = v.numero_motor || '';
    document.getElementById('addAnoFabricacao').value = v.ano_fabricacao || '';
    document.getElementById('addAnoModelo').value = v.ano_modelo || '';

    // Marcas Dinâmicas
    updateMarcaDropdown(v.marca || '');

    document.getElementById('addModelo').value = v.modelo || '';
    document.getElementById('addCor').value = v.cor || 'BRANCO';
    document.getElementById('addDataAquisicaoNF').value = v.data_aquisicao_nf || '';
    document.getElementById('addDataSaidaNF').value = v.data_saida_nf || '';
    document.getElementById('addFornecedorAquisicao').value = v.fornecedor_aquisicao || '';
    document.getElementById('addStatus').value = v.status || 'ATIVO';
    document.getElementById('addInativoMotivo').value = v.inativo_motivo || '';
    document.getElementById('addInativoData').value = v.inativo_data || '';
    document.getElementById('addInativoBeneficiario').value = v.inativo_beneficiario || '';
    document.getElementById('addInativoValor').value = v.inativo_valor || '';
    toggleInativoFields();
    calcularValorParcela();
    document.getElementById('addIgnorarMedia').checked = v.ignorar_media || false;

    addModal.style.display = 'flex';
}

// --- Máscaras Visuais para Cadastro de Motoristas ---
function maskTelefoneDriver(val) {
    if (!val) return '';
    const digits = val.toString().replace(/\D/g, '').slice(0, 11);
    if (digits.length <= 2) return digits ? `(${digits}` : '';
    if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
    if (digits.length <= 10) return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
}

function maskCpfDriver(val) {
    if (!val) return '';
    const digits = val.toString().replace(/\D/g, '').slice(0, 11);
    if (digits.length <= 3) return digits;
    if (digits.length <= 6) return `${digits.slice(0, 3)}.${digits.slice(3)}`;
    if (digits.length <= 9) return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6)}`;
    return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
}

function maskCnhDriver(val) {
    if (!val) return '';
    return val.toString().replace(/\D/g, '').slice(0, 11);
}

function maskCnpjDriver(val) {
    if (!val) return '';
    const digits = val.toString().replace(/\D/g, '').slice(0, 14);
    if (digits.length <= 2) return digits;
    if (digits.length <= 5) return `${digits.slice(0, 2)}.${digits.slice(2)}`;
    if (digits.length <= 8) return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5)}`;
    if (digits.length <= 12) return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8)}`;
    return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12)}`;
}

function initDriverMasks() {
    const whatsInput = document.getElementById('driverWhats');
    const cpfInput = document.getElementById('driverCpf');
    const cnhInput = document.getElementById('driverCnh');
    const cnpjInput = document.getElementById('driverPjCnpj');

    if (whatsInput) {
        whatsInput.addEventListener('input', (e) => {
            e.target.value = maskTelefoneDriver(e.target.value);
        });
    }
    if (cpfInput) {
        cpfInput.addEventListener('input', (e) => {
            e.target.value = maskCpfDriver(e.target.value);
        });
    }
    if (cnhInput) {
        cnhInput.addEventListener('input', (e) => {
            e.target.value = maskCnhDriver(e.target.value);
        });
    }
    if (cnpjInput) {
        cnpjInput.addEventListener('input', (e) => {
            e.target.value = maskCnpjDriver(e.target.value);
        });
    }
}

function editDriver(id) {
    const d = drivers.find(item => item.id === id);
    if (!d) return;

    document.getElementById('driverModalTitle').innerText = 'Editar Motorista';
    document.getElementById('driverId').value = d.id;
    document.getElementById('driverNome').value = d.nome_completo;
    document.getElementById('driverWhats').value = maskTelefoneDriver(d.contato_whatsapp || '');
    document.getElementById('driverCpf').value = maskCpfDriver(d.cpf || '');
    document.getElementById('driverCnh').value = maskCnhDriver(d.registro_cnh || '');
    document.getElementById('driverCnhVenc').value = d.vencimento_cnh || '';
    document.getElementById('driverCategoria').value = d.categoria_cnh || 'B';
    document.getElementById('driverNascimento').value = d.data_nascimento || '';
    document.getElementById('driverStatus').value = d.status || 'ATIVO';
    document.getElementById('driverInativoMotivo').value = d.inativo_motivo || '';
    document.getElementById('driverInativoData').value = d.inativo_data || '';
    document.getElementById('driverInativoObs').value = d.inativo_obs || '';
    toggleDriverInativoFields();

    const isPj = !!(d.is_pj || d.pj_cnpj || d.pj_razao_social);
    document.getElementById('driverIsPj').value = isPj ? 'true' : 'false';
    document.getElementById('driverPjRazaoSocial').value = d.pj_razao_social || '';
    document.getElementById('driverPjCnpj').value = maskCnpjDriver(d.pj_cnpj || '');
    document.getElementById('driverPjNomeFantasia').value = d.pj_nome_fantasia || '';
    document.getElementById('driverPjIE').value = d.pj_inscricao_estadual || '';
    document.getElementById('driverPjEmail').value = d.pj_email || '';
    document.getElementById('driverPjPix').value = d.pj_pix || '';
    toggleDriverPjFields(isPj);

    pendingDriverEditPhotoFile = null;
    pendingDriverEditRemovePhoto = false;
    const edPhotoInp = document.getElementById('driverEditPhotoInput');
    if (edPhotoInp) edPhotoInp.value = '';
    renderDriverEditPhotoPreview(d, null);

    calculateAge();
    driverModal.style.display = 'flex';
}

// --- Modal Helpers ---

function toggleDriverPjSwitch() {
    const sw = document.getElementById('driverPjToggle');
    const newState = sw ? !sw.classList.contains('active') : false;
    toggleDriverPjFields(newState);
}
window.toggleDriverPjSwitch = toggleDriverPjSwitch;

function toggleDriverPjFields(forcedState) {
    const sw = document.getElementById('driverPjToggle');
    const input = document.getElementById('driverIsPj');
    const container = document.getElementById('driverPjFields');
    const isPj = typeof forcedState === 'boolean' ? forcedState : (input ? input.value === 'true' : false);

    if (sw) sw.classList.toggle('active', isPj);
    if (input) input.value = isPj ? 'true' : 'false';
    if (container) {
        container.style.display = isPj ? 'block' : 'none';
    }
    if (window.lucide) lucide.createIcons();
}
window.toggleDriverPjFields = toggleDriverPjFields;

function toggleDriverInativoFields() {
    const statusSelect = document.getElementById('driverStatus');
    const inativoFields = document.getElementById('driverInativoFields');
    if (statusSelect && inativoFields) {
        if (statusSelect.value === 'INATIVO') {
            inativoFields.style.display = 'block';
        } else {
            inativoFields.style.display = 'none';
            document.getElementById('driverInativoMotivo').value = '';
            document.getElementById('driverInativoData').value = '';
            document.getElementById('driverInativoObs').value = '';
        }
        if (window.lucide) lucide.createIcons();
    }
}
window.toggleDriverInativoFields = toggleDriverInativoFields;

function toggleInativoFields() {
    const statusSelect = document.getElementById('addStatus');
    const inativoFields = document.getElementById('inativoFields');
    if (statusSelect && inativoFields) {
        if (statusSelect.value === 'INATIVO') {
            inativoFields.style.display = 'block';
        } else {
            inativoFields.style.display = 'none';
            // Clear values when not inactive
            document.getElementById('addInativoMotivo').value = '';
            document.getElementById('addInativoData').value = '';
            document.getElementById('addInativoBeneficiario').value = '';
            document.getElementById('addInativoValor').value = '';
        }
    }
}

/**
 * 📊 Calcula Valor por Parcela = Valor Prêmio / Qtd. Parcelas (Seguro)
 */
function calcularValorParcela() {
    const premio = parseFloat(document.getElementById('addValorPremio')?.value) || 0;
    const parcelas = parseInt(document.getElementById('addParcelas')?.value) || 0;
    const resultEl = document.getElementById('addValorParcelaSeguro');
    if (!resultEl) return;

    if (premio > 0 && parcelas > 0) {
        const valorParcela = premio / parcelas;
        resultEl.value = 'R$ ' + valorParcela.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    } else {
        resultEl.value = '';
    }
}

function openDriveLink() {
    const url = document.getElementById('addDriveFolderUrl')?.value;
    if (url && url.trim()) {
        window.open(url.trim(), '_blank');
    } else {
        alert('Nenhum link de pasta informado. Insira o link do Google Drive no campo.');
    }
}
window.openDriveLink = openDriveLink;

function openCanvasLink() {
    const url = document.getElementById('addCanvasUrl')?.value;
    if (url && url.trim()) {
        window.open(url.trim(), '_blank');
    } else {
        alert('Nenhum link de Canvas Avarias informado. Insira o link no campo.');
    }
}
window.openCanvasLink = openCanvasLink;

function openAddModal() {
    document.getElementById('vehicleModalTitle').innerText = 'Cadastrar Novo Veículo';
    document.getElementById('addVehicleId').value = '';
    addForm.reset();
    toggleInativoFields();
    const parcelaEl = document.getElementById('addValorParcelaSeguro');
    if (parcelaEl) parcelaEl.value = '';
    updateMarcaDropdown('');
    const tipoSeguroEl = document.getElementById('addTipoSeguro');
    if (tipoSeguroEl) tipoSeguroEl.value = '';
    updateSeguradoraDropdown('');
    if (document.getElementById('addContatoSeguro')) {
        document.getElementById('addContatoSeguro').value = '';
    }
    updateSeguroFormaPagamentoDropdown('');
    selectedFuelTypes = [];
    renderFuelTypeBadges([]);
    addModal.style.display = 'flex';
    addModal.classList.add('active');
}

function closeAddModal() {
    addModal.style.display = 'none';
    addModal.classList.remove('active');
    addForm.reset();
}

function openDriverModal() {
    document.getElementById('driverModalTitle').innerText = 'Cadastrar Novo Motorista';
    document.getElementById('driverId').value = '';
    driverForm.reset();
    document.getElementById('driverIdade').value = '';
    document.getElementById('driverStatus').value = 'ATIVO';
    document.getElementById('driverIsPj').value = 'false';
    document.getElementById('driverPjRazaoSocial').value = '';
    document.getElementById('driverPjCnpj').value = '';
    document.getElementById('driverPjNomeFantasia').value = '';
    document.getElementById('driverPjIE').value = '';
    document.getElementById('driverPjEmail').value = '';
    document.getElementById('driverPjPix').value = '';
    toggleDriverInativoFields();
    toggleDriverPjFields(false);
    pendingDriverEditPhotoFile = null;
    pendingDriverEditRemovePhoto = false;
    const edPhotoInp = document.getElementById('driverEditPhotoInput');
    if (edPhotoInp) edPhotoInp.value = '';
    renderDriverEditPhotoPreview(null, null);
    driverModal.style.display = 'flex';
    driverModal.classList.add('active');
}

function closeDriverModal() {
    driverModal.style.display = 'none';
    driverModal.classList.remove('active');
    driverForm.reset();
    pendingDriverEditPhotoFile = null;
    pendingDriverEditRemovePhoto = false;
    toggleDriverInativoFields();
    toggleDriverPjFields(false);
}

function closeModal() {
    if (typeof editModal !== 'undefined' && editModal) {
        editModal.style.display = 'none';
        editModal.classList.remove('active');
    }
}

// Global Keyboard Shortcuts (Esc to close, Ctrl+Enter to save, F2 for new vehicle)
window.addEventListener('keydown', (e) => {
    // 1. ESC: Fechar modal ativo
    if (e.key === 'Escape') {
        const modalsToClose = [
            { el: document.getElementById('maintDiscardConfirmModal'), closeFn: () => typeof closeMaintDiscardConfirmModal === 'function' && closeMaintDiscardConfirmModal() },
            { el: document.getElementById('maintImageLightbox'), closeFn: () => typeof closeMaintLightbox === 'function' && closeMaintLightbox() },
            { el: document.getElementById('vehiclePendenciasModal'), closeFn: () => typeof closeVehiclePendenciasModal === 'function' && closeVehiclePendenciasModal() },
            { el: document.getElementById('editMaintLogModal'), closeFn: () => typeof closeEditMaintLogModal === 'function' && closeEditMaintLogModal() },
            { el: document.getElementById('addModal'), closeFn: closeAddModal },
            { el: document.getElementById('driverModal'), closeFn: closeDriverModal },
            { el: document.getElementById('vehicleDetailModal'), closeFn: () => typeof closeVehicleDetail === 'function' && closeVehicleDetail() },
            { el: document.getElementById('driverDetailModal'), closeFn: () => typeof closeDriverDetail === 'function' && closeDriverDetail() },
            { el: document.getElementById('workshopModal'), closeFn: () => typeof closeWorkshopModal === 'function' && closeWorkshopModal() },
            { el: document.getElementById('fuelTypeModal'), closeFn: () => typeof closeFuelTypeModal === 'function' && closeFuelTypeModal() },
            { el: document.getElementById('whatsappConfigModal'), closeFn: () => typeof closeWhatsAppConfig === 'function' && closeWhatsAppConfig() },
            { el: document.getElementById('statusReportModal'), closeFn: () => typeof closeStatusReportModal === 'function' && closeStatusReportModal() },
            { el: document.getElementById('maintenanceModal'), closeFn: () => typeof closeMaintenanceModal === 'function' && closeMaintenanceModal() }
        ];

        for (const m of modalsToClose) {
            if (m.el && (m.el.style.display === 'flex' || m.el.classList.contains('active') || m.el.classList.contains('open'))) {
                e.preventDefault();
                m.closeFn();
                return;
            }
        }
    }

    // 2. Ctrl + Enter ou Cmd + Enter: Salvar formulário do modal ativo
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        const discardModal = document.getElementById('maintDiscardConfirmModal');
        const lightboxModal = document.getElementById('maintImageLightbox');
        if ((discardModal && discardModal.style.display === 'flex') || (lightboxModal && lightboxModal.style.display === 'flex')) {
            return;
        }
        const activeModal = document.querySelector('.modal-overlay[style*="display: flex"], .modal-overlay.active, .modal-overlay.open');
        if (activeModal) {
            e.preventDefault();
            const submitBtn = activeModal.querySelector('button[type="submit"], .btn-primary');
            if (submitBtn) submitBtn.click();
        }
    }

    // 3. F2: Abrir modal de novo veículo (se nenhum modal estiver aberto)
    if (e.key === 'F2') {
        const anyModalOpen = document.querySelector('.modal-overlay[style*="display: flex"], .modal-overlay.active, .modal-overlay.open');
        if (!anyModalOpen) {
            e.preventDefault();
            if (typeof openAddModal === 'function') openAddModal();
        }
    }
});

// --- Real-time ---
function subscribeToChanges() {
    if (!client) return;

    // Inscreve especificamente nas tabelas de veículos e motoristas para evitar sobrecarga no banco de dados
    client.channel('veiculos-changes')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'veiculos' }, () => {
            fetchVehicles();
        })
        .subscribe();

    client.channel('motoristas-changes')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'motoristas' }, () => {
            fetchDrivers();
        })
        .subscribe();
}

// --- Init ---
document.addEventListener('DOMContentLoaded', () => {
    // Load saved column preferences first
    loadColConfig();
    initDriverMasks();
    initVehicleMasks();
    if (addForm) addForm.addEventListener('submit', handleAddVehicle);
    if (driverForm) driverForm.addEventListener('submit', handleAddDriver);
    if (editForm) editForm.addEventListener('submit', handleEditAllocation);
    const statusSelect = document.getElementById('addStatus');
    if (statusSelect) statusSelect.addEventListener('change', toggleInativoFields);
    const driverStatusSelect = document.getElementById('driverStatus');
    if (driverStatusSelect) driverStatusSelect.addEventListener('change', toggleDriverInativoFields);

    if (document.getElementById('maintenanceForm')) {
        document.getElementById('maintenanceForm').addEventListener('submit', handleMaintenanceSubmit);
    }
    if (searchInput) searchInput.addEventListener('input', renderVehicles);

    // Auto-calculate insurance daily rate
    const premioInput = document.getElementById('addValorPremio');
    if (premioInput) {
        premioInput.addEventListener('input', () => {
            const val = parseFloat(premioInput.value) || 0;
            const daily = (val / 365).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
            const diaEl = document.getElementById('addValorDiaSeguro');
            if (diaEl) diaEl.value = daily;
        });
    }

    // Reposicionamento inteligente para tooltips de histórico/manutenção (evita corte no rodapé)
    document.addEventListener('mouseover', (e) => {
        const trigger = e.target.closest('.maint-tooltip-trigger');
        if (!trigger) return;
        const tooltip = trigger.querySelector('.maint-tooltip');
        if (!tooltip) return;
        const rect = trigger.getBoundingClientRect();
        const spaceBelow = window.innerHeight - rect.bottom;
        if (spaceBelow < 220) {
            tooltip.classList.add('open-upward');
        } else {
            tooltip.classList.remove('open-upward');
        }
    });

    if (window.lucide) lucide.createIcons();
    if (typeof window.showLoader === 'function') window.showLoader();
    Promise.all([
        fetchDrivers(),
        fetchOficinas(),
        fetchFuelTypes(),
        fetchInativoMotivos(),
        fetchVeiculoMarcas(),
        fetchVeiculoSeguradoras(),
        fetchSeguroFormasPagamento(),
        fetchVehicles(),
        fetchWhatsAppConfig(),
        syncColConfigFromCloud()
    ]).catch(err => {
        console.error('Erro ao carregar dados iniciais:', err);
    }).finally(() => {
        if (typeof window.hideLoader === 'function') window.hideLoader();
    });
    subscribeToChanges();

    if (searchInput) {
        searchInput.addEventListener('input', () => {
            const btn = document.getElementById('clearSearch');
            if (btn) btn.style.display = searchInput.value ? 'flex' : 'none';
            renderAll();
        });
    }
});

function getStatusClass(val) {
    if (!val) return '';
    const s = val.toString().toUpperCase();
    if (s === 'GARAGEM') return 'status-garagem';
    if (s === 'MANUTENCAO') return 'status-manutencao';
    if (s === 'DISPONIVEL') return 'status-disponivel';
    // Se for um UUID (comprimento típico > 20)
    if (s.length > 20) return 'status-vinc';
    return '';
}

// applySelectColor mantido para compatibilidade, mas agora usa classes CSS
function applySelectColor(select) {
    const val = select.value;
    select.className = 'direct-select ' + getStatusClass(val);
}

function clearSearch() {
    if (searchInput) {
        searchInput.value = '';
        renderAll();
        const btn = document.getElementById('clearSearch');
        if (btn) btn.style.display = 'none';
    }
}

function toggleApiFields() {
    const type = document.getElementById('wa_api_type').value;
    document.getElementById('fields_evolution').style.display = type === 'evolution' ? 'grid' : 'none';
    document.getElementById('fields_callmebot').style.display = type === 'callmebot' ? 'block' : 'none';
    document.getElementById('group_wa_new_apikey').style.display = type === 'callmebot' ? 'block' : 'none';
}

// ============================================================
//  AUTOMAÇÃO WHATSAPP
// ============================================================

async function fetchWhatsAppConfig() {
    if (!client) return;
    try {
        const { data: config } = await client.from('whatsapp_config').select('*').single();
        if (config) whatsappConfig = config;

        const { data: dests } = await client.from('whatsapp_destinatarios').select('*').order('nome');
        whatsappDestinatarios = dests || [];
    } catch (err) {
        console.warn('Erro ao carregar configs de WhatsApp:', err);
    }
}

function openWhatsAppConfig() {
    document.getElementById('wa_api_type').value = whatsappConfig.api_type || 'evolution';
    document.getElementById('wa_api_url').value = whatsappConfig.api_url || '';
    document.getElementById('wa_instance').value = whatsappConfig.instance || '';
    document.getElementById('wa_apikey').value = whatsappConfig.apikey || '';

    toggleApiFields();
    renderWhatsAppDestinatarios();
    document.getElementById('whatsappConfigModal').style.display = 'flex';
}

function closeWhatsAppConfig() {
    document.getElementById('whatsappConfigModal').style.display = 'none';
}

function renderWhatsAppDestinatarios() {
    const list = document.getElementById('wa_numbers_list');
    if (!list) return;

    if (whatsappDestinatarios.length === 0) {
        list.innerHTML = '<p style="text-align: center; color: var(--text-muted); font-size: 0.8rem; padding: 1rem;">Nenhum número cadastrado.</p>';
        return;
    }

    list.innerHTML = whatsappDestinatarios.map((d, idx) => `
        <div style="display: flex; justify-content: space-between; align-items: center; padding: 0.5rem; border-bottom: 1px solid rgba(255,255,255,0.05);">
            <div>
                <div style="font-weight: 600; font-size: 0.9rem;">${d.nome}</div>
                <div style="font-size: 0.8rem; color: var(--text-muted);">${d.numero}</div>
            </div>
            <button onclick="removeWhatsAppNumber('${d.id}')" style="background: none; border: none; color: var(--danger); cursor: pointer; padding: 0.5rem;">
                <i data-lucide="trash-2" style="width: 16px;"></i>
            </button>
        </div>
    `).join('');
    if (window.lucide) lucide.createIcons();
}

async function addWhatsAppNumber() {
    const nome = document.getElementById('wa_new_name').value;
    const numero = document.getElementById('wa_new_number').value;
    const apikey = document.getElementById('wa_new_apikey').value;

    if (!numero) return alert('Informe o número de WhatsApp.');

    try {
        const { data, error } = await client
            .from('whatsapp_destinatarios')
            .insert([{ nome, numero, ativo: true, apikey }])
            .select();

        if (error) throw error;

        whatsappDestinatarios.push(data[0]);
        document.getElementById('wa_new_name').value = '';
        document.getElementById('wa_new_number').value = '';
        document.getElementById('wa_new_apikey').value = '';
        renderWhatsAppDestinatarios();
    } catch (err) {
        alert('Erro ao adicionar número: ' + err.message);
    }
}

async function removeWhatsAppNumber(id) {
    if (!confirm('Remover este destinatário?')) return;
    try {
        const { error } = await client.from('whatsapp_destinatarios').delete().eq('id', id);
        if (error) throw error;
        whatsappDestinatarios = whatsappDestinatarios.filter(d => d.id !== id);
        renderWhatsAppDestinatarios();
    } catch (err) {
        alert('Erro ao remover: ' + err.message);
    }
}

async function saveWhatsAppConfig() {
    const api_type = document.getElementById('wa_api_type').value;
    const api_url = document.getElementById('wa_api_url').value;
    const instance = document.getElementById('wa_instance').value;
    const apikey = document.getElementById('wa_apikey').value;

    try {
        const { error } = await client
            .from('whatsapp_config')
            .upsert({
                id: whatsappConfig.id || undefined,
                api_type: api_type,
                api_url: api_url,
                instance: instance,
                apikey: apikey
            });

        if (error) throw error;
        whatsappConfig.api_type = api_type;
        whatsappConfig.api_url = api_url;
        whatsappConfig.instance = instance;
        whatsappConfig.apikey = apikey;

        alert('Configurações salvas com sucesso!');
        closeWhatsAppConfig();
    } catch (err) {
        alert('Erro ao salvar: ' + err.message);
    }
}

async function sendWhatsAppNotification(message) {
    console.log('Tentando disparar notificação WhatsApp...', {
        tipo: whatsappConfig.api_type,
        destinatarios: whatsappDestinatarios.length
    });

    if (whatsappDestinatarios.length === 0) {
        console.warn('Nenhum destinatário ativo cadastrado.');
        return;
    }

    const destinatariosAtivos = whatsappDestinatarios.filter(d => d.ativo);

    if (whatsappConfig.api_type === 'callmebot') {
        for (const destinatario of destinatariosAtivos) {
            const cleanNumber = destinatario.numero.replace(/\D/g, '');
            const targetKey = destinatario.apikey;

            if (!targetKey || targetKey.trim() === '') {
                console.warn(`Pulando ${destinatario.nome}: Sem API Key individual.`);
                continue;
            }

            const url = `https://api.callmebot.com/whatsapp.php?phone=${cleanNumber}&text=${encodeURIComponent(message)}&apikey=${targetKey}`;

            console.log(`Enviando via CallMeBot para: ${cleanNumber}`);
            // Removido Image().src para evitar envio duplo (o fetch já é suficiente)
            fetch(url, { mode: 'no-cors' }).catch(() => { });
        }
    } else {
        // Evolution API
        if (!whatsappConfig.api_url || !whatsappConfig.instance || !whatsappConfig.apikey) {
            console.error('Erro: Configurações da Evolution API incompletas.');
            return;
        }
        const endpoint = `${whatsappConfig.api_url}/message/sendText/${whatsappConfig.instance}`;

        for (const destinatario of destinatariosAtivos) {
            try {
                const cleanNumber = destinatario.numero.replace(/\D/g, '');
                console.log(`Enviando via Evolution para: ${cleanNumber}`);

                fetch(endpoint, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'apikey': whatsappConfig.apikey
                    },
                    body: JSON.stringify({ number: cleanNumber, text: message })
                }).then(res => {
                    if (!res.ok) console.error('Evolution API retornou erro:', res.status);
                }).catch(err => console.error('Erro de rede na Evolution API:', err));
            } catch (err) {
                console.error(`Erro inesperado no envio Evolution:`, err);
            }
        }
    }
}

// ============================================================
//  RELATÓRIO ORGANIZACIONAL DE STATUS DA FROTA (WHATSAPP / CÓPIA)
// ============================================================
let statusReportLatestLogsMap = {};
const STATUS_REPORT_LAST_PHONE_KEY = 'frotalink_status_report_last_phone';

function getLatestDayMaintLogs(logs) {
    const sorted = sortMaintLogsDesc(logs || []);
    if (sorted.length === 0) return [];
    const latestDate = String(sorted[0]?.data || '').trim().slice(0, 10);
    if (!latestDate) return [sorted[0]];
    return sorted.filter(l => String(l?.data || '').trim().slice(0, 10) === latestDate);
}

function getStatusReportDatasets() {
    const activeVehicles = [...(vehicles || [])]
        .filter(v => v.status === 'ATIVO' || !v.status)
        .sort((a, b) => (a.placa || '').localeCompare(b.placa || ''));

    const maintVehicles = [];
    const garageVehicles = [];
    const availVehicles = [];

    activeVehicles.forEach(v => {
        let status = (v.status_alocacao || 'DISPONIVEL').toUpperCase().trim();
        if (status === 'DISPONÍVEL') status = 'DISPONIVEL';
        const hasDriver = !!v.motorista_alocado_id || !!v.motorista_alocado_2_id;
        if (status === 'DISPONIVEL' && hasDriver) {
            status = 'ALOCADO';
        }

        if (status === 'MANUTENCAO') {
            maintVehicles.push(v);
        } else if (status === 'GARAGEM') {
            garageVehicles.push(v);
        } else if (status === 'DISPONIVEL') {
            availVehicles.push(v);
        }
    });

    const occupiedDriverIds = activeVehicles
        .flatMap(v => {
            const ids = [];
            if (v.motorista_alocado_id) ids.push(v.motorista_alocado_id);
            if (v.motorista_alocado_2_id) ids.push(v.motorista_alocado_2_id);
            return ids;
        })
        .filter(Boolean);

    const unlinkedDrivers = [...(drivers || [])]
        .filter(d => d.status === 'ATIVO' && !occupiedDriverIds.includes(d.id))
        .sort((a, b) => (a.nome_completo || '').localeCompare(b.nome_completo || '', 'pt-BR'));

    return { maintVehicles, garageVehicles, availVehicles, unlinkedDrivers };
}

function buildStatusReportText(opts = {}) {
    const includeMotivo = opts.includeMotivo !== false;
    const includeData = opts.includeData !== false;
    const includePrazo = opts.includePrazo !== false;
    const includeGaragem = !!opts.includeGaragem;

    const { maintVehicles, garageVehicles, availVehicles, unlinkedDrivers } = getStatusReportDatasets();
    const todayStr = new Date().toLocaleDateString('pt-BR');

    const lines = [];
    lines.push(`🚨 *STATUS DA FROTA — ${todayStr}* 🚨`);
    lines.push('');
    lines.push('Segue atualização dos veículos em manutenção, veículos disponíveis e condutores não alocados.');
    lines.push('');
    lines.push(`🔧 *VEÍCULOS EM MANUTENÇÃO (${maintVehicles.length})*`);
    lines.push('');

    if (maintVehicles.length === 0) {
        lines.push('_Nenhum veículo em manutenção no momento._');
        lines.push('');
    } else {
        maintVehicles.forEach((v, idx) => {
            const mapEntry = statusReportLatestLogsMap[v.id];
            const sameDayLogs = Array.isArray(mapEntry)
                ? mapEntry.filter(Boolean)
                : (mapEntry
                    ? [mapEntry]
                    : (Array.isArray(v.veiculo_situacoes_log) && v.veiculo_situacoes_log.length > 0
                        ? getLatestDayMaintLogs(v.veiculo_situacoes_log)
                        : []));
            const latestLog = sameDayLogs[0] || null;

            const placa = (v.placa || 'SEM PLACA').toUpperCase();
            const modelo = (v.modelo || 'SEM MODELO').toUpperCase();

            const oficina = ((latestLog?.oficina || '').trim()) || (v.fornecedores?.nome || v.manutencao_oficina_id || '').trim() || 'Não informada';
            const motivo = ((latestLog?.motivo_entrada || '').trim()) || (v.manutencao_motivo || '').trim();

            lines.push(`🔹 *${placa} | ${modelo}*`);
            lines.push(`📍 _Oficina: ${oficina}_`);
            if (includeMotivo && motivo) {
                lines.push(`⚠️ _Motivo: ${motivo}_`);
            }
            if (includePrazo && latestLog?.prazo) {
                const prazoInfo = getMaintPrazoInfo(latestLog.prazo);
                if (prazoInfo) {
                    const prazoData = prazoInfo.weekday
                        ? `${formatDate(latestLog.prazo)} (${prazoInfo.weekday})`
                        : formatDate(latestLog.prazo);
                    if (prazoInfo.status === 'expired') {
                        lines.push(`🚨 _Prazo: ${prazoData} — VENCIDO há ${Math.abs(prazoInfo.diffDays)}d_`);
                    } else if (prazoInfo.status === 'today') {
                        lines.push(`⏰ _Prazo: ${prazoData} — VENCE HOJE_`);
                    } else {
                        lines.push(`⏳ _Prazo: ${prazoData}_`);
                    }
                }
            }

            const descLogs = sameDayLogs.filter(l => l && String(l.descricao || '').trim() !== '');

            if (descLogs.length === 1) {
                const singleLog = descLogs[0];
                const tsInfo = formatMaintLogTimestamp(singleLog);
                if (includeData && singleLog.data) {
                    const dataHoraTxt = tsInfo
                        ? (tsInfo.sameDay
                            ? `${formatDate(singleLog.data)} às ${tsInfo.timeStr}`
                            : `${formatDate(singleLog.data)} — lançado em ${tsInfo.fullBr}`)
                        : formatDate(singleLog.data);
                    lines.push(`🗓️ _Último registro (${dataHoraTxt}):_`);
                }
                const quotedDesc = String(singleLog.descricao)
                    .trim()
                    .split(/\r?\n/)
                    .map(line => `> ${line}`)
                    .join('\n');
                lines.push(quotedDesc);
            } else if (descLogs.length > 1) {
                if (includeData && latestLog?.data) {
                    lines.push(`🗓️ _Registros de ${formatDate(latestLog.data)} (${descLogs.length}):_`);
                }
                descLogs.forEach((logItem, logIdx) => {
                    const tsInfo = formatMaintLogTimestamp(logItem);
                    const timePrefix = tsInfo ? `*[${tsInfo.timeStr}]* ` : '';
                    const descLines = String(logItem.descricao).trim().split(/\r?\n/);
                    const quotedBlock = descLines
                        .map((line, i) => (i === 0 ? `> ${timePrefix}${line}` : `> ${line}`))
                        .join('\n');
                    lines.push(quotedBlock);
                    if (logIdx < descLogs.length - 1) {
                        lines.push('');
                    }
                });
            } else {
                lines.push('> _Sem registro de atualização até o momento._');
            }

            if (idx < maintVehicles.length - 1) lines.push('');
        });
        lines.push('');
    }

    if (includeGaragem) {
        lines.push(`🏠 *VEÍCULOS NA GARAGEM (${garageVehicles.length})*`);
        if (garageVehicles.length === 0) {
            lines.push('_Nenhum veículo na garagem._');
        } else {
            garageVehicles.forEach(v => {
                const placa = (v.placa || 'SEM PLACA').toUpperCase();
                const modelo = (v.modelo || 'SEM MODELO').toUpperCase();
                lines.push(`• *${placa}* | ${modelo}`);
            });
        }
        lines.push('');
    }

    lines.push(`✅ *VEÍCULOS DISPONÍVEIS (${availVehicles.length})*`);
    if (availVehicles.length === 0) {
        lines.push('_Nenhum veículo disponível no momento._');
    } else {
        availVehicles.forEach(v => {
            const placa = (v.placa || 'SEM PLACA').toUpperCase();
            const modelo = (v.modelo || 'SEM MODELO').toUpperCase();
            lines.push(`• *${placa}* | ${modelo}`);
        });
    }
    lines.push('');

    lines.push(`👤 *CONDUTORES NÃO ALOCADOS / SEM VEÍCULO (${unlinkedDrivers.length})*`);
    if (unlinkedDrivers.length === 0) {
        lines.push('_Todos os condutores estão alocados._');
    } else {
        unlinkedDrivers.forEach(d => {
            lines.push(`• ${String(d.nome_completo || '').trim().toUpperCase()}`);
        });
    }

    return lines.join('\n');
}

function renderStatusReportBadges() {
    const badgesEl = document.getElementById('srSummaryBadges');
    if (!badgesEl) return;
    const { maintVehicles, garageVehicles, availVehicles, unlinkedDrivers } = getStatusReportDatasets();

    badgesEl.innerHTML = `
        <span class="sr-badge" style="background: rgba(239, 68, 68, 0.12); color: #b91c1c; border: 1px solid rgba(239, 68, 68, 0.25);">
            Manutenção: ${maintVehicles.length}
        </span>
        <span class="sr-badge" style="background: rgba(16, 185, 129, 0.12); color: #047857; border: 1px solid rgba(16, 185, 129, 0.25);">
            Disponíveis: ${availVehicles.length}
        </span>
        <span class="sr-badge" style="background: rgba(99, 102, 241, 0.12); color: #4338ca; border: 1px solid rgba(99, 102, 241, 0.25);">
            Condutores sem veículo: ${unlinkedDrivers.length}
        </span>
        <span class="sr-badge" style="background: rgba(245, 158, 11, 0.12); color: #b45309; border: 1px solid rgba(245, 158, 11, 0.25);">
            Garagem: ${garageVehicles.length}
        </span>
    `;
}

function buildAndRenderStatusReport() {
    const textarea = document.getElementById('statusReportTextarea');
    if (!textarea) return;
    const opts = {
        includeMotivo: document.getElementById('srOptMotivo')?.checked !== false,
        includeData: document.getElementById('srOptData')?.checked !== false,
        includePrazo: document.getElementById('srOptPrazo')?.checked !== false,
        includeGaragem: !!document.getElementById('srOptGaragem')?.checked
    };
    renderStatusReportBadges();
    textarea.value = buildStatusReportText(opts);
}

window.regenerateStatusReportText = function() {
    buildAndRenderStatusReport();
};

window.openStatusReportModal = async function() {
    const modal = document.getElementById('statusReportModal');
    const textarea = document.getElementById('statusReportTextarea');
    const phoneInput = document.getElementById('srTargetPhone');
    const contactSelect = document.getElementById('srSavedContactSelect');
    if (!modal || !textarea) return;

    if (phoneInput) {
        try {
            const savedPhone = localStorage.getItem(STATUS_REPORT_LAST_PHONE_KEY) || '';
            phoneInput.value = savedPhone;
        } catch {}
    }

    if (contactSelect) {
        const dests = (whatsappDestinatarios || []).filter(d => d && d.numero);
        if (dests.length > 0) {
            contactSelect.innerHTML = `<option value="">Contatos salvos...</option>` +
                dests.map(d => `<option value="${escapeMaintHtml(d.numero)}">${escapeMaintHtml(d.nome || d.numero)}</option>`).join('');
            contactSelect.style.display = 'inline-block';
        } else {
            contactSelect.style.display = 'none';
        }
    }

    statusReportLatestLogsMap = {};
    renderStatusReportBadges();
    textarea.value = 'Buscando últimos registros dos veículos em manutenção...';
    modal.style.display = 'flex';
    if (window.lucide) lucide.createIcons();

    const { maintVehicles, garageVehicles } = getStatusReportDatasets();
    const targetIds = [...maintVehicles, ...garageVehicles].map(v => v.id).filter(Boolean);

    if (client && targetIds.length > 0) {
        try {
            let res = await client
                .from('veiculo_situacoes_log')
                .select('id, veiculo_id, data, descricao, oficina, motivo_entrada, prazo, created_at')
                .in('veiculo_id', targetIds)
                .order('data', { ascending: false })
                .order('created_at', { ascending: false })
                .limit(3000);

            if (res.error && isMissingMaintLogColError(res.error)) {
                res = await client
                    .from('veiculo_situacoes_log')
                    .select('id, veiculo_id, data, descricao')
                    .in('veiculo_id', targetIds)
                    .order('data', { ascending: false })
                    .limit(3000);
            }

            if (!res.error && Array.isArray(res.data)) {
                const grouped = {};
                res.data.forEach(row => {
                    if (!grouped[row.veiculo_id]) grouped[row.veiculo_id] = [];
                    grouped[row.veiculo_id].push(row);
                });
                Object.keys(grouped).forEach(vid => {
                    statusReportLatestLogsMap[vid] = getLatestDayMaintLogs(grouped[vid]);
                });
            }
        } catch (err) {
            console.warn('Erro ao buscar últimos logs para relatório de status:', err);
        }
    }

    buildAndRenderStatusReport();
    if (window.lucide) lucide.createIcons();
};

window.closeStatusReportModal = function() {
    const modal = document.getElementById('statusReportModal');
    if (modal) modal.style.display = 'none';
};

window.applyStatusReportSavedContact = function(phone) {
    const phoneInput = document.getElementById('srTargetPhone');
    if (phoneInput && phone) {
        phoneInput.value = phone;
    }
};

window.copyStatusReportText = async function() {
    const textarea = document.getElementById('statusReportTextarea');
    const btn = document.getElementById('btnCopyStatusReport');
    if (!textarea) return;
    const text = textarea.value || '';
    if (!text.trim()) return;

    let copied = false;
    try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(text);
            copied = true;
        }
    } catch {}

    if (!copied) {
        textarea.focus();
        textarea.select();
        try {
            copied = document.execCommand('copy');
        } catch {}
    }

    if (copied && btn) {
        const origHtml = btn.innerHTML;
        btn.innerHTML = '<i data-lucide="check" style="width: 15px; height: 15px;"></i> Copiado!';
        if (window.lucide) lucide.createIcons();
        setTimeout(() => {
            btn.innerHTML = origHtml;
            if (window.lucide) lucide.createIcons();
        }, 2000);
    } else {
        alert('Selecione e copie o texto da caixa.');
    }
};

window.sendStatusReportWhatsApp = function() {
    const textarea = document.getElementById('statusReportTextarea');
    const phoneInput = document.getElementById('srTargetPhone');
    if (!textarea) return;
    const text = (textarea.value || '').trim();
    if (!text) return alert('O texto do relatório está vazio.');

    const rawPhone = phoneInput ? phoneInput.value.trim() : '';
    const digits = rawPhone.replace(/\D/g, '');
    try {
        localStorage.setItem(STATUS_REPORT_LAST_PHONE_KEY, rawPhone);
    } catch {}

    let waUrl = '';
    if (digits) {
        const fullPhone = (digits.length >= 10 && digits.length <= 11 && !digits.startsWith('55'))
            ? `55${digits}`
            : digits;
        waUrl = `https://wa.me/${fullPhone}?text=${encodeURIComponent(text)}`;
    } else {
        waUrl = `https://wa.me/?text=${encodeURIComponent(text)}`;
    }
    window.open(waUrl, '_blank');

    // Marca os registros de manutenção incluídos no relatório como enviados via WhatsApp
    try {
        const { maintVehicles } = getStatusReportDatasets();
        const sentIds = [];
        maintVehicles.forEach(v => {
            const entry = statusReportLatestLogsMap[v.id];
            if (Array.isArray(entry)) {
                entry.forEach(l => { if (l?.id) sentIds.push(l.id); });
            } else if (entry?.id) {
                sentIds.push(entry.id);
            }
        });
        if (sentIds.length > 0) {
            markMaintLogsAsWhatsappSent(sentIds);
        }
    } catch (waMarkErr) {
        console.warn('Aviso ao marcar logs do relatório como enviados:', waMarkErr);
    }
};

window._frotaFichaHelpers = {
    formatMaintWhatsappBadge,
    getDriverInitials,
    getDriverCnhAlertInfo
};

// --- Workshop Quick Add ---
window.openWorkshopModal = () => {
    document.getElementById('workshopModal').style.display = 'flex';
};

window.closeWorkshopModal = () => {
    document.getElementById('workshopModal').style.display = 'none';
};

window.saveWorkshop = async (e) => {
    e.preventDefault();
    const nome = document.getElementById('ws_nome').value;
    const cidade = document.getElementById('ws_cidade').value;
    const estado = document.getElementById('ws_estado').value;

    try {
        const { data, error } = await client
            .from('fornecedores')
            .insert([{ nome, cidade, estado, categoria: 'OFICINA' }])
            .select()
            .single();

        if (error) throw error;

        if (window.registrarLog) {
            window.registrarLog('frota', 'INCLUSÃO', `Cadastrou oficina "${nome}" em ${cidade || '-'}/${estado || '-'}`);
        }

        alert('Oficina cadastrada com sucesso!');
        document.getElementById('workshopForm').reset();
        closeWorkshopModal();

        // Atualizar lista e selecionar nova
        await fetchOficinas();
        document.getElementById('maintOficinaSelect').value = data.nome || nome;
    } catch (err) {
        console.error('Erro ao salvar oficina:', err);
        alert('Falha ao salvar oficina: ' + err.message);
    }
};
// --- Fuel Type Quick Add ---
window.openFuelTypeModal = () => {
    document.getElementById('fuelTypeModal').style.display = 'flex';
};

window.closeFuelTypeModal = () => {
    document.getElementById('fuelTypeModal').style.display = 'none';
};

window.saveFuelType = async (e) => {
    e.preventDefault();
    const descricao = document.getElementById('ft_desc').value;
    const unidade = document.getElementById('ft_unidade').value;

    try {
        const { data, error } = await client
            .from('tipos_combustivel')
            .insert([{ descricao, unidade }])
            .select()
            .single();

        if (error) throw error;

        if (window.registrarLog) {
            window.registrarLog('frota', 'INCLUSÃO', `Cadastrou tipo de combustível "${descricao}" (${unidade})`);
        }

        alert('Tipo de combustível cadastrado com sucesso!');
        document.getElementById('fuelTypeForm').reset();
        closeFuelTypeModal();

        await fetchFuelTypes();

        // Seleciona o recém-criado
        const select = document.getElementById('addTipoCombustivel');
        if (select) select.value = data.descricao;

    } catch (err) {
        console.error('Erro ao salvar combustível:', err);
        alert('Falha ao salvar: ' + err.message);
    }
};
window.testWhatsAppMessage = () => {
    const type = document.getElementById('wa_api_type').value;
    const destinatario = whatsappDestinatarios[0]; // Testa com o primeiro da lista

    if (!destinatario) return alert('Cadastre pelo menos um número para testar.');

    const cleanNumber = destinatario.numero.replace(/\D/g, '');
    let testUrl = '';
    const testMsg = "FrotaLink - Teste de conexao bem-sucedido!";

    if (type === 'callmebot') {
        const apikey = document.getElementById('wa_new_apikey').value;
        if (!apikey) return alert('Insira a API Key no campo de cadastro para testar.');
        testUrl = `https://api.callmebot.com/whatsapp.php?phone=${cleanNumber}&text=${encodeURIComponent(testMsg)}&apikey=${apikey}`;
    } else {
        const apiUrl = document.getElementById('wa_api_url').value;
        const instance = document.getElementById('wa_instance').value;
        if (!apiUrl || !instance) return alert('Preencha os campos da Evolution API para testar.');

        alert('O teste da Evolution API é feito em background. Verifique seu console (F12).');
        sendWhatsAppNotification(testMsg);
        return;
    }

    if (testUrl) {
        window.open(testUrl, '_blank');
    }
};

// ============================================================
//  MOTIVOS DE INATIVAÇÃO DINÂMICOS
// ============================================================

async function fetchInativoMotivos() {
    if (!client) return;
    try {
        const { data, error } = await client
            .from('veiculo_motivos_inativacao')
            .select('id, nome')  // apenas campos usados no dropdown e lista
            .order('nome');
        if (error) throw error;
        inativoMotivos = data || [];
        renderInativoMotivos();
        updateInativoMotivosDropdown();
    } catch (err) {
        console.error('Erro ao buscar motivos de ativação:', err);
    }
}

function renderInativoMotivos() {
    const list = document.getElementById('motivos_inativos_list');
    if (!list) return;

    if (inativoMotivos.length === 0) {
        list.innerHTML = '<div style="text-align: center; color: var(--text-muted); font-size: 0.8rem; padding: 1rem;">Nenhum motivo cadastrado.</div>';
        return;
    }

    list.innerHTML = inativoMotivos.map(m => `
        <div style="background: var(--bg-main); padding: 1rem; border-radius: 10px; display: flex; justify-content: space-between; align-items: center; border: 1px solid var(--border-card);">
            <span style="font-weight: 700; font-size: 0.85rem; text-transform: uppercase; color: var(--text-main);">${m.nome}</span>
            <button onclick="deleteMotivoInativo('${m.id}')" data-perm="frota_cadastros:delete" style="background: none; border: none; color: #ef4444; cursor: pointer; padding: 0.2rem; display: flex; align-items: center;" title="Excluir motivo">
                <i data-lucide="x" style="width: 14px; height: 14px;"></i>
            </button>
        </div>
    `).join('');
    if (window.lucide) lucide.createIcons();
}

function updateInativoMotivosDropdown() {
    const select = document.getElementById('addInativoMotivo');
    if (!select) return;

    const currentVal = select.value;
    select.innerHTML = '<option value="">Selecione...</option>' +
        inativoMotivos.map(m => `<option value="${m.nome}">${m.nome}</option>`).join('');

    if (currentVal && inativoMotivos.some(m => m.nome === currentVal)) {
        select.value = currentVal;
    }
}

async function addMotivoInativo() {
    if (!canDo('frota_cadastros', 'add')) {
        alert('Você não tem permissão para adicionar motivos de inativação.');
        return;
    }
    const input = document.getElementById('new_motivo_inativo');
    if (!input) return;
    const nome = input.value.trim().toUpperCase();
    if (!nome) return alert('Digite um motivo.');

    try {
        const { error } = await client.from('veiculo_motivos_inativacao').insert([{ nome }]);
        if (error) throw error;

        if (window.registrarLog) {
            window.registrarLog('frota', 'INCLUSÃO', `Cadastrou motivo de inativação de veículo: "${nome}"`);
        }

        input.value = '';
        await fetchInativoMotivos();
    } catch (err) {
        alert('Erro ao cadastrar motivo: ' + err.message);
    }
}

async function deleteMotivoInativo(id) {
    if (!canDo('frota_cadastros', 'delete')) {
        alert('Você não tem permissão para excluir motivos de inativação.');
        return;
    }
    if (!confirm('Deseja realmente excluir este motivo?')) return;
    try {
        const m = inativoMotivos.find(item => item.id === id);
        const nomeMotivo = m ? m.nome : id;
        const { error } = await client.from('veiculo_motivos_inativacao').delete().eq('id', id);
        if (error) throw error;

        if (window.registrarLog) {
            window.registrarLog('frota', 'EXCLUSÃO', `Excluiu motivo de inativação de veículo: "${nomeMotivo}"`);
        }

        await fetchInativoMotivos();
    } catch (err) {
        alert('Erro ao excluir: ' + err.message);
    }
}

// ============================================================
//  MÁSCARAS ESPECÍFICAS DE VEÍCULOS & SEGURO
// ============================================================

function maskCpfCnpjDynamic(val) {
    if (!val) return '';
    const digits = val.toString().replace(/\D/g, '').slice(0, 14);
    if (digits.length <= 11) {
        if (digits.length <= 3) return digits;
        if (digits.length <= 6) return `${digits.slice(0, 3)}.${digits.slice(3)}`;
        if (digits.length <= 9) return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6)}`;
        return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
    } else {
        return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12)}`;
    }
}
window.maskCpfCnpjDynamic = maskCpfCnpjDynamic;

function maskContato0800Dynamic(val) {
    if (!val) return '';
    const digits = val.toString().replace(/\D/g, '');
    if (digits.startsWith('0800')) {
        const d = digits.slice(0, 11);
        if (d.length <= 4) return d;
        if (d.length <= 7) return `${d.slice(0, 4)} ${d.slice(4)}`;
        return `${d.slice(0, 4)} ${d.slice(4, 7)} ${d.slice(7)}`;
    }
    const d = digits.slice(0, 11);
    if (d.length <= 2) return d ? `(${d}` : '';
    if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
    if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
    return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}
window.maskContato0800Dynamic = maskContato0800Dynamic;

function initVehicleMasks() {
    const proponenteCnpj = document.getElementById('addProponenteSeguroCnpj');
    if (proponenteCnpj) {
        proponenteCnpj.addEventListener('input', (e) => {
            e.target.value = maskCpfCnpjDynamic(e.target.value);
        });
    }

    const docCpfCnpj = document.getElementById('addCpfCnpj');
    if (docCpfCnpj) {
        docCpfCnpj.addEventListener('input', (e) => {
            e.target.value = maskCpfCnpjDynamic(e.target.value);
        });
    }

    const seguradoraContatoInput = document.getElementById('new_seguradora_contato');
    if (seguradoraContatoInput) {
        seguradoraContatoInput.addEventListener('input', (e) => {
            e.target.value = maskContato0800Dynamic(e.target.value);
        });
    }

    const veiculoContatoInput = document.getElementById('addContatoSeguro');
    if (veiculoContatoInput) {
        veiculoContatoInput.addEventListener('input', (e) => {
            e.target.value = maskContato0800Dynamic(e.target.value);
        });
    }
}

function toggleEditContatoSeguro() {
    const input = document.getElementById('addContatoSeguro');
    const btn = document.getElementById('btnToggleEditContato');
    if (!input) return;

    if (input.hasAttribute('readonly')) {
        input.removeAttribute('readonly');
        input.style.opacity = '1';
        input.style.cursor = 'text';
        input.focus();
        if (btn) btn.innerHTML = '<i data-lucide="lock" style="width: 12px; height: 12px;"></i> Travar';
    } else {
        input.setAttribute('readonly', 'true');
        input.style.opacity = '0.85';
        input.style.cursor = 'not-allowed';
        if (btn) btn.innerHTML = '<i data-lucide="edit-3" style="width: 12px; height: 12px;"></i> Editar';
    }
    if (window.lucide) lucide.createIcons();
}
window.toggleEditContatoSeguro = toggleEditContatoSeguro;

// ============================================================
//  MARCAS DE VEÍCULOS DINÂMICAS
// ============================================================

const DEFAULT_VEICULO_MARCAS = [
    'VOLKSWAGEN', 'CHEVROLET', 'FIAT', 'FORD', 'TOYOTA', 'HYUNDAI', 'RENAULT', 
    'HONDA', 'NISSAN', 'JEEP', 'MERCEDES-BENZ', 'MITSUBISHI', 'PEUGEOT', 
    'CITROËN', 'BMW', 'AUDI', 'VOLVO', 'KIA', 'RAM', 'CAOA CHERY', 'BYD', 'GWM'
];

async function fetchVeiculoMarcas() {
    if (!client) return;
    try {
        const { data, error } = await client
            .from('veiculo_marcas')
            .select('id, nome')
            .order('nome');
        if (error) throw error;
        if (data && data.length > 0) {
            veiculoMarcas = data;
        } else {
            // Auto-seed no Supabase para que os itens fiquem cadastrados no banco de dados
            try {
                const seedList = DEFAULT_VEICULO_MARCAS.map(nome => ({ nome }));
                const { data: seeded, error: seedErr } = await client
                    .from('veiculo_marcas')
                    .insert(seedList)
                    .select('id, nome');
                if (!seedErr && seeded && seeded.length > 0) {
                    veiculoMarcas = seeded;
                } else {
                    veiculoMarcas = DEFAULT_VEICULO_MARCAS.map((m, i) => ({ id: `default-${i}`, nome: m }));
                }
            } catch {
                veiculoMarcas = DEFAULT_VEICULO_MARCAS.map((m, i) => ({ id: `default-${i}`, nome: m }));
            }
        }
    } catch (err) {
        console.warn('Erro ao buscar marcas ou tabela ainda não criada no Supabase:', err);
        veiculoMarcas = DEFAULT_VEICULO_MARCAS.map((m, i) => ({ id: `default-${i}`, nome: m }));
    }
    renderVeiculoMarcasList();
    updateMarcaDropdown();
}

function renderVeiculoMarcasList() {
    const list = document.getElementById('veiculo_marcas_list');
    const badge = document.getElementById('marcas_count_badge');
    if (badge) badge.innerText = `${veiculoMarcas.length} marcas`;
    if (!list) return;

    if (!veiculoMarcas || veiculoMarcas.length === 0) {
        list.innerHTML = '<div style="text-align: center; color: var(--text-muted); font-size: 0.8rem; padding: 1rem;">Nenhuma marca cadastrada.</div>';
        return;
    }

    list.innerHTML = veiculoMarcas.map(m => `
        <div style="background: var(--bg-main); padding: 0.85rem 1rem; border-radius: 10px; display: flex; justify-content: space-between; align-items: center; border: 1px solid var(--border-card);">
            <span style="font-weight: 700; font-size: 0.85rem; text-transform: uppercase; color: var(--text-main);">${m.nome}</span>
            <button onclick="deleteVeiculoMarca('${m.id}', '${m.nome}')" data-perm="frota_cadastros:delete" style="background: none; border: none; color: #ef4444; cursor: pointer; padding: 0.2rem; display: flex; align-items: center;" title="Excluir marca">
                <i data-lucide="x" style="width: 14px; height: 14px;"></i>
            </button>
        </div>
    `).join('');
    if (window.lucide) lucide.createIcons();
}

function updateMarcaDropdown(selectedVal) {
    const select = document.getElementById('addMarca');
    if (!select) return;

    const rawVal = selectedVal !== undefined ? selectedVal : select.value;
    const currentVal = (rawVal || '').trim().toUpperCase();
    select.innerHTML = '<option value="">Selecione a marca...</option>' +
        veiculoMarcas.map(m => `<option value="${m.nome}">${m.nome}</option>`).join('');

    if (currentVal) {
        const match = veiculoMarcas.find(m => m.nome.toUpperCase() === currentVal);
        if (match) {
            select.value = match.nome;
        } else {
            const opt = document.createElement('option');
            opt.value = currentVal;
            opt.textContent = currentVal;
            select.appendChild(opt);
            select.value = currentVal;
        }
    } else {
        select.value = '';
    }
}

async function addVeiculoMarca() {
    if (!canDo('frota_cadastros', 'add')) {
        alert('Você não tem permissão para cadastrar marcas.');
        return;
    }
    const input = document.getElementById('new_veiculo_marca');
    if (!input) return;
    const nome = input.value.trim().toUpperCase();
    if (!nome) return alert('Digite o nome da marca.');

    try {
        const { error } = await client.from('veiculo_marcas').insert([{ nome }]);
        if (error) throw error;

        if (window.registrarLog) {
            window.registrarLog('frota', 'INCLUSÃO', `Cadastrou marca de veículo: "${nome}"`);
        }

        input.value = '';
        await fetchVeiculoMarcas();
    } catch (err) {
        alert('Erro ao cadastrar marca: ' + err.message);
    }
}
window.addVeiculoMarca = addVeiculoMarca;

async function deleteVeiculoMarca(id, nome) {
    if (!canDo('frota_cadastros', 'delete')) {
        alert('Você não tem permissão para excluir marcas.');
        return;
    }
    if (!confirm(`Deseja realmente excluir a marca "${nome || id}"?`)) return;

    try {
        if (String(id).startsWith('default-')) {
            veiculoMarcas = veiculoMarcas.filter(m => m.id !== id);
            renderVeiculoMarcasList();
            updateMarcaDropdown();
            return;
        }

        const { error } = await client.from('veiculo_marcas').delete().eq('id', id);
        if (error) throw error;

        if (window.registrarLog) {
            window.registrarLog('frota', 'EXCLUSÃO', `Excluiu marca de veículo: "${nome || id}"`);
        }

        await fetchVeiculoMarcas();
    } catch (err) {
        alert('Erro ao excluir marca: ' + err.message);
    }
}
window.deleteVeiculoMarca = deleteVeiculoMarca;

// ============================================================
//  SEGURADORAS & CONTATOS DINÂMICOS
// ============================================================

const DEFAULT_VEICULO_SEGURADORAS = [
    { nome: 'PORTO SEGURO', contato: '0800 727 0800' },
    { nome: 'BRADESCO SEGUROS', contato: '0800 701 2757' },
    { nome: 'ALLIANZ SEGUROS', contato: '0800 013 0700' },
    { nome: 'TOKIO MARINE', contato: '0800 318 6546' },
    { nome: 'AZUL SEGUROS', contato: '0800 703 0203' },
    { nome: 'HDI SEGUROS', contato: '0800 701 5430' },
    { nome: 'MAPFRE SEGUROS', contato: '0800 775 4545' },
    { nome: 'LIBERTY SEGUROS', contato: '0800 701 4120' },
    { nome: 'SUHAI SEGURADORA', contato: '0800 327 8424' },
    { nome: 'SOMPO SEGUROS', contato: '0800 771 9719' },
    { nome: 'ZURICH SEGUROS', contato: '0800 729 1400' }
];

async function fetchVeiculoSeguradoras() {
    if (!client) return;
    try {
        const { data, error } = await client
            .from('veiculo_seguradoras')
            .select('id, nome, contato')
            .order('nome');
        if (error) throw error;
        if (data && data.length > 0) {
            veiculoSeguradoras = data;
        } else {
            // Auto-seed no Supabase para que fique gravado de fato no banco
            try {
                const { data: seeded, error: seedErr } = await client
                    .from('veiculo_seguradoras')
                    .insert(DEFAULT_VEICULO_SEGURADORAS)
                    .select('id, nome, contato');
                if (!seedErr && seeded && seeded.length > 0) {
                    veiculoSeguradoras = seeded;
                } else {
                    veiculoSeguradoras = DEFAULT_VEICULO_SEGURADORAS.map((m, i) => ({ id: `default-${i}`, ...m }));
                }
            } catch {
                veiculoSeguradoras = DEFAULT_VEICULO_SEGURADORAS.map((m, i) => ({ id: `default-${i}`, ...m }));
            }
        }
    } catch (err) {
        console.warn('Erro ao buscar seguradoras ou tabela ainda não criada no Supabase:', err);
        veiculoSeguradoras = DEFAULT_VEICULO_SEGURADORAS.map((m, i) => ({ id: `default-${i}`, ...m }));
    }
    renderVeiculoSeguradorasList();
    updateSeguradoraDropdown();
}

function renderVeiculoSeguradorasList() {
    const list = document.getElementById('veiculo_seguradoras_list');
    const badge = document.getElementById('seguradoras_count_badge');
    if (badge) badge.innerText = `${veiculoSeguradoras.length} seguradoras`;
    if (!list) return;

    if (!veiculoSeguradoras || veiculoSeguradoras.length === 0) {
        list.innerHTML = '<div style="text-align: center; color: var(--text-muted); font-size: 0.8rem; padding: 1rem;">Nenhuma seguradora cadastrada.</div>';
        return;
    }

    list.innerHTML = veiculoSeguradoras.map(s => `
        <div style="background: var(--bg-main); padding: 0.85rem 1rem; border-radius: 10px; display: flex; justify-content: space-between; align-items: center; border: 1px solid var(--border-card);">
            <div>
                <span style="font-weight: 700; font-size: 0.85rem; text-transform: uppercase; color: var(--text-main); display: block;">${s.nome}</span>
                <span style="font-size: 0.78rem; color: #10b981; font-weight: 600;">${s.contato ? maskContato0800Dynamic(s.contato) : 'Sem contato cadastrado'}</span>
            </div>
            <div style="display: flex; gap: 0.35rem; align-items: center;">
                <button onclick="editVeiculoSeguradora('${s.id}')" data-perm="frota_cadastros:edit" style="background: none; border: none; color: #3b82f6; cursor: pointer; padding: 0.25rem; display: flex; align-items: center;" title="Editar seguradora">
                    <i data-lucide="edit-2" style="width: 15px; height: 15px;"></i>
                </button>
                <button onclick="deleteVeiculoSeguradora('${s.id}', '${s.nome}')" data-perm="frota_cadastros:delete" style="background: none; border: none; color: #ef4444; cursor: pointer; padding: 0.25rem; display: flex; align-items: center;" title="Excluir seguradora">
                    <i data-lucide="x" style="width: 15px; height: 15px;"></i>
                </button>
            </div>
        </div>
    `).join('');
    if (window.lucide) lucide.createIcons();
}

function getSeguradoraContatoForVehicle(seguradoraNome, fallbackContato = '') {
    const val = (seguradoraNome || '').trim().toUpperCase();
    if (val && Array.isArray(veiculoSeguradoras) && veiculoSeguradoras.length > 0) {
        const found = veiculoSeguradoras.find(s => (s.nome || '').trim().toUpperCase() === val) ||
            veiculoSeguradoras.find(s => {
                const sNome = (s.nome || '').trim().toUpperCase();
                return sNome && (sNome.includes(val) || val.includes(sNome));
            });
        if (found && found.contato) {
            return found.contato;
        }
    }
    return fallbackContato || '';
}
window.getSeguradoraContatoForVehicle = getSeguradoraContatoForVehicle;

function handleSeguradoraChange() {
    const segSelect = document.getElementById('addSeguradora');
    const contatoInput = document.getElementById('addContatoSeguro');
    if (!segSelect || !contatoInput) return;

    const val = (segSelect.value || '').trim().toUpperCase();
    if (!val) {
        contatoInput.value = '';
        return;
    }

    const contato = getSeguradoraContatoForVehicle(val, '');
    contatoInput.value = contato ? maskContato0800Dynamic(contato) : '';
}
window.handleSeguradoraChange = handleSeguradoraChange;

function updateSeguradoraDropdown(selectedVal) {
    const select = document.getElementById('addSeguradora');
    if (!select) return;

    const rawVal = selectedVal !== undefined ? selectedVal : select.value;
    const currentVal = (rawVal || '').trim().toUpperCase();
    select.innerHTML = '<option value="">Selecione a seguradora...</option>' +
        veiculoSeguradoras.map(s => `<option value="${s.nome}">${s.nome}</option>`).join('');

    if (currentVal) {
        const match = veiculoSeguradoras.find(s => s.nome.toUpperCase() === currentVal);
        if (match) {
            select.value = match.nome;
        } else {
            const opt = document.createElement('option');
            opt.value = currentVal;
            opt.textContent = currentVal;
            select.appendChild(opt);
            select.value = currentVal;
        }
    } else {
        select.value = '';
    }
    handleSeguradoraChange();
}
window.updateSeguradoraDropdown = updateSeguradoraDropdown;

function editVeiculoSeguradora(id) {
    const s = veiculoSeguradoras.find(item => item.id === id);
    if (!s) return;

    const editIdInput = document.getElementById('edit_seguradora_id');
    const nomeInput = document.getElementById('new_seguradora_nome');
    const contatoInput = document.getElementById('new_seguradora_contato');
    const btnSave = document.getElementById('btn_save_seguradora');
    const btnCancel = document.getElementById('btn_cancel_seguradora');

    if (editIdInput) editIdInput.value = s.id;
    if (nomeInput) {
        nomeInput.value = s.nome;
        nomeInput.focus();
    }
    if (contatoInput) contatoInput.value = s.contato || '';

    if (btnSave) {
        btnSave.title = 'Salvar Alterações';
        btnSave.innerHTML = '<i data-lucide="check" style="width: 16px; height: 16px;"></i>';
    }
    if (btnCancel) btnCancel.style.display = 'flex';
    if (window.lucide) lucide.createIcons();
}
window.editVeiculoSeguradora = editVeiculoSeguradora;

function cancelEditVeiculoSeguradora() {
    const editIdInput = document.getElementById('edit_seguradora_id');
    const nomeInput = document.getElementById('new_seguradora_nome');
    const contatoInput = document.getElementById('new_seguradora_contato');
    const btnSave = document.getElementById('btn_save_seguradora');
    const btnCancel = document.getElementById('btn_cancel_seguradora');

    if (editIdInput) editIdInput.value = '';
    if (nomeInput) nomeInput.value = '';
    if (contatoInput) contatoInput.value = '';

    if (btnSave) {
        btnSave.title = 'Adicionar Seguradora';
        btnSave.innerHTML = '<i data-lucide="plus" style="width: 16px; height: 16px;"></i>';
    }
    if (btnCancel) btnCancel.style.display = 'none';
    if (window.lucide) lucide.createIcons();
}
window.cancelEditVeiculoSeguradora = cancelEditVeiculoSeguradora;

async function saveVeiculoSeguradora() {
    const editIdInput = document.getElementById('edit_seguradora_id');
    const editId = editIdInput ? editIdInput.value.trim() : '';

    if (editId) {
        if (!canDo('frota_cadastros', 'edit')) {
            alert('Você não tem permissão para editar seguradoras.');
            return;
        }
        const nomeInput = document.getElementById('new_seguradora_nome');
        const contatoInput = document.getElementById('new_seguradora_contato');
        if (!nomeInput) return;

        const nome = nomeInput.value.trim().toUpperCase();
        const contato = contatoInput ? contatoInput.value.trim() : '';
        if (!nome) return alert('Digite o nome da seguradora.');

        const prevSeg = veiculoSeguradoras.find(s => String(s.id) === String(editId));
        const oldNome = prevSeg ? (prevSeg.nome || '').trim().toUpperCase() : nome;

        try {
            if (String(editId).startsWith('default-')) {
                const idx = veiculoSeguradoras.findIndex(s => s.id === editId);
                if (idx >= 0) {
                    veiculoSeguradoras[idx].nome = nome;
                    veiculoSeguradoras[idx].contato = contato;
                }
            } else {
                const { error } = await client
                    .from('veiculo_seguradoras')
                    .update({ nome, contato })
                    .eq('id', editId);
                if (error) throw error;
            }

            // Propagar atualização de nome e contato para todos os veículos já vinculados a esta seguradora
            const linkedVehicles = (vehicles || []).filter(v => {
                const vSeg = (v.seguradora || '').trim().toUpperCase();
                if (!vSeg) return false;
                return vSeg === oldNome || vSeg === nome ||
                    (vSeg.length >= 4 && (oldNome.includes(vSeg) || nome.includes(vSeg)));
            });
            if (linkedVehicles.length > 0 && client) {
                const linkedIds = linkedVehicles.map(v => v.id);
                const { error: errSyncVeh } = await client
                    .from('veiculos')
                    .update({ seguradora: nome, contato_seguro: contato })
                    .in('id', linkedIds);
                if (errSyncVeh) {
                    console.warn('Aviso ao sincronizar contato nos veículos vinculados:', errSyncVeh.message);
                } else {
                    linkedVehicles.forEach(v => {
                        v.seguradora = nome;
                        v.contato_seguro = contato;
                    });
                }
            }

            if (window.registrarLog) {
                window.registrarLog('frota', 'ALTERAÇÃO', `Atualizou seguradora: "${nome}" (${contato || 'Sem contato'}) — ${linkedVehicles.length} veículo(s) sincronizado(s)`);
            }

            cancelEditVeiculoSeguradora();
            await fetchVeiculoSeguradoras();
        } catch (err) {
            alert('Erro ao atualizar seguradora: ' + err.message);
        }
    } else {
        await addVeiculoSeguradora();
    }
}
window.saveVeiculoSeguradora = saveVeiculoSeguradora;

async function addVeiculoSeguradora() {
    if (!canDo('frota_cadastros', 'add')) {
        alert('Você não tem permissão para cadastrar seguradoras.');
        return;
    }
    const nomeInput = document.getElementById('new_seguradora_nome');
    const contatoInput = document.getElementById('new_seguradora_contato');
    if (!nomeInput) return;

    const nome = nomeInput.value.trim().toUpperCase();
    const contato = contatoInput ? contatoInput.value.trim() : '';

    if (!nome) return alert('Digite o nome da seguradora.');

    try {
        const { error } = await client.from('veiculo_seguradoras').insert([{ nome, contato }]);
        if (error) throw error;

        if (window.registrarLog) {
            window.registrarLog('frota', 'INCLUSÃO', `Cadastrou seguradora: "${nome}" (${contato || 'Sem contato'})`);
        }

        nomeInput.value = '';
        if (contatoInput) contatoInput.value = '';
        await fetchVeiculoSeguradoras();
    } catch (err) {
        alert('Erro ao cadastrar seguradora: ' + err.message);
    }
}
window.addVeiculoSeguradora = addVeiculoSeguradora;

async function deleteVeiculoSeguradora(id, nome) {
    if (!canDo('frota_cadastros', 'delete')) {
        alert('Você não tem permissão para excluir seguradoras.');
        return;
    }
    if (!confirm(`Deseja realmente excluir a seguradora "${nome || id}"?`)) return;

    try {
        if (String(id).startsWith('default-')) {
            veiculoSeguradoras = veiculoSeguradoras.filter(s => s.id !== id);
            renderVeiculoSeguradorasList();
            updateSeguradoraDropdown();
            return;
        }

        const { error } = await client.from('veiculo_seguradoras').delete().eq('id', id);
        if (error) throw error;

        if (window.registrarLog) {
            window.registrarLog('frota', 'EXCLUSÃO', `Excluiu seguradora: "${nome || id}"`);
        }

        await fetchVeiculoSeguradoras();
    } catch (err) {
        alert('Erro ao excluir seguradora: ' + err.message);
    }
}
window.deleteVeiculoSeguradora = deleteVeiculoSeguradora;

// ============================================================
//  FORMAS DE PAGAMENTO DE SEGURO DINÂMICAS
// ============================================================

const DEFAULT_SEGURO_FORMAS = ['BOLETO', 'CARTÃO', 'PIX', 'DÉBITO EM CONTA', 'TRANSFERÊNCIA', 'FATURADO'];

async function fetchSeguroFormasPagamento() {
    if (!client) return;
    try {
        const { data, error } = await client
            .from('veiculo_seguro_formas_pagamento')
            .select('id, nome')
            .order('nome');
        if (error) throw error;
        if (data && data.length > 0) {
            seguroFormasPagamento = data;
        } else {
            // Auto-seed no Supabase para que fique gravado de fato no banco
            try {
                const seedList = DEFAULT_SEGURO_FORMAS.map(nome => ({ nome }));
                const { data: seeded, error: seedErr } = await client
                    .from('veiculo_seguro_formas_pagamento')
                    .insert(seedList)
                    .select('id, nome');
                if (!seedErr && seeded && seeded.length > 0) {
                    seguroFormasPagamento = seeded;
                } else {
                    seguroFormasPagamento = DEFAULT_SEGURO_FORMAS.map((m, i) => ({ id: `default-${i}`, nome: m }));
                }
            } catch {
                seguroFormasPagamento = DEFAULT_SEGURO_FORMAS.map((m, i) => ({ id: `default-${i}`, nome: m }));
            }
        }
    } catch (err) {
        console.warn('Erro ao buscar formas de pagamento ou tabela ainda não criada no Supabase:', err);
        seguroFormasPagamento = DEFAULT_SEGURO_FORMAS.map((m, i) => ({ id: `default-${i}`, nome: m }));
    }
    renderSeguroFormasPagamentoList();
    updateSeguroFormaPagamentoDropdown();
}

function renderSeguroFormasPagamentoList() {
    const list = document.getElementById('seguro_formas_pagamento_list');
    const badge = document.getElementById('formas_pagamento_count_badge');
    if (badge) badge.innerText = `${seguroFormasPagamento.length} opções`;
    if (!list) return;

    if (!seguroFormasPagamento || seguroFormasPagamento.length === 0) {
        list.innerHTML = '<div style="text-align: center; color: var(--text-muted); font-size: 0.8rem; padding: 1rem;">Nenhuma forma cadastrada.</div>';
        return;
    }

    list.innerHTML = seguroFormasPagamento.map(m => `
        <div style="background: var(--bg-main); padding: 0.85rem 1rem; border-radius: 10px; display: flex; justify-content: space-between; align-items: center; border: 1px solid var(--border-card);">
            <span style="font-weight: 700; font-size: 0.85rem; text-transform: uppercase; color: var(--text-main);">${m.nome}</span>
            <button onclick="deleteSeguroFormaPagamento('${m.id}', '${m.nome}')" data-perm="frota_cadastros:delete" style="background: none; border: none; color: #ef4444; cursor: pointer; padding: 0.2rem; display: flex; align-items: center;" title="Excluir forma de pagamento">
                <i data-lucide="x" style="width: 14px; height: 14px;"></i>
            </button>
        </div>
    `).join('');
    if (window.lucide) lucide.createIcons();
}

function updateSeguroFormaPagamentoDropdown(selectedVal) {
    const select = document.getElementById('addFormaPagamento');
    if (!select) return;

    const rawVal = selectedVal !== undefined ? selectedVal : select.value;
    const currentVal = (rawVal || '').trim().toUpperCase();
    select.innerHTML = '<option value="">Selecione...</option>' +
        seguroFormasPagamento.map(m => `<option value="${m.nome}">${m.nome}</option>`).join('');

    if (currentVal) {
        const match = seguroFormasPagamento.find(m => m.nome.toUpperCase() === currentVal);
        if (match) {
            select.value = match.nome;
        } else {
            const opt = document.createElement('option');
            opt.value = currentVal;
            opt.textContent = currentVal;
            select.appendChild(opt);
            select.value = currentVal;
        }
    } else {
        select.value = '';
    }
}

async function addSeguroFormaPagamento() {
    if (!canDo('frota_cadastros', 'add')) {
        alert('Você não tem permissão para cadastrar formas de pagamento.');
        return;
    }
    const input = document.getElementById('new_seguro_forma_pagamento');
    if (!input) return;
    const nome = input.value.trim().toUpperCase();
    if (!nome) return alert('Digite o nome da forma de pagamento.');

    try {
        const { error } = await client.from('veiculo_seguro_formas_pagamento').insert([{ nome }]);
        if (error) throw error;

        if (window.registrarLog) {
            window.registrarLog('frota', 'INCLUSÃO', `Cadastrou forma de pagamento de seguro: "${nome}"`);
        }

        input.value = '';
        await fetchSeguroFormasPagamento();
    } catch (err) {
        alert('Erro ao cadastrar forma de pagamento: ' + err.message);
    }
}
window.addSeguroFormaPagamento = addSeguroFormaPagamento;

async function deleteSeguroFormaPagamento(id, nome) {
    if (!canDo('frota_cadastros', 'delete')) {
        alert('Você não tem permissão para excluir formas de pagamento.');
        return;
    }
    if (!confirm(`Deseja realmente excluir a forma de pagamento "${nome || id}"?`)) return;

    try {
        if (String(id).startsWith('default-')) {
            seguroFormasPagamento = seguroFormasPagamento.filter(m => m.id !== id);
            renderSeguroFormasPagamentoList();
            updateSeguroFormaPagamentoDropdown();
            return;
        }

        const { error } = await client.from('veiculo_seguro_formas_pagamento').delete().eq('id', id);
        if (error) throw error;

        if (window.registrarLog) {
            window.registrarLog('frota', 'EXCLUSÃO', `Excluiu forma de pagamento de seguro: "${nome || id}"`);
        }

        await fetchSeguroFormasPagamento();
    } catch (err) {
        alert('Erro ao excluir forma de pagamento: ' + err.message);
    }
}
window.deleteSeguroFormaPagamento = deleteSeguroFormaPagamento;

// ============================================================
//  SUB-ABAS EM CADASTROS
// ============================================================

function switchSetupSubTab(subTabKey) {
    const tabs = ['marcas', 'seguradoras', 'formas_pagamento', 'motivos_inativo'];
    tabs.forEach(t => {
        const btn = document.getElementById(`subtab-btn-${t}`);
        const panel = document.getElementById(`setupPanel-${t}`);
        if (btn) {
            if (t === subTabKey) {
                btn.classList.add('active');
            } else {
                btn.classList.remove('active');
            }
        }
        if (panel) {
            panel.style.display = (t === subTabKey) ? 'block' : 'none';
        }
    });
    if (window.lucide) lucide.createIcons();
}
window.switchSetupSubTab = switchSetupSubTab;

// ============================================================
//  LINK PÚBLICO DE CONSULTA RÁPIDA (CONDUTORES SEM LOGIN)
// ============================================================

let currentPublicFleetLinkRecord = null;

function generateSecureFleetToken() {
    const bytes = new Uint8Array(16);
    if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
        window.crypto.getRandomValues(bytes);
    } else {
        for (let i = 0; i < bytes.length; i++) {
            bytes[i] = Math.floor(Math.random() * 256);
        }
    }
    return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

function buildPublicFleetLinkUrl(token) {
    const baseUrl = new URL('consulta-frota.html', window.location.href);
    baseUrl.searchParams.set('k', token || '');
    return baseUrl.toString();
}

function isMissingPublicFleetTableError(error) {
    const msg = String(error?.message || error?.details || '').toLowerCase();
    const code = String(error?.code || '');
    return code === '42P01' || code === 'PGRST205' || msg.includes('frota_consulta_publica_links');
}

function renderPublicFleetLinkModalState() {
    const rec = currentPublicFleetLinkRecord;
    const input = document.getElementById('publicFleetLinkInput');
    const badge = document.getElementById('publicFleetLinkStatusBadge');
    const hint = document.getElementById('publicFleetLinkStatusHint');
    const toggleBtn = document.getElementById('btnTogglePublicFleetLink');

    if (!rec) return;
    if (input) input.value = buildPublicFleetLinkUrl(rec.token);

    const isActive = rec.ativo !== false;
    if (badge) {
        if (isActive) {
            badge.textContent = '● ATIVO';
            badge.style.background = 'rgba(16, 185, 129, 0.15)';
            badge.style.color = '#10b981';
            badge.style.borderColor = 'rgba(16, 185, 129, 0.32)';
        } else {
            badge.textContent = '● PAUSADO';
            badge.style.background = 'rgba(239, 68, 68, 0.14)';
            badge.style.color = '#ef4444';
            badge.style.borderColor = 'rgba(239, 68, 68, 0.32)';
        }
    }
    if (hint) {
        hint.textContent = isActive
            ? 'Somente leitura · Sem login'
            : 'Acesso bloqueado temporariamente';
    }
    if (toggleBtn) {
        toggleBtn.textContent = isActive ? 'Pausar Link' : 'Reativar Link';
    }
}

async function openPublicFleetLinkModal() {
    const modal = document.getElementById('publicFleetLinkModal');
    const loadingEl = document.getElementById('publicFleetLinkLoading');
    const bodyEl = document.getElementById('publicFleetLinkBody');
    const warnEl = document.getElementById('publicFleetLinkSqlWarning');
    if (!modal) return;

    modal.style.display = 'flex';
    modal.classList.add('active');
    if (loadingEl) loadingEl.style.display = 'block';
    if (bodyEl) bodyEl.style.display = 'none';
    if (warnEl) warnEl.style.display = 'none';
    if (window.lucide) lucide.createIcons();

    try {
        const empresaId = window.currentEmpresaId || null;
        let query = client
            .from('frota_consulta_publica_links')
            .select('id, empresa_id, token, ativo, titulo, updated_by, updated_at')
            .limit(1);
        if (empresaId) {
            query = query.eq('empresa_id', empresaId);
        } else {
            query = query.is('empresa_id', null);
        }

        const { data, error } = await query;
        if (error) {
            if (isMissingPublicFleetTableError(error)) {
                if (loadingEl) loadingEl.style.display = 'none';
                if (warnEl) warnEl.style.display = 'block';
                if (window.lucide) lucide.createIcons();
                return;
            }
            throw error;
        }

        let record = data && data.length > 0 ? data[0] : null;
        if (!record) {
            const userEmail = window.currentUser?.email || 'sistema';
            const { data: created, error: createErr } = await client
                .from('frota_consulta_publica_links')
                .insert([{
                    empresa_id: empresaId,
                    token: generateSecureFleetToken(),
                    ativo: true,
                    titulo: 'Consulta Rápida da Frota',
                    updated_by: userEmail
                }])
                .select('id, empresa_id, token, ativo, titulo, updated_by, updated_at')
                .single();
            if (createErr) throw createErr;
            record = created;
        }

        currentPublicFleetLinkRecord = record;
        renderPublicFleetLinkModalState();
        if (loadingEl) loadingEl.style.display = 'none';
        if (bodyEl) bodyEl.style.display = 'flex';
        if (window.lucide) lucide.createIcons();
    } catch (err) {
        console.error('Erro ao carregar link de consulta rápida:', err);
        if (loadingEl) loadingEl.style.display = 'none';
        if (isMissingPublicFleetTableError(err)) {
            if (warnEl) warnEl.style.display = 'block';
        } else {
            alert('Erro ao carregar link de consulta rápida: ' + (err?.message || err));
            closePublicFleetLinkModal();
        }
    }
}
window.openPublicFleetLinkModal = openPublicFleetLinkModal;

function closePublicFleetLinkModal() {
    const modal = document.getElementById('publicFleetLinkModal');
    if (modal) {
        modal.style.display = 'none';
        modal.classList.remove('active');
    }
}
window.closePublicFleetLinkModal = closePublicFleetLinkModal;

function copyPublicFleetLink() {
    const input = document.getElementById('publicFleetLinkInput');
    const url = input ? input.value.trim() : '';
    if (!url) return;

    const onSuccess = () => {
        if (typeof showToast === 'function') {
            showToast('Link copiado! Pronto para enviar aos condutores.', 'success');
        } else {
            alert('Link copiado com sucesso!');
        }
    };

    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(url).then(onSuccess).catch(() => {
            input.select();
            document.execCommand('copy');
            onSuccess();
        });
    } else {
        input.select();
        document.execCommand('copy');
        onSuccess();
    }
}
window.copyPublicFleetLink = copyPublicFleetLink;

function sharePublicFleetLinkWhatsApp() {
    const input = document.getElementById('publicFleetLinkInput');
    const url = input ? input.value.trim() : '';
    if (!url) return;
    const msg = `🚗 *Consulta Rápida da Frota*\n\nAcesse o link abaixo para consultar placa, combustível, chassi e dados do seguro dos veículos ativos (não precisa de login):\n\n${url}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
}
window.sharePublicFleetLinkWhatsApp = sharePublicFleetLinkWhatsApp;

function previewPublicFleetLink() {
    const input = document.getElementById('publicFleetLinkInput');
    const url = input ? input.value.trim() : '';
    if (!url) return;
    window.open(url, '_blank', 'noopener');
}
window.previewPublicFleetLink = previewPublicFleetLink;

async function togglePublicFleetLinkActive() {
    if (!currentPublicFleetLinkRecord) return;
    const newState = currentPublicFleetLinkRecord.ativo === false;
    const userEmail = window.currentUser?.email || 'sistema';

    try {
        const { data, error } = await client
            .from('frota_consulta_publica_links')
            .update({
                ativo: newState,
                updated_by: userEmail,
                updated_at: new Date().toISOString()
            })
            .eq('id', currentPublicFleetLinkRecord.id)
            .select('id, empresa_id, token, ativo, titulo, updated_by, updated_at')
            .single();
        if (error) throw error;

        currentPublicFleetLinkRecord = data;
        renderPublicFleetLinkModalState();
        if (typeof registrarLog === 'function') {
            registrarLog('frota', 'ALTERAÇÃO', `DETALHE: ${newState ? 'Reativou' : 'Pausou'} o link público de consulta rápida da frota.`);
        }
        if (typeof showToast === 'function') {
            showToast(newState ? 'Link reativado com sucesso!' : 'Link pausado com sucesso!', 'success');
        }
    } catch (err) {
        alert('Erro ao atualizar status do link: ' + (err?.message || err));
    }
}
window.togglePublicFleetLinkActive = togglePublicFleetLinkActive;

async function regeneratePublicFleetLinkToken() {
    if (!currentPublicFleetLinkRecord) return;
    const ok = confirm(
        'Tem certeza que deseja gerar um NOVO link?\n\n' +
        'O link anterior deixará de funcionar IMEDIATAMENTE e você precisará enviar o novo endereço aos condutores.'
    );
    if (!ok) return;

    const newToken = generateSecureFleetToken();
    const userEmail = window.currentUser?.email || 'sistema';

    try {
        const { data, error } = await client
            .from('frota_consulta_publica_links')
            .update({
                token: newToken,
                ativo: true,
                updated_by: userEmail,
                updated_at: new Date().toISOString()
            })
            .eq('id', currentPublicFleetLinkRecord.id)
            .select('id, empresa_id, token, ativo, titulo, updated_by, updated_at')
            .single();
        if (error) throw error;

        currentPublicFleetLinkRecord = data;
        renderPublicFleetLinkModalState();
        if (typeof registrarLog === 'function') {
            registrarLog('frota', 'ALTERAÇÃO', 'DETALHE: Gerou novo token e revogou o link anterior de consulta rápida da frota.');
        }
        if (typeof showToast === 'function') {
            showToast('Novo link gerado! O anterior foi revogado.', 'success');
        }
    } catch (err) {
        alert('Erro ao gerar novo link: ' + (err?.message || err));
    }
}
window.regeneratePublicFleetLinkToken = regeneratePublicFleetLinkToken;

window.__frotaMaintDraftHelpers = {
    inspectMaintDraftState
};



