const ADMIN_PASSWORD = "M@nu2398";

// --- Configuração Supabase ---
let supabaseClient = null;

// --- Estado Global ---
const state = {
    manutencoes: [],
    vehicles: [],
    motoristas: [],
    oficinas: [],
    acoes: [],
    tipos: [],
    servicos: [],
    editingId: null,
    currentMaintItems: [],
    currentSetupTab: 'fornecedores',
    charts: {},
    showRowColors: false, // 🎨 Controle de visualização de cores nas linhas
    statusFilters: ['TODOS'],
    showConcluidos: true, // 👁️ Controle de exibição de manutenções concluídas
    sortField: 'km_faltante',
    sortOrder: 'asc',
    currentPage: 1,
    pageSize: 100,
    selectedMaintOsIds: [],
    selectedMaintOsVehicleId: null,
    selectedManualOsId: null,
    openOsForManual: []
};

window.maintState = state;
window.getMaintSupabase = () => supabaseClient;

// --- Global Utilities ---
const cleanNumber = (val) => {
    if (typeof val === 'number') return val;
    if (!val) return 0;
    let s = String(val).replace('R$', '').trim();
    if (s.includes(',') && s.includes('.')) s = s.replace(/\./g, '').replace(',', '.');
    else if (s.includes(',')) s = s.replace(',', '.');
    return parseFloat(s) || 0;
};

const showToast = (msg, type = 'success') => {
    const toast = document.getElementById('toast');
    const toastMsg = document.getElementById('toastMsg');
    if (!toast || !toastMsg) return;
    toastMsg.innerText = msg;
    toast.className = `toast active ${type}`;
    setTimeout(() => toast.classList.remove('active'), 3000);
};
window.maintShowToast = showToast;

function hasMaintPerm(mod, action) {
    if (String(window.currentUserRole || '').toLowerCase() === 'admin') return true;
    if (typeof window.canDo === 'function') return !!window.canDo(mod, action);
    return false;
}

function canSelectMaintItemsForOS() {
    return hasMaintPerm('manutencao_emissao_os', 'add') || hasMaintPerm('manutencao_emissao_os', 'edit');
}

window.openLinkedOSFromMaint = function(osId) {
    if (!hasMaintPerm('manutencao_emissao_os', 'view')) {
        showToast('Você não tem permissão para visualizar Ordens de Serviço.', 'error');
        return;
    }
    if (typeof window.openOSDetailModal === 'function') {
        window.openOSDetailModal(osId);
    } else if (typeof window.openOSModal === 'function' && hasMaintPerm('manutencao_emissao_os', 'edit')) {
        window.openOSModal(osId);
    }
};

// --- Initialization ---
document.addEventListener('DOMContentLoaded', async () => {
    if (typeof window.showLoader === 'function') window.showLoader();
    if (window.supabaseClient) {
        supabaseClient = window.supabaseClient;
        updateStatus('Conectado', 'success');
        await loadInitialData();
        setupFormListeners();
    } else if (window.supabase) {
        supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
        updateStatus('Conectado', 'success');
        await loadInitialData();
        setupFormListeners();
    } else {
        updateStatus('Erro Supabase', 'error');
    }
    if (typeof window.hideLoader === 'function') window.hideLoader();
});

function updateStatus(text, type) {
    const status = document.getElementById('connectionStatus');
    if (status) {
        status.querySelector('span').innerText = text;
        status.querySelector('.status-indicator').style.background = type === 'success' ? '#10b981' : '#ef4444';
    }
}

async function fetchAllManutencoes() {
    const BATCH_SIZE = 1000;
    const MAX_REGISTROS = 10000;
    const modes = ['deep', 'items', 'raw'];

    for (const mode of modes) {
        try {
            let collected = [];
            const seen = new Set();

            for (let offset = 0; offset < MAX_REGISTROS; offset += BATCH_SIZE) {
                let query = supabaseClient.from('manutencoes');
                if (mode === 'deep') {
                    query = query.select(`
                        *,
                        veiculos:veiculo_id (placa, modelo),
                        fornecedores:oficina_id (nome, nome_fantasia),
                        manutencao_tipos:tipo_id (descricao),
                        manutencao_itens (
                            *,
                            manutencao_acoes:acao_id (descricao)
                        )
                    `);
                } else if (mode === 'items') {
                    query = query.select('*, manutencao_itens(*)');
                } else {
                    query = query.select('*');
                }

                const { data, error } = await query
                    .order('data', { ascending: false })
                    .order('id', { ascending: false })
                    .range(offset, offset + BATCH_SIZE - 1);

                if (error) throw error;
                if (!data || data.length === 0) break;

                data.forEach(row => {
                    if (row && row.id && !seen.has(row.id)) {
                        seen.add(row.id);
                        collected.push(row);
                    }
                });

                if (data.length < BATCH_SIZE) break;
            }

            return collected;
        } catch (err) {
            console.warn(`[Manutenção] Falha ao buscar manutenções no modo "${mode}":`, err);
        }
    }

    return [];
}

async function hydrateManutencoesList(mData) {
    const rows = Array.isArray(mData) ? mData : [];

    // Garante que todo cabeçalho possua seus itens vinculados buscando diretamente se faltar (em chunks de 200)
    const missingItemsMaintIds = rows
        .filter(m => !m.manutencao_itens || m.manutencao_itens.length === 0)
        .map(m => m.id)
        .filter(Boolean);

    if (missingItemsMaintIds.length > 0) {
        try {
            const itemMap = {};
            const CHUNK_SIZE = 200;
            for (let i = 0; i < missingItemsMaintIds.length; i += CHUNK_SIZE) {
                const chunk = missingItemsMaintIds.slice(i, i + CHUNK_SIZE);
                const { data: directItems } = await supabaseClient
                    .from('manutencao_itens')
                    .select('*')
                    .in('manutencao_id', chunk);

                if (directItems && directItems.length > 0) {
                    directItems.forEach(it => {
                        if (!itemMap[it.manutencao_id]) itemMap[it.manutencao_id] = [];
                        itemMap[it.manutencao_id].push(it);
                    });
                }
            }

            rows.forEach(m => {
                if ((!m.manutencao_itens || m.manutencao_itens.length === 0) && itemMap[m.id]) {
                    m.manutencao_itens = itemMap[m.id];
                }
            });
        } catch (dErr) {
            console.warn('[Manutenção] Erro na verificação direta de itens:', dErr);
        }
    }

    const hydrated = rows.filter(m => m.manutencao_itens && m.manutencao_itens.length > 0);
    hydrated.forEach(m => {
        if (!m.veiculos && m.veiculo_id) {
            const matchedVeh = (state.vehicles || []).find(v => v.id === m.veiculo_id);
            if (matchedVeh) {
                m.veiculos = { placa: matchedVeh.placa, modelo: matchedVeh.modelo };
            }
        }
        if (m.oficina_id && (!m.fornecedores || m.fornecedores.nome_fantasia === undefined)) {
            const matchedOf = (state.oficinas || []).find(o => String(o.id) === String(m.oficina_id));
            if (matchedOf) {
                m.fornecedores = {
                    nome: m.fornecedores?.nome || matchedOf.nome || '',
                    nome_fantasia: matchedOf.nome_fantasia || ''
                };
            }
        }

        if (m.manutencao_itens) {
            m.manutencao_itens.forEach(i => {
                if (!i.manutencao_tipos) {
                    const matchedTipo = (state.tipos || []).find(t => t.id === (i.tipo_id || m.tipo_id));
                    if (matchedTipo) {
                        i.manutencao_tipos = { descricao: matchedTipo.descricao };
                    } else if (m.manutencao_tipos) {
                        i.manutencao_tipos = { descricao: m.manutencao_tipos.descricao };
                    }
                }
                if (!i.manutencao_acoes && i.acao_id) {
                    const matchedAcao = (state.acoes || []).find(a => a.id === i.acao_id);
                    if (matchedAcao) {
                        i.manutencao_acoes = { descricao: matchedAcao.descricao };
                    }
                }
                if (!i.tipo_id && m.tipo_id) {
                    i.tipo_id = m.tipo_id;
                }
            });
        }
    });

    return hydrated;
}

async function loadInitialData() {
    try {
        const { data: v } = await supabaseClient.from('veiculos').select('*').order('placa');
        const { data: mot } = await supabaseClient.from('motoristas').select('id, nome_completo, contato_whatsapp').order('nome_completo');
        const { data: o } = await supabaseClient.from('fornecedores').select('*').order('nome');
        const { data: a } = await supabaseClient.from('manutencao_acoes').select('*').order('descricao');
        const { data: t } = await supabaseClient.from('manutencao_tipos').select('*').order('descricao');
        const { data: sv } = await supabaseClient.from('manutencao_servicos').select('*').order('descricao');

        state.vehicles = v || [];
        state.motoristas = mot || [];
        state.oficinas = o || [];
        state.acoes = a || [];
        state.tipos = t || [];
        state.servicos = sv || [];

        // Busca paginada completa de manutenções (superando o limite padrão de 1000 linhas)
        const mData = await fetchAllManutencoes();
        state.manutencoes = await hydrateManutencoesList(mData);

        if (typeof window.loadPlanosAndOSData === 'function') {
            await window.loadPlanosAndOSData();
        }

        // --- Auto-Desagrupamento de Manutenções Múltiplas ---
        const grouped = state.manutencoes.filter(m => m.manutencao_itens && m.manutencao_itens.length > 1);
        if (grouped.length > 0) {
            console.log(`🛠️ Desagrupando ${grouped.length} manutenção(ões) com múltiplos itens...`);
            let splitDone = false;
            for (const parentMaint of grouped) {
                const extraItems = parentMaint.manutencao_itens.slice(1);
                for (const item of extraItems) {
                    try {
                        const { data: newH, error: newHErr } = await supabaseClient.from('manutencoes').insert([{
                            veiculo_id: parentMaint.veiculo_id,
                            oficina_id: parentMaint.oficina_id,
                            tipo_id: item.tipo_id || parentMaint.tipo_id || null,
                            data: parentMaint.data,
                            km_atual: parentMaint.km_atual || 0,
                            status: parentMaint.status || 'PENDENTE',
                            empresa_id: parentMaint.empresa_id || window.currentEmpresaId || null
                        }]).select().single();

                        if (!newHErr && newH) {
                            await supabaseClient.from('manutencao_itens').update({ manutencao_id: newH.id }).eq('id', item.id);
                            splitDone = true;
                        }
                    } catch (splitErr) {
                        console.error('Erro ao desagrupar item de manutenção:', splitErr);
                    }
                }
            }
            if (splitDone) {
                const refreshed = await fetchAllManutencoes();
                if (refreshed && refreshed.length > 0) {
                    state.manutencoes = await hydrateManutencoesList(refreshed);
                }
            }
        }


        // --- Injeção do KM Atual via View otimizada (view_veiculo_km_atual) ---
        try {
            const { data: kmData, error: kmError } = await supabaseClient
                .from('view_veiculo_km_atual')
                .select('veiculo_id, km_atual');

            const kmMap = {};
            if (!kmError && kmData && kmData.length > 0) {
                kmData.forEach(r => {
                    kmMap[r.veiculo_id] = parseFloat(r.km_atual) || 0;
                });
            } else {
                // Fallback paginado para caso a view falhe ou não esteja disponível
                let allAbastecimentos = [];
                let from = 0;
                let finished = false;
                while (!finished) {
                    const { data: page, error: pageErr } = await supabaseClient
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
                    allAbastecimentos.forEach(ab => {
                        kmMap[ab.veiculo_id] = parseFloat(ab.km_atual) || 0;
                    });
                }
            }

            // O KM Atual do veículo é mantido fiel à view/último odômetro registrado no sistema (Hub)
            state.vehicles.forEach(veh => {
                veh.km_atual = kmMap[veh.id] ?? parseFloat(veh.km_atual) ?? 0;
            });
            console.log('[Manutenção] KM Atual dos veículos injetado com sucesso:', Object.keys(kmMap).length, 'veículos.');
        } catch (kmErr) {
            console.warn('[Manutenção] Erro ao carregar KM atual dos veículos:', kmErr);
            state.vehicles.forEach(veh => {
                veh.km_atual = parseFloat(veh.km_atual) || 0;
            });
        }

        // --- Vinculação Automática de Quantidades e Número de Notas de Compras / Estoque ---
        try {
            // Coleta todos os códigos de compra referenciados nos itens (ex: [ID:NC-117194])
            const compraIdsSet = new Set();
            state.manutencoes.forEach(m => {
                (m.manutencao_itens || []).forEach(i => {
                    const match = (i.descricao || '').match(/\[ID:([^\]]+)\]/i);
                    if (match && match[1]) {
                        const cId = match[1].trim();
                        compraIdsSet.add(cId);
                        m.compra_id = cId;
                    }
                });
            });

            if (compraIdsSet.size > 0) {
                const idList = Array.from(compraIdsSet);
                
                // Busca tanto compras (para número da nota) quanto itens de compra (para quantidades)
                const [comprasRes, compraItensRes] = await Promise.all([
                    supabaseClient.from('compras').select('id, numero_nota').in('id', idList),
                    supabaseClient.from('compra_itens').select('compra_id, produto, quantidade').in('compra_id', idList)
                ]);

                const comprasMap = {};
                (comprasRes.data || []).forEach(c => {
                    comprasMap[c.id] = c.numero_nota;
                });

                const compraItensData = compraItensRes.data || [];

                state.manutencoes.forEach(m => {
                    if (m.compra_id && comprasMap[m.compra_id]) {
                        m.numero_nota = comprasMap[m.compra_id];
                    }

                    (m.manutencao_itens || []).forEach(i => {
                        const match = (i.descricao || '').match(/\[ID:([^\]]+)\]/i);
                        if (match && match[1]) {
                            const cId = match[1].trim();
                            if (!m.numero_nota && comprasMap[cId]) {
                                m.numero_nota = comprasMap[cId];
                            }
                            if (i.quantidade === undefined || i.quantidade === null || i.quantidade <= 0) {
                                const descClean = (i.descricao || '').replace(/\[ID:[^\]]+\]\s*/i, '').trim().toLowerCase();
                                const matchedItem = compraItensData.find(ci => 
                                    ci.compra_id === cId && 
                                    (ci.produto && (descClean.includes(ci.produto.trim().toLowerCase()) || ci.produto.trim().toLowerCase().includes(descClean)))
                                );
                                if (matchedItem && matchedItem.quantidade) {
                                    i.quantidade = parseFloat(matchedItem.quantidade);
                                }
                            }
                        }
                    });
                });
            }
        } catch (compraErr) {
            console.warn('[Manutenção] Erro ao carregar dados complementares de compras:', compraErr);
        }

        populateDropdowns();
        renderMaintTable();
        calculateMaintStats();
        renderMaintAlerts();

        if (!window._appliedUrlPlacaFilter) {
            const urlPlaca = new URLSearchParams(window.location.search).get('placa');
            if (urlPlaca && urlPlaca.trim()) {
                window._appliedUrlPlacaFilter = true;
                filterByPlate(urlPlaca.trim().toUpperCase());
            }
        }
    } catch (err) {
        console.error('Erro crítico ao carregar dados:', err);
        showToast('Erro ao carregar dados: ' + err.message, 'error');
    }
}

function renderSetupTables() {
    if (state.currentSetupTab === 'acoes') {
        const tbody = document.getElementById('setup_acoes_list');
        if (tbody) {
            tbody.innerHTML = state.acoes.map(a => `
                <tr>
                    <td data-label="Descrição da Ação">${a.descricao}</td>
                    <td data-label="Ações" style="text-align: right; padding-right: 2rem;">
                        <div style="display: flex; gap: 0.5rem; justify-content: flex-end;">
                            <button class="btn-action edit" onclick="openAcaoModal('${a.id}')" data-perm="manutencao_cadastros:edit"><i data-lucide="edit-3" style="width: 14px;"></i></button>
                            <button class="btn-action delete" onclick="deleteSetupRecord('manutencao_acoes', '${a.id}')" data-perm="manutencao_cadastros:delete"><i data-lucide="trash-2" style="width: 14px;"></i></button>
                        </div>
                    </td>
                </tr>
            `).join('');
        }
    } else if (state.currentSetupTab === 'tipos') {
        const BADGE_COLORS = {
            'PREVENTIVA': { bg: 'rgba(16, 185, 129, 0.30)', color: '#10b981', border: 'rgba(16, 185, 129, 0.6)' },
            'CORRETIVA':  { bg: 'rgba(239, 68, 68, 0.30)',  color: '#ef4444', border: 'rgba(239, 68, 68, 0.6)' },
            'BATERIA':    { bg: 'rgba(59, 130, 246, 0.30)', color: '#3b82f6', border: 'rgba(59, 130, 246, 0.6)' },
            'FUNILARIA':  { bg: 'rgba(249, 115, 22, 0.30)', color: '#f97316', border: 'rgba(249, 115, 22, 0.6)' },
            'PNEU':       { bg: 'rgba(234, 179, 8, 0.30)',  color: '#eab308', border: 'rgba(234, 179, 8, 0.6)' },
            'ESTETICA':   { bg: 'rgba(236, 72, 153, 0.30)', color: '#ec4899', border: 'rgba(236, 72, 153, 0.6)' },
        };
        const tbody = document.getElementById('setup_tipos_list');
        if (tbody) {
            tbody.innerHTML = state.tipos.map(t => {
                const key = (t.descricao || '').toUpperCase();
                const c = BADGE_COLORS[key] || { bg: 'rgba(99,102,241,0.1)', color: '#6366f1', border: 'rgba(99,102,241,0.2)' };
                return `
                <tr>
                    <td data-label="Descrição do Tipo">
                        <span class="type-badge" style="background: ${c.bg}; color: ${c.color}; border: 1px solid ${c.border}; font-weight: 800;">
                            ${t.descricao}
                        </span>
                    </td>
                    <td data-label="Ações" style="text-align: right; padding-right: 2rem;">
                        <div style="display: flex; gap: 0.5rem; justify-content: flex-end;">
                            <button class="btn-action edit" onclick="openTipoModal('${t.id}')" data-perm="manutencao_cadastros:edit"><i data-lucide="edit-3" style="width: 14px;"></i></button>
                            <button class="btn-action delete" onclick="deleteSetupRecord('manutencao_tipos', '${t.id}')" data-perm="manutencao_cadastros:delete"><i data-lucide="trash-2" style="width: 14px;"></i></button>
                        </div>
                    </td>
                </tr>
            `}).join('');
        }
    } else if (state.currentSetupTab === 'servicos') {
        // Respeita filtro de busca já digitado
        const searchInput = document.getElementById('servicos_search');
        const currentQuery = searchInput ? searchInput.value : '';
        filterServicosTable(currentQuery);
        return; // filterServicosTable já chama lucide.createIcons()
    }
    if (window.lucide) lucide.createIcons();
}

function populateDropdowns() {
    const tSel = document.getElementById('maint_tipo');
    const filterPlaca = document.getElementById('maintFilterPlaca');
    const filterTipo = document.getElementById('maintFilterTipo');
    const filterOficina = document.getElementById('maintFilterOficina');

    // Preservar valores atualmente selecionados pelos filtros do usuário
    const currentPlaca = filterPlaca?.value || '';
    const currentTipo = filterTipo?.value || '';
    const currentOficina = filterOficina?.value || '';

    if (tSel) {
        tSel.innerHTML = '<option value="">Selecione o tipo...</option>' +
            state.tipos.map(t => `<option value="${t.id}">${t.descricao}</option>`).join('');
    }
    if (filterPlaca) {
        filterPlaca.innerHTML = '<option value="" style="background: #1e293b; color: white;">Todas as Placas</option>' + 
            state.vehicles.map(v => `<option value="${v.placa}" style="background: #1e293b; color: white;">${v.placa}</option>`).join('');
        if (currentPlaca) filterPlaca.value = currentPlaca;
    }
    if (filterTipo) {
        filterTipo.innerHTML = '<option value="" style="background: #1e293b; color: white;">Todas as Categorias</option>' + 
            state.tipos.map(t => `<option value="${t.id}" style="background: #1e293b; color: white;">${t.descricao}</option>`).join('');
        if (currentTipo) filterTipo.value = currentTipo;
    }
    if (filterOficina) {
        filterOficina.innerHTML = '<option value="" style="background: #1e293b; color: white;">Todas as Oficinas</option>' + 
            state.oficinas.map(o => `<option value="${escapeMaintHtml(o.nome)}" style="background: #1e293b; color: white;">${escapeMaintHtml(formatMaintFornecedorInline(o, o.nome))}</option>`).join('');
        if (currentOficina) filterOficina.value = currentOficina;
    }
}

window.clearMaintSearch = function() {
    const searchInput = document.getElementById('maintSearch');
    if (searchInput) {
        searchInput.value = '';
        const btnClear = document.getElementById('clearMaintSearch');
        if (btnClear) btnClear.style.display = 'none';
        state.currentPage = 1;
        renderMaintTable();
    }
};

window.clearMaintFilters = function() {
    const searchInput = document.getElementById('maintSearch');
    const filterPlaca = document.getElementById('maintFilterPlaca');
    const filterTipo = document.getElementById('maintFilterTipo');
    const filterOficina = document.getElementById('maintFilterOficina');

    if (searchInput) {
        searchInput.value = '';
        const btnClear = document.getElementById('clearMaintSearch');
        if (btnClear) btnClear.style.display = 'none';
    }
    if (filterPlaca) filterPlaca.value = '';
    if (filterTipo) filterTipo.value = '';
    if (filterOficina) filterOficina.value = '';

    if (!Array.isArray(state.statusFilters)) {
        state.statusFilters = ['TODOS'];
    }
    state.statusFilters = ['TODOS'];
    state.currentPage = 1;
    updateStatusPillUI();
    renderMaintTable();
};

window.updateStatusPillUI = function() {
    const filters = Array.isArray(state.statusFilters) ? state.statusFilters : ['TODOS'];
    const isTodos = filters.includes('TODOS');

    document.querySelectorAll('.status-filter-btn').forEach(btn => {
        const btnStatus = btn.getAttribute('data-status') || 'TODOS';
        const isActive = isTodos ? (btnStatus === 'TODOS') : filters.includes(btnStatus);

        if (isActive) {
            btn.classList.add('active');
            btn.style.opacity = '1';
            btn.style.boxShadow = '0 4px 12px rgba(0,0,0,0.15)';
        } else {
            btn.classList.remove('active');
            btn.style.opacity = '0.6';
            btn.style.boxShadow = 'none';
        }
    });
};

window.changeMaintPage = function(delta) {
    state.currentPage = (state.currentPage || 1) + delta;
    renderMaintTable();
};

// --- Table & Stats ---
window.filterByStatus = (status, btnEl) => {
    if (!Array.isArray(state.statusFilters)) {
        state.statusFilters = ['TODOS'];
    }

    if (status === 'TODOS') {
        state.statusFilters = ['TODOS'];
    } else {
        // Remover TODOS se outro for clicado
        state.statusFilters = state.statusFilters.filter(s => s !== 'TODOS');

        // Alternar (toggle) o status clicado
        const idx = state.statusFilters.indexOf(status);
        if (idx !== -1) {
            state.statusFilters.splice(idx, 1);
        } else {
            state.statusFilters.push(status);
        }

        // Se desmarcar todos, volta automaticamente para TODOS
        if (state.statusFilters.length === 0) {
            state.statusFilters = ['TODOS'];
        }
    }

    state.currentPage = 1;
    updateStatusPillUI();
    renderMaintTable();
};

window.toggleConcluidosFilter = function(btnEl) {
    if (state.statusFilters.includes('TODOS') || state.statusFilters.length === 0) {
        state.showConcluidos = !state.showConcluidos;
        if (btnEl) {
            if (state.showConcluidos) {
                btnEl.classList.add('active');
                btnEl.style.opacity = '1';
                btnEl.style.boxShadow = '0 4px 12px rgba(5,150,105,0.15)';
            } else {
                btnEl.classList.remove('active');
                btnEl.style.opacity = '0.4';
                btnEl.style.boxShadow = 'none';
            }
        }
    } else {
        filterByStatus('CONCLUIDO', btnEl);
    }
    renderMaintTable();
};

window.sortMaintTable = (field) => {
    if (state.sortField === field) {
        state.sortOrder = state.sortOrder === 'asc' ? 'desc' : 'asc';
    } else {
        state.sortField = field;
        state.sortOrder = 'asc';
    }
    state.currentPage = 1;
    renderMaintTable();
};

function getMaintStatusCategory(m) {
    if (m.status === 'AGENDADO') return 'AGENDADO';
    const isConcluido = m.status === 'CONCLUIDO';
    if (isConcluido) return 'CONCLUIDO';

    const vehicle = state.vehicles.find(v => v.id === m.veiculo_id);
    const currentKm = vehicle?.km_atual || 0;
    const items = m.manutencao_itens || [];
    const todayStr = new Date().toISOString().split('T')[0];

    let highestAlert = 0; // 0: ok/pendente, 1: warning (proximo), 2: danger (vencido)

    items.forEach(i => {
        // Alerta por KM
        if (i.proxima_troca_km) {
            const limit = parseFloat(i.proxima_troca_km);
            if (currentKm >= limit) {
                highestAlert = 2;
            } else if (currentKm >= (limit - 2000) && highestAlert < 2) {
                highestAlert = 1;
            }
        }
        // Alerta por DATA
        if (i.proxima_troca_data) {
            if (i.proxima_troca_data <= todayStr) {
                highestAlert = 2;
            } else {
                const dTarget = new Date(i.proxima_troca_data + 'T00:00:00');
                const dToday = new Date(todayStr + 'T00:00:00');
                const diffDays = Math.ceil((dTarget - dToday) / (1000 * 60 * 60 * 24));
                if (diffDays <= 15 && highestAlert < 2) {
                    highestAlert = 1;
                }
            }
        }
    });

    if (m.status === 'VENCIDO' || highestAlert === 2) {
        return 'VENCIDO';
    } else if (highestAlert === 1) {
        return 'PROXIMO';
    } else {
        return 'PENDENTE';
    }
}

function getStatusOriginInfo(m) {
    if (!m) return null;
    const status = (m.status || '').toUpperCase();
    
    // Regra de Negócio: tags de conclusão/origem na coluna de status são EXCLUSIVAS
    // para registros cujo status seja 'CONCLUIDO'. Registros Pendentes, Agendados, Atrasados etc. não exibem tags.
    if (status !== 'CONCLUIDO') {
        return null;
    }

    const rawMotivo = (m.autorizacao_motivo || '').trim();
    // Limpa tags estruturadas para analisar o motivo textual limpo
    const motivo = rawMotivo.replace(/\[(ATRASO_KM|PRAZO_KM|KM_CONCLUSAO):[^\]]+\]\s*/gi, '').trim();
    const nfFromMotivo = motivo.match(/Nota #([^\s,\.\)]+)/i);

    // 1. Concluído automaticamente por uma Nota Fiscal posterior vinculada lançada em Compras
    if (nfFromMotivo && (motivo.includes('pela Nota #') || motivo.startsWith('[COMPRAS') || motivo.includes('Nota #'))) {
        const nfNum = nfFromMotivo[1];
        return {
            type: 'COMPRAS',
            label: `COMPRAS • NF #${nfNum}`,
            tooltip: motivo || `Concluído automaticamente pela Nota #${nfNum}`,
            icon: 'receipt',
            bg: 'rgba(37, 99, 235, 0.10)',
            border: 'rgba(37, 99, 235, 0.28)',
            color: '#2563eb'
        };
    }

    // 2. Concluído automaticamente por nova OS posterior
    if (motivo.includes('novo registro') || motivo.startsWith('[NOVA_MANUTENCAO]') || motivo.includes('OS de ')) {
        const dateMatch = motivo.match(/OS de ([^\s\)]+)/i);
        const dateStr = dateMatch ? dateMatch[1] : '';
        const lbl = dateStr ? `NOVA OS • ${dateStr}` : 'NOVA OS';
        const title = motivo || 'Concluído automaticamente por nova OS posterior';
        return {
            type: 'NOVA_MANUTENCAO',
            label: lbl,
            tooltip: title,
            icon: 'wrench',
            bg: 'rgba(16, 185, 129, 0.10)',
            border: 'rgba(16, 185, 129, 0.28)',
            color: '#059669'
        };
    }

    // 3. Concluído com autorização antecipada manual (Remaining > 2000km)
    if (motivo && !motivo.startsWith('Concluído automaticamente') && motivo !== '[MANUAL]') {
        return {
            type: 'MANUAL_ANTECIPADO',
            label: 'MANUAL (ANTECIPADO)',
            tooltip: `Autorização antecipada: ${motivo}`,
            icon: 'shield-alert',
            bg: 'rgba(239, 68, 68, 0.10)',
            border: 'rgba(239, 68, 68, 0.28)',
            color: '#ef4444'
        };
    }

    // 4. Alteração manual de status pelo usuário
    if (motivo === '[MANUAL]' || m.autorizado_em) {
        return {
            type: 'MANUAL',
            label: 'MANUAL',
            tooltip: 'Status alterado manualmente pelo usuário',
            icon: 'user-check',
            bg: 'rgba(100, 116, 139, 0.10)',
            border: 'rgba(100, 116, 139, 0.25)',
            color: '#64748b'
        };
    }

    return null;
}

