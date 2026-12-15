// ==============================================================================
//  admin_condutor.js
//  Gerenciamento do Painel do Condutor dentro do Controle de Acesso (admin.html):
//   1. Vínculo de Usuário <-> Motorista / Prestador
//   2. Configuração Global (Bloqueado / Direto / Com Aprovação)
//   3. Fila de Aprovação de Manutenções e Abastecimentos lançados pelo Condutor
// ==============================================================================
(function (globalScope) {
    'use strict';

    const state = {
        motoristas: [],
        prestadores: [],
        veiculos: [],
        config: null,
        submissions: [],
        currentFilter: 'PENDENTE',
        schemaMissing: false,
        lookupsLoaded: false
    };

    function esc(str) {
        return String(str == null ? '' : str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function fmtMoney(v) {
        return (parseFloat(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    }

    function fmtNum(v, dec = 0) {
        return (parseFloat(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: dec, maximumFractionDigits: dec });
    }

    function fmtDateBR(dateStr) {
        if (!dateStr) return '--';
        const parts = String(dateStr).slice(0, 10).split('-');
        if (parts.length !== 3) return String(dateStr);
        return `${parts[2]}/${parts[1]}/${parts[0]}`;
    }

    function fmtDateTimeBR(iso) {
        if (!iso) return '--';
        const d = new Date(iso);
        if (isNaN(d.getTime())) return String(iso);
        return d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
    }

    function getClient() {
        return globalScope.adminClient || globalScope.authClient;
    }

    function findVehiclePlateForDriver(motoristaId) {
        if (!motoristaId) return '';
        const v = state.veiculos.find(x =>
            String(x.motorista_alocado_id || '') === String(motoristaId) ||
            String(x.motorista_alocado_2_id || '') === String(motoristaId)
        );
        return v ? v.placa : '';
    }

    function populateEntityOptions(prefix) {
        const typeEl = document.getElementById(`${prefix}-condutor-tipo`);
        const selectEl = document.getElementById(`${prefix}-condutor-entity`);
        const filterEl = document.getElementById(`${prefix}-condutor-search`);
        if (!typeEl || !selectEl) return;

        const tipo = typeEl.value || 'motorista';
        const query = (filterEl ? filterEl.value : '').trim().toLowerCase();
        const prevVal = selectEl.dataset.pendingValue || selectEl.value || '';

        let optionsHtml = `<option value="">-- Selecione ${tipo === 'motorista' ? 'o motorista' : 'o prestador'} --</option>`;

        if (tipo === 'motorista') {
            const list = state.motoristas.filter(m => {
                if (!query) return true;
                const plate = findVehiclePlateForDriver(m.id).toLowerCase();
                return (m.nome_completo || '').toLowerCase().includes(query) ||
                       (m.cpf || '').toLowerCase().includes(query) ||
                       plate.includes(query);
            });
            optionsHtml += list.map(m => {
                const plate = findVehiclePlateForDriver(m.id);
                const statusTag = m.status && m.status.toUpperCase() !== 'ATIVO' ? ` [${m.status}]` : '';
                const plateTag = plate ? ` • ${plate}` : '';
                return `<option value="${esc(m.id)}">${esc(m.nome_completo || 'Sem nome')}${esc(plateTag)}${esc(statusTag)}</option>`;
            }).join('');
        } else {
            const list = state.prestadores.filter(p => {
                if (!query) return true;
                return (p.nome_prestador || '').toLowerCase().includes(query) ||
                       (p.placa || '').toLowerCase().includes(query) ||
                       (p.cpf || p.cnpj || '').toLowerCase().includes(query);
            });
            optionsHtml += list.map(p => {
                const plateTag = p.placa ? ` • ${p.placa}` : '';
                const statusTag = p.status && p.status.toUpperCase() !== 'ATIVO' ? ` [${p.status}]` : '';
                return `<option value="${esc(p.id)}">${esc(p.nome_prestador || 'Sem nome')}${esc(plateTag)}${esc(statusTag)}</option>`;
            }).join('');
        }

        selectEl.innerHTML = optionsHtml;
        if (prevVal) {
            selectEl.value = prevVal;
            if (selectEl.value === prevVal) delete selectEl.dataset.pendingValue;
        }
    }

    globalScope.onUserRoleChange = function (prefix) {
        const roleEl = document.getElementById(`${prefix}-role`);
        const wrapEl = document.getElementById(`${prefix}-condutor-link-wrap`);
        if (!roleEl || !wrapEl) return;

        const isCondutor = roleEl.value === 'condutor';
        wrapEl.style.display = isCondutor ? 'block' : 'none';

        if (isCondutor && prefix === 'new') {
            // Pré-selecionar permissões padrão do app se ainda não houver nada marcado no bloco condutor
            const painelCb = document.getElementById('new-condutor_painel-view');
            if (painelCb && !painelCb.checked) {
                ['condutor_painel', 'condutor_manutencao', 'condutor_abastecimento', 'condutor_financeiro'].forEach(key => {
                    const cb = document.getElementById(`new-${key}-view`);
                    if (cb) {
                        cb.checked = true;
                        if (typeof globalScope.toggleRowPerms === 'function') globalScope.toggleRowPerms('new', key);
                    }
                });
                const content = document.getElementById('content-new-condutor');
                const chevron = document.getElementById('chevron-new-condutor');
                if (content) content.style.display = 'block';
                if (chevron) chevron.style.transform = 'rotate(180deg)';
            }
        }
        populateEntityOptions(prefix);
    };

    globalScope.onCondutorTipoChange = function (prefix) {
        const selectEl = document.getElementById(`${prefix}-condutor-entity`);
        if (selectEl) {
            selectEl.value = '';
            delete selectEl.dataset.pendingValue;
        }
        populateEntityOptions(prefix);
    };

    globalScope.filterCondutorEntitySelect = function (prefix) {
        populateEntityOptions(prefix);
    };

    globalScope.onCondutorEntityPicked = function (prefix) {
        const typeEl = document.getElementById(`${prefix}-condutor-tipo`);
        const selectEl = document.getElementById(`${prefix}-condutor-entity`);
        const nomeEl = document.getElementById(`${prefix}-nome`);
        if (!typeEl || !selectEl || !nomeEl || !selectEl.value) return;

        if (!nomeEl.value.trim()) {
            if (typeEl.value === 'motorista') {
                const m = state.motoristas.find(x => String(x.id) === String(selectEl.value));
                if (m?.nome_completo) nomeEl.value = m.nome_completo;
            } else {
                const p = state.prestadores.find(x => String(x.id) === String(selectEl.value));
                if (p?.nome_prestador) nomeEl.value = p.nome_prestador;
            }
        }
    };

    globalScope.setCondutorLinkValues = function (prefix, user) {
        const roleEl = document.getElementById(`${prefix}-role`);
        const wrapEl = document.getElementById(`${prefix}-condutor-link-wrap`);
        const tipoEl = document.getElementById(`${prefix}-condutor-tipo`);
        const selectEl = document.getElementById(`${prefix}-condutor-entity`);
        const searchEl = document.getElementById(`${prefix}-condutor-search`);

        if (searchEl) searchEl.value = '';
        const hasMoto = !!(user && user.motorista_id);
        const hasPrest = !!(user && user.prestador_id);

        if (tipoEl) tipoEl.value = hasPrest && !hasMoto ? 'prestador' : 'motorista';
        if (selectEl) {
            const targetId = hasPrest && !hasMoto ? user.prestador_id : (user?.motorista_id || '');
            selectEl.dataset.pendingValue = targetId;
            selectEl.value = targetId;
        }

        const showWrap = (roleEl && roleEl.value === 'condutor') || hasMoto || hasPrest;
        if (wrapEl) wrapEl.style.display = showWrap ? 'block' : 'none';
        populateEntityOptions(prefix);
    };

    globalScope.getCondutorLinkValues = function (prefix) {
        const roleEl = document.getElementById(`${prefix}-role`);
        const tipoEl = document.getElementById(`${prefix}-condutor-tipo`);
        const selectEl = document.getElementById(`${prefix}-condutor-entity`);
        const role = roleEl ? roleEl.value : 'user';
        const val = selectEl ? (selectEl.value || null) : null;
        if (role !== 'condutor' && !val) {
            return { motorista_id: null, prestador_id: null };
        }
        const tipo = tipoEl ? tipoEl.value : 'motorista';
        return {
            motorista_id: tipo === 'motorista' ? val : null,
            prestador_id: tipo === 'prestador' ? val : null
        };
    };

    globalScope.getCondutorUserDisplayLabel = function (user) {
        if (!user) return '';
        if (user.motorista_id) {
            const m = state.motoristas.find(x => String(x.id) === String(user.motorista_id));
            const plate = findVehiclePlateForDriver(user.motorista_id);
            const name = m ? m.nome_completo : 'Motorista vinculado';
            return `<div style="font-size:0.72rem; color:#38bdf8; margin-top:2px;">🚗 ${esc(name)}${plate ? ` (${esc(plate)})` : ''}</div>`;
        }
        if (user.prestador_id) {
            const p = state.prestadores.find(x => String(x.id) === String(user.prestador_id));
            const name = p ? p.nome_prestador : 'Prestador vinculado';
            const plate = p?.placa || '';
            return `<div style="font-size:0.72rem; color:#38bdf8; margin-top:2px;">🚚 ${esc(name)}${plate ? ` (${esc(plate)})` : ''}</div>`;
        }
        if (user.role === 'condutor') {
            return `<div style="font-size:0.72rem; color:#f59e0b; margin-top:2px;">⚠️ Sem motorista/prestador vinculado</div>`;
        }
        return '';
    };

    async function loadLookupsAndBadge() {
        const client = getClient();
        if (!client) return;

        try {
            const [motRes, presRes, veiRes] = await Promise.all([
                client.from('motoristas').select('id, nome_completo, cpf, status').order('nome_completo'),
                client.from('com_prestadores').select('id, nome_prestador, placa, cpf, cnpj, status').order('nome_prestador'),
                client.from('veiculos').select('id, placa, modelo, motorista_alocado_id, motorista_alocado_2_id, status')
            ]);

            state.motoristas = motRes.data || [];
            state.prestadores = presRes.data || [];
            state.veiculos = veiRes.data || [];
            state.lookupsLoaded = true;

            populateEntityOptions('new');
            populateEntityOptions('edit');

            if (Array.isArray(globalScope.allUsers) && typeof globalScope.renderUsersTable === 'function') {
                globalScope.renderUsersTable(globalScope.allUsers);
            }
        } catch (err) {
            console.warn('[admin_condutor] Erro ao carregar cadastros:', err);
        }

        await refreshPendingBadge();
    }
    globalScope.loadAdminCondutorLookupsAndBadge = loadLookupsAndBadge;

    async function refreshPendingBadge() {
        const client = getClient();
        const badgeEl = document.getElementById('adminCondutorPendingBadge');
        if (!client || !badgeEl) return;

        try {
            const { count, error } = await client
                .from('condutor_lancamentos_pendentes')
                .select('id', { count: 'exact', head: true })
                .eq('status', 'PENDENTE');

            if (error) {
                badgeEl.style.display = 'none';
                return;
            }
            const total = count || 0;
            if (total > 0) {
                badgeEl.textContent = total;
                badgeEl.style.display = 'inline-flex';
            } else {
                badgeEl.style.display = 'none';
            }
        } catch (_) {
            badgeEl.style.display = 'none';
        }
    }

    async function loadGlobalConfig() {
        const client = getClient();
        if (!client) return;

        const schemaAlert = document.getElementById('condutorSchemaAlert');
        const configStatus = document.getElementById('condutorConfigStatus');
        try {
            const { data, error } = await client
                .from('condutor_config')
                .select('*')
                .order('created_at', { ascending: true })
                .limit(1);

            if (error) {
                if (error.code === '42P01' || String(error.message || '').includes('does not exist')) {
                    state.schemaMissing = true;
                    if (schemaAlert) schemaAlert.style.display = 'flex';
                    return;
                }
                throw error;
            }

            state.schemaMissing = false;
            if (schemaAlert) schemaAlert.style.display = 'none';

            state.config = (data && data[0]) || {
                manutencao_modo: 'aprovacao',
                abastecimento_modo: 'aprovacao'
            };

            applyConfigRadioUI('manutencao', state.config.manutencao_modo || 'aprovacao');
            applyConfigRadioUI('abastecimento', state.config.abastecimento_modo || 'aprovacao');

            if (configStatus && state.config.updated_at) {
                configStatus.textContent = `Atualizado em ${fmtDateTimeBR(state.config.updated_at)}${state.config.updated_by ? ` por ${state.config.updated_by}` : ''}`;
            }
        } catch (err) {
            console.warn('[admin_condutor] Erro ao carregar condutor_config:', err);
        }
    }

    function applyConfigRadioUI(kind, value) {
        document.querySelectorAll(`input[name="cfg_${kind}_modo"]`).forEach(radio => {
            radio.checked = radio.value === value;
            const card = radio.closest('.condutor-mode-option');
            if (card) card.classList.toggle('active', radio.checked);
        });
    }

    globalScope.selectCondutorGlobalMode = function (kind, value) {
        applyConfigRadioUI(kind, value);
    };

    globalScope.saveCondutorGlobalConfig = async function () {
        const client = getClient();
        if (!client) return;

        const maintMode = document.querySelector('input[name="cfg_manutencao_modo"]:checked')?.value || 'aprovacao';
        const fuelMode = document.querySelector('input[name="cfg_abastecimento_modo"]:checked')?.value || 'aprovacao';

        const btn = document.getElementById('btnSaveCondutorConfig');
        const origHtml = btn ? btn.innerHTML : '';
        if (btn) {
            btn.disabled = true;
            btn.innerHTML = 'Salvando...';
        }

        try {
            const payload = {
                empresa_id: globalScope.currentEmpresaId || state.config?.empresa_id || null,
                manutencao_modo: maintMode,
                abastecimento_modo: fuelMode,
                updated_by: globalScope.currentUser?.email || 'admin',
                updated_at: new Date().toISOString()
            };

            let res;
            if (state.config && state.config.id) {
                res = await client
                    .from('condutor_config')
                    .update(payload)
                    .eq('id', state.config.id)
                    .select()
                    .single();
            } else {
                res = await client
                    .from('condutor_config')
                    .insert([payload])
                    .select()
                    .single();
            }

            if (res.error) throw res.error;
            state.config = res.data;

            const statusEl = document.getElementById('condutorConfigStatus');
            if (statusEl) {
                statusEl.textContent = `✅ Regras salvas em ${fmtDateTimeBR(state.config.updated_at)}`;
            }
        } catch (err) {
            alert('Erro ao salvar regras globais (verifique se executou sql/60_painel_condutor.sql): ' + err.message);
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = origHtml;
                if (globalScope.lucide) globalScope.lucide.createIcons();
            }
        }
    };

    async function loadSubmissions() {
        const client = getClient();
        const listEl = document.getElementById('condutorApprovalList');
        if (!client || !listEl) return;

        listEl.innerHTML = '<div style="text-align:center; padding:2rem; color:var(--text-muted);">Carregando lançamentos dos condutores...</div>';

        try {
            let q = client
                .from('condutor_lancamentos_pendentes')
                .select('*')
                .order('created_at', { ascending: false })
                .limit(200);

            if (state.currentFilter !== 'TODOS') {
                q = q.eq('status', state.currentFilter);
            }

            const { data, error } = await q;
            if (error) {
                if (error.code === '42P01' || String(error.message || '').includes('does not exist')) {
                    listEl.innerHTML = '<div style="text-align:center; padding:2rem; color:#f59e0b;">Execute a migration <code>sql/60_painel_condutor.sql</code> no Supabase para ativar a fila de aprovação.</div>';
                    return;
                }
                throw error;
            }

            state.submissions = data || [];
            renderSubmissions();
            await refreshPendingBadge();
        } catch (err) {
            listEl.innerHTML = `<div style="text-align:center; padding:2rem; color:#f87171;">Erro ao carregar fila: ${esc(err.message)}</div>`;
        }
    }

    globalScope.filterCondutorSubmissions = function (statusFilter) {
        state.currentFilter = statusFilter;
        document.querySelectorAll('.condutor-queue-filter').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.status === statusFilter);
        });
        loadSubmissions();
    };

    function renderSubmissions() {
        const listEl = document.getElementById('condutorApprovalList');
        if (!listEl) return;

        if (!state.submissions.length) {
            const labelMap = {
                PENDENTE: 'Nenhum lançamento aguardando aprovação.',
                APROVADO: 'Nenhum lançamento aprovado encontrado.',
                REJEITADO: 'Nenhum lançamento rejeitado encontrado.',
                TODOS: 'Nenhum lançamento enviado pelos condutores ainda.'
            };
            listEl.innerHTML = `
                <div class="empty-state" style="padding:2.5rem 1rem;">
                    <div class="empty-state-icon">📋</div>
                    <p>${esc(labelMap[state.currentFilter] || 'Sem registros.')}</p>
                </div>`;
            return;
        }

        listEl.innerHTML = state.submissions.map(item => {
            const p = item.payload || {};
            const isFuel = item.tipo === 'ABASTECIMENTO';
            const tipoBadge = isFuel
                ? '<span class="badge" style="background:rgba(16,185,129,0.16); color:#34d399; border:1px solid rgba(16,185,129,0.3);">⛽ Abastecimento</span>'
                : '<span class="badge" style="background:rgba(245,158,11,0.16); color:#fbbf24; border:1px solid rgba(245,158,11,0.3);">🔧 Manutenção</span>';

            let statusBadge = '<span class="badge" style="background:rgba(245,158,11,0.15); color:#fbbf24;">⏳ Pendente</span>';
            if (item.status === 'APROVADO') {
                statusBadge = '<span class="badge badge-active">✅ Aprovado</span>';
            } else if (item.status === 'REJEITADO') {
                statusBadge = '<span class="badge badge-inactive">❌ Rejeitado</span>';
            }

            const detailsHtml = isFuel ? `
                <div><strong>Posto:</strong> ${esc(p.posto_nome || 'Não informado')} ${p.cidade_posto ? `(${esc(p.cidade_posto)}${p.estado_posto ? '/' + esc(p.estado_posto) : ''})` : ''}</div>
                <div><strong>Combustível:</strong> ${esc(p.tipo_combustivel || '--')} • <strong>Qtd:</strong> ${fmtNum(p.litros, 3)} • <strong>Unitário:</strong> ${fmtMoney(p.valor_unitario)}</div>
                <div><strong>Horário:</strong> ${esc(p.horario || '--')}</div>
            ` : `
                <div><strong>Oficina / Fornecedor:</strong> ${esc(p.oficina_nome || 'Não informada')}</div>
                <div><strong>Serviço:</strong> ${esc(p.descricao || '--')} ${p.acao_nome ? `(${esc(p.acao_nome)})` : ''}</div>
                <div><strong>Peças:</strong> ${fmtMoney(p.valor_pecas)} • <strong>Serviços:</strong> ${fmtMoney(p.valor_servicos)}${p.numero_nf ? ` • <strong>Nota/Recibo:</strong> ${esc(p.numero_nf)}` : ''}</div>
            `;

            const obsHtml = p.observacoes
                ? `<div style="margin-top:0.35rem; font-size:0.78rem; color:var(--text-muted);"><strong>Obs:</strong> ${esc(p.observacoes)}</div>`
                : '';

            const decisionHtml = item.status !== 'PENDENTE'
                ? `<div style="margin-top:0.5rem; font-size:0.75rem; color:var(--text-muted);">
                        ${item.analisado_por ? `Analisado por <strong>${esc(item.analisado_por)}</strong> em ${fmtDateTimeBR(item.analisado_em)}` : ''}
                        ${item.motivo_rejeicao ? `<div style="color:#f87171; margin-top:2px;">Motivo: ${esc(item.motivo_rejeicao)}</div>` : ''}
                   </div>`
                : `
                    <div style="display:flex; gap:0.5rem; flex-wrap:wrap; margin-top:0.75rem;">
                        <button type="button" class="btn btn-primary" style="padding:0.45rem 0.9rem; font-size:0.78rem; background:#10b981;" onclick="approveCondutorSubmission('${esc(item.id)}')">
                            <i data-lucide="check" style="width:14px;"></i> Aprovar e Lançar
                        </button>
                        <button type="button" class="btn btn-secondary" style="padding:0.45rem 0.9rem; font-size:0.78rem; color:#f87171; border-color:rgba(239,68,68,0.35);" onclick="rejectCondutorSubmission('${esc(item.id)}')">
                            <i data-lucide="x" style="width:14px;"></i> Rejeitar
                        </button>
                    </div>
                `;

            return `
                <div style="padding:1rem 1.15rem; border-radius:12px; border:1px solid var(--border-card); background:rgba(255,255,255,0.025); margin-bottom:0.85rem;">
                    <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:0.75rem; flex-wrap:wrap; margin-bottom:0.55rem;">
                        <div style="display:flex; align-items:center; gap:0.5rem; flex-wrap:wrap;">
                            ${tipoBadge}
                            ${statusBadge}
                            <strong style="font-size:0.9rem; color:var(--text-main);">${esc(item.placa || 'SEM PLACA')}</strong>
                            <span style="font-size:0.8rem; color:var(--text-muted);">• ${esc(item.solicitante_nome || item.solicitante_email || 'Condutor')}</span>
                        </div>
                        <div style="text-align:right;">
                            <div style="font-size:1rem; font-weight:800; color:#34d399;">${fmtMoney(item.valor_total)}</div>
                            <div style="font-size:0.73rem; color:var(--text-muted);">${fmtDateBR(item.data_evento)} • ${fmtNum(item.km_atual)} km</div>
                        </div>
                    </div>
                    <div style="font-size:0.8rem; color:var(--text-main); line-height:1.55;">
                        ${detailsHtml}
                        ${obsHtml}
                    </div>
                    ${decisionHtml}
                </div>
            `;
        }).join('');

        if (globalScope.lucide) globalScope.lucide.createIcons();
    }

    globalScope.approveCondutorSubmission = async function (id) {
        const client = getClient();
        const item = state.submissions.find(s => String(s.id) === String(id));
        if (!client || !item) return;

        if (!confirm(`Confirmar aprovação e envio oficial deste registro de ${item.tipo === 'ABASTECIMENTO' ? 'Abastecimento' : 'Manutenção'} (${item.placa || ''})?`)) {
            return;
        }

        try {
            const p = item.payload || {};
            let officialId = null;

            if (item.tipo === 'ABASTECIMENTO') {
                const newId = (globalScope.crypto && globalScope.crypto.randomUUID)
                    ? globalScope.crypto.randomUUID()
                    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
                const obsPrefix = '[Via App Condutor]';
                const obsFinal = p.observacoes ? `${obsPrefix} ${p.observacoes}` : obsPrefix;

                const fuelPayload = {
                    id: newId,
                    veiculo_id: item.veiculo_id || p.veiculo_id,
                    motorista_id: item.motorista_id || p.motorista_id || null,
                    data: item.data_evento || p.data,
                    horario: p.horario || '12:00',
                    km_atual: parseFloat(item.km_atual ?? p.km_atual) || 0,
                    litros: parseFloat(p.litros) || 0,
                    valor_unitario: parseFloat(p.valor_unitario) || 0,
                    valor_subtotal: parseFloat(p.valor_subtotal ?? item.valor_total) || 0,
                    valor_desconto: parseFloat(p.valor_desconto) || 0,
                    valor_total: parseFloat(item.valor_total ?? p.valor_total) || 0,
                    posto_id: p.posto_id || null,
                    categoria_id: p.categoria_id || null,
                    cidade_posto: p.cidade_posto || null,
                    estado_posto: p.estado_posto || null,
                    tipo_combustivel: p.tipo_combustivel || '',
                    observacoes: obsFinal,
                    importacao_id: null,
                    empresa_id: item.empresa_id || globalScope.currentEmpresaId || null
                };

                const { error: fuelErr } = await client.from('abastecimentos').insert([fuelPayload]);
                if (fuelErr) throw fuelErr;
                officialId = newId;
            } else {
                const total = parseFloat(item.valor_total ?? ((parseFloat(p.valor_pecas) || 0) + (parseFloat(p.valor_servicos) || 0))) || 0;
                const obsDesc = [p.descricao, p.observacoes].filter(Boolean).join(' — ');
                const headerPayload = {
                    veiculo_id: item.veiculo_id || p.veiculo_id,
                    motorista_id: item.motorista_id || p.motorista_id || null,
                    data: item.data_evento || p.data,
                    km_atual: parseFloat(item.km_atual ?? p.km_atual) || 0,
                    oficina_id: p.oficina_id || null,
                    tipo_id: p.tipo_id || null,
                    valor_total: total,
                    numero_nf: p.numero_nf || null,
                    descricao: obsDesc || 'Serviço Via App Condutor',
                    origem: 'Via App Condutor',
                    status: 'CONCLUIDO',
                    empresa_id: item.empresa_id || globalScope.currentEmpresaId || null
                };

                const { data: newHeader, error: hErr } = await client
                    .from('manutencoes')
                    .insert([headerPayload])
                    .select()
                    .single();
                if (hErr) throw hErr;
                officialId = newHeader.id;

                const kmAtualNum = parseFloat(item.km_atual ?? p.km_atual) || 0;
                const intKm = parseFloat(p.intervalo_km) || null;
                const proxKm = (p.controle_proxima_troca === 'KM' && intKm) ? (kmAtualNum + intKm) : null;

                const itemPayload = {
                    manutencao_id: newHeader.id,
                    servico_id: p.servico_id || null,
                    descricao: p.descricao || 'Serviço informado pelo condutor',
                    acao_id: p.acao_id || null,
                    valor_pecas: parseFloat(p.valor_pecas) || 0,
                    valor_servicos: parseFloat(p.valor_servicos) || 0,
                    controle_proxima_troca: p.controle_proxima_troca || 'NENHUMA',
                    intervalo_km: intKm,
                    proxima_troca_km: proxKm,
                    possui_garantia: false
                };

                const { error: iErr } = await client.from('manutencao_itens').insert([itemPayload]);
                if (iErr) throw iErr;

                if (proxKm) {
                    await client.from('manutencoes').update({
                        proxima_troca_km: proxKm,
                        controle_proxima_troca: 'KM'
                    }).eq('id', newHeader.id);
                }
            }

            const { error: updErr } = await client
                .from('condutor_lancamentos_pendentes')
                .update({
                    status: 'APROVADO',
                    registro_oficial_id: String(officialId || ''),
                    analisado_por: globalScope.currentUser?.email || 'admin',
                    analisado_em: new Date().toISOString(),
                    updated_at: new Date().toISOString()
                })
                .eq('id', id);

            if (updErr) throw updErr;

            await loadSubmissions();
        } catch (err) {
            alert('Erro ao aprovar lançamento: ' + err.message);
        }
    };

    globalScope.rejectCondutorSubmission = async function (id) {
        const client = getClient();
        if (!client) return;

        const motivo = prompt('Informe o motivo da rejeição para o condutor (opcional):');
        if (motivo === null) return;

        try {
            const { error } = await client
                .from('condutor_lancamentos_pendentes')
                .update({
                    status: 'REJEITADO',
                    motivo_rejeicao: motivo.trim() || 'Não aprovado pela gestão.',
                    analisado_por: globalScope.currentUser?.email || 'admin',
                    analisado_em: new Date().toISOString(),
                    updated_at: new Date().toISOString()
                })
                .eq('id', id);

            if (error) throw error;
            await loadSubmissions();
        } catch (err) {
            alert('Erro ao rejeitar lançamento: ' + err.message);
        }
    };

    globalScope.initAdminCondutorTab = async function () {
        if (!state.lookupsLoaded) {
            await loadLookupsAndBadge();
        }
        await Promise.all([loadGlobalConfig(), loadSubmissions()]);
    };
})(window);
