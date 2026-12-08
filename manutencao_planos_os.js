// ==============================================================================
//  manutencao_planos_os.js
//  Planos de Manutenção (ex: "Plano Verde") + Emissão de Ordens de Serviço (O.S.)
// ==============================================================================
(function () {
    const posState = {
        planos: [],
        ordensServico: [],
        schemaMissing: false,
        planosSearchQuery: '',
        osSearchQuery: '',
        osStatusFilter: 'TODOS',
        editingPlanoId: null,
        editingOsId: null,
        planoDraftItems: [],
        osDraftItems: [],
        selectedOsPlanIds: []
    };

    const PLANO_COLORS = [
        { hex: '#10b981', name: 'Verde' },
        { hex: '#3b82f6', name: 'Azul' },
        { hex: '#f59e0b', name: 'Âmbar' },
        { hex: '#8b5cf6', name: 'Roxo' },
        { hex: '#ef4444', name: 'Vermelho' },
        { hex: '#06b6d4', name: 'Ciano' },
        { hex: '#64748b', name: 'Cinza' }
    ];

    const OS_STATUS_META = {
        ABERTA: { label: 'ABERTA', bg: 'rgba(59, 130, 246, 0.14)', color: '#2563eb', border: 'rgba(59, 130, 246, 0.35)' },
        EM_EXECUCAO: { label: 'EM EXECUÇÃO', bg: 'rgba(245, 158, 11, 0.15)', color: '#d97706', border: 'rgba(245, 158, 11, 0.38)' },
        FATURADA: { label: 'FATURADA', bg: 'rgba(16, 185, 129, 0.15)', color: '#059669', border: 'rgba(16, 185, 129, 0.38)' },
        CANCELADA: { label: 'CANCELADA', bg: 'rgba(239, 68, 68, 0.14)', color: '#dc2626', border: 'rgba(239, 68, 68, 0.35)' }
    };

    function getSb() {
        return (typeof window.getMaintSupabase === 'function' ? window.getMaintSupabase() : null) || window.supabaseClient || null;
    }

    function getMState() {
        return window.maintState || { vehicles: [], oficinas: [], acoes: [], tipos: [], servicos: [] };
    }

    function notify(msg, type = 'success') {
        if (typeof window.maintShowToast === 'function') {
            window.maintShowToast(msg, type);
        } else {
            alert(msg);
        }
    }

    function esc(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function norm(str) {
        return String(str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    }

    function formatDateBR(dateStr) {
        if (!dateStr) return '-';
        const clean = String(dateStr).split('T')[0];
        const parts = clean.split('-');
        if (parts.length !== 3) return dateStr;
        return `${parts[2]}/${parts[1]}/${parts[0]}`;
    }

    function formatKM(val) {
        const n = parseFloat(val);
        if (!Number.isFinite(n) || n <= 0) return '-';
        return n.toLocaleString('pt-BR') + ' km';
    }

    function isSchemaMissingError(err) {
        const msg = String(err?.message || err?.details || '').toLowerCase();
        const code = String(err?.code || '').toUpperCase();
        return code === '42P01' || code === 'PGRST205' ||
            (msg.includes('relation') && msg.includes('does not exist')) ||
            msg.includes('manutencao_planos') ||
            msg.includes('manutencao_ordens_servico');
    }

    function getSchemaWarningHtml() {
        return `
            <div style="background: rgba(245, 158, 11, 0.12); border: 1px solid rgba(245, 158, 11, 0.35); color: #b45309; padding: 0.9rem 1.1rem; border-radius: 12px; margin-bottom: 1rem; font-size: 0.84rem; font-weight: 600; display: flex; align-items: center; gap: 0.6rem;">
                <i data-lucide="alert-triangle" style="width: 18px; height: 18px; flex-shrink: 0;"></i>
                <span>Tabelas de Planos e O.S. ainda não criadas no Supabase. Execute o script <strong>sql/57_manutencao_planos_os.sql</strong> no SQL Editor e recarregue a página.</span>
            </div>
        `;
    }

    function getPreventivaTipoId() {
        const ms = getMState();
        const prev = (ms.tipos || []).find(t => (t.descricao || '').toUpperCase().includes('PREVENTIV'));
        return prev ? prev.id : (ms.tipos?.[0]?.id || '');
    }

    function findLookupName(list, id, fallback = '-') {
        if (!id) return fallback;
        const found = (list || []).find(x => String(x.id) === String(id));
        return found ? (found.descricao || found.nome || fallback) : fallback;
    }

    // --------------------------------------------------------------------------
    //  CARREGAMENTO DE DADOS
    // --------------------------------------------------------------------------
    window.loadPlanosAndOSData = async function () {
        const sb = getSb();
        if (!sb) return;
        posState.schemaMissing = false;

        try {
            const [planosRes, osRes] = await Promise.all([
                sb.from('manutencao_planos')
                    .select('*, manutencao_plano_itens(*)')
                    .order('nome', { ascending: true }),
                sb.from('manutencao_ordens_servico')
                    .select('*, manutencao_os_itens(*)')
                    .order('numero_seq', { ascending: false })
            ]);

            if (planosRes.error && isSchemaMissingError(planosRes.error)) {
                posState.schemaMissing = true;
                posState.planos = [];
                posState.ordensServico = [];
                renderPlanosView();
                renderOSView();
                return;
            }
            if (osRes.error && isSchemaMissingError(osRes.error)) {
                posState.schemaMissing = true;
                posState.planos = [];
                posState.ordensServico = [];
                renderPlanosView();
                renderOSView();
                return;
            }

            posState.planos = (planosRes.data || []).map(p => ({
                ...p,
                itens: [...(p.manutencao_plano_itens || [])].sort((a, b) => (a.ordem || 0) - (b.ordem || 0))
            }));

            posState.ordensServico = (osRes.data || []).map(os => ({
                ...os,
                itens: [...(os.manutencao_os_itens || [])].sort((a, b) => (a.ordem || 0) - (b.ordem || 0))
            }));
        } catch (err) {
            console.warn('[Planos/O.S.] Aviso ao carregar:', err);
        }

        renderPlanosView();
        renderOSView();
    };

    // --------------------------------------------------------------------------
    //  ABA PLANOS DE MANUTENÇÃO
    // --------------------------------------------------------------------------
    window.filterPlanosView = function (query) {
        posState.planosSearchQuery = query || '';
        renderPlanosView();
    };

    window.renderPlanosView = function () {
        const grid = document.getElementById('planosGrid');
        const countBadge = document.getElementById('planosTotalBadge');
        if (!grid) return;

        if (posState.schemaMissing) {
            if (countBadge) countBadge.textContent = '0 planos';
            grid.innerHTML = `<div style="grid-column: 1 / -1;">${getSchemaWarningHtml()}</div>`;
            if (window.lucide) lucide.createIcons();
            return;
        }

        const q = norm(posState.planosSearchQuery);
        const filtered = posState.planos.filter(p => {
            if (!q) return true;
            const itemNames = (p.itens || []).map(it => `${it.descricao} ${findLookupName(getMState().acoes, it.acao_id, '')}`).join(' ');
            return norm(`${p.nome} ${p.descricao || ''} ${itemNames}`).includes(q);
        });

        if (countBadge) {
            countBadge.textContent = `${posState.planos.length} ${posState.planos.length === 1 ? 'plano' : 'planos'}`;
        }

        if (filtered.length === 0) {
            grid.innerHTML = `
                <div style="grid-column: 1 / -1; text-align: center; padding: 3rem 1.5rem; background: var(--bg-card); border: 1px dashed var(--border-card); border-radius: 16px; color: var(--text-muted);">
                    <i data-lucide="clipboard-list" style="width: 36px; height: 36px; opacity: 0.45; margin-bottom: 0.6rem;"></i>
                    <div style="font-weight: 700; font-size: 1rem; margin-bottom: 0.3rem;">${q ? 'Nenhum plano encontrado para essa busca' : 'Nenhum plano cadastrado ainda'}</div>
                    <div style="font-size: 0.82rem; margin-bottom: 1rem;">Crie planos reutilizáveis como "Plano Verde" vinculando seus serviços e ações (Troca, Verificação, Revisão...).</div>
                    ${!q ? `<button type="button" class="btn-plus" onclick="openPlanoModal()" style="margin: 0 auto;"><i data-lucide="plus" style="width:15px;"></i> Criar Primeiro Plano</button>` : ''}
                </div>
            `;
            if (window.lucide) lucide.createIcons();
            return;
        }

        const ms = getMState();
        grid.innerHTML = filtered.map(plano => {
            const color = plano.cor || '#10b981';
            const itens = plano.itens || [];
            const previewItems = itens.slice(0, 6);
            const extraCount = Math.max(0, itens.length - previewItems.length);

            const itemsHtml = previewItems.length > 0
                ? previewItems.map(it => {
                    const acaoNome = findLookupName(ms.acoes, it.acao_id, 'SERVIÇO');
                    return `
                        <div class="plano-card-item-row">
                            <span class="plano-card-item-desc" title="${esc(it.descricao)}">${esc(it.descricao)}</span>
                            <span class="plano-card-acao-badge">${esc(acaoNome)}</span>
                        </div>
                    `;
                }).join('')
                : '<div style="font-size: 0.78rem; color: var(--text-muted); font-style: italic; padding: 0.4rem 0;">Sem serviços vinculados.</div>';

            return `
                <div class="plano-card">
                    <div class="plano-card-topbar" style="background: ${esc(color)};"></div>
                    <div class="plano-card-body">
                        <div class="plano-card-header">
                            <div style="min-width: 0;">
                                <div style="display: flex; align-items: center; gap: 0.5rem;">
                                    <span class="plano-color-dot" style="background: ${esc(color)};"></span>
                                    <h3 class="plano-card-title">${esc(plano.nome)}</h3>
                                </div>
                                ${plano.descricao ? `<p class="plano-card-desc">${esc(plano.descricao)}</p>` : ''}
                            </div>
                            <span class="plano-items-count">${itens.length} ${itens.length === 1 ? 'serviço' : 'serviços'}</span>
                        </div>

                        <div class="plano-card-items-list">
                            ${itemsHtml}
                            ${extraCount > 0 ? `<div class="plano-card-more">+ ${extraCount} serviço(s) no plano</div>` : ''}
                        </div>

                        <div class="plano-card-footer">
                            <button type="button" class="btn-plano-os" onclick="openOSModalFromPlano('${plano.id}')" title="Gerar Ordem de Serviço com este plano">
                                <i data-lucide="file-plus-2" style="width: 14px; height: 14px;"></i> Gerar O.S.
                            </button>
                            <div style="display: flex; gap: 0.35rem;">
                                <button type="button" class="btn-action edit" onclick="openPlanoModal('${plano.id}')" title="Editar Plano">
                                    <i data-lucide="edit-2" style="width: 14px;"></i>
                                </button>
                                <button type="button" class="btn-action" onclick="duplicatePlano('${plano.id}')" title="Duplicar Plano">
                                    <i data-lucide="copy" style="width: 14px;"></i>
                                </button>
                                <button type="button" class="btn-action delete" onclick="deletePlano('${plano.id}')" title="Excluir Plano">
                                    <i data-lucide="trash-2" style="width: 14px;"></i>
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            `;
        }).join('');

        if (window.lucide) lucide.createIcons();
    };

    function renderPlanoColorSwatches(selectedHex) {
        const wrap = document.getElementById('planoColorSwatches');
        const hiddenColor = document.getElementById('planoCor');
        if (!wrap) return;
        const activeColor = selectedHex || '#10b981';
        if (hiddenColor) hiddenColor.value = activeColor;

        wrap.innerHTML = PLANO_COLORS.map(c => `
            <button type="button"
                class="plano-color-swatch ${c.hex.toLowerCase() === activeColor.toLowerCase() ? 'active' : ''}"
                style="background: ${c.hex};"
                title="${c.name}"
                onclick="selectPlanoColor('${c.hex}')">
            </button>
        `).join('');
    }

    window.selectPlanoColor = function (hex) {
        renderPlanoColorSwatches(hex);
    };

    window.openPlanoModal = function (planoId = null) {
        const modal = document.getElementById('modalPlano');
        if (!modal) return;

        posState.editingPlanoId = planoId;
        const titleEl = document.getElementById('modalPlanoTitle');
        const nomeEl = document.getElementById('planoNome');
        const descEl = document.getElementById('planoDescricao');

        if (planoId) {
            const plano = posState.planos.find(p => p.id === planoId);
            if (!plano) return;
            if (titleEl) titleEl.textContent = `Editar Plano: ${plano.nome}`;
            if (nomeEl) nomeEl.value = plano.nome || '';
            if (descEl) descEl.value = plano.descricao || '';
            renderPlanoColorSwatches(plano.cor || '#10b981');
            posState.planoDraftItems = (plano.itens || []).map(it => ({
                uid: 'pi_' + Date.now() + Math.random().toString(36).slice(2, 6),
                servico_id: it.servico_id || '',
                descricao: it.descricao || '',
                acao_id: it.acao_id || '',
                tipo_id: it.tipo_id || getPreventivaTipoId(),
                controle_proxima_troca: it.controle_proxima_troca || 'NENHUMA',
                intervalo_km: it.intervalo_km || '',
                intervalo_meses: it.intervalo_meses || '',
                observacao: it.observacao || ''
            }));
        } else {
            if (titleEl) titleEl.textContent = 'Novo Plano de Manutenção';
            if (nomeEl) nomeEl.value = '';
            if (descEl) descEl.value = '';
            renderPlanoColorSwatches('#10b981');
            posState.planoDraftItems = [];
            addPlanoItemDraftObject();
        }

        renderDraftItemsList('plano');
        modal.classList.add('active');
        if (window.lucide) lucide.createIcons();
        setTimeout(() => { if (nomeEl) nomeEl.focus(); }, 60);
    };

    window.closePlanoModal = function () {
        const modal = document.getElementById('modalPlano');
        if (modal) modal.classList.remove('active');
        posState.editingPlanoId = null;
        posState.planoDraftItems = [];
    };

    function addPlanoItemDraftObject(seed = {}) {
        posState.planoDraftItems.push({
            uid: 'pi_' + Date.now() + Math.random().toString(36).slice(2, 7),
            servico_id: seed.servico_id || '',
            descricao: seed.descricao || '',
            acao_id: seed.acao_id || '',
            tipo_id: seed.tipo_id || getPreventivaTipoId(),
            controle_proxima_troca: seed.controle_proxima_troca || 'NENHUMA',
            intervalo_km: seed.intervalo_km || '',
            intervalo_meses: seed.intervalo_meses || '',
            observacao: seed.observacao || ''
        });
    }

    window.addPlanoItemRow = function () {
        addPlanoItemDraftObject();
        renderDraftItemsList('plano');
        const last = posState.planoDraftItems[posState.planoDraftItems.length - 1];
        setTimeout(() => {
            const el = document.getElementById(`pos_desc_${last.uid}`);
            if (el) {
                el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                el.focus();
            }
        }, 40);
    };

    window.removeDraftItem = function (mode, uid) {
        if (mode === 'plano') {
            posState.planoDraftItems = posState.planoDraftItems.filter(it => it.uid !== uid);
        } else {
            posState.osDraftItems = posState.osDraftItems.filter(it => it.uid !== uid);
        }
        renderDraftItemsList(mode);
    };

    window.updateDraftItemField = function (mode, uid, field, val) {
        const arr = mode === 'plano' ? posState.planoDraftItems : posState.osDraftItems;
        const item = arr.find(it => it.uid === uid);
        if (!item) return;
        item[field] = val;
        if (field === 'descricao') {
            // Limpa servico_id se o texto divergir do serviço previamente escolhido
            const matched = (getMState().servicos || []).find(s => (s.descricao || '').trim().toUpperCase() === String(val || '').trim().toUpperCase());
            item.servico_id = matched ? matched.id : '';
        }
        if (field === 'controle_proxima_troca') {
            renderDraftItemsList(mode);
        }
    };

    window.handleDraftServiceSearch = function (mode, uid, inputEl) {
        updateDraftItemField(mode, uid, 'descricao', inputEl.value);
        const wrapper = inputEl.closest('.autocomplete-wrapper');
        const resultsEl = wrapper?.querySelector('.autocomplete-results');
        if (!resultsEl) return;

        const q = norm(inputEl.value);
        const servicos = getMState().servicos || [];
        const matches = q
            ? servicos.filter(s => norm(s.descricao).includes(q)).slice(0, 20)
            : servicos.slice(0, 20);

        if (matches.length === 0) {
            resultsEl.innerHTML = '<div class="autocomplete-item" style="color: var(--text-muted); font-size: 0.78rem; cursor: default;">Nenhum serviço cadastrado com este termo (será usado o texto digitado)</div>';
        } else {
            resultsEl.innerHTML = matches.map(s => `
                <div class="autocomplete-item"
                    data-sid="${esc(s.id)}"
                    data-sdesc="${esc(s.descricao)}"
                    onmousedown="event.preventDefault(); selectDraftService('${mode}', '${uid}', this.dataset.sid, this.dataset.sdesc, this)">
                    <span>${esc(s.descricao)}</span>
                </div>
            `).join('');
        }
        resultsEl.style.display = 'block';
    };

    window.selectDraftService = function (mode, uid, servicoId, desc, itemEl) {
        const arr = mode === 'plano' ? posState.planoDraftItems : posState.osDraftItems;
        const item = arr.find(it => it.uid === uid);
        if (item) {
            item.servico_id = servicoId;
            item.descricao = desc;
        }
        const wrapper = itemEl?.closest('.autocomplete-wrapper');
        const input = wrapper?.querySelector('input.pos-service-input');
        const resultsEl = wrapper?.querySelector('.autocomplete-results');
        if (input) input.value = desc;
        if (resultsEl) resultsEl.style.display = 'none';
    };

    // Fecha autocompletes dos cards de Planos/OS ao clicar fora
    document.addEventListener('click', (e) => {
        if (!e.target.closest('.autocomplete-wrapper')) {
            document.querySelectorAll('#modalPlano .autocomplete-results, #modalOS .autocomplete-results').forEach(el => {
                el.style.display = 'none';
            });
        }
    });

    function renderDraftItemsList(mode) {
        const containerId = mode === 'plano' ? 'planoItemsContainer' : 'osItemsContainer';
        const badgeId = mode === 'plano' ? 'planoItemsCountBadge' : 'osItemsCountBadge';
        const container = document.getElementById(containerId);
        const badge = document.getElementById(badgeId);
        if (!container) return;

        const arr = mode === 'plano' ? posState.planoDraftItems : posState.osDraftItems;
        const ms = getMState();

        if (badge) {
            badge.textContent = `${arr.length} ${arr.length === 1 ? 'serviço' : 'serviços'}`;
        }

        if (arr.length === 0) {
            container.innerHTML = `
                <div style="text-align: center; padding: 1.5rem; border: 1px dashed var(--border-card); border-radius: 10px; color: var(--text-muted); font-size: 0.82rem;">
                    Nenhum serviço na lista. Clique em <strong>Adicionar Novo Item (F4)</strong> ou selecione um Plano acima.
                </div>
            `;
            return;
        }

        const acaoOptions = (ms.acoes || []).map(a => `<option value="${a.id}">${esc(a.descricao)}</option>`).join('');
        const tipoOptions = (ms.tipos || []).map(t => `<option value="${t.id}">${esc(t.descricao)}</option>`).join('');

        container.innerHTML = arr.map((it, idx) => {
            const ctrl = it.controle_proxima_troca || 'NENHUMA';
            const planTag = (mode === 'os' && it.plano_nome)
                ? `<span class="os-item-plan-tag">${esc(it.plano_nome)}</span>`
                : '';

            return `
                <div class="pos-item-card" data-uid="${it.uid}">
                    <div class="pos-item-top-meta">
                        <span style="font-size: 0.68rem; font-weight: 800; color: var(--text-muted); text-transform: uppercase;">Item #${idx + 1}</span>
                        ${planTag}
                        <button type="button" class="pos-item-remove" onclick="removeDraftItem('${mode}', '${it.uid}')" title="Remover Item">
                            <i data-lucide="x" style="width: 14px; height: 14px;"></i>
                        </button>
                    </div>
                    <div class="pos-item-grid">
                        <div class="form-group autocomplete-wrapper" style="margin: 0; position: relative;">
                            <label>Serviço / Peça *</label>
                            <input type="text" id="pos_desc_${it.uid}" class="pos-service-input" placeholder="Buscar serviço cadastrado ou digitar..." autocomplete="off"
                                value="${esc(it.descricao)}"
                                oninput="handleDraftServiceSearch('${mode}', '${it.uid}', this)"
                                onfocus="handleDraftServiceSearch('${mode}', '${it.uid}', this)">
                            <div class="autocomplete-results"></div>
                        </div>
                        <div class="form-group" style="margin: 0;">
                            <label>Ação *</label>
                            <select onchange="updateDraftItemField('${mode}', '${it.uid}', 'acao_id', this.value)" data-val="${esc(it.acao_id)}">
                                <option value="">Selecione...</option>
                                ${acaoOptions}
                            </select>
                        </div>
                        <div class="form-group" style="margin: 0;">
                            <label>Tipo</label>
                            <select onchange="updateDraftItemField('${mode}', '${it.uid}', 'tipo_id', this.value)" data-val="${esc(it.tipo_id)}">
                                <option value="">Selecione...</option>
                                ${tipoOptions}
                            </select>
                        </div>
                        <div class="form-group" style="margin: 0;">
                            <label>Controle Próx.</label>
                            <select onchange="updateDraftItemField('${mode}', '${it.uid}', 'controle_proxima_troca', this.value)" data-val="${esc(ctrl)}">
                                <option value="NENHUMA">NÃO CONTROLA</option>
                                <option value="KM">POR KM</option>
                                <option value="DATA">POR DATA</option>
                            </select>
                        </div>
                    </div>
                    <div class="pos-item-grid-sub">
                        ${ctrl === 'KM' ? `
                            <div class="form-group" style="margin: 0; max-width: 160px;">
                                <label>Intervalo (KM)</label>
                                <input type="number" min="1" placeholder="Ex: 10000" value="${esc(it.intervalo_km)}"
                                    oninput="updateDraftItemField('${mode}', '${it.uid}', 'intervalo_km', this.value)">
                            </div>
                        ` : ''}
                        ${ctrl === 'DATA' ? `
                            <div class="form-group" style="margin: 0; max-width: 160px;">
                                <label>Intervalo (Meses)</label>
                                <input type="number" min="1" placeholder="Ex: 6" value="${esc(it.intervalo_meses)}"
                                    oninput="updateDraftItemField('${mode}', '${it.uid}', 'intervalo_meses', this.value)">
                            </div>
                        ` : ''}
                        <div class="form-group" style="margin: 0; flex: 1;">
                            <label>Observação / Instrução para Oficina</label>
                            <input type="text" placeholder="Opcional (ex: conferir pastilhas, óleo 5W30...)" value="${esc(it.observacao)}"
                                oninput="updateDraftItemField('${mode}', '${it.uid}', 'observacao', this.value)">
                        </div>
                    </div>
                </div>
            `;
        }).join('');

        // Aplicar valores nos <select> recém-renderizados
        container.querySelectorAll('select[data-val]').forEach(sel => {
            sel.value = sel.getAttribute('data-val') || '';
        });

        if (window.lucide) lucide.createIcons();
    }

    window.savePlano = async function (e) {
        if (e) e.preventDefault();
        const sb = getSb();
        if (!sb) return;
        if (posState.schemaMissing) {
            return alert('Execute o script sql/57_manutencao_planos_os.sql no Supabase antes de salvar planos.');
        }

        const nome = (document.getElementById('planoNome')?.value || '').trim();
        const cor = document.getElementById('planoCor')?.value || '#10b981';
        const descricao = (document.getElementById('planoDescricao')?.value || '').trim();

        if (!nome) {
            return alert('Informe o nome do plano (ex: Plano Verde).');
        }

        const validItems = posState.planoDraftItems.filter(it => (it.descricao || '').trim().length > 0);
        if (validItems.length === 0) {
            return alert('Adicione pelo menos um serviço ao plano.');
        }
        const missingAcao = validItems.find(it => !it.acao_id);
        if (missingAcao) {
            return alert(`Selecione a Ação (Troca, Verificação, etc.) para o serviço "${missingAcao.descricao}".`);
        }

        const btn = document.getElementById('btnSavePlano');
        const origHtml = btn ? btn.innerHTML : '';
        if (btn) {
            btn.disabled = true;
            btn.innerHTML = 'Salvando...';
        }

        try {
            let planoId = posState.editingPlanoId;
            if (planoId) {
                const { error } = await sb
                    .from('manutencao_planos')
                    .update({ nome, cor, descricao: descricao || null, updated_at: new Date().toISOString() })
                    .eq('id', planoId);
                if (error) throw error;

                await sb.from('manutencao_plano_itens').delete().eq('plano_id', planoId);
            } else {
                const { data: created, error } = await sb
                    .from('manutencao_planos')
                    .insert([{ nome, cor, descricao: descricao || null, ativo: true, empresa_id: window.currentEmpresaId || null }])
                    .select()
                    .single();
                if (error) throw error;
                planoId = created.id;
            }

            const itemsPayload = validItems.map((it, idx) => ({
                plano_id: planoId,
                servico_id: it.servico_id || null,
                descricao: it.descricao.trim(),
                acao_id: it.acao_id || null,
                tipo_id: it.tipo_id || null,
                controle_proxima_troca: it.controle_proxima_troca || 'NENHUMA',
                intervalo_km: it.controle_proxima_troca === 'KM' ? (parseFloat(it.intervalo_km) || null) : null,
                intervalo_meses: it.controle_proxima_troca === 'DATA' ? (parseInt(it.intervalo_meses, 10) || null) : null,
                observacao: (it.observacao || '').trim() || null,
                ordem: idx
            }));

            const { error: itemsErr } = await sb.from('manutencao_plano_itens').insert(itemsPayload);
            if (itemsErr) throw itemsErr;

            if (typeof window.registrarLog === 'function') {
                window.registrarLog('manutencao', posState.editingPlanoId ? 'ALTERAÇÃO' : 'INCLUSÃO',
                    `${posState.editingPlanoId ? 'Atualizou' : 'Criou'} plano de manutenção "${nome}" com ${itemsPayload.length} serviço(s).`);
            }

            notify(posState.editingPlanoId ? 'Plano atualizado com sucesso!' : 'Plano criado com sucesso!');
            closePlanoModal();
            await loadPlanosAndOSData();
        } catch (err) {
            console.error('Erro ao salvar plano:', err);
            alert('Erro ao salvar plano: ' + err.message);
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = origHtml;
            }
        }
    };

    window.duplicatePlano = async function (planoId) {
        const plano = posState.planos.find(p => p.id === planoId);
        if (!plano) return;
        const sb = getSb();
        if (!sb) return;

        try {
            const novoNome = `${plano.nome} (Cópia)`;
            const { data: created, error } = await sb
                .from('manutencao_planos')
                .insert([{ nome: novoNome, cor: plano.cor || '#10b981', descricao: plano.descricao || null, ativo: true, empresa_id: window.currentEmpresaId || null }])
                .select()
                .single();
            if (error) throw error;

            const itens = (plano.itens || []).map((it, idx) => ({
                plano_id: created.id,
                servico_id: it.servico_id || null,
                descricao: it.descricao,
                acao_id: it.acao_id || null,
                tipo_id: it.tipo_id || null,
                controle_proxima_troca: it.controle_proxima_troca || 'NENHUMA',
                intervalo_km: it.intervalo_km || null,
                intervalo_meses: it.intervalo_meses || null,
                observacao: it.observacao || null,
                ordem: idx
            }));

            if (itens.length > 0) {
                await sb.from('manutencao_plano_itens').insert(itens);
            }
            notify(`Plano "${novoNome}" duplicado!`);
            await loadPlanosAndOSData();
        } catch (err) {
            alert('Erro ao duplicar plano: ' + err.message);
        }
    };

    window.deletePlano = async function (planoId) {
        const plano = posState.planos.find(p => p.id === planoId);
        if (!plano) return;
        if (!confirm(`Excluir o plano "${plano.nome}"?\n\nAs O.S. já emitidas que usaram este plano permanecerão preservadas.`)) return;

        const sb = getSb();
        if (!sb) return;
        try {
            const { error } = await sb.from('manutencao_planos').delete().eq('id', planoId);
            if (error) throw error;
            if (typeof window.registrarLog === 'function') {
                window.registrarLog('manutencao', 'EXCLUSÃO', `Excluiu o plano de manutenção "${plano.nome}".`);
            }
            notify('Plano excluído!');
            await loadPlanosAndOSData();
        } catch (err) {
            alert('Erro ao excluir plano: ' + err.message);
        }
    };

    // --------------------------------------------------------------------------
    //  ABA EMISSÃO DE ORDENS DE SERVIÇO (O.S.)
    // --------------------------------------------------------------------------
    window.setOSStatusFilter = function (status) {
        posState.osStatusFilter = status || 'TODOS';
        document.querySelectorAll('.os-filter-pill').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.status === posState.osStatusFilter);
        });
        renderOSView();
    };

    window.filterOSView = function (query) {
        posState.osSearchQuery = query || '';
        renderOSView();
    };

    window.renderOSView = function () {
        const tbody = document.getElementById('osTableBody');
        if (!tbody) return;

        if (posState.schemaMissing) {
            tbody.innerHTML = `<tr><td colspan="7">${getSchemaWarningHtml()}</td></tr>`;
            updateOSKPIs();
            if (window.lucide) lucide.createIcons();
            return;
        }

        updateOSKPIs();

        const ms = getMState();
        const q = norm(posState.osSearchQuery);
        const filtered = posState.ordensServico.filter(os => {
            if (posState.osStatusFilter !== 'TODOS' && os.status !== posState.osStatusFilter) return false;
            if (!q) return true;
            const veh = (ms.vehicles || []).find(v => String(v.id) === String(os.veiculo_id));
            const forn = (ms.oficinas || []).find(f => String(f.id) === String(os.oficina_id));
            const planNames = (Array.isArray(os.plano_ids) ? os.plano_ids : [])
                .map(pid => posState.planos.find(p => String(p.id) === String(pid))?.nome || '')
                .join(' ');
            const itemsTxt = (os.itens || []).map(it => it.descricao).join(' ');
            const haystack = `${os.numero_os || ''} ${veh?.placa || ''} ${veh?.modelo || ''} ${forn?.nome || ''} ${forn?.nome_fantasia || ''} ${planNames} ${itemsTxt} ${os.numero_nota || ''}`;
            return norm(haystack).includes(q);
        });

        if (filtered.length === 0) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="7" style="text-align: center; padding: 2.5rem; color: var(--text-muted);">
                        ${q || posState.osStatusFilter !== 'TODOS'
                            ? 'Nenhuma Ordem de Serviço encontrada com esses filtros.'
                            : 'Nenhuma O.S. emitida até o momento. Clique em <strong>Nova O.S.</strong> ou gere a partir de um Plano!'}
                    </td>
                </tr>
            `;
            return;
        }

        tbody.innerHTML = filtered.map(os => {
            const veh = (ms.vehicles || []).find(v => String(v.id) === String(os.veiculo_id));
            const forn = (ms.oficinas || []).find(f => String(f.id) === String(os.oficina_id));
            const meta = OS_STATUS_META[os.status] || OS_STATUS_META.ABERTA;
            const itens = os.itens || [];
            const planIds = Array.isArray(os.plano_ids) ? os.plano_ids : [];
            const planBadges = planIds.map(pid => {
                const p = posState.planos.find(x => String(x.id) === String(pid));
                if (!p) return '';
                const cor = p.cor || '#10b981';
                return `<span class="os-plan-pill" style="border-color: ${esc(cor)}55; background: ${esc(cor)}18; color: ${esc(cor)};">${esc(p.nome)}</span>`;
            }).filter(Boolean).join(' ');

            const itemsSummary = itens.slice(0, 2).map(it => {
                const acao = findLookupName(ms.acoes, it.acao_id, '');
                return `${esc(it.descricao)}${acao ? ` <small style="opacity:0.75;">(${esc(acao)})</small>` : ''}`;
            }).join(' • ') + (itens.length > 2 ? ` <strong>+${itens.length - 2}</strong>` : '');

            const notaCell = os.compra_id || os.numero_nota
                ? `<span style="font-size: 0.75rem; font-weight: 800; color: #059669; background: rgba(16,185,129,0.12); padding: 2px 8px; border-radius: 6px; border: 1px solid rgba(16,185,129,0.3);">NF #${esc(os.numero_nota || os.compra_id)}</span>`
                : `<span style="font-size: 0.72rem; color: var(--text-muted);">Aguardando NF</span>`;

            const isFaturada = os.status === 'FATURADA';

            return `
                <tr>
                    <td style="font-family: 'JetBrains Mono', monospace; font-weight: 800; color: #1a7a50; white-space: nowrap;">
                        ${esc(os.numero_os || 'OS')}
                    </td>
                    <td style="white-space: nowrap;">${formatDateBR(os.data_emissao)}</td>
                    <td>
                        <div style="font-weight: 800; color: var(--text-main);">${esc(veh?.placa || 'N/I')}</div>
                        <div style="font-size: 0.72rem; color: var(--text-muted);">${esc(veh?.modelo || '-')} • ${formatKM(os.km_atual)}</div>
                    </td>
                    <td style="font-weight: 600;">${esc(forn?.nome || 'Oficina N/I')}</td>
                    <td>
                        ${planBadges ? `<div style="display:flex; flex-wrap:wrap; gap:4px; margin-bottom:4px;">${planBadges}</div>` : ''}
                        <div style="font-size: 0.76rem; color: var(--text-muted); line-height: 1.35;">${itens.length} item(ns): ${itemsSummary || '-'}</div>
                    </td>
                    <td>
                        <span style="display:inline-block; font-size: 0.7rem; font-weight: 800; padding: 3px 9px; border-radius: 999px; background: ${meta.bg}; color: ${meta.color}; border: 1px solid ${meta.border};">
                            ${meta.label}
                        </span>
                        <div style="margin-top: 4px;">${notaCell}</div>
                    </td>
                    <td style="text-align: center; white-space: nowrap;">
                        <div style="display: inline-flex; gap: 0.3rem; align-items: center;">
                            <button type="button" class="btn-action" onclick="printMaintOS('${os.id}')" title="Imprimir / PDF da O.S." style="color: #0284c7; border-color: rgba(2,132,199,0.3);">
                                <i data-lucide="printer" style="width: 14px;"></i>
                            </button>
                            ${!isFaturada ? `
                                <button type="button" class="btn-action edit" onclick="openOSModal('${os.id}')" title="Editar O.S.">
                                    <i data-lucide="edit-2" style="width: 14px;"></i>
                                </button>
                                <button type="button" class="btn-action" onclick="toggleOSExecutionStatus('${os.id}')" title="${os.status === 'EM_EXECUCAO' ? 'Voltar para Aberta' : 'Marcar Em Execução'}" style="color: #d97706;">
                                    <i data-lucide="${os.status === 'EM_EXECUCAO' ? 'rotate-ccw' : 'play'}" style="width: 14px;"></i>
                                </button>
                            ` : ''}
                            <button type="button" class="btn-action delete" onclick="deleteOS('${os.id}')" title="Excluir O.S.">
                                <i data-lucide="trash-2" style="width: 14px;"></i>
                            </button>
                        </div>
                    </td>
                </tr>
            `;
        }).join('');

        if (window.lucide) lucide.createIcons();
    };

    function updateOSKPIs() {
        const abertas = posState.ordensServico.filter(o => o.status === 'ABERTA').length;
        const exec = posState.ordensServico.filter(o => o.status === 'EM_EXECUCAO').length;
        const faturadas = posState.ordensServico.filter(o => o.status === 'FATURADA').length;
        const total = posState.ordensServico.length;

        const setTxt = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
        setTxt('osKpiAbertas', abertas);
        setTxt('osKpiExecucao', exec);
        setTxt('osKpiFaturadas', faturadas);
        setTxt('osKpiTotal', total);
    }

    window.openOSModalFromPlano = function (planoId) {
        if (typeof window.switchMainTab === 'function') {
            window.switchMainTab('os');
        }
        openOSModal(null, planoId);
    };

    window.openOSModal = function (osId = null, preSelectPlanoId = null) {
        const modal = document.getElementById('modalOS');
        if (!modal) return;
        const ms = getMState();

        posState.editingOsId = osId;
        posState.selectedOsPlanIds = [];
        posState.osDraftItems = [];

        const titleEl = document.getElementById('modalOSTitle');
        const veicIdEl = document.getElementById('osVeiculoId');
        const veicSearchEl = document.getElementById('osVeiculoSearch');
        const ofiIdEl = document.getElementById('osOficinaId');
        const ofiSearchEl = document.getElementById('osOficinaSearch');
        const dataEl = document.getElementById('osDataEmissao');
        const kmEl = document.getElementById('osKmAtual');
        const statusEl = document.getElementById('osStatusSelect');
        const obsEl = document.getElementById('osObservacoes');

        if (osId) {
            const os = posState.ordensServico.find(o => o.id === osId);
            if (!os) return;
            const veh = (ms.vehicles || []).find(v => String(v.id) === String(os.veiculo_id));
            const forn = (ms.oficinas || []).find(f => String(f.id) === String(os.oficina_id));

            if (titleEl) titleEl.textContent = `Editar Ordem de Serviço ${os.numero_os || ''}`;
            if (veicIdEl) veicIdEl.value = os.veiculo_id || '';
            if (veicSearchEl) veicSearchEl.value = veh ? `${veh.placa} - ${veh.modelo || ''}` : '';
            if (ofiIdEl) ofiIdEl.value = os.oficina_id || '';
            if (ofiSearchEl) ofiSearchEl.value = forn ? forn.nome : '';
            if (dataEl) dataEl.value = os.data_emissao || new Date().toISOString().split('T')[0];
            if (kmEl) kmEl.value = os.km_atual || 0;
            if (statusEl) statusEl.value = os.status || 'ABERTA';
            if (obsEl) obsEl.value = os.observacoes || '';
            posState.selectedOsPlanIds = Array.isArray(os.plano_ids) ? [...os.plano_ids] : [];
            posState.osDraftItems = (os.itens || []).map(it => ({
                uid: 'osi_' + Date.now() + Math.random().toString(36).slice(2, 7),
                plano_id: it.plano_id || null,
                plano_nome: it.plano_nome || '',
                servico_id: it.servico_id || '',
                descricao: it.descricao || '',
                acao_id: it.acao_id || '',
                tipo_id: it.tipo_id || getPreventivaTipoId(),
                controle_proxima_troca: it.controle_proxima_troca || 'NENHUMA',
                intervalo_km: it.intervalo_km || '',
                intervalo_meses: it.intervalo_meses || '',
                observacao: it.observacao || ''
            }));
        } else {
            if (titleEl) titleEl.textContent = 'Emitir Ordem de Serviço (O.S.)';
            if (veicIdEl) veicIdEl.value = '';
            if (veicSearchEl) veicSearchEl.value = '';
            if (ofiIdEl) ofiIdEl.value = '';
            if (ofiSearchEl) ofiSearchEl.value = '';
            if (dataEl) dataEl.value = new Date().toISOString().split('T')[0];
            if (kmEl) kmEl.value = '';
            if (statusEl) statusEl.value = 'ABERTA';
            if (obsEl) obsEl.value = '';
        }

        renderOSPlanChips();

        if (!osId && preSelectPlanoId) {
            togglePlanoInOS(preSelectPlanoId);
        } else if (!osId && posState.osDraftItems.length === 0) {
            renderDraftItemsList('os');
        } else {
            renderDraftItemsList('os');
        }

        modal.classList.add('active');
        if (window.lucide) lucide.createIcons();
        setTimeout(() => { if (veicSearchEl) veicSearchEl.focus(); }, 60);
    };

    window.closeOSModal = function () {
        const modal = document.getElementById('modalOS');
        if (modal) modal.classList.remove('active');
        posState.editingOsId = null;
        posState.osDraftItems = [];
        posState.selectedOsPlanIds = [];
    };

    function renderOSPlanChips() {
        const container = document.getElementById('osPlanChips');
        if (!container) return;

        if (posState.planos.length === 0) {
            container.innerHTML = `<span style="font-size: 0.78rem; color: var(--text-muted);">Nenhum plano cadastrado. Você pode adicionar serviços manualmente abaixo.</span>`;
            return;
        }

        container.innerHTML = posState.planos.map(p => {
            const isSelected = posState.selectedOsPlanIds.includes(p.id);
            const cor = p.cor || '#10b981';
            const style = isSelected
                ? `background: ${esc(cor)}; border-color: ${esc(cor)}; color: #ffffff;`
                : `background: ${esc(cor)}14; border-color: ${esc(cor)}55; color: var(--text-main);`;
            return `
                <button type="button" class="os-plan-selector-chip ${isSelected ? 'active' : ''}" style="${style}" onclick="togglePlanoInOS('${p.id}')">
                    <span class="plano-color-dot" style="background: ${isSelected ? '#ffffff' : esc(cor)};"></span>
                    <span>${esc(p.nome)}</span>
                    <small style="opacity: 0.85;">(${(p.itens || []).length})</small>
                </button>
            `;
        }).join('');
    }

    window.togglePlanoInOS = function (planoId) {
        const plano = posState.planos.find(p => p.id === planoId);
        if (!plano) return;

        const isSelected = posState.selectedOsPlanIds.includes(planoId);
        if (isSelected) {
            posState.selectedOsPlanIds = posState.selectedOsPlanIds.filter(id => id !== planoId);
            posState.osDraftItems = posState.osDraftItems.filter(it => String(it.plano_id) !== String(planoId));
        } else {
            posState.selectedOsPlanIds.push(planoId);
            (plano.itens || []).forEach(it => {
                posState.osDraftItems.push({
                    uid: 'osi_' + Date.now() + Math.random().toString(36).slice(2, 7),
                    plano_id: plano.id,
                    plano_nome: plano.nome,
                    servico_id: it.servico_id || '',
                    descricao: it.descricao || '',
                    acao_id: it.acao_id || '',
                    tipo_id: it.tipo_id || getPreventivaTipoId(),
                    controle_proxima_troca: it.controle_proxima_troca || 'NENHUMA',
                    intervalo_km: it.intervalo_km || '',
                    intervalo_meses: it.intervalo_meses || '',
                    observacao: it.observacao || ''
                });
            });
        }

        renderOSPlanChips();
        renderDraftItemsList('os');
    };

    window.addOSItemRow = function () {
        posState.osDraftItems.push({
            uid: 'osi_' + Date.now() + Math.random().toString(36).slice(2, 7),
            plano_id: null,
            plano_nome: '',
            servico_id: '',
            descricao: '',
            acao_id: '',
            tipo_id: getPreventivaTipoId(),
            controle_proxima_troca: 'NENHUMA',
            intervalo_km: '',
            intervalo_meses: '',
            observacao: ''
        });
        renderDraftItemsList('os');
        const last = posState.osDraftItems[posState.osDraftItems.length - 1];
        setTimeout(() => {
            const el = document.getElementById(`pos_desc_${last.uid}`);
            if (el) {
                el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                el.focus();
            }
        }, 40);
    };

    // Autocomplete de Veículo e Oficina dentro de #modalOS
    window.handleOSVehicleSearch = function (input) {
        const wrapper = input.closest('.autocomplete-wrapper');
        const resultsEl = wrapper?.querySelector('.autocomplete-results');
        const hiddenId = document.getElementById('osVeiculoId');
        if (!resultsEl) return;

        const q = norm(input.value);
        if (!q && hiddenId) hiddenId.value = '';

        const activeVehicles = (getMState().vehicles || []).filter(v => v.status === 'ATIVO' || !v.status);
        const matches = q
            ? activeVehicles.filter(v => norm(`${v.placa} ${v.modelo || ''}`).includes(q)).slice(0, 20)
            : activeVehicles.slice(0, 20);

        if (matches.length === 0) {
            resultsEl.innerHTML = '<div class="autocomplete-item" style="color: var(--text-muted); font-size: 0.8rem;">Nenhum veículo encontrado</div>';
        } else {
            resultsEl.innerHTML = matches.map(v => `
                <div class="autocomplete-item"
                    data-vid="${esc(v.id)}"
                    data-placa="${esc(v.placa)}"
                    data-modelo="${esc(v.modelo || '')}"
                    data-km="${parseFloat(v.km_atual) || 0}"
                    onmousedown="event.preventDefault(); selectOSVehicle(this.dataset.vid, this.dataset.placa, this.dataset.modelo, this.dataset.km)">
                    <strong>${esc(v.placa)}</strong>
                    <span style="font-size: 0.75rem; opacity: 0.8; margin-left: 6px;">${esc(v.modelo || '')} (${formatKM(v.km_atual)})</span>
                </div>
            `).join('');
        }
        resultsEl.style.display = 'block';
    };

    window.selectOSVehicle = function (id, placa, modelo, kmAtual) {
        const idEl = document.getElementById('osVeiculoId');
        const searchEl = document.getElementById('osVeiculoSearch');
        const kmEl = document.getElementById('osKmAtual');
        const resultsEl = searchEl?.closest('.autocomplete-wrapper')?.querySelector('.autocomplete-results');

        if (idEl) idEl.value = id;
        if (searchEl) searchEl.value = modelo ? `${placa} - ${modelo}` : placa;
        if (kmEl) kmEl.value = parseFloat(kmAtual) || 0;
        if (resultsEl) resultsEl.style.display = 'none';
    };

    window.handleOSOficinaSearch = function (input) {
        const wrapper = input.closest('.autocomplete-wrapper');
        const resultsEl = wrapper?.querySelector('.autocomplete-results');
        const hiddenId = document.getElementById('osOficinaId');
        if (!resultsEl) return;

        const q = norm(input.value);
        if (!q && hiddenId) hiddenId.value = '';

        const oficinas = getMState().oficinas || [];
        const matches = q
            ? oficinas.filter(o => norm(`${o.nome} ${o.nome_fantasia || ''}`).includes(q)).slice(0, 25)
            : oficinas.slice(0, 25);

        if (matches.length === 0) {
            resultsEl.innerHTML = '<div class="autocomplete-item" style="color: var(--text-muted); font-size: 0.8rem;">Nenhuma oficina/fornecedor encontrado</div>';
        } else {
            resultsEl.innerHTML = matches.map(o => `
                <div class="autocomplete-item"
                    data-oid="${esc(o.id)}"
                    data-onome="${esc(o.nome)}"
                    onmousedown="event.preventDefault(); selectOSOficina(this.dataset.oid, this.dataset.onome)">
                    <strong>${esc(o.nome)}</strong>
                    ${o.nome_fantasia ? `<span style="font-size: 0.74rem; opacity: 0.75; margin-left: 6px;">(${esc(o.nome_fantasia)})</span>` : ''}
                </div>
            `).join('');
        }
        resultsEl.style.display = 'block';
    };

    window.selectOSOficina = function (id, nome) {
        const idEl = document.getElementById('osOficinaId');
        const searchEl = document.getElementById('osOficinaSearch');
        const resultsEl = searchEl?.closest('.autocomplete-wrapper')?.querySelector('.autocomplete-results');

        if (idEl) idEl.value = id;
        if (searchEl) searchEl.value = nome;
        if (resultsEl) resultsEl.style.display = 'none';
    };

    window.saveOS = async function (e, shouldPrintAfter = false) {
        if (e) e.preventDefault();
        const sb = getSb();
        if (!sb) return;
        if (posState.schemaMissing) {
            return alert('Execute o script sql/57_manutencao_planos_os.sql no Supabase antes de emitir O.S.');
        }

        const veiculoId = document.getElementById('osVeiculoId')?.value;
        const oficinaId = document.getElementById('osOficinaId')?.value;
        const dataEmissao = document.getElementById('osDataEmissao')?.value || new Date().toISOString().split('T')[0];
        const kmAtual = parseFloat(document.getElementById('osKmAtual')?.value) || 0;
        const status = document.getElementById('osStatusSelect')?.value || 'ABERTA';
        const observacoes = (document.getElementById('osObservacoes')?.value || '').trim();

        if (!veiculoId) {
            return alert('Selecione um Veículo (Placa) válido da lista para emitir a O.S.');
        }
        if (!oficinaId) {
            return alert('Selecione a Oficina / Fornecedor onde a O.S. será executada.');
        }

        const validItems = posState.osDraftItems.filter(it => (it.descricao || '').trim().length > 0);
        if (validItems.length === 0) {
            return alert('Adicione pelo menos um serviço na Ordem de Serviço (selecione um Plano ou adicione um item).');
        }

        const missingAcao = validItems.find(it => !it.acao_id);
        if (missingAcao) {
            return alert(`Selecione a Ação para o serviço "${missingAcao.descricao}".`);
        }

        const btnSave = document.getElementById('btnSaveOS');
        const btnPrint = document.getElementById('btnSavePrintOS');
        if (btnSave) btnSave.disabled = true;
        if (btnPrint) btnPrint.disabled = true;

        try {
            let osId = posState.editingOsId;
            let numeroOs = '';
            const payload = {
                veiculo_id: veiculoId,
                oficina_id: oficinaId,
                plano_ids: posState.selectedOsPlanIds,
                data_emissao: dataEmissao,
                km_atual: kmAtual,
                status,
                observacoes: observacoes || null,
                updated_at: new Date().toISOString()
            };

            if (osId) {
                const { data: updated, error } = await sb
                    .from('manutencao_ordens_servico')
                    .update(payload)
                    .eq('id', osId)
                    .select()
                    .single();
                if (error) throw error;
                numeroOs = updated.numero_os || '';
                await sb.from('manutencao_os_itens').delete().eq('os_id', osId);
            } else {
                const userEmail = window.currentUser?.email || localStorage.getItem('userEmail') || '';
                const { data: created, error } = await sb
                    .from('manutencao_ordens_servico')
                    .insert([{
                        ...payload,
                        usuario_emissao: userEmail || null,
                        empresa_id: window.currentEmpresaId || null
                    }])
                    .select()
                    .single();
                if (error) throw error;
                osId = created.id;
                numeroOs = created.numero_os || '';
            }

            const itemsPayload = validItems.map((it, idx) => ({
                os_id: osId,
                plano_id: it.plano_id || null,
                plano_nome: it.plano_nome || null,
                servico_id: it.servico_id || null,
                descricao: it.descricao.trim(),
                acao_id: it.acao_id || null,
                tipo_id: it.tipo_id || null,
                controle_proxima_troca: it.controle_proxima_troca || 'NENHUMA',
                intervalo_km: it.controle_proxima_troca === 'KM' ? (parseFloat(it.intervalo_km) || null) : null,
                intervalo_meses: it.controle_proxima_troca === 'DATA' ? (parseInt(it.intervalo_meses, 10) || null) : null,
                observacao: (it.observacao || '').trim() || null,
                ordem: idx
            }));

            const { error: itemsErr } = await sb.from('manutencao_os_itens').insert(itemsPayload);
            if (itemsErr) throw itemsErr;

            if (typeof window.registrarLog === 'function') {
                const veh = (getMState().vehicles || []).find(v => String(v.id) === String(veiculoId));
                const forn = (getMState().oficinas || []).find(f => String(f.id) === String(oficinaId));
                window.registrarLog('manutencao', posState.editingOsId ? 'ALTERAÇÃO' : 'INCLUSÃO',
                    `${posState.editingOsId ? 'Atualizou' : 'Emitiu'} ${numeroOs || 'O.S.'} para ${veh?.placa || veiculoId} na oficina ${forn?.nome || oficinaId} (${itemsPayload.length} item(ns)).`);
            }

            notify(`${numeroOs || 'Ordem de Serviço'} salva com sucesso!`);
            closeOSModal();
            await loadPlanosAndOSData();

            if (shouldPrintAfter && osId) {
                printMaintOS(osId);
            }
        } catch (err) {
            console.error('Erro ao salvar O.S.:', err);
            alert('Erro ao salvar Ordem de Serviço: ' + err.message);
        } finally {
            if (btnSave) btnSave.disabled = false;
            if (btnPrint) btnPrint.disabled = false;
        }
    };

    window.toggleOSExecutionStatus = async function (osId) {
        const os = posState.ordensServico.find(o => o.id === osId);
        if (!os || os.status === 'FATURADA') return;
        const nextStatus = os.status === 'EM_EXECUCAO' ? 'ABERTA' : 'EM_EXECUCAO';
        const sb = getSb();
        if (!sb) return;
        try {
            const { error } = await sb
                .from('manutencao_ordens_servico')
                .update({ status: nextStatus, updated_at: new Date().toISOString() })
                .eq('id', osId);
            if (error) throw error;
            notify(`${os.numero_os || 'O.S.'} marcada como ${nextStatus === 'EM_EXECUCAO' ? 'Em Execução' : 'Aberta'}.`);
            await loadPlanosAndOSData();
        } catch (err) {
            alert('Erro ao atualizar status da O.S.: ' + err.message);
        }
    };

    window.deleteOS = async function (osId) {
        const os = posState.ordensServico.find(o => o.id === osId);
        if (!os) return;
        if (!confirm(`Excluir a Ordem de Serviço ${os.numero_os || ''}?\n\nEsta ação não pode ser desfeita.`)) return;
        const sb = getSb();
        if (!sb) return;
        try {
            const { error } = await sb.from('manutencao_ordens_servico').delete().eq('id', osId);
            if (error) throw error;
            if (typeof window.registrarLog === 'function') {
                window.registrarLog('manutencao', 'EXCLUSÃO', `Excluiu Ordem de Serviço ${os.numero_os || osId}.`);
            }
            notify('Ordem de Serviço excluída!');
            await loadPlanosAndOSData();
        } catch (err) {
            alert('Erro ao excluir O.S.: ' + err.message);
        }
    };

    // --------------------------------------------------------------------------
    //  IMPRESSÃO / CHECKLIST A4 DA ORDEM DE SERVIÇO
    // --------------------------------------------------------------------------
    window.printMaintOS = function (osId) {
        const os = posState.ordensServico.find(o => o.id === osId);
        if (!os) return;
        const ms = getMState();
        const veh = (ms.vehicles || []).find(v => String(v.id) === String(os.veiculo_id));
        const forn = (ms.oficinas || []).find(f => String(f.id) === String(os.oficina_id));
        const planNames = (Array.isArray(os.plano_ids) ? os.plano_ids : [])
            .map(pid => posState.planos.find(p => String(p.id) === String(pid))?.nome)
            .filter(Boolean);

        const rowsHtml = (os.itens || []).map((it, idx) => {
            const acao = findLookupName(ms.acoes, it.acao_id, '-');
            const tipo = findLookupName(ms.tipos, it.tipo_id, '-');
            let ctrlTxt = '-';
            if (it.controle_proxima_troca === 'KM') ctrlTxt = it.intervalo_km ? `A cada ${parseFloat(it.intervalo_km).toLocaleString('pt-BR')} km` : 'Por KM';
            else if (it.controle_proxima_troca === 'DATA') ctrlTxt = it.intervalo_meses ? `A cada ${it.intervalo_meses} mês(es)` : 'Por Data';

            return `
                <tr>
                    <td style="text-align:center; font-weight:700;">${idx + 1}</td>
                    <td>
                        <div style="font-weight:700;">${esc(it.descricao)}</div>
                        ${it.plano_nome ? `<div style="font-size:10px; color:#047857;">Plano: ${esc(it.plano_nome)}</div>` : ''}
                    </td>
                    <td style="text-align:center; font-weight:700;">${esc(acao)}</td>
                    <td style="text-align:center;">${esc(tipo)}</td>
                    <td style="text-align:center;">${esc(ctrlTxt)}</td>
                    <td>${esc(it.observacao || '-')}</td>
                    <td style="text-align:center; font-size:15px;">&#9744;</td>
                </tr>
            `;
        }).join('');

        const win = window.open('', '_blank', 'width=940,height=740');
        if (!win) {
            return alert('Habilite pop-ups no navegador para imprimir a Ordem de Serviço.');
        }

        win.document.write(`
            <!DOCTYPE html>
            <html lang="pt-BR">
            <head>
                <meta charset="UTF-8">
                <title>${esc(os.numero_os || 'Ordem de Serviço')} - FrotaLink</title>
                <style>
                    body { font-family: Arial, Helvetica, sans-serif; color: #0f172a; margin: 24px; font-size: 12px; }
                    .os-head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 12px; margin-bottom: 14px; }
                    .os-title { font-size: 20px; font-weight: 800; margin: 0; }
                    .os-num { font-size: 18px; font-weight: 800; color: #059669; border: 2px solid #059669; padding: 4px 12px; border-radius: 6px; }
                    .info-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px 16px; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px 14px; margin-bottom: 14px; }
                    .info-item strong { display: block; font-size: 10px; text-transform: uppercase; color: #475569; }
                    .info-item span { font-size: 13px; font-weight: 700; }
                    table { width: 100%; border-collapse: collapse; margin-top: 8px; }
                    th, td { border: 1px solid #cbd5e1; padding: 7px 8px; text-align: left; vertical-align: middle; }
                    th { background: #ecfdf5; color: #065f46; font-size: 10.5px; text-transform: uppercase; }
                    .obs-box { margin-top: 12px; border: 1px solid #cbd5e1; border-radius: 8px; padding: 8px 12px; min-height: 44px; }
                    .signs { display: grid; grid-template-columns: 1fr 1fr; gap: 40px; margin-top: 46px; text-align: center; }
                    .sign-line { border-top: 1px solid #334155; padding-top: 5px; font-size: 11px; color: #334155; }
                    @media print { body { margin: 10mm; } button.no-print { display: none; } }
                </style>
            </head>
            <body>
                <div class="os-head">
                    <div>
                        <h1 class="os-title">ORDEM DE SERVIÇO — FROTA</h1>
                        <div style="color:#475569; margin-top:2px;">FrotaLink • Controle de Manutenção</div>
                    </div>
                    <div style="text-align:right;">
                        <div class="os-num">${esc(os.numero_os || 'O.S.')}</div>
                        <div style="font-size:11px; color:#475569; margin-top:4px;">Emissão: ${formatDateBR(os.data_emissao)}</div>
                    </div>
                </div>

                <div class="info-grid">
                    <div class="info-item"><strong>Veículo (Placa / Modelo)</strong><span>${esc(veh?.placa || '-')} ${veh?.modelo ? '• ' + esc(veh.modelo) : ''}</span></div>
                    <div class="info-item"><strong>KM na Emissão</strong><span>${formatKM(os.km_atual)}</span></div>
                    <div class="info-item"><strong>Oficina / Fornecedor</strong><span>${esc(forn?.nome || '-')}</span></div>
                    <div class="info-item"><strong>Plano(s) Aplicado(s)</strong><span>${planNames.length > 0 ? esc(planNames.join(', ')) : 'Personalizado / Avulso'}</span></div>
                </div>

                <table>
                    <thead>
                        <tr>
                            <th style="width:32px; text-align:center;">#</th>
                            <th>Serviço / Descrição</th>
                            <th style="width:110px; text-align:center;">Ação</th>
                            <th style="width:95px; text-align:center;">Tipo</th>
                            <th style="width:115px; text-align:center;">Próx. Controle</th>
                            <th style="width:170px;">Observação</th>
                            <th style="width:55px; text-align:center;">OK</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${rowsHtml}
                    </tbody>
                </table>

                <div class="obs-box">
                    <strong style="font-size:10px; text-transform:uppercase; color:#475569; display:block; margin-bottom:3px;">Observações Gerais da O.S.</strong>
                    <div>${esc(os.observacoes || 'Executar apenas os serviços autorizados acima. Informar na Nota Fiscal a placa do veículo e o número desta O.S.')}</div>
                </div>

                <div class="signs">
                    <div class="sign-line">Responsável Frota / Autorização</div>
                    <div class="sign-line">Responsável Oficina (${esc(forn?.nome || 'Fornecedor')})</div>
                </div>

                <script>window.onload = function() { window.print(); };</script>
            </body>
            </html>
        `);
        win.document.close();
    };
})();