function escapeMaintHtml(str) {
    return String(str == null ? '' : str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function normMaintFornecedorCompare(str) {
    return String(str || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
}

function getMaintFornecedorParts(forn) {
    const razao = String(forn?.nome || '').trim();
    const fantasia = String(forn?.nome_fantasia || '').trim();
    const hasDistinctFantasia = !!(
        fantasia && (!razao || normMaintFornecedorCompare(fantasia) !== normMaintFornecedorCompare(razao))
    );
    return {
        primary: hasDistinctFantasia ? fantasia : (razao || fantasia || ''),
        secondary: (hasDistinctFantasia && razao) ? razao : '',
        fantasia,
        razao,
        hasDistinctFantasia
    };
}

function formatMaintFornecedorInline(forn, fallback = '---', opts = {}) {
    const { primary, secondary } = getMaintFornecedorParts(forn);
    if (!primary) return opts.uppercase ? String(fallback).toUpperCase() : String(fallback);
    const label = secondary ? `${primary} (${secondary})` : primary;
    return opts.uppercase ? label.toUpperCase() : label;
}

function formatMaintFornecedorCellHtml(forn, fallback = '---', opts = {}) {
    const { primary, secondary } = getMaintFornecedorParts(forn);
    const primaryStyle = opts.primaryStyle || 'font-size: 0.8rem; font-weight: 700; color: var(--text-main); line-height: 1.25;';
    const secondaryStyle = opts.secondaryStyle || 'font-size: 0.7rem; font-weight: 500; color: #64748b; margin-top: 2px; line-height: 1.2;';
    if (!primary) {
        return `<span style="color: var(--text-muted, #64748b); font-size: 0.78rem;">${escapeMaintHtml(fallback)}</span>`;
    }
    if (secondary) {
        return `<div style="${primaryStyle}">${escapeMaintHtml(primary)}</div><div style="${secondaryStyle}">${escapeMaintHtml(secondary)}</div>`;
    }
    return `<div style="${primaryStyle}">${escapeMaintHtml(primary)}</div>`;
}

function resolveMaintFornecedor(m) {
    const matched = m?.oficina_id
        ? (state.oficinas || []).find(o => String(o.id) === String(m.oficina_id))
        : null;
    const nome = m?.fornecedores?.nome || matched?.nome || '';
    const nome_fantasia = m?.fornecedores?.nome_fantasia || matched?.nome_fantasia || '';
    if (!nome && !nome_fantasia) return null;
    return { nome, nome_fantasia };
}

window.getMaintFornecedorParts = getMaintFornecedorParts;
window.formatMaintFornecedorInline = formatMaintFornecedorInline;
window.formatMaintFornecedorCellHtml = formatMaintFornecedorCellHtml;

function formatScheduledDateWithWeekday(isoDate) {
    if (!isoDate) return '';
    const match = String(isoDate).trim().slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return '';
    const year = parseInt(match[1], 10);
    const month = parseInt(match[2], 10);
    const day = parseInt(match[3], 10);
    const localDate = new Date(year, month - 1, day);
    if (
        Number.isNaN(localDate.getTime()) ||
        localDate.getFullYear() !== year ||
        localDate.getMonth() !== month - 1 ||
        localDate.getDate() !== day
    ) {
        return '';
    }
    const weekdays = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
    return `${match[3]}/${match[2]}/${match[1]} · ${weekdays[localDate.getDay()]}`;
}

function getScheduledOSInfo(m, preloadedOpenOs) {
    if (!m || String(m.status || '').toUpperCase() !== 'AGENDADO') return null;
    const openOs = preloadedOpenOs !== undefined
        ? preloadedOpenOs
        : (typeof window.getOpenOSForMaintId === 'function' ? window.getOpenOSForMaintId(m.id) : null);
    if (!openOs) return null;

    const dateFormatted = formatScheduledDateWithWeekday(openOs.data_agendamento);
    const oficinaObj = openOs.oficina_id
        ? (state.oficinas || []).find(o => String(o.id) === String(openOs.oficina_id))
        : null;
    const oficinaNome = oficinaObj ? formatMaintFornecedorInline(oficinaObj, '') : '';

    if (!dateFormatted && !oficinaNome) return null;

    return {
        osId: openOs.id,
        numeroOs: String(openOs.numero_os || 'O.S.'),
        dateFormatted,
        oficinaNome
    };
}

function getScheduledInfoHtml(m, preloadedOpenOs, variant = 'desktop') {
    const sched = getScheduledOSInfo(m, preloadedOpenOs);
    if (!sched) return '';

    const tooltipParts = [`Agendado na ${sched.numeroOs}`];
    if (sched.dateFormatted) tooltipParts.push(`para ${sched.dateFormatted}`);
    if (sched.oficinaNome) tooltipParts.push(`em ${sched.oficinaNome}`);
    const tooltip = `${tooltipParts.join(' ')}. Clique para abrir a O.S.`;
    const extraClass = variant === 'mobile' ? ' maint-sched-info--mobile' : '';

    return `
        <div class="maint-sched-info${extraClass}"
             onclick="event.stopPropagation(); openLinkedOSFromMaint('${escapeMaintHtml(sched.osId)}')"
             title="${escapeMaintHtml(tooltip)}">
            ${sched.dateFormatted ? `<span class="maint-sched-date"><i data-lucide="calendar" style="width: 10px; height: 10px; flex-shrink: 0;"></i>${escapeMaintHtml(sched.dateFormatted)}</span>` : ''}
            ${sched.oficinaNome ? `<span class="maint-sched-oficina"><i data-lucide="building-2" style="width: 10px; height: 10px; flex-shrink: 0;"></i><span>${escapeMaintHtml(sched.oficinaNome)}</span></span>` : ''}
        </div>
    `;
}

function getStatusOriginBadge(m) {
    const info = getStatusOriginInfo(m);
    if (!info) return '';
    return `
        <div class="status-origin-tag" 
             style="font-size: 0.62rem; font-weight: 700; color: ${info.color}; background: ${info.bg}; border: 1px solid ${info.border}; border-radius: 6px; padding: 2px 6px; margin-top: 4px; display: inline-flex; align-items: center; gap: 4px; max-width: 100%; text-overflow: ellipsis; white-space: nowrap; overflow: hidden; cursor: help;" 
             title="${info.tooltip}">
            <i data-lucide="${info.icon}" style="width: 10px; height: 10px; flex-shrink: 0;"></i>
            <span>${info.label}</span>
        </div>
    `;
}

// Retorna as métricas de conclusão (atraso / no prazo e KM de referência)
function getMaintConclusionInfo(m) {
    if (!m) return null;
    const isConcluido = (m.status || '').toUpperCase() === 'CONCLUIDO';
    if (!isConcluido) return null;

    const rawMotivo = (m.autorizacao_motivo || '').trim();

    // 1. Tag explícita estruturada gravada no autorizacao_motivo
    const atrasoMatch = rawMotivo.match(/\[ATRASO_KM:\s*([-\d\.]+)/i);
    const prazoMatch = rawMotivo.match(/\[PRAZO_KM:\s*([+\-\d\.]+)/i);
    const concKmMatch = rawMotivo.match(/KM_CONCLUSAO:\s*([\d\.]+)/i);

    if (atrasoMatch) {
        const diff = parseFloat(atrasoMatch[1]);
        const concKm = concKmMatch ? parseFloat(concKmMatch[1]) : null;
        return {
            isAtrasado: true,
            kmDiff: diff, // Valor negativo, ex: -15957
            kmConclusao: concKm,
            label: `${diff.toLocaleString('pt-BR')} km (Atraso)`
        };
    }

    if (prazoMatch) {
        const diff = parseFloat(prazoMatch[1]);
        const concKm = concKmMatch ? parseFloat(concKmMatch[1]) : null;
        return {
            isAtrasado: false,
            kmDiff: diff, // Valor positivo ou zero, ex: +255
            kmConclusao: concKm,
            label: `No prazo (${diff >= 0 ? '+' : ''}${diff.toLocaleString('pt-BR')} km)`
        };
    }

    // 2. Fallback inteligente para registros legados concluídos sem tag explícita
    const items = m.manutencao_itens || [];
    let proxKm = null;
    if (items.length > 0) {
        const itWithKm = items.find(i => i.proxima_troca_km);
        if (itWithKm) proxKm = parseFloat(itWithKm.proxima_troca_km);
    }
    if (!proxKm && m.proxima_troca_km) {
        proxKm = parseFloat(m.proxima_troca_km);
    }

    if (proxKm && state.manutencoes && state.manutencoes.length > 0) {
        // Tenta achar OS subsequente do mesmo veículo
        const subsequent = state.manutencoes
            .filter(other => 
                other.veiculo_id === m.veiculo_id &&
                other.id !== m.id &&
                ((other.data && m.data && other.data > m.data) || (other.data === m.data && parseFloat(other.km_atual || 0) > parseFloat(m.km_atual || 0)))
            )
            .sort((a, b) => parseFloat(a.km_atual || 0) - parseFloat(b.km_atual || 0));

        if (subsequent.length > 0) {
            const nextM = subsequent[0];
            const nextKm = parseFloat(nextM.km_atual || 0);
            if (nextKm > 0) {
                const diff = Math.round(proxKm - nextKm);
                return {
                    isAtrasado: diff < 0,
                    kmDiff: diff,
                    kmConclusao: nextKm,
                    label: diff < 0 ? `${diff.toLocaleString('pt-BR')} km (Atraso)` : `No prazo (${diff >= 0 ? '+' : ''}${diff.toLocaleString('pt-BR')} km)`
                };
            }
        }
    }

    return null;
}

function normalizeMaintPlate(str) {
    return String(str || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
}

function resolveFilteredMaintVehicle(placaFilter, searchQuery, vehiclesList) {
    const list = Array.isArray(vehiclesList) ? vehiclesList : [];
    const targetFilter = normalizeMaintPlate(placaFilter);
    if (targetFilter) {
        return list.find(v => normalizeMaintPlate(v.placa) === targetFilter) || null;
    }
    const cleanSearch = normalizeMaintPlate(searchQuery);
    if (cleanSearch.length >= 6) {
        return list.find(v => normalizeMaintPlate(v.placa) === cleanSearch) || null;
    }
    return null;
}

function formatMaintVehicleKm(veh) {
    const km = Number(veh?.km_atual) || 0;
    return km > 0 ? km.toLocaleString('pt-BR') + ' km' : 'KM N/I';
}

window._maintVehicleKmHelpers = {
    normalizeMaintPlate,
    resolveFilteredMaintVehicle,
    formatMaintVehicleKm
};

function updateMaintFilteredVehicleKmBadge(placaFilter, searchQuery) {
    const badge = document.getElementById('maintVehicleKmBadge');
    if (!badge) return;
    const veh = resolveFilteredMaintVehicle(placaFilter, searchQuery, state.vehicles || []);
    if (!veh) {
        badge.style.display = 'none';
        return;
    }
    const safePlaca = String(veh.placa || '').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const kmStr = formatMaintVehicleKm(veh);
    badge.innerHTML = `<i data-lucide="gauge" style="width: 15px; height: 15px; flex-shrink: 0;"></i><span class="km-plate">${safePlaca}</span><span style="opacity:0.45;">•</span><span style="font-size:0.7rem; opacity:0.8; font-weight:700;">KM Atual:</span><span class="km-value">${kmStr}</span>`;
    badge.style.display = 'inline-flex';
    if (window.lucide) lucide.createIcons();
}

function renderMaintTable() {
    const tbody = document.getElementById('maintList');
    if (!tbody) return;

    const search = document.getElementById('maintSearch')?.value.toLowerCase() || '';
    const btnClear = document.getElementById('clearMaintSearch');
    if (btnClear) btnClear.style.display = search ? 'flex' : 'none';

    const placaFilter = document.getElementById('maintFilterPlaca')?.value.toUpperCase() || '';
    const tipoFilter = document.getElementById('maintFilterTipo')?.value || '';
    const oficinaFilter = document.getElementById('maintFilterOficina')?.value.toLowerCase() || '';

    updateMaintFilteredVehicleKmBadge(placaFilter, search);

    // 1. Filtrar base pelos campos de busca (sem o filtro de pílula de status ainda)
    const baseFiltered = state.manutencoes.filter(m => {
        if (!m.manutencao_itens || m.manutencao_itens.length === 0) return false;

        const placa = (m.veiculos?.placa || '').toUpperCase();
        if (placaFilter && placa !== placaFilter) return false;

        const fornObj = resolveMaintFornecedor(m);
        const oficinaHaystack = `${fornObj?.nome || ''} ${fornObj?.nome_fantasia || ''}`.toLowerCase();
        if (oficinaFilter && !oficinaHaystack.includes(oficinaFilter)) return false;

        if (tipoFilter) {
            const hasTipo = (m.manutencao_itens || []).some(i => i.tipo_id === tipoFilter) || m.tipo_id === tipoFilter;
            if (!hasTipo) return false;
        }

        const hasItemMatch = (m.manutencao_itens || []).some(item => 
            (item.descricao || '').toLowerCase().includes(search) ||
            (item.observacao || '').toLowerCase().includes(search) ||
            (item.manutencao_acoes?.descricao || '').toLowerCase().includes(search)
        );

        const textMatches = (m.veiculos?.placa || '').toLowerCase().includes(search) ||
               oficinaHaystack.includes(search) ||
               (m.descricao_servico || '').toLowerCase().includes(search) ||
               String(m.numero_nota || '').toLowerCase().includes(search) ||
               hasItemMatch;

        return textMatches;
    });

    // 2. Calcular contagens das pílulas/chips
    let countTodos = baseFiltered.length;
    let countVencido = 0;
    let countPendente = 0;
    let countProximo = 0;
    let countAgendado = 0;
    let countConcluido = 0;

    baseFiltered.forEach(m => {
        const cat = getMaintStatusCategory(m);
        if (cat === 'VENCIDO') countVencido++;
        else if (cat === 'PROXIMO') countProximo++;
        else if (cat === 'PENDENTE') countPendente++;
        else if (cat === 'AGENDADO') countAgendado++;
        else if (cat === 'CONCLUIDO') countConcluido++;
    });

    const chipTodos = document.getElementById('chipCountTodos');
    if (chipTodos) chipTodos.innerText = countTodos;

    const chipVencido = document.getElementById('chipCountVencido');
    if (chipVencido) chipVencido.innerText = countVencido;

    const chipPendente = document.getElementById('chipCountPendente');
    if (chipPendente) chipPendente.innerText = countPendente;

    const chipProximo = document.getElementById('chipCountProximo');
    if (chipProximo) chipProximo.innerText = countProximo;

    const chipAgendado = document.getElementById('chipCountAgendado');
    if (chipAgendado) chipAgendado.innerText = countAgendado;

    const chipConcluido = document.getElementById('chipCountConcluido');
    if (chipConcluido) chipConcluido.innerText = countConcluido;

    // 3. Aplicar o filtro de status selecionado nas pílulas (suporta seleção múltipla e ocultar concluídos)
    const activeFilters = Array.isArray(state.statusFilters) ? state.statusFilters : ['TODOS'];
    const filtered = baseFiltered.filter(m => {
        const cat = getMaintStatusCategory(m);

        // Se a opção de exibir concluídos estiver desativada e nenhum filtro explícito de CONCLUIDO estiver ativo, oculta concluídos
        if (!state.showConcluidos && cat === 'CONCLUIDO' && !activeFilters.includes('CONCLUIDO')) {
            return false;
        }

        if (!activeFilters.includes('TODOS') && activeFilters.length > 0) {
            return activeFilters.includes(cat);
        }
        return true;
    });

    // 4. Aplicar ordenação interativa pelas colunas
    if (state.sortField) {
        const field = state.sortField;
        const dir = state.sortOrder === 'asc' ? 1 : -1;

        filtered.sort((a, b) => {
            let valA, valB;
            const vehicleA = state.vehicles.find(v => v.id === a.veiculo_id);
            const vehicleB = state.vehicles.find(v => v.id === b.veiculo_id);
            const currentKmA = vehicleA?.km_atual || 0;
            const currentKmB = vehicleB?.km_atual || 0;

            switch (field) {
                case 'veiculo':
                    valA = (a.veiculos?.placa || '').toUpperCase();
                    valB = (b.veiculos?.placa || '').toUpperCase();
                    break;
                case 'data':
                case 'data_manutencao':
                    valA = new Date(a.data_manutencao || a.created_at || 0).getTime();
                    valB = new Date(b.data_manutencao || b.created_at || 0).getTime();
                    break;
                case 'numero_nota':
                    valA = String(a.numero_nota || '').toUpperCase();
                    valB = String(b.numero_nota || '').toUpperCase();
                    break;
                case 'fornecedor':
                    valA = getMaintFornecedorParts(resolveMaintFornecedor(a)).primary.toUpperCase();
                    valB = getMaintFornecedorParts(resolveMaintFornecedor(b)).primary.toUpperCase();
                    break;
                case 'servico':
                    valA = (a.manutencao_itens?.[0]?.descricao || a.descricao_servico || '').toUpperCase();
                    valB = (b.manutencao_itens?.[0]?.descricao || b.descricao_servico || '').toUpperCase();
                    break;
                case 'km_troca':
                    valA = parseFloat(a.km_atual || a.km_troca || 0);
                    valB = parseFloat(b.km_atual || b.km_troca || 0);
                    break;
                case 'proxima_troca':
                    valA = parseFloat(a.manutencao_itens?.[0]?.proxima_troca_km || a.proxima_troca_km || 9999999);
                    valB = parseFloat(b.manutencao_itens?.[0]?.proxima_troca_km || b.proxima_troca_km || 9999999);
                    break;
                case 'km_faltante':
                    const isConcA = a.status === 'CONCLUIDO';
                    const isConcB = b.status === 'CONCLUIDO';
                    if (isConcA && !isConcB) {
                        valA = 999999999;
                        valB = 0;
                    } else if (!isConcA && isConcB) {
                        valA = 0;
                        valB = 999999999;
                    } else if (isConcA && isConcB) {
                        const concA = getMaintConclusionInfo(a);
                        const concB = getMaintConclusionInfo(b);
                        valA = concA ? concA.kmDiff : 99999999;
                        valB = concB ? concB.kmDiff : 99999999;
                    } else {
                        const proxA = a.manutencao_itens?.[0]?.proxima_troca_km || a.proxima_troca_km;
                        const proxB = b.manutencao_itens?.[0]?.proxima_troca_km || b.proxima_troca_km;
                        valA = proxA ? (parseFloat(proxA) - currentKmA) : 9999999;
                        valB = proxB ? (parseFloat(proxB) - currentKmB) : 9999999;
                    }
                    break;
                case 'status':
                    valA = (a.status || '').toUpperCase();
                    valB = (b.status || '').toUpperCase();
                    break;
                case 'garantia':
                    valA = a.manutencao_itens?.[0]?.garantia_data || a.garantia_fornecedor_data || '';
                    valB = b.manutencao_itens?.[0]?.garantia_data || b.garantia_fornecedor_data || '';
                    break;
                default:
                    valA = 0;
                    valB = 0;
            }

            if (valA < valB) return -1 * dir;
            if (valA > valB) return 1 * dir;
            return 0;
        });
    }

    // Atualizar ícones indicadores nos cabeçalhos
    document.querySelectorAll('#maintTable th .sort-icon').forEach(icon => {
        const field = icon.getAttribute('data-sort');
        if (field === state.sortField) {
            icon.innerText = state.sortOrder === 'asc' ? ' ▲' : ' ▼';
            icon.style.color = 'var(--primary)';
        } else {
            icon.innerText = ' ↕';
            icon.style.color = '#94a3b8';
        }
    });

    // Calcular percentuais de Preventiva e Corretiva para os cards do topo
    let prevCount = 0;
    let corrCount = 0;
    filtered.forEach(m => {
        (m.manutencao_itens || []).forEach(i => {
            const desc = (i.manutencao_tipos?.descricao || '').toUpperCase();
            if (desc === 'PREVENTIVA') prevCount++;
            else if (desc === 'CORRETIVA') corrCount++;
        });
    });
    const totalItems = prevCount + corrCount;
    const prevPercEl = document.getElementById('preventivePerc');
    if (prevPercEl) prevPercEl.innerText = totalItems > 0 ? ((prevCount / totalItems) * 100).toFixed(0) + '%' : '0%';

    const corrPercEl = document.getElementById('correctivePerc');
    if (corrPercEl) corrPercEl.innerText = totalItems > 0 ? ((corrCount / totalItems) * 100).toFixed(0) + '%' : '0%';

    const totalCountEl = document.getElementById('totalMaintCount');
    if (totalCountEl) totalCountEl.innerText = filtered.length;

    // --- Pagination Logic ---
    const totalRecords = filtered.length;
    const pageSize = state.pageSize || 15;
    const totalPages = Math.ceil(totalRecords / pageSize) || 1;
    if (state.currentPage > totalPages) state.currentPage = totalPages;
    if (state.currentPage < 1) state.currentPage = 1;

    const startIdx = (state.currentPage - 1) * pageSize;
    const endIdx = Math.min(startIdx + pageSize, totalRecords);
    const pageRecords = filtered.slice(startIdx, endIdx);

    const infoEl = document.getElementById('maintPaginationInfo');
    if (infoEl) {
        infoEl.innerText = totalRecords > 0 
            ? `Mostrando ${startIdx + 1}-${endIdx} de ${totalRecords} registros`
            : `Mostrando 0-0 de 0 registros`;
    }

    const pageNumEl = document.getElementById('maintPageNum');
    if (pageNumEl) pageNumEl.innerText = state.currentPage;

    const btnPrev = document.getElementById('btnPrevMaintPage');
    if (btnPrev) btnPrev.disabled = state.currentPage <= 1;

    const btnNext = document.getElementById('btnNextMaintPage');
    if (btnNext) btnNext.disabled = state.currentPage >= totalPages;

    tbody.innerHTML = pageRecords.map(m => {
        const items = m.manutencao_itens || [];
        const vehicle = state.vehicles.find(v => v.id === m.veiculo_id);
        const currentKm = vehicle?.km_atual || 0;

        const isConcluido = m.status === 'CONCLUIDO';

        let alertHtml = '';
        let highestAlert = 0; // 0: ok, 1: warning, 2: danger

        // Verificar alertas nos itens - Só considera se NÃO estiver concluído ou se tiver garantia
        items.forEach(i => {
            // Controle de Troca (KM/DATA) só alerta se PENDENTE
            if (!isConcluido && i.proxima_troca_km) {
                const limit = parseFloat(i.proxima_troca_km);
                if (currentKm >= limit) {
                    highestAlert = 2;
                } else if (currentKm >= (limit - 2000) && highestAlert < 2) {
                    highestAlert = 1;
                }
            }

            // Garantia alerta independente do status do serviço original (pois é um controle separado)
            // Implementação futura de alerta de garantia pode entrar aqui
        });

        if (highestAlert === 2) {
            alertHtml = `<i data-lucide="alert-triangle" class="pulse-red" style="width: 14px; color: #ef4444;" title="VENCIDO (KM Atual: ${currentKm.toLocaleString('pt-BR')} km)"></i>`;
        } else if (highestAlert === 1) {
            alertHtml = `<i data-lucide="alert-circle" style="width: 14px; color: #f59e0b;" title="PRÓXIMO AO VENCIMENTO (KM Atual: ${currentKm.toLocaleString('pt-BR')} km)"></i>`;
        }

        // Formatação dos itens agrupados para caber na tabela
        const servicosHtml = items.map(i => {
            const tipoLabel = i.manutencao_tipos?.descricao ? ` [${i.manutencao_tipos.descricao}]` : '';
            const qtdVal = i.quantidade !== undefined && i.quantidade !== null && parseFloat(i.quantidade) > 0 ? parseFloat(i.quantidade) : null;
            const qtdBadge = qtdVal !== null ? `
                <span style="display: inline-flex; align-items: center; margin-left: 6px; padding: 1px 7px; background: rgba(16, 185, 129, 0.12); color: #059669; border: 1px solid rgba(16, 185, 129, 0.3); border-radius: 4px; font-size: 0.68rem; font-weight: 800; letter-spacing: 0.02em;">
                    Qtd: ${qtdVal.toLocaleString('pt-BR')}
                </span>
            ` : '';
            const rawDesc = i.descricao || 'S/D';
            const rawObs = String(i.observacao || '').trim();
            const safeObs = rawObs
                .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
            const obsSubHtml = rawObs
                ? `<div style="font-size: 0.68rem; color: #92400e; font-style: italic; margin-top: 2px; max-width: 300px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" title="${safeObs}">↳ Obs.: ${safeObs}</div>`
                : '';
            return `
                <div style="margin-bottom: 4px; line-height: 1.2;">
                    <div style="display: flex; align-items: center; flex-wrap: wrap; gap: 4px;">
                        <span style="color: var(--primary); font-weight: 700; font-size: 0.7rem; text-transform: uppercase;">${i.manutencao_acoes?.descricao || 'S/A'}${tipoLabel}</span>
                        ${qtdBadge}
                    </div>
                    <span style="font-size: 0.75rem; color: #475569; font-weight: 600;">${rawDesc}</span>
                    ${obsSubHtml}
                </div>
            `;
        }).join('');

        let proxKmList = items.map(i => i.proxima_troca_km ? parseFloat(i.proxima_troca_km) : null).filter(k => k !== null);
        if (proxKmList.length === 0 && m.proxima_troca_km) {
            proxKmList = [parseFloat(m.proxima_troca_km)];
        }

        // Mapeia detalhes de cada próxima troca com seu intervalo de KM estipulado
        const proxKmEntries = [];
        items.forEach(i => {
            if (i.proxima_troca_km) {
                proxKmEntries.push({
                    km: parseFloat(i.proxima_troca_km),
                    intervaloKm: i.intervalo_km ? parseFloat(i.intervalo_km) : null,
                    controle: i.controle_proxima_troca
                });
            }
        });
        if (proxKmEntries.length === 0 && m.proxima_troca_km) {
            proxKmEntries.push({
                km: parseFloat(m.proxima_troca_km),
                intervaloKm: m.intervalo_km ? parseFloat(m.intervalo_km) : null,
                controle: m.controle_proxima_troca
            });
        }

        const proxKmText = proxKmEntries.length > 0 
            ? proxKmEntries.map(entry => {
                const kmFormatted = entry.km.toLocaleString('pt-BR');
                const tagIntervalo = entry.intervaloKm && entry.intervaloKm > 0
                    ? `<span style="display: inline-block; white-space: nowrap; margin-top: 2px; padding: 1px 5px; background: rgba(99, 102, 241, 0.08); border: 1px solid rgba(99, 102, 241, 0.22); border-radius: 4px; color: #6366f1; font-size: 0.58rem; font-weight: 800; line-height: 1.1;" title="Intervalo estipulado para esta troca">+${entry.intervaloKm.toLocaleString('pt-BR')} km</span>`
                    : '';
                return `<div style="display: flex; flex-direction: column; align-items: flex-start; margin-bottom: 3px; white-space: nowrap;">
                            <span>${kmFormatted}</span>
                            ${tagIntervalo}
                        </div>`;
            }).join('')
            : '---';
        
        const concInfo = getMaintConclusionInfo(m);
        let kmFaltanteHtml = '';
        if (isConcluido) {
            if (concInfo) {
                const kmConcStr = concInfo.kmConclusao ? ` | KM na Conclusão: ${concInfo.kmConclusao.toLocaleString('pt-BR')} km` : '';
                if (concInfo.isAtrasado) {
                    kmFaltanteHtml = `
                        <div style="display: flex; flex-direction: column; align-items: flex-start; gap: 2px;">
                            <span style="color: #ef4444; font-weight: 800; font-size: 0.78rem; display: inline-flex; align-items: center; gap: 3px;" title="Troca realizada com atraso de ${Math.abs(concInfo.kmDiff).toLocaleString('pt-BR')} km${kmConcStr}">
                                <i data-lucide="alert-circle" style="width: 12px; height: 12px; flex-shrink: 0;"></i>
                                ${concInfo.kmDiff.toLocaleString('pt-BR')} km
                            </span>
                            <span style="font-size: 0.6rem; font-weight: 800; color: #ef4444; background: rgba(239, 68, 68, 0.1); border: 1px solid rgba(239, 68, 68, 0.25); border-radius: 4px; padding: 1px 5px; text-transform: uppercase;">Atraso</span>
                        </div>
                    `;
                } else {
                    kmFaltanteHtml = `
                        <div style="display: flex; flex-direction: column; align-items: flex-start; gap: 2px;">
                            <span style="color: #10b981; font-weight: 800; font-size: 0.78rem; display: inline-flex; align-items: center; gap: 3px;" title="Troca realizada no prazo${kmConcStr}">
                                <i data-lucide="check" style="width: 12px; height: 12px; flex-shrink: 0;"></i>
                                ${concInfo.kmDiff >= 0 ? '+' : ''}${concInfo.kmDiff.toLocaleString('pt-BR')} km
                            </span>
                            <span style="font-size: 0.6rem; font-weight: 800; color: #10b981; background: rgba(16, 185, 129, 0.1); border: 1px solid rgba(16, 185, 129, 0.25); border-radius: 4px; padding: 1px 5px; text-transform: uppercase;">No Prazo</span>
                        </div>
                    `;
                }
            } else {
                kmFaltanteHtml = '<span style="color: #64748b; font-size: 0.78rem; font-weight: 600;">Concluído</span>';
            }
        } else {
            kmFaltanteHtml = (proxKmList.length > 0
                ? proxKmList.map(limit => {
                    const faltante = limit - currentKm;
                    
                    let color = '#10b981'; // verde
                    if (faltante <= 0) color = '#ef4444'; // vermelho (vencido)
                    else if (faltante <= 2000) color = '#f59e0b'; // laranja (próximo)
                    
                    return `<div style="color: ${color}; font-weight: 800; font-size: 0.8rem;" title="KM Atual do Veículo: ${currentKm.toLocaleString('pt-BR')} km | Próxima Troca: ${limit.toLocaleString('pt-BR')} km">${faltante.toLocaleString('pt-BR')} km</div>`;
                }).join('')
                : '<span style="color: #64748b; font-size: 0.8rem;">---</span>');
        }

        const isOverdue = !isConcluido && (
            items.some(i => i.proxima_troca_km && currentKm >= parseFloat(i.proxima_troca_km)) ||
            (m.proxima_troca_km && currentKm >= parseFloat(m.proxima_troca_km))
        );

        let statusLabel, statusBg, statusColor, statusBorder;
        if (m.status === 'AGENDADO') {
            statusLabel = 'Agendado';
            statusBg = 'rgba(124, 58, 237, 0.12)';
            statusColor = '#7c3aed';
            statusBorder = 'rgba(124, 58, 237, 0.3)';
        } else if (isConcluido) {
            statusLabel = 'Concluído';
            statusBg = 'rgba(16, 185, 129, 0.1)';
            statusColor = '#10b981';
            statusBorder = 'rgba(16, 185, 129, 0.2)';
        } else if (isOverdue) {
            statusLabel = 'Atrasado';
            statusBg = 'rgba(239, 68, 68, 0.15)';
            statusColor = '#ef4444';
            statusBorder = 'rgba(239, 68, 68, 0.3)';
        } else {
            statusLabel = 'Pendente';
            statusBg = 'rgba(245, 158, 11, 0.1)';
            statusColor = '#f59e0b';
            statusBorder = 'rgba(245, 158, 11, 0.2)';
        }

        const openOsLink = typeof window.getOpenOSForMaintId === 'function'
            ? window.getOpenOSForMaintId(m.id)
            : null;

        const statusHtml = `
            <div style="display: flex; flex-direction: column; align-items: center;">
                <div class="status-badge" 
                     style="cursor: pointer; padding: 0.4rem 0.8rem; border-radius: 8px; font-size: 0.65rem; font-weight: 800; text-align: center; text-transform: uppercase; 
                            background: ${statusBg}; 
                            color: ${statusColor}; 
                            border: 1px solid ${statusBorder}; display: flex; align-items: center; gap: 4px;"
                     onclick="openStatusMenu(event, '${m.id}', '${m.status}')"
                     title="Clique para alterar o status">
                    ${statusLabel} <i data-lucide="chevron-down" style="width: 10px; height: 10px; opacity: 0.7;"></i>
                </div>
                ${getScheduledInfoHtml(m, openOsLink)}
                ${getStatusOriginBadge(m)}
            </div>
        `;

        const garantiaHtml = items.map(i => {
            if (!i.possui_garantia) return '<div style="color: #64748b; font-size: 0.7rem;">NÃO</div>';
            const origem = i.origem_garantia === 'ESTOQUE' ? 'ESTOQUE' : (i.origem_garantia === 'OFICINA' ? 'OFICINA' : 'FORNEC.');
            const dateStr = i.vencimento_garantia ? new Date(i.vencimento_garantia + 'T12:00:00').toLocaleDateString('pt-BR') : '';
            return `
                <div style="color: #10b981; font-weight: 800; font-size: 0.7rem;" title="Origem: ${i.origem_garantia}">
                    ${origem}${dateStr ? '<br><span style="font-size:0.6rem; opacity:0.8">' + dateStr + '</span>' : ''}
                </div>`;
        }).join('');

        const TYPE_COLORS = {
            'PREVENTIVA': { bg: 'rgba(16, 185, 129, 0.30)', border: 'rgba(16, 185, 129, 0.6)', text: '#10b981' },
            'CORRETIVA':  { bg: 'rgba(239, 68, 68, 0.30)',  border: 'rgba(239, 68, 68, 0.6)',  text: '#ef4444' },
            'BATERIA':    { bg: 'rgba(59, 130, 246, 0.30)', border: 'rgba(59, 130, 246, 0.6)', text: '#3b82f6' },
            'FUNILARIA':  { bg: 'rgba(249, 115, 22, 0.30)', border: 'rgba(249, 115, 22, 0.6)', text: '#f97316' },
            'PNEU':       { bg: 'rgba(234, 179, 8, 0.30)',  border: 'rgba(234, 179, 8, 0.6)',  text: '#eab308' },
            'ESTETICA':   { bg: 'rgba(236, 72, 153, 0.30)', border: 'rgba(236, 72, 153, 0.6)', text: '#ec4899' },
        };
        const typeDesc = (m.manutencao_tipos?.descricao || '').toUpperCase();
        const typeColor = TYPE_COLORS[typeDesc] || { bg: 'transparent', border: 'rgba(255,255,255,0.02)', text: '#94a3b8' };

        // Aplica estilo apenas se a visualização colorida estiver ativa
        const rowStyle = state.showRowColors 
            ? `style="background: ${typeColor.bg}; border-left: 3px solid ${typeColor.border}; border-bottom: 1px solid rgba(255,255,255,0.02);"` 
            : `style="border-bottom: 1px solid rgba(255,255,255,0.02);"`;

        const canSelectForOS = !openOsLink && !isConcluido && m.status !== 'AGENDADO' && !!m.veiculo_id && canSelectMaintItemsForOS();
        const isSelectedForOS = canSelectForOS && (state.selectedMaintOsIds || []).includes(String(m.id));
        const openOsNum = openOsLink ? String(openOsLink.numero_os || 'O.S.').replace(/</g, '&lt;') : '';
        const openOsStatusTxt = openOsLink?.status === 'EM_EXECUCAO' ? 'Em Execução' : 'Aberta';

        return `
            <tr ${rowStyle}>
                <td style="text-align: center; vertical-align: middle;" onclick="event.stopPropagation()">
                    ${openOsLink ? `
                        <span class="maint-os-linked-badge" onclick="event.stopPropagation(); openLinkedOSFromMaint('${openOsLink.id}')"
                              title="Já possui ${openOsNum} (${openOsStatusTxt}) vinculada. Não é possível gerar outra O.S. enquanto estiver aberta. Clique para visualizar.">
                            ${openOsNum}
                        </span>
                    ` : (canSelectForOS ? `
                        <input type="checkbox" class="maint-os-chk" data-maint-id="${m.id}" ${isSelectedForOS ? 'checked' : ''}
                               onchange="toggleSelectMaintForOS('${m.id}', this.checked, this)"
                               title="Selecionar para Gerar Ordem de Serviço">
                    ` : `<span style="color: #cbd5e1; font-size: 0.72rem;" title="Indisponível para geração de O.S.">—</span>`)}
                </td>
                <td data-label="Veículo" style="font-weight: 800;">
                    <div style="display: flex; align-items: center; gap: 0.5rem;">
                        ${alertHtml}
                        <span onclick="filterByPlate('${m.veiculos?.placa || ''}')" 
                              style="cursor: pointer; color: var(--text-main, #0f172a); font-weight: 800; transition: color 0.2s;" 
                              onmouseover="this.style.color='var(--primary)'; this.style.textDecoration='underline'" 
                              onmouseout="this.style.color='var(--text-main, #0f172a)'; this.style.textDecoration='none'"
                              title="Clique para filtrar apenas a placa ${m.veiculos?.placa || ''}">
                            ${m.veiculos?.placa || '---'}
                        </span>
                    </div>
                </td>
                <td data-label="Data" style="font-size: 0.8rem; font-weight: 500;">${m.data ? new Date(m.data + 'T12:00:00').toLocaleDateString('pt-BR') : '---'}</td>
                <td data-label="NF / Nota" style="font-size: 0.8rem; font-weight: 700; color: #10b981;">
                    ${m.numero_nota ? `
                        <span onclick="event.stopPropagation(); openCompraDetailsFromMaint('${m.compra_id || m.numero_nota}')" 
                              style="cursor: pointer; padding: 3px 8px; background: rgba(16, 185, 129, 0.1); border: 1px solid rgba(16, 185, 129, 0.25); border-radius: 6px; font-weight: 800; font-size: 0.75rem; display: inline-flex; align-items: center; gap: 4px; transition: all 0.2s;"
                              onmouseover="this.style.background='#10b981'; this.style.color='#ffffff'; this.style.borderColor='#10b981';"
                              onmouseout="this.style.background='rgba(16, 185, 129, 0.1)'; this.style.color='#10b981'; this.style.borderColor='rgba(16, 185, 129, 0.25)';"
                              title="Clique para ver os detalhes da compra desta Nota #${m.numero_nota}">
                            <i data-lucide="external-link" style="width: 12px; height: 12px;"></i>#${m.numero_nota}
                        </span>` : '<span style="color: #64748b; font-size: 0.75rem;">---</span>'}
                </td>
                <td data-label="Fornecedor / Oficina">${formatMaintFornecedorCellHtml(resolveMaintFornecedor(m), '---')}</td>
                <td data-label="Serviço / Itens">${servicosHtml || '---'}</td>
                <td data-label="KM Troca" style="font-weight: 600; font-size: 0.8rem;">${m.km_atual ? parseFloat(m.km_atual).toLocaleString('pt-BR') : '---'}</td>
                <td data-label="Próxima Troca" style="font-weight: 700; color: #6366f1; font-size: 0.8rem;">${proxKmText || '---'}</td>
                <td data-label="KM Faltante">${kmFaltanteHtml || '---'}</td>
                <td data-label="Status">${statusHtml}</td>
                <td data-label="Garantia">${garantiaHtml || '---'}</td>
                <td data-label="Ações">
                    <div style="display: flex; gap: 0.5rem; justify-content: center;">
                        <button class="btn-action history" onclick="openMaintHistoryModal('${m.id}')" title="Ver Histórico de Registro"
                            style="width: 32px; height: 32px; border-radius: 8px; background: rgba(99, 102, 241, 0.12); border: 1px solid rgba(99, 102, 241, 0.28); color: #818cf8; cursor: pointer; display: flex; align-items: center; justify-content: center; transition: all 0.2s; visibility: visible !important;"
                            onmouseover="this.style.background='#6366f1'; this.style.color='#ffffff';"
                            onmouseout="this.style.background='rgba(99, 102, 241, 0.12)'; this.style.color='#818cf8';">
                            <i data-lucide="history" style="width: 15px; height: 15px;"></i>
                        </button>
                        <button class="btn-action edit" onclick="openMaintModal('${m.id}')" data-perm="manutencao_os:edit" title="Editar Manutenção"
                            style="width: 32px; height: 32px; border-radius: 8px; background: rgba(5, 150, 105, 0.1); border: 1px solid rgba(5, 150, 105, 0.25); color: #059669; cursor: pointer; display: flex; align-items: center; justify-content: center; transition: all 0.2s; visibility: visible !important;"
                            onmouseover="this.style.background='#059669'; this.style.color='#ffffff';"
                            onmouseout="this.style.background='rgba(5, 150, 105, 0.1)'; this.style.color='#059669';">
                            <i data-lucide="edit-3" style="width: 15px; height: 15px;"></i>
                        </button>
                        <button class="btn-action delete" onclick="deleteMaint('${m.id}')" data-perm="manutencao_os:delete" title="Excluir Manutenção"
                            style="width: 32px; height: 32px; border-radius: 8px; background: rgba(239, 68, 68, 0.1); border: 1px solid rgba(239, 68, 68, 0.25); color: #dc2626; cursor: pointer; display: flex; align-items: center; justify-content: center; transition: all 0.2s; visibility: visible !important;"
                            onmouseover="this.style.background='#dc2626'; this.style.color='#ffffff';"
                            onmouseout="this.style.background='rgba(239, 68, 68, 0.1)'; this.style.color='#dc2626';">
                            <i data-lucide="trash-2" style="width: 15px; height: 15px;"></i>
                        </button>
                    </div>
                </td>
            </tr>
        `;
    }).join('');

    // Renderização dos Mobile Cards (Exclusiva para Celular / Alta Densidade)
    const mobContainer = document.getElementById('mobileMaintList');
    if (mobContainer) {
        if (pageRecords.length === 0) {
            mobContainer.innerHTML = `
                <div style="text-align: center; padding: 2.5rem 1rem; color: var(--text-muted); background: rgba(255,255,255,0.02); border-radius: 12px; border: 1px dashed rgba(255,255,255,0.1);">
                    <i data-lucide="wrench" style="width: 32px; height: 32px; margin-bottom: 0.5rem; opacity: 0.4;"></i>
                    <p style="margin: 0; font-size: 0.85rem; font-weight: 600;">Nenhuma manutenção encontrada com os filtros atuais.</p>
                </div>
            `;
        } else {
            mobContainer.innerHTML = pageRecords.map(m => {
                const mobOpenOsLink = typeof window.getOpenOSForMaintId === 'function'
                    ? window.getOpenOSForMaintId(m.id)
                    : null;
                const items = m.manutencao_itens || [];
                const vehicle = state.vehicles.find(v => v.id === m.veiculo_id);
                const currentKm = vehicle?.km_atual || 0;
                const isConcluido = m.status === 'CONCLUIDO';

                let highestAlert = 0;
                items.forEach(i => {
                    if (!isConcluido && i.proxima_troca_km) {
                        const limit = parseFloat(i.proxima_troca_km);
                        if (currentKm >= limit) highestAlert = 2;
                        else if (currentKm >= (limit - 2000) && highestAlert < 2) highestAlert = 1;
                    }
                });

                let alertHtml = '';
                if (highestAlert === 2) {
                    alertHtml = `<i data-lucide="alert-triangle" class="pulse-red" style="width: 14px; height: 14px; color: #ef4444; flex-shrink: 0;" title="VENCIDO"></i>`;
                } else if (highestAlert === 1) {
                    alertHtml = `<i data-lucide="alert-circle" style="width: 14px; height: 14px; color: #f59e0b; flex-shrink: 0;" title="PRÓXIMO"></i>`;
                }

                const isOverdue = !isConcluido && (
                    items.some(i => i.proxima_troca_km && currentKm >= parseFloat(i.proxima_troca_km)) ||
                    (m.proxima_troca_km && currentKm >= parseFloat(m.proxima_troca_km))
                );

                let statusLabel = 'Pendente';
                let statusClass = 'mob-status-pendente';
                if (m.status === 'AGENDADO') {
                    statusLabel = 'Agendado';
                    statusClass = 'mob-status-agendado';
                } else if (isConcluido) {
                    statusLabel = 'Concluído';
                    statusClass = 'mob-status-concluido';
                } else if (isOverdue) {
                    statusLabel = 'Atrasado';
                    statusClass = 'mob-status-vencido';
                }

                const dataFormatted = m.data ? new Date(m.data + 'T12:00:00').toLocaleDateString('pt-BR') : '---';
                const oficinaNome = formatMaintFornecedorInline(resolveMaintFornecedor(m), 'Oficina não inf.');

                let proxKmList = items.map(i => i.proxima_troca_km ? parseFloat(i.proxima_troca_km) : null).filter(k => k !== null);
                if (proxKmList.length === 0 && m.proxima_troca_km) proxKmList = [parseFloat(m.proxima_troca_km)];

                // Identifica primeiro intervalo disponível para exibir tag no mobile
                const itemWithInterval = items.find(i => i.proxima_troca_km && i.intervalo_km && parseFloat(i.intervalo_km) > 0);
                const mobIntervaloKm = itemWithInterval ? parseFloat(itemWithInterval.intervalo_km) : (m.intervalo_km ? parseFloat(m.intervalo_km) : null);
                const mobIntervaloTag = mobIntervaloKm 
                    ? `<span style="display: inline-block; white-space: nowrap; font-size: 0.58rem; font-weight: 800; color: #6366f1; background: rgba(99,102,241,0.08); padding: 1px 4px; border-radius: 4px; margin-left: 4px; border: 1px solid rgba(99,102,241,0.22); line-height: 1.1;">+${mobIntervaloKm.toLocaleString('pt-BR')} km</span>` 
                    : '';

                const kmTrocaText = m.km_atual ? parseFloat(m.km_atual).toLocaleString('pt-BR') : '---';
                const proxKmText = proxKmList.length > 0 ? (proxKmList.map(k => k.toLocaleString('pt-BR')).join(', ') + mobIntervaloTag) : '---';

                let kmFaltanteText = '---';
                let kmFaltanteColorClass = '';
                const mobConcInfo = getMaintConclusionInfo(m);
                if (isConcluido) {
                    if (mobConcInfo) {
                        if (mobConcInfo.isAtrasado) {
                            kmFaltanteText = `${mobConcInfo.kmDiff.toLocaleString('pt-BR')} km (Atraso)`;
                            kmFaltanteColorClass = 'text-danger';
                        } else {
                            kmFaltanteText = `No prazo (${mobConcInfo.kmDiff >= 0 ? '+' : ''}${mobConcInfo.kmDiff.toLocaleString('pt-BR')} km)`;
                            kmFaltanteColorClass = 'text-success';
                        }
                    } else {
                        kmFaltanteText = 'Concluído';
                        kmFaltanteColorClass = 'text-success';
                    }
                } else if (proxKmList.length > 0) {
                    const limit = proxKmList[0];
                    const faltante = limit - currentKm;
                    if (faltante <= 0) {
                        kmFaltanteText = `${Math.abs(faltante).toLocaleString('pt-BR')} km Venc.`;
                        kmFaltanteColorClass = 'text-danger';
                    } else if (faltante <= 2000) {
                        kmFaltanteText = `${faltante.toLocaleString('pt-BR')} km`;
                        kmFaltanteColorClass = 'text-warning';
                    } else {
                        kmFaltanteText = `${faltante.toLocaleString('pt-BR')} km`;
                        kmFaltanteColorClass = 'text-success';
                    }
                }

                const servicosHtmlMobile = items.map(i => {
                    const acao = (i.manutencao_acoes?.descricao || 'Serviço').toUpperCase();
                    const tipo = i.manutencao_tipos?.descricao ? `[${i.manutencao_tipos.descricao}]` : '';
                    const qtd = i.quantidade ? `(Qtd: ${parseFloat(i.quantidade).toLocaleString('pt-BR')})` : '';
                    const desc = i.descricao || 'Sem descrição adicional';
                    const hasGarantia = i.possui_garantia;
                    const dataGarantia = i.vencimento_garantia ? new Date(i.vencimento_garantia + 'T12:00:00').toLocaleDateString('pt-BR') : '';

                    return `
                        <div class="mob-srv-item">
                            <div class="mob-srv-header">
                                <span class="mob-srv-badge">${acao} ${tipo}</span>
                                ${qtd ? `<span class="mob-srv-qty">${qtd}</span>` : ''}
                                ${hasGarantia ? `<span class="mob-garantia-pill"><i data-lucide="shield-check" style="width: 10px; height: 10px;"></i> Gar. ${dataGarantia}</span>` : ''}
                            </div>
                            <div class="mob-srv-desc">${desc}</div>
                        </div>
                    `;
                }).join('');

                return `
                    <div class="mob-card mob-maint-card" onclick="openMaintDetail('${m.id}')" title="Toque para visualizar detalhes da OS">
                        <div class="mob-card-head">
                            <div class="mob-card-plate-col">
                                <div class="mob-plate-row">
                                    ${alertHtml}
                                    <span class="mob-plate">${m.veiculos?.placa || '---'}</span>
                                    ${m.numero_nota ? `<span class="mob-nf-badge" onclick="event.stopPropagation(); openCompraDetailsFromMaint('${m.compra_id || m.numero_nota}')" style="cursor: pointer; display: inline-flex; align-items: center; gap: 3px;" title="Clique para ver detalhes da nota #${m.numero_nota}"><i data-lucide="external-link" style="width: 11px; height: 11px;"></i>#${m.numero_nota}</span>` : ''}
                                    <span class="mob-nf-badge" onclick="event.stopPropagation(); openMaintHistoryModal('${m.id}')" style="cursor: pointer; display: inline-flex; align-items: center; gap: 3px; background: rgba(99,102,241,0.12); color: #818cf8; border-color: rgba(99,102,241,0.25);" title="Ver Histórico de Registro"><i data-lucide="history" style="width: 11px; height: 11px;"></i>Histórico</span>
                                </div>
                                <div class="mob-maint-subhead">
                                    <span><i data-lucide="calendar" style="width: 11px; height: 11px;"></i> ${dataFormatted}</span>
                                    <span class="mob-dot">•</span>
                                    <span class="mob-oficina-name" title="${escapeMaintHtml(oficinaNome)}"><i data-lucide="building-2" style="width: 11px; height: 11px;"></i> ${escapeMaintHtml(oficinaNome)}</span>
                                </div>
                            </div>
                            <div class="mob-card-status-col" style="display: flex; flex-direction: column; align-items: flex-end; gap: 4px;">
                                <div class="mob-status-pill ${statusClass}" title="Status: ${statusLabel}" onclick="openStatusMenu(event, '${m.id}', '${m.status}')" style="cursor: pointer;">
                                    ${statusLabel}
                                </div>
                                ${getScheduledInfoHtml(m, mobOpenOsLink, 'mobile')}
                                ${getStatusOriginBadge(m)}
                            </div>
                        </div>

                        ${servicosHtmlMobile ? `<div class="mob-maint-services">${servicosHtmlMobile}</div>` : ''}

                        <div class="mob-km-strip">
                            <div class="mob-km-box">
                                <span class="mob-km-lbl">KM TROCA</span>
                                <span class="mob-km-val">${kmTrocaText}</span>
                            </div>
                            <div class="mob-km-box">
                                <span class="mob-km-lbl">PRÓXIMA</span>
                                <span class="mob-km-val highlight">${proxKmText}</span>
                            </div>
                            <div class="mob-km-box">
                                <span class="mob-km-lbl">FALTANTE</span>
                                <span class="mob-km-val ${kmFaltanteColorClass}">${kmFaltanteText}</span>
                            </div>
                        </div>

                        <div class="mob-card-foot">
                            <div class="mob-sub-detail">
                                ${m.veiculos?.modelo ? `<span style="font-weight: 600;"><i data-lucide="car" style="width: 11px; height: 11px; display: inline-block; vertical-align: middle; margin-right: 2px;"></i>${m.veiculos.modelo}</span>` : ''}
                            </div>
                            <span style="font-size: 0.68rem; color: var(--text-muted); display: inline-flex; align-items: center; gap: 2px; font-weight: 600;">
                                Ver detalhes <i data-lucide="chevron-right" style="width: 12px; height: 12px;"></i>
                            </span>
                        </div>
                    </div>
                `;
            }).join('');
        }
    }

    updateMaintOsSelectionBar();
    if (window.lucide) lucide.createIcons();
}

window.renderMaintTable = renderMaintTable;

// --- Seleção em Lote na Aba Registros de Manutenção para Gerar O.S. ---
window.toggleSelectMaintForOS = function(maintId, checked, checkboxEl) {
    const idStr = String(maintId);
    const m = state.manutencoes.find(item => String(item.id) === idStr);
    if (!m || m.status === 'CONCLUIDO' || m.status === 'AGENDADO' || !m.veiculo_id) {
        if (checkboxEl) checkboxEl.checked = false;
        return;
    }

    const openOsLink = typeof window.getOpenOSForMaintId === 'function' ? window.getOpenOSForMaintId(m.id) : null;
    if (checked && openOsLink) {
        if (checkboxEl) checkboxEl.checked = false;
        alert(`Este item já possui a ${openOsLink.numero_os || 'O.S.'} em aberto. Cancele ou exclua a O.S. existente para gerar uma nova.`);
        updateMaintOsSelectionBar();
        return;
    }

    const vehIdStr = String(m.veiculo_id);
    if (!Array.isArray(state.selectedMaintOsIds)) state.selectedMaintOsIds = [];

    if (checked) {
        if (state.selectedMaintOsIds.length > 0 && state.selectedMaintOsVehicleId && String(state.selectedMaintOsVehicleId) !== vehIdStr) {
            if (checkboxEl) checkboxEl.checked = false;
            const lockedVeh = state.vehicles.find(v => String(v.id) === String(state.selectedMaintOsVehicleId));
            const clickedVeh = state.vehicles.find(v => String(v.id) === vehIdStr) || m.veiculos;
            alert(
                `Não é possível selecionar registros de placas diferentes na mesma Ordem de Serviço.\n\n` +
                `Placa já selecionada: ${lockedVeh?.placa || state.selectedMaintOsVehicleId}\n` +
                `Placa clicada: ${clickedVeh?.placa || vehIdStr}\n\n` +
                `Desmarque os registros atuais ou clique em "Limpar Seleção" para escolher outra placa.`
            );
            updateMaintOsSelectionBar();
            return;
        }
        if (!state.selectedMaintOsIds.includes(idStr)) {
            state.selectedMaintOsIds.push(idStr);
        }
        state.selectedMaintOsVehicleId = vehIdStr;
    } else {
        state.selectedMaintOsIds = state.selectedMaintOsIds.filter(id => id !== idStr);
        if (state.selectedMaintOsIds.length === 0) {
            state.selectedMaintOsVehicleId = null;
        }
    }

    updateMaintOsSelectionBar();
};

window.toggleSelectAllMaintForOS = function(checked) {
    const checkboxes = Array.from(document.querySelectorAll('#maintTableBody .maint-os-chk[data-maint-id]'));
    const selectAllEl = document.getElementById('maintSelectAllChk');

    if (!checked) {
        state.selectedMaintOsIds = [];
        state.selectedMaintOsVehicleId = null;
        checkboxes.forEach(cb => { cb.checked = false; });
        updateMaintOsSelectionBar();
        return;
    }

    if (checkboxes.length === 0) {
        if (selectAllEl) selectAllEl.checked = false;
        return;
    }

    const pageEligible = checkboxes
        .map(cb => state.manutencoes.find(item => String(item.id) === String(cb.dataset.maintId)))
        .filter(m => {
            if (!m || m.status === 'CONCLUIDO' || m.status === 'AGENDADO' || !m.veiculo_id) return false;
            if (typeof window.getOpenOSForMaintId === 'function' && window.getOpenOSForMaintId(m.id)) return false;
            return true;
        });

    const distinctVehicles = [...new Set(pageEligible.map(m => String(m.veiculo_id)))];

    if (!state.selectedMaintOsVehicleId && distinctVehicles.length > 1) {
        if (selectAllEl) selectAllEl.checked = false;
        alert('A listagem atual possui registros de múltiplas placas. Filtre por uma placa específica ou selecione manualmente os itens do mesmo veículo.');
        return;
    }

    const targetVehId = state.selectedMaintOsVehicleId ? String(state.selectedMaintOsVehicleId) : distinctVehicles[0];
    const matching = pageEligible.filter(m => String(m.veiculo_id) === targetVehId);

    if (matching.length === 0) {
        if (selectAllEl) selectAllEl.checked = false;
        const lockedVeh = state.vehicles.find(v => String(v.id) === targetVehId);
        alert(`Nenhum registro da placa selecionada (${lockedVeh?.placa || targetVehId}) está visível nesta página.`);
        return;
    }

    if (!Array.isArray(state.selectedMaintOsIds)) state.selectedMaintOsIds = [];
    state.selectedMaintOsVehicleId = targetVehId;
    matching.forEach(m => {
        const idStr = String(m.id);
        if (!state.selectedMaintOsIds.includes(idStr)) {
            state.selectedMaintOsIds.push(idStr);
        }
    });

    checkboxes.forEach(cb => {
        cb.checked = state.selectedMaintOsIds.includes(String(cb.dataset.maintId));
    });

    updateMaintOsSelectionBar();
};

window.clearMaintOsSelection = function() {
    state.selectedMaintOsIds = [];
    state.selectedMaintOsVehicleId = null;
    const selectAllEl = document.getElementById('maintSelectAllChk');
    if (selectAllEl) {
        selectAllEl.checked = false;
        selectAllEl.indeterminate = false;
    }
    document.querySelectorAll('#maintTableBody .maint-os-chk[data-maint-id]').forEach(cb => {
        cb.checked = false;
    });
    updateMaintOsSelectionBar();
};

window.updateMaintOsSelectionBar = function() {
    const allowedToSelect = canSelectMaintItemsForOS();
    const selectAllEl = document.getElementById('maintSelectAllChk');
    if (selectAllEl) {
        selectAllEl.style.display = allowedToSelect ? '' : 'none';
    }

    const validIds = [];
    let resolvedVehId = null;
    if (allowedToSelect) {
        (state.selectedMaintOsIds || []).forEach(id => {
            const m = state.manutencoes.find(item => String(item.id) === String(id));
            const hasOpenOs = m && typeof window.getOpenOSForMaintId === 'function' ? !!window.getOpenOSForMaintId(m.id) : false;
            if (m && !hasOpenOs && m.status !== 'CONCLUIDO' && m.status !== 'AGENDADO' && m.veiculo_id) {
                if (!resolvedVehId) resolvedVehId = String(m.veiculo_id);
                if (String(m.veiculo_id) === resolvedVehId) {
                    validIds.push(String(m.id));
                }
            }
        });
    }
    state.selectedMaintOsIds = validIds;
    state.selectedMaintOsVehicleId = validIds.length > 0 ? resolvedVehId : null;

    const barEl = document.getElementById('maintOsSelectionBar');
    const countEl = document.getElementById('maintOsSelCount');
    const placaEl = document.getElementById('maintOsSelPlacaBadge');

    if (barEl) {
        barEl.style.display = validIds.length > 0 ? 'flex' : 'none';
    }
    if (countEl) {
        countEl.textContent = String(validIds.length);
    }
    if (placaEl) {
        if (state.selectedMaintOsVehicleId) {
            const veh = state.vehicles.find(v => String(v.id) === String(state.selectedMaintOsVehicleId));
            placaEl.textContent = veh?.placa || '---';
            placaEl.style.display = 'inline-flex';
        } else {
            placaEl.style.display = 'none';
        }
    }

    if (selectAllEl) {
        const checkboxes = Array.from(document.querySelectorAll('#maintTableBody .maint-os-chk[data-maint-id]'));
        const eligibleForCheck = checkboxes.filter(cb => {
            const m = state.manutencoes.find(item => String(item.id) === String(cb.dataset.maintId));
            if (!m) return false;
            if (typeof window.getOpenOSForMaintId === 'function' && window.getOpenOSForMaintId(m.id)) return false;
            if (!state.selectedMaintOsVehicleId) return true;
            return String(m.veiculo_id) === String(state.selectedMaintOsVehicleId);
        });
        const checkedCount = eligibleForCheck.filter(cb => validIds.includes(String(cb.dataset.maintId))).length;
        selectAllEl.checked = eligibleForCheck.length > 0 && checkedCount === eligibleForCheck.length;
        selectAllEl.indeterminate = checkedCount > 0 && checkedCount < eligibleForCheck.length;
    }

    // Exibe seletor de O.S. em aberto da mesma placa para inclusão direta
    const attachWrapEl = document.getElementById('maintAttachOsWrapper');
    const existingOsSelect = document.getElementById('maintExistingOsSelect');
    if (attachWrapEl && existingOsSelect) {
        if (hasMaintPerm('manutencao_emissao_os', 'edit') && validIds.length > 0 && state.selectedMaintOsVehicleId && typeof window.getOpenOSListForVehicle === 'function') {
            const openOsList = window.getOpenOSListForVehicle(state.selectedMaintOsVehicleId);
            if (openOsList.length > 0) {
                const prevSelectedOs = existingOsSelect.value;
                existingOsSelect.innerHTML = openOsList.map(os => {
                    const num = os.numero_os || 'O.S.';
                    const ofi = os.oficinaNome ? ` • ${os.oficinaNome}` : '';
                    let agend = '';
                    if (os.data_agendamento) {
                        const pts = String(os.data_agendamento).split('T')[0].split('-');
                        agend = pts.length === 3 ? ` (Agend.: ${pts[2]}/${pts[1]})` : '';
                    }
                    return `<option value="${os.id}">${num}${ofi}${agend}</option>`;
                }).join('');
                if (prevSelectedOs && openOsList.some(os => String(os.id) === String(prevSelectedOs))) {
                    existingOsSelect.value = prevSelectedOs;
                }
                attachWrapEl.style.display = 'inline-flex';
            } else {
                existingOsSelect.innerHTML = '';
                attachWrapEl.style.display = 'none';
            }
        } else {
            existingOsSelect.innerHTML = '';
            attachWrapEl.style.display = 'none';
        }
    }

    if (window.lucide && validIds.length > 0) lucide.createIcons();
};

function extractMaintSelectionForOS() {
    const selectedIds = state.selectedMaintOsIds || [];
    if (selectedIds.length === 0 || !state.selectedMaintOsVehicleId) {
        alert('Selecione ao menos um registro pendente ou atrasado.');
        return null;
    }

    const selectedRecords = selectedIds
        .map(id => state.manutencoes.find(m => String(m.id) === String(id)))
        .filter(Boolean);

    if (selectedRecords.length === 0) {
        clearMaintOsSelection();
        return null;
    }

    const targetVehId = String(selectedRecords[0].veiculo_id);
    if (selectedRecords.some(m => String(m.veiculo_id) !== targetVehId)) {
        alert('Todos os registros selecionados devem pertencer ao mesmo veículo.');
        return null;
    }

    const linkedConflict = selectedRecords.find(m => typeof window.getOpenOSForMaintId === 'function' && window.getOpenOSForMaintId(m.id));
    if (linkedConflict) {
        const osRef = window.getOpenOSForMaintId(linkedConflict.id);
        alert(`Um ou mais itens selecionados já possuem a ${osRef?.numero_os || 'O.S.'} em aberto. Atualize a seleção antes de continuar.`);
        updateMaintOsSelectionBar();
        return null;
    }

    const servicosCatalog = state.servicos || state.cadastros?.servicos || [];
    const normDesc = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase();

    const extractedItems = [];
    selectedRecords.forEach(m => {
        const itens = m.manutencao_itens || [];
        if (itens.length === 0) {
            extractedItems.push({
                manutencao_origem_id: m.id,
                servico_id: '',
                descricao: (m.observacoes || 'Serviço pendente de manutenção').trim(),
                acao_id: '',
                tipo_id: m.tipo_id || '',
                controle_proxima_troca: m.controle_proxima_troca || 'NENHUMA',
                intervalo_km: m.intervalo_km || '',
                intervalo_meses: '',
                observacao: ''
            });
            return;
        }

        itens.forEach(it => {
            const rawDesc = it.descricao || '';
            const cleanDesc = rawDesc.replace(/^\s*\[ID:NC-[^\]]+\]\s*/i, '').trim() || rawDesc.trim();
            const matchedSrv = servicosCatalog.find(s => normDesc(s.descricao) === normDesc(cleanDesc));

            let controle = it.controle_proxima_troca || 'NENHUMA';
            if (controle === 'NENHUMA' && it.intervalo_km && parseFloat(it.intervalo_km) > 0) {
                controle = 'KM';
            }

            extractedItems.push({
                manutencao_origem_id: m.id,
                servico_id: matchedSrv ? matchedSrv.id : '',
                descricao: cleanDesc,
                acao_id: it.acao_id || '',
                tipo_id: it.tipo_id || m.tipo_id || '',
                controle_proxima_troca: controle,
                intervalo_km: controle === 'KM' ? (it.intervalo_km || '') : '',
                intervalo_meses: controle === 'DATA' ? (it.intervalo_meses || '') : '',
                observacao: ''
            });
        });
    });

    return {
        targetVehId,
        selectedIds: selectedRecords.map(m => String(m.id)),
        extractedItems
    };
}

window.generateOsFromMaintSelection = function() {
    if (!hasMaintPerm('manutencao_emissao_os', 'add')) {
        showToast('Você não tem permissão para emitir Ordens de Serviço.', 'error');
        return;
    }
    const data = extractMaintSelectionForOS();
    if (!data) return;

    if (typeof window.openOSModalFromMaintItems === 'function') {
        window.openOSModalFromMaintItems(data.targetVehId, data.extractedItems, data.selectedIds);
    } else {
        alert('O módulo de emissão de O.S. não está carregado.');
    }
};

window.attachMaintSelectionToExistingOS = function() {
    if (!hasMaintPerm('manutencao_emissao_os', 'edit')) {
        showToast('Você não tem permissão para editar ou incluir itens em O.S.', 'error');
        return;
    }
    const data = extractMaintSelectionForOS();
    if (!data) return;

    const existingOsSelect = document.getElementById('maintExistingOsSelect');
    const osId = existingOsSelect ? existingOsSelect.value : '';
    if (!osId) {
        alert('Nenhuma O.S. em aberto foi selecionada para esta placa.');
        return;
    }

    if (typeof window.openOSModalWithAppendedMaintItems === 'function') {
        window.openOSModalWithAppendedMaintItems(osId, data.extractedItems, data.selectedIds);
    } else {
        alert('O módulo de emissão de O.S. não está carregado.');
    }
};

// --- Modal de Detalhes da Manutenção (Apenas Consulta / Leitura Mobile & Desktop) ---
window.openMaintDetail = function(id) {
    const m = state.manutencoes.find(item => item.id === id);
    if (!m) return;

    const modal = document.getElementById('maintDetailModal');
    const content = document.getElementById('maintDetailContent');
    const title = document.getElementById('maintDetailTitle');
    if (!modal || !content || !title) return;

    const veh = state.vehicles.find(v => v.id === m.veiculo_id) || m.veiculos;
    const items = m.manutencao_itens || [];
    const isConcluido = m.status === 'CONCLUIDO';
    const dataFormatted = m.data ? new Date(m.data + 'T12:00:00').toLocaleDateString('pt-BR') : '---';
    const statusLabel = m.status === 'AGENDADO' ? 'Agendado' : (isConcluido ? 'Concluído' : 'Pendente');

    title.innerHTML = `<span style="font-family:'JetBrains Mono',monospace; color:var(--primary);">${veh?.placa || 'Veículo'}</span> • Detalhes da OS`;

    let itemsHtml = items.map((i, idx) => {
        const acao = (i.manutencao_acoes?.descricao || 'Serviço').toUpperCase();
        const tipo = i.manutencao_tipos?.descricao ? `[${i.manutencao_tipos.descricao}]` : '';
        const qtd = i.quantidade ? `Qtd: ${parseFloat(i.quantidade).toLocaleString('pt-BR')}` : 'Qtd: 1';
        const prox = i.proxima_troca_km ? `${parseFloat(i.proxima_troca_km).toLocaleString('pt-BR')} km` : '---';
        const interv = i.intervalo_km ? `${parseFloat(i.intervalo_km).toLocaleString('pt-BR')} km` : '---';
        const hasGar = i.possui_garantia;
        const garVenc = i.vencimento_garantia ? new Date(i.vencimento_garantia + 'T12:00:00').toLocaleDateString('pt-BR') : '';

        return `
            <div style="background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.07); border-radius: 8px; padding: 0.75rem; margin-top: 0.5rem;">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.3rem;">
                    <span style="font-size: 0.75rem; font-weight: 800; color: var(--primary);">${idx + 1}. ${acao} ${tipo}</span>
                    <span style="font-size: 0.7rem; color: #10b981; font-weight: 700;">${qtd}</span>
                </div>
                <div style="font-size: 0.8rem; color: var(--text-main); margin-bottom: 0.4rem;">${i.descricao || 'Sem descrição'}</div>
                <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 0.4rem; font-size: 0.72rem; color: var(--text-muted); border-top: 1px dashed rgba(255,255,255,0.08); padding-top: 0.35rem;">
                    <div>Intervalo: <strong style="color:var(--text-main);">${interv}</strong></div>
                    <div>Próx. Troca: <strong style="color:#6366f1;">${prox}</strong></div>
                    ${hasGar ? `<div style="grid-column: span 2; color: #10b981; font-weight: 700;">🛡️ Garantia até ${garVenc} (${i.origem_garantia || 'Fornecedor'})</div>` : ''}
                </div>
            </div>
        `;
    }).join('');

    content.innerHTML = `
        <div class="detail-item"><strong>Placa / Veículo</strong><span style="font-family:'JetBrains Mono',monospace; color:#38bdf8; font-weight:800;">${veh?.placa || '---'}</span> ${veh?.modelo ? `<br><small style="color:var(--text-muted); font-size:0.75rem;">${veh.modelo}</small>` : ''}</div>
        <div class="detail-item"><strong>Data do Serviço</strong>${dataFormatted}</div>
        <div class="detail-item"><strong>Status</strong><span class="badge ${isConcluido ? 'success' : (m.status === 'AGENDADO' ? 'purple' : 'warning')}">${statusLabel}</span></div>
        <div class="detail-item">
            <strong>Nota Fiscal</strong>
            ${m.numero_nota ? `
                <span onclick="openCompraDetailsFromMaint('${m.compra_id || m.numero_nota}')" 
                      style="color:#10b981; font-weight:800; cursor:pointer; display:inline-flex; align-items:center; gap:4px; text-decoration: underline;" 
                      title="Clique para ver os detalhes completos desta Nota Fiscal">
                    <i data-lucide="external-link" style="width: 13px; height: 13px;"></i>#${m.numero_nota}
                </span>` : '---'}
        </div>
        <div class="detail-item"><strong>Oficina / Fornecedor</strong>${formatMaintFornecedorCellHtml(resolveMaintFornecedor(m), '---', { primaryStyle: 'font-weight: 700; color: var(--text-main);', secondaryStyle: 'font-size: 0.74rem; color: var(--text-muted); font-weight: 500; margin-top: 2px;' })}</div>
        <div class="detail-item"><strong>KM no Momento</strong>${m.km_atual ? `${parseFloat(m.km_atual).toLocaleString('pt-BR')} km` : '---'}</div>
        ${(() => {
            const detailSched = getScheduledOSInfo(m);
            if (!detailSched) return '';
            return `
                <div class="detail-item full-width" style="background: rgba(124, 58, 237, 0.08); border-color: rgba(124, 58, 237, 0.25); padding: 0.85rem; border-radius: 8px;">
                    <div style="display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; flex-wrap: wrap;">
                        <strong style="color: #7c3aed; display: flex; align-items: center; gap: 6px; font-size: 0.85rem;">
                            <i data-lucide="calendar-clock" style="width: 16px; height: 16px;"></i> Agendamento (${escapeMaintHtml(detailSched.numeroOs)})
                        </strong>
                        <button type="button"
                                onclick="openLinkedOSFromMaint('${escapeMaintHtml(detailSched.osId)}')"
                                style="background: rgba(124, 58, 237, 0.14); border: 1px solid rgba(124, 58, 237, 0.32); color: #6d28d9; border-radius: 6px; padding: 3px 8px; font-size: 0.72rem; font-weight: 800; cursor: pointer;">
                            Abrir ${escapeMaintHtml(detailSched.numeroOs)}
                        </button>
                    </div>
                    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 0.5rem; margin-top: 0.5rem; font-size: 0.75rem; color: var(--text-muted);">
                        <div>Data Agendada: <strong style="color: #6d28d9;">${escapeMaintHtml(detailSched.dateFormatted || 'Não informada')}</strong></div>
                        <div>Oficina / Fornecedor Agendado: <strong style="color: #5b21b6;">${escapeMaintHtml(detailSched.oficinaNome || 'Não informada')}</strong></div>
                    </div>
                </div>
            `;
        })()}
        ${(() => {
            if (!isConcluido) return '';
            const conc = getMaintConclusionInfo(m);
            if (!conc) return '';
            const cor = conc.isAtrasado ? '#ef4444' : '#10b981';
            const bg = conc.isAtrasado ? 'rgba(239, 68, 68, 0.08)' : 'rgba(16, 185, 129, 0.08)';
            const bdr = conc.isAtrasado ? 'rgba(239, 68, 68, 0.25)' : 'rgba(16, 185, 129, 0.25)';
            const icone = conc.isAtrasado ? 'alert-triangle' : 'check-circle-2';
            const statusTexto = conc.isAtrasado 
                ? `Troca Realizada com ATRASO de ${Math.abs(conc.kmDiff).toLocaleString('pt-BR')} km (${conc.kmDiff.toLocaleString('pt-BR')} km)`
                : `Troca Realizada NO PRAZO (margem de ${conc.kmDiff >= 0 ? '+' : ''}${conc.kmDiff.toLocaleString('pt-BR')} km)`;

            const proxKmLabel = m.proxima_troca_km ? parseFloat(m.proxima_troca_km).toLocaleString('pt-BR') + ' km' : (items[0]?.proxima_troca_km ? parseFloat(items[0].proxima_troca_km).toLocaleString('pt-BR') + ' km' : '---');

            return `
                <div class="detail-item full-width" style="background: ${bg}; border-color: ${bdr}; padding: 0.85rem; border-radius: 8px;">
                    <strong style="color: ${cor}; display: flex; align-items: center; gap: 6px; font-size: 0.85rem;">
                        <i data-lucide="${icone}" style="width: 16px; height: 16px;"></i> ${statusTexto}
                    </strong>
                    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 0.5rem; margin-top: 0.5rem; font-size: 0.75rem; color: var(--text-muted);">
                        <div>KM Previsto para Troca: <strong style="color: #6366f1;">${proxKmLabel}</strong></div>
                        <div>KM Real na Conclusão: <strong style="color: ${cor};">${conc.kmConclusao ? conc.kmConclusao.toLocaleString('pt-BR') + ' km' : '---'}</strong></div>
                    </div>
                </div>
            `;
        })()}
        ${(() => {
            const info = getStatusOriginInfo(m);
            if (!info) return '';
            return `<div class="detail-item full-width" style="border-color: ${info.border}; background: ${info.bg};">
                <strong style="color: ${info.color}; display: flex; align-items: center; gap: 6px;">
                    <i data-lucide="${info.icon}" style="width: 14px; height: 14px;"></i> Origem do Status (${info.label})
                </strong>
                <span style="color: ${info.color}; font-weight: 600;">${info.tooltip || '---'}</span>
            </div>`;
        })()}
        <div class="detail-item full-width">
            <strong>Itens & Serviços Realizados (${items.length})</strong>
            ${itemsHtml || '<span style="color:var(--text-muted); font-size:0.8rem;">Nenhum item registrado.</span>'}
        </div>
        <div class="detail-item full-width" style="display: flex; justify-content: flex-end; gap: 0.8rem; padding: 0.5rem 0; background: transparent; border: none;">
            <button type="button" class="btn btn-secondary" onclick="closeMaintDetail()" style="flex: 1; height: 42px; border-radius: 10px; font-weight: 700;">FECHAR</button>
            <button type="button" class="btn" onclick="openMaintHistoryModal('${m.id}')" style="flex: 1; height: 42px; border-radius: 10px; font-weight: 700; background: rgba(99, 102, 241, 0.15); border: 1px solid rgba(99, 102, 241, 0.3); color: #818cf8; display: flex; align-items: center; justify-content: center; gap: 6px; cursor: pointer;">
                <i data-lucide="history" style="width: 16px; height: 16px;"></i> HISTÓRICO
            </button>
        </div>
    `;

    modal.style.display = 'flex';
    modal.classList.add('active');
    if (window.lucide) lucide.createIcons();
};

window.closeMaintDetail = function() {
    const modal = document.getElementById('maintDetailModal');
    if (modal) {
        modal.style.display = 'none';
        modal.classList.remove('active');
    }
};

function calculateMaintStats() {
    const totalCount = state.manutencoes.length;
    let preventive = 0;
    let corrective = 0;
    
    state.manutencoes.forEach(m => {
        (m.manutencao_itens || []).forEach(i => {
            const desc = (i.manutencao_tipos?.descricao || '').toUpperCase();
            if (desc === 'PREVENTIVA') preventive++;
            else if (desc === 'CORRETIVA') corrective++;
        });
    });

    // 1: Total Serviços
    const totalCountEl = document.getElementById('totalMaintCount');
    if (totalCountEl) totalCountEl.innerText = totalCount;

    // 2 & 3: Percentuais
    const totalItems = preventive + corrective;
    const preventiveEl = document.getElementById('preventivePerc');
    if (preventiveEl) preventiveEl.innerText = totalItems > 0 ? ((preventive / totalItems) * 100).toFixed(0) + '%' : '0%';

    const correctiveEl = document.getElementById('correctivePerc');
    if (correctiveEl) correctiveEl.innerText = totalItems > 0 ? ((corrective / totalItems) * 100).toFixed(0) + '%' : '0%';

    // 4: Alertas Ativos
    let activeAlerts = 0;
    state.manutencoes.forEach(m => {
        if (m.status === 'CONCLUIDO') return;
        const vehicle = state.vehicles.find(v => v.id === m.veiculo_id);
        const currentKm = vehicle?.km_atual || 0;
        const items = m.manutencao_itens || [];

        let hasAlert = false;
        items.forEach(i => {
            if (i.proxima_troca_km) {
                const limit = parseFloat(i.proxima_troca_km);
                if (currentKm >= (limit - 2000)) hasAlert = true;
            }
        });
        if (hasAlert) activeAlerts++;
    });
    const alertsCountEl = document.getElementById('activeAlertsCount');
    if (alertsCountEl) alertsCountEl.innerText = activeAlerts;
}

function initDashboard() {
    if (state.charts.maint) state.charts.maint.destroy();
    if (state.charts.type) state.charts.type.destroy();
    if (state.charts.topVehicles) state.charts.topVehicles.destroy();
    if (state.charts.topSuppliers) state.charts.topSuppliers.destroy();

    // --- 1. Volume Mensal (Quantidade) ---
    const monthlyData = {};
    state.manutencoes.forEach(m => {
        const month = m.data ? m.data.substring(0, 7) : 'S/D';
        monthlyData[month] = (monthlyData[month] || 0) + 1;
    });

    const months = Object.keys(monthlyData).sort();
    const ctxMaint = document.getElementById('maintChart')?.getContext('2d');
    if (ctxMaint) {
        state.charts.maint = new Chart(ctxMaint, {
            type: 'line',
            data: {
                labels: months,
                datasets: [{
                    label: 'Qtd. Serviços',
                    data: months.map(m => monthlyData[m]),
                    borderColor: '#6366f1',
                    backgroundColor: 'rgba(99, 102, 241, 0.1)',
                    fill: true,
                    tension: 0.4
                }]
            },
            options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } } }
        });
    }

    // --- 2. Distribuição por Tipo ---
    const types = {};
    state.manutencoes.forEach(m => {
        (m.manutencao_itens || []).forEach(i => {
            const type = i.manutencao_tipos?.descricao || 'OUTRO';
            types[type] = (types[type] || 0) + 1;
        });
    });

    const ctxType = document.getElementById('maintTypeChart')?.getContext('2d');
    if (ctxType) {
        state.charts.type = new Chart(ctxType, {
            type: 'doughnut',
            data: {
                labels: Object.keys(types),
                datasets: [{
                    data: Object.values(types),
                    backgroundColor: ['#10b981', '#ef4444', '#f59e0b', '#6366f1']
                }]
            },
            options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } } }
        });
    }

    // --- 3. Top Veículos (Frequência) ---
    const vehicleFreq = {};
    state.manutencoes.forEach(m => {
        const plate = m.veiculos?.placa || 'S/P';
        vehicleFreq[plate] = (vehicleFreq[plate] || 0) + 1;
    });

    const topPlates = Object.keys(vehicleFreq).sort((a, b) => vehicleFreq[b] - vehicleFreq[a]).slice(0, 5);
    const ctxTopVeh = document.getElementById('topVehiclesChart')?.getContext('2d');
    if (ctxTopVeh) {
        state.charts.topVehicles = new Chart(ctxTopVeh, {
            type: 'bar',
            data: {
                labels: topPlates,
                datasets: [{
                    label: 'Qtd. Atendimentos',
                    data: topPlates.map(p => vehicleFreq[p]),
                    backgroundColor: 'rgba(99, 102, 241, 0.8)',
                    borderRadius: 8
                }]
            },
            options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } } }
        });
    }

    // --- 4. Top Oficinas (Frequência) ---
    const supplierFreq = {};
    state.manutencoes.forEach(m => {
        const name = m.fornecedores?.nome || 'S/O';
        supplierFreq[name] = (supplierFreq[name] || 0) + 1;
    });

    const topOffices = Object.keys(supplierFreq).sort((a, b) => supplierFreq[b] - supplierFreq[a]).slice(0, 5);
    const ctxTopSupp = document.getElementById('topSuppliersChart')?.getContext('2d');
    if (ctxTopSupp) {
        state.charts.topSuppliers = new Chart(ctxTopSupp, {
            type: 'bar',
            data: {
                labels: topOffices,
                datasets: [{
                    label: 'Qtd. Serviços',
                    data: topOffices.map(o => supplierFreq[o]),
                    backgroundColor: 'rgba(16, 185, 129, 0.8)',
                    borderRadius: 8
                }]
            },
            options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } } }
        });
    }
}

function toggleNotiPanel() {
    const panel = document.getElementById('notiPanel');
    if (panel) panel.classList.toggle('active');
}

window.openStatusMenu = function(event, id, currentStatus) {
    event.stopPropagation();
    
    const existingMenu = document.getElementById('statusMenuPopover');
    if (existingMenu) existingMenu.remove();

    const rect = event.currentTarget.getBoundingClientRect();
    const menuWidth = 140;
    let leftPos = rect.left;
    if (leftPos + menuWidth > window.innerWidth - 10) {
        leftPos = Math.max(10, window.innerWidth - menuWidth - 10);
    }

    const menu = document.createElement('div');
    menu.id = 'statusMenuPopover';
    menu.style.position = 'fixed';
    menu.style.top = `${rect.bottom + 4}px`;
    menu.style.left = `${leftPos}px`;
    menu.style.zIndex = '10000';
    menu.style.background = '#ffffff';
    menu.style.border = '1px solid var(--border-card, #cbd5e1)';
    menu.style.borderRadius = '10px';
    menu.style.boxShadow = '0 10px 25px rgba(0,0,0,0.15)';
    menu.style.padding = '0.4rem';
    menu.style.display = 'flex';
    menu.style.flexDirection = 'column';
    menu.style.gap = '0.3rem';
    menu.style.minWidth = '130px';

    menu.innerHTML = `
        <div style="font-size: 0.65rem; font-weight: 800; color: #94a3b8; text-transform: uppercase; padding: 0.2rem 0.4rem;">Alterar Status</div>
        <button onclick="selectMaintStatus('${id}', 'PENDENTE')" style="background: #fffbeb; color: #d97706; border: 1px solid #fde68a; padding: 0.4rem 0.7rem; border-radius: 6px; font-weight: 800; font-size: 0.72rem; cursor: pointer; text-align: left; display: flex; align-items: center; gap: 0.4rem;">
            <span style="width: 8px; height: 8px; border-radius: 50%; background: #d97706;"></span> Pendente
        </button>
        <button onclick="selectMaintStatus('${id}', 'AGENDADO')" style="background: #f5f3ff; color: #7c3aed; border: 1px solid #c4b5fd; padding: 0.4rem 0.7rem; border-radius: 6px; font-weight: 800; font-size: 0.72rem; cursor: pointer; text-align: left; display: flex; align-items: center; gap: 0.4rem;">
            <span style="width: 8px; height: 8px; border-radius: 50%; background: #7c3aed;"></span> Agendado
        </button>
        <button onclick="selectMaintStatus('${id}', 'CONCLUIDO')" style="background: #ecfdf5; color: #059669; border: 1px solid #a7f3d0; padding: 0.4rem 0.7rem; border-radius: 6px; font-weight: 800; font-size: 0.72rem; cursor: pointer; text-align: left; display: flex; align-items: center; gap: 0.4rem;">
            <span style="width: 8px; height: 8px; border-radius: 50%; background: #059669;"></span> Concluído
        </button>
    `;

    document.body.appendChild(menu);

    const closeHandler = (e) => {
        if (!menu.contains(e.target)) {
            menu.remove();
            document.removeEventListener('click', closeHandler);
        }
    };
    setTimeout(() => document.addEventListener('click', closeHandler), 10);
};

window.selectMaintStatus = async function(id, newStatus) {
    const existingMenu = document.getElementById('statusMenuPopover');
    if (existingMenu) existingMenu.remove();

    if (newStatus === 'CONCLUIDO') {
        return window.openConcluirMaintModal(id);
    } else {
        return await applyStatusChange(id, newStatus);
    }
};

window.toggleMaintStatus = async (id, currentStatus) => {
    if (currentStatus === 'CONCLUIDO') {
        return await applyStatusChange(id, 'PENDENTE');
    }
    return window.openConcluirMaintModal(id);
};

// Modal interativo de Conclusão Manual com confirmação de KM e cálculo de Atraso/Prazo
window.openConcluirMaintModal = function(id) {
    const m = state.manutencoes.find(x => x.id === id);
    if (!m) return;

    const modal = document.getElementById('modalConcluirMaint');
    const infoBox = document.getElementById('concluirMaintInfoBox');
    const idInput = document.getElementById('concluir_maint_id');
    const kmInput = document.getElementById('concluir_km_real');
    const motivoInput = document.getElementById('concluir_motivo');
    if (!modal || !infoBox || !idInput || !kmInput) return;

    const veh = state.vehicles.find(v => v.id === m.veiculo_id) || m.veiculos;
    const placaStr = veh?.placa || 'Veículo';
    const currentVehKm = veh?.km_atual || m.km_atual || 0;

    // Acha a meta de próxima troca da OS
    const items = m.manutencao_itens || [];
    let proxKm = null;
    let descServico = 'Serviços Diversos';
    if (items.length > 0) {
        descServico = items.map(i => {
            const acao = i.manutencao_acoes?.descricao || '';
            const desc = i.descricao || '';
            return acao ? `${acao} - ${desc}` : (desc || 'Item');
        }).join(', ');
        const itWithKm = items.find(i => i.proxima_troca_km);
        if (itWithKm) proxKm = parseFloat(itWithKm.proxima_troca_km);
    }
    if (!proxKm && m.proxima_troca_km) {
        proxKm = parseFloat(m.proxima_troca_km);
    }

    window._concluirMaintTargetProxKm = proxKm;
    window._concluirMaintOriginalMaint = m;

    idInput.value = id;
    kmInput.value = currentVehKm ? Math.round(parseFloat(currentVehKm)) : '';
    if (motivoInput) motivoInput.value = '';

    infoBox.innerHTML = `
        <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 0.5rem;">
            <div>
                <span style="font-family:'JetBrains Mono',monospace; font-weight:800; color:#059669; font-size:1.05rem;">${placaStr}</span>
                ${veh?.modelo ? `<div style="font-size: 0.75rem; color: var(--text-muted);">${veh.modelo}</div>` : ''}
            </div>
            <div style="text-align: right;">
                <div style="font-size: 0.7rem; color: var(--text-muted); text-transform: uppercase; font-weight: 700;">Próxima Troca Prevista</div>
                <div style="font-size: 1rem; font-weight: 800; color: #6366f1;">${proxKm ? proxKm.toLocaleString('pt-BR') + ' km' : 'Não informada'}</div>
            </div>
        </div>
        <div style="font-size: 0.78rem; color: var(--text-main); border-top: 1px dashed rgba(255,255,255,0.1); padding-top: 0.4rem;">
            <strong>Serviços:</strong> ${descServico}
        </div>
    `;

    modal.classList.add('active');
    if (window.lucide) lucide.createIcons();
    window.atualizarPreviewCalculoConclusao();
    setTimeout(() => kmInput.focus(), 100);
};

window.closeConcluirMaintModal = function() {
    const modal = document.getElementById('modalConcluirMaint');
    if (modal) modal.classList.remove('active');
    window._concluirMaintTargetProxKm = null;
    window._concluirMaintOriginalMaint = null;
};

window.atualizarPreviewCalculoConclusao = function() {
    const kmInput = document.getElementById('concluir_km_real');
    const previewBox = document.getElementById('concluirCalculoPreview');
    const reqStar = document.getElementById('concluir_motivo_required');
    const motivoInput = document.getElementById('concluir_motivo');
    if (!kmInput || !previewBox) return;

    const kmVal = parseFloat(kmInput.value);
    const proxKm = window._concluirMaintTargetProxKm;

    if (isNaN(kmVal) || kmVal <= 0) {
        previewBox.style.display = 'none';
        if (reqStar) reqStar.style.display = 'none';
        if (motivoInput) motivoInput.required = false;
        return;
    }

    if (proxKm === null || isNaN(proxKm)) {
        previewBox.style.display = 'block';
        previewBox.style.background = 'rgba(100, 116, 139, 0.12)';
        previewBox.style.border = '1px solid rgba(100, 116, 139, 0.25)';
        previewBox.style.color = '#94a3b8';
        previewBox.innerHTML = `ℹ️ Esta OS não possui meta de Próximo KM estipulada. A conclusão será registrada no KM ${kmVal.toLocaleString('pt-BR')}.`;
        if (reqStar) reqStar.style.display = 'none';
        if (motivoInput) motivoInput.required = false;
        return;
    }

    const diff = Math.round(proxKm - kmVal);
    previewBox.style.display = 'block';

    if (diff < 0) {
        // Atrasado
        previewBox.style.background = 'rgba(239, 68, 68, 0.12)';
        previewBox.style.border = '1px solid rgba(239, 68, 68, 0.35)';
        previewBox.style.color = '#ef4444';
        previewBox.innerHTML = `
            <div style="display:flex; align-items:center; gap:6px;">
                <i data-lucide="alert-triangle" style="width:16px; height:16px; flex-shrink:0;"></i>
                <span><strong>ATENÇÃO:</strong> Troca realizada com <strong>ATRASO de ${Math.abs(diff).toLocaleString('pt-BR')} km</strong> (${diff.toLocaleString('pt-BR')} km).</span>
            </div>
        `;
        if (reqStar) reqStar.style.display = 'none';
        if (motivoInput) motivoInput.required = false;
    } else {
        // No prazo
        previewBox.style.background = 'rgba(16, 185, 129, 0.12)';
        previewBox.style.border = '1px solid rgba(16, 185, 129, 0.35)';
        previewBox.style.color = '#10b981';
        
        if (diff > 2000) {
            previewBox.innerHTML = `
                <div style="display:flex; align-items:center; gap:6px; margin-bottom: 3px;">
                    <i data-lucide="check-circle-2" style="width:16px; height:16px; flex-shrink:0;"></i>
                    <span>Troca realizada <strong>NO PRAZO</strong> (+${diff.toLocaleString('pt-BR')} km de margem).</span>
                </div>
                <div style="font-size: 0.74rem; color: #f59e0b; margin-top: 4px;">
                    ⚠️ Troca realizada muito antes do prazo (+2.000 km). Justificativa obrigatória abaixo.
                </div>
            `;
            if (reqStar) reqStar.style.display = 'inline';
            if (motivoInput) motivoInput.required = true;
        } else {
            previewBox.innerHTML = `
                <div style="display:flex; align-items:center; gap:6px;">
                    <i data-lucide="check-circle-2" style="width:16px; height:16px; flex-shrink:0;"></i>
                    <span>Troca realizada <strong>NO PRAZO</strong> (margem de +${diff.toLocaleString('pt-BR')} km).</span>
                </div>
            `;
            if (reqStar) reqStar.style.display = 'none';
            if (motivoInput) motivoInput.required = false;
        }
    }
    if (window.lucide) lucide.createIcons();
};

window.confirmarConclusaoMaint = async function(e) {
    e.preventDefault();
    const idInput = document.getElementById('concluir_maint_id');
    const kmInput = document.getElementById('concluir_km_real');
    const motivoInput = document.getElementById('concluir_motivo');
    const btnSubmit = document.getElementById('btnConfirmarConclusaoMaint');
    if (!idInput || !kmInput) return;

    const id = idInput.value;
    const kmReal = parseFloat(kmInput.value);
    const motivo = motivoInput ? motivoInput.value.trim() : '';

    if (isNaN(kmReal) || kmReal <= 0) {
        showToast('Informe uma quilometragem válida.', 'warning');
        return;
    }

    const proxKm = window._concluirMaintTargetProxKm;
    let kmTag = `[KM_CONCLUSAO: ${kmReal}]`;
    let toastMsg = 'Manutenção concluída!';
    let logDiffText = '';

    if (proxKm !== null && !isNaN(proxKm)) {
        const diff = Math.round(proxKm - kmReal);
        if (diff < 0) {
            kmTag = `[ATRASO_KM: ${diff} | KM_CONCLUSAO: ${kmReal}]`;
            toastMsg = `Manutenção concluída com ATRASO de ${Math.abs(diff).toLocaleString('pt-BR')} km!`;
            logDiffText = `com ATRASO de ${Math.abs(diff).toLocaleString('pt-BR')} km (${diff.toLocaleString('pt-BR')} km)`;
        } else {
            kmTag = `[PRAZO_KM: +${diff} | KM_CONCLUSAO: ${kmReal}]`;
            toastMsg = `Manutenção concluída NO PRAZO (+${diff.toLocaleString('pt-BR')} km)!`;
            logDiffText = `NO PRAZO (+${diff.toLocaleString('pt-BR')} km de margem)`;
        }
    }

    const motivoFinal = motivo ? `${kmTag} Concluído manualmente: ${motivo}` : `${kmTag} Concluído manualmente`;

    try {
        if (btnSubmit) {
            btnSubmit.disabled = true;
            btnSubmit.innerHTML = 'Concluindo...';
        }
        await applyStatusChange(id, 'CONCLUIDO', motivoFinal);
        closeConcluirMaintModal();
        showToast(toastMsg, 'success');

        if (typeof window.registrarLog === 'function') {
            const m = window._concluirMaintOriginalMaint;
            const placa = m?.veiculos?.placa || '';
            window.registrarLog('manutencao', 'ALTERAÇÃO', `Ordem de serviço [${placa}] concluída manualmente no KM ${kmReal.toLocaleString('pt-BR')}. Troca ${logDiffText}`);
        }
    } catch (err) {
        console.error('Erro ao concluir manutenção:', err);
        showToast('Erro ao concluir manutenção: ' + err.message, 'error');
    } finally {
        if (btnSubmit) {
            btnSubmit.disabled = false;
            btnSubmit.innerHTML = 'CONFIRMAR CONCLUSÃO';
        }
    }
};

async function applyStatusChange(id, newStatus, motivo = null) {
    try {
        const updateData = { status: newStatus };

        if (newStatus === 'PENDENTE' || newStatus === 'AGENDADO') {
            // Limpamos o histórico de autorização antecipada se não for concluído
            updateData.autorizacao_motivo = null;
            updateData.autorizado_em = null;
        } else if (motivo) {
            // Campos dedicados salvando a autorização antecipada / justificativa manual
            updateData.autorizacao_motivo = motivo;
            updateData.autorizado_em = new Date().toISOString();
        } else {
            // Conclusão manual direta pelo usuário
            updateData.autorizacao_motivo = '[MANUAL]';
            updateData.autorizado_em = new Date().toISOString();
        }

        const { error } = await supabaseClient.from('manutencoes').update(updateData).eq('id', id);
        if (error) {
            if (error.message && (error.message.includes('check constraint') || error.code === '23514')) {
                throw new Error('A restrição (Constraint) da tabela manutencoes no Supabase não permite o status "' + newStatus + '". Atualize a restrição no Supabase.');
            }
            throw error;
        }

        let statusText = 'Pendente';
        if (newStatus === 'AGENDADO') statusText = 'Agendado';
        else if (newStatus === 'CONCLUIDO') statusText = 'Concluído';

        if (typeof window.registrarLog === 'function') {
            const mObj = (state.manutencoes || []).find(x => x.id === id);
            const vehObj = mObj ? ((state.vehicles || []).find(v => v.id === mObj.veiculo_id) || mObj.veiculos) : null;
            const placaDoc = vehObj ? vehObj.placa : '';
            const motivoTxt = motivo ? ` - Motivo: ${motivo}` : '';
            window.registrarLog('manutencao', 'STATUS', `DETALHE: Alterou status da OS [ID: ${id}] [${placaDoc}] para ${statusText.toUpperCase()}${motivoTxt}`);
        }

        showToast(`Status alterado para ${statusText}!`);
        if (document.getElementById('modalAuth')) document.getElementById('modalAuth').classList.remove('active');
        await loadInitialData();
    } catch (err) {
        showToast('Erro ao salvar status: ' + err.message, 'error');
    }
}

function renderMaintAlerts() {
    const list = document.getElementById('notiList');
    const badge = document.getElementById('notiBadge');
    if (!list || !badge) return;

    const alerts = [];
    state.manutencoes.forEach(m => {
        // Ignorar se já estiver concluído (exceto talvez por garantia no futuro)
        if (m.status === 'CONCLUIDO') return;

        const vehicle = state.vehicles.find(v => v.id === m.veiculo_id);
        const currentKm = vehicle?.km_atual || 0;
        const items = m.manutencao_itens || [];

        items.forEach(i => {
            if (i.proxima_troca_km) {
                const limit = parseFloat(i.proxima_troca_km);
                const diff = limit - currentKm;

                if (diff <= 0) {
                    alerts.push({
                        type: 'danger',
                        plate: m.veiculos?.placa || 'S/P',
                        item: i.descricao || 'Serviço',
                        acao: i.manutencao_acoes?.descricao || '',
                        currentKm,
                        limit,
                        diff: Math.abs(diff)
                    });
                } else if (diff <= 2000) {
                    alerts.push({
                        type: 'warning',
                        plate: m.veiculos?.placa || 'S/P',
                        item: i.descricao || 'Serviço',
                        acao: i.manutencao_acoes?.descricao || '',
                        currentKm,
                        limit,
                        diff
                    });
                }
            }
        });
    });

    if (alerts.length === 0) {
        badge.style.display = 'none';
        list.innerHTML = '<div class="noti-empty">Nenhum alerta pendente ✨</div>';
        return;
    }

    badge.innerText = alerts.length;
    badge.style.display = 'flex';

    alerts.sort((a, b) => (a.type === 'danger' ? -1 : 1));

    list.innerHTML = alerts.map(a => `
        <div class="noti-item" style="border-left: 4px solid ${a.type === 'danger' ? '#ef4444' : '#f59e0b'}; cursor: pointer; padding: 0.75rem; margin-bottom: 0.5rem; background: rgba(0,0,0,0.02); border-radius: 6px;" 
             onclick="filterByPlate('${a.plate}')">
            <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 5px;">
                <span style="font-weight: 800; color: #0f172a; font-size: 0.88rem;">${a.plate}</span>
                <span style="font-size: 0.65rem; font-weight: 800; text-transform: uppercase; color: ${a.type === 'danger' ? '#dc2626' : '#d97706'}; background: ${a.type === 'danger' ? '#fef2f2' : '#fffbeb'}; padding: 0.15rem 0.4rem; border-radius: 4px; border: 1px solid ${a.type === 'danger' ? '#fca5a5' : '#fde68a'};">
                    ${a.type === 'danger' ? 'Vencido' : 'Próximo'}
                </span>
            </div>
            <div style="font-size: 0.8rem; color: #334155;">
                <strong>${a.acao}</strong>: ${a.item}
            </div>
            <div style="font-size: 0.75rem; margin-top: 5px; color: #64748b;">
                ${a.type === 'danger' ? 'Excedido em:' : 'Faltam:'} <span style="color: ${a.type === 'danger' ? '#dc2626' : '#d97706'}; font-weight: 800;">
                    ${a.diff.toLocaleString('pt-BR')} km
                </span>
            </div>
        </div>
    `).join('');

    if (window.lucide) lucide.createIcons();
}

function filterByPlate(plate) {
    if (!plate || plate === '---') return;
    const targetPlate = plate.trim().toUpperCase();

    const placaSelect = document.getElementById('maintFilterPlaca');
    if (placaSelect) {
        let matchedIndex = -1;
        for (let i = 0; i < placaSelect.options.length; i++) {
            if (placaSelect.options[i].value.trim().toUpperCase() === targetPlate) {
                matchedIndex = i;
                break;
            }
        }
        if (matchedIndex !== -1) {
            placaSelect.selectedIndex = matchedIndex;
        } else {
            const searchInput = document.getElementById('maintSearch');
            if (searchInput) searchInput.value = targetPlate;
        }
    } else {
        const searchInput = document.getElementById('maintSearch');
        if (searchInput) searchInput.value = targetPlate;
    }

    state.currentPage = 1;
    renderMaintTable();

    const notiPanel = document.getElementById('notiPanel');
    if (notiPanel && notiPanel.style.display !== 'none' && typeof toggleNotiPanel === 'function') {
        toggleNotiPanel();
    }
}

window.toggleRowColors = () => {
    state.showRowColors = !state.showRowColors;
    const btn = document.getElementById('toggleColorBtn');
    if (btn) {
        btn.style.background = state.showRowColors ? 'rgba(245, 158, 11, 0.2)' : 'rgba(255, 255, 255, 0.05)';
        btn.style.borderColor = state.showRowColors ? 'var(--primary)' : 'var(--border-card)';
        btn.style.color = state.showRowColors ? 'var(--primary)' : 'white';
    }
    renderMaintTable();
    showToast(state.showRowColors ? 'Cores das linhas ativadas' : 'Cores das linhas desativadas');
};

document.addEventListener('click', (e) => {
    const panel = document.getElementById('notiPanel');
    const btn = document.getElementById('notiBtn');
    if (panel && panel.classList.contains('active') && !panel.contains(e.target) && !btn.contains(e.target)) {
        panel.classList.remove('active');
    }
});

// --- Modal & Form ---
window.openMaintModal = async (id = null) => {
    if (typeof window.showLoader === 'function') window.showLoader();
    try {
        if (id) {
            if (!canDo('manutencao_os', 'edit')) {
                alert('Você não tem permissão para editar manutenções.');
                return;
            }
        } else {
            if (!canDo('manutencao_os', 'add')) {
                alert('Você não tem permissão para registrar manutenções.');
                return;
            }
        }
        state.editingId = id;
        state.currentMaintItems = [];
        state.editingStatus = 'PENDENTE'; // Reset status
        const form = document.getElementById('maintForm');
        const title = document.getElementById('maintModalTitle');
        const btnHistMaint = document.getElementById('btnHistFromMaintModal');
        form.reset();

        if (id) {
            title.innerText = 'Editar Manutenção';
            if (btnHistMaint) btnHistMaint.style.display = 'inline-flex';
            const m = state.manutencoes.find(x => x.id === id);
            if (m) {
                const veh = state.vehicles.find(v => v.id === m.veiculo_id);
                document.getElementById('maint_veiculo').value = m.veiculo_id;
                document.getElementById('maint_veiculo_search').value = veh ? `${veh.placa} - ${veh.modelo}` : '';

                document.getElementById('maint_data').value = m.data;

                const forn = state.oficinas.find(o => o.id === m.oficina_id);
                document.getElementById('maint_oficina').value = m.oficina_id;
                document.getElementById('maint_oficina_search').value = forn ? forn.nome : '';

                document.getElementById('maint_km').value = m.km_atual;
                state.editingStatus = m.status || 'PENDENTE';
                const statusFormSel = document.getElementById('maint_form_status');
                if (statusFormSel) statusFormSel.value = m.status || 'PENDENTE';

                const { data: items } = await supabaseClient.from('manutencao_itens').select('*').eq('manutencao_id', id);
                state.currentMaintItems = (items || []).map(i => {
                    const cachedItem = (m.manutencao_itens || []).find(ci => ci.id === i.id);
                    const tagMatch = (i.descricao || cachedItem?.descricao || '').match(/\[ID:[^\]]+\]/i);
                    return {
                        ...i,
                        _original_compra_tag: tagMatch ? tagMatch[0] : null,
                        quantidade: i.quantidade !== undefined && i.quantidade !== null ? i.quantidade : (cachedItem?.quantidade || 1),
                        tipo_id: i.tipo_id || m?.tipo_id || null,
                        observacao: i.observacao || cachedItem?.observacao || '',
                        proxima_troca_km: i.proxima_troca_km != null ? i.proxima_troca_km : (cachedItem?.proxima_troca_km || null),
                        km_ajustado_manualmente: i.km_ajustado_manualmente || cachedItem?.km_ajustado_manualmente || false,
                        motivo_ajuste_km: i.motivo_ajuste_km || cachedItem?.motivo_ajuste_km || '',
                        data_ajuste_km: i.data_ajuste_km || cachedItem?.data_ajuste_km || null,
                        usuario_ajuste_km: i.usuario_ajuste_km || cachedItem?.usuario_ajuste_km || ''
                    };
                });

                const groupNota = document.getElementById('group_maint_numero_nota');
                const inputNota = document.getElementById('maint_numero_nota');
                if (groupNota && inputNota) {
                    if (m.numero_nota) {
                        inputNota.value = `#${m.numero_nota}`;
                        inputNota.dataset.compraRef = m.compra_id || m.numero_nota;
                        groupNota.style.display = 'block';
                    } else {
                        inputNota.value = '';
                        inputNota.dataset.compraRef = '';
                        groupNota.style.display = 'none';
                    }
                }
            }
        } else {
            title.innerText = 'Registrar Manutenção';
            if (btnHistMaint) btnHistMaint.style.display = 'none';
            document.getElementById('maint_veiculo_search').value = '';
            document.getElementById('maint_veiculo').value = '';
            document.getElementById('maint_oficina_search').value = '';
            document.getElementById('maint_oficina').value = '';
            document.getElementById('maint_data').value = new Date().toISOString().split('T')[0];
            const statusFormSel = document.getElementById('maint_form_status');
            if (statusFormSel) statusFormSel.value = 'PENDENTE';
            
            const groupNota = document.getElementById('group_maint_numero_nota');
            const inputNota = document.getElementById('maint_numero_nota');
            if (groupNota) groupNota.style.display = 'none';
            if (inputNota) {
                inputNota.value = '';
                inputNota.dataset.compraRef = '';
            }

            state.selectedManualOsId = null;
            await loadOpenOsForManualModal('');
            addMaintItem();
        }

        const manualOsPanel = document.getElementById('maintManualOsPanel');
        if (manualOsPanel && id) {
            manualOsPanel.style.display = 'none';
            state.selectedManualOsId = null;
        }

        renderMaintItems();
        document.getElementById('modalMaint').classList.add('active');
        setTimeout(() => {
            const input = document.getElementById('maint_veiculo_search');
            if (input) input.focus();
        }, 150);
    } finally {
        if (typeof window.hideLoader === 'function') window.hideLoader();
    }
};

window.addMaintItem = () => {
    const newId = 'temp_' + Date.now();
    state.currentMaintItems.push({
        id: newId,
        descricao: '',
        quantidade: 1,
        tipo_id: '',
        acao_id: '',
        valor_pecas: 0,
        valor_servicos: 0,
        controle_proxima_troca: 'NENHUMA',
        intervalo_km: null,
        intervalo_meses: null,
        possui_garantia: false,
        meses_garantia: null,
        origem_garantia: '',
        origem_garantia_fornecedor_id: null,
        observacao: ''
    });
    renderMaintItems();
    
    // Foca na descrição do novo item adicionado
    setTimeout(() => {
        const input = document.getElementById(`maint_desc_${newId}`);
        if (input) {
            input.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            input.focus();
        }
    }, 50);
};

window.removeMaintItem = (id) => {
    state.currentMaintItems = state.currentMaintItems.filter(item => item.id !== id);
    renderMaintItems();
};

function renderMaintItems() {
    const container = document.getElementById('maint_items_container');
    if (!container) return;

    // Salva o elemento ativo antes de renderizar para manter o foco
    const activeId = document.activeElement ? document.activeElement.id : null;
    let cursorPosition = null;

    if (document.activeElement && (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA')) {
        try {
            cursorPosition = {
                start: document.activeElement.selectionStart,
                end: document.activeElement.selectionEnd
            };
        } catch (e) {
            // Alguns tipos de input (ex: number) não suportam selectionStart
        }
    }

    container.innerHTML = state.currentMaintItems.map((item, index) => `
        <div class="item-card" style="background: rgba(255,255,255,0.02); border: 1px solid var(--border-card); border-radius: 12px; padding: 0.8rem; position: relative; animation: fadeIn 0.3s ease-out;">
            <button type="button" onclick="removeMaintItem('${item.id}')" style="position: absolute; top: 0.5rem; right: 0.5rem; background: rgba(239, 68, 68, 0.1); color: #ef4444; border: none; border-radius: 50%; width: 24px; height: 24px; cursor: pointer; display: flex; align-items: center; justify-content: center;">
                <i data-lucide="x" style="width: 14px;"></i>
            </button>
            ${item.os_item_id ? `<div style="margin-bottom:0.45rem;"><span style="display:inline-flex; align-items:center; gap:4px; font-size:0.65rem; font-weight:800; color:#047857; background:rgba(16,185,129,0.14); border:1px solid rgba(16,185,129,0.32); padding:2px 8px; border-radius:999px;">Vinculado à ${item.os_numero || 'O.S.'}</span></div>` : ''}

            <div class="form-grid" style="grid-template-columns: 2fr 100px 1.2fr 1.2fr; gap: 0.6rem;">
                <div class="form-group">
                    <label>Descrição do Item / Serviço</label>
                    <div style="position: relative;">
                        <input type="text" id="maint_desc_${item.id}" value="${item.descricao || ''}"
                            oninput="updateItemField('${item.id}', 'descricao', this.value); handleServicosSearch(this)"
                            onfocus="handleServicosSearch(this)"
                            onkeydown="handleMaintServicoKeydown(event, this)"
                            placeholder="Ex: Óleo 5W30" autocomplete="off">
                        <div class="autocomplete-results" style="position:absolute; top:100%; left:0; right:0; z-index:500; display:none;"></div>
                    </div>
                </div>
                <div class="form-group">
                    <label>Qtd.</label>
                    <input type="number" id="maint_qtd_${item.id}" value="${item.quantidade !== undefined && item.quantidade !== null ? item.quantidade : 1}" min="0.01" step="any" oninput="updateItemField('${item.id}', 'quantidade', this.value)" style="text-align: center;">
                </div>
                <div class="form-group">
                    <label>Tipo de Manutenção</label>
                    <select id="maint_tipo_${item.id}" onchange="updateItemField('${item.id}', 'tipo_id', this.value)">
                        <option value="">Selecione...</option>
                        ${state.tipos.map(t => `<option value="${t.id}" ${item.tipo_id === t.id ? 'selected' : ''}>${t.descricao}</option>`).join('')}
                    </select>
                </div>
                <div class="form-group">
                    <label>Ação</label>
                    <select id="maint_acao_${item.id}" onchange="updateItemField('${item.id}', 'acao_id', this.value)">
                        <option value="">Selecione...</option>
                        ${state.acoes.map(a => `<option value="${a.id}" ${item.acao_id === a.id ? 'selected' : ''}>${a.descricao}</option>`).join('')}
                    </select>
                </div>
            </div>

            <div class="form-group" style="margin-top: 0.55rem; margin-bottom: 0;">
                <input type="text" id="maint_obs_${item.id}" value="${String(item.observacao || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}"
                    oninput="updateItemField('${item.id}', 'observacao', this.value)"
                    placeholder="Observação do item (opcional — ex: Nº atendimento, O.S., detalhe do serviço...)"
                    style="height: 34px; font-size: 0.76rem; width: 100%;">
            </div>

            <div class="form-grid item-card-inner-grid" style="grid-template-columns: repeat(4, 1fr); margin-top: 0.6rem; gap: 0.6rem; padding: 0.6rem; border-radius: 8px;">
                <div class="form-group">
                    <label style="font-size: 0.7rem;">Controle de Troca</label>
                    <select id="maint_control_${item.id}" style="font-size: 0.75rem; height: 35px;" onchange="updateItemField('${item.id}', 'controle_proxima_troca', this.value); renderMaintItems();">
                        <option value="NENHUMA" ${item.controle_proxima_troca === 'NENHUMA' ? 'selected' : ''}>NÃO</option>
                        <option value="KM" ${item.controle_proxima_troca === 'KM' ? 'selected' : ''}>KM</option>
                        <option value="DATA" ${item.controle_proxima_troca === 'DATA' ? 'selected' : ''}>DATA</option>
                    </select>
                </div>

                ${item.controle_proxima_troca === 'KM' ? `
                    <div class="form-group">
                        <label style="font-size: 0.7rem;">Intervalo KM / Prev.</label>
                        <input type="number" id="maint_km_${item.id}" value="${item.intervalo_km || ''}" oninput="updateItemField('${item.id}', 'intervalo_km', this.value)" style="height: 35px; margin-bottom: 5px;">
                        <div style="display: flex; align-items: center; justify-content: space-between; gap: 0.4rem; margin-top: 2px;">
                            <div id="prediction_km_${item.id}" style="font-size: 0.75rem; font-weight: bold; color: var(--primary);">
                                ${calculateItemPrediction(item, 'KM')}
                            </div>
                            <button type="button" class="btn-adjust-km" onclick="openAjusteKmModal('${item.id}')" title="Ajustar Próximo KM manualmente" style="background: rgba(16, 185, 129, 0.1); border: 1px solid rgba(16, 185, 129, 0.3); color: #10b981; border-radius: 6px; padding: 2px 7px; font-size: 0.68rem; font-weight: 700; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; transition: all 0.2s;">
                                <i data-lucide="edit-3" style="width: 12px; height: 12px;"></i> Ajustar KM
                            </button>
                        </div>
                        ${item.km_ajustado_manualmente ? `
                            <div style="font-size: 0.68rem; color: #f59e0b; margin-top: 4px; display: flex; align-items: center; gap: 4px; font-weight: 600; cursor: help;" title="Ajustado em ${item.data_ajuste_km ? new Date(item.data_ajuste_km).toLocaleString('pt-BR') : ''} por ${item.usuario_ajuste_km || 'Usuário'}: ${item.motivo_ajuste_km || ''}">
                                <i data-lucide="info" style="width: 12px; height: 12px; color: #f59e0b;"></i> KM ajustado manualmente
                            </div>
                        ` : ''}
                    </div>
                ` : ''}

                ${item.controle_proxima_troca === 'DATA' ? `
                    <div class="form-group">
                        <label style="font-size: 0.7rem;">Meses / Prev.</label>
                        <input type="number" id="maint_months_${item.id}" value="${item.intervalo_meses || ''}" oninput="updateItemField('${item.id}', 'intervalo_meses', this.value)" style="height: 35px; margin-bottom: 5px;">
                        <div id="prediction_date_${item.id}" style="font-size: 0.75rem; font-weight: bold; color: var(--primary);">${calculateItemPrediction(item, 'DATA')}</div>
                    </div>
                ` : ''}

                <div class="form-group">
                    <label style="font-size: 0.7rem;">Garantia?</label>
                    <select id="maint_warranty_${item.id}" style="font-size: 0.75rem; height: 35px;" onchange="updateItemField('${item.id}', 'possui_garantia', this.value === 'true'); renderMaintItems();">
                        <option value="false" ${!item.possui_garantia ? 'selected' : ''}>NÃO</option>
                        <option value="true" ${item.possui_garantia ? 'selected' : ''}>SIM</option>
                    </select>
                </div>

                ${item.possui_garantia ? `
                    <div class="form-group">
                        <label style="font-size: 0.7rem;">Meses / Vence em</label>
                        <input type="number" id="maint_w_months_${item.id}" value="${item.meses_garantia || ''}" oninput="updateItemField('${item.id}', 'meses_garantia', this.value)" style="height: 35px; margin-bottom: 5px;">
                        <div id="prediction_warranty_${item.id}" style="font-size: 0.75rem; font-weight: bold; color: var(--accent);">${calculateItemPrediction(item, 'GARANTIA')}</div>
                    </div>
                    <div class="form-group" style="grid-column: span 2;">
                        <label style="font-size: 0.7rem;">Origem da Garantia</label>
                        <select id="maint_w_origin_${item.id}" style="font-size: 0.75rem; height: 35px;" onchange="handleWarrantyOriginChange('${item.id}', this.value); renderMaintItems();">
                            <option value="">Selecione a origem...</option>
                            <option value="ESTOQUE" ${item.origem_garantia === 'ESTOQUE' ? 'selected' : ''}>Estoque</option>
                            <option value="OFICINA" ${item.origem_garantia === 'OFICINA' ? 'selected' : ''}>Própria Oficina</option>
                            <optgroup label="Fornecedores">
                                ${state.oficinas.map(o => `<option value="${o.id}" ${item.origem_garantia_fornecedor_id === o.id ? 'selected' : ''}>${o.nome}</option>`).join('')}
                            </optgroup>
                        </select>
                    </div>
                ` : ''}
            </div>
        </div>
    `).join('');

    if (window.lucide) lucide.createIcons();

    // Restaura o foco do cursor no elemento que estava ativo
    if (activeId) {
        const activeEl = document.getElementById(activeId);
        if (activeEl) {
            activeEl.focus();
            if (cursorPosition && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA')) {
                try {
                    activeEl.setSelectionRange(cursorPosition.start, cursorPosition.end);
                } catch (e) {}
            }
        }
    }
}

function calculateItemPrediction(item, type) {
    const kmInput = document.getElementById('maint_km');
    const currentKm = kmInput ? parseFloat(kmInput.value) || 0 : 0;
    const dateInput = document.getElementById('maint_data')?.value;
    if (!dateInput && type !== 'KM') return '---';
    const currentDate = dateInput ? new Date(dateInput + 'T12:00:00') : new Date();

    if (type === 'KM') {
        if (item.km_ajustado_manualmente && item.proxima_troca_km) {
            return parseFloat(item.proxima_troca_km).toLocaleString('pt-BR') + ' KM';
        }
        const interval = parseFloat(item.intervalo_km) || 0;
        return interval > 0 ? (currentKm + interval).toLocaleString('pt-BR') + ' KM' : '---';
    }

    if (type === 'DATA' || type === 'GARANTIA') {
        const months = parseInt(type === 'DATA' ? item.intervalo_meses : item.meses_garantia) || 0;
        if (months <= 0) return '---';
        const d = new Date(currentDate);
        d.setMonth(d.getMonth() + months);
        return d.toLocaleDateString('pt-BR');
    }
    return '---';
}

window.updateItemField = (id, field, value) => {
    const item = state.currentMaintItems.find(i => i.id === id);
    if (item) {
        item[field] = value;

        if (field === 'controle_proxima_troca') {
            if (value === 'NENHUMA') {
                item.intervalo_km = null;
                item.proxima_troca_km = null;
                item.intervalo_meses = null;
                item.proxima_troca_data = null;
                item.km_ajustado_manualmente = false;
                item.motivo_ajuste_km = null;
                item.data_ajuste_km = null;
                item.usuario_ajuste_km = null;
            } else if (value === 'KM') {
                item.intervalo_meses = null;
                item.proxima_troca_data = null;
            } else if (value === 'DATA') {
                item.intervalo_km = null;
                item.proxima_troca_km = null;
                item.km_ajustado_manualmente = false;
                item.motivo_ajuste_km = null;
                item.data_ajuste_km = null;
                item.usuario_ajuste_km = null;
            }
        }

        // Atualiza a previsão dinamicamente sem forçar re-render total do DOM (evita travar o tab)
        if (field === 'intervalo_km') {
            if (!item.km_ajustado_manualmente) {
                const el = document.getElementById(`prediction_km_${id}`);
                if (el) el.innerText = calculateItemPrediction(item, 'KM');
            }
        } else if (field === 'intervalo_meses') {
            const el = document.getElementById(`prediction_date_${id}`);
            if (el) el.innerText = calculateItemPrediction(item, 'DATA');
        } else if (field === 'meses_garantia') {
            const el = document.getElementById(`prediction_warranty_${id}`);
            if (el) el.innerText = calculateItemPrediction(item, 'GARANTIA');
        }
    }
};

window.handleWarrantyOriginChange = (id, value) => {
    const item = state.currentMaintItems.find(i => i.id === id);
    if (!item) return;

    if (value === 'ESTOQUE' || value === 'OFICINA' || value === '') {
        item.origem_garantia = value;
        item.origem_garantia_fornecedor_id = null;
    } else {
        item.origem_garantia = 'FORNECEDOR';
        item.origem_garantia_fornecedor_id = value;
    }
};

window.openAjusteKmModal = (itemId) => {
    const item = state.currentMaintItems.find(i => i.id === itemId);
    if (!item) return;

    const kmInput = document.getElementById('maint_km');
    const osKm = kmInput ? parseFloat(kmInput.value) || 0 : 0;
    const interval = parseFloat(item.intervalo_km) || 0;
    const currentTargetKm = item.proxima_troca_km ? parseFloat(item.proxima_troca_km) : (interval > 0 ? (osKm + interval) : 0);

    const vehSearch = document.getElementById('maint_veiculo_search')?.value || 'Não informado';
    
    document.getElementById('ajuste_item_id').value = itemId;
    document.getElementById('ajuste_novo_km').value = currentTargetKm || '';
    document.getElementById('ajuste_motivo').value = item.motivo_ajuste_km || '';

    const infoBox = document.getElementById('ajusteKmInfoBox');
    if (infoBox) {
        infoBox.innerHTML = `
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 0.5rem; margin-bottom: 0.5rem;">
                <div><span style="color: var(--text-muted); font-size: 0.75rem;">Veículo:</span> <strong style="color: var(--text-main); font-size: 0.8rem;">${vehSearch}</strong></div>
                <div><span style="color: var(--text-muted); font-size: 0.75rem;">KM da Manutenção:</span> <strong style="color: var(--text-main); font-size: 0.8rem;">${osKm.toLocaleString('pt-BR')} KM</strong></div>
            </div>
            <div style="margin-bottom: 0.5rem;">
                <span style="color: var(--text-muted); font-size: 0.75rem;">Item / Serviço:</span> <strong style="color: var(--primary); font-size: 0.82rem;">${item.descricao || 'Item sem descrição'}</strong>
            </div>
            <div style="display: flex; gap: 1.5rem; align-items: center; background: rgba(0,0,0,0.15); padding: 0.45rem 0.7rem; border-radius: 6px;">
                <div><span style="color: var(--text-muted); font-size: 0.72rem;">Intervalo Padrão:</span> <strong>${interval.toLocaleString('pt-BR')} KM</strong></div>
                <div><span style="color: var(--text-muted); font-size: 0.72rem;">Próximo KM Atual:</span> <strong style="color: #10b981;">${currentTargetKm ? currentTargetKm.toLocaleString('pt-BR') + ' KM' : '---'}</strong></div>
            </div>
        `;
    }

    const modal = document.getElementById('modalAjusteKm');
    if (modal) {
        modal.classList.add('active');
        if (window.lucide) lucide.createIcons();
        setTimeout(() => {
            const inputNovo = document.getElementById('ajuste_novo_km');
            if (inputNovo) inputNovo.focus();
        }, 100);
    }
};

window.closeAjusteKmModal = () => {
    const modal = document.getElementById('modalAjusteKm');
    if (modal) modal.classList.remove('active');
};

window.confirmarAjusteKm = async (e) => {
    if (e) e.preventDefault();
    const itemId = document.getElementById('ajuste_item_id').value;
    const novoKm = parseFloat(document.getElementById('ajuste_novo_km').value);
    const motivo = document.getElementById('ajuste_motivo').value.trim();

    if (!novoKm || isNaN(novoKm) || novoKm <= 0) {
        alert('Por favor, informe um valor de KM válido maior que zero.');
        return;
    }

    if (!motivo) {
        alert('É obrigatório informar o motivo da alteração do próximo KM.');
        document.getElementById('ajuste_motivo').focus();
        return;
    }

    const item = state.currentMaintItems.find(i => i.id === itemId);
    if (!item) return;

    item.proxima_troca_km = novoKm;
    item.km_ajustado_manualmente = true;
    item.motivo_ajuste_km = motivo;
    item.data_ajuste_km = new Date().toISOString();
    item.usuario_ajuste_km = (window.currentUserAccess?.nome_completo || window.currentUserAccess?.nome || localStorage.getItem('user_email') || 'USUÁRIO').toUpperCase();

    // Se o item já existe no banco de dados (não é temporário recém-adicionado no modal), persiste o ajuste imediatamente
    if (itemId && !itemId.startsWith('temp_')) {
        try {
            const updatePayload = {
                proxima_troca_km: novoKm,
                km_ajustado_manualmente: true,
                motivo_ajuste_km: motivo,
                data_ajuste_km: item.data_ajuste_km,
                usuario_ajuste_km: item.usuario_ajuste_km
            };
            const { error: itemUpdErr } = await supabaseClient.from('manutencao_itens').update(updatePayload).eq('id', itemId);
            if (itemUpdErr) {
                console.warn('[Ajuste KM] Erro ao persistir em manutencao_itens, tentando payload simplificado:', itemUpdErr);
                await supabaseClient.from('manutencao_itens').update({ proxima_troca_km: novoKm }).eq('id', itemId);
            }

            const headerId = item.manutencao_id || state.editingId;
            if (headerId) {
                await supabaseClient.from('manutencoes').update({ proxima_troca_km: novoKm }).eq('id', headerId);
            }

            // Atualiza também no cache local de state.manutencoes para a tabela refletir imediatamente
            state.manutencoes.forEach(m => {
                if (m.id === headerId || (m.manutencao_itens || []).some(it => it.id === itemId)) {
                    m.proxima_troca_km = novoKm;
                    (m.manutencao_itens || []).forEach(it => {
                        if (it.id === itemId) {
                            it.proxima_troca_km = novoKm;
                            it.km_ajustado_manualmente = true;
                            it.motivo_ajuste_km = motivo;
                            it.data_ajuste_km = item.data_ajuste_km;
                            it.usuario_ajuste_km = item.usuario_ajuste_km;
                        }
                    });
                }
            });

            const currentVehId = document.getElementById('maint_veiculo')?.value;
            const mHeader = (state.manutencoes || []).find(m => m.id === headerId || (m.manutencao_itens || []).some(it => it.id === itemId)) || {};
            const realVehId = currentVehId || mHeader.veiculo_id;
            const vehObj = (state.vehicles || []).find(v => v.id === realVehId) || mHeader.veiculos;
            const placaStr = vehObj?.placa ? `${vehObj.placa}${vehObj.modelo ? ' - ' + vehObj.modelo : ''}` : (mHeader.placa || 'Veículo');
            const targetMaintId = headerId || mHeader.id || '';

            if (typeof window.registrarLog === 'function') {
                window.registrarLog('manutencao', 'ALTERAÇÃO', `DETALHE: Ajustou manualmente o Próximo KM da manutenção [ID: ${targetMaintId}] [${placaStr}] - Item: ${item.descricao} - Novo Próximo KM: ${novoKm.toLocaleString('pt-BR')} KM - Motivo: ${motivo}`);
            }

            renderMaintTable();
        } catch (dbErr) {
            console.error('Erro ao gravar ajuste de KM no banco:', dbErr);
        }
    }

    closeAjusteKmModal();
    renderMaintItems();
    if (typeof showToast === 'function') {
        showToast(`Próximo KM atualizado para ${novoKm.toLocaleString('pt-BR')} KM!`);
    }
};

const MAINT_TAB_PERM_MAP = {
    maint: 'manutencao_os',
    os: 'manutencao_emissao_os',
    planos: 'manutencao_planos',
    pneus: 'manutencao_pneus',
    setup: 'manutencao_cadastros'
};

window.switchMainTab = (tab) => {
    const requiredMod = MAINT_TAB_PERM_MAP[tab];
    if (requiredMod && window.currentUserRole && !hasMaintPerm(requiredMod, 'view')) {
        showToast('Você não tem permissão para acessar esta aba.', 'error');
        return;
    }

    // Remove active da aba e esconde todas as seções principais
    document.querySelectorAll('.tab-item').forEach(btn => btn.classList.remove('active'));
    
    const sections = ['maintSection', 'planosSection', 'osSection', 'pneusSection', 'dashboardSection', 'setupSection'];
    sections.forEach(id => {
        const el = document.getElementById(id);
        if (el) el.classList.remove('active');
    });

    const btn = document.querySelector(`[onclick="switchMainTab('${tab}')"]`);
    if (btn) btn.classList.add('active');

    if (tab === 'maint') {
        document.getElementById('maintSection').classList.add('active');
        document.getElementById('statsRow').style.display = 'flex';
    } else if (tab === 'planos') {
        document.getElementById('planosSection')?.classList.add('active');
        document.getElementById('statsRow').style.display = 'none';
        if (typeof window.renderPlanosView === 'function') window.renderPlanosView();
    } else if (tab === 'os') {
        document.getElementById('osSection')?.classList.add('active');
        document.getElementById('statsRow').style.display = 'none';
        if (typeof window.renderOSView === 'function') window.renderOSView();
    } else if (tab === 'pneus') {
        document.getElementById('pneusSection')?.classList.add('active');
        document.getElementById('statsRow').style.display = 'none';
        if (typeof window.renderPneusView === 'function') window.renderPneusView();
    } else if (tab === 'dashboard') {
        document.getElementById('dashboardSection').classList.add('active');
        document.getElementById('statsRow').style.display = 'flex';
        initDashboard();
    } else if (tab === 'setup') {
        document.getElementById('setupSection').classList.add('active');
        document.getElementById('statsRow').style.display = 'none';
        switchSetupTab('acoes');
    }
};

window.addEventListener('auth:ready', () => {
    if (!hasMaintPerm('manutencao_os', 'view')) {
        const firstAllowed = ['os', 'planos', 'pneus', 'setup'].find(t => hasMaintPerm(MAINT_TAB_PERM_MAP[t], 'view'));
        if (firstAllowed) {
            window.switchMainTab(firstAllowed);
        }
    }
    if (typeof window.renderMaintTable === 'function') {
        window.renderMaintTable();
    }
});

window.switchSetupTab = (tab) => {
    state.currentSetupTab = tab;
    document.querySelectorAll('#setupSection .tab-item').forEach(btn => btn.classList.remove('active'));
    document.querySelectorAll('.setup-content').forEach(v => v.classList.remove('active'));

    const btn = document.querySelector(`[onclick="switchSetupTab('${tab}')"]`);
    if (btn) btn.classList.add('active');

    // Limpa busca de serviços ao sair da aba
    if (tab !== 'servicos') {
        const searchInput = document.getElementById('servicos_search');
        if (searchInput) searchInput.value = '';
    }

    document.getElementById(`setup_${tab}`).classList.add('active');
    renderSetupTables();
};

function normalizeMaintCompareText(str) {
    return String(str || '')
        .replace(/\[ID:[^\]]+\]\s*/gi, '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toUpperCase();
}

function findDuplicateManualMaintItems(veiculoId, dateStr, kmVal, items, excludeId = null) {
    if (!veiculoId || !dateStr || !Array.isArray(items) || items.length === 0) return [];
    const targetDate = String(dateStr).trim().slice(0, 10);
    const targetKm = parseFloat(kmVal) || 0;
    const sameContextRows = (state.manutencoes || []).filter(m => {
        if (!m) return false;
        if (excludeId && String(m.id) === String(excludeId)) return false;
        if (String(m.veiculo_id) !== String(veiculoId)) return false;
        const mDate = String(m.data || '').trim().slice(0, 10);
        if (mDate !== targetDate) return false;
        const mKm = parseFloat(m.km_atual) || 0;
        return Math.abs(mKm - targetKm) < 0.01;
    });
    if (sameContextRows.length === 0) return [];

    const duplicates = [];
    const seenKeys = new Set();
    items.forEach(it => {
        const rawDesc = String(it?.descricao || '').trim();
        const normDesc = normalizeMaintCompareText(rawDesc);
        if (!normDesc) return;
        const itSrvId = it?.servico_id ? String(it.servico_id) : '';

        const hasMatch = sameContextRows.some(m =>
            (m.manutencao_itens || []).some(mi => {
                if (itSrvId && mi?.servico_id && String(mi.servico_id) === itSrvId) return true;
                return normalizeMaintCompareText(mi?.descricao || '') === normDesc;
            })
        );
        if (hasMatch && !seenKeys.has(normDesc)) {
            seenKeys.add(normDesc);
            duplicates.push(rawDesc);
        }
    });
    return duplicates;
}

function setupFormListeners() {
    const maintForm = document.getElementById('maintForm');
    if (maintForm) {
        maintForm.onsubmit = async (e) => {
            e.preventDefault();
            if (maintForm.dataset.isSaving === '1') return;
            const isEditing = !!state.editingId;
            if (isEditing) {
                if (!canDo('manutencao_os', 'edit')) {
                    alert('Você não tem permissão para editar manutenções.');
                    return;
                }
            } else {
                if (!canDo('manutencao_os', 'add')) {
                    alert('Você não tem permissão para registrar manutenções.');
                    return;
                }
            }
            const currentKm = parseFloat(document.getElementById('maint_km').value) || 0;
            const currentDate = document.getElementById('maint_data').value;

            // Sincronizar descrições e observações digitadas dos itens antes da validação
            state.currentMaintItems.forEach(item => {
                const descEl = document.getElementById(`maint_desc_${item.id}`);
                if (descEl) item.descricao = descEl.value;
                const obsEl = document.getElementById(`maint_obs_${item.id}`);
                if (obsEl) item.observacao = obsEl.value;
            });

            // Auto-resolver e validar Veículo (impede salvar OS órfã com veiculo_id = null)
            const veicHiddenEl = document.getElementById('maint_veiculo');
            const veicSearchEl = document.getElementById('maint_veiculo_search');
            let resolvedVeicId = veicHiddenEl?.value || '';
            if (!resolvedVeicId && veicSearchEl?.value) {
                resolvedVeicId = resolveMaintVehicleIdFromText(veicSearchEl.value) || '';
                if (resolvedVeicId && veicHiddenEl) veicHiddenEl.value = resolvedVeicId;
            }
            if (!resolvedVeicId) {
                showToast('Selecione um veículo válido da lista.', 'error');
                if (veicSearchEl) veicSearchEl.focus();
                return;
            }

            // Auto-resolver e validar Oficina / Fornecedor
            const ofHiddenEl = document.getElementById('maint_oficina');
            const ofSearchEl = document.getElementById('maint_oficina_search');
            let resolvedOficinaId = ofHiddenEl?.value || '';
            if (!resolvedOficinaId && ofSearchEl?.value) {
                resolvedOficinaId = resolveMaintOficinaIdFromText(ofSearchEl.value) || '';
                if (resolvedOficinaId && ofHiddenEl) ofHiddenEl.value = resolvedOficinaId;
            }
            if (!resolvedOficinaId) {
                showToast('Selecione uma oficina/fornecedor válido da lista.', 'error');
                if (ofSearchEl) ofSearchEl.focus();
                return;
            }

            if (!state.currentMaintItems || state.currentMaintItems.length === 0 || !state.currentMaintItems.some(i => String(i.descricao || '').trim() !== '')) {
                showToast('Informe a descrição de pelo menos um item/serviço.', 'error');
                return;
            }

            const header = {
                veiculo_id: resolvedVeicId,
                data: currentDate,
                oficina_id: resolvedOficinaId,
                km_atual: currentKm,
                status: document.getElementById('maint_form_status')?.value || state.editingStatus || 'PENDENTE'
            };

            if (!state.editingId) {
                const dupDescs = findDuplicateManualMaintItems(
                    header.veiculo_id,
                    header.data,
                    header.km_atual,
                    state.currentMaintItems,
                    null
                );
                if (dupDescs.length > 0) {
                    const vehObj = (state.vehicles || []).find(v => String(v.id) === String(header.veiculo_id));
                    const placaLabel = vehObj ? vehObj.placa : 'este veículo';
                    const dParts = String(header.data || '').slice(0, 10).split('-');
                    const dataBr = dParts.length === 3 ? `${dParts[2]}/${dParts[1]}/${dParts[0]}` : header.data;
                    const listaServicos = dupDescs.map(d => `• ${d}`).join('\n');
                    const confirmDup = confirm(
                        `Possível registro duplicado!\n\nJá existe manutenção lançada para ${placaLabel} em ${dataBr} com KM ${currentKm.toLocaleString('pt-BR')}:\n\n${listaServicos}\n\nDeseja realmente lançar novamente?`
                    );
                    if (!confirmDup) return;
                }
            }

            maintForm.dataset.isSaving = '1';
            const submitBtn = maintForm.querySelector('button[type="submit"]');
            const origSubmitHtml = submitBtn ? submitBtn.innerHTML : '';
            if (submitBtn) {
                submitBtn.disabled = true;
                submitBtn.style.opacity = '0.65';
                submitBtn.style.pointerEvents = 'none';
                submitBtn.innerHTML = 'SALVANDO...';
            }

            try {
                const newlyCreatedHeaderIds = [];
                if (state.editingId) {
                    const firstItem = state.currentMaintItems[0];
                    const headerUpdatePayload = {
                        ...header,
                        tipo_id: firstItem?.tipo_id && firstItem.tipo_id !== '' ? firstItem.tipo_id : null
                    };

                    const { data: savedHeader, error: hError } = await supabaseClient.from('manutencoes').update(headerUpdatePayload).eq('id', state.editingId).select().single();
                    if (hError) throw hError;

                    // Exclui itens antigos para reinserção consistente
                    const { error: delErr } = await supabaseClient.from('manutencao_itens').delete().eq('manutencao_id', state.editingId);
                    if (delErr) console.warn('[Manutenção] Aviso ao limpar itens anteriores:', delErr);

                    for (let idx = 0; idx < state.currentMaintItems.length; idx++) {
                        const item = state.currentMaintItems[idx];
                        let targetHeaderId = savedHeader.id;

                        if (idx > 0) {
                            const { data: newH, error: newHErr } = await supabaseClient.from('manutencoes').insert([{
                                ...header,
                                tipo_id: item.tipo_id && item.tipo_id !== '' ? item.tipo_id : null,
                                empresa_id: window.currentEmpresaId || null
                            }]).select().single();
                            if (newHErr) throw newHErr;
                            if (newH) {
                                targetHeaderId = newH.id;
                                newlyCreatedHeaderIds.push(newH.id);
                            }
                        }

                        let proxima_troca_km = null;
                        let proxima_troca_data = null;
                        let vencimento_garantia = null;

                        if (item.controle_proxima_troca === 'KM') {
                            if (item.km_ajustado_manualmente && item.proxima_troca_km) {
                                proxima_troca_km = parseFloat(item.proxima_troca_km);
                            } else {
                                const interval = parseFloat(item.intervalo_km) || 0;
                                if (interval > 0) proxima_troca_km = currentKm + interval;
                            }
                        } else if (item.controle_proxima_troca === 'DATA') {
                            const months = parseInt(item.intervalo_meses) || 0;
                            if (months > 0) {
                                const d = new Date(currentDate + 'T12:00:00');
                                d.setMonth(d.getMonth() + months);
                                proxima_troca_data = d.toISOString().split('T')[0];
                            }
                        }

                        if (item.possui_garantia) {
                            const months = parseInt(item.meses_garantia) || 0;
                            if (months > 0) {
                                const d = new Date(currentDate + 'T12:00:00');
                                d.setMonth(d.getMonth() + months);
                                vencimento_garantia = d.toISOString().split('T')[0];
                            }
                        }

                        // Preserva a tag [ID:NC-xxxxxx] de compras original se ela existia no item
                        let finalDescricao = item.descricao || '';
                        const originalTagMatch = (item._original_compra_tag || '').match(/\[ID:[^\]]+\]/i);
                        if (originalTagMatch && !finalDescricao.match(/\[ID:[^\]]+\]/i)) {
                            finalDescricao = `${originalTagMatch[0]} ${finalDescricao}`.trim();
                        }

                        // OBS: A tabela manutencao_itens no Supabase NÃO possui as colunas 'quantidade' e 'tipo_id'
                        // Busca servico_id se ainda não estiver preenchido pelo autocomplete
                        let matchedServicoId = item.servico_id || null;
                        if (!matchedServicoId && finalDescricao && (state.servicos || []).length > 0) {
                            const cleanD = finalDescricao.replace(/\[ID:[^\]]+\]\s*/i, '').trim().toUpperCase();
                            const foundS = state.servicos.find(s => s.descricao.trim().toUpperCase() === cleanD);
                            if (foundS) matchedServicoId = foundS.id;
                        }

                        const itemPayload = {
                            manutencao_id: targetHeaderId,
                            servico_id: matchedServicoId,
                            descricao: finalDescricao,
                            acao_id: item.acao_id && item.acao_id !== '' ? item.acao_id : null,
                            valor_pecas: parseFloat(item.valor_pecas) || 0,
                            valor_servicos: parseFloat(item.valor_servicos) || 0,
                            controle_proxima_troca: item.controle_proxima_troca || 'NENHUMA',
                            intervalo_km: item.controle_proxima_troca === 'KM' ? (parseFloat(item.intervalo_km) || null) : null,
                            intervalo_meses: item.controle_proxima_troca === 'DATA' ? (parseInt(item.intervalo_meses) || null) : null,
                            proxima_troca_km,
                            proxima_troca_data,
                            possui_garantia: !!item.possui_garantia,
                            meses_garantia: item.possui_garantia ? (parseInt(item.meses_garantia) || null) : null,
                            vencimento_garantia: item.possui_garantia ? vencimento_garantia : null,
                            origem_garantia: item.possui_garantia ? (item.origem_garantia || null) : null,
                            origem_garantia_fornecedor_id: item.possui_garantia ? (item.origem_garantia_fornecedor_id || null) : null,
                            km_ajustado_manualmente: item.controle_proxima_troca === 'KM' ? (item.km_ajustado_manualmente || false) : false,
                            motivo_ajuste_km: item.controle_proxima_troca === 'KM' ? (item.motivo_ajuste_km || null) : null,
                            data_ajuste_km: item.controle_proxima_troca === 'KM' ? (item.data_ajuste_km || null) : null,
                            usuario_ajuste_km: item.controle_proxima_troca === 'KM' ? (item.usuario_ajuste_km || null) : null,
                            observacao: String(item.observacao || '').trim() || null
                        };

                        let { error: iError } = await supabaseClient.from('manutencao_itens').insert([itemPayload]);
                        if (iError && (String(iError.code || '').toUpperCase() === '42703' || String(iError.code || '').toUpperCase() === 'PGRST204') && String(iError.message || '').toLowerCase().includes('observacao')) {
                            console.warn('[Manutenção] Coluna manutencao_itens.observacao ainda não existe. Execute sql/68_observacao_itens_compra_manutencao.sql.');
                            const { observacao, ...fallbackPayload } = itemPayload;
                            const retryRes = await supabaseClient.from('manutencao_itens').insert([fallbackPayload]);
                            iError = retryRes.error;
                        }
                        if (iError) {
                            console.error('[Manutenção] Erro ao inserir item:', iError, itemPayload);
                            throw iError;
                        }

                        // Atualiza proxima_troca_km no cabeçalho (inclusive limpando com null quando NENHUMA)
                        await supabaseClient.from('manutencoes').update({
                            proxima_troca_km: proxima_troca_km || null,
                            controle_proxima_troca: item.controle_proxima_troca || 'NENHUMA'
                        }).eq('id', targetHeaderId);

                        if (item.km_ajustado_manualmente && item.motivo_ajuste_km) {
                            const vehObj = state.vehicles.find(v => v.id === header.veiculo_id);
                            const placaStr = vehObj ? `${vehObj.placa} - ${vehObj.modelo}` : 'Veículo';
                            if (typeof window.registrarLog === 'function') {
                                window.registrarLog('manutencao', 'ALTERAÇÃO', `DETALHE: Ajustou manualmente o Próximo KM da manutenção [${placaStr}] - Item: ${item.descricao} - Novo Próximo KM: ${(proxima_troca_km || 0).toLocaleString('pt-BR')} KM - Motivo: ${item.motivo_ajuste_km}`);
                            }
                        }
                    }

                    if (typeof window.registrarLog === 'function') {
                        const vehObj = state.vehicles.find(v => v.id === header.veiculo_id);
                        const placaStr = vehObj ? `${vehObj.placa} - ${vehObj.modelo}` : 'Veículo';
                        const itensStr = state.currentMaintItems.map(i => i.descricao).filter(Boolean).join(', ');
                        window.registrarLog('manutencao', 'ALTERAÇÃO', `DETALHE: Editou OS [ID: ${state.editingId}] [${placaStr}] - KM: ${currentKm.toLocaleString('pt-BR')} - Data: ${currentDate} - Itens: ${itensStr || 'Nenhum'}`);
                    }
                } else {
                    const linkedOsManualUpdates = [];
                    for (const item of state.currentMaintItems) {
                        const hPayload = {
                            ...header,
                            tipo_id: item.tipo_id && item.tipo_id !== '' ? item.tipo_id : null,
                            empresa_id: window.currentEmpresaId || null
                        };
                        const { data: newH, error: hErr } = await supabaseClient.from('manutencoes').insert([hPayload]).select().single();
                        if (hErr) throw hErr;
                        newlyCreatedHeaderIds.push(newH.id);
                        if (item.os_item_id && state.selectedManualOsId) {
                            linkedOsManualUpdates.push({
                                osItemId: item.os_item_id,
                                manutencaoId: newH.id,
                                origemId: item.manutencao_origem_id || null
                            });
                        }

                        let proxima_troca_km = null;
                        let proxima_troca_data = null;
                        let vencimento_garantia = null;

                        if (item.controle_proxima_troca === 'KM') {
                            if (item.km_ajustado_manualmente && item.proxima_troca_km) {
                                proxima_troca_km = parseFloat(item.proxima_troca_km);
                            } else {
                                const interval = parseFloat(item.intervalo_km) || 0;
                                if (interval > 0) proxima_troca_km = currentKm + interval;
                            }
                        } else if (item.controle_proxima_troca === 'DATA') {
                            const months = parseInt(item.intervalo_meses) || 0;
                            if (months > 0) {
                                const d = new Date(currentDate + 'T12:00:00');
                                d.setMonth(d.getMonth() + months);
                                proxima_troca_data = d.toISOString().split('T')[0];
                            }
                        }

                        if (item.possui_garantia) {
                            const months = parseInt(item.meses_garantia) || 0;
                            if (months > 0) {
                                const d = new Date(currentDate + 'T12:00:00');
                                d.setMonth(d.getMonth() + months);
                                vencimento_garantia = d.toISOString().split('T')[0];
                            }
                        }

                        let matchedServicoId = item.servico_id || null;
                        if (!matchedServicoId && item.descricao && (state.servicos || []).length > 0) {
                            const cleanD = item.descricao.replace(/\[ID:[^\]]+\]\s*/i, '').trim().toUpperCase();
                            const foundS = state.servicos.find(s => s.descricao.trim().toUpperCase() === cleanD);
                            if (foundS) matchedServicoId = foundS.id;
                        }

                        const itemPayload = {
                            manutencao_id: newH.id,
                            servico_id: matchedServicoId,
                            descricao: item.descricao,
                            acao_id: item.acao_id && item.acao_id !== '' ? item.acao_id : null,
                            valor_pecas: parseFloat(item.valor_pecas) || 0,
                            valor_servicos: parseFloat(item.valor_servicos) || 0,
                            controle_proxima_troca: item.controle_proxima_troca || 'NENHUMA',
                            intervalo_km: item.controle_proxima_troca === 'KM' ? (parseFloat(item.intervalo_km) || null) : null,
                            intervalo_meses: item.controle_proxima_troca === 'DATA' ? (parseInt(item.intervalo_meses) || null) : null,
                            proxima_troca_km,
                            proxima_troca_data,
                            possui_garantia: !!item.possui_garantia,
                            meses_garantia: item.possui_garantia ? (parseInt(item.meses_garantia) || null) : null,
                            vencimento_garantia: item.possui_garantia ? vencimento_garantia : null,
                            origem_garantia: item.possui_garantia ? (item.origem_garantia || null) : null,
                            origem_garantia_fornecedor_id: item.possui_garantia ? (item.origem_garantia_fornecedor_id || null) : null,
                            km_ajustado_manualmente: item.controle_proxima_troca === 'KM' ? (item.km_ajustado_manualmente || false) : false,
                            motivo_ajuste_km: item.controle_proxima_troca === 'KM' ? (item.motivo_ajuste_km || null) : null,
                            data_ajuste_km: item.controle_proxima_troca === 'KM' ? (item.data_ajuste_km || null) : null,
                            usuario_ajuste_km: item.controle_proxima_troca === 'KM' ? (item.usuario_ajuste_km || null) : null,
                            observacao: String(item.observacao || '').trim() || null
                        };

                        let { error: iError } = await supabaseClient.from('manutencao_itens').insert([itemPayload]);
                        if (iError && (String(iError.code || '').toUpperCase() === '42703' || String(iError.code || '').toUpperCase() === 'PGRST204') && String(iError.message || '').toLowerCase().includes('observacao')) {
                            console.warn('[Manutenção] Coluna manutencao_itens.observacao ainda não existe. Execute sql/68_observacao_itens_compra_manutencao.sql.');
                            const { observacao, ...fallbackPayload } = itemPayload;
                            const retryRes = await supabaseClient.from('manutencao_itens').insert([fallbackPayload]);
                            iError = retryRes.error;
                        }
                        if (iError) {
                            console.error('[Manutenção] Erro ao inserir item:', iError, itemPayload);
                            throw iError;
                        }

                        // Atualiza proxima_troca_km no cabeçalho
                        await supabaseClient.from('manutencoes').update({
                            proxima_troca_km: proxima_troca_km || null,
                            controle_proxima_troca: item.controle_proxima_troca || 'NENHUMA'
                        }).eq('id', newH.id);

                        if (item.km_ajustado_manualmente && item.motivo_ajuste_km) {
                            const vehObj = state.vehicles.find(v => v.id === header.veiculo_id);
                            const placaStr = vehObj ? `${vehObj.placa} - ${vehObj.modelo}` : 'Veículo';
                            if (typeof window.registrarLog === 'function') {
                                window.registrarLog('manutencao', 'INCLUSÃO', `DETALHE: Registrou com ajuste manual de Próximo KM na manutenção [${placaStr}] - Item: ${item.descricao} - Próximo KM: ${(proxima_troca_km || 0).toLocaleString('pt-BR')} KM - Motivo: ${item.motivo_ajuste_km}`);
                            }
                        }
                    }

                    if (typeof window.registrarLog === 'function') {
                        const vehObj = state.vehicles.find(v => v.id === header.veiculo_id);
                        const placaStr = vehObj ? `${vehObj.placa} - ${vehObj.modelo}` : 'Veículo';
                        const itensStr = state.currentMaintItems.map(i => i.descricao).filter(Boolean).join(', ');
                        newlyCreatedHeaderIds.forEach(newId => {
                            window.registrarLog('manutencao', 'INCLUSÃO', `DETALHE: Registrou OS [ID: ${newId}] [${placaStr}] - KM: ${currentKm.toLocaleString('pt-BR')} - Data: ${currentDate} - Itens: ${itensStr || 'Nenhum'}`);
                        });
                    }

                    // Baixa parcial / total na O.S. vinculada ao registro manual
                    if (state.selectedManualOsId && linkedOsManualUpdates.length > 0) {
                        try {
                            const nowIsoOs = new Date().toISOString();
                            const userOs = (window.currentUserDisplayName || window.currentUserEmail || window.currentUserName || 'Sistema');
                            const osRef = (state.openOsForManual || []).find(o => String(o.id) === String(state.selectedManualOsId));
                            let partialFallback = false;

                            for (const upd of linkedOsManualUpdates) {
                                const { error: itUpdErr } = await supabaseClient
                                    .from('manutencao_os_itens')
                                    .update({
                                        status: 'CONCLUIDO',
                                        manutencao_id: upd.manutencaoId,
                                        concluido_em: nowIsoOs,
                                        concluido_por: userOs
                                    })
                                    .eq('id', upd.osItemId);
                                if (itUpdErr) {
                                    const em = String(itUpdErr.message || '').toLowerCase();
                                    if (String(itUpdErr.code || '') === '42703' || em.includes('column')) {
                                        partialFallback = true;
                                        break;
                                    }
                                    console.warn('[Manutenção -> O.S.] Aviso ao concluir item da O.S.:', itUpdErr);
                                }
                            }

                            const origemIds = Array.from(new Set(linkedOsManualUpdates.map(u => u.origemId).filter(Boolean).map(String)));
                            if (origemIds.length > 0) {
                                await supabaseClient.from('manutencoes')
                                    .update({
                                        status: 'CONCLUIDO',
                                        autorizacao_motivo: `Concluído pelo registro manual vinculado à ${osRef?.numero_os || 'O.S.'}`,
                                        autorizado_em: nowIsoOs
                                    })
                                    .in('id', origemIds)
                                    .eq('status', 'AGENDADO');
                            }

                            if (partialFallback) {
                                await supabaseClient.from('manutencao_ordens_servico')
                                    .update({ status: 'CONCLUIDA', updated_at: nowIsoOs })
                                    .eq('id', state.selectedManualOsId);
                            } else {
                                const { data: osHead } = await supabaseClient.from('manutencao_ordens_servico')
                                    .select('status').eq('id', state.selectedManualOsId).maybeSingle();
                                const { data: remItems } = await supabaseClient.from('manutencao_os_itens')
                                    .select('status').eq('os_id', state.selectedManualOsId);
                                const nextSt = computeMaintOsStatusFromItems(remItems || [], osHead?.status || 'ABERTA');
                                const headUpd = { status: nextSt, updated_at: nowIsoOs };
                                if (nextSt === 'CONCLUIDA') {
                                    headUpd.concluida_em = nowIsoOs;
                                    headUpd.concluida_por = userOs;
                                }
                                await supabaseClient.from('manutencao_ordens_servico')
                                    .update(headUpd)
                                    .eq('id', state.selectedManualOsId);
                            }

                            if (typeof window.registrarLog === 'function') {
                                window.registrarLog('manutencao', 'ALTERAÇÃO', `DETALHE: Baixou ${linkedOsManualUpdates.length} item(ns) da ${osRef?.numero_os || 'O.S.'} via registro manual de manutenção.`);
                            }
                        } catch (osManErr) {
                            console.warn('[Manutenção -> O.S.] Aviso ao sincronizar O.S. manual:', osManErr);
                        }
                    }
                }

                // Baixa / Conclusao automatica de servicos anteriores compativeis para o mesmo veiculo
                try {
                    const servicesList = state.currentMaintItems.map(it => ({
                        id: it.servico_id || null,
                        descricao: it.descricao || ''
                    }));
                    const vehObj = state.vehicles.find(v => v.id === header.veiculo_id);
                    const placaDoc = vehObj ? vehObj.placa : '';
                    await window.autoCompletePreviousMaintenance({
                        veiculoId: header.veiculo_id,
                        servicos: servicesList,
                        currentDate: currentDate,
                        currentKm: currentKm,
                        excludeMaintIds: [...(typeof newlyCreatedHeaderIds !== 'undefined' ? newlyCreatedHeaderIds : []), ...(state.editingId ? [state.editingId] : [])],
                        refDoc: `OS de ${currentDate} (${placaDoc})`
                    });
                } catch (autoErr) {
                    console.warn('[Manutenção] Aviso na baixa automatica de serviços anteriores:', autoErr);
                }

                const targetIds = [
                    ...(typeof newlyCreatedHeaderIds !== 'undefined' ? newlyCreatedHeaderIds : []),
                    ...(state.editingId ? [state.editingId] : [])
                ];

                state.selectedManualOsId = null;
                closeMaintModal(true);
                await loadInitialData();
                if (typeof window.loadPlanosAndOSData === 'function') {
                    await window.loadPlanosAndOSData();
                }

                const isAnySavedVisible = targetIds.length === 0 || targetIds.some(tid => {
                    return !!document.querySelector(`#maintList button[onclick*="openMaintModal('${tid}')"]`);
                });

                if (!isAnySavedVisible) {
                    showToast('Manutenção salva com sucesso! (O registro ficou fora dos filtros ativos atuais)', 'info');
                } else {
                    showToast('Manutenção salva com sucesso!');
                }
            } catch (err) {
                showToast('Erro ao salvar: ' + err.message, 'error');
            } finally {
                delete maintForm.dataset.isSaving;
                if (submitBtn) {
                    submitBtn.disabled = false;
                    submitBtn.style.opacity = '';
                    submitBtn.style.pointerEvents = '';
                    submitBtn.innerHTML = origSubmitHtml;
                }
            }

        };
    }

    const authForm = document.getElementById('authForm');
    if (authForm) {
        authForm.onsubmit = async (e) => {
            e.preventDefault();
            const id = document.getElementById('auth_maint_id').value;
            const motivo = document.getElementById('auth_motivo').value;
            if (id && motivo) {
                await applyStatusChange(id, 'CONCLUIDO', motivo);
            }
        };
    }

    const acaoForm = document.getElementById('acaoForm');
    if (acaoForm) acaoForm.onsubmit = (e) => handleSetupSubmit(e, 'manutencao_acoes', 'modalAcao');

    const tipoForm = document.getElementById('tipoForm');
    if (tipoForm) tipoForm.onsubmit = (e) => handleSetupSubmit(e, 'manutencao_tipos', 'modalTipo');

    const servicoForm = document.getElementById('servicoForm');
    if (servicoForm) servicoForm.onsubmit = (e) => handleSetupSubmit(e, 'manutencao_servicos', 'modalServico');

    const fornecedorForm = document.getElementById('fornecedorForm');
    if (fornecedorForm) fornecedorForm.onsubmit = (e) => handleSetupSubmit(e, 'fornecedores', 'modalFornecedor');

    // Keyboard shortcuts & Enter key prevention on inputs
    if (!window.__maintKeyboardShortcutsBound) {
        window.__maintKeyboardShortcutsBound = true;
        window.addEventListener('keydown', (e) => {
            // Esc -> Fecha todas as modais
            if (e.key === 'Escape') {
                const concluirMaintModal = document.getElementById('modalConcluirMaint');
                if (concluirMaintModal && concluirMaintModal.classList.contains('active')) {
                    closeConcluirMaintModal();
                    return;
                }
                const ajusteKmModal = document.getElementById('modalAjusteKm');
                if (ajusteKmModal && ajusteKmModal.classList.contains('active')) {
                    closeAjusteKmModal();
                    return;
                }
                const planoModal = document.getElementById('modalPlano');
                if (planoModal && planoModal.classList.contains('active')) {
                    if (typeof window.closePlanoModal === 'function') window.closePlanoModal();
                    return;
                }
                const osModal = document.getElementById('modalOS');
                if (osModal && osModal.classList.contains('active')) {
                    if (typeof window.closeOSModal === 'function') window.closeOSModal();
                    return;
                }
                const maintModal = document.getElementById('modalMaint');
                if (maintModal && maintModal.classList.contains('active')) {
                    closeMaintModal(false);
                } else {
                    closeModal('modalAcao');
                    closeModal('modalTipo');
                    closeModal('modalServico');
                    closeModal('modalFornecedor');
                    closeModal('modalAuth');
                    closeModal('modalAjusteKm');
                }
            }

            // F2 -> Registrar Manutenção
            if (e.key === 'F2') {
                e.preventDefault();
                const modal = document.getElementById('modalMaint');
                if (modal && !modal.classList.contains('active')) {
                    openMaintModal(null);
                }
            }

            // F4 -> Adicionar Novo Item (no modal de Manutenção, Plano ou O.S.)
            if (e.key === 'F4' && !e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey) {
                const planoModal = document.getElementById('modalPlano');
                if (planoModal && planoModal.classList.contains('active')) {
                    e.preventDefault();
                    if (typeof window.addPlanoItemRow === 'function') window.addPlanoItemRow();
                    return;
                }
                const osModal = document.getElementById('modalOS');
                if (osModal && osModal.classList.contains('active')) {
                    e.preventDefault();
                    if (typeof window.addOSItemRow === 'function') window.addOSItemRow();
                    return;
                }
                const modal = document.getElementById('modalMaint');
                const hasSubModal = ['modalConcluirMaint', 'modalAjusteKm', 'modalAcao', 'modalTipo', 'modalServico', 'modalFornecedor', 'modalAuth']
                    .some(id => document.getElementById(id)?.classList.contains('active'));
                if (modal && modal.classList.contains('active') && !hasSubModal) {
                    e.preventDefault();
                    if (typeof window.addMaintItem === 'function') {
                        window.addMaintItem();
                    }
                    return;
                }
            }

            // Ctrl + Enter -> Salvar Manutenção (apenas quando modalMaint ativo e sem submodal/envio em curso)
            if (e.ctrlKey && e.key === 'Enter' && !e.repeat) {
                const modal = document.getElementById('modalMaint');
                const hasSubModal = ['modalConcluirMaint', 'modalAjusteKm', 'modalAcao', 'modalTipo', 'modalServico', 'modalFornecedor', 'modalAuth']
                    .some(id => document.getElementById(id)?.classList.contains('active'));
                if (modal && modal.classList.contains('active') && !hasSubModal) {
                    e.preventDefault();
                    const form = document.getElementById('maintForm');
                    if (form && form.dataset.isSaving !== '1') {
                        if (typeof form.requestSubmit === 'function') {
                            form.requestSubmit();
                        } else {
                            form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
                        }
                    }
                }
            }
        });
    }

    const maintFormElement = document.getElementById('maintForm');
    if (maintFormElement && maintFormElement.dataset.enterGuardBound !== '1') {
        maintFormElement.dataset.enterGuardBound = '1';
        maintFormElement.addEventListener('keydown', (e) => {
            // Impedir envio acidental com Enter normal (Ctrl+Enter é tratado no listener global único)
            if (e.key === 'Enter' && !e.ctrlKey && e.target.tagName !== 'TEXTAREA') {
                e.preventDefault();
            }
        });
    }
}

async function handleSetupSubmit(e, table, modalId) {
    e.preventDefault();
    const id = e.target.querySelector('[id$="_id"]').value;
    const isEditing = !!id;

    if (!canDo('manutencao_cadastros', isEditing ? 'edit' : 'add')) {
        alert(`Você não tem permissão para ${isEditing ? 'editar' : 'cadastrar'} neste painel.`);
        return;
    }

    let data = {};
    if (table === 'manutencao_acoes') {
        data = { descricao: document.getElementById('acao_desc').value };
    } else if (table === 'manutencao_tipos') {
        data = { descricao: document.getElementById('tipo_desc').value };
    } else if (table === 'manutencao_servicos') {
        data = { descricao: document.getElementById('servico_desc').value };
    } else if (table === 'fornecedores') {
        data = { 
            nome: document.getElementById('fornecedor_nome').value,
            cidade: document.getElementById('fornecedor_cidade').value,
            estado: document.getElementById('fornecedor_estado').value
        };
    }

    try {
        const { error } = isEditing 
            ? await supabaseClient.from(table).update(data).eq('id', id)
            : await supabaseClient.from(table).insert([data]);
        
        if (error) throw error;

        showToast('Cadastro salvo com sucesso!', 'success');
        document.getElementById(modalId).classList.remove('active');
        await loadInitialData();
    } catch (err) {
        showToast('Erro ao salvar: ' + err.message, 'error');
    }
}

window.openAcaoModal = (id = null) => {
    if (!canDo('manutencao_cadastros', id ? 'edit' : 'add')) {
        alert(`Você não tem permissão para ${id ? 'editar' : 'cadastrar'} ações.`);
        return;
    }
    const form = document.getElementById('acaoForm');
    form.reset();
    document.getElementById('acao_id').value = id || '';
    document.getElementById('acaoModalTitle').innerText = id ? 'Editar Ação' : 'Cadastrar Ação';
    
    if (id) {
        const a = state.acoes.find(x => x.id === id);
        if (a) document.getElementById('acao_desc').value = a.descricao;
    }
    document.getElementById('modalAcao').classList.add('active');
};

window.openTipoModal = (id = null) => {
    if (!canDo('manutencao_cadastros', id ? 'edit' : 'add')) {
        alert(`Você não tem permissão para ${id ? 'editar' : 'cadastrar'} tipos.`);
        return;
    }
    const form = document.getElementById('tipoForm');
    form.reset();
    document.getElementById('tipo_id').value = id || '';
    document.getElementById('tipoModalTitle').innerText = id ? 'Editar Tipo' : 'Cadastrar Tipo';
    
    if (id) {
        const t = state.tipos.find(x => x.id === id);
        if (t) document.getElementById('tipo_desc').value = t.descricao;
    }
    document.getElementById('modalTipo').classList.add('active');
};

window.openServicoModal = (id = null) => {
    if (!canDo('manutencao_cadastros', id ? 'edit' : 'add')) {
        alert(`Você não tem permissão para ${id ? 'editar' : 'cadastrar'} serviços.`);
        return;
    }
    const form = document.getElementById('servicoForm');
    form.reset();
    document.getElementById('servico_id').value = id || '';
    document.getElementById('servicoModalTitle').innerText = id ? 'Editar Serviço' : 'Cadastrar Serviço';
    if (id) {
        const s = state.servicos.find(x => x.id === id);
        if (s) document.getElementById('servico_desc').value = s.descricao;
    }
    document.getElementById('modalServico').classList.add('active');
};

window.openFornecedorModal = (id = null) => {
    const form = document.getElementById('fornecedorForm');
    form.reset();
    document.getElementById('fornecedor_id').value = id || '';
    document.getElementById('fornecedorModalTitle').innerText = id ? 'Editar Fornecedor' : 'Cadastrar Fornecedor';
    
    if (id) {
        const f = state.oficinas.find(x => x.id === id);
        if (f) {
            document.getElementById('fornecedor_nome').value = f.nome;
            document.getElementById('fornecedor_cidade').value = f.cidade || '';
            document.getElementById('fornecedor_estado').value = f.estado || '';
        }
    }
    document.getElementById('modalFornecedor').classList.add('active');
};

window.deleteSetupRecord = async (table, id) => {
    if (!canDo('manutencao_cadastros', 'delete')) {
        alert('Você não tem permissão para excluir este cadastro.');
        return;
    }
    if (!confirm('Deseja realmente excluir este cadastro?')) return;
    
    try {
        const { error } = await supabaseClient.from(table).delete().eq('id', id);
        if (error) throw error;

        showToast('Cadastro excluído!', 'success');
        await loadInitialData();
    } catch (err) {
        showToast('Erro ao excluir: ' + err.message, 'error');
    }
};

window.closeModal = (id) => {
    const modal = document.getElementById(id);
    if (modal) modal.classList.remove('active');
};


window.deleteMaint = async (id) => {
    if (!canDo('manutencao_os', 'delete')) {
        alert('Você não tem permissão para excluir manutenções.');
        return;
    }
    if (!confirm('Excluir esta ordem de serviço?')) return;
    const mToDelete = (state.manutencoes || []).find(x => x.id === id);
    const { error } = await supabaseClient.from('manutencoes').delete().eq('id', id);
    if (!error) {
        if (typeof window.registrarLog === 'function') {
            const vehObj = mToDelete ? ((state.vehicles || []).find(v => v.id === mToDelete.veiculo_id) || mToDelete.veiculos) : null;
            const placaDoc = vehObj ? vehObj.placa : '';
            window.registrarLog('manutencao', 'EXCLUSÃO', `DETALHE: Excluiu a OS [ID: ${id}] [${placaDoc}] - Data: ${mToDelete?.data || '—'}`);
        }
        showToast('OS excluída!');
        await loadInitialData();
    }
};

function exportMaintToExcel() {
    console.log('Exportando manutenções para Excel...');
    alert('Função de exportação será implementada em breve.');
}

let currentAutocompleteIndex = -1;

function normMaintText(str) {
    return String(str || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();
}

function getMaintVehicleLabel(v) {
    if (!v) return '';
    return v.modelo ? `${v.placa} - ${v.modelo}` : (v.placa || '');
}

function resolveMaintVehicleIdFromText(text) {
    const q = normMaintText(text);
    if (!q || !Array.isArray(state.vehicles)) return null;
    const qFlat = q.replace(/[^a-z0-9]/g, '');

    const exact = state.vehicles.find(v => {
        const label = normMaintText(getMaintVehicleLabel(v));
        const placa = normMaintText(v.placa);
        const placaFlat = placa.replace(/[^a-z0-9]/g, '');
        return label === q || placa === q || (qFlat && placaFlat === qFlat);
    });
    return exact ? exact.id : null;
}

function resolveMaintOficinaIdFromText(text) {
    const q = normMaintText(text);
    if (!q || !Array.isArray(state.oficinas)) return null;

    const exact = state.oficinas.find(o => {
        const nome = normMaintText(o.nome);
        const fantasia = normMaintText(o.nome_fantasia);
        return nome === q || (fantasia && fantasia === q);
    });
    return exact ? exact.id : null;
}

window._normMaintText = normMaintText;
window._resolveMaintVehicleIdFromText = resolveMaintVehicleIdFromText;
window._resolveMaintOficinaIdFromText = resolveMaintOficinaIdFromText;

window.handleMaintVehicleSearch = (el) => {
    currentAutocompleteIndex = -1;
    const rawQuery = String(el?.value || '').trim();
    const query = normMaintText(rawQuery);
    const queryFlat = query.replace(/[^a-z0-9]/g, '');
    const hiddenEl = document.getElementById('maint_veiculo');
    const resultsDiv = document.getElementById('maint_veiculo_results');
    if (!resultsDiv) return;

    // Só limpa o ID oculto se o texto digitado não corresponder mais ao veículo selecionado
    if (hiddenEl && hiddenEl.value) {
        const currentVeh = (state.vehicles || []).find(v => String(v.id) === String(hiddenEl.value));
        if (!currentVeh || normMaintText(getMaintVehicleLabel(currentVeh)) !== query) {
            hiddenEl.value = '';
        }
    }

    const filtered = (state.vehicles || []).filter(v => {
        if (!query) return true;
        const combined = normMaintText(`${v.placa || ''} - ${v.modelo || ''} ${v.marca || ''}`);
        const placaFlat = normMaintText(v.placa).replace(/[^a-z0-9]/g, '');
        return combined.includes(query) || (queryFlat && placaFlat.includes(queryFlat));
    });

    if (filtered.length === 0) {
        resultsDiv.innerHTML = '<div style="padding: 0.8rem; color: var(--text-muted); font-size: 0.85rem;">Nenhum veículo encontrado</div>';
    } else {
        resultsDiv.innerHTML = filtered.map(v => {
            const label = getMaintVehicleLabel(v).replace(/'/g, "\\'");
            const safePlaca = String(v.placa || '').replace(/</g, '&lt;');
            const safeModelo = String(v.modelo || '').replace(/</g, '&lt;');
            return `
            <div class="autocomplete-item" style="padding: 0.6rem 0.8rem; cursor: pointer; transition: background 0.2s;" 
                 onmousedown="event.preventDefault(); selectMaintVehicle('${v.id}', '${label}')"
                 onclick="selectMaintVehicle('${v.id}', '${label}')">
                <span class="autocomplete-item-title" style="font-weight: 700; display: block; font-size: 0.85rem;">${safePlaca}</span>
                <span class="autocomplete-item-subtitle" style="font-size: 0.65rem; text-transform: uppercase;">${safeModelo}</span>
            </div>
        `;
        }).join('');
    }

    resultsDiv.style.display = 'block';
};

window.selectMaintVehicle = (id, label) => {
    const inputSearch = document.getElementById('maint_veiculo_search');
    const inputHidden = document.getElementById('maint_veiculo');
    const resultsDiv = document.getElementById('maint_veiculo_results');
    if (inputSearch && inputHidden) {
        inputSearch.value = label;
        inputHidden.value = id;
    }
    if (resultsDiv) resultsDiv.style.display = 'none';
    currentAutocompleteIndex = -1;

    // Se estiver registrando nova manutenção e o campo KM estiver vazio, sugere o KM atual do veículo
    const kmInput = document.getElementById('maint_km');
    const veh = state.vehicles.find(v => v.id === id);
    if (kmInput && (!kmInput.value || parseFloat(kmInput.value) === 0) && veh && veh.km_atual) {
        kmInput.value = veh.km_atual;
        if (typeof renderMaintItems === 'function') renderMaintItems();
    }

    if (!state.editingId) {
        if (state.selectedManualOsId) {
            const curOs = (state.openOsForManual || []).find(o => String(o.id) === String(state.selectedManualOsId));
            if (curOs && String(curOs.veiculo_id) !== String(id)) {
                state.selectedManualOsId = null;
            }
        }
        renderManualOsSelect(id);
    }
};

// --- Integração O.S. Aberta/Parcial -> Registro Manual de Manutenção ---
function isMaintOsItemPending(it) {
    return !it?.status || String(it.status).toUpperCase() === 'PENDENTE';
}

function getPendingMaintOsItems(osObj) {
    const list = osObj?.manutencao_os_itens || osObj?.itens || [];
    return [...list].filter(isMaintOsItemPending).sort((a, b) => (a.ordem || 0) - (b.ordem || 0));
}

function computeMaintOsStatusFromItems(items, currentStatus = 'ABERTA') {
    if (!Array.isArray(items) || items.length === 0) return currentStatus || 'ABERTA';
    const cur = String(currentStatus || 'ABERTA').toUpperCase();
    if (cur === 'CANCELADA') return 'CANCELADA';
    let pending = 0, faturado = 0, concluido = 0;
    items.forEach(it => {
        const st = String(it?.status || 'PENDENTE').toUpperCase();
        if (st === 'FATURADO') faturado++;
        else if (st === 'CONCLUIDO') concluido++;
        else pending++;
    });
    if (pending === items.length) return (cur === 'EM_EXECUCAO' || cur === 'AGENDADA') ? cur : 'ABERTA';
    if (pending > 0) return 'PARCIAL';
    if (faturado > 0) return 'FATURADA';
    if (concluido > 0) return 'CONCLUIDA';
    return cur || 'ABERTA';
}

async function loadOpenOsForManualModal(veiculoIdFilter = '') {
    state.openOsForManual = [];
    if (!supabaseClient) {
        renderManualOsSelect(veiculoIdFilter);
        return;
    }
    try {
        const { data, error } = await supabaseClient
            .from('manutencao_ordens_servico')
            .select('*, manutencao_os_itens(*)')
            .in('status', ['ABERTA', 'AGENDADA', 'EM_EXECUCAO', 'PARCIAL'])
            .order('numero_seq', { ascending: false });
        if (!error && Array.isArray(data)) {
            state.openOsForManual = data.filter(o => getPendingMaintOsItems(o).length > 0);
        }
    } catch (err) {
        console.warn('[Manutenção Manual <- O.S.] Aviso ao listar O.S. em aberto:', err);
    }
    renderManualOsSelect(veiculoIdFilter);
}

function renderManualOsSelect(veiculoIdFilter = '') {
    const panel = document.getElementById('maintManualOsPanel');
    const sel = document.getElementById('maint_os_select');
    const countBadge = document.getElementById('maintManualOsCountBadge');
    const btnClear = document.getElementById('btnClearMaintManualOs');
    const infoEl = document.getElementById('maintManualOsInfo');
    if (!panel || !sel) return;

    if (state.editingId) {
        panel.style.display = 'none';
        return;
    }

    const vId = veiculoIdFilter || document.getElementById('maint_veiculo')?.value || '';
    const allOpen = state.openOsForManual || [];
    const list = vId ? allOpen.filter(o => String(o.veiculo_id) === String(vId)) : allOpen;

    if (allOpen.length === 0) {
        panel.style.display = 'none';
        return;
    }

    panel.style.display = 'block';
    if (countBadge) {
        countBadge.textContent = vId
            ? `${list.length} ${list.length === 1 ? 'deste veículo' : 'deste veículo'}`
            : `${allOpen.length} ${allOpen.length === 1 ? 'aberta' : 'abertas'}`;
    }

    sel.innerHTML = `<option value="">Sem vínculo de O.S. (registro manual livre)</option>` + list.map(o => {
        const veh = (state.vehicles || []).find(v => String(v.id) === String(o.veiculo_id));
        const placa = veh ? veh.placa : 'N/I';
        const forn = (state.oficinas || []).find(f => String(f.id) === String(o.oficina_id));
        const fornNome = forn ? (forn.nome_fantasia || forn.nome) : 'Oficina N/I';
        const totalIt = (o.manutencao_os_itens || []).length;
        const pendIt = getPendingMaintOsItems(o).length;
        const stTag = o.status === 'PARCIAL' ? ' [PARCIAL]' : (o.status === 'AGENDADA' ? ' [AGENDADA]' : (o.status === 'EM_EXECUCAO' ? ' [EM EXEC.]' : ''));
        const itTxt = pendIt < totalIt ? `${pendIt}/${totalIt} pend.` : `${totalIt} item(ns)`;
        return `<option value="${o.id}">${o.numero_os || 'O.S.'}${stTag} — ${placa} • ${fornNome} • ${itTxt}</option>`;
    }).join('');

    const activeId = state.selectedManualOsId && list.some(o => String(o.id) === String(state.selectedManualOsId))
        ? String(state.selectedManualOsId)
        : '';
    sel.value = activeId;
    if (btnClear) btnClear.style.display = activeId ? 'inline-block' : 'none';

    if (infoEl) {
        if (activeId) {
            const osObj = list.find(o => String(o.id) === activeId);
            const totalIt = (osObj?.manutencao_os_itens || []).length;
            const pendIt = getPendingMaintOsItems(osObj).length;
            infoEl.style.display = 'block';
            infoEl.innerHTML = `Baixados <strong>${pendIt} item(ns) pendente(s)</strong>${pendIt < totalIt ? ` de ${totalIt}` : ''}. Se apenas parte dos serviços foi realizada, remova os demais itens abaixo — a O.S. ficará automaticamente como <strong>PARCIAL</strong>.`;
        } else if (vId && list.length === 0) {
            infoEl.style.display = 'block';
            infoEl.innerHTML = `Nenhuma O.S. aberta/parcial para este veículo.`;
        } else {
            infoEl.style.display = 'none';
        }
    }
    if (window.lucide) lucide.createIcons();
}

window.handleMaintManualOsSelect = (osId) => {
    if (!osId) {
        clearMaintManualOs();
        return;
    }
    const osObj = (state.openOsForManual || []).find(o => String(o.id) === String(osId));
    if (!osObj) return;

    const pendingItems = getPendingMaintOsItems(osObj);
    if (pendingItems.length === 0) {
        showToast('Todos os itens desta O.S. já foram concluídos/faturados.', 'info');
        return;
    }

    state.selectedManualOsId = osObj.id;

    // Preenche veículo
    const veh = (state.vehicles || []).find(v => String(v.id) === String(osObj.veiculo_id));
    if (veh) {
        document.getElementById('maint_veiculo').value = veh.id;
        document.getElementById('maint_veiculo_search').value = getMaintVehicleLabel(veh);
    }

    // Preenche oficina
    const forn = (state.oficinas || []).find(f => String(f.id) === String(osObj.oficina_id));
    if (forn) {
        document.getElementById('maint_oficina').value = forn.id;
        document.getElementById('maint_oficina_search').value = forn.nome;
    }

    // Preenche KM se vazio ou se OS tiver km_atual
    const kmEl = document.getElementById('maint_km');
    if (kmEl && (!kmEl.value || parseFloat(kmEl.value) === 0)) {
        kmEl.value = osObj.km_atual || veh?.km_atual || '';
    }

    // Carrega somente itens PENDENTE da O.S.
    state.currentMaintItems = pendingItems.map((it, idx) => ({
        id: `os_${it.id}_${Date.now()}_${idx}`,
        os_item_id: it.id,
        os_numero: osObj.numero_os || 'O.S.',
        manutencao_origem_id: it.manutencao_origem_id || null,
        servico_id: it.servico_id || null,
        descricao: it.descricao || '',
        quantidade: 1,
        tipo_id: it.tipo_id || '',
        acao_id: it.acao_id || '',
        valor_pecas: 0,
        valor_servicos: 0,
        controle_proxima_troca: it.controle_proxima_troca || 'NENHUMA',
        intervalo_km: it.intervalo_km || null,
        intervalo_meses: it.intervalo_meses || null,
        possui_garantia: false,
        meses_garantia: null,
        origem_garantia: '',
        origem_garantia_fornecedor_id: null,
        observacao: it.observacao || ''
    }));

    renderMaintItems();
    renderManualOsSelect(osObj.veiculo_id);
    showToast(`${pendingItems.length} item(ns) pendente(s) carregado(s) da ${osObj.numero_os || 'O.S.'}!`, 'success');
};

window.clearMaintManualOs = () => {
    state.selectedManualOsId = null;
    state.currentMaintItems = state.currentMaintItems.map(it => {
        const copy = { ...it };
        delete copy.os_item_id;
        delete copy.os_numero;
        delete copy.manutencao_origem_id;
        return copy;
    });
    renderMaintItems();
    renderManualOsSelect(document.getElementById('maint_veiculo')?.value || '');
};

window.calculateNextMaint = function() {
    if (state.currentMaintItems && state.currentMaintItems.length > 0) {
        state.currentMaintItems.forEach(item => {
            const predEl = document.getElementById(`prediction_km_${item.id}`);
            if (predEl) {
                predEl.innerHTML = calculateItemPrediction(item, 'KM');
            }
        });
    }
};

window.handleMaintOficinaSearch = (el) => {
    currentAutocompleteIndex = -1;
    const rawQuery = String(el?.value || '').trim();
    const query = normMaintText(rawQuery);
    const hiddenEl = document.getElementById('maint_oficina');
    const resultsDiv = document.getElementById('maint_oficina_results');
    if (!resultsDiv) return;

    if (hiddenEl && hiddenEl.value) {
        const currentOf = (state.oficinas || []).find(o => String(o.id) === String(hiddenEl.value));
        if (!currentOf || normMaintText(currentOf.nome) !== query) {
            hiddenEl.value = '';
        }
    }

    const filtered = (state.oficinas || []).filter(o => {
        if (!query) return true;
        return normMaintText(o.nome).includes(query) || normMaintText(o.nome_fantasia).includes(query);
    });

    if (filtered.length === 0) {
        resultsDiv.innerHTML = '<div style="padding: 0.8rem; color: var(--text-muted); font-size: 0.85rem;">Nenhuma oficina encontrada</div>';
    } else {
        resultsDiv.innerHTML = filtered.map(o => {
            const hasFantasia = o.nome_fantasia && o.nome_fantasia.toLowerCase() !== o.nome.toLowerCase();
            const safeNome = String(o.nome || '').replace(/</g, '&lt;');
            const safeFantasia = String(o.nome_fantasia || '').replace(/</g, '&lt;');
            const escapedNome = String(o.nome || '').replace(/'/g, "\\'");
            const subtitle = hasFantasia ? `<span class="autocomplete-item-subtitle" style="font-size: 0.65rem; text-transform: uppercase; display: block; margin-top: 2px;">Fantasia: ${safeFantasia}</span>` : '';
            return `
                <div class="autocomplete-item" style="padding: 0.6rem 0.8rem; cursor: pointer; transition: background 0.2s;" 
                     onmousedown="event.preventDefault(); selectMaintOficina('${o.id}', '${escapedNome}')"
                     onclick="selectMaintOficina('${o.id}', '${escapedNome}')">
                    <span class="autocomplete-item-title" style="font-weight: 700; display: block; font-size: 0.85rem;">${safeNome}</span>
                    ${subtitle}
                </div>
            `;
        }).join('');
    }

    resultsDiv.style.display = 'block';
};

window.selectMaintOficina = (id, label) => {
    const inputSearch = document.getElementById('maint_oficina_search');
    const inputHidden = document.getElementById('maint_oficina');
    const resultsDiv = document.getElementById('maint_oficina_results');
    if (inputSearch && inputHidden) {
        inputSearch.value = label;
        inputHidden.value = id;
    }
    if (resultsDiv) resultsDiv.style.display = 'none';
    currentAutocompleteIndex = -1;
};

window.handleMaintAutocompleteKeydown = (e, inputEl) => {
    const resultsDiv = inputEl.parentElement.querySelector('.autocomplete-results');
    if (!resultsDiv || resultsDiv.style.display === 'none') return;

    const items = resultsDiv.querySelectorAll('.autocomplete-item');
    if (items.length === 0) return;

    if (e.key === 'ArrowDown') {
        e.preventDefault();
        currentAutocompleteIndex++;
        if (currentAutocompleteIndex >= items.length) currentAutocompleteIndex = 0;
        updateMaintAutocompleteHighlight(items);
    } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        currentAutocompleteIndex--;
        if (currentAutocompleteIndex < 0) currentAutocompleteIndex = items.length - 1;
        updateMaintAutocompleteHighlight(items);
    } else if (e.key === 'Enter' || (e.key === ' ' && currentAutocompleteIndex >= 0)) {
        if (currentAutocompleteIndex >= 0) {
            e.preventDefault();
            items[currentAutocompleteIndex].click();
            currentAutocompleteIndex = -1;
        }
    } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        resultsDiv.style.display = 'none';
        currentAutocompleteIndex = -1;
    }
};

function updateMaintAutocompleteHighlight(items) {
    items.forEach((item, idx) => {
        if (idx === currentAutocompleteIndex) {
            item.style.background = 'rgba(99, 102, 241, 0.2)';
            item.scrollIntoView({ block: 'nearest' });
        } else {
            item.style.background = 'transparent';
        }
    });
}

// Global click handler to close autocompletes when clicking outside
document.addEventListener('click', (e) => {
    if (!e.target.closest('.autocomplete-wrapper')) {
        const divs = document.querySelectorAll('.autocomplete-results');
        divs.forEach(div => div.style.display = 'none');
    }
});

window.closeMaintModal = (force = false) => {
    const modal = document.getElementById('modalMaint');
    if (!modal || !modal.classList.contains('active')) return;

    if (!force && !confirm('Deseja realmente fechar a manutenção? Quaisquer dados preenchidos e não salvos serão perdidos.')) {
        return;
    }
    modal.classList.remove('active');
};

// =========================================================
// BUSCA NA TAB SERVIÇOS
// =========================================================

window.filterServicosTable = (query) => {
    const q = (query || '').toLowerCase().trim();
    const tbody = document.getElementById('setup_servicos_list');
    if (!tbody) return;

    const filtered = q.length === 0
        ? state.servicos
        : state.servicos.filter(s => s.descricao.toLowerCase().includes(q));

    const count = filtered.length;
    const total = state.servicos.length;

    tbody.innerHTML = filtered.map(s => `
        <tr>
            <td data-label="Descrição do Serviço">${highlightServico(s.descricao, q)}</td>
            <td data-label="Ações" style="text-align: right; padding-right: 2rem;">
                <div style="display: flex; gap: 0.5rem; justify-content: flex-end;">
                    <button class="btn-action edit" onclick="openServicoModal('${s.id}')" data-perm="manutencao_cadastros:edit"><i data-lucide="edit-3" style="width: 14px;"></i></button>
                    <button class="btn-action delete" onclick="deleteSetupRecord('manutencao_servicos', '${s.id}')" data-perm="manutencao_cadastros:delete"><i data-lucide="trash-2" style="width: 14px;"></i></button>
                </div>
            </td>
        </tr>
    `).join('') || `<tr><td colspan="2" style="text-align:center; color:var(--text-muted); padding:2rem;">Nenhum serviço encontrado para "<strong>${q}</strong>"</td></tr>`;

    // Atualiza contador de resultados
    const counter = document.getElementById('servicos_count');
    if (counter) counter.textContent = q ? `${count} de ${total} serviços` : `${total} serviços`;

    if (window.lucide) lucide.createIcons();
};

function highlightServico(text, query) {
    if (!query) return text;
    const regex = new RegExp(`(${query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
    return text.replace(regex, '<mark style="background:rgba(245,158,11,0.3); color:inherit; border-radius:3px; padding:0 2px;">$1</mark>');
}

// =========================================================
// ROTINA DE BAIXA / CONCLUSAO AUTOMATICA DE SERVICOS ANTERIORES
// =========================================================

window.autoCompletePreviousMaintenance = async function({ veiculoId, servicos, currentDate, currentKm, excludeMaintIds = [], refDoc = '' }) {
    if (!veiculoId || !supabaseClient) return { updatedCount: 0 };
    if (!servicos || servicos.length === 0) return { updatedCount: 0 };

    try {
        console.log(`[AutoConclusao] Verificando servicos anteriores para o veiculo ${veiculoId}...`, { servicos, refDoc });

        // Extrai lista de servico_id validos e descricoes limpas
        const servicoIds = [];
        const cleanNames = [];

        servicos.forEach(s => {
            if (s.id && !servicoIds.includes(s.id)) servicoIds.push(s.id);
            if (s.descricao) {
                const norm = s.descricao.replace(/\[ID:[^\]]+\]\s*/i, '').trim().toUpperCase();
                if (norm && !cleanNames.includes(norm)) cleanNames.push(norm);
            }
        });

        // 1. Busca manutencoes deste veiculo que NAO estejam concluidas
        const { data: maints, error: mErr } = await supabaseClient
            .from('manutencoes')
            .select(`
                id, data, km_atual, status, proxima_troca_km, autorizacao_motivo,
                manutencao_itens (
                    id, servico_id, descricao, proxima_troca_km
                )
            `)
            .eq('veiculo_id', veiculoId)
            .neq('status', 'CONCLUIDO');

        if (mErr) {
            console.warn('[AutoConclusao] Erro ao buscar manutencoes abertas do veiculo:', mErr);
            return { updatedCount: 0 };
        }

        if (!maints || maints.length === 0) {
            console.log('[AutoConclusao] Nenhuma manutencao aberta pendente para este veiculo.');
            return { updatedCount: 0 };
        }

        const idsToComplete = [];

        maints.forEach(m => {
            if (excludeMaintIds && excludeMaintIds.includes(m.id)) return;

            // Só conclui registros anteriores: data estritamente anterior à atual,
            // ou mesma data com KM estritamente superior ao registrado na OS anterior
            const isStrictlyOlderDate = currentDate && m.data && m.data < currentDate;
            const isSameDatePosteriorKm = currentDate && m.data && m.data === currentDate && currentKm && m.km_atual && parseFloat(currentKm) > parseFloat(m.km_atual);
            const isPosterior = isStrictlyOlderDate || isSameDatePosteriorKm;

            if (!isPosterior) {
                // Registro na mesma data/km ou posterior, não encerra
                return;
            }

            const items = m.manutencao_itens || [];
            const hasMatchingService = items.some(it => {
                if (it.servico_id && servicoIds.includes(it.servico_id)) return true;
                if (it.descricao) {
                    const cleanDesc = it.descricao.replace(/\[ID:[^\]]+\]\s*/i, '').trim().toUpperCase();
                    if (cleanNames.some(cn => cn === cleanDesc || cleanDesc.includes(cn) || cn.includes(cleanDesc))) return true;
                }
                return false;
            });

            if (hasMatchingService && !idsToComplete.includes(m.id)) {
                idsToComplete.push(m.id);
            }
        });

        if (idsToComplete.length === 0) {
            console.log('[AutoConclusao] Nenhuma manutencao anterior compativel encontrada para baixa.');
            return { updatedCount: 0 };
        }

        console.log(`[AutoConclusao] Concluindo ${idsToComplete.length} manutencao(oes) anterior(es):`, idsToComplete);

        const curKmNum = (currentKm !== null && currentKm !== undefined && !isNaN(parseFloat(currentKm))) 
            ? parseFloat(currentKm) 
            : null;

        for (const maintId of idsToComplete) {
            const m = maints.find(x => x.id === maintId);
            if (!m) continue;

            // Determina a meta de próxima troca da OS anterior
            let proxKm = null;
            const items = m.manutencao_itens || [];
            const matchedItem = items.find(it => {
                if (it.servico_id && servicoIds.includes(it.servico_id)) return true;
                if (it.descricao) {
                    const cleanDesc = it.descricao.replace(/\[ID:[^\]]+\]\s*/i, '').trim().toUpperCase();
                    if (cleanNames.some(cn => cn === cleanDesc || cleanDesc.includes(cn) || cn.includes(cleanDesc))) return true;
                }
                return false;
            });

            if (matchedItem && matchedItem.proxima_troca_km) {
                proxKm = parseFloat(matchedItem.proxima_troca_km);
            } else if (m.proxima_troca_km) {
                proxKm = parseFloat(m.proxima_troca_km);
            }

            let kmTag = '';
            let logDiffText = '';
            if (proxKm !== null && curKmNum !== null) {
                const diffKm = Math.round(proxKm - curKmNum);
                if (diffKm < 0) {
                    kmTag = `[ATRASO_KM: ${diffKm} | KM_CONCLUSAO: ${curKmNum}]`;
                    logDiffText = `com ATRASO de ${Math.abs(diffKm).toLocaleString('pt-BR')} km (${diffKm.toLocaleString('pt-BR')} km)`;
                } else {
                    kmTag = `[PRAZO_KM: +${diffKm} | KM_CONCLUSAO: ${curKmNum}]`;
                    logDiffText = `NO PRAZO (+${diffKm.toLocaleString('pt-BR')} km de margem)`;
                }
            } else if (curKmNum !== null) {
                kmTag = `[KM_CONCLUSAO: ${curKmNum}]`;
            }

            const baseMotivo = refDoc 
                ? `Concluído automaticamente pelo novo registro: ${refDoc}`
                : 'Concluído automaticamente por novo serviço realizado';

            const finalMotivo = kmTag ? `${kmTag} ${baseMotivo}` : baseMotivo;

            const updatePayload = {
                status: 'CONCLUIDO',
                autorizacao_motivo: finalMotivo,
                autorizado_em: new Date().toISOString()
            };

            const { error: updErr } = await supabaseClient
                .from('manutencoes')
                .update(updatePayload)
                .eq('id', maintId);

            if (updErr) {
                console.error(`[AutoConclusao] Erro ao atualizar OS #${maintId}:`, updErr);
            } else {
                if (typeof window.registrarLog === 'function') {
                    window.registrarLog('manutencao', 'ALTERAÇÃO', `Ordem de serviço anterior concluída automaticamente por novo registro (${refDoc || 'Novo Serviço'}). Troca realizada ${logDiffText}`);
                }
            }
        }

        console.log(`[AutoConclusao] Sucesso! ${idsToComplete.length} manutencao(oes) anterior(es) marcada(s) como CONCLUIDO.`);
        return { updatedCount: idsToComplete.length };

    } catch (err) {
        console.error('[AutoConclusao] Excecao na conclusao automatica:', err);
        return { updatedCount: 0, error: err };
    }
};

window.handleServicosSearch = (el) => {
    const query = (el.value || '').toLowerCase().trim();
    const resultsDiv = el.parentElement ? el.parentElement.querySelector('.autocomplete-results') : null;
    if (!resultsDiv) return;

    if (query.length < 2) {
        resultsDiv.innerHTML = '';
        resultsDiv.style.display = 'none';
        return;
    }

    const matches = (state.servicos || [])
        .filter(s => s.descricao.toLowerCase().includes(query))
        .slice(0, 10);

    if (matches.length === 0) {
        resultsDiv.style.display = 'none';
        return;
    }

    resultsDiv.innerHTML = matches.map(s => `
        <div class="autocomplete-item"
             style="padding: 0.6rem 0.8rem; cursor: pointer; background: var(--bg-card, #1e293b); border-bottom: 1px solid rgba(255,255,255,0.05);"
             data-servico-id="${s.id}"
             onmousedown="event.preventDefault(); selectServico(this, '${s.descricao.replace(/'/g, "\\'").replace(/"/g, '&quot;')}', '${s.id}')">
            <span style="font-size:0.85rem; font-weight:600;">${s.descricao}</span>
        </div>
    `).join('');
    resultsDiv.style.display = 'block';
};

window.selectServico = (el, descricao, servicoId = null) => {
    const wrapper = el.closest('div[style*="position: relative"]');
    if (!wrapper) return;
    const input = wrapper.querySelector('input[type="text"]');
    if (!input) return;
    const itemId = input.id ? input.id.replace('maint_desc_', '') : null;
    input.value = descricao;
    if (itemId) {
        updateItemField(itemId, 'descricao', descricao);
        if (servicoId) updateItemField(itemId, 'servico_id', servicoId);
    }
    wrapper.querySelector('.autocomplete-results').style.display = 'none';
};

window.handleMaintServicoKeydown = (e, input) => {
    const resultsDiv = input.parentElement ? input.parentElement.querySelector('.autocomplete-results') : null;
    if (!resultsDiv || resultsDiv.style.display === 'none') return;
    const items = resultsDiv.querySelectorAll('.autocomplete-item');
    if (!items.length) return;

    let active = resultsDiv.querySelector('.autocomplete-item.active');
    let idx = Array.from(items).indexOf(active);

    if (e.key === 'ArrowDown') {
        e.preventDefault();
        idx = (idx + 1) % items.length;
    } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        idx = (idx - 1 + items.length) % items.length;
    } else if (e.key === 'Enter' && active) {
        e.preventDefault();
        active.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        return;
    } else if (e.key === 'Escape') {
        resultsDiv.style.display = 'none';
        return;
    } else {
        return;
    }

    items.forEach(i => i.classList.remove('active'));
    if (items[idx]) {
        items[idx].classList.add('active');
        items[idx].style.background = 'rgba(245, 158, 11, 0.2)';
    }
};

