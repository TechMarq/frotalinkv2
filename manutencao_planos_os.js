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
        selectedOsPlanIds: [],
        origemMaintIds: [],
        selectedOsIdsForCard: [],
        selectedOsVehicleIdForCard: null,
        currentDriverCardData: null,
        concludingOsId: null,
        osAlertDays: (() => {
            try {
                const v = parseInt(localStorage.getItem('frotalink_os_alert_days'), 10);
                return Number.isFinite(v) && v >= 0 && v <= 3650 ? v : 7;
            } catch (_) {
                return 7;
            }
        })(),
        osOnlyOverdueFilter: false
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
        AGENDADA: { label: 'AGENDADA', bg: 'rgba(99, 102, 241, 0.14)', color: '#4f46e5', border: 'rgba(99, 102, 241, 0.35)' },
        EM_EXECUCAO: { label: 'EM EXECUÇÃO', bg: 'rgba(245, 158, 11, 0.15)', color: '#d97706', border: 'rgba(245, 158, 11, 0.38)' },
        PARCIAL: { label: 'PARCIAL', bg: 'rgba(124, 58, 237, 0.14)', color: '#7c3aed', border: 'rgba(124, 58, 237, 0.36)' },
        FATURADA: { label: 'FATURADA', bg: 'rgba(16, 185, 129, 0.15)', color: '#059669', border: 'rgba(16, 185, 129, 0.38)' },
        CONCLUIDA: { label: 'CONCLUÍDA', bg: 'rgba(13, 148, 136, 0.15)', color: '#0d9488', border: 'rgba(13, 148, 136, 0.38)' },
        CANCELADA: { label: 'CANCELADA', bg: 'rgba(239, 68, 68, 0.14)', color: '#dc2626', border: 'rgba(239, 68, 68, 0.35)' }
    };

    function isOsItemPending(it) {
        return !it?.status || String(it.status).toUpperCase() === 'PENDENTE';
    }

    function getOsItemsProgress(os) {
        const itens = os?.itens || os?.manutencao_os_itens || [];
        let pending = 0, faturado = 0, concluido = 0;
        itens.forEach(it => {
            const st = String(it?.status || 'PENDENTE').toUpperCase();
            if (st === 'FATURADO') faturado++;
            else if (st === 'CONCLUIDO') concluido++;
            else pending++;
        });
        return { total: itens.length, pending, faturado, concluido, done: faturado + concluido };
    }

    function normalizeOsMatchText(str) {
        return String(str || '')
            .replace(/\[ID:[^\]]+\]\s*/gi, '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/\s+/g, ' ')
            .trim()
            .toUpperCase();
    }

    function mergeNotaNumbersLocal(notasArr) {
        const parts = [];
        const seen = new Set();
        (Array.isArray(notasArr) ? notasArr : []).forEach(raw => {
            String(raw || '').split(/[,;|]+/).forEach(tok => {
                const s = tok.trim();
                if (!s) return;
                const k = s.toUpperCase();
                if (!seen.has(k)) {
                    seen.add(k);
                    parts.push(s);
                }
            });
        });
        return parts.length > 0 ? parts.join(', ') : null;
    }

    function computeOsStatusFromItemsLocal(items, osHead) {
        const arr = Array.isArray(items) ? items : [];
        const cur = String(osHead?.status || 'ABERTA').toUpperCase();
        if (cur === 'CANCELADA') return 'CANCELADA';
        if (arr.length === 0) return cur || 'ABERTA';
        let pending = 0, faturado = 0, concluido = 0;
        arr.forEach(it => {
            const st = String(it?.status || 'PENDENTE').toUpperCase();
            if (st === 'FATURADO') faturado++;
            else if (st === 'CONCLUIDO') concluido++;
            else pending++;
        });
        if (pending === arr.length) {
            if (osHead?.data_agendamento) return 'AGENDADA';
            if (cur === 'EM_EXECUCAO') return 'EM_EXECUCAO';
            return 'ABERTA';
        }
        if (pending > 0) return 'PARCIAL';
        if (faturado > 0) return 'FATURADA';
        if (concluido > 0) return 'CONCLUIDA';
        return cur || 'ABERTA';
    }

    window._osReopenHelpers = {
        normalizeOsMatchText,
        mergeNotaNumbersLocal,
        computeOsStatusFromItemsLocal
    };

    function getOSDaysOpen(dataEmissao, refDate = new Date()) {
        if (!dataEmissao) return null;
        const raw = String(dataEmissao).slice(0, 10);
        const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (!m) return null;
        const emissaoMid = new Date(parseInt(m[1], 10), parseInt(m[2], 10) - 1, parseInt(m[3], 10));
        if (isNaN(emissaoMid.getTime())) return null;
        const todayMid = new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate());
        const diff = Math.floor((todayMid - emissaoMid) / 86400000);
        return diff < 0 ? 0 : diff;
    }

    function isOSStatusOpenForAlert(status) {
        return ['ABERTA', 'AGENDADA', 'EM_EXECUCAO', 'PARCIAL'].includes(String(status || '').toUpperCase());
    }

    function isOSOverdueAlert(os, limitDays, refDate = new Date()) {
        const limit = parseInt(limitDays, 10);
        if (!Number.isFinite(limit) || limit <= 0) return false;
        if (!isOSStatusOpenForAlert(os?.status)) return false;
        const days = getOSDaysOpen(os?.data_emissao, refDate);
        return days !== null && days > limit;
    }

    window._osAlertHelpers = {
        getOSDaysOpen,
        isOSStatusOpenForAlert,
        isOSOverdueAlert
    };

    function getOSAlertScopeKey() {
        return window.currentEmpresaId ? String(window.currentEmpresaId) : 'global';
    }

    async function loadOSAlertConfig() {
        const sb = getSb();
        if (!sb) return;
        try {
            const scope = getOSAlertScopeKey();
            const scopes = scope === 'global' ? ['global'] : [scope, 'global'];
            const { data, error } = await sb
                .from('manutencao_os_config')
                .select('empresa_scope, alerta_dias_aberta')
                .in('empresa_scope', scopes);
            if (error) {
                const code = String(error.code || '').toUpperCase();
                if (code === '42P01' || code === 'PGRST205') return;
                console.warn('[Alerta O.S.] Aviso ao carregar configuração:', error);
                return;
            }
            if (Array.isArray(data) && data.length > 0) {
                const row = data.find(r => r.empresa_scope === scope) || data.find(r => r.empresa_scope === 'global') || data[0];
                const val = parseInt(row?.alerta_dias_aberta, 10);
                if (Number.isFinite(val) && val >= 0 && val <= 3650) {
                    posState.osAlertDays = val;
                    try { localStorage.setItem('frotalink_os_alert_days', String(val)); } catch (_) {}
                }
            }
        } catch (err) {
            console.warn('[Alerta O.S.] Aviso ao carregar configuração:', err);
        }
    }

    window.toggleOSAlertConfigEdit = function (forceShow) {
        if (!hasPerm('manutencao_emissao_os', 'edit')) {
            return notify('Você não tem permissão para alterar o alerta de O.S.', 'error');
        }
        const inline = document.getElementById('osAlertConfigInline');
        const btn = document.getElementById('osAlertConfigBtn');
        const inp = document.getElementById('osAlertDaysInput');
        if (!inline) return;
        const shouldShow = typeof forceShow === 'boolean' ? forceShow : (inline.style.display === 'none' || !inline.style.display);
        inline.style.display = shouldShow ? 'flex' : 'none';
        if (btn) btn.style.display = shouldShow ? 'none' : 'inline-flex';
        if (shouldShow && inp) {
            inp.value = String(posState.osAlertDays ?? 7);
            setTimeout(() => { inp.focus(); inp.select(); }, 30);
        }
    };

    window.saveOSAlertDays = async function () {
        if (!hasPerm('manutencao_emissao_os', 'edit')) {
            return notify('Você não tem permissão para alterar o alerta de O.S.', 'error');
        }
        const inp = document.getElementById('osAlertDaysInput');
        const raw = inp ? String(inp.value).trim() : '';
        const val = parseInt(raw, 10);
        if (!/^\d+$/.test(raw) || !Number.isFinite(val) || val < 0 || val > 3650) {
            return notify('Informe um número inteiro de dias entre 0 e 3650 (0 desativa o alerta).', 'error');
        }

        const scope = getOSAlertScopeKey();
        const userNome = window.currentUserDisplayName || window.currentUserEmail || window.currentUserName || 'Sistema';
        let savedRemote = false;
        let schemaMissingCfg = false;

        const sb = getSb();
        if (sb) {
            try {
                const { error } = await sb
                    .from('manutencao_os_config')
                    .upsert({
                        empresa_scope: scope,
                        alerta_dias_aberta: val,
                        updated_by: userNome,
                        updated_at: new Date().toISOString()
                    }, { onConflict: 'empresa_scope' });
                if (error) {
                    const code = String(error.code || '').toUpperCase();
                    if (code === '42P01' || code === 'PGRST205') {
                        schemaMissingCfg = true;
                    } else {
                        throw error;
                    }
                } else {
                    savedRemote = true;
                }
            } catch (err) {
                alert('Erro ao salvar limite de alerta no servidor: ' + err.message);
                return;
            }
        }

        posState.osAlertDays = val;
        try { localStorage.setItem('frotalink_os_alert_days', String(val)); } catch (_) {}
        if (val === 0) posState.osOnlyOverdueFilter = false;
        toggleOSAlertConfigEdit(false);
        renderOSView();

        if (savedRemote && typeof window.registrarLog === 'function') {
            window.registrarLog('manutencao', 'ALTERAÇÃO', val === 0 ? 'Desativou o alerta de O.S. em aberto.' : `Definiu o alerta de O.S. em aberto para mais de ${val} dia(s).`);
        }

        if (schemaMissingCfg) {
            notify('Salvo localmente! Execute sql/67_os_alerta_dias.sql no Supabase para sincronizar com toda a equipe.', 'info');
        } else if (val === 0) {
            notify('Alerta de O.S. em aberto desativado.');
        } else {
            notify(`Alerta atualizado: O.S. abertas há mais de ${val} ${val === 1 ? 'dia' : 'dias'}.`);
        }
    };

    window.toggleOSOverdueFilter = function () {
        if (!posState.osAlertDays || posState.osAlertDays <= 0) {
            return notify('O alerta de O.S. em aberto está desativado (0 dias). Defina um limite de dias para usar este filtro.', 'info');
        }
        posState.osOnlyOverdueFilter = !posState.osOnlyOverdueFilter;
        if (posState.osOnlyOverdueFilter && ['FATURADA', 'CONCLUIDA', 'CANCELADA'].includes(posState.osStatusFilter)) {
            posState.osStatusFilter = 'TODOS';
            document.querySelectorAll('.os-filter-pill').forEach(btn => {
                btn.classList.toggle('active', btn.dataset.status === 'TODOS');
            });
        }
        renderOSView();
    };

    function updateOSAlertIndicator() {
        const limit = posState.osAlertDays;
        const active = Number.isFinite(limit) && limit > 0;
        const overdueCount = active
            ? (posState.ordensServico || []).filter(o => isOSOverdueAlert(o, limit)).length
            : 0;

        const tabBadge = document.getElementById('osTabAlertBadge');
        if (tabBadge) {
            if (active && overdueCount > 0) {
                tabBadge.textContent = String(overdueCount);
                tabBadge.title = `${overdueCount} O.S. aberta(s) há mais de ${limit} ${limit === 1 ? 'dia' : 'dias'}`;
                tabBadge.style.display = 'inline-flex';
            } else {
                tabBadge.style.display = 'none';
            }
        }

        const topBar = document.getElementById('osAlertTopBar');
        const filterBtn = document.getElementById('osAlertFilterBtn');
        const textEl = document.getElementById('osAlertIndicatorText');
        const tagEl = document.getElementById('osAlertFilterTag');
        const cfgBtn = document.getElementById('osAlertConfigBtn');
        const cfgBtnTxt = document.getElementById('osAlertConfigBtnText');
        const cfgInline = document.getElementById('osAlertConfigInline');

        if (topBar) topBar.classList.toggle('has-overdue', active && overdueCount > 0);
        if (filterBtn) filterBtn.classList.toggle('active', active && posState.osOnlyOverdueFilter);

        if (textEl) {
            if (!active) {
                textEl.textContent = 'Alerta de O.S. em aberto desativado';
            } else if (overdueCount === 0) {
                textEl.textContent = `Nenhuma O.S. aberta há mais de ${limit} ${limit === 1 ? 'dia' : 'dias'}`;
            } else {
                textEl.textContent = `${overdueCount} O.S. aberta${overdueCount === 1 ? '' : 's'} há mais de ${limit} ${limit === 1 ? 'dia' : 'dias'}`;
            }
        }

        if (tagEl) {
            if (!active) {
                tagEl.style.display = 'none';
            } else if (posState.osOnlyOverdueFilter) {
                tagEl.textContent = 'Filtro ativo · Limpar';
                tagEl.style.display = 'inline-block';
            } else if (overdueCount > 0) {
                tagEl.textContent = 'Filtrar';
                tagEl.style.display = 'inline-block';
            } else {
                tagEl.style.display = 'none';
            }
        }

        if (cfgBtn) {
            const canCfg = hasPerm('manutencao_emissao_os', 'edit');
            const isEditingCfg = cfgInline && cfgInline.style.display === 'flex';
            cfgBtn.style.display = (canCfg && !isEditingCfg) ? 'inline-flex' : 'none';
        }
        if (cfgBtnTxt) {
            cfgBtnTxt.textContent = active ? `Alerta: > ${limit}d` : 'Alerta: Desativado';
        }
    }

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

    function hasPerm(mod, action) {
        if (String(window.currentUserRole || '').toLowerCase() === 'admin') return true;
        if (typeof window.canDo === 'function') return !!window.canDo(mod, action);
        return false;
    }

    function norm(str) {
        return String(str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    }

    function fornParts(forn) {
        if (typeof window.getMaintFornecedorParts === 'function') {
            return window.getMaintFornecedorParts(forn);
        }
        const razao = String(forn?.nome || '').trim();
        const fantasia = String(forn?.nome_fantasia || '').trim();
        const normCmp = s => norm(s).replace(/\s+/g, ' ');
        const hasDistinctFantasia = !!(fantasia && (!razao || normCmp(fantasia) !== normCmp(razao)));
        return {
            primary: hasDistinctFantasia ? fantasia : (razao || fantasia || ''),
            secondary: (hasDistinctFantasia && razao) ? razao : '',
            fantasia,
            razao,
            hasDistinctFantasia
        };
    }

    function fornInline(forn, fallback = '---', opts = {}) {
        if (typeof window.formatMaintFornecedorInline === 'function') {
            return window.formatMaintFornecedorInline(forn, fallback, opts);
        }
        const { primary, secondary } = fornParts(forn);
        if (!primary) return opts.uppercase ? String(fallback).toUpperCase() : String(fallback);
        const label = secondary ? `${primary} (${secondary})` : primary;
        return opts.uppercase ? label.toUpperCase() : label;
    }

    function fornCellHtml(forn, fallback = '---', opts = {}) {
        if (typeof window.formatMaintFornecedorCellHtml === 'function') {
            return window.formatMaintFornecedorCellHtml(forn, fallback, opts);
        }
        const { primary, secondary } = fornParts(forn);
        const primaryStyle = opts.primaryStyle || 'font-size: 0.8rem; font-weight: 700; color: var(--text-main); line-height: 1.25;';
        const secondaryStyle = opts.secondaryStyle || 'font-size: 0.7rem; font-weight: 500; color: #64748b; margin-top: 2px; line-height: 1.2;';
        if (!primary) return `<span style="color: var(--text-muted, #64748b); font-size: 0.78rem;">${esc(fallback)}</span>`;
        if (secondary) return `<div style="${primaryStyle}">${esc(primary)}</div><div style="${secondaryStyle}">${esc(secondary)}</div>`;
        return `<div style="${primaryStyle}">${esc(primary)}</div>`;
    }

    function formatDateBR(dateStr) {
        if (!dateStr) return '-';
        const clean = String(dateStr).split('T')[0];
        const parts = clean.split('-');
        if (parts.length !== 3) return dateStr;
        return `${parts[2]}/${parts[1]}/${parts[0]}`;
    }

    function formatDateWithWeekdayBR(dateStr) {
        if (!dateStr) return '-';
        const clean = String(dateStr).split('T')[0];
        const match = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (!match) return formatDateBR(dateStr);
        const y = parseInt(match[1], 10);
        const m = parseInt(match[2], 10);
        const d = parseInt(match[3], 10);
        const dt = new Date(y, m - 1, d);
        if (Number.isNaN(dt.getTime()) || dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) {
            return formatDateBR(dateStr);
        }
        const dias = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
        return `${match[3]}/${match[2]}/${match[1]} · ${dias[dt.getDay()]}`;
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

            // Auto-reconciliação segura item a item: cruza com compra_itens antes de baixar (nunca fecha O.S. inteira cegamente)
            const openOsList = posState.ordensServico.filter(os => ['ABERTA', 'AGENDADA', 'EM_EXECUCAO'].includes(os.status));
            if (openOsList.length > 0) {
                try {
                    const openOsIds = openOsList.map(o => o.id);
                    const { data: linkedCompras, error: lcErr } = await sb
                        .from('compras')
                        .select('id, numero_nota, manutencao_os_id, created_at')
                        .in('manutencao_os_id', openOsIds);
                    if (!lcErr && Array.isArray(linkedCompras) && linkedCompras.length > 0) {
                        const comprasByOsId = {};
                        const linkedCompraIds = [];
                        linkedCompras.forEach(cp => {
                            if (!cp?.manutencao_os_id || !cp?.id) return;
                            const key = String(cp.manutencao_os_id);
                            if (!comprasByOsId[key]) comprasByOsId[key] = [];
                            comprasByOsId[key].push(cp);
                            linkedCompraIds.push(String(cp.id));
                        });

                        const { data: cItensData, error: ciErr } = await sb
                            .from('compra_itens')
                            .select('compra_id, servico_id, produto')
                            .in('compra_id', linkedCompraIds);

                        if (!ciErr && Array.isArray(cItensData)) {
                            const cItensByCompra = {};
                            cItensData.forEach(ci => {
                                const cid = String(ci.compra_id || '');
                                if (!cItensByCompra[cid]) cItensByCompra[cid] = [];
                                cItensByCompra[cid].push(ci);
                            });

                            const nowIso = new Date().toISOString();
                            for (const os of openOsList) {
                                const osCompras = comprasByOsId[String(os.id)] || [];
                                if (osCompras.length === 0) continue;

                                // Se a O.S. já possui rastreio parcial/individual por item, não sobrescreve
                                const hasItemTracking = (os.itens || []).some(it => it.status && String(it.status).toUpperCase() !== 'PENDENTE');
                                if (hasItemTracking) continue;

                                const matchedItems = [];
                                const matchedIds = new Set();

                                for (const comp of osCompras) {
                                    const compItens = cItensByCompra[String(comp.id)] || [];
                                    if (compItens.length === 0) continue;
                                    const usedCiIdx = new Set();
                                    const osMatchedForComp = [];

                                    (os.itens || []).forEach(oi => {
                                        if (matchedIds.has(String(oi.id))) return;
                                        const oiDesc = normalizeOsMatchText(oi.descricao);
                                        const hitIdx = compItens.findIndex((ci, idx) => {
                                            if (usedCiIdx.has(idx)) return false;
                                            if (oi.servico_id && ci.servico_id && String(oi.servico_id) === String(ci.servico_id)) return true;
                                            const ciDesc = normalizeOsMatchText(ci.produto);
                                            return !!(oiDesc && ciDesc && oiDesc === ciDesc);
                                        });
                                        if (hitIdx !== -1) {
                                            usedCiIdx.add(hitIdx);
                                            matchedIds.add(String(oi.id));
                                            osMatchedForComp.push(oi);
                                        }
                                    });

                                    if (osMatchedForComp.length > 0) {
                                        const notaStr = String(comp.numero_nota || comp.id);
                                        const compAt = comp.created_at || nowIso;
                                        const { error: itUpdErr } = await sb
                                            .from('manutencao_os_itens')
                                            .update({
                                                status: 'FATURADO',
                                                compra_id: String(comp.id),
                                                numero_nota: notaStr,
                                                concluido_em: compAt
                                            })
                                            .in('id', osMatchedForComp.map(x => x.id));

                                        if (!itUpdErr) {
                                            osMatchedForComp.forEach(oi => {
                                                oi.status = 'FATURADO';
                                                oi.compra_id = String(comp.id);
                                                oi.numero_nota = notaStr;
                                                oi.concluido_em = compAt;
                                                matchedItems.push(oi);
                                            });
                                        }
                                    }
                                }

                                // Se nenhum item da O.S. casou com itens da nota, NÃO altera a O.S.
                                if (matchedItems.length === 0) continue;

                                const nextStatus = computeOsStatusFromItemsLocal(os.itens, os);
                                const fatItems = (os.itens || []).filter(i => String(i.status || '').toUpperCase() === 'FATURADO');
                                const mergedNotas = mergeNotaNumbersLocal(fatItems.map(i => i.numero_nota));
                                const lastCompraId = fatItems.length > 0 ? (fatItems[fatItems.length - 1].compra_id || null) : null;
                                const fatPayload = {
                                    status: nextStatus,
                                    compra_id: lastCompraId,
                                    numero_nota: mergedNotas,
                                    faturada_em: (nextStatus === 'FATURADA' || nextStatus === 'PARCIAL') ? (os.faturada_em || nowIso) : null,
                                    updated_at: nowIso
                                };
                                const { error: recErr } = await sb
                                    .from('manutencao_ordens_servico')
                                    .update(fatPayload)
                                    .eq('id', os.id);
                                if (!recErr) {
                                    Object.assign(os, fatPayload);
                                    const origemIds = Array.from(new Set(
                                        matchedItems.map(it => it.manutencao_origem_id).filter(Boolean).map(String)
                                    ));
                                    if (origemIds.length > 0) {
                                        await sb.from('manutencoes')
                                            .update({
                                                status: 'CONCLUIDO',
                                                autorizacao_motivo: `Concluído automaticamente pelo faturamento da ${os.numero_os || 'O.S.'} (Nota #${fatPayload.numero_nota})`,
                                                autorizado_em: nowIso
                                            })
                                            .in('id', origemIds)
                                            .eq('status', 'AGENDADO');
                                    }
                                }
                            }
                        }
                    }
                } catch (recEx) {
                    console.warn('[Planos/O.S.] Aviso ao reconciliar O.S. faturadas:', recEx);
                }
            }
        } catch (err) {
            console.warn('[Planos/O.S.] Aviso ao carregar:', err);
        }

        await loadOSAlertConfig();
        renderPlanosView();
        renderOSView();
        if (typeof window.renderMaintTable === 'function') {
            window.renderMaintTable();
        }
    };

    // Retorna a O.S. em aberto (ABERTA ou EM_EXECUCAO) vinculada a um registro da tabela manutencoes
    window.getOpenOSForMaintId = function (maintId) {
        if (!maintId) return null;
        const target = String(maintId);
        return (posState.ordensServico || []).find(os => {
            if (os.status !== 'ABERTA' && os.status !== 'EM_EXECUCAO') return false;
            if (Array.isArray(os.origem_manutencao_ids) && os.origem_manutencao_ids.some(id => String(id) === target)) {
                return true;
            }
            return (os.itens || []).some(it => it.manutencao_origem_id && String(it.manutencao_origem_id) === target);
        }) || null;
    };

    // Retorna todas as O.S. em aberto (ABERTA ou EM_EXECUCAO) de um veículo específico
    window.getOpenOSListForVehicle = function (veiculoId) {
        if (!veiculoId) return [];
        const targetVeh = String(veiculoId);
        const ms = getMState();
        return (posState.ordensServico || [])
            .filter(os => String(os.veiculo_id) === targetVeh && (os.status === 'ABERTA' || os.status === 'EM_EXECUCAO'))
            .map(os => {
                const forn = (ms.oficinas || []).find(f => String(f.id) === String(os.oficina_id));
                return {
                    ...os,
                    oficinaNome: fornInline(forn, '')
                };
            });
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
                    ${!q && hasPerm('manutencao_planos', 'add') ? `<button type="button" class="btn-plus" data-perm="manutencao_planos:add" onclick="openPlanoModal()" style="margin: 0 auto;"><i data-lucide="plus" style="width:15px;"></i> Criar Primeiro Plano</button>` : ''}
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
                            ${hasPerm('manutencao_emissao_os', 'add') ? `
                                <button type="button" class="btn-plano-os" data-perm="manutencao_emissao_os:add" onclick="openOSModalFromPlano('${plano.id}')" title="Gerar Ordem de Serviço com este plano">
                                    <i data-lucide="file-plus-2" style="width: 14px; height: 14px;"></i> Gerar O.S.
                                </button>
                            ` : '<span></span>'}
                            <div style="display: flex; gap: 0.35rem;">
                                ${hasPerm('manutencao_planos', 'edit') ? `
                                    <button type="button" class="btn-action edit" data-perm="manutencao_planos:edit" onclick="openPlanoModal('${plano.id}')" title="Editar Plano">
                                        <i data-lucide="edit-2" style="width: 14px;"></i>
                                    </button>
                                ` : ''}
                                ${hasPerm('manutencao_planos', 'add') ? `
                                    <button type="button" class="btn-action" data-perm="manutencao_planos:add" onclick="duplicatePlano('${plano.id}')" title="Duplicar Plano">
                                        <i data-lucide="copy" style="width: 14px;"></i>
                                    </button>
                                ` : ''}
                                ${hasPerm('manutencao_planos', 'delete') ? `
                                    <button type="button" class="btn-action delete" data-perm="manutencao_planos:delete" onclick="deletePlano('${plano.id}')" title="Excluir Plano">
                                        <i data-lucide="trash-2" style="width: 14px;"></i>
                                    </button>
                                ` : ''}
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
        const requiredAction = planoId ? 'edit' : 'add';
        if (!hasPerm('manutencao_planos', requiredAction)) {
            return notify(`Você não tem permissão para ${planoId ? 'editar' : 'criar'} planos de manutenção.`, 'error');
        }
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
            resultsEl.innerHTML = '<div class="autocomplete-item" style="color: var(--text-muted); font-size: 0.78rem; cursor: default;" onmousedown="event.stopPropagation()" onclick="event.stopPropagation()">Nenhum serviço cadastrado com este termo (será usado o texto digitado)</div>';
        } else {
            resultsEl.innerHTML = matches.map((s, idx) => `
                <div class="autocomplete-item${idx === 0 ? ' ac-active' : ''}"
                    data-selectable="1"
                    data-ac-mode="${mode}"
                    data-ac-uid="${uid}"
                    data-sid="${esc(s.id)}"
                    data-sdesc="${esc(s.descricao)}"
                    onmousedown="event.preventDefault(); event.stopPropagation(); selectDraftService('${mode}', '${uid}', this.dataset.sid, this.dataset.sdesc, this)"
                    onclick="event.stopPropagation()">
                    <div class="pos-ac-top">
                        <span style="font-weight: 700; font-size: 0.82rem; color: #1a2e25;">${esc(s.descricao)}</span>
                    </div>
                </div>
            `).join('');
        }
        resultsEl.style.display = 'block';
    };

    function selectPosAutocompleteItem(itemEl) {
        if (!itemEl) return;
        if (itemEl.dataset.vid) {
            selectOSVehicle(itemEl.dataset.vid, itemEl.dataset.placa, itemEl.dataset.modelo, itemEl.dataset.km);
        } else if (itemEl.dataset.oid) {
            selectOSOficina(itemEl.dataset.oid, itemEl.dataset.onome);
        } else if (itemEl.dataset.sid) {
            selectDraftService(itemEl.dataset.acMode, itemEl.dataset.acUid, itemEl.dataset.sid, itemEl.dataset.sdesc, itemEl);
        }
    }

    window.handlePosAutocompleteKeydown = function (e, inputEl) {
        const wrapper = inputEl?.closest('.autocomplete-wrapper');
        const resultsEl = wrapper?.querySelector('.autocomplete-results');
        const isOpen = resultsEl && resultsEl.style.display !== 'none' && resultsEl.style.display !== '';

        if (!isOpen) {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                if (typeof inputEl.onfocus === 'function') inputEl.onfocus.call(inputEl);
            }
            return;
        }

        const items = Array.from(resultsEl.querySelectorAll('.autocomplete-item[data-selectable="1"]'));

        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            if (items.length === 0) return;
            e.preventDefault();
            e.stopPropagation();
            const curIdx = items.findIndex(el => el.classList.contains('ac-active'));
            const delta = e.key === 'ArrowDown' ? 1 : -1;
            const nextIdx = curIdx === -1
                ? (delta > 0 ? 0 : items.length - 1)
                : (curIdx + delta + items.length) % items.length;
            items.forEach(el => el.classList.remove('ac-active'));
            items[nextIdx].classList.add('ac-active');
            items[nextIdx].scrollIntoView({ block: 'nearest' });
            return;
        }

        if (e.key === 'Enter') {
            if (items.length > 0) {
                e.preventDefault();
                e.stopPropagation();
                const chosen = resultsEl.querySelector('.autocomplete-item[data-selectable="1"].ac-active') || items[0];
                selectPosAutocompleteItem(chosen);
            }
            return;
        }

        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            resultsEl.style.display = 'none';
            return;
        }

        if (e.key === 'Tab') {
            resultsEl.style.display = 'none';
        }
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
                                onfocus="handleDraftServiceSearch('${mode}', '${it.uid}', this)"
                                onkeydown="handlePosAutocompleteKeydown(event, this)">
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
        const requiredAction = posState.editingPlanoId ? 'edit' : 'add';
        if (!hasPerm('manutencao_planos', requiredAction)) {
            return notify(`Você não tem permissão para ${posState.editingPlanoId ? 'editar' : 'criar'} planos de manutenção.`, 'error');
        }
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
        if (!hasPerm('manutencao_planos', 'add')) {
            return notify('Você não tem permissão para duplicar/criar planos de manutenção.', 'error');
        }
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
        if (!hasPerm('manutencao_planos', 'delete')) {
            return notify('Você não tem permissão para excluir planos de manutenção.', 'error');
        }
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
        if (['FATURADA', 'CONCLUIDA', 'CANCELADA'].includes(posState.osStatusFilter)) {
            posState.osOnlyOverdueFilter = false;
        }
        document.querySelectorAll('.os-filter-pill').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.status === posState.osStatusFilter);
        });
        renderOSView();
    };

    window.filterOSView = function (query) {
        posState.osSearchQuery = query || '';
        renderOSView();
    };

    function updateOSFilteredVehicleKmBadge() {
        const badge = document.getElementById('osVehicleKmBadge');
        if (!badge) return;
        const ms = getMState();
        const vehiclesList = ms.vehicles || [];
        const query = posState.osSearchQuery || '';

        const helpers = window._maintVehicleKmHelpers;
        let veh = null;
        let kmStr = 'KM N/I';
        if (helpers && typeof helpers.resolveFilteredMaintVehicle === 'function') {
            veh = helpers.resolveFilteredMaintVehicle('', query, vehiclesList);
            if (veh) kmStr = helpers.formatMaintVehicleKm(veh);
        } else {
            const clean = String(query || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
            if (clean.length >= 6) {
                veh = vehiclesList.find(v => String(v.placa || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase() === clean) || null;
                if (veh) {
                    const km = Number(veh.km_atual) || 0;
                    kmStr = km > 0 ? km.toLocaleString('pt-BR') + ' km' : 'KM N/I';
                }
            }
        }

        if (!veh) {
            badge.style.display = 'none';
            return;
        }
        badge.innerHTML = `<i data-lucide="gauge" style="width: 15px; height: 15px; flex-shrink: 0;"></i><span class="km-plate">${esc(veh.placa || '')}</span><span style="opacity:0.45;">•</span><span style="font-size:0.7rem; opacity:0.8; font-weight:700;">KM Atual:</span><span class="km-value">${esc(kmStr)}</span>`;
        badge.style.display = 'inline-flex';
    }

    window.renderOSView = function () {
        const tbody = document.getElementById('osTableBody');
        if (!tbody) return;

        if (posState.schemaMissing) {
            tbody.innerHTML = `<tr><td colspan="8">${getSchemaWarningHtml()}</td></tr>`;
            updateOSKPIs();
            updateOSAlertIndicator();
            updateOSFilteredVehicleKmBadge();
            updateOSCardSelectionBar();
            if (window.lucide) lucide.createIcons();
            return;
        }

        updateOSKPIs();
        updateOSAlertIndicator();
        updateOSFilteredVehicleKmBadge();

        const ms = getMState();
        const q = norm(posState.osSearchQuery);
        const filtered = posState.ordensServico.filter(os => {
            if (posState.osStatusFilter !== 'TODOS' && os.status !== posState.osStatusFilter) return false;
            if (posState.osOnlyOverdueFilter && !isOSOverdueAlert(os, posState.osAlertDays)) return false;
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
                    <td colspan="8" style="text-align: center; padding: 2.5rem; color: var(--text-muted);">
                        ${q || posState.osStatusFilter !== 'TODOS'
                            ? 'Nenhuma Ordem de Serviço encontrada com esses filtros.'
                            : 'Nenhuma O.S. emitida até o momento. Clique em <strong>Nova O.S.</strong> ou gere a partir de um Plano!'}
                    </td>
                </tr>
            `;
            updateOSCardSelectionBar();
            if (window.lucide) lucide.createIcons();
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
                ? `<span onclick="event.stopPropagation(); if (typeof openCompraDetailsFromMaint === 'function') openCompraDetailsFromMaint('${esc(os.compra_id || os.numero_nota)}')"
                         style="cursor: pointer; font-size: 0.75rem; font-weight: 800; color: #059669; background: rgba(16,185,129,0.12); padding: 2px 8px; border-radius: 6px; border: 1px solid rgba(16,185,129,0.3); display: inline-flex; align-items: center; gap: 4px;"
                         title="Clique para abrir os detalhes da Nota Fiscal #${esc(os.numero_nota || os.compra_id)}">
                         <i data-lucide="external-link" style="width: 11px; height: 11px;"></i> NF #${esc(os.numero_nota || os.compra_id)}
                   </span>`
                : `<span style="font-size: 0.72rem; color: var(--text-muted);">Aguardando NF</span>`;

            const isClosed = os.status === 'FATURADA' || os.status === 'CONCLUIDA' || os.status === 'CANCELADA';
            const canSelectForCard = ['ABERTA', 'AGENDADA', 'EM_EXECUCAO', 'PARCIAL'].includes(os.status) && !!os.veiculo_id;
            const isSelectedForCard = canSelectForCard && (posState.selectedOsIdsForCard || []).includes(String(os.id));
            const prog = getOsItemsProgress(os);
            const progBadge = (prog.total > 0 && (os.status === 'PARCIAL' || prog.done > 0))
                ? `<span style="display:inline-block; margin-left:6px; font-size:0.66rem; font-weight:800; padding:1px 6px; border-radius:999px; background:${prog.pending > 0 ? 'rgba(124,58,237,0.12)' : 'rgba(13,148,136,0.12)'}; color:${prog.pending > 0 ? '#7c3aed' : '#0d9488'}; border:1px solid ${prog.pending > 0 ? 'rgba(124,58,237,0.3)' : 'rgba(13,148,136,0.3)'};">${prog.done}/${prog.total} baixado(s)</span>`
                : '';
            const manualSub = os.concluida_manualmente
                ? `<div style="margin-top:3px; font-size:0.68rem; color:#0d9488; font-weight:700;">Manual</div>`
                : '';
            const agendBadge = os.data_agendamento
                ? `<div><span class="os-agend-pill" title="Data Agendada para Execução"><i data-lucide="calendar-clock" style="width: 11px; height: 11px;"></i> Agend.: ${formatDateBR(os.data_agendamento)}</span></div>`
                : '';
            const daysOpen = getOSDaysOpen(os.data_emissao);
            const isOverdue = isOSOverdueAlert(os, posState.osAlertDays);
            const overdueBadge = isOverdue
                ? `<div><span class="os-overdue-pill" title="O.S. aberta há ${daysOpen} ${daysOpen === 1 ? 'dia' : 'dias'} (limite: > ${posState.osAlertDays} ${posState.osAlertDays === 1 ? 'dia' : 'dias'})"><i data-lucide="alert-triangle" style="width: 11px; height: 11px;"></i> Aberta há ${daysOpen} ${daysOpen === 1 ? 'dia' : 'dias'}</span></div>`
                : '';

            return `
                <tr class="${isOverdue ? 'os-row-overdue' : ''}" onclick="openOSDetailModal('${os.id}')" style="cursor: pointer;" title="Clique para ver detalhes da ${esc(os.numero_os || 'O.S.')}">
                    <td style="text-align: center; vertical-align: middle;" onclick="event.stopPropagation()">
                        ${canSelectForCard ? `
                            <input type="checkbox" class="maint-os-chk os-card-chk" data-os-id="${os.id}" ${isSelectedForCard ? 'checked' : ''}
                                   onchange="toggleSelectOSForCard('${os.id}', this.checked, this)"
                                   title="Selecionar O.S. para Gerar Card do Condutor">
                        ` : `<span style="color: #cbd5e1; font-size: 0.72rem;" title="Disponível apenas para O.S. Aberta, Agendada, Em Execução ou Parcial">—</span>`}
                    </td>
                    <td style="font-family: 'JetBrains Mono', monospace; font-weight: 800; color: #1a7a50; white-space: nowrap;">
                        ${esc(os.numero_os || 'OS')}
                    </td>
                    <td style="white-space: nowrap;">
                        <div>${formatDateBR(os.data_emissao)}</div>
                        ${overdueBadge}
                        ${agendBadge}
                    </td>
                    <td>
                        <div style="font-weight: 800; color: var(--text-main);">${esc(veh?.placa || 'N/I')}</div>
                        <div style="font-size: 0.72rem; color: var(--text-muted);">${esc(veh?.modelo || '-')} • ${formatKM(os.km_atual)}</div>
                    </td>
                    <td>${fornCellHtml(forn, 'Oficina N/I', { primaryStyle: 'font-weight: 700; color: var(--text-main); line-height: 1.25;', secondaryStyle: 'font-size: 0.72rem; color: var(--text-muted); font-weight: 500; margin-top: 2px; line-height: 1.2;' })}</td>
                    <td>
                        ${planBadges ? `<div style="display:flex; flex-wrap:wrap; gap:4px; margin-bottom:4px;">${planBadges}</div>` : ''}
                        <div style="font-size: 0.76rem; color: var(--text-muted); line-height: 1.35;">${itens.length} item(ns)${progBadge}: ${itemsSummary || '-'}</div>
                    </td>
                    <td>
                        <span style="display:inline-block; font-size: 0.7rem; font-weight: 800; padding: 3px 9px; border-radius: 999px; background: ${meta.bg}; color: ${meta.color}; border: 1px solid ${meta.border};">
                            ${meta.label}
                        </span>
                        ${manualSub}
                        <div style="margin-top: 4px;">${notaCell}</div>
                    </td>
                    <td style="text-align: center; white-space: nowrap;" onclick="event.stopPropagation()">
                        <div style="display: inline-flex; gap: 0.3rem; align-items: center;">
                            <button type="button" class="btn-action" data-perm="manutencao_emissao_os:view" onclick="openOSDetailModal('${os.id}')" title="Ver Detalhes da O.S." style="color: #1a7a50; border-color: rgba(26,122,80,0.3);">
                                <i data-lucide="eye" style="width: 14px;"></i>
                            </button>
                            <button type="button" class="btn-action" data-perm="manutencao_emissao_os:view" onclick="printMaintOS('${os.id}')" title="Imprimir / PDF da O.S." style="color: #0284c7; border-color: rgba(2,132,199,0.3);">
                                <i data-lucide="printer" style="width: 14px;"></i>
                            </button>
                            ${!isClosed && hasPerm('manutencao_emissao_os', 'edit') ? `
                                <button type="button" class="btn-action edit" data-perm="manutencao_emissao_os:edit" onclick="openOSModal('${os.id}')" title="Editar O.S.">
                                    <i data-lucide="edit-2" style="width: 14px;"></i>
                                </button>
                                ${os.status !== 'PARCIAL' ? `
                                    <button type="button" class="btn-action" data-perm="manutencao_emissao_os:edit" onclick="toggleOSExecutionStatus('${os.id}')" title="${os.status === 'EM_EXECUCAO' ? 'Voltar para Aberta' : 'Marcar Em Execução'}" style="color: #d97706;">
                                        <i data-lucide="${os.status === 'EM_EXECUCAO' ? 'rotate-ccw' : 'play'}" style="width: 14px;"></i>
                                    </button>
                                ` : ''}
                                <button type="button" class="btn-action" data-perm="manutencao_emissao_os:edit" onclick="openConcluirOSModal('${os.id}')" title="Concluir O.S. manualmente" style="color: #0d9488; border-color: rgba(13,148,136,0.35);">
                                    <i data-lucide="check-check" style="width: 14px;"></i>
                                </button>
                            ` : ''}
                            ${hasPerm('manutencao_emissao_os', 'delete') ? `
                                <button type="button" class="btn-action delete" data-perm="manutencao_emissao_os:delete" onclick="deleteOS('${os.id}')" title="Excluir O.S.">
                                    <i data-lucide="trash-2" style="width: 14px;"></i>
                                </button>
                            ` : ''}
                        </div>
                    </td>
                </tr>
            `;
        }).join('');

        updateOSCardSelectionBar();
        if (window.lucide) lucide.createIcons();
    };

    function updateOSKPIs() {
        const abertas = posState.ordensServico.filter(o => o.status === 'ABERTA' || o.status === 'AGENDADA' || o.status === 'PARCIAL').length;
        const exec = posState.ordensServico.filter(o => o.status === 'EM_EXECUCAO').length;
        const faturadas = posState.ordensServico.filter(o => o.status === 'FATURADA' || o.status === 'CONCLUIDA').length;
        const total = posState.ordensServico.length;

        const setTxt = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
        setTxt('osKpiAbertas', abertas);
        setTxt('osKpiExecucao', exec);
        setTxt('osKpiFaturadas', faturadas);
        setTxt('osKpiTotal', total);
    }

    window.openOSModalFromPlano = function (planoId) {
        if (!hasPerm('manutencao_emissao_os', 'add')) {
            return notify('Você não tem permissão para emitir Ordens de Serviço.', 'error');
        }
        if (typeof window.switchMainTab === 'function') {
            window.switchMainTab('os');
        }
        openOSModal(null, planoId);
    };

    window.openOSModalFromMaintItems = function (veiculoId, prefillItems = [], origemMaintIds = []) {
        if (!hasPerm('manutencao_emissao_os', 'add')) {
            return notify('Você não tem permissão para emitir Ordens de Serviço.', 'error');
        }
        openOSModal(null, null);
        const ms = getMState();
        const veh = (ms.vehicles || []).find(v => String(v.id) === String(veiculoId));

        const veicIdEl = document.getElementById('osVeiculoId');
        const veicSearchEl = document.getElementById('osVeiculoSearch');
        const kmEl = document.getElementById('osKmAtual');
        const ofiSearchEl = document.getElementById('osOficinaSearch');

        if (veh) {
            if (veicIdEl) veicIdEl.value = veh.id;
            if (veicSearchEl) veicSearchEl.value = veh.modelo ? `${veh.placa} - ${veh.modelo}` : veh.placa;
            if (kmEl) kmEl.value = parseFloat(veh.km_atual) || 0;
        } else if (veiculoId && veicIdEl) {
            veicIdEl.value = veiculoId;
        }

        posState.origemMaintIds = Array.isArray(origemMaintIds) ? origemMaintIds.map(String) : [];

        const baseTs = Date.now();
        posState.osDraftItems = (Array.isArray(prefillItems) ? prefillItems : []).map((it, idx) => ({
            uid: `osi_${baseTs}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
            manutencao_origem_id: it.manutencao_origem_id || null,
            plano_id: null,
            plano_nome: '',
            servico_id: it.servico_id || '',
            descricao: it.descricao || '',
            acao_id: it.acao_id || '',
            tipo_id: it.tipo_id || getPreventivaTipoId(),
            controle_proxima_troca: it.controle_proxima_troca || 'NENHUMA',
            intervalo_km: it.intervalo_km || '',
            intervalo_meses: it.intervalo_meses || '',
            observacao: it.observacao || ''
        }));

        renderDraftItemsList('os');
        if (window.lucide) lucide.createIcons();
        setTimeout(() => {
            if (ofiSearchEl) ofiSearchEl.focus();
        }, 90);
    };

    window.openOSModalWithAppendedMaintItems = function (osId, prefillItems = [], origemMaintIds = []) {
        if (!hasPerm('manutencao_emissao_os', 'edit')) {
            return notify('Você não tem permissão para editar ou incluir itens em O.S.', 'error');
        }
        const os = (posState.ordensServico || []).find(o => String(o.id) === String(osId));
        if (!os) {
            return alert('Ordem de Serviço selecionada não foi encontrada.');
        }
        if (os.status !== 'ABERTA' && os.status !== 'EM_EXECUCAO') {
            return alert('Só é possível incluir itens em uma O.S. com status Aberta ou Em Execução.');
        }

        openOSModal(os.id, null);

        const mergedOrigem = [...new Set([
            ...(Array.isArray(posState.origemMaintIds) ? posState.origemMaintIds : []),
            ...(Array.isArray(origemMaintIds) ? origemMaintIds : [])
        ].filter(Boolean).map(String))];
        posState.origemMaintIds = mergedOrigem;

        const existingOrigensInDraft = new Set(
            (posState.osDraftItems || []).map(it => it.manutencao_origem_id).filter(Boolean).map(String)
        );

        const baseTs = Date.now();
        const appended = [];
        (Array.isArray(prefillItems) ? prefillItems : []).forEach((it, idx) => {
            if (it.manutencao_origem_id && existingOrigensInDraft.has(String(it.manutencao_origem_id))) {
                return;
            }
            appended.push({
                uid: `osi_${baseTs}_app_${idx}_${Math.random().toString(36).slice(2, 6)}`,
                manutencao_origem_id: it.manutencao_origem_id || null,
                plano_id: null,
                plano_nome: '',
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

        posState.osDraftItems = [...(posState.osDraftItems || []), ...appended];
        renderDraftItemsList('os');
        if (window.lucide) lucide.createIcons();

        if (appended.length > 0) {
            const firstNewUid = appended[0].uid;
            setTimeout(() => {
                const el = document.getElementById(`pos_desc_${firstNewUid}`);
                if (el) {
                    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }
            }, 90);
        }
        notify(`${appended.length} item(ns) incluído(s) na ${os.numero_os || 'O.S.'}. Confira e clique em Salvar O.S.`);
    };

    window.openOSModal = function (osId = null, preSelectPlanoId = null) {
        const requiredAction = osId ? 'edit' : 'add';
        if (!hasPerm('manutencao_emissao_os', requiredAction)) {
            return notify(`Você não tem permissão para ${osId ? 'editar' : 'emitir'} Ordens de Serviço.`, 'error');
        }
        const modal = document.getElementById('modalOS');
        if (!modal) return;
        const ms = getMState();

        posState.editingOsId = osId;
        posState.selectedOsPlanIds = [];
        posState.osDraftItems = [];
        posState.origemMaintIds = [];

        const titleEl = document.getElementById('modalOSTitle');
        const veicIdEl = document.getElementById('osVeiculoId');
        const veicSearchEl = document.getElementById('osVeiculoSearch');
        const ofiIdEl = document.getElementById('osOficinaId');
        const ofiSearchEl = document.getElementById('osOficinaSearch');
        const dataEl = document.getElementById('osDataEmissao');
        const agendEl = document.getElementById('osDataAgendamento');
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
            if (ofiSearchEl) ofiSearchEl.value = forn ? fornInline(forn, forn.nome || '') : '';
            if (dataEl) dataEl.value = os.data_emissao || new Date().toISOString().split('T')[0];
            if (agendEl) agendEl.value = os.data_agendamento || '';
            if (kmEl) kmEl.value = os.km_atual || 0;
            if (statusEl) statusEl.value = os.status || 'ABERTA';
            if (obsEl) obsEl.value = os.observacoes || '';
            posState.selectedOsPlanIds = Array.isArray(os.plano_ids) ? [...os.plano_ids] : [];
            posState.origemMaintIds = Array.isArray(os.origem_manutencao_ids) ? [...os.origem_manutencao_ids] : [];
            posState.osDraftItems = (os.itens || []).map(it => ({
                uid: 'osi_' + Date.now() + Math.random().toString(36).slice(2, 7),
                manutencao_origem_id: it.manutencao_origem_id || null,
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
            if (agendEl) agendEl.value = '';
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
        posState.origemMaintIds = [];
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
            resultsEl.innerHTML = '<div class="autocomplete-item" style="color: var(--text-muted); font-size: 0.8rem; cursor: default;" onmousedown="event.stopPropagation()" onclick="event.stopPropagation()">Nenhum veículo encontrado</div>';
        } else {
            resultsEl.innerHTML = matches.map((v, idx) => `
                <div class="autocomplete-item${idx === 0 ? ' ac-active' : ''}"
                    data-selectable="1"
                    data-vid="${esc(v.id)}"
                    data-placa="${esc(v.placa)}"
                    data-modelo="${esc(v.modelo || '')}"
                    data-km="${parseFloat(v.km_atual) || 0}"
                    onmousedown="event.preventDefault(); event.stopPropagation(); selectOSVehicle(this.dataset.vid, this.dataset.placa, this.dataset.modelo, this.dataset.km)"
                    onclick="event.stopPropagation()">
                    <div class="pos-ac-top">
                        <span class="pos-ac-placa">${esc(v.placa)}</span>
                        <span class="pos-ac-km">${formatKM(v.km_atual)}</span>
                    </div>
                    <div class="pos-ac-sub">${esc(v.modelo || 'Modelo não informado')}</div>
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
            ? oficinas.filter(o => norm(`${o.nome || ''} ${o.nome_fantasia || ''} ${fornInline(o, '')}`).includes(q)).slice(0, 25)
            : oficinas.slice(0, 25);

        if (matches.length === 0) {
            resultsEl.innerHTML = '<div class="autocomplete-item" style="color: var(--text-muted); font-size: 0.8rem; cursor: default;" onmousedown="event.stopPropagation()" onclick="event.stopPropagation()">Nenhuma oficina/fornecedor encontrado</div>';
        } else {
            resultsEl.innerHTML = matches.map((o, idx) => {
                const p = fornParts(o);
                const inlineLabel = fornInline(o, o.nome || '');
                return `
                <div class="autocomplete-item${idx === 0 ? ' ac-active' : ''}"
                    data-selectable="1"
                    data-oid="${esc(o.id)}"
                    data-onome="${esc(inlineLabel)}"
                    onmousedown="event.preventDefault(); event.stopPropagation(); selectOSOficina(this.dataset.oid, this.dataset.onome)"
                    onclick="event.stopPropagation()">
                    <div class="pos-ac-top">
                        <span style="font-weight: 800; font-size: 0.82rem; color: #1a2e25;">${esc(p.primary || o.nome || '')}</span>
                    </div>
                    ${p.secondary ? `<div class="pos-ac-sub">${esc(p.secondary)}</div>` : ''}
                </div>
            `;
            }).join('');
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

    function collectOsOrigemMaintIds(os) {
        if (!os) return [];
        const fromArr = Array.isArray(os.origem_manutencao_ids) ? os.origem_manutencao_ids : [];
        const fromItems = (os.itens || []).map(it => it.manutencao_origem_id);
        return [...new Set([...fromArr, ...fromItems].filter(Boolean).map(String))];
    }

    function hasOtherOpenScheduledOS(maintId, excludeOsId) {
        const target = String(maintId);
        const excl = excludeOsId ? String(excludeOsId) : '';
        return (posState.ordensServico || []).some(o => {
            if (excl && String(o.id) === excl) return false;
            if (o.status !== 'ABERTA' && o.status !== 'EM_EXECUCAO') return false;
            if (!o.data_agendamento) return false;
            return collectOsOrigemMaintIds(o).includes(target);
        });
    }

    async function syncMaintRecordsScheduleStatus(sb, idsToSchedule = [], idsToRevert = [], currentOsId = null) {
        if (!sb) return;
        const ms = getMState();
        const maintList = ms.manutencoes || [];

        const scheduleSet = new Set((idsToSchedule || []).filter(Boolean).map(String));
        const toSchedule = [...scheduleSet].filter(id => {
            const m = maintList.find(item => String(item.id) === id);
            return !m || m.status !== 'CONCLUIDO';
        });

        const toRevert = [...new Set((idsToRevert || []).filter(Boolean).map(String))].filter(id => {
            if (scheduleSet.has(id)) return false;
            if (hasOtherOpenScheduledOS(id, currentOsId)) return false;
            const m = maintList.find(item => String(item.id) === id);
            return m && m.status === 'AGENDADO';
        });

        let changed = false;

        if (toSchedule.length > 0) {
            try {
                const { error } = await sb
                    .from('manutencoes')
                    .update({ status: 'AGENDADO', autorizacao_motivo: null, autorizado_em: null })
                    .in('id', toSchedule)
                    .neq('status', 'CONCLUIDO');
                if (error) throw error;

                toSchedule.forEach(id => {
                    const m = maintList.find(item => String(item.id) === id);
                    if (m && m.status !== 'CONCLUIDO') {
                        m.status = 'AGENDADO';
                        m.autorizacao_motivo = null;
                        m.autorizado_em = null;
                    }
                });
                changed = true;
            } catch (syncErr) {
                console.warn('[O.S.] Aviso ao alterar status dos itens vinculados para AGENDADO:', syncErr);
            }
        }

        if (toRevert.length > 0) {
            try {
                const { error } = await sb
                    .from('manutencoes')
                    .update({ status: 'PENDENTE', autorizacao_motivo: null, autorizado_em: null })
                    .in('id', toRevert)
                    .eq('status', 'AGENDADO');
                if (error) throw error;

                toRevert.forEach(id => {
                    const m = maintList.find(item => String(item.id) === id);
                    if (m && m.status === 'AGENDADO') {
                        m.status = 'PENDENTE';
                        m.autorizacao_motivo = null;
                        m.autorizado_em = null;
                    }
                });
                changed = true;
            } catch (revErr) {
                console.warn('[O.S.] Aviso ao reverter status dos itens vinculados para PENDENTE:', revErr);
            }
        }

        if (changed) {
            if (typeof window.calculateMaintStats === 'function') window.calculateMaintStats();
            if (typeof window.renderMaintAlerts === 'function') window.renderMaintAlerts();
        }
    }

    window.saveOS = async function (e, shouldPrintAfter = false) {
        if (e) e.preventDefault();
        const requiredAction = posState.editingOsId ? 'edit' : 'add';
        if (!hasPerm('manutencao_emissao_os', requiredAction)) {
            return notify(`Você não tem permissão para ${posState.editingOsId ? 'editar' : 'emitir'} Ordens de Serviço.`, 'error');
        }
        const sb = getSb();
        if (!sb) return;
        if (posState.schemaMissing) {
            return alert('Execute o script sql/57_manutencao_planos_os.sql no Supabase antes de emitir O.S.');
        }

        const veiculoId = document.getElementById('osVeiculoId')?.value;
        const oficinaId = document.getElementById('osOficinaId')?.value;
        const dataEmissao = document.getElementById('osDataEmissao')?.value || new Date().toISOString().split('T')[0];
        const dataAgendamento = (document.getElementById('osDataAgendamento')?.value || '').trim() || null;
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

        const isMissingOsExtCol = (err) => {
            const msg = String(err?.message || err?.details || err?.hint || '').toLowerCase();
            const code = String(err?.code || '').toUpperCase();
            return code === '42703' || code === 'PGRST204' ||
                msg.includes('data_agendamento') || msg.includes('origem_manutencao_ids') || msg.includes('manutencao_origem_id');
        };

        try {
            let osId = posState.editingOsId;
            let numeroOs = '';
            let usedSchemaFallback = false;

            const prevOs = osId ? posState.ordensServico.find(o => String(o.id) === String(osId)) : null;
            const prevOrigemIds = collectOsOrigemMaintIds(prevOs);

            const linkedOrigemIds = [...new Set(
                validItems.map(it => it.manutencao_origem_id).filter(Boolean).map(String)
            )];

            const payload = {
                veiculo_id: veiculoId,
                oficina_id: oficinaId,
                plano_ids: posState.selectedOsPlanIds,
                data_emissao: dataEmissao,
                data_agendamento: dataAgendamento,
                origem_manutencao_ids: linkedOrigemIds,
                km_atual: kmAtual,
                status,
                observacoes: observacoes || null,
                updated_at: new Date().toISOString()
            };

            const buildBaseOsPayload = (p) => {
                const clone = { ...p };
                delete clone.data_agendamento;
                delete clone.origem_manutencao_ids;
                return clone;
            };

            if (osId) {
                let res = await sb
                    .from('manutencao_ordens_servico')
                    .update(payload)
                    .eq('id', osId)
                    .select()
                    .single();
                if (res.error && isMissingOsExtCol(res.error)) {
                    usedSchemaFallback = true;
                    res = await sb
                        .from('manutencao_ordens_servico')
                        .update(buildBaseOsPayload(payload))
                        .eq('id', osId)
                        .select()
                        .single();
                }
                if (res.error) throw res.error;
                numeroOs = res.data.numero_os || '';
                await sb.from('manutencao_os_itens').delete().eq('os_id', osId);
            } else {
                const userEmail = window.currentUser?.email || localStorage.getItem('userEmail') || '';
                let res = await sb
                    .from('manutencao_ordens_servico')
                    .insert([{
                        ...payload,
                        usuario_emissao: userEmail || null,
                        empresa_id: window.currentEmpresaId || null
                    }])
                    .select()
                    .single();
                if (res.error && isMissingOsExtCol(res.error)) {
                    usedSchemaFallback = true;
                    res = await sb
                        .from('manutencao_ordens_servico')
                        .insert([{
                            ...buildBaseOsPayload(payload),
                            usuario_emissao: userEmail || null,
                            empresa_id: window.currentEmpresaId || null
                        }])
                        .select()
                        .single();
                }
                if (res.error) throw res.error;
                osId = res.data.id;
                numeroOs = res.data.numero_os || '';
            }

            const itemsPayload = validItems.map((it, idx) => ({
                os_id: osId,
                manutencao_origem_id: it.manutencao_origem_id || null,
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

            let itemsRes = await sb.from('manutencao_os_itens').insert(itemsPayload);
            if (itemsRes.error && isMissingOsExtCol(itemsRes.error)) {
                usedSchemaFallback = true;
                const fallbackItems = itemsPayload.map(({ manutencao_origem_id, ...rest }) => rest);
                itemsRes = await sb.from('manutencao_os_itens').insert(fallbackItems);
            }
            if (itemsRes.error) throw itemsRes.error;

            // Sincroniza automaticamente o status dos registros vinculados na aba Registros de Manutenção
            const isScheduledOpen = Boolean(dataAgendamento) && (status === 'ABERTA' || status === 'EM_EXECUCAO');
            const idsToSchedule = isScheduledOpen ? linkedOrigemIds : [];
            const idsToRevert = isScheduledOpen
                ? prevOrigemIds.filter(id => !linkedOrigemIds.includes(id))
                : [...new Set([...prevOrigemIds, ...linkedOrigemIds])];
            await syncMaintRecordsScheduleStatus(sb, idsToSchedule, idsToRevert, osId);

            if (typeof window.registrarLog === 'function') {
                const veh = (getMState().vehicles || []).find(v => String(v.id) === String(veiculoId));
                const forn = (getMState().oficinas || []).find(f => String(f.id) === String(oficinaId));
                window.registrarLog('manutencao', posState.editingOsId ? 'ALTERAÇÃO' : 'INCLUSÃO',
                    `${posState.editingOsId ? 'Atualizou' : 'Emitiu'} ${numeroOs || 'O.S.'} para ${veh?.placa || veiculoId} na oficina ${forn?.nome || oficinaId} (${itemsPayload.length} item(ns)).`);
            }

            notify(`${numeroOs || 'Ordem de Serviço'} salva com sucesso!`);
            if (usedSchemaFallback) {
                alert('O.S. salva, mas algumas colunas novas ainda não existem no banco.\nExecute sql/59_manutencao_os_agendamento_e_origem.sql no Supabase SQL Editor para gravar Agendamento e Vínculo com os Registros.');
            }
            closeOSModal();
            if (typeof window.clearMaintOsSelection === 'function') window.clearMaintOsSelection();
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
        if (!hasPerm('manutencao_emissao_os', 'edit')) {
            return notify('Você não tem permissão para alterar o status da O.S.', 'error');
        }
        const os = posState.ordensServico.find(o => o.id === osId);
        if (!os || ['FATURADA', 'CONCLUIDA', 'CANCELADA', 'PARCIAL'].includes(os.status)) return;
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
        if (!hasPerm('manutencao_emissao_os', 'delete')) {
            return notify('Você não tem permissão para excluir Ordens de Serviço.', 'error');
        }
        const os = posState.ordensServico.find(o => o.id === osId);
        if (!os) return;
        if (!confirm(`Excluir a Ordem de Serviço ${os.numero_os || ''}?\n\nEsta ação não pode ser desfeita.`)) return;
        const sb = getSb();
        if (!sb) return;
        try {
            const origemIds = collectOsOrigemMaintIds(os);
            const { error } = await sb.from('manutencao_ordens_servico').delete().eq('id', osId);
            if (error) throw error;
            if (origemIds.length > 0) {
                await syncMaintRecordsScheduleStatus(sb, [], origemIds, osId);
            }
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
        if (!hasPerm('manutencao_emissao_os', 'view')) {
            return notify('Você não tem permissão para visualizar ou imprimir O.S.', 'error');
        }
        const os = posState.ordensServico.find(o => o.id === osId);
        if (!os) return;
        const ms = getMState();
        const veh = (ms.vehicles || []).find(v => String(v.id) === String(os.veiculo_id));
        const forn = (ms.oficinas || []).find(f => String(f.id) === String(os.oficina_id));
        const fornPrintParts = fornParts(forn);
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
                        ${os.data_agendamento ? `<div style="font-size:11px; color:#4f46e5; font-weight:700; margin-top:2px;">Agendamento: ${formatDateBR(os.data_agendamento)}</div>` : ''}
                    </div>
                </div>

                <div class="info-grid">
                    <div class="info-item"><strong>Veículo (Placa / Modelo)</strong><span>${esc(veh?.placa || '-')} ${veh?.modelo ? '• ' + esc(veh.modelo) : ''}</span></div>
                    <div class="info-item"><strong>KM na Emissão</strong><span>${formatKM(os.km_atual)}</span></div>
                    <div class="info-item"><strong>Oficina / Fornecedor</strong><span>${esc(fornPrintParts.primary || '-')}</span>${fornPrintParts.secondary ? `<div style="font-size:11px; color:#475569; font-weight:600; margin-top:2px;">${esc(fornPrintParts.secondary)}</div>` : ''}</div>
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
                    <div class="sign-line">Responsável Oficina (${esc(fornInline(forn, 'Fornecedor'))})</div>
                </div>

                <script>window.onload = function() { window.print(); };</script>
            </body>
            </html>
        `);
        win.document.close();
    };

    // --------------------------------------------------------------------------
    //  SELEÇÃO DE O.S. (MESMA PLACA) + CARD UNIFICADO PARA O CONDUTOR
    // --------------------------------------------------------------------------
    window.toggleSelectOSForCard = function (osId, checked, checkboxEl) {
        const idStr = String(osId);
        const os = (posState.ordensServico || []).find(o => String(o.id) === idStr);
        if (!os || (os.status !== 'ABERTA' && os.status !== 'EM_EXECUCAO') || !os.veiculo_id) {
            if (checkboxEl) checkboxEl.checked = false;
            return;
        }

        const vehIdStr = String(os.veiculo_id);
        const ms = getMState();

        if (checked) {
            if (posState.selectedOsIdsForCard.length > 0 && posState.selectedOsVehicleIdForCard && String(posState.selectedOsVehicleIdForCard) !== vehIdStr) {
                if (checkboxEl) checkboxEl.checked = false;
                const lockedVeh = (ms.vehicles || []).find(v => String(v.id) === String(posState.selectedOsVehicleIdForCard));
                const clickedVeh = (ms.vehicles || []).find(v => String(v.id) === vehIdStr);
                alert(
                    `Não é possível selecionar O.S. de veículos diferentes para o mesmo Card.\n\n` +
                    `Veículo já selecionado: ${lockedVeh?.placa || posState.selectedOsVehicleIdForCard}\n` +
                    `Veículo da O.S. clicada: ${clickedVeh?.placa || vehIdStr}\n\n` +
                    `Desmarque as O.S. atuais ou clique em "Limpar Seleção" para escolher outro veículo.`
                );
                updateOSCardSelectionBar();
                return;
            }
            if (!posState.selectedOsIdsForCard.includes(idStr)) {
                posState.selectedOsIdsForCard.push(idStr);
            }
            posState.selectedOsVehicleIdForCard = vehIdStr;
        } else {
            posState.selectedOsIdsForCard = posState.selectedOsIdsForCard.filter(id => id !== idStr);
            if (posState.selectedOsIdsForCard.length === 0) {
                posState.selectedOsVehicleIdForCard = null;
            }
        }

        updateOSCardSelectionBar();
    };

    window.toggleSelectAllOSForCard = function (checked) {
        const checkboxes = Array.from(document.querySelectorAll('#osTableBody .maint-os-chk[data-os-id]'));
        const selectAllEl = document.getElementById('osSelectAllChk');

        if (!checked) {
            posState.selectedOsIdsForCard = [];
            posState.selectedOsVehicleIdForCard = null;
            checkboxes.forEach(cb => { cb.checked = false; });
            updateOSCardSelectionBar();
            if (window.lucide) lucide.createIcons();
            return;
        }

        if (checkboxes.length === 0) {
            if (selectAllEl) selectAllEl.checked = false;
            return;
        }

        const pageEligible = checkboxes
            .map(cb => posState.ordensServico.find(o => String(o.id) === String(cb.dataset.osId)))
            .filter(o => o && (o.status === 'ABERTA' || o.status === 'EM_EXECUCAO') && o.veiculo_id);

        const distinctVehicles = [...new Set(pageEligible.map(o => String(o.veiculo_id)))];

        if (!posState.selectedOsVehicleIdForCard && distinctVehicles.length > 1) {
            if (selectAllEl) selectAllEl.checked = false;
            alert('A listagem possui O.S. de placas diferentes. Filtre por uma placa na busca ou selecione manualmente as O.S. do mesmo veículo.');
            return;
        }

        const targetVehId = posState.selectedOsVehicleIdForCard ? String(posState.selectedOsVehicleIdForCard) : distinctVehicles[0];
        const matching = pageEligible.filter(o => String(o.veiculo_id) === targetVehId);

        if (matching.length === 0) {
            if (selectAllEl) selectAllEl.checked = false;
            const lockedVeh = (getMState().vehicles || []).find(v => String(v.id) === targetVehId);
            alert(`Nenhuma O.S. da placa selecionada (${lockedVeh?.placa || targetVehId}) está visível.`);
            return;
        }

        posState.selectedOsVehicleIdForCard = targetVehId;
        matching.forEach(o => {
            const idStr = String(o.id);
            if (!posState.selectedOsIdsForCard.includes(idStr)) {
                posState.selectedOsIdsForCard.push(idStr);
            }
        });

        checkboxes.forEach(cb => {
            cb.checked = posState.selectedOsIdsForCard.includes(String(cb.dataset.osId));
        });

        updateOSCardSelectionBar();
    };

    window.clearOSCardSelection = function () {
        posState.selectedOsIdsForCard = [];
        posState.selectedOsVehicleIdForCard = null;
        const selectAllEl = document.getElementById('osSelectAllChk');
        if (selectAllEl) {
            selectAllEl.checked = false;
            selectAllEl.indeterminate = false;
        }
        document.querySelectorAll('#osTableBody .maint-os-chk[data-os-id]').forEach(cb => {
            cb.checked = false;
        });
        updateOSCardSelectionBar();
    };

    window.updateOSCardSelectionBar = function () {
        const validIds = [];
        let resolvedVehId = null;
        (posState.selectedOsIdsForCard || []).forEach(id => {
            const os = (posState.ordensServico || []).find(o => String(o.id) === String(id));
            if (os && (os.status === 'ABERTA' || os.status === 'EM_EXECUCAO') && os.veiculo_id) {
                if (!resolvedVehId) resolvedVehId = String(os.veiculo_id);
                if (String(os.veiculo_id) === resolvedVehId) {
                    validIds.push(String(os.id));
                }
            }
        });

        posState.selectedOsIdsForCard = validIds;
        posState.selectedOsVehicleIdForCard = validIds.length > 0 ? resolvedVehId : null;

        const barEl = document.getElementById('osDriverCardBar');
        const countEl = document.getElementById('osCardSelCount');
        const placaEl = document.getElementById('osCardSelPlacaBadge');

        if (barEl) barEl.style.display = validIds.length > 0 ? 'flex' : 'none';
        if (countEl) countEl.textContent = String(validIds.length);
        if (placaEl) {
            if (posState.selectedOsVehicleIdForCard) {
                const veh = (getMState().vehicles || []).find(v => String(v.id) === String(posState.selectedOsVehicleIdForCard));
                placaEl.textContent = veh?.placa || '---';
                placaEl.style.display = 'inline-flex';
            } else {
                placaEl.style.display = 'none';
            }
        }

        const selectAllEl = document.getElementById('osSelectAllChk');
        if (selectAllEl) {
            const checkboxes = Array.from(document.querySelectorAll('#osTableBody .maint-os-chk[data-os-id]'));
            const eligibleForCheck = checkboxes.filter(cb => {
                if (!posState.selectedOsVehicleIdForCard) return true;
                const os = (posState.ordensServico || []).find(o => String(o.id) === String(cb.dataset.osId));
                return os && String(os.veiculo_id) === String(posState.selectedOsVehicleIdForCard);
            });
            const checkedCount = eligibleForCheck.filter(cb => validIds.includes(String(cb.dataset.osId))).length;
            selectAllEl.checked = eligibleForCheck.length > 0 && checkedCount === eligibleForCheck.length;
            selectAllEl.indeterminate = checkedCount > 0 && checkedCount < eligibleForCheck.length;
        }
    };

    window.openDriverCardModal = function () {
        if (!hasPerm('manutencao_emissao_os', 'view')) {
            return notify('Você não tem permissão para gerar o Card do Condutor.', 'error');
        }
        const selectedIds = posState.selectedOsIdsForCard || [];
        if (selectedIds.length === 0) {
            return alert('Selecione ao menos uma Ordem de Serviço (Aberta ou Em Execução) para gerar o Card do Condutor.');
        }

        const selectedList = selectedIds
            .map(id => posState.ordensServico.find(o => String(o.id) === String(id)))
            .filter(Boolean);

        if (selectedList.length === 0) {
            clearOSCardSelection();
            return;
        }

        const targetVehId = String(selectedList[0].veiculo_id);
        if (selectedList.some(o => String(o.veiculo_id) !== targetVehId)) {
            return alert('Todas as O.S. selecionadas devem pertencer à mesma placa.');
        }

        const ms = getMState();
        const veh = (ms.vehicles || []).find(v => String(v.id) === targetVehId) || {};
        const driver = (ms.motoristas || []).find(m => String(m.id) === String(veh.motorista_alocado_id));
        const driverName = driver?.nome_completo ? String(driver.nome_completo).trim().toUpperCase() : 'NÃO ALOCADO';
        const driverWhatsapp = driver?.contato_whatsapp || '';

        // Data padrão: agendamento mais próximo dentre as O.S., senão data de emissão mais recente
        const scheduledDates = selectedList.map(o => o.data_agendamento).filter(Boolean).sort();
        const emissionDates = selectedList.map(o => o.data_emissao).filter(Boolean).sort().reverse();
        const defaultDate = scheduledDates[0] || emissionDates[0] || new Date().toISOString().split('T')[0];

        // Agrupa os serviços por Oficina para facilitar a visualização do motorista
        const groupsMap = new Map();
        selectedList.forEach(os => {
            const forn = (ms.oficinas || []).find(f => String(f.id) === String(os.oficina_id));
            const ofiNome = fornInline(forn, 'OFICINA NÃO INFORMADA', { uppercase: true });
            const groupKey = os.oficina_id ? String(os.oficina_id) : ofiNome;
            if (!groupsMap.has(groupKey)) {
                groupsMap.set(groupKey, {
                    oficinaNome: ofiNome,
                    osNumbers: [],
                    agendamentos: [],
                    items: []
                });
            }
            const g = groupsMap.get(groupKey);
            if (os.numero_os && !g.osNumbers.includes(os.numero_os)) g.osNumbers.push(os.numero_os);
            if (os.data_agendamento && !g.agendamentos.includes(os.data_agendamento)) g.agendamentos.push(os.data_agendamento);

            (os.itens || []).forEach(it => {
                const acao = findLookupName(ms.acoes, it.acao_id, '');
                g.items.push({
                    acao: acao ? acao.toUpperCase() : '',
                    descricao: (it.descricao || '').trim(),
                    observacao: (it.observacao || '').trim(),
                    osNumero: os.numero_os || ''
                });
            });
        });

        const maxKmOs = Math.max(0, ...selectedList.map(o => parseFloat(o.km_atual) || 0), parseFloat(veh.km_atual) || 0);

        posState.currentDriverCardData = {
            placa: (veh.placa || '---').toUpperCase(),
            modelo: (veh.modelo || '').toUpperCase(),
            kmAtual: maxKmOs,
            driverName,
            driverWhatsapp,
            dateIso: defaultDate,
            groups: Array.from(groupsMap.values())
        };

        const driverInp = document.getElementById('dcDriverNameInput');
        const dateInp = document.getElementById('dcDateInput');
        if (driverInp) driverInp.value = driverName;
        if (dateInp) dateInp.value = defaultDate;

        renderDriverCardPreview();

        const modal = document.getElementById('modalDriverCard');
        if (modal) modal.classList.add('active');
        if (window.lucide) lucide.createIcons();
    };

    window.closeDriverCardModal = function () {
        const modal = document.getElementById('modalDriverCard');
        if (modal) modal.classList.remove('active');
        posState.currentDriverCardData = null;
    };

    window.updateDriverCardHeaderFields = function () {
        if (!posState.currentDriverCardData) return;
        const driverInp = document.getElementById('dcDriverNameInput');
        const dateInp = document.getElementById('dcDateInput');
        if (driverInp) posState.currentDriverCardData.driverName = driverInp.value.trim().toUpperCase() || 'NÃO ALOCADO';
        if (dateInp) posState.currentDriverCardData.dateIso = dateInp.value || '';
        renderDriverCardPreview();
    };

    function renderDriverCardPreview() {
        const container = document.getElementById('driverCardPreview');
        const d = posState.currentDriverCardData;
        if (!container || !d) return;

        const kmLabel = d.kmAtual > 0 ? `KM ${d.kmAtual.toLocaleString('pt-BR')}` : 'KM ---';
        const dateLabel = d.dateIso ? formatDateBR(d.dateIso) : '-';

        const groupsHtml = d.groups.map(g => {
            const osRefs = g.osNumbers.length > 0 ? `<span class="driver-card-os-ref">${esc(g.osNumbers.join(' • '))}</span>` : '';
            const agendRef = g.agendamentos.length > 0
                ? `<span class="driver-card-os-ref" style="background:#eef2ff; border-color:#c7d2fe; color:#4338ca;">Agend.: ${g.agendamentos.map(formatDateBR).join(', ')}</span>`
                : '';

            const itemsHtml = g.items.map(it => `
                <div class="driver-card-item-row">
                    <span class="driver-card-check-box"></span>
                    <div>
                        <span>${it.acao && !norm(it.descricao).startsWith(norm(it.acao)) ? `<strong style="color:#065f46;">${esc(it.acao)}:</strong> ` : ''}${esc(it.descricao)}</span>
                        ${it.observacao ? `<div style="font-size:0.76rem; color:#64748b; font-weight:500;">Obs.: ${esc(it.observacao)}</div>` : ''}
                    </div>
                </div>
            `).join('');

            return `
                <div class="driver-card-group">
                    <div class="driver-card-oficina-header">
                        <span class="driver-card-oficina-tag">📍 ${esc(g.oficinaNome)}</span>
                        ${osRefs}
                        ${agendRef}
                    </div>
                    ${itemsHtml || '<div style="font-size:0.82rem; color:#64748b;">Sem itens listados.</div>'}
                </div>
            `;
        }).join('');

        container.innerHTML = `
            <div class="driver-card-header">
                <div>
                    <h3 class="driver-card-title">MANUTENÇÃO</h3>
                    ${d.modelo ? `<div style="font-size:0.75rem; font-weight:700; color:#475569; margin-top:2px;">${esc(d.modelo)}</div>` : ''}
                </div>
                <div class="driver-card-meta-box">
                    <span class="driver-card-plate">${esc(d.placa)}</span>
                    <span class="driver-card-km">${esc(kmLabel)}</span>
                    <span class="driver-card-driver">${esc(d.driverName)}</span>
                    <span class="driver-card-date">${esc(dateLabel)}</span>
                </div>
            </div>
            ${groupsHtml}
            <div class="driver-card-outros">
                <span class="driver-card-check-box"></span>
                <span>Outros: ____________________________________________</span>
            </div>
        `;
    }

    function wrapCanvasLines(ctx, text, maxWidth) {
        const words = String(text || '').split(/\s+/);
        const lines = [];
        let current = '';
        for (const w of words) {
            const candidate = current ? `${current} ${w}` : w;
            if (ctx.measureText(candidate).width <= maxWidth) {
                current = candidate;
            } else {
                if (current) lines.push(current);
                current = w;
            }
        }
        if (current) lines.push(current);
        return lines.length > 0 ? lines : [''];
    }

    function drawRoundedRect(ctx, x, y, w, h, r) {
        const radius = Math.min(r, w / 2, h / 2);
        ctx.beginPath();
        ctx.moveTo(x + radius, y);
        ctx.lineTo(x + w - radius, y);
        ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
        ctx.lineTo(x + w, y + h - radius);
        ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
        ctx.lineTo(x + radius, y + h);
        ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
        ctx.lineTo(x, y + radius);
        ctx.quadraticCurveTo(x, y, x + radius, y);
        ctx.closePath();
    }

    function layoutDriverCard(ctx, d, shouldDraw) {
        const W = 780;
        const padX = 36;
        const padY = 30;
        const contentW = W - padX * 2;
        const kmText = d.kmAtual > 0 ? `KM ${d.kmAtual.toLocaleString('pt-BR')}` : 'KM ---';
        const dateText = d.dateIso ? formatDateBR(d.dateIso) : '-';
        const driverText = String(d.driverName || 'NÃO ALOCADO').trim().toUpperCase();

        // Largura do cabeçalho esquerdo para evitar qualquer colisão com a caixa da placa
        ctx.font = '900 26px Arial, sans-serif';
        const titleW = ctx.measureText('MANUTENÇÃO').width;
        ctx.font = '700 13px Arial, sans-serif';
        const modelW = d.modelo ? ctx.measureText(d.modelo).width : 0;
        const leftBlockW = Math.max(titleW, modelW);
        const maxBoxW = Math.max(340, contentW - leftBlockW - 24);

        ctx.font = '900 19px monospace';
        const plateW = ctx.measureText(d.placa).width;
        ctx.font = '800 15px Arial, sans-serif';
        const kmW = ctx.measureText(kmText).width;
        ctx.font = '700 13.5px Arial, sans-serif';
        const dateW = ctx.measureText(dateText).width;

        let driverFontSize = 13.5;
        let driverW = 0;
        const rightMetaW = Math.max(kmW, dateW);
        while (driverFontSize >= 10) {
            ctx.font = `800 ${driverFontSize}px Arial, sans-serif`;
            driverW = ctx.measureText(driverText).width;
            if (Math.max(plateW, driverW) + rightMetaW + 42 <= maxBoxW || driverFontSize <= 10) {
                break;
            }
            driverFontSize -= 0.5;
        }
        const boxW = Math.min(maxBoxW, Math.max(340, Math.max(plateW, driverW) + rightMetaW + 44));
        const boxH = 62;
        const boxX = W - padX - boxW;
        const boxY = padY;

        if (shouldDraw) {
            ctx.textBaseline = 'middle';
            ctx.textAlign = 'left';

            // Título MANUTENÇÃO + Modelo
            ctx.fillStyle = '#0f172a';
            ctx.font = '900 26px Arial, sans-serif';
            ctx.fillText('MANUTENÇÃO', padX, padY + 20);
            if (d.modelo) {
                ctx.fillStyle = '#475569';
                ctx.font = '700 13px Arial, sans-serif';
                ctx.fillText(d.modelo, padX, padY + 46);
            }

            // Caixa Placa / Condutor / KM / Data arredondada
            drawRoundedRect(ctx, boxX, boxY, boxW, boxH, 9);
            ctx.fillStyle = '#f8fafc';
            ctx.fill();
            ctx.strokeStyle = '#1e293b';
            ctx.lineWidth = 2;
            ctx.stroke();

            ctx.fillStyle = '#ea580c';
            ctx.font = '900 19px monospace';
            ctx.fillText(d.placa, boxX + 14, boxY + 21);

            ctx.fillStyle = '#db2777';
            ctx.font = `800 ${driverFontSize}px Arial, sans-serif`;
            ctx.fillText(driverText, boxX + 14, boxY + 44, boxW - rightMetaW - 36);

            ctx.textAlign = 'right';
            ctx.fillStyle = '#1d4ed8';
            ctx.font = '800 15px Arial, sans-serif';
            ctx.fillText(kmText, boxX + boxW - 14, boxY + 21);

            ctx.fillStyle = '#334155';
            ctx.font = '700 13.5px Arial, sans-serif';
            ctx.fillText(dateText, boxX + boxW - 14, boxY + 44);
            ctx.textAlign = 'left';

            // Linha divisória do cabeçalho
            ctx.strokeStyle = '#0f172a';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(padX, padY + 78);
            ctx.lineTo(W - padX, padY + 78);
            ctx.stroke();
        }

        let curY = padY + 100;

        d.groups.forEach(g => {
            // Pills arredondados separados: Oficina | Nº O.S. | Agendamento
            const pills = [
                {
                    text: `OFICINA: ${g.oficinaNome}`,
                    font: '800 12.5px Arial, sans-serif',
                    bg: '#fdf2f8',
                    border: '#f9a8d4',
                    color: '#be185d'
                }
            ];
            if (g.osNumbers.length) {
                pills.push({
                    text: g.osNumbers.join(' • '),
                    font: '800 12px monospace',
                    bg: '#ecfdf5',
                    border: '#a7f3d0',
                    color: '#15803d'
                });
            }
            if (g.agendamentos.length) {
                pills.push({
                    text: `Agend.: ${g.agendamentos.map(formatDateBR).join(', ')}`,
                    font: '800 12px Arial, sans-serif',
                    bg: '#eef2ff',
                    border: '#c7d2fe',
                    color: '#4338ca'
                });
            }

            const pillBaseH = 26;
            const pillLineH = 16;
            const pillGap = 8;
            let pillX = padX;
            let pillY = curY;
            let rowMaxH = 0;

            pills.forEach(p => {
                ctx.font = p.font;
                const textLines = wrapCanvasLines(ctx, p.text, contentW - 20);
                const maxLineW = textLines.reduce((max, l) => Math.max(max, ctx.measureText(l).width), 0);
                const pw = Math.min(contentW, Math.ceil(maxLineW) + 20);
                const ph = textLines.length <= 1 ? pillBaseH : (textLines.length * pillLineH + 10);
                if (pillX > padX && pillX + pw > padX + contentW) {
                    pillX = padX;
                    pillY += rowMaxH + 6;
                    rowMaxH = 0;
                }
                rowMaxH = Math.max(rowMaxH, ph);
                if (shouldDraw) {
                    drawRoundedRect(ctx, pillX, pillY, pw, ph, 7);
                    ctx.fillStyle = p.bg;
                    ctx.fill();
                    ctx.strokeStyle = p.border;
                    ctx.lineWidth = 1.4;
                    ctx.stroke();

                    ctx.textBaseline = 'middle';
                    ctx.fillStyle = p.color;
                    if (textLines.length <= 1) {
                        ctx.fillText(textLines[0] || '', pillX + 10, pillY + ph / 2 + 0.5, pw - 16);
                    } else {
                        textLines.forEach((line, li) => {
                            ctx.fillText(line, pillX + 10, pillY + 5 + pillLineH / 2 + li * pillLineH, pw - 16);
                        });
                    }
                }
                pillX += pw + pillGap;
            });

            // 18px livres após o fundo dos pills para garantir zero sobreposição com o 1º item
            curY = pillY + rowMaxH + 18;

            const lineH = 24;
            g.items.forEach(it => {
                const hasAcao = !!(it.acao && !norm(it.descricao).startsWith(norm(it.acao)));
                const prefixStr = hasAcao ? `${it.acao}: ` : '';
                const fullTxt = prefixStr + it.descricao;

                ctx.font = '600 17px Arial, sans-serif';
                const wrapped = wrapCanvasLines(ctx, fullTxt, contentW - 38);
                const firstLineMidY = curY + 11;

                if (shouldDraw) {
                    // Caixinha centralizada com a 1ª linha do texto
                    drawRoundedRect(ctx, padX + 2, firstLineMidY - 8.5, 17, 17, 3);
                    ctx.fillStyle = '#ffffff';
                    ctx.fill();
                    ctx.strokeStyle = '#1e293b';
                    ctx.lineWidth = 2;
                    ctx.stroke();

                    ctx.textBaseline = 'middle';
                    wrapped.forEach((line, li) => {
                        const lineY = firstLineMidY + li * lineH;
                        if (li === 0 && hasAcao && line.startsWith(prefixStr)) {
                            ctx.font = '800 17px Arial, sans-serif';
                            ctx.fillStyle = '#065f46';
                            ctx.fillText(prefixStr, padX + 30, lineY);
                            const prefW = ctx.measureText(prefixStr).width;
                            ctx.font = '600 17px Arial, sans-serif';
                            ctx.fillStyle = '#0f172a';
                            ctx.fillText(line.slice(prefixStr.length), padX + 30 + prefW, lineY);
                        } else {
                            ctx.font = '600 17px Arial, sans-serif';
                            ctx.fillStyle = '#0f172a';
                            ctx.fillText(line, padX + 30, lineY);
                        }
                    });
                }
                curY += wrapped.length * lineH + 10;

                if (it.observacao) {
                    ctx.font = '500 13.5px Arial, sans-serif';
                    const obsLines = wrapCanvasLines(ctx, `Obs.: ${it.observacao}`, contentW - 38);
                    const obsMidY = curY + 6;
                    if (shouldDraw) {
                        ctx.textBaseline = 'middle';
                        ctx.fillStyle = '#64748b';
                        obsLines.forEach((line, oi) => {
                            ctx.fillText(line, padX + 30, obsMidY + oi * 19);
                        });
                    }
                    curY += obsLines.length * 19 + 6;
                }
            });

            curY += 16;
        });

        // Rodapé Outros com linha desenhada com precisão até a margem direita
        const dashY = curY + 2;
        const outrosMidY = dashY + 28;
        if (shouldDraw) {
            ctx.strokeStyle = '#cbd5e1';
            ctx.lineWidth = 1.5;
            ctx.setLineDash([6, 5]);
            ctx.beginPath();
            ctx.moveTo(padX, dashY);
            ctx.lineTo(W - padX, dashY);
            ctx.stroke();
            ctx.setLineDash([]);

            drawRoundedRect(ctx, padX + 2, outrosMidY - 8.5, 17, 17, 3);
            ctx.fillStyle = '#ffffff';
            ctx.fill();
            ctx.strokeStyle = '#1e293b';
            ctx.lineWidth = 2;
            ctx.stroke();

            ctx.textBaseline = 'middle';
            ctx.fillStyle = '#334155';
            ctx.font = '700 16.5px Arial, sans-serif';
            const outrosLabel = 'Outros:';
            ctx.fillText(outrosLabel, padX + 30, outrosMidY);
            const labelW = ctx.measureText(outrosLabel).width;

            ctx.strokeStyle = '#334155';
            ctx.lineWidth = 1.8;
            ctx.beginPath();
            ctx.moveTo(padX + 30 + labelW + 10, outrosMidY + 6);
            ctx.lineTo(W - padX, outrosMidY + 6);
            ctx.stroke();

            ctx.textBaseline = 'alphabetic';
        }

        return { W, H: Math.max(320, Math.ceil(outrosMidY + 18 + padY)) };
    }

    function renderDriverCardToCanvas(d) {
        const scale = 2;
        const tempCanvas = document.createElement('canvas');
        const mctx = tempCanvas.getContext('2d');
        const { W, H } = layoutDriverCard(mctx, d, false);

        const canvas = document.createElement('canvas');
        canvas.width = W * scale;
        canvas.height = H * scale;
        const ctx = canvas.getContext('2d');
        ctx.scale(scale, scale);

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, W, H);
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 2;
        ctx.strokeRect(1, 1, W - 2, H - 2);

        layoutDriverCard(ctx, d, true);
        return canvas;
    }

    window.copyDriverCardImage = async function () {
        const d = posState.currentDriverCardData;
        if (!d) return;
        try {
            const canvas = renderDriverCardToCanvas(d);
            const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
            if (blob && navigator.clipboard && window.ClipboardItem) {
                await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
                notify('Imagem do Card copiada! Cole no WhatsApp com Ctrl+V.');
            } else {
                downloadDriverCardPng();
                notify('Seu navegador não suporta copiar imagem direto. O PNG foi baixado.');
            }
        } catch (err) {
            console.warn('Fallback ao copiar imagem do card:', err);
            downloadDriverCardPng();
            notify('Não foi possível copiar para a área de transferência; arquivo PNG baixado.');
        }
    };

    window.downloadDriverCardPng = function () {
        const d = posState.currentDriverCardData;
        if (!d) return;
        const canvas = renderDriverCardToCanvas(d);
        const link = document.createElement('a');
        const dateClean = (d.dateIso || new Date().toISOString().split('T')[0]).replace(/[^0-9-]/g, '');
        link.download = `Card_Manutencao_${d.placa}_${dateClean}.png`;
        link.href = canvas.toDataURL('image/png');
        link.click();
    };

    function buildDriverCardWhatsAppText(d) {
        const kmText = d.kmAtual > 0 ? `${d.kmAtual.toLocaleString('pt-BR')} km` : '-';
        const dateText = d.dateIso ? formatDateBR(d.dateIso) : '-';
        const lines = [
            `🔧 *MANUTENÇÃO — ${d.placa}*`,
            `👤 *Condutor:* ${d.driverName}`,
            `📍 *KM:* ${kmText} | 📅 *Data:* ${dateText}`,
            ''
        ];
        d.groups.forEach(g => {
            const refs = [];
            if (g.osNumbers.length) refs.push(g.osNumbers.join(' • '));
            if (g.agendamentos.length) refs.push(`Agend.: ${g.agendamentos.map(formatDateBR).join(', ')}`);
            lines.push(`🏢 *${g.oficinaNome}*${refs.length ? ` _(${refs.join(' | ')})_` : ''}`);
            g.items.forEach(it => {
                const labelTxt = (it.acao && !norm(it.descricao).startsWith(norm(it.acao)))
                    ? `${it.acao}: ${it.descricao}`
                    : it.descricao;
                lines.push(`☐ ${labelTxt}${it.observacao ? ` _(Obs.: ${it.observacao})_` : ''}`);
            });
            lines.push('');
        });
        return lines.join('\n').trim();
    }

    window.copyDriverCardText = async function () {
        const d = posState.currentDriverCardData;
        if (!d) return;
        const txt = buildDriverCardWhatsAppText(d);
        try {
            await navigator.clipboard.writeText(txt);
            notify('Texto do Card copiado!');
        } catch {
            prompt('Copie o texto abaixo:', txt);
        }
    };

    window.sendDriverCardWhatsApp = function () {
        const d = posState.currentDriverCardData;
        if (!d) return;
        const txt = buildDriverCardWhatsAppText(d);
        const digits = String(d.driverWhatsapp || '').replace(/\D/g, '');
        const phone = digits ? (digits.startsWith('55') ? digits : `55${digits}`) : '';
        const url = phone
            ? `https://wa.me/${phone}?text=${encodeURIComponent(txt)}`
            : `https://wa.me/?text=${encodeURIComponent(txt)}`;
        window.open(url, '_blank');
    };

    window.printDriverCard = function () {
        const d = posState.currentDriverCardData;
        if (!d) return;
        const canvas = renderDriverCardToCanvas(d);
        const imgUrl = canvas.toDataURL('image/png');
        const win = window.open('', '_blank', 'width=840,height=700');
        if (!win) return alert('Habilite pop-ups no navegador para imprimir o Card do Condutor.');
        win.document.write(`
            <!DOCTYPE html>
            <html lang="pt-BR">
            <head>
                <meta charset="UTF-8">
                <title>Card Manutenção - ${esc(d.placa)}</title>
                <style>
                    body { margin: 20px; display: flex; justify-content: center; font-family: Arial, sans-serif; }
                    img { max-width: 100%; height: auto; }
                    @media print { body { margin: 8mm; } }
                </style>
            </head>
            <body>
                <img src="${imgUrl}" alt="Card de Manutenção">
                <script>window.onload = function() { window.print(); };</script>
            </body>
            </html>
        `);
        win.document.close();
    };

    window.closeOSDetailModal = function () {
        const modal = document.getElementById('modalOSDetail');
        if (modal) modal.classList.remove('active');
    };

    window.openOSDetailModal = function (osId) {
        if (!hasPerm('manutencao_emissao_os', 'view')) {
            return notify('Você não tem permissão para visualizar detalhes da O.S.', 'error');
        }
        const os = (posState.ordensServico || []).find(o => String(o.id) === String(osId));
        if (!os) return;

        const modal = document.getElementById('modalOSDetail');
        const numEl = document.getElementById('osDetailNumero');
        const badgeEl = document.getElementById('osDetailStatusBadge');
        const bodyEl = document.getElementById('osDetailBody');
        const footerEl = document.getElementById('osDetailFooter');
        if (!modal || !bodyEl || !footerEl) return;

        const ms = getMState();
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

        if (numEl) numEl.textContent = os.numero_os || 'OS';
        if (badgeEl) {
            badgeEl.textContent = meta.label;
            badgeEl.style.background = meta.bg;
            badgeEl.style.color = meta.color;
            badgeEl.style.border = `1px solid ${meta.border}`;
        }

        const faturadaStr = os.faturada_em ? new Date(os.faturada_em).toLocaleString('pt-BR') : '';
        const notaRef = os.compra_id || os.numero_nota || '';
        const notaCardHtml = notaRef ? `
            <div style="grid-column: 1 / -1; background: rgba(16, 185, 129, 0.08); border: 1px solid rgba(16, 185, 129, 0.28); border-radius: 10px; padding: 0.75rem 0.95rem; display: flex; justify-content: space-between; align-items: center; gap: 0.75rem; flex-wrap: wrap;">
                <div>
                    <div style="font-size: 0.68rem; font-weight: 800; text-transform: uppercase; color: #047857; letter-spacing: 0.04em;">Nota Fiscal Vinculada (Módulo Compras)</div>
                    <div style="font-size: 0.88rem; font-weight: 800; color: #065f46; margin-top: 2px;">
                        NF #${esc(os.numero_nota || os.compra_id)}
                        ${faturadaStr ? `<span style="font-weight: 600; font-size: 0.76rem; color: #047857; margin-left: 8px;">• Faturada em ${esc(faturadaStr)}</span>` : ''}
                    </div>
                </div>
                <button type="button" onclick="if (typeof openCompraDetailsFromMaint === 'function') openCompraDetailsFromMaint('${esc(notaRef)}')"
                        style="background: #10b981; color: #ffffff; border: none; border-radius: 8px; padding: 6px 12px; font-size: 0.76rem; font-weight: 800; cursor: pointer; display: inline-flex; align-items: center; gap: 5px;">
                    <i data-lucide="external-link" style="width: 13px; height: 13px;"></i> Ver Nota #${esc(os.numero_nota || os.compra_id)}
                </button>
            </div>
        ` : '';

        const canReopenItem = os.status !== 'CANCELADA' && hasPerm('manutencao_emissao_os', 'edit');
        const itensHtml = itens.length > 0 ? itens.map((it, idx) => {
            const acao = findLookupName(ms.acoes, it.acao_id, '');
            const tipo = findLookupName(ms.tipos, it.tipo_id, '');
            const itStatus = String(it.status || 'PENDENTE').toUpperCase();
            let itStatusBadge = '';
            if (itStatus === 'FATURADO') {
                itStatusBadge = `<span style="font-size: 0.68rem; font-weight: 800; padding: 2px 7px; border-radius: 6px; background: rgba(16,185,129,0.14); color: #059669; border: 1px solid rgba(16,185,129,0.34);">Faturado${it.numero_nota ? ` · NF #${esc(it.numero_nota)}` : ''}</span>`;
            } else if (itStatus === 'CONCLUIDO') {
                itStatusBadge = `<span style="font-size: 0.68rem; font-weight: 800; padding: 2px 7px; border-radius: 6px; background: rgba(13,148,136,0.14); color: #0d9488; border: 1px solid rgba(13,148,136,0.34);">Concluído${it.concluido_em ? ` · ${esc(new Date(it.concluido_em).toLocaleDateString('pt-BR'))}` : ''}</span>`;
            } else {
                itStatusBadge = `<span style="font-size: 0.68rem; font-weight: 800; padding: 2px 7px; border-radius: 6px; background: rgba(245,158,11,0.14); color: #b45309; border: 1px solid rgba(245,158,11,0.34);">Pendente</span>`;
            }
            const reopenBtnHtml = (canReopenItem && itStatus !== 'PENDENTE') ? `
                <button type="button" onclick="reopenOSItem('${os.id}', '${it.id}')" title="Reabrir este item como pendente (permite vincular em outra nota ou manutenção)"
                        style="font-size: 0.68rem; font-weight: 800; padding: 2px 8px; border-radius: 6px; background: rgba(245,158,11,0.12); color: #b45309; border: 1px solid rgba(245,158,11,0.34); cursor: pointer; display: inline-flex; align-items: center; gap: 4px;">
                    <i data-lucide="rotate-ccw" style="width: 11px; height: 11px;"></i> Reabrir item
                </button>
            ` : '';
            let controleTxt = 'Sem controle futuro';
            if (it.controle_proxima_troca === 'KM' && it.intervalo_km) {
                controleTxt = `A cada ${parseFloat(it.intervalo_km).toLocaleString('pt-BR')} km`;
            } else if (it.controle_proxima_troca === 'DATA' && it.intervalo_meses) {
                controleTxt = `A cada ${it.intervalo_meses} mês(es)`;
            }
            return `
                <div style="background: rgba(15, 23, 42, 0.025); border: 1px solid ${itStatus === 'PENDENTE' ? 'var(--border-card)' : (itStatus === 'FATURADO' ? 'rgba(16,185,129,0.3)' : 'rgba(13,148,136,0.3)')}; border-radius: 10px; padding: 0.75rem 0.9rem;">
                    <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 0.6rem; flex-wrap: wrap;">
                        <div style="font-weight: 800; font-size: 0.88rem; color: var(--text-main);">
                            <span style="color: #1a7a50; margin-right: 4px;">${idx + 1}.</span> ${esc(it.descricao || 'Serviço sem descrição')}
                        </div>
                        <div style="display: flex; flex-wrap: wrap; gap: 4px; align-items: center;">
                            ${itStatusBadge}
                            ${reopenBtnHtml}
                            ${acao ? `<span style="font-size: 0.68rem; font-weight: 800; padding: 2px 7px; border-radius: 6px; background: rgba(59,130,246,0.12); color: #1d4ed8; border: 1px solid rgba(59,130,246,0.28);">${esc(acao)}</span>` : ''}
                            ${tipo ? `<span style="font-size: 0.68rem; font-weight: 800; padding: 2px 7px; border-radius: 6px; background: rgba(16,185,129,0.12); color: #047857; border: 1px solid rgba(16,185,129,0.28);">${esc(tipo)}</span>` : ''}
                            ${it.plano_nome ? `<span style="font-size: 0.68rem; font-weight: 800; padding: 2px 7px; border-radius: 6px; background: rgba(139,92,246,0.12); color: #6d28d9; border: 1px solid rgba(139,92,246,0.28);">${esc(it.plano_nome)}</span>` : ''}
                        </div>
                    </div>
                    <div style="margin-top: 0.4rem; display: flex; flex-wrap: wrap; gap: 0.85rem; font-size: 0.74rem; color: var(--text-muted);">
                        <span>Próx. Controle: <strong style="color: var(--text-main);">${esc(controleTxt)}</strong></span>
                        ${it.observacao ? `<span>Obs.: <strong style="color: var(--text-main);">${esc(it.observacao)}</strong></span>` : ''}
                        ${it.concluido_por ? `<span>Baixado por: <strong style="color: var(--text-main);">${esc(it.concluido_por)}</strong></span>` : ''}
                    </div>
                </div>
            `;
        }).join('') : `<div style="text-align: center; padding: 1.25rem; color: var(--text-muted); font-size: 0.82rem; border: 1px dashed var(--border-card); border-radius: 10px;">Nenhum item cadastrado nesta O.S.</div>`;

        const detailProg = getOsItemsProgress(os);
        const manualBannerHtml = os.concluida_manualmente ? `
            <div style="grid-column: 1 / -1; background: rgba(13, 148, 136, 0.08); border: 1px solid rgba(13, 148, 136, 0.3); border-radius: 10px; padding: 0.75rem 0.95rem;">
                <div style="font-size: 0.68rem; font-weight: 800; text-transform: uppercase; color: #0f766e;">O.S. Concluída Manualmente</div>
                <div style="font-size: 0.82rem; font-weight: 600; color: var(--text-main); margin-top: 2px;">
                    ${os.concluida_por ? `Por <strong>${esc(os.concluida_por)}</strong>` : ''}
                    ${os.concluida_em ? ` em <strong>${esc(new Date(os.concluida_em).toLocaleString('pt-BR'))}</strong>` : ''}
                    ${os.motivo_conclusao ? `<div style="margin-top:4px; color:#0f766e;">Motivo: ${esc(os.motivo_conclusao)}</div>` : ''}
                </div>
            </div>
        ` : '';

        bodyEl.innerHTML = `
            <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(175px, 1fr)); gap: 0.75rem; background: rgba(15, 23, 42, 0.025); border: 1px solid var(--border-card); border-radius: 12px; padding: 0.95rem;">
                <div>
                    <div style="font-size: 0.65rem; font-weight: 800; text-transform: uppercase; color: var(--text-muted);">Veículo / Placa</div>
                    <div style="font-weight: 800; font-size: 0.92rem; color: var(--text-main); margin-top: 2px;">${esc(veh?.placa || 'N/I')}</div>
                    ${veh?.modelo ? `<div style="font-size: 0.74rem; color: var(--text-muted);">${esc(veh.modelo)}</div>` : ''}
                </div>
                <div>
                    <div style="font-size: 0.65rem; font-weight: 800; text-transform: uppercase; color: var(--text-muted);">Oficina / Fornecedor</div>
                    ${fornCellHtml(forn, 'Oficina N/I', { primaryStyle: 'font-weight: 700; font-size: 0.86rem; color: var(--text-main); margin-top: 2px;', secondaryStyle: 'font-size: 0.74rem; color: var(--text-muted); margin-top: 2px;' })}
                </div>
                <div>
                    <div style="font-size: 0.65rem; font-weight: 800; text-transform: uppercase; color: var(--text-muted);">Data de Emissão</div>
                    <div style="font-weight: 700; font-size: 0.86rem; color: var(--text-main); margin-top: 2px;">${esc(formatDateBR(os.data_emissao))}</div>
                    ${(() => {
                        const dOpen = getOSDaysOpen(os.data_emissao);
                        if (!isOSOverdueAlert(os, posState.osAlertDays)) return '';
                        return `<span class="os-overdue-pill" title="Limite configurado: > ${posState.osAlertDays} ${posState.osAlertDays === 1 ? 'dia' : 'dias'}"><i data-lucide="alert-triangle" style="width: 11px; height: 11px;"></i> Aberta há ${dOpen} ${dOpen === 1 ? 'dia' : 'dias'}</span>`;
                    })()}
                </div>
                <div>
                    <div style="font-size: 0.65rem; font-weight: 800; text-transform: uppercase; color: var(--text-muted);">Agendamento</div>
                    <div style="font-weight: 800; font-size: 0.86rem; color: ${os.data_agendamento ? '#6d28d9' : 'var(--text-muted)'}; margin-top: 2px;">${os.data_agendamento ? esc(formatDateWithWeekdayBR(os.data_agendamento)) : 'Não agendado'}</div>
                </div>
                <div>
                    <div style="font-size: 0.65rem; font-weight: 800; text-transform: uppercase; color: var(--text-muted);">KM na Emissão</div>
                    <div style="font-weight: 700; font-size: 0.86rem; color: var(--text-main); margin-top: 2px;">${esc(formatKM(os.km_atual))}</div>
                </div>
                <div>
                    <div style="font-size: 0.65rem; font-weight: 800; text-transform: uppercase; color: var(--text-muted);">Emitida Por</div>
                    <div style="font-weight: 700; font-size: 0.82rem; color: var(--text-main); margin-top: 2px; word-break: break-word;">${esc(os.usuario_emissao || 'Sistema')}</div>
                </div>
                ${planBadges ? `
                    <div style="grid-column: 1 / -1;">
                        <div style="font-size: 0.65rem; font-weight: 800; text-transform: uppercase; color: var(--text-muted); margin-bottom: 4px;">Planos Vinculados</div>
                        <div style="display: flex; flex-wrap: wrap; gap: 4px;">${planBadges}</div>
                    </div>
                ` : ''}
                ${notaCardHtml}
                ${manualBannerHtml}
            </div>

            <div style="margin-top: 1.05rem;">
                <div style="font-size: 0.78rem; font-weight: 800; text-transform: uppercase; color: var(--text-muted); margin-bottom: 0.55rem; display: flex; align-items: center; gap: 6px;">
                    <i data-lucide="wrench" style="width: 14px; height: 14px; color: #1a7a50;"></i>
                    Serviços / Itens da O.S. (${itens.length}${detailProg.done > 0 ? ` • ${detailProg.done} baixado(s), ${detailProg.pending} pendente(s)` : ''})
                </div>
                <div style="display: flex; flex-direction: column; gap: 0.5rem;">
                    ${itensHtml}
                </div>
            </div>

            ${os.observacoes ? `
                <div style="margin-top: 1rem; background: rgba(245, 158, 11, 0.08); border: 1px solid rgba(245, 158, 11, 0.25); border-radius: 10px; padding: 0.75rem 0.9rem;">
                    <div style="font-size: 0.68rem; font-weight: 800; text-transform: uppercase; color: #b45309; margin-bottom: 3px;">Observações Gerais para Oficina</div>
                    <div style="font-size: 0.82rem; color: var(--text-main); white-space: pre-wrap;">${esc(os.observacoes)}</div>
                </div>
            ` : ''}
        `;

        const canEdit = !['FATURADA', 'CONCLUIDA', 'CANCELADA'].includes(os.status) && hasPerm('manutencao_emissao_os', 'edit');
        footerEl.innerHTML = `
            <div style="display: flex; gap: 0.5rem; flex-wrap: wrap;">
                <button type="button" class="btn btn-secondary" data-perm="manutencao_emissao_os:view" onclick="printMaintOS('${os.id}')" style="display: inline-flex; align-items: center; gap: 5px;">
                    <i data-lucide="printer" style="width: 14px;"></i> Imprimir / PDF
                </button>
                ${canEdit ? `
                    <button type="button" class="btn btn-secondary" data-perm="manutencao_emissao_os:edit" onclick="closeOSDetailModal(); openOSModal('${os.id}');" style="display: inline-flex; align-items: center; gap: 5px; color: #1a7a50;">
                        <i data-lucide="edit-2" style="width: 14px;"></i> Editar O.S.
                    </button>
                    <button type="button" class="btn btn-secondary" data-perm="manutencao_emissao_os:edit" onclick="closeOSDetailModal(); openConcluirOSModal('${os.id}');" style="display: inline-flex; align-items: center; gap: 5px; color: #0d9488; border-color: rgba(13,148,136,0.35);">
                        <i data-lucide="check-check" style="width: 14px;"></i> Concluir O.S.
                    </button>
                ` : ''}
                ${notaRef ? `
                    <button type="button" class="btn btn-secondary" onclick="if (typeof openCompraDetailsFromMaint === 'function') openCompraDetailsFromMaint('${esc(notaRef)}')" style="display: inline-flex; align-items: center; gap: 5px; color: #059669; border-color: rgba(16,185,129,0.35);">
                        <i data-lucide="external-link" style="width: 14px;"></i> Ver Nota #${esc(os.numero_nota || os.compra_id)}
                    </button>
                ` : ''}
            </div>
            <button type="button" class="btn btn-modal-cancel" onclick="closeOSDetailModal()">Fechar (Esc)</button>
        `;

        bodyEl.scrollTop = 0;
        modal.classList.add('active');
        if (window.lucide) lucide.createIcons();
    };

    // --------------------------------------------------------------------------
    //  REABERTURA INDIVIDUAL DE ITEM DA O.S.
    // --------------------------------------------------------------------------
    window.reopenOSItem = async function (osId, itemId) {
        if (!hasPerm('manutencao_emissao_os', 'edit')) {
            return notify('Você não tem permissão para reabrir itens de Ordem de Serviço.', 'error');
        }
        const os = (posState.ordensServico || []).find(o => String(o.id) === String(osId));
        if (!os) return;
        const item = (os.itens || []).find(i => String(i.id) === String(itemId));
        if (!item) return;
        if (isOsItemPending(item)) {
            return notify('Este item já está pendente.', 'info');
        }

        const itemLabel = item.descricao || 'Serviço';
        const osLabel = os.numero_os || 'O.S.';
        const ok = confirm(
            `Deseja reabrir o item "${itemLabel}" na ${osLabel}?\n\n` +
            `Ele voltará para PENDENTE e a O.S. passará para PARCIAL (ou ABERTA/AGENDADA se não restarem itens baixados), ficando disponível novamente em Compras e Manutenção Manual.`
        );
        if (!ok) return;

        const sb = getSb();
        if (!sb) return notify('Conexão com o banco de dados não disponível.', 'error');

        const prevCompraId = item.compra_id || os.compra_id || null;
        const nowIso = new Date().toISOString();

        try {
            const { error: itErr } = await sb
                .from('manutencao_os_itens')
                .update({
                    status: 'PENDENTE',
                    compra_id: null,
                    numero_nota: null,
                    manutencao_id: null,
                    concluido_em: null,
                    concluido_por: null
                })
                .eq('id', item.id);
            if (itErr) throw itErr;

            item.status = 'PENDENTE';
            item.compra_id = null;
            item.numero_nota = null;
            item.manutencao_id = null;
            item.concluido_em = null;
            item.concluido_por = null;

            const nextStatus = computeOsStatusFromItemsLocal(os.itens, os);
            const fatItems = (os.itens || []).filter(i => String(i.status || '').toUpperCase() === 'FATURADO');
            const nextNotas = mergeNotaNumbersLocal(fatItems.map(i => i.numero_nota));
            const nextCompraId = fatItems.length > 0 ? (fatItems[fatItems.length - 1].compra_id || null) : null;

            const headPayload = {
                status: nextStatus,
                compra_id: nextCompraId,
                numero_nota: nextNotas,
                faturada_em: (nextStatus === 'FATURADA' || nextStatus === 'PARCIAL') ? (os.faturada_em || nowIso) : null,
                concluida_manualmente: false,
                concluida_em: null,
                concluida_por: null,
                motivo_conclusao: null,
                updated_at: nowIso
            };

            let { error: headErr } = await sb
                .from('manutencao_ordens_servico')
                .update(headPayload)
                .eq('id', os.id);
            if (headErr && String(headErr.code || '') === '42703') {
                const { concluida_manualmente, concluida_em, concluida_por, motivo_conclusao, ...fallbackHead } = headPayload;
                const retry = await sb
                    .from('manutencao_ordens_servico')
                    .update(fallbackHead)
                    .eq('id', os.id);
                headErr = retry.error;
            }
            if (headErr) throw headErr;

            Object.assign(os, headPayload);

            // Se a compra anterior não referencia mais nenhum item desta O.S., limpa o vínculo no cabeçalho da compra para evitar re-vínculo acidental
            if (prevCompraId && !(os.itens || []).some(i => String(i.compra_id || '') === String(prevCompraId))) {
                try {
                    await sb
                        .from('compras')
                        .update({ manutencao_os_id: null, manutencao_os_numero: null })
                        .eq('id', String(prevCompraId))
                        .eq('manutencao_os_id', os.id);
                } catch (cpErr) {
                    console.warn('[Reabrir Item O.S.] Aviso ao limpar vínculo antigo em compras:', cpErr);
                }
            }

            if (typeof window.registrarLog === 'function') {
                window.registrarLog('manutencao', 'ALTERAÇÃO', `Reabriu item "${itemLabel}" na ${osLabel} — status atualizado para ${nextStatus}.`);
            }

            renderOSView();
            window.openOSDetailModal(os.id);
            notify(`Item "${itemLabel}" reaberto! ${osLabel} agora está ${nextStatus}.`, 'success');
        } catch (err) {
            console.error('[Reabrir Item O.S.] Erro:', err);
            notify('Erro ao reabrir item da O.S.: ' + (err?.message || err), 'error');
        }
    };

    // --------------------------------------------------------------------------
    //  CONCLUSÃO MANUAL DE O.S.
    // --------------------------------------------------------------------------
    window.openConcluirOSModal = function (osId) {
        if (!hasPerm('manutencao_emissao_os', 'edit')) {
            return notify('Você não tem permissão para concluir Ordens de Serviço.', 'error');
        }
        const os = (posState.ordensServico || []).find(o => String(o.id) === String(osId));
        if (!os) return;
        if (['FATURADA', 'CONCLUIDA', 'CANCELADA'].includes(os.status)) {
            return notify(`Esta O.S. já está com status ${os.status}.`, 'info');
        }
        posState.concludingOsId = os.id;
        const modal = document.getElementById('modalConcluirOS');
        if (!modal) return;

        const ms = getMState();
        const veh = (ms.vehicles || []).find(v => String(v.id) === String(os.veiculo_id));
        const forn = (ms.oficinas || []).find(f => String(f.id) === String(os.oficina_id));
        const prog = getOsItemsProgress(os);
        const pendingItens = (os.itens || []).filter(isOsItemPending);

        const sub = document.getElementById('concluirOsSubTitle');
        if (sub) sub.textContent = `${os.numero_os || 'O.S.'} • ${veh?.placa || 'N/I'}${veh?.modelo ? ` (${veh.modelo})` : ''}`;

        const sumBox = document.getElementById('concluirOsSummaryBox');
        if (sumBox) {
            sumBox.innerHTML = `
                <div><strong>Oficina:</strong> ${esc(forn?.nome_fantasia || forn?.nome || 'N/I')}</div>
                <div style="margin-top:3px;"><strong>Progresso atual:</strong> ${prog.done} de ${prog.total} item(ns) baixado(s) • <strong>${prog.pending} pendente(s)</strong></div>
            `;
        }

        const pendBox = document.getElementById('concluirOsPendingBox');
        const pendList = document.getElementById('concluirOsPendingList');
        const markChk = document.getElementById('concluirOsMarkPending');
        if (pendBox && pendList) {
            if (pendingItens.length > 0) {
                pendBox.style.display = 'block';
                pendList.innerHTML = pendingItens.map((it, idx) => `
                    <div style="padding:0.4rem 0.65rem; border-radius:8px; background:rgba(245,158,11,0.09); border:1px solid rgba(245,158,11,0.28); font-size:0.78rem; font-weight:700; color:#92400e;">
                        ${idx + 1}. ${esc(it.descricao || 'Serviço')}
                    </div>
                `).join('');
                if (markChk) markChk.checked = true;
            } else {
                pendBox.style.display = 'none';
            }
        }

        const motivoEl = document.getElementById('concluirOsMotivo');
        if (motivoEl) motivoEl.value = '';

        modal.classList.add('active');
        if (window.lucide) lucide.createIcons();
        setTimeout(() => { if (motivoEl) motivoEl.focus(); }, 100);
    };

    window.closeConcluirOSModal = function () {
        posState.concludingOsId = null;
        const modal = document.getElementById('modalConcluirOS');
        if (modal) modal.classList.remove('active');
    };

    window.confirmConcluirOS = async function () {
        const osId = posState.concludingOsId;
        if (!osId) return;
        const os = (posState.ordensServico || []).find(o => String(o.id) === String(osId));
        if (!os) return;
        const sb = getSb();
        if (!sb) return;

        const btn = document.getElementById('btnConfirmConcluirOS');
        if (btn) btn.disabled = true;

        try {
            const motivo = String(document.getElementById('concluirOsMotivo')?.value || '').trim();
            const markPending = document.getElementById('concluirOsMarkPending')?.checked !== false;
            const nowIso = new Date().toISOString();
            const userNome = window.currentUserDisplayName || window.currentUserEmail || window.currentUserName || 'Sistema';

            const fullPayload = {
                status: 'CONCLUIDA',
                concluida_manualmente: true,
                motivo_conclusao: motivo || null,
                concluida_em: nowIso,
                concluida_por: userNome,
                updated_at: nowIso
            };

            let { error: osErr } = await sb.from('manutencao_ordens_servico').update(fullPayload).eq('id', osId);
            if (osErr && (String(osErr.code || '') === '42703' || String(osErr.message || '').toLowerCase().includes('column'))) {
                const retry = await sb.from('manutencao_ordens_servico').update({
                    status: 'CONCLUIDA',
                    updated_at: nowIso
                }).eq('id', osId);
                osErr = retry.error;
            }
            if (osErr) throw osErr;

            const pendingItens = (os.itens || []).filter(isOsItemPending);
            if (markPending && pendingItens.length > 0) {
                const { error: itErr } = await sb.from('manutencao_os_itens').update({
                    status: 'CONCLUIDO',
                    concluido_em: nowIso,
                    concluido_por: userNome
                }).in('id', pendingItens.map(it => it.id));
                if (itErr && String(itErr.code || '') !== '42703') {
                    console.warn('[Concluir O.S.] Aviso ao marcar itens pendentes como concluídos:', itErr);
                }
            }

            const origemIds = collectOsOrigemMaintIds(os);
            if (origemIds.length > 0) {
                await sb.from('manutencoes').update({
                    status: 'CONCLUIDO',
                    autorizacao_motivo: `Concluído manualmente pela ${os.numero_os || 'O.S.'}${motivo ? ` — ${motivo}` : ''}`,
                    autorizado_em: nowIso
                }).in('id', origemIds).eq('status', 'AGENDADO');
            }

            if (typeof window.registrarLog === 'function') {
                window.registrarLog('manutencao', 'ALTERAÇÃO', `Concluiu manualmente a ${os.numero_os || osId}${motivo ? ` — Motivo: ${motivo}` : ''}.`);
            }

            closeConcluirOSModal();
            notify(`${os.numero_os || 'O.S.'} concluída manualmente com sucesso!`);
            await loadPlanosAndOSData();
        } catch (err) {
            alert('Erro ao concluir O.S.: ' + err.message);
        } finally {
            if (btn) btn.disabled = false;
        }
    };

    // Fecha modais de Planos / O.S. / Detalhes / Card do Condutor / Concluir com ESC (respeitando modais sobrepostos)
    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        const viewCompraModal = document.getElementById('viewCompraModal');
        if (viewCompraModal && viewCompraModal.classList.contains('active')) {
            return;
        }
        const concluirModal = document.getElementById('modalConcluirOS');
        if (concluirModal && concluirModal.classList.contains('active')) {
            e.preventDefault();
            closeConcluirOSModal();
            return;
        }
        const driverCardModal = document.getElementById('modalDriverCard');
        if (driverCardModal && driverCardModal.classList.contains('active')) {
            e.preventDefault();
            closeDriverCardModal();
            return;
        }
        const osDetailModal = document.getElementById('modalOSDetail');
        if (osDetailModal && osDetailModal.classList.contains('active')) {
            e.preventDefault();
            closeOSDetailModal();
            return;
        }
        const osModal = document.getElementById('modalOS');
        if (osModal && osModal.classList.contains('active')) {
            e.preventDefault();
            closeOSModal();
            return;
        }
        const planoModal = document.getElementById('modalPlano');
        if (planoModal && planoModal.classList.contains('active')) {
            e.preventDefault();
            closePlanoModal();
        }
    });

    // Re-renderiza Planos e O.S. quando as permissões do auth.js terminarem de carregar
    window.addEventListener('auth:ready', () => {
        if (typeof window.renderPlanosView === 'function') window.renderPlanosView();
        if (typeof window.renderOSView === 'function') window.renderOSView();
    });
})();