// ==========================================
// INTEGRAÇÃO: VISUALIZAR COMPRA COMPLETA (OFICIAL COMPRAS)
// ==========================================

function formatCompraDateBR(dateStr) {
    if (!dateStr) return '-';
    try {
        const parts = String(dateStr).split('T')[0].split('-');
        if (parts.length === 3) {
            return `${parts[2]}/${parts[1]}/${parts[0]}`;
        }
        return dateStr;
    } catch { return dateStr; }
}

function formatCompraDateTimeBR(dateStr) {
    if (!dateStr) return '';
    try {
        const d = new Date(dateStr);
        if (isNaN(d.getTime())) return dateStr;
        return d.toLocaleDateString('pt-BR') + ' às ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    } catch { return dateStr; }
}

window.closeViewModal = function() {
    const modal = document.getElementById('viewCompraModal');
    if (modal) modal.classList.remove('active');
};
window.closeCompraDetailsFromMaint = window.closeViewModal;

window.openCompraDetailsFromMaint = async function(compraRef) {
    if (!compraRef) return;
    try {
        const modal = document.getElementById('viewCompraModal');
        if (!modal) return;

        const cleanRef = String(compraRef).replace(/^#/, '').trim();

        // 1. Abrir modal imediatamente com estado de carregamento
        document.getElementById('viewCodUnico').innerText = 'COD: Carregando...';
        document.getElementById('viewData').innerText = '-';
        document.getElementById('viewNumNota').innerText = '#' + cleanRef;
        document.getElementById('viewVencimento').innerText = '-';
        document.getElementById('viewParcelado').innerText = '-';
        document.getElementById('viewFornecedor').innerText = 'Carregando...';
        document.getElementById('viewEspecie').innerText = '-';
        document.getElementById('viewFormaPgto').innerText = '-';
        document.getElementById('viewPlanoContas').innerText = '-';
        document.getElementById('viewUsuario').innerHTML = '';
        document.getElementById('viewTotalValue').innerText = 'R$ 0,00';
        document.getElementById('viewItemsList').innerHTML = '<div style="text-align:center; padding: 2.5rem; color: #64748b; font-weight:600;"><i data-lucide="loader-2" class="animate-spin" style="width:24px; height:24px; margin-bottom:8px; display:inline-block;"></i><br>Carregando detalhes da compra...</div>';

        document.getElementById('viewValesVinculadosSection').style.display = 'none';
        document.getElementById('viewAdicionaisSection').style.display = 'none';
        document.getElementById('viewParcelasSection').style.display = 'none';
        document.getElementById('viewObsSection').style.display = 'none';
        const resetOsBadge = document.getElementById('viewOsBadge');
        if (resetOsBadge) { resetOsBadge.style.display = 'none'; resetOsBadge.innerHTML = ''; }
        const resetOsBlock = document.getElementById('viewOsInfoBlock');
        if (resetOsBlock) resetOsBlock.style.display = 'none';

        modal.classList.add('active');
        if (window.lucide) lucide.createIcons();

        const client = supabaseClient || window.supabaseClient;
        if (!client) {
            alert('Conexão com o banco de dados não disponível.');
            return;
        }

        // 2. Buscar a compra na tabela compras (por id, numero_nota ou ilike)
        let compra = null;
        const { data: byId } = await client
            .from('compras')
            .select('*')
            .eq('id', cleanRef)
            .limit(1);

        if (byId && byId.length > 0) {
            compra = byId[0];
        } else {
            const { data: byNota, error: errNota } = await client
                .from('compras')
                .select('*')
                .eq('numero_nota', cleanRef)
                .order('created_at', { ascending: false })
                .limit(1);

            if (!errNota && byNota && byNota.length > 0) {
                compra = byNota[0];
            } else {
                const { data: byIlike } = await client
                    .from('compras')
                    .select('*')
                    .ilike('numero_nota', `%${cleanRef}%`)
                    .limit(1);
                if (byIlike && byIlike.length > 0) compra = byIlike[0];
            }
        }

        if (!compra) {
            document.getElementById('viewItemsList').innerHTML = `<div style="text-align:center; padding: 2.5rem; color: #ef4444; font-weight:700;">Nota #${cleanRef} não foi localizada no banco de dados.</div>`;
            return;
        }

        // 3. Buscar filhos e dados complementares em consultas isoladas e seguras
        const [itensRes, addsRes, parcsRes, fornRes, espRes, pgtoRes, catRes, centrosRes, veicsRes, maintTypesRes, maintActionsRes] = await Promise.all([
            client.from('compra_itens').select('*').eq('compra_id', compra.id).order('created_at', { ascending: true }),
            client.from('compra_adicionais').select('*').eq('compra_id', compra.id),
            client.from('compra_parcelas').select('*').eq('compra_id', compra.id).order('numero_parcela', { ascending: true }),
            compra.fornecedor_id ? client.from('fornecedores').select('id, nome, nome_fantasia, cnpj_cpf').eq('id', compra.fornecedor_id).maybeSingle() : Promise.resolve({ data: null }),
            compra.especie_id ? client.from('especies_nota').select('id, nome').eq('id', compra.especie_id).maybeSingle() : Promise.resolve({ data: null }),
            compra.forma_pagamento_id ? client.from('formas_pagamento').select('id, nome').eq('id', compra.forma_pagamento_id).maybeSingle() : Promise.resolve({ data: null }),
            compra.categoria_id ? client.from('fin_plano_contas').select('id, nome, codigo').eq('id', compra.categoria_id).maybeSingle() : Promise.resolve({ data: null }),
            client.from('centros_custo').select('id, nome'),
            client.from('veiculos').select('id, placa, modelo'),
            client.from('manutencao_tipos').select('id, descricao'),
            client.from('manutencao_acoes').select('id, descricao')
        ]);

        const fornData = fornRes?.data;
        const espData = espRes?.data;
        const pgtoData = pgtoRes?.data;
        const catData = catRes?.data;
        const centrosCusto = centrosRes?.data || [];
        const vehicles = veicsRes?.data || [];
        const maintTypes = maintTypesRes?.data || [];
        const maintActions = maintActionsRes?.data || [];

        // 3b. Buscar Ordem de Serviço (O.S.) vinculada (cabeçalho ou itens)
        let linkedOsObj = null;
        try {
            if (compra.manutencao_os_id) {
                const { data: osById } = await client
                    .from('manutencao_ordens_servico')
                    .select('*, manutencao_os_itens(*)')
                    .eq('id', compra.manutencao_os_id)
                    .maybeSingle();
                if (osById) linkedOsObj = osById;
            }
            if (!linkedOsObj) {
                const { data: osByCompra } = await client
                    .from('manutencao_ordens_servico')
                    .select('*, manutencao_os_itens(*)')
                    .eq('compra_id', String(compra.id))
                    .limit(1);
                if (osByCompra && osByCompra.length > 0) linkedOsObj = osByCompra[0];
            }
            if (!linkedOsObj) {
                const { data: osItRef } = await client
                    .from('manutencao_os_itens')
                    .select('os_id')
                    .eq('compra_id', String(compra.id))
                    .limit(1);
                if (osItRef && osItRef.length > 0 && osItRef[0].os_id) {
                    const { data: osFromItem } = await client
                        .from('manutencao_ordens_servico')
                        .select('*, manutencao_os_itens(*)')
                        .eq('id', osItRef[0].os_id)
                        .maybeSingle();
                    if (osFromItem) linkedOsObj = osFromItem;
                }
            }
        } catch (osFetchErr) {
            console.warn('[Manutenção -> Detalhes Compra] Aviso ao buscar O.S. vinculada:', osFetchErr);
        }

        // 4. Renderizar tudo com a mecânica oficial do Compras
        renderCompraModalInMaint({
            compra,
            itens: itensRes?.data || [],
            adicionais: addsRes?.data || [],
            parcelas: parcsRes?.data || [],
            fornData,
            espData,
            pgtoData,
            catData,
            centrosCusto,
            vehicles,
            maintTypes,
            maintActions,
            linkedOsObj
        });

    } catch (err) {
        console.error('Erro ao abrir compra na manutenção:', err);
        const list = document.getElementById('viewItemsList');
        if (list) list.innerHTML = `<div style="text-align:center; padding: 2rem; color: #ef4444; font-weight:700;">Erro ao carregar detalhes da compra: ${err.message}</div>`;
    }
};

function renderCompraModalInMaint(ctx) {
    const { compra: c, itens, adicionais, parcelas, fornData, espData, pgtoData, catData, centrosCusto, vehicles, maintTypes, maintActions, linkedOsObj } = ctx;

    // Código, Data e Número
    document.getElementById('viewCodUnico').innerText = 'COD: ' + (c.id || 'N/A');
    document.getElementById('viewData').innerText = formatCompraDateBR(c.data_emissao || c.data);
    document.getElementById('viewNumNota').innerText = '#' + (c.numero_nota || c.numeroNota || 'S/N');
    
    // Vencimento
    const vencText = c.data_vencimento ? formatCompraDateBR(c.data_vencimento) : 'N/A';
    document.getElementById('viewVencimento').innerText = vencText;

    // Parcelado status
    const isParcelado = c.financeiro_parcelado || ((c.qtd_parcelas || 1) > 1) || (parcelas && parcelas.length > 0);
    const qtdParc = c.qtd_parcelas || (parcelas ? parcelas.length : 1);
    const elParcelado = document.getElementById('viewParcelado');
    if (elParcelado) {
        elParcelado.innerText = isParcelado ? `SIM (${qtdParc}x)` : 'NÃO (À vista)';
        elParcelado.style.color = isParcelado ? '#059669' : '#475569';
    }

    // Fornecedor
    const fornNome = fornData?.nome || fornData?.nome_fantasia || c.fornecedor_nome || c.fornecedor || 'FORNECEDOR NÃO INFORMADO';
    document.getElementById('viewFornecedor').innerText = fornNome;

    // Espécie e Forma Pgto
    document.getElementById('viewEspecie').innerText = espData?.nome || 'NFE - NOTA FISCAL ELETRONICA';
    document.getElementById('viewFormaPgto').innerText = pgtoData?.nome || 'A VISTA';

    // Plano de Contas
    let planoContasFormatted = 'NÃO ESPECIFICADO';
    if (catData) {
        const cod = catData.codigo || catData.cod;
        planoContasFormatted = cod ? `${cod} - ${catData.nome}` : catData.nome;
    } else if (c.categoria_nome || c.categoriaNome) {
        planoContasFormatted = c.categoria_nome || c.categoriaNome;
    }
    document.getElementById('viewPlanoContas').innerText = planoContasFormatted;

    // Ordem de Serviço (O.S.) vinculada
    const escOsHtml = (str) => String(str == null ? '' : str)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const normOsText = (str) => String(str || '')
        .replace(/\[ID:[^\]]+\]\s*/gi, '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toUpperCase();
    const linkedOsNum = linkedOsObj?.numero_os || c.manutencao_os_numero || '';
    const linkedOsItens = linkedOsObj?.manutencao_os_itens || linkedOsObj?.itens || [];
    const elViewOsBadge = document.getElementById('viewOsBadge');
    const elViewOsBlock = document.getElementById('viewOsInfoBlock');
    const elViewOsContent = document.getElementById('viewOsInfoContent');

    if (linkedOsNum) {
        if (elViewOsBadge) {
            elViewOsBadge.style.display = 'inline-flex';
            elViewOsBadge.innerHTML = `<i data-lucide="clipboard-list" style="width:13px; height:13px;"></i> ${escOsHtml(linkedOsNum)}`;
        }
        if (elViewOsBlock && elViewOsContent) {
            const osVeh = linkedOsObj?.veiculo_id ? vehicles.find(v => String(v.id) === String(linkedOsObj.veiculo_id)) : null;
            const osStatus = String(linkedOsObj?.status || 'FATURADA').toUpperCase();
            const osStatusMap = {
                FATURADA: 'FATURADA',
                PARCIAL: 'PARCIAL',
                CONCLUIDA: 'CONCLUÍDA',
                AGENDADA: 'AGENDADA',
                EM_EXECUCAO: 'EM EXECUÇÃO',
                CANCELADA: 'CANCELADA',
                ABERTA: 'ABERTA'
            };
            const osStatusLabel = osStatusMap[osStatus] || osStatus;
            const osEmissao = linkedOsObj?.data_emissao ? formatCompraDateBR(linkedOsObj.data_emissao) : '';
            const osAgend = linkedOsObj?.data_agendamento ? formatCompraDateBR(linkedOsObj.data_agendamento) : '';
            const osFornName = linkedOsObj?.oficina_id && fornData && String(fornData.id) === String(linkedOsObj.oficina_id)
                ? (fornData.nome_fantasia || fornData.nome || '')
                : '';
            const doneCount = linkedOsItens.filter(x => x.status && String(x.status).toUpperCase() !== 'PENDENTE').length;
            elViewOsContent.innerHTML = `
                <span style="background:#4f46e5; color:#ffffff; padding:2px 9px; border-radius:6px; font-family:'JetBrains Mono', monospace; font-weight:800; font-size:0.78rem;">${escOsHtml(linkedOsNum)}</span>
                <span style="background:#ecfdf5; color:#047857; border:1px solid #a7f3d0; padding:2px 8px; border-radius:999px; font-size:0.7rem; font-weight:800;">${escOsHtml(osStatusLabel)}</span>
                ${osVeh ? `<span style="background:#ffffff; color:#0f172a; border:1px solid #c7d2fe; padding:2px 8px; border-radius:6px; font-size:0.76rem; font-weight:800;">🚗 ${escOsHtml(osVeh.placa)}${osVeh.modelo ? ' • ' + escOsHtml(osVeh.modelo) : ''}</span>` : ''}
                ${osFornName ? `<span style="font-size:0.78rem; color:#312e81;">Oficina: <strong>${escOsHtml(osFornName)}</strong></span>` : ''}
                ${osEmissao ? `<span style="font-size:0.78rem; color:#4338ca;">Emissão: <strong>${escOsHtml(osEmissao)}</strong></span>` : ''}
                ${osAgend ? `<span style="font-size:0.78rem; color:#6d28d9;">Agend.: <strong>${escOsHtml(osAgend)}</strong></span>` : ''}
                ${linkedOsItens.length > 0 ? `<span style="font-size:0.76rem; color:#4338ca;">(${doneCount}/${linkedOsItens.length} baixado(s) na O.S.)</span>` : ''}
            `;
            elViewOsBlock.style.display = 'block';
        }
    } else {
        if (elViewOsBadge) { elViewOsBadge.style.display = 'none'; elViewOsBadge.innerHTML = ''; }
        if (elViewOsBlock) elViewOsBlock.style.display = 'none';
    }

    // Usuário de registro e data
    const usuarioNome = c.usuario_registro || c.responsavel || 'SISTEMA';
    const regDateStr = c.created_at ? formatCompraDateTimeBR(c.created_at) : formatCompraDateBR(c.data_emissao);
    
    let alteracaoHtml = '';
    const altUsuarioNome = c.usuario_alteracao || c.alterado_por;
    if (altUsuarioNome) {
        const altDateStr = c.data_alteracao || c.updated_at ? formatCompraDateTimeBR(c.data_alteracao || c.updated_at) : '';
        alteracaoHtml = `
            <div style="margin-top: 4px; font-size: 0.78rem; color: #b45309; display: flex; align-items: center; gap: 0.4rem; flex-wrap: wrap;">
                <span style="display:inline-flex; align-items:center; gap:4px; font-weight:700;"><i data-lucide="edit-3" style="width:13px; height:13px; color:#d97706; vertical-align:middle;"></i> Alterado por: <strong>${altUsuarioNome}</strong></span>
                ${altDateStr ? `<span style="color:#cbd5e1; margin:0 2px;">•</span><span style="color:#64748b; font-weight:600;"><i data-lucide="clock" style="width:12px; height:12px; vertical-align:middle;"></i> ${altDateStr}</span>` : ''}
            </div>
        `;
    }

    document.getElementById('viewUsuario').innerHTML = `
        <div style="display:flex; flex-direction:column; gap:2px;">
            <div style="display:flex; align-items:center; gap:0.4rem; flex-wrap:wrap;">
                <span style="display:inline-flex; align-items:center; gap:4px;"><i data-lucide="user-check" style="width:14px; height:14px; color:#059669; vertical-align:middle;"></i> <strong>${usuarioNome}</strong></span>
                <span style="color:#cbd5e1; margin:0 4px;">•</span>
                <span style="color:#475569; font-size:0.82rem; font-weight:600; display:inline-flex; align-items:center; gap:4px;"><i data-lucide="calendar" style="width:13px; height:13px; color:#d97706; vertical-align:middle;"></i> ${regDateStr}</span>
            </div>
            ${alteracaoHtml}
        </div>
    `;

    // Itens da Nota
    const itemsList = document.getElementById('viewItemsList');
    if (!itens || itens.length === 0) {
        itemsList.innerHTML = '<div style="text-align:center; padding: 1.5rem; color: #64748b; font-weight: 600;">Nenhum item cadastrado para esta compra.</div>';
    } else {
        itemsList.innerHTML = itens.map(it => {
            const isS = it.tipo === 'servico';
            const label = isS ? 'S' : 'P';
            const color = isS ? '#d97706' : '#059669';
            
            const cc = centrosCusto.find(x => x.id == it.centro_custo_id);
            const ccName = cc ? cc.nome : 'SEM CENTRO DE CUSTO';

            let linkInfo = '';
            if (it.vinculo_veiculo_id) {
                const v = vehicles.find(veh => veh.id == it.vinculo_veiculo_id);
                if (v) linkInfo = `<span class="placa-badge" style="font-size:0.65rem; background:#ecfdf5; color:#047857; border:1px solid #a7f3d0; padding:2px 6px; border-radius:4px; font-weight:700;">🚗 ${v.placa}</span>`;
            } else if (it.vinculo_pessoa) {
                linkInfo = `<span class="placa-badge" style="font-size:0.65rem; background:#ecfdf5; color:#047857; border:1px solid #a7f3d0; padding:2px 6px; border-radius:4px; font-weight:700;">👤 ${it.vinculo_pessoa}</span>`;
            }

            const isStockLinked = (it.estoque === true || it.estoque === 'true');
            const stockAction = isStockLinked ? `
                <span style="color: #1d4ed8; background: #eff6ff; border: 1px solid #bfdbfe; font-size: 0.7rem; font-weight: 800; padding: 2px 8px; border-radius: 4px; display: inline-flex; align-items: center; gap: 4px;">📦 ESTOQUE</span>
            ` : '';

            // Manutenção Vinculada
            const hasMaint = it.maint_control;
            const itemSrvId = it.servico_id || '';
            const itemNormDesc = normOsText(it.produto);
            let isLinkedToOs = false;
            if (linkedOsNum) {
                const osItensByThisCompra = linkedOsItens.filter(osIt => String(osIt.compra_id || '') === String(c.id));
                const matchPool = osItensByThisCompra.length > 0
                    ? osItensByThisCompra
                    : linkedOsItens.filter(osIt => osIt.status && String(osIt.status).toUpperCase() !== 'PENDENTE');
                const poolToUse = matchPool.length > 0 ? matchPool : linkedOsItens;
                if (poolToUse.length > 0) {
                    isLinkedToOs = poolToUse.some(osIt => {
                        if (itemSrvId && osIt.servico_id && String(itemSrvId) === String(osIt.servico_id)) return true;
                        const osNormDesc = normOsText(osIt.descricao);
                        if (!itemNormDesc || !osNormDesc) return false;
                        return itemNormDesc === osNormDesc ||
                            (itemNormDesc.length >= 4 && osNormDesc.length >= 4 && (itemNormDesc.includes(osNormDesc) || osNormDesc.includes(itemNormDesc)));
                    });
                } else {
                    isLinkedToOs = Boolean(hasMaint);
                }
            }
            const osItemBadge = isLinkedToOs
                ? `<span style="color: #4338ca; background: #eef2ff; border: 1px solid #c7d2fe; font-size: 0.7rem; font-weight: 800; padding: 2px 8px; border-radius: 4px; display: inline-flex; align-items: center; gap: 4px;" title="Item vinculado à Ordem de Serviço ${escOsHtml(linkedOsNum)}">📋 ${escOsHtml(linkedOsNum)}</span>`
                : '';
            const typeObj = maintTypes.find(t => t.id == it.maint_tipo_id);
            const actionObj = maintActions.find(a => a.id == it.maint_acao_id);
            const tipoDesc = typeObj ? typeObj.descricao : null;
            const acaoDesc = actionObj ? actionObj.descricao : null;
            const kmVal = it.maint_km ? `${it.maint_km} KM` : null;

            let controleInfo = null;
            if (it.maint_controle === 'KM' && it.maint_intervalo_km) {
                controleInfo = `A cada ${it.maint_intervalo_km} KM`;
            } else if (it.maint_controle === 'DATA' && it.maint_intervalo_meses) {
                controleInfo = `A cada ${it.maint_intervalo_meses} Meses`;
            }

            let garantiaInfo = null;
            if (it.maint_garantia) {
                garantiaInfo = it.maint_meses_garantia ? `${it.maint_meses_garantia} Meses` : 'Sim';
            }

            const qtd = parseFloat(it.quantidade || 0);
            const unit = parseFloat(it.valor_unitario || 0);
            const totalItem = (qtd * unit).toLocaleString('pt-BR', {minimumFractionDigits: 2});

            return `
                <div class="view-item-card" style="background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 1rem 1.2rem; margin-bottom: 0.6rem; box-shadow: 0 1px 3px rgba(0,0,0,0.04);">
                    <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 1rem;">
                        <div style="display: flex; align-items: flex-start; gap: 10px; flex: 1;">
                            <span style="color:${color}; font-weight:900; font-size:0.75rem; border:1px solid ${color}33; width:24px; height:24px; display:inline-flex; align-items:center; justify-content:center; border-radius:6px; background:${color}12; flex-shrink: 0; margin-top: 2px;">${label}</span>
                            <div>
                                <h4 style="font-weight: 800; font-size: 0.95rem; color: #0f172a; margin: 0 0 0.4rem 0; line-height: 1.3;">${it.produto}</h4>
                                <div style="display: flex; gap: 8px; align-items: center; flex-wrap: wrap;">
                                    <span style="font-size: 0.72rem; color: #475569; font-weight: 700; background: #f1f5f9; padding: 2px 8px; border-radius: 4px; border: 1px solid #e2e8f0;">QTD: ${qtd}</span>
                                    <span style="font-size: 0.72rem; color: #475569; font-weight: 700; background: #f1f5f9; padding: 2px 8px; border-radius: 4px; border: 1px solid #e2e8f0;">Unit: R$ ${unit.toLocaleString('pt-BR', {minimumFractionDigits: 2})}</span>
                                    <span style="color: #047857; background: #ecfdf5; border: 1px solid #a7f3d0; font-size: 0.7rem; font-weight: 800; padding: 2px 8px; border-radius: 4px;">${ccName}</span>
                                    ${linkInfo}
                                    ${osItemBadge}
                                    ${stockAction}
                                </div>
                                ${it.observacao ? `
                                    <div style="margin-top: 0.48rem; padding: 0.42rem 0.7rem; border-radius: 8px; background: #fffbeb; border: 1px solid #fde68a; color: #78350f; font-size: 0.76rem; line-height: 1.4; white-space: pre-wrap;">
                                        <strong style="color:#92400e;">Obs.:</strong> ${String(it.observacao).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')}
                                    </div>
                                ` : ''}
                            </div>
                        </div>
                        <div style="text-align: right; flex-shrink: 0;">
                            <span style="font-size: 0.65rem; color: #64748b; font-weight: 800; text-transform: uppercase; display: block; margin-bottom: 2px;">Valor Subtotal</span>
                            <span style="font-weight: 900; color: #047857; font-size: 1.15rem; line-height: 1;">R$ ${totalItem}</span>
                        </div>
                    </div>

                    ${hasMaint ? `
                        <div style="margin-top: 0.8rem; padding: 0.75rem 1rem; background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 10px;">
                            <div style="display:flex; align-items:center; gap:6px; font-weight:800; font-size:0.75rem; color:#047857; margin-bottom: 0.5rem; text-transform: uppercase;">
                                <i data-lucide="wrench" style="width:14px; height:14px; color:#047857;"></i> Manutenção Vinculada
                            </div>
                            <div style="display: flex; flex-wrap: wrap; gap: 8px; align-items: center;">
                                ${tipoDesc ? `<span style="font-size:0.72rem; background:#ffffff; border:1px solid #a7f3d0; padding:3px 10px; border-radius:6px; color:#0f172a; font-weight:700;"><span style="color:#64748b; font-weight:600;">Tipo:</span> ${tipoDesc}</span>` : ''}
                                ${acaoDesc ? `<span style="font-size:0.72rem; background:#ffffff; border:1px solid #a7f3d0; padding:3px 10px; border-radius:6px; color:#0f172a; font-weight:700;"><span style="color:#64748b; font-weight:600;">Ação:</span> ${acaoDesc}</span>` : ''}
                                ${kmVal ? `<span style="font-size:0.72rem; background:#ffffff; border:1px solid #a7f3d0; padding:3px 10px; border-radius:6px; color:#0f172a; font-weight:700;"><span style="color:#64748b; font-weight:600;">KM Execução:</span> ${kmVal}</span>` : ''}
                                ${controleInfo ? `<span style="font-size:0.72rem; background:#fffbeb; border:1px solid #fde68a; padding:3px 10px; border-radius:6px; color:#d97706; font-weight:800;"><span style="color:#b45309; font-weight:600;">Próx. Troca:</span> ${controleInfo}</span>` : ''}
                                ${garantiaInfo ? `<span style="font-size:0.72rem; background:#eff6ff; border:1px solid #bfdbfe; padding:3px 10px; border-radius:6px; color:#1d4ed8; font-weight:800;"><span style="color:#2563eb; font-weight:600;">Garantia:</span> ${garantiaInfo}</span>` : ''}
                            </div>
                        </div>
                    ` : ''}
                </div>
            `;
        }).join('');
    }

    // Custos Adicionais & Descontos
    const adSection = document.getElementById('viewAdicionaisSection');
    const adList = document.getElementById('viewAdicionaisList');
    if (adicionais && adicionais.length > 0) {
        adSection.style.display = 'block';
        adList.innerHTML = adicionais.map(ad => {
            const isDesc = parseFloat(ad.valor || 0) < 0 || (ad.descricao && ad.descricao.includes('[DESCONTO]'));
            const color = isDesc ? '#ef4444' : '#2563eb';
            const bg = isDesc ? '#fef2f2' : '#eff6ff';
            const border = isDesc ? '#fecaca' : '#bfdbfe';
            const valStr = Math.abs(parseFloat(ad.valor || 0)).toLocaleString('pt-BR', {minimumFractionDigits: 2});
            return `
                <div style="display:flex; justify-content:space-between; align-items:center; background:${bg}; border:1px solid ${border}; padding:0.6rem 1rem; border-radius:8px;">
                    <span style="font-weight:700; font-size:0.8rem; color:${color};">${ad.descricao}</span>
                    <span style="font-weight:900; font-size:0.85rem; color:${color};">${isDesc ? '-' : '+'} R$ ${valStr}</span>
                </div>
            `;
        }).join('');
    } else {
        adSection.style.display = 'none';
    }

    // Parcelas
    const parcSection = document.getElementById('viewParcelasSection');
    const parcList = document.getElementById('viewParcelasList');
    if (parcelas && parcelas.length > 0) {
        parcSection.style.display = 'block';
        parcList.innerHTML = parcelas.map((p, idx) => {
            const dateStr = formatCompraDateBR(p.data_vencimento || p.data);
            const valStr = parseFloat(p.valor || 0).toLocaleString('pt-BR', {minimumFractionDigits: 2});
            return `
                <div class="view-parc-badge" style="background: #ecfdf5; border: 1px solid #a7f3d0; padding: 0.75rem 0.6rem; border-radius: 10px; text-align: center;">
                    <p style="font-size:0.65rem; font-weight: 800; color: #047857; text-transform: uppercase; margin: 0 0 2px 0;">PARCELA ${idx + 1}/${parcelas.length}</p>
                    <p style="font-weight: 800; font-size: 0.95rem; color: #0f172a; margin: 2px 0;">R$ ${valStr}</p>
                    <p style="font-size: 0.72rem; font-weight: 700; color: #d97706; margin: 2px 0 0 0;">📅 ${dateStr}</p>
                </div>
            `;
        }).join('');
    } else {
        parcSection.style.display = 'none';
    }

    // Observações
    const obsSection = document.getElementById('viewObsSection');
    if (c.observacoes) {
        obsSection.style.display = 'block';
        document.getElementById('viewObservacoes').innerText = c.observacoes;
    } else {
        obsSection.style.display = 'none';
    }

    // Total
    const totalVal = parseFloat(c.valor_total || 0).toLocaleString('pt-BR', {minimumFractionDigits: 2});
    document.getElementById('viewTotalValue').innerText = `R$ ${totalVal}`;

    // Botão Editar / Bloqueado
    const isIntegrada = c.integrado_financeiro === true || c.integradoFinanceiro === true;
    const btnEdit = document.getElementById('btnEditFromView');
    if (btnEdit) {
        if (isIntegrada) {
            btnEdit.style.background = '#64748b';
            btnEdit.style.cursor = 'not-allowed';
            btnEdit.style.boxShadow = 'none';
            btnEdit.innerHTML = '<i data-lucide="lock" style="width:16px; height:16px;"></i> NOTA INTEGRADA AO FINANCEIRO (BLOQUEADA)';
            btnEdit.onclick = () => {
                alert('⚠️ Esta nota fiscal já está integrada ao setor Financeiro e não pode ser alterada.\n\nPara modificá-la, solicite ao setor Financeiro que exclua o lançamento correspondente para que a nota retorne.');
            };
        } else {
            btnEdit.style.background = '#059669';
            btnEdit.style.cursor = 'pointer';
            btnEdit.style.boxShadow = '0 4px 12px rgba(5,150,105,0.25)';
            btnEdit.innerHTML = '<i data-lucide="edit-3" style="width:16px; height:16px;"></i> EDITAR NOTA';
            btnEdit.onclick = () => {
                closeViewModal();
                window.location.href = `compras.html?editId=${encodeURIComponent(c.id)}`;
            };
        }
    }

    if (window.lucide) lucide.createIcons();
}

// Fechar com ESC específico para o modal de compra na manutenção
document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape') {
        const modal = document.getElementById('viewCompraModal');
        if (modal && modal.classList.contains('active')) {
            e.preventDefault();
            e.stopPropagation();
            closeViewModal();
        }
    }
}, true);

// =============================================================================
// 🕒 HISTÓRICO DE REGISTRO E AUDITORIA DA MANUTENÇÃO (Linha do Tempo Vertical)
// =============================================================================

/** Abre o modal de histórico de alterações da OS com linha do tempo vertical */
async function openMaintHistoryModal(id) {
    let m = (state.manutencoes || []).find(x => x.id === id);
    if (window.supabaseClient) {
        try {
            const { data: fetchedM } = await supabaseClient
                .from('manutencoes')
                .select('*, veiculos(*), fornecedores(*), manutencao_itens(*, manutencao_acoes(*), manutencao_tipos(*))')
                .eq('id', id)
                .maybeSingle();
            if (fetchedM) {
                m = fetchedM;
                const idx = (state.manutencoes || []).findIndex(x => x.id === id);
                if (idx !== -1) state.manutencoes[idx] = fetchedM;
            }
        } catch (fetchErr) {
            console.warn('[Histórico OS] Erro na busca direta:', fetchErr);
        }
    }

    if (!m) {
        showToast('Ordem de serviço não encontrada.', 'error');
        return;
    }

    const modal = document.getElementById('maintHistoryModal');
    if (!modal) return;

    const veh = (state.vehicles || []).find(v => v.id === m.veiculo_id) || m.veiculos;
    const forn = (state.oficinas || []).find(o => o.id === m.oficina_id) || m.fornecedores;
    const items = m.manutencao_itens || [];
    const isConcluido = m.status === 'CONCLUIDO';

    // 1. Preencher Cabeçalho do Modal
    const elPlaca = document.getElementById('maintHistPlaca');
    const elDesc = document.getElementById('maintHistDesc');
    const elOficina = document.getElementById('maintHistOficina');
    const elKm = document.getElementById('maintHistKm');
    const elBadge = document.getElementById('maintHistStatusBadge');
    const elOrigemBadge = document.getElementById('maintHistOrigemBadge');

    if (elPlaca) elPlaca.innerText = veh?.placa || 'Sem Placa';
    if (elOrigemBadge) {
        if (m.numero_nota || m.compra_id) {
            elOrigemBadge.innerText = `COMPRAS / NF #${m.numero_nota || m.compra_id}`;
            elOrigemBadge.style.background = 'rgba(245, 158, 11, 0.12)';
            elOrigemBadge.style.color = '#d97706';
        } else {
            elOrigemBadge.innerText = 'ORDEM DE SERVIÇO';
            elOrigemBadge.style.background = 'rgba(2, 132, 199, 0.12)';
            elOrigemBadge.style.color = '#0284c7';
        }
    }

    const itemsDescList = items.map(i => {
        const acao = (i.manutencao_acoes?.descricao || '').toUpperCase();
        const desc = i.descricao || '';
        return acao ? `${acao}: ${desc}` : desc;
    }).filter(Boolean);

    if (elDesc) {
        elDesc.innerText = itemsDescList.length > 0 
            ? itemsDescList.join(' • ') 
            : (m.descricao || 'Ordem de Serviço de Manutenção');
    }

    if (elOficina) {
        elOficina.innerText = `${forn?.nome ? 'Oficina: ' + forn.nome : 'Oficina não informada'} • Veículo: ${veh?.modelo || '-'}`;
    }

    if (elKm) {
        elKm.innerText = m.km_atual ? `${parseFloat(m.km_atual).toLocaleString('pt-BR')} KM` : 'KM não informado';
    }

    if (elBadge) {
        const st = (m.status || 'PENDENTE').toUpperCase();
        elBadge.innerText = st === 'CONCLUIDO' ? 'CONCLUÍDO' : st;
        elBadge.className = 'status-badge';
        if (st === 'CONCLUIDO') {
            elBadge.style.background = 'rgba(16, 185, 129, 0.12)';
            elBadge.style.color = '#059669';
            elBadge.style.borderColor = 'rgba(16, 185, 129, 0.25)';
        } else if (st === 'AGENDADO') {
            elBadge.style.background = 'rgba(139, 92, 246, 0.12)';
            elBadge.style.color = '#7c3aed';
            elBadge.style.borderColor = 'rgba(139, 92, 246, 0.25)';
        } else {
            elBadge.style.background = 'rgba(245, 158, 11, 0.12)';
            elBadge.style.color = '#d97706';
            elBadge.style.borderColor = 'rgba(245, 158, 11, 0.25)';
        }
    }

    const container = document.getElementById('maintHistTimelineContainer');
    if (container) {
        container.innerHTML = `<div style="text-align:center; padding:2.5rem 1rem; color:#64748b;"><i data-lucide="loader-2" class="spin-animation" style="width:26px; height:26px; vertical-align:middle; margin-bottom:8px; color:#10b981;"></i><br>Carregando histórico e montando a linha do tempo...</div>`;
    }
    if (window.lucide) lucide.createIcons();

    modal.classList.add('active');

    try {
        // 2. Buscar logs de auditoria no Supabase e no localStorage
        const orConditions = [
            `descricao.ilike.%${m.id}%`
        ];
        if (veh?.placa) {
            orConditions.push(`descricao.ilike.%${veh.placa}%`);
        }
        if (m.numero_nota) {
            orConditions.push(`descricao.ilike.%${m.numero_nota}%`);
        }

        let rawDbLogs = [];
        try {
            const { data: fetchedLogs, error: logErr } = await supabaseClient
                .from('logs_atividade')
                .select('*')
                .eq('modulo', 'manutencao')
                .or(orConditions.join(','))
                .order('data_hora', { ascending: false });
            if (!logErr && fetchedLogs) {
                rawDbLogs = fetchedLogs;
            }
        } catch (logEx) {
            console.warn('[Histórico OS] Erro ao buscar logs do Supabase:', logEx);
        }

        // Mesclar com logs locais do localStorage exclusivamente do módulo manutenção
        try {
            const localLogs = JSON.parse(localStorage.getItem('frotalink_audit_logs') || '[]');
            const relevantLocal = localLogs.filter(l => {
                const mod = (l.modulo || '').toLowerCase();
                if (mod !== 'manutencao') return false;
                const d = l.descricao || '';
                return d.includes(m.id) || 
                       (m.numero_nota && d.includes(String(m.numero_nota))) || 
                       (veh?.placa && d.includes(veh.placa));
            });
            relevantLocal.forEach(ll => {
                const alreadyExists = rawDbLogs.some(dl => 
                    dl.id === ll.id || 
                    (dl.data_hora === ll.data_hora && dl.descricao === ll.descricao)
                );
                if (!alreadyExists) {
                    rawDbLogs.push(ll);
                }
            });
        } catch (locErr) {
            console.warn('[Histórico OS] Erro ao buscar logs locais:', locErr);
        }

        // Validação estrita em memória: APENAS logs do módulo manutenção relacionados à OS
        const dbLogs = (rawDbLogs || []).filter(log => {
            const mod = (log.modulo || '').toLowerCase();
            if (mod && mod !== 'manutencao') return false;

            const d = log.descricao || '';
            const dLower = d.toLowerCase();
            // Ignora expressamente logs que pertençam a outros módulos (como saídas de estoque ou abastecimentos)
            if (dLower.includes('saída de estoque') || dLower.includes('saida de estoque') || dLower.includes('abastecimento')) {
                return false;
            }

            if (d.includes(m.id)) return true;
            if (m.numero_nota && d.includes(String(m.numero_nota))) return true;
            if (veh?.placa && d.includes(veh.placa)) return true;
            return false;
        });

        const historyItems = [];

        // 3. BLOCO INICIAL: Criação da OS
        const inclusaoLog = (dbLogs || []).find(log => {
            const act = (log.acao || '').toUpperCase();
            const dUpper = (log.descricao || '').toUpperCase();
            const mod = (log.modulo || '').toLowerCase();
            if (mod && mod !== 'manutencao') return false;
            return (act === 'INCLUSÃO' || act === 'INCLUSAO') && (dUpper.includes('OS') || dUpper.includes('MANUTENÇÃO') || dUpper.includes('MANUTENCAO'));
        });

        const dataCriacao = inclusaoLog 
            ? new Date(inclusaoLog.data_hora || inclusaoLog.created_at) 
            : new Date(m.created_at || m.data || Date.now());

        let autorCriacao = 'Usuário não registrado no log';
        if (inclusaoLog && inclusaoLog.usuario_email) {
            autorCriacao = inclusaoLog.usuario_email;
        } else if (m.created_by && String(m.created_by).includes('@')) {
            autorCriacao = m.created_by;
        } else if (m.compra_id || m.numero_nota) {
            autorCriacao = 'Integrado via Módulo Compras';
        } else {
            autorCriacao = m.created_by || 'Cadastro de OS (Operador)';
        }

        const valorTotalOS = items.reduce((acc, curr) => acc + (parseFloat(curr.valor_pecas) || 0) + (parseFloat(curr.valor_servicos) || 0), 0);

        historyItems.push({
            id: 'init_event',
            date: dataCriacao,
            user: autorCriacao,
            action: 'OS REGISTRADA',
            icon: 'file-plus',
            markerColor: '#10b981',
            badgeBg: 'rgba(16, 185, 129, 0.12)',
            badgeColor: '#059669',
            title: 'Registro Inicial da Ordem de Serviço',
            desc: inclusaoLog ? inclusaoLog.descricao : `Ordem de Serviço registrada para o veículo ${veh?.placa || 'Veículo'} (${veh?.modelo || ''}).`,
            details: [
                { label: 'Veículo', value: `${veh?.placa || '—'} (${veh?.modelo || '—'})` },
                { label: 'Oficina / Fornecedor', value: forn?.nome || '—' },
                { label: 'KM no Momento', value: m.km_atual ? `${parseFloat(m.km_atual).toLocaleString('pt-BR')} KM` : '—' },
                { label: 'Data do Serviço', value: m.data ? new Date(m.data + 'T12:00:00').toLocaleDateString('pt-BR') : '—' },
                { label: 'Qtd. Serviços / Itens', value: items.length > 0 ? `${items.length} item(ns)` : 'Nenhum' },
                { label: 'Valor Estimado', value: valorTotalOS > 0 ? `R$ ${valorTotalOS.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—' }
            ]
        });

        // 4. BLOCO: VÍNCULO COM COMPRAS / NF (se houver)
        if (m.numero_nota || m.compra_id) {
            historyItems.push({
                id: 'nf_compra_event',
                date: new Date(m.created_at || m.data || Date.now()),
                user: 'Sistema / Módulo Compras',
                action: 'VÍNCULO COM COMPRAS / NF',
                icon: 'shopping-cart',
                markerColor: '#f59e0b',
                badgeBg: 'rgba(245, 158, 11, 0.12)',
                badgeColor: '#d97706',
                title: `Vinculado à Nota Fiscal #${m.numero_nota || m.compra_id}`,
                desc: `Manutenção integrada e gerada a partir da Nota de Compra #${m.numero_nota || m.compra_id}.`,
                details: [
                    { label: 'Nota Fiscal', value: `#${m.numero_nota || m.compra_id}` },
                    { label: 'Fornecedor', value: forn?.nome || '—' },
                    { label: 'Origem', value: 'Módulo Compras & Estoque' }
                ]
            });
        }

        // 5. BLOCOS INTERMEDIÁRIOS: Logs gravados em logs_atividade
        if (dbLogs && dbLogs.length > 0) {
            dbLogs.forEach(log => {
                const act = (log.acao || '').toUpperCase();
                const dUpper = (log.descricao || '').toUpperCase();

                if (inclusaoLog && log.id === inclusaoLog.id) return;
                if (act === 'INCLUSÃO' || act === 'INCLUSAO') return;

                let actionName = 'OS ALTERADA';
                let iconName = 'edit-3';
                let markerCol = '#0284c7';
                let bBg = 'rgba(2, 132, 199, 0.12)';
                let bCol = '#0284c7';
                let eventTitle = 'Alteração Cadastral da OS';

                if (dUpper.includes('AJUSTOU MANUALMENTE') || dUpper.includes('PRÓXIMO KM') || dUpper.includes('KM')) {
                    actionName = 'AJUSTE MANUAL DE KM';
                    iconName = 'gauge';
                    markerCol = '#0284c7';
                    bBg = 'rgba(2, 132, 199, 0.12)';
                    bCol = '#0284c7';
                    eventTitle = 'Reajuste da Quilometragem de Troca';
                } else if (act === 'STATUS' || dUpper.includes('STATUS')) {
                    actionName = 'STATUS ALTERADO';
                    iconName = 'refresh-cw';
                    markerCol = '#8b5cf6';
                    bBg = 'rgba(139, 92, 246, 0.12)';
                    bCol = '#7c3aed';
                    eventTitle = 'Mudança no Status da Ordem de Serviço';
                }

                historyItems.push({
                    id: 'log_' + log.id,
                    date: new Date(log.data_hora || log.created_at || Date.now()),
                    user: log.usuario_email || 'Operador',
                    action: actionName,
                    icon: iconName,
                    markerColor: markerCol,
                    badgeBg: bBg,
                    badgeColor: bCol,
                    title: eventTitle,
                    desc: log.descricao || '',
                    details: []
                });
            });
        }

        // 6. AJUSTES MANUAIS DE KM SALVOS DIRETAMENTE NOS ITENS (se não cobertos por log)
        items.forEach((item, idx) => {
            if (item.km_ajustado_manualmente || item.motivo_ajuste_km || item.data_ajuste_km) {
                const itemDesc = item.descricao || 'Item de Manutenção';
                const hasLoggedKm = historyItems.some(h => h.desc && (h.desc.includes(itemDesc) || (item.id && h.desc.includes(item.id))) && (h.action.includes('KM') || h.action.includes('AJUSTE')));
                if (!hasLoggedKm) {
                    const dtAjuste = item.data_ajuste_km ? new Date(item.data_ajuste_km) : new Date(m.updated_at || m.created_at || Date.now());
                    historyItems.push({
                        id: 'km_adj_' + (item.id || idx),
                        date: dtAjuste,
                        user: item.usuario_ajuste_km || 'Operador',
                        action: 'AJUSTE MANUAL DE KM',
                        icon: 'gauge',
                        markerColor: '#0284c7',
                        badgeBg: 'rgba(2, 132, 199, 0.12)',
                        badgeColor: '#0284c7',
                        title: `Ajuste de KM: ${itemDesc}`,
                        desc: item.motivo_ajuste_km ? `Motivo informado: ${item.motivo_ajuste_km}` : 'Quilometragem limite de próxima troca ajustada manualmente.',
                        details: [
                            { label: 'Item / Serviço', value: itemDesc },
                            { label: 'Próxima Troca (KM)', value: item.proxima_troca_km ? `${parseFloat(item.proxima_troca_km).toLocaleString('pt-BR')} KM` : '—' },
                            { label: 'Responsável', value: item.usuario_ajuste_km || '—' }
                        ]
                    });
                }
            }
        });

        // 7. MARCO DE CONCLUSÃO (Reconstrução garantida para OS Concluída)
        if (isConcluido) {
            const hasConclusionEvent = historyItems.some(i => i.action.includes('CONCLUÍD') || i.desc.toUpperCase().includes('CONCLUIDO') || i.desc.toUpperCase().includes('CONCLUÍDO'));
            if (!hasConclusionEvent) {
                const dtConclusao = m.autorizado_em ? new Date(m.autorizado_em) : new Date(m.updated_at || m.data || Date.now());
                let autorConclusao = 'Operador';
                if (m.autorizacao_motivo && m.autorizacao_motivo.includes('por ')) {
                    const mUser = m.autorizacao_motivo.match(/por (.*?)]/);
                    if (mUser && mUser[1]) autorConclusao = mUser[1].trim();
                } else if (m.updated_by) {
                    autorConclusao = m.updated_by;
                }

                const concInfo = getMaintConclusionInfo(m);
                const conclDetails = [
                    { label: 'Situação', value: 'Concluído' },
                    { label: 'Data Conclusão', value: dtConclusao.toLocaleDateString('pt-BR') }
                ];
                if (concInfo) {
                    conclDetails.push({
                        label: 'Cálculo de Troca',
                        value: concInfo.isAtrasado 
                            ? `Troca Realizada com Atraso (${concInfo.kmDiff.toLocaleString('pt-BR')} km)` 
                            : `Troca Realizada no Prazo (${concInfo.kmDiff >= 0 ? '+' : ''}${concInfo.kmDiff.toLocaleString('pt-BR')} km)`
                    });
                    if (concInfo.kmConclusao) {
                        conclDetails.push({
                            label: 'KM Real na Baixa',
                            value: `${concInfo.kmConclusao.toLocaleString('pt-BR')} km`
                        });
                    }
                }
                conclDetails.push({ label: 'Autorização / Motivo', value: m.autorizacao_motivo || 'Conclusão Padrão' });

                historyItems.push({
                    id: 'concluido_event',
                    date: dtConclusao,
                    user: autorConclusao,
                    action: concInfo && concInfo.isAtrasado ? 'CONCLUÍDO (COM ATRASO)' : 'OS CONCLUÍDA',
                    icon: concInfo && concInfo.isAtrasado ? 'alert-triangle' : 'check-circle-2',
                    markerColor: concInfo && concInfo.isAtrasado ? '#ef4444' : '#059669',
                    badgeBg: concInfo && concInfo.isAtrasado ? 'rgba(239, 68, 68, 0.12)' : 'rgba(5, 150, 105, 0.12)',
                    badgeColor: concInfo && concInfo.isAtrasado ? '#ef4444' : '#059669',
                    title: concInfo && concInfo.isAtrasado ? 'Conclusão da OS realizada com Atraso' : 'Conclusão e Baixa da Ordem de Serviço',
                    desc: m.autorizacao_motivo 
                        ? `Ordem de serviço concluída. Informações / Motivo: ${m.autorizacao_motivo}` 
                        : 'Ordem de serviço concluída e baixada com sucesso no sistema.',
                    details: conclDetails
                });
            }
        }

        // 8. ORDENAÇÃO CRONOLÓGICA (Top-down: Mais recente no topo)
        historyItems.sort((a, b) => b.date.getTime() - a.date.getTime());

        // 9. RENDERIZAÇÃO DA TIMELINE
        if (container) {
            container.innerHTML = `
                <div class="v-timeline">
                    ${historyItems.map((item, index) => {
                        const isLatest = index === 0;
                        const dateStr = item.date.toLocaleDateString('pt-BR') + ' às ' + item.date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

                        const detailsHtml = (item.details && item.details.length > 0) ? `
                            <div class="v-timeline-details-grid">
                                ${item.details.map(f => `
                                    <div class="v-timeline-field">
                                        <span class="v-timeline-field-label">${f.label}</span>
                                        <span class="v-timeline-field-value">${f.value}</span>
                                    </div>
                                `).join('')}
                            </div>
                        ` : '';

                        return `
                            <div class="v-timeline-item">
                                <div class="v-timeline-marker" style="border-color:${item.markerColor}; color:${item.markerColor};">
                                    <i data-lucide="${item.icon}" style="width:18px; height:18px;"></i>
                                </div>
                                <div class="v-timeline-card ${isLatest ? 'is-latest' : ''}">
                                    <div class="v-timeline-header">
                                        <span class="v-timeline-badge" style="background:${item.badgeBg}; color:${item.badgeColor};">
                                            <i data-lucide="${item.icon}" style="width:13px; height:13px;"></i>
                                            ${item.action}
                                        </span>
                                        <div style="display:flex; align-items:center; gap:8px;">
                                            <span class="v-timeline-date">
                                                <i data-lucide="clock" style="width:12px; height:12px;"></i> ${dateStr}
                                            </span>
                                            ${isLatest ? `<span class="v-timeline-current-pill"><i data-lucide="check" style="width:11px; height:11px;"></i> Situação Atual</span>` : ''}
                                        </div>
                                    </div>
                                    <div class="v-timeline-title">
                                        ${item.title}
                                    </div>
                                    ${item.desc ? `<div class="v-timeline-desc">${item.desc}</div>` : ''}
                                    ${detailsHtml}
                                    <div class="v-timeline-user">
                                        <i data-lucide="user" style="width:12px; height:12px; opacity:0.8;"></i>
                                        <span>Registrado por: <strong>${item.user}</strong></span>
                                    </div>
                                </div>
                            </div>
                        `;
                    }).join('')}
                </div>
            `;
            if (window.lucide) lucide.createIcons();
        }
    } catch (err) {
        console.error('Erro ao buscar histórico de manutenção:', err);
        if (container) {
            container.innerHTML = `<div style="color:#ef4444; font-size:0.85rem; padding:1.5rem; text-align:center;"><i data-lucide="alert-octagon" style="width:22px; height:22px; vertical-align:middle; margin-bottom:6px;"></i><br>Erro ao carregar histórico da OS: ${err.message}</div>`;
            if (window.lucide) lucide.createIcons();
        }
    }
}

function closeMaintHistoryModal() {
    const modal = document.getElementById('maintHistoryModal');
    if (modal) modal.classList.remove('active');
}

window.openMaintHistoryModal = openMaintHistoryModal;
window.closeMaintHistoryModal = closeMaintHistoryModal;

// Fechar modal de histórico com a tecla ESC
document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape') {
        const modal = document.getElementById('maintHistoryModal');
        if (modal && modal.classList.contains('active')) {
            e.preventDefault();
            e.stopPropagation();
            closeMaintHistoryModal();
        }
    }
}, true);


