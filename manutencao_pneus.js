// ==============================================================================
//  manutencao_pneus.js
//  Controle Individual de Pneus (IDs sequenciais PN-XXXX)
//  Integrado com Compras, Estoque e Manutenção
// ==============================================================================
(function () {
    const pState = {
        pneus: [],
        schemaMissing: false,
        viewMode: 'map', // 'map' | 'table'
        selectedVehicleId: '',
        searchQuery: '',
        statusFilter: 'TODOS',
        marcaFilter: '',
        medidaFilter: '',
        editingPneuId: null,
        activePneuId: null,
        activeVehicleForRodizio: null,
        rodizioDraft: {}, // { pneuId: newPos }
        sideSearchQuery: '',
        sideStatusFilter: 'TODOS',
        dragPayload: null,
        activeSwapCtx: null
    };

    const STATUS_META = {
        EM_ESTOQUE_NOVO:  { label: 'Estoque (Novo)',  bg: 'rgba(16, 185, 129, 0.14)', color: '#059669', border: 'rgba(16, 185, 129, 0.35)' },
        EM_ESTOQUE_USADO: { label: 'Estoque (Usado)', bg: 'rgba(59, 130, 246, 0.14)', color: '#2563eb', border: 'rgba(59, 130, 246, 0.35)' },
        EM_USO:           { label: 'Em Uso',          bg: 'rgba(99, 102, 241, 0.14)', color: '#4f46e5', border: 'rgba(99, 102, 241, 0.35)' },
        EM_CONSERTO:      { label: 'Em Conserto',     bg: 'rgba(245, 158, 11, 0.15)', color: '#d97706', border: 'rgba(245, 158, 11, 0.38)' },
        DESCARTADO:       { label: 'Descartado',      bg: 'rgba(239, 68, 68, 0.14)',  color: '#dc2626', border: 'rgba(239, 68, 68, 0.35)' }
    };

    const EVENT_META = {
        ENTRADA_COMPRA:   { label: 'Entrada por Compra', icon: 'shopping-cart', color: '#059669' },
        CADASTRO_MANUAL:  { label: 'Cadastro Manual',    icon: 'plus-circle',   color: '#0284c7' },
        MONTAGEM:         { label: 'Montagem',           icon: 'disc-3',        color: '#4f46e5' },
        RETIRADA_ESTOQUE: { label: 'Retirada p/ Estoque',icon: 'package',       color: '#2563eb' },
        RODIZIO:          { label: 'Rodízio',            icon: 'refresh-cw',    color: '#7c3aed' },
        ENVIO_CONSERTO:   { label: 'Envio p/ Conserto',  icon: 'wrench',        color: '#d97706' },
        RETORNO_CONSERTO: { label: 'Retorno Conserto',   icon: 'check-circle-2',color: '#059669' },
        MEDICAO_SULCO:    { label: 'Medição de Sulco',   icon: 'ruler',         color: '#0891b2' },
        DESCARTE:         { label: 'Descarte / Sucata',  icon: 'trash-2',       color: '#dc2626' },
        EDICAO:           { label: 'Edição de Cadastro', icon: 'edit-3',        color: '#64748b' }
    };

    const POSITIONS_STANDARD = [
        { code: 'DE',  label: 'Dianteiro Esquerdo', shortLabel: 'Diant. Esq.', eixo: 'DIANTEIRO', lado: 'ESQUERDO' },
        { code: 'DD',  label: 'Dianteiro Direito',  shortLabel: 'Diant. Dir.', eixo: 'DIANTEIRO', lado: 'DIREITO' },
        { code: 'TE',  label: 'Traseiro Esquerdo',  shortLabel: 'Tras. Esq.',  eixo: 'TRASEIRO',  lado: 'ESQUERDO' },
        { code: 'TD',  label: 'Traseiro Direito',   shortLabel: 'Tras. Dir.',  eixo: 'TRASEIRO',  lado: 'DIREITO' },
        { code: 'EST', label: 'Estepe',             shortLabel: 'Estepe',      eixo: 'ESTEPE',    lado: 'CENTRAL' }
    ];

    const POSITIONS_DUAL = [
        { code: 'DE',  label: 'Dianteiro Esquerdo',         shortLabel: 'Diant. Esq.',     eixo: 'DIANTEIRO', lado: 'ESQUERDO' },
        { code: 'DD',  label: 'Dianteiro Direito',          shortLabel: 'Diant. Dir.',     eixo: 'DIANTEIRO', lado: 'DIREITO' },
        { code: 'TEE', label: 'Traseiro Esq. Externo',      shortLabel: 'Tras. Esq. Ext.', eixo: 'TRASEIRO',  lado: 'ESQUERDO EXTERNO' },
        { code: 'TEI', label: 'Traseiro Esq. Interno',      shortLabel: 'Tras. Esq. Int.', eixo: 'TRASEIRO',  lado: 'ESQUERDO INTERNO' },
        { code: 'TDI', label: 'Traseiro Dir. Interno',      shortLabel: 'Tras. Dir. Int.', eixo: 'TRASEIRO',  lado: 'DIREITO INTERNO' },
        { code: 'TDE', label: 'Traseiro Dir. Externo',      shortLabel: 'Tras. Dir. Ext.', eixo: 'TRASEIRO',  lado: 'DIREITO EXTERNO' },
        { code: 'EST', label: 'Estepe',                     shortLabel: 'Estepe',          eixo: 'ESTEPE',    lado: 'CENTRAL' }
    ];

    function getPositionsForVehicle(rodadoDuplo) {
        return rodadoDuplo ? POSITIONS_DUAL : POSITIONS_STANDARD;
    }

    function getPositionMeta(code) {
        return POSITIONS_DUAL.find(p => p.code === code) ||
               POSITIONS_STANDARD.find(p => p.code === code) ||
               { code: code || '', label: code || '-', shortLabel: code || '-', eixo: '', lado: '' };
    }

    function computePneuMetrics(pneu, vehicleKmMap = {}) {
        const isEmUso = pneu?.status === 'EM_USO' && !!pneu?.veiculo_id;
        const kmAtualVeh = isEmUso ? (Number(vehicleKmMap[pneu.veiculo_id]) || 0) : 0;
        const kmInst = Number(pneu?.km_instalacao) || 0;
        const kmAtualNoCarro = isEmUso ? Math.max(0, kmAtualVeh - kmInst) : 0;
        const kmAcumulado = Number(pneu?.km_acumulado) || 0;
        const kmTotal = kmAcumulado + kmAtualNoCarro;

        const valorCompra = Number(pneu?.valor_compra) || 0;
        const custoConsertos = Number(pneu?.custo_consertos) || 0;
        const custoTotal = valorCompra + custoConsertos;
        const custoPorKm = kmTotal > 0 ? (custoTotal / kmTotal) : null;
        const custoPor1000Km = custoPorKm !== null ? custoPorKm * 1000 : null;

        const metaKm = Number(pneu?.meta_km) || 0;
        const alertaKm = pneu?.status !== 'DESCARTADO' && metaKm > 0 && kmTotal >= metaKm * 0.9;
        const vencidoKm = pneu?.status !== 'DESCARTADO' && metaKm > 0 && kmTotal >= metaKm;

        const sulcoAtual = (pneu?.sulco_atual_mm !== null && pneu?.sulco_atual_mm !== undefined && pneu?.sulco_atual_mm !== '')
            ? Number(pneu.sulco_atual_mm)
            : null;
        const sulcoMin = Number(pneu?.sulco_minimo_mm) || 3.0;
        const alertaSulco = pneu?.status !== 'DESCARTADO' && sulcoAtual !== null && !isNaN(sulcoAtual) && sulcoAtual <= sulcoMin;

        return {
            kmAtualNoCarro,
            kmTotal,
            valorCompra,
            custoConsertos,
            custoTotal,
            custoPorKm,
            custoPor1000Km,
            alertaKm,
            vencidoKm,
            alertaSulco,
            hasAlert: alertaKm || alertaSulco
        };
    }

    function norm(str) {
        return String(str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    }

    function matchesPneuSearch(pneu, query, vehicleMap = {}) {
        const q = norm(query);
        if (!q) return true;
        const veh = pneu?.veiculo_id ? vehicleMap[pneu.veiculo_id] : null;
        const seqStr = pneu?.numero_seq !== null && pneu?.numero_seq !== undefined ? String(pneu.numero_seq) : '';
        const seqPadded = seqStr ? seqStr.padStart(4, '0') : '';
        const hay = [
            pneu?.codigo,
            seqStr,
            seqPadded,
            pneu?.marca,
            pneu?.modelo,
            pneu?.medida,
            pneu?.dot_fogo,
            pneu?.numero_nota,
            pneu?.fornecedor_nome,
            pneu?.posicao,
            getPositionMeta(pneu?.posicao).label,
            veh?.placa,
            veh?.modelo
        ].map(norm).join(' ');

        if (hay.includes(q)) return true;
        if (/^\d+$/.test(q) && seqStr && Number(q) === Number(seqStr)) return true;
        return false;
    }

    function getSb() {
        return (typeof window.getMaintSupabase === 'function' ? window.getMaintSupabase() : null) || window.supabaseClient || null;
    }

    function getMState() {
        return window.maintState || { vehicles: [], oficinas: [], acoes: [], tipos: [], servicos: [] };
    }

    function getVehiclesList() {
        return (getMState().vehicles || []).filter(v => !v.status || v.status === 'ATIVO');
    }

    function getVehicleMaps() {
        const vehicleMap = {};
        const vehicleKmMap = {};
        (getMState().vehicles || []).forEach(v => {
            vehicleMap[v.id] = v;
            vehicleKmMap[v.id] = Number(v.km_atual) || 0;
        });
        return { vehicleMap, vehicleKmMap };
    }

    function hasPerm(action) {
        if (String(window.currentUserRole || '').toLowerCase() === 'admin') return true;
        if (typeof window.canDo === 'function') return !!window.canDo('manutencao_pneus', action);
        return false;
    }

    function notify(msg, type = 'success') {
        if (typeof window.maintShowToast === 'function') window.maintShowToast(msg, type);
        else alert(msg);
    }

    function esc(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function fmtMoney(v) {
        return (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    }

    function fmtKm(v) {
        return `${Math.round(Number(v) || 0).toLocaleString('pt-BR')} km`;
    }

    function fmtDateBr(iso) {
        if (!iso) return '-';
        const s = String(iso).slice(0, 10);
        const pts = s.split('-');
        return pts.length === 3 ? `${pts[2]}/${pts[1]}/${pts[0]}` : s;
    }

    function todayLocalIso() {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    function getUserEmail() {
        return window.currentUser?.email || localStorage.getItem('user_email') || 'sistema';
    }

    function isSchemaMissingErr(err) {
        const msg = String(err?.message || '').toLowerCase();
        return err?.code === '42P01' || err?.code === 'PGRST205' || err?.code === '42703' ||
            msg.includes('does not exist') || msg.includes('schema cache');
    }

    function renderStatusBadge(status) {
        const m = STATUS_META[status] || { label: status || '-', bg: 'rgba(100,116,139,0.12)', color: '#475569', border: 'rgba(100,116,139,0.3)' };
        return `<span class="pneu-status-badge" style="background:${m.bg}; color:${m.color}; border:1px solid ${m.border};">${esc(m.label)}</span>`;
    }

    async function fetchPneus() {
        const sb = getSb();
        if (!sb) return;
        try {
            const { data, error } = await sb
                .from('pneus')
                .select('*')
                .order('numero_seq', { ascending: false })
                .limit(3000);

            if (error) {
                if (isSchemaMissingErr(error)) {
                    pState.schemaMissing = true;
                    pState.pneus = [];
                    return;
                }
                throw error;
            }
            pState.schemaMissing = false;
            pState.pneus = data || [];
        } catch (err) {
            console.error('[Pneus] Erro ao carregar pneus:', err);
            notify('Erro ao carregar controle de pneus: ' + (err.message || err), 'error');
        }
    }

    async function ensureVehicleSelection() {
        const list = getVehiclesList();
        if (list.length === 0) return;
        if (!pState.selectedVehicleId || !list.some(v => v.id === pState.selectedVehicleId)) {
            // Prioriza veículo que já possui pneus montados
            const withPneu = pState.pneus.find(p => p.status === 'EM_USO' && p.veiculo_id && list.some(v => v.id === p.veiculo_id));
            pState.selectedVehicleId = withPneu ? withPneu.veiculo_id : list[0].id;
        }
    }

    function renderKpis() {
        const { vehicleKmMap } = getVehicleMaps();
        const total = pState.pneus.length;
        const emUso = pState.pneus.filter(p => p.status === 'EM_USO').length;
        const estNovo = pState.pneus.filter(p => p.status === 'EM_ESTOQUE_NOVO').length;
        const estUsado = pState.pneus.filter(p => p.status === 'EM_ESTOQUE_USADO').length;
        const conserto = pState.pneus.filter(p => p.status === 'EM_CONSERTO').length;

        let alertas = 0;
        let somaCustoComKm = 0;
        let somaKmValido = 0;
        pState.pneus.forEach(p => {
            const m = computePneuMetrics(p, vehicleKmMap);
            if (m.hasAlert) alertas++;
            if (m.kmTotal > 0) {
                somaCustoComKm += m.custoTotal;
                somaKmValido += m.kmTotal;
            }
        });
        const media1000 = somaKmValido > 0 ? (somaCustoComKm / somaKmValido) * 1000 : null;

        const setTxt = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
        setTxt('pneuKpiTotal', total);
        setTxt('pneuKpiEmUso', emUso);
        setTxt('pneuKpiEstoque', `${estNovo + estUsado}`);
        setTxt('pneuKpiEstoqueSub', `${estNovo} novo(s) • ${estUsado} usado(s)`);
        setTxt('pneuKpiConserto', conserto);
        setTxt('pneuKpiAlertas', alertas);
        setTxt('pneuKpiCusto1000', media1000 !== null ? fmtMoney(media1000) : '—');
    }

    function populateFilterSelects() {
        const marcaSel = document.getElementById('pneuFilterMarca');
        const medidaSel = document.getElementById('pneuFilterMedida');
        if (marcaSel) {
            const marcas = [...new Set(pState.pneus.map(p => (p.marca || '').trim()).filter(Boolean))].sort();
            const cur = pState.marcaFilter;
            marcaSel.innerHTML = '<option value="">Todas as Marcas</option>' +
                marcas.map(m => `<option value="${esc(m)}" ${cur === m ? 'selected' : ''}>${esc(m)}</option>`).join('');
        }
        if (medidaSel) {
            const medidas = [...new Set(pState.pneus.map(p => (p.medida || '').trim()).filter(Boolean))].sort();
            const cur = pState.medidaFilter;
            medidaSel.innerHTML = '<option value="">Todas as Medidas</option>' +
                medidas.map(m => `<option value="${esc(m)}" ${cur === m ? 'selected' : ''}>${esc(m)}</option>`).join('');
        }
    }

    function renderVehicleSelect() {
        const sel = document.getElementById('pneuMapVehicleSelect');
        if (!sel) return;
        const list = [...getVehiclesList()].sort((a, b) => (a.placa || '').localeCompare(b.placa || ''));
        sel.innerHTML = list.map(v => {
            const count = pState.pneus.filter(p => p.status === 'EM_USO' && p.veiculo_id === v.id).length;
            const suffix = count > 0 ? ` — ${count} pneu(s)` : '';
            return `<option value="${esc(v.id)}" ${v.id === pState.selectedVehicleId ? 'selected' : ''}>${esc(v.placa)} · ${esc(v.modelo || '')}${suffix}</option>`;
        }).join('');
    }

    function sortPneusStockFirst(list) {
        const rank = {
            EM_ESTOQUE_NOVO: 0,
            EM_ESTOQUE_USADO: 1,
            EM_USO: 2,
            EM_CONSERTO: 3,
            DESCARTADO: 4
        };
        return [...(list || [])].sort((a, b) => {
            const ra = rank[a?.status] ?? 9;
            const rb = rank[b?.status] ?? 9;
            if (ra !== rb) return ra - rb;
            return (Number(a?.numero_seq) || 0) - (Number(b?.numero_seq) || 0);
        });
    }

    function resolvePneuDropAction(dragPayload, target) {
        if (!dragPayload || !target) return { action: 'NOOP' };
        if (target.kind === 'slot') {
            if (dragPayload.source === 'stock') {
                if (target.occupiedPneuId) {
                    return {
                        action: 'SWAP',
                        oldPneuId: target.occupiedPneuId,
                        newPneuId: dragPayload.pneuId,
                        vehicleId: target.vehicleId,
                        posCode: target.posCode
                    };
                }
                return {
                    action: 'MOUNT',
                    pneuId: dragPayload.pneuId,
                    vehicleId: target.vehicleId,
                    posCode: target.posCode
                };
            }
            if (dragPayload.source === 'slot') {
                if (!target.posCode || String(dragPayload.fromPos) === String(target.posCode)) {
                    return { action: 'NOOP' };
                }
                return {
                    action: 'ROTATE',
                    fromPneuId: dragPayload.pneuId,
                    fromPos: dragPayload.fromPos,
                    toPos: target.posCode,
                    toPneuId: target.occupiedPneuId || null,
                    vehicleId: target.vehicleId
                };
            }
        }
        if (target.kind === 'side_panel' && dragPayload.source === 'slot') {
            return { action: 'REMOVE', pneuId: dragPayload.pneuId };
        }
        return { action: 'NOOP' };
    }

    window._pneusDndHelpers = {
        sortPneusStockFirst,
        resolvePneuDropAction
    };

    function clearPneuDragClasses() {
        document.querySelectorAll('.is-dragging').forEach(el => el.classList.remove('is-dragging'));
        document.querySelectorAll('.pneu-drop-over-mount, .pneu-drop-over-swap, .pneu-drop-over-move').forEach(el => {
            el.classList.remove('pneu-drop-over-mount', 'pneu-drop-over-swap', 'pneu-drop-over-move');
        });
        const sidePanel = document.getElementById('pneusSidePanel');
        if (sidePanel) sidePanel.classList.remove('dragging-mounted', 'pneu-drop-retirar-active');
    }

    function readDragPayload(e) {
        if (pState.dragPayload) return pState.dragPayload;
        try {
            const raw = e?.dataTransfer?.getData('text/plain');
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && parsed.source && parsed.pneuId) return parsed;
            }
        } catch (_) {}
        return null;
    }

    window.handlePneuDragStart = function (e, source, pneuId, fromPos = '', vehicleId = '') {
        if (!hasPerm('edit') && !(source === 'stock' && hasPerm('add'))) {
            if (e) e.preventDefault();
            return;
        }
        const payload = { source, pneuId, fromPos: fromPos || '', vehicleId: vehicleId || '' };
        pState.dragPayload = payload;
        try {
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', JSON.stringify(payload));
        } catch (_) {}
        if (e.currentTarget && e.currentTarget.classList) {
            e.currentTarget.classList.add('is-dragging');
        }
        if (source === 'slot') {
            const sidePanel = document.getElementById('pneusSidePanel');
            if (sidePanel) sidePanel.classList.add('dragging-mounted');
        }
    };

    window.handlePneuDragEnd = function () {
        pState.dragPayload = null;
        clearPneuDragClasses();
    };

    window.handlePneuSlotDragOver = function (e, posCode, occupiedPneuId) {
        const payload = readDragPayload(e);
        const res = resolvePneuDropAction(payload, { kind: 'slot', posCode, occupiedPneuId: occupiedPneuId || null, vehicleId: pState.selectedVehicleId });
        if (res.action === 'NOOP') return;
        e.preventDefault();
        try { e.dataTransfer.dropEffect = 'move'; } catch (_) {}
        const el = e.currentTarget;
        if (!el || !el.classList) return;
        el.classList.remove('pneu-drop-over-mount', 'pneu-drop-over-swap', 'pneu-drop-over-move');
        if (res.action === 'MOUNT') el.classList.add('pneu-drop-over-mount');
        else if (res.action === 'SWAP') el.classList.add('pneu-drop-over-swap');
        else if (res.action === 'ROTATE') el.classList.add('pneu-drop-over-move');
    };

    window.handlePneuSlotDragLeave = function (e) {
        const el = e.currentTarget;
        if (!el || !el.classList) return;
        if (e.relatedTarget && el.contains(e.relatedTarget)) return;
        el.classList.remove('pneu-drop-over-mount', 'pneu-drop-over-swap', 'pneu-drop-over-move');
    };

    window.handlePneuSlotDrop = function (e, vehicleId, posCode, occupiedPneuId) {
        e.preventDefault();
        const payload = readDragPayload(e);
        pState.dragPayload = null;
        clearPneuDragClasses();
        const res = resolvePneuDropAction(payload, { kind: 'slot', posCode, occupiedPneuId: occupiedPneuId || null, vehicleId });
        if (res.action === 'MOUNT') {
            window.openPneuMontarModal(res.pneuId, res.vehicleId, res.posCode);
        } else if (res.action === 'SWAP') {
            window.openPneuTrocarModal(res.oldPneuId, res.newPneuId, res.vehicleId, res.posCode);
        } else if (res.action === 'ROTATE') {
            const preDraft = { [res.fromPneuId]: res.toPos };
            if (res.toPneuId) preDraft[res.toPneuId] = res.fromPos;
            window.openPneuRodizioModal(preDraft);
        }
    };

    window.handlePneuSideDragOver = function (e) {
        const payload = readDragPayload(e);
        const res = resolvePneuDropAction(payload, { kind: 'side_panel' });
        if (res.action !== 'REMOVE') return;
        e.preventDefault();
        try { e.dataTransfer.dropEffect = 'move'; } catch (_) {}
        const sidePanel = document.getElementById('pneusSidePanel');
        if (sidePanel) sidePanel.classList.add('pneu-drop-retirar-active');
    };

    window.handlePneuSideDragLeave = function (e) {
        const sidePanel = document.getElementById('pneusSidePanel');
        if (!sidePanel) return;
        if (e.relatedTarget && sidePanel.contains(e.relatedTarget)) return;
        sidePanel.classList.remove('pneu-drop-retirar-active');
    };

    window.handlePneuSideDrop = function (e) {
        const payload = readDragPayload(e);
        const res = resolvePneuDropAction(payload, { kind: 'side_panel' });
        pState.dragPayload = null;
        clearPneuDragClasses();
        if (res.action === 'REMOVE') {
            e.preventDefault();
            window.openPneuRetirarModal(res.pneuId);
        }
    };

    function renderSidePanel() {
        const listEl = document.getElementById('pneusSideList');
        const countEl = document.getElementById('pneusSideCount');
        if (!listEl) return;

        const { vehicleMap, vehicleKmMap } = getVehicleMaps();
        const filtered = pState.pneus.filter(p => {
            if (pState.sideStatusFilter === 'ESTOQUE') {
                if (p.status !== 'EM_ESTOQUE_NOVO' && p.status !== 'EM_ESTOQUE_USADO') return false;
            } else if (pState.sideStatusFilter === 'ALERTAS') {
                if (!computePneuMetrics(p, vehicleKmMap).hasAlert) return false;
            } else if (pState.sideStatusFilter !== 'TODOS' && p.status !== pState.sideStatusFilter) {
                return false;
            }
            if (pState.sideSearchQuery && !matchesPneuSearch(p, pState.sideSearchQuery, vehicleMap)) return false;
            return true;
        });

        const sorted = sortPneusStockFirst(filtered);
        if (countEl) countEl.textContent = `${sorted.length} pneu(s)`;

        if (sorted.length === 0) {
            listEl.innerHTML = `<div style="text-align:center; padding:1.5rem 0.75rem; color:var(--text-muted); font-size:0.78rem; border:1px dashed var(--border-card); border-radius:10px;">Nenhum pneu encontrado neste filtro.</div>`;
            return;
        }

        const canEdit = hasPerm('edit');
        const canAdd = hasPerm('add');

        listEl.innerHTML = sorted.map(p => {
            const isStock = p.status === 'EM_ESTOQUE_NOVO' || p.status === 'EM_ESTOQUE_USADO';
            const canDrag = isStock && (canEdit || canAdd);
            const m = computePneuMetrics(p, vehicleKmMap);
            const veh = p.veiculo_id ? vehicleMap[p.veiculo_id] : null;
            const locTxt = p.status === 'EM_USO' && veh
                ? `${esc(veh.placa)} · ${esc(p.posicao || '')}`
                : (p.status === 'EM_CONSERTO' ? 'Em conserto / borracharia' : (p.status === 'DESCARTADO' ? 'Descartado' : 'Disponível para montar'));

            const dragAttrs = canDrag
                ? `draggable="true" ondragstart="handlePneuDragStart(event, 'stock', '${esc(p.id)}', '', '')" ondragend="handlePneuDragEnd(event)"`
                : '';

            let actionsHtml = `<button type="button" class="pneu-slot-btn" onclick="openPneuHistoricoModal('${esc(p.id)}')" title="Histórico & Custos"><i data-lucide="history" style="width:12px; height:12px;"></i></button>`;
            if (isStock && (canEdit || canAdd)) {
                actionsHtml += `<button type="button" class="pneu-slot-btn pneu-slot-btn-mount" onclick="openPneuMontarModal('${esc(p.id)}', '${esc(pState.selectedVehicleId || '')}')" title="Montar no veículo selecionado"><i data-lucide="plus" style="width:12px; height:12px;"></i> Montar</button>`;
            } else if (p.status === 'EM_USO') {
                if (veh && String(veh.id) !== String(pState.selectedVehicleId)) {
                    actionsHtml += `<button type="button" class="pneu-slot-btn" onclick="selectPneuMapVehicle('${esc(veh.id)}')" title="Mostrar este veículo no mapa">Ver</button>`;
                }
                if (canEdit) {
                    actionsHtml += `<button type="button" class="pneu-slot-btn pneu-slot-btn-remove" onclick="openPneuRetirarModal('${esc(p.id)}')" title="Retirar pneu"><i data-lucide="arrow-down-to-line" style="width:12px; height:12px;"></i> Retirar</button>`;
                }
            } else if (p.status === 'EM_CONSERTO' && canEdit) {
                actionsHtml += `<button type="button" class="pneu-slot-btn" style="color:#059669;" onclick="openPneuConsertoRetornoModal('${esc(p.id)}')" title="Registrar retorno do conserto">Retorno</button>`;
            }

            return `
                <div class="pneu-side-card${isStock ? ' is-stock' : ''}" ${dragAttrs}>
                    <div style="display:flex; align-items:center; justify-content:space-between; gap:0.4rem;">
                        <div style="display:flex; align-items:center; gap:0.35rem; min-width:0;">
                            ${canDrag ? `<i data-lucide="grip-vertical" style="width:13px; height:13px; color:var(--text-muted); flex-shrink:0;" title="Arraste para o mapa do veículo"></i>` : ''}
                            <span style="font-family:'JetBrains Mono', monospace; font-weight:800; font-size:0.82rem; color:var(--primary); cursor:pointer;" onclick="openPneuHistoricoModal('${esc(p.id)}')">${esc(p.codigo)}</span>
                        </div>
                        ${renderStatusBadge(p.status)}
                    </div>
                    <div style="font-size:0.74rem; color:var(--text-main); font-weight:600; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
                        ${esc(p.marca || '—')}${p.medida ? ` · ${esc(p.medida)}` : ''}
                    </div>
                    <div style="display:flex; align-items:center; justify-content:space-between; gap:0.4rem; flex-wrap:wrap; font-size:0.7rem; color:var(--text-muted);">
                        <span>${locTxt}</span>
                        <span><strong>${Math.round(m.kmTotal).toLocaleString('pt-BR')}</strong> km</span>
                    </div>
                    <div style="display:flex; align-items:center; gap:0.35rem; justify-content:flex-end; margin-top:2px;">
                        ${actionsHtml}
                    </div>
                </div>
            `;
        }).join('');
    }

    window.filterPneusSideSearch = function (val) {
        pState.sideSearchQuery = val || '';
        renderSidePanel();
        if (window.lucide) lucide.createIcons();
    };

    window.setPneuSideStatusFilter = function (status, btnEl) {
        pState.sideStatusFilter = status || 'TODOS';
        document.querySelectorAll('#pneuSideStatusChips .pneu-side-chip').forEach(b => b.classList.remove('active'));
        if (btnEl) btnEl.classList.add('active');
        renderSidePanel();
        if (window.lucide) lucide.createIcons();
    };

    function renderSlotCard(posMeta, pneu, vehicleId, vehicleKmMap, canEdit, canAdd) {
        const dropAttrs = `data-pos-code="${esc(posMeta.code)}" data-occupied-id="${pneu ? esc(pneu.id) : ''}" ondragover="handlePneuSlotDragOver(event, '${esc(posMeta.code)}', '${pneu ? esc(pneu.id) : ''}')" ondragleave="handlePneuSlotDragLeave(event)" ondrop="handlePneuSlotDrop(event, '${esc(vehicleId)}', '${esc(posMeta.code)}', '${pneu ? esc(pneu.id) : ''}')"`;
        if (!pneu) {
            return `
                <div class="pneu-slot-card pneu-slot-empty" ${dropAttrs}>
                    <div class="pneu-slot-pos">${esc(posMeta.code)}</div>
                    <div class="pneu-slot-label">${esc(posMeta.shortLabel)}</div>
                    <div class="pneu-slot-empty-txt">Sem pneu</div>
                    ${canAdd || canEdit ? `
                        <button type="button" class="pneu-slot-btn pneu-slot-btn-mount" onclick="openPneuMontarModal(null, '${esc(vehicleId)}', '${esc(posMeta.code)}')">
                            <i data-lucide="plus" style="width:13px; height:13px;"></i> Montar
                        </button>
                    ` : ''}
                </div>
            `;
        }
        const m = computePneuMetrics(pneu, vehicleKmMap);
        const alertClass = m.hasAlert ? ' pneu-slot-alert' : '';
        const alertBadge = m.vencidoKm
            ? `<span class="pneu-mini-alert">Meta KM</span>`
            : (m.alertaSulco ? `<span class="pneu-mini-alert">Sulco</span>` : (m.alertaKm ? `<span class="pneu-mini-alert warn">Próx. Meta</span>` : ''));
        const dragSlotAttrs = canEdit
            ? `draggable="true" ondragstart="handlePneuDragStart(event, 'slot', '${esc(pneu.id)}', '${esc(posMeta.code)}', '${esc(vehicleId)}')" ondragend="handlePneuDragEnd(event)"`
            : '';
        return `
            <div class="pneu-slot-card pneu-slot-occupied${alertClass}" ${dropAttrs} ${dragSlotAttrs}>
                <div class="pneu-slot-top">
                    <span class="pneu-slot-pos">${esc(posMeta.code)}</span>
                    ${alertBadge}
                </div>
                <div class="pneu-slot-code" onclick="openPneuHistoricoModal('${esc(pneu.id)}')" title="Ver histórico completo">${esc(pneu.codigo)}</div>
                <div class="pneu-slot-brand">${esc(pneu.marca || '—')} ${pneu.medida ? `· ${esc(pneu.medida)}` : ''}</div>
                <div class="pneu-slot-stats">
                    <span><strong>${Math.round(m.kmTotal).toLocaleString('pt-BR')}</strong> km</span>
                    ${pneu.sulco_atual_mm !== null && pneu.sulco_atual_mm !== undefined ? `<span>${Number(pneu.sulco_atual_mm).toFixed(1)} mm</span>` : ''}
                    <span>${m.custoPorKm !== null ? `${fmtMoney(m.custoPorKm * 1000)}/1k` : fmtMoney(m.custoTotal)}</span>
                </div>
                <div class="pneu-slot-actions">
                    <button type="button" class="pneu-slot-btn" onclick="openPneuHistoricoModal('${esc(pneu.id)}')" title="Histórico & Custos">
                        <i data-lucide="history" style="width:12px; height:12px;"></i>
                    </button>
                    ${canEdit ? `
                        <button type="button" class="pneu-slot-btn pneu-slot-btn-remove" onclick="openPneuRetirarModal('${esc(pneu.id)}')" title="Retirar / Conserto / Descarte">
                            <i data-lucide="arrow-down-to-line" style="width:12px; height:12px;"></i> Retirar
                        </button>
                    ` : ''}
                </div>
            </div>
        `;
    }

    function renderMapView() {
        const container = document.getElementById('pneusChassisContainer');
        const infoEl = document.getElementById('pneuMapVehicleInfo');
        const dualChk = document.getElementById('pneuMapRodadoDuplo');
        const btnRodizio = document.getElementById('btnPneuRodizio');
        if (!container) return;

        const { vehicleMap, vehicleKmMap } = getVehicleMaps();
        const veh = vehicleMap[pState.selectedVehicleId];
        if (!veh) {
            container.innerHTML = '<div style="padding:2rem; text-align:center; color:var(--text-muted);">Selecione um veículo para visualizar os pneus.</div>';
            return;
        }

        const mounted = pState.pneus.filter(p => p.status === 'EM_USO' && p.veiculo_id === veh.id);
        const byPos = {};
        mounted.forEach(p => { if (p.posicao) byPos[p.posicao] = p; });

        const isDual = !!veh.rodado_duplo || mounted.some(p => ['TEE', 'TEI', 'TDI', 'TDE'].includes(p.posicao));
        if (dualChk) {
            dualChk.checked = isDual;
            dualChk.disabled = !hasPerm('edit');
        }
        if (btnRodizio) {
            btnRodizio.disabled = mounted.length < 2 || !hasPerm('edit');
        }
        if (infoEl) {
            const kmAtual = vehicleKmMap[veh.id] || 0;
            infoEl.innerHTML = `<strong>${esc(veh.placa)}</strong> · ${esc(veh.modelo || '')} · <span>KM Atual: <strong>${fmtKm(kmAtual)}</strong></span> · <span><strong>${mounted.length}</strong> pneu(s) montado(s)</span>`;
        }

        const positions = getPositionsForVehicle(isDual);
        const posByCode = (code) => positions.find(p => p.code === code) || getPositionMeta(code);
        const canEdit = hasPerm('edit');
        const canAdd = hasPerm('add');

        const rearHtml = isDual
            ? `
                <div class="pneu-dual-side">
                    ${renderSlotCard(posByCode('TEE'), byPos['TEE'], veh.id, vehicleKmMap, canEdit, canAdd)}
                    ${renderSlotCard(posByCode('TEI'), byPos['TEI'], veh.id, vehicleKmMap, canEdit, canAdd)}
                </div>
                <div class="pneu-axle-bar"><span>EIXO TRASEIRO (DUPLO)</span></div>
                <div class="pneu-dual-side">
                    ${renderSlotCard(posByCode('TDI'), byPos['TDI'], veh.id, vehicleKmMap, canEdit, canAdd)}
                    ${renderSlotCard(posByCode('TDE'), byPos['TDE'], veh.id, vehicleKmMap, canEdit, canAdd)}
                </div>
            `
            : `
                ${renderSlotCard(posByCode('TE'), byPos['TE'], veh.id, vehicleKmMap, canEdit, canAdd)}
                <div class="pneu-axle-bar"><span>EIXO TRASEIRO</span></div>
                ${renderSlotCard(posByCode('TD'), byPos['TD'], veh.id, vehicleKmMap, canEdit, canAdd)}
            `;

        container.innerHTML = `
            <div class="pneu-chassis-card">
                <div class="pneu-chassis-front-label"><i data-lucide="chevron-up" style="width:14px; height:14px;"></i> FRENTE DO VEÍCULO</div>
                <div class="pneu-axle-row">
                    ${renderSlotCard(posByCode('DE'), byPos['DE'], veh.id, vehicleKmMap, canEdit, canAdd)}
                    <div class="pneu-axle-bar"><span>EIXO DIANTEIRO</span></div>
                    ${renderSlotCard(posByCode('DD'), byPos['DD'], veh.id, vehicleKmMap, canEdit, canAdd)}
                </div>
                <div class="pneu-chassis-spine"></div>
                <div class="pneu-axle-row ${isDual ? 'pneu-axle-row-dual' : ''}">
                    ${rearHtml}
                </div>
                <div class="pneu-spare-row">
                    <div class="pneu-spare-label">ESTEPE</div>
                    ${renderSlotCard(posByCode('EST'), byPos['EST'], veh.id, vehicleKmMap, canEdit, canAdd)}
                </div>
            </div>
        `;
        renderSidePanel();
        if (window.lucide) lucide.createIcons();
    }

    function getFilteredPneus() {
        const { vehicleMap, vehicleKmMap } = getVehicleMaps();
        return pState.pneus.filter(p => {
            if (pState.statusFilter === 'ALERTAS') {
                if (!computePneuMetrics(p, vehicleKmMap).hasAlert) return false;
            } else if (pState.statusFilter !== 'TODOS' && p.status !== pState.statusFilter) {
                return false;
            }
            if (pState.marcaFilter && (p.marca || '').trim() !== pState.marcaFilter) return false;
            if (pState.medidaFilter && (p.medida || '').trim() !== pState.medidaFilter) return false;
            if (pState.searchQuery && !matchesPneuSearch(p, pState.searchQuery, vehicleMap)) return false;
            return true;
        });
    }

    function renderTableView() {
        const tbody = document.getElementById('pneusTableBody');
        const countEl = document.getElementById('pneusTableCount');
        if (!tbody) return;
        const { vehicleMap, vehicleKmMap } = getVehicleMaps();
        const rows = getFilteredPneus();
        if (countEl) countEl.textContent = `${rows.length} pneu(s)`;

        if (rows.length === 0) {
            tbody.innerHTML = `<tr><td colspan="9" style="text-align:center; padding:2rem; color:var(--text-muted);">Nenhum pneu encontrado para os filtros atuais.</td></tr>`;
            return;
        }

        const canEdit = hasPerm('edit');
        const canDel = hasPerm('delete');

        tbody.innerHTML = rows.map(p => {
            const m = computePneuMetrics(p, vehicleKmMap);
            const veh = p.veiculo_id ? vehicleMap[p.veiculo_id] : null;
            const locHtml = p.status === 'EM_USO' && veh
                ? `<div style="font-weight:800;">${esc(veh.placa)}</div><div style="font-size:0.72rem; color:var(--text-muted);">${esc(getPositionMeta(p.posicao).shortLabel)} (${esc(p.posicao)})</div>`
                : `<span style="color:var(--text-muted); font-size:0.78rem;">—</span>`;
            const alertHtml = m.vencidoKm
                ? `<span class="pneu-mini-alert" title="Atingiu meta de KM">Meta KM</span>`
                : (m.alertaSulco ? `<span class="pneu-mini-alert" title="Sulco no limite mínimo">Sulco</span>` : (m.alertaKm ? `<span class="pneu-mini-alert warn" title="Acima de 90% da meta">Próx. Meta</span>` : ''));

            let actionBtns = `<button type="button" class="btn-action" onclick="openPneuHistoricoModal('${esc(p.id)}')" title="Histórico e Custos"><i data-lucide="history" style="width:14px; height:14px;"></i></button>`;
            if (canEdit) {
                if (p.status === 'EM_ESTOQUE_NOVO' || p.status === 'EM_ESTOQUE_USADO') {
                    actionBtns += `<button type="button" class="btn-action" onclick="openPneuMontarModal('${esc(p.id)}')" title="Montar em Veículo" style="color:#059669;"><i data-lucide="disc-3" style="width:14px; height:14px;"></i></button>`;
                } else if (p.status === 'EM_USO') {
                    actionBtns += `<button type="button" class="btn-action" onclick="openPneuRetirarModal('${esc(p.id)}')" title="Retirar / Conserto / Descarte" style="color:#d97706;"><i data-lucide="arrow-down-to-line" style="width:14px; height:14px;"></i></button>`;
                } else if (p.status === 'EM_CONSERTO') {
                    actionBtns += `<button type="button" class="btn-action" onclick="openPneuConsertoRetornoModal('${esc(p.id)}')" title="Retorno do Conserto" style="color:#2563eb;"><i data-lucide="check-circle-2" style="width:14px; height:14px;"></i></button>`;
                }
                actionBtns += `<button type="button" class="btn-action edit" onclick="openPneuCadastroModal('${esc(p.id)}')" title="Editar Pneu"><i data-lucide="edit-2" style="width:14px; height:14px;"></i></button>`;
            }
            if (canDel) {
                actionBtns += `<button type="button" class="btn-action delete" onclick="deletePneu('${esc(p.id)}')" title="Excluir Pneu"><i data-lucide="trash-2" style="width:14px; height:14px;"></i></button>`;
            }

            return `
                <tr>
                    <td data-label="ID">
                        <div style="font-weight:800; color:var(--primary); cursor:pointer;" onclick="openPneuHistoricoModal('${esc(p.id)}')">${esc(p.codigo)}</div>
                        ${p.numero_nota ? `<div style="font-size:0.68rem; color:var(--text-muted);">NF #${esc(p.numero_nota)}</div>` : ''}
                    </td>
                    <td data-label="Pneu">
                        <div style="font-weight:700;">${esc(p.marca || '—')} ${p.medida ? `<span style="color:var(--text-muted); font-weight:600;">· ${esc(p.medida)}</span>` : ''}</div>
                        <div style="font-size:0.72rem; color:var(--text-muted);">${esc(p.modelo || '')}${p.dot_fogo ? ` · DOT: ${esc(p.dot_fogo)}` : ''}</div>
                    </td>
                    <td data-label="Status">${renderStatusBadge(p.status)} ${alertHtml}</td>
                    <td data-label="Posição">${locHtml}</td>
                    <td data-label="KM Total" style="font-weight:700;">
                        ${fmtKm(m.kmTotal)}
                        ${p.status === 'EM_USO' && m.kmAtualNoCarro > 0 ? `<div style="font-size:0.68rem; color:var(--text-muted);">+${Math.round(m.kmAtualNoCarro).toLocaleString('pt-BR')} km neste carro</div>` : ''}
                    </td>
                    <td data-label="Sulco">${p.sulco_atual_mm !== null && p.sulco_atual_mm !== undefined ? `${Number(p.sulco_atual_mm).toFixed(1)} mm` : '—'}</td>
                    <td data-label="Custo Total" style="font-weight:700;">
                        ${fmtMoney(m.custoTotal)}
                        ${m.custoConsertos > 0 ? `<div style="font-size:0.68rem; color:#d97706;">Consertos: ${fmtMoney(m.custoConsertos)}</div>` : ''}
                    </td>
                    <td data-label="R$/km">
                        ${m.custoPorKm !== null ? `<div style="font-weight:700;">${fmtMoney(m.custoPorKm)}/km</div><div style="font-size:0.68rem; color:var(--text-muted);">${fmtMoney(m.custoPor1000Km)}/1.000 km</div>` : '<span style="color:var(--text-muted);">—</span>'}
                    </td>
                    <td data-label="Ações" style="text-align:center;">
                        <div style="display:inline-flex; gap:0.25rem; flex-wrap:wrap; justify-content:center;">${actionBtns}</div>
                    </td>
                </tr>
            `;
        }).join('');

        if (window.lucide) lucide.createIcons();
    }

    function renderAllPneus() {
        const banner = document.getElementById('pneusSchemaMissingBanner');
        if (banner) banner.style.display = pState.schemaMissing ? 'flex' : 'none';

        const mapView = document.getElementById('pneusMapView');
        const tableView = document.getElementById('pneusTableView');
        const btnMap = document.getElementById('btnPneuViewMap');
        const btnTable = document.getElementById('btnPneuViewTable');
        if (mapView) mapView.style.display = pState.viewMode === 'map' ? 'block' : 'none';
        if (tableView) tableView.style.display = pState.viewMode === 'table' ? 'block' : 'none';
        if (btnMap) btnMap.classList.toggle('active', pState.viewMode === 'map');
        if (btnTable) btnTable.classList.toggle('active', pState.viewMode === 'table');

        renderKpis();
        populateFilterSelects();
        renderVehicleSelect();
        if (pState.viewMode === 'map') {
            renderMapView();
            renderSidePanel();
        } else {
            renderTableView();
        }
        if (window.lucide) lucide.createIcons();
    }

    // ==================== API PÚBLICA / NAVEGAÇÃO ====================
    window.renderPneusView = async function () {
        await fetchPneus();
        await ensureVehicleSelection();
        renderAllPneus();
    };

    window.setPneusViewMode = function (mode) {
        pState.viewMode = mode === 'table' ? 'table' : 'map';
        renderAllPneus();
    };

    window.selectPneuMapVehicle = function (vehicleId) {
        pState.selectedVehicleId = vehicleId;
        renderMapView();
    };

    window.toggleVehicleRodadoDuplo = async function (checked) {
        if (!hasPerm('edit')) {
            notify('Sem permissão para alterar configuração do veículo.', 'error');
            renderMapView();
            return;
        }
        const vehId = pState.selectedVehicleId;
        const veh = getMState().vehicles.find(v => v.id === vehId);
        if (!veh) return;
        const sb = getSb();
        try {
            const { error } = await sb.from('veiculos').update({ rodado_duplo: !!checked }).eq('id', vehId);
            if (error) throw error;
            veh.rodado_duplo = !!checked;
            notify(`Rodado duplo ${checked ? 'ativado' : 'desativado'} para ${veh.placa}.`);
            renderMapView();
        } catch (err) {
            console.error('[Pneus] Erro ao atualizar rodado_duplo:', err);
            notify('Erro ao salvar configuração (verifique sql/62_controle_pneus.sql).', 'error');
            renderMapView();
        }
    };

    window.filterPneusSearch = function (val) {
        pState.searchQuery = val || '';
        renderTableView();
    };

    window.setPneuStatusFilter = function (status, btnEl) {
        pState.statusFilter = status || 'TODOS';
        document.querySelectorAll('#pneuStatusChips .pneu-chip').forEach(b => b.classList.remove('active'));
        if (btnEl) btnEl.classList.add('active');
        renderTableView();
    };

    window.setPneuMarcaFilter = function (val) {
        pState.marcaFilter = val || '';
        renderTableView();
    };

    window.setPneuMedidaFilter = function (val) {
        pState.medidaFilter = val || '';
        renderTableView();
    };

    // ==================== MODAL: CADASTRO / EDIÇÃO ====================
    window.openPneuCadastroModal = function (pneuId = null) {
        if (!hasPerm(pneuId ? 'edit' : 'add')) {
            notify('Você não tem permissão para esta ação.', 'error');
            return;
        }
        pState.editingPneuId = pneuId;
        const p = pneuId ? pState.pneus.find(x => x.id === pneuId) : null;
        const modal = document.getElementById('pneuCadastroModal');
        if (!modal) return;

        document.getElementById('pneuCadTitle').textContent = p ? `Editar Pneu ${p.codigo}` : 'Cadastrar Pneu Manualmente';
        const qtyGroup = document.getElementById('pneuCadQtyGroup');
        if (qtyGroup) qtyGroup.style.display = p ? 'none' : 'block';
        const statusGroup = document.getElementById('pneuCadStatusGroup');
        if (statusGroup) statusGroup.style.display = p ? 'none' : 'block';

        document.getElementById('pneuCadQty').value = '1';
        document.getElementById('pneuCadStatus').value = 'EM_ESTOQUE_NOVO';
        document.getElementById('pneuCadMarca').value = p?.marca || '';
        document.getElementById('pneuCadModelo').value = p?.modelo || '';
        document.getElementById('pneuCadMedida').value = p?.medida || '';
        document.getElementById('pneuCadDot').value = p?.dot_fogo || '';
        document.getElementById('pneuCadValor').value = p ? (p.valor_compra || 0) : '';
        document.getElementById('pneuCadDataCompra').value = p?.data_compra ? String(p.data_compra).slice(0, 10) : todayLocalIso();
        document.getElementById('pneuCadNota').value = p?.numero_nota || '';
        document.getElementById('pneuCadFornecedor').value = p?.fornecedor_nome || '';
        document.getElementById('pneuCadKmAcumulado').value = p ? (p.km_acumulado || 0) : '0';
        document.getElementById('pneuCadMetaKm').value = p ? (p.meta_km || 50000) : '50000';
        document.getElementById('pneuCadSulco').value = (p?.sulco_atual_mm !== null && p?.sulco_atual_mm !== undefined) ? p.sulco_atual_mm : '';
        document.getElementById('pneuCadSulcoMin').value = p ? (p.sulco_minimo_mm || 3.0) : '3.0';
        document.getElementById('pneuCadObs').value = p?.observacoes || '';

        modal.style.display = 'flex';
        if (window.lucide) lucide.createIcons();
    };

    window.closePneuCadastroModal = function () {
        const modal = document.getElementById('pneuCadastroModal');
        if (modal) modal.style.display = 'none';
        pState.editingPneuId = null;
    };

    window.savePneuCadastro = async function () {
        const sb = getSb();
        if (!sb) return;
        const marca = (document.getElementById('pneuCadMarca').value || '').trim().toUpperCase();
        if (!marca) {
            notify('Informe a marca do pneu.', 'error');
            return;
        }
        const modelo = (document.getElementById('pneuCadModelo').value || '').trim();
        const medida = (document.getElementById('pneuCadMedida').value || '').trim().toUpperCase();
        const dot_fogo = (document.getElementById('pneuCadDot').value || '').trim().toUpperCase();
        const valor_compra = parseFloat(document.getElementById('pneuCadValor').value) || 0;
        const data_compra = document.getElementById('pneuCadDataCompra').value || todayLocalIso();
        const numero_nota = (document.getElementById('pneuCadNota').value || '').trim();
        const fornecedor_nome = (document.getElementById('pneuCadFornecedor').value || '').trim();
        const km_acumulado = parseFloat(document.getElementById('pneuCadKmAcumulado').value) || 0;
        const meta_km = parseFloat(document.getElementById('pneuCadMetaKm').value) || 50000;
        const sulcoRaw = (document.getElementById('pneuCadSulco').value || '').trim();
        const sulco_atual_mm = sulcoRaw === '' ? null : parseFloat(sulcoRaw);
        const sulco_minimo_mm = parseFloat(document.getElementById('pneuCadSulcoMin').value) || 3.0;
        const observacoes = (document.getElementById('pneuCadObs').value || '').trim();

        const btn = document.getElementById('btnSavePneuCad');
        if (btn) btn.disabled = true;
        try {
            if (pState.editingPneuId) {
                const { error } = await sb.from('pneus').update({
                    marca, modelo, medida, dot_fogo, valor_compra, data_compra,
                    numero_nota, fornecedor_nome, km_acumulado, meta_km,
                    sulco_atual_mm, sulco_minimo_mm, observacoes
                }).eq('id', pState.editingPneuId);
                if (error) throw error;
                await sb.from('pneus_movimentacoes').insert([{
                    pneu_id: pState.editingPneuId,
                    tipo_evento: 'EDICAO',
                    data_evento: todayLocalIso(),
                    sulco_mm: sulco_atual_mm,
                    observacao: 'Dados cadastrais atualizados manualmente.',
                    usuario_email: getUserEmail()
                }]);
                notify('Pneu atualizado com sucesso!');
            } else {
                const qty = Math.min(50, Math.max(1, parseInt(document.getElementById('pneuCadQty').value, 10) || 1));
                const status = document.getElementById('pneuCadStatus').value === 'EM_ESTOQUE_USADO'
                    ? 'EM_ESTOQUE_USADO'
                    : 'EM_ESTOQUE_NOVO';
                const rows = Array.from({ length: qty }, () => ({
                    codigo: '',
                    marca, modelo, medida, dot_fogo, status,
                    valor_compra, custo_consertos: 0, km_acumulado, km_instalacao: 0,
                    meta_km, sulco_atual_mm, sulco_minimo_mm,
                    data_compra, numero_nota, fornecedor_nome, observacoes,
                    estoque_baixado: false
                }));
                const { data: inserted, error } = await sb.from('pneus').insert(rows).select('id, codigo');
                if (error) throw error;
                if (inserted && inserted.length > 0) {
                    await sb.from('pneus_movimentacoes').insert(inserted.map(item => ({
                        pneu_id: item.id,
                        tipo_evento: 'CADASTRO_MANUAL',
                        data_evento: data_compra,
                        sulco_mm: sulco_atual_mm,
                        custo_evento: valor_compra,
                        fornecedor_nome,
                        observacao: `Cadastro manual (${marca}${medida ? ' ' + medida : ''})${numero_nota ? ' · NF #' + numero_nota : ''}`,
                        usuario_email: getUserEmail()
                    })));
                    if (window.registrarLog) {
                        window.registrarLog('manutencao', 'INCLUSÃO', `Cadastrou ${inserted.length} pneu(s): ${inserted.map(x => x.codigo).join(', ')}`);
                    }
                    notify(`${inserted.length} pneu(s) cadastrado(s): ${inserted.map(x => x.codigo).join(', ')}`);
                }
            }
            window.closePneuCadastroModal();
            await window.renderPneusView();
        } catch (err) {
            console.error('[Pneus] Erro ao salvar:', err);
            notify('Erro ao salvar pneu: ' + (err.message || err), 'error');
        } finally {
            if (btn) btn.disabled = false;
        }
    };

    // ==================== MODAL: MONTAR PNEU ====================
    window.openPneuMontarModal = function (pneuId = null, preVehicleId = null, prePosCode = null) {
        if (!hasPerm('edit') && !hasPerm('add')) {
            notify('Sem permissão para montar pneus.', 'error');
            return;
        }
        const modal = document.getElementById('pneuMontarModal');
        if (!modal) return;

        const available = pState.pneus.filter(p => p.status === 'EM_ESTOQUE_NOVO' || p.status === 'EM_ESTOQUE_USADO');
        const pneuSel = document.getElementById('pneuMontarSelectPneu');
        if (pneuSel) {
            pneuSel.innerHTML = available.length === 0
                ? '<option value="">Nenhum pneu disponível em estoque</option>'
                : available.map(p => {
                    const tag = p.status === 'EM_ESTOQUE_NOVO' ? 'NOVO' : `USADO (${Math.round(Number(p.km_acumulado) || 0).toLocaleString('pt-BR')} km)`;
                    return `<option value="${esc(p.id)}" ${p.id === pneuId ? 'selected' : ''}>${esc(p.codigo)} · ${esc(p.marca)} ${esc(p.medida || '')} [${tag}]</option>`;
                }).join('');
        }

        const vehSel = document.getElementById('pneuMontarSelectVehicle');
        const vehList = [...getVehiclesList()].sort((a, b) => (a.placa || '').localeCompare(b.placa || ''));
        const chosenVehId = preVehicleId || pState.selectedVehicleId || (vehList[0]?.id || '');
        if (vehSel) {
            vehSel.innerHTML = vehList.map(v =>
                `<option value="${esc(v.id)}" ${v.id === chosenVehId ? 'selected' : ''}>${esc(v.placa)} · ${esc(v.modelo || '')}</option>`
            ).join('');
        }

        document.getElementById('pneuMontarData').value = todayLocalIso();
        document.getElementById('pneuMontarObs').value = '';
        document.getElementById('pneuMontarRegistrarMaint').checked = true;
        window.refreshPneuMontarContext(prePosCode);
        modal.style.display = 'flex';
        if (window.lucide) lucide.createIcons();
    };

    window.refreshPneuMontarContext = function (prePosCode = null) {
        const vehId = document.getElementById('pneuMontarSelectVehicle')?.value;
        const pneuId = document.getElementById('pneuMontarSelectPneu')?.value;
        const { vehicleMap, vehicleKmMap } = getVehicleMaps();
        const veh = vehicleMap[vehId];
        const pneu = pState.pneus.find(p => p.id === pneuId);

        const posSel = document.getElementById('pneuMontarPosicao');
        if (posSel && veh) {
            const mountedHere = pState.pneus.filter(p => p.status === 'EM_USO' && p.veiculo_id === veh.id);
            const isDual = !!veh.rodado_duplo || mountedHere.some(p => ['TEE', 'TEI', 'TDI', 'TDE'].includes(p.posicao));
            const positions = getPositionsForVehicle(isDual);
            const cur = prePosCode || posSel.value;
            posSel.innerHTML = positions.map(pos => {
                const occ = mountedHere.find(x => x.posicao === pos.code);
                const occTxt = occ ? ` (OCUPADO: ${occ.codigo})` : ' (livre)';
                return `<option value="${esc(pos.code)}" ${cur === pos.code ? 'selected' : ''}>${esc(pos.code)} — ${esc(pos.label)}${occTxt}</option>`;
            }).join('');
        }

        const kmEl = document.getElementById('pneuMontarKm');
        if (kmEl && veh) kmEl.value = Math.round(vehicleKmMap[veh.id] || 0);

        const sulcoEl = document.getElementById('pneuMontarSulco');
        if (sulcoEl) sulcoEl.value = (pneu?.sulco_atual_mm !== null && pneu?.sulco_atual_mm !== undefined) ? pneu.sulco_atual_mm : '';

        const stockAlert = document.getElementById('pneuMontarEstoqueNotice');
        if (stockAlert) {
            const willBaixar = pneu && pneu.status === 'EM_ESTOQUE_NOVO' && pneu.estoque_item_id && !pneu.estoque_baixado;
            stockAlert.style.display = willBaixar ? 'block' : 'none';
        }
    };

    window.closePneuMontarModal = function () {
        const modal = document.getElementById('pneuMontarModal');
        if (modal) modal.style.display = 'none';
    };

    window.confirmPneuMontar = async function () {
        const sb = getSb();
        if (!sb) return;
        const pneuId = document.getElementById('pneuMontarSelectPneu')?.value;
        const vehicleId = document.getElementById('pneuMontarSelectVehicle')?.value;
        const posCode = document.getElementById('pneuMontarPosicao')?.value;
        const dataEvt = document.getElementById('pneuMontarData')?.value || todayLocalIso();
        const km = parseFloat(document.getElementById('pneuMontarKm')?.value) || 0;
        const sulcoRaw = (document.getElementById('pneuMontarSulco')?.value || '').trim();
        const sulco_mm = sulcoRaw === '' ? null : parseFloat(sulcoRaw);
        const obs = (document.getElementById('pneuMontarObs')?.value || '').trim();
        const registrarMaint = !!document.getElementById('pneuMontarRegistrarMaint')?.checked;

        if (!pneuId || !vehicleId || !posCode) {
            notify('Selecione pneu, veículo e posição.', 'error');
            return;
        }
        const pneu = pState.pneus.find(p => p.id === pneuId);
        const veh = getMState().vehicles.find(v => v.id === vehicleId);
        if (!pneu || !veh) return;

        // Valida posição ocupada
        const occupant = pState.pneus.find(p => p.status === 'EM_USO' && p.veiculo_id === vehicleId && p.posicao === posCode && p.id !== pneuId);
        if (occupant) {
            notify(`Posição ${posCode} já ocupada pelo pneu ${occupant.codigo}. Retire-o ou faça rodízio primeiro.`, 'error');
            return;
        }

        const posMeta = getPositionMeta(posCode);
        const btn = document.getElementById('btnConfirmPneuMontar');
        if (btn) btn.disabled = true;

        try {
            let manutencaoId = null;
            if (registrarMaint) {
                try {
                    const { data: newM } = await sb.from('manutencoes').insert([{
                        veiculo_id: vehicleId,
                        data: dataEvt,
                        km_atual: km,
                        status: 'CONCLUIDA',
                        empresa_id: window.currentEmpresaId || null
                    }]).select('id').single();
                    if (newM?.id) {
                        manutencaoId = newM.id;
                        const acaoTroca = (getMState().acoes || []).find(a => norm(a.descricao) === 'troca');
                        await sb.from('manutencao_itens').insert([{
                            manutencao_id: manutencaoId,
                            descricao: `MONTAGEM PNEU ${pneu.codigo} (${pneu.marca}${pneu.medida ? ' ' + pneu.medida : ''}) - ${posMeta.label}`,
                            acao_id: acaoTroca?.id || null,
                            valor_pecas: pneu.status === 'EM_ESTOQUE_NOVO' ? (Number(pneu.valor_compra) || 0) : 0,
                            valor_servicos: 0,
                            controle_proxima_troca: 'NENHUMA'
                        }]);
                    }
                } catch (mErr) {
                    console.warn('[Pneus] Aviso ao criar registro em manutenção:', mErr);
                }
            }

            // Baixa automática de 1 un. no Estoque apenas na primeira montagem de pneu novo vinculado
            let estoqueBaixado = !!pneu.estoque_baixado;
            if (pneu.status === 'EM_ESTOQUE_NOVO' && pneu.estoque_item_id && !pneu.estoque_baixado) {
                try {
                    const { data: prod } = await sb.from('estoque').select('estoque_atual, valor_custo').eq('id', pneu.estoque_item_id).single();
                    if (prod) {
                        const newStock = Math.max(0, (parseFloat(prod.estoque_atual) || 0) - 1);
                        await sb.from('estoque').update({ estoque_atual: newStock }).eq('id', pneu.estoque_item_id);
                        await sb.from('estoque_movimentacoes').insert([{
                            item_id: pneu.estoque_item_id,
                            tipo: 'SAIDA',
                            quantidade: 1,
                            data: new Date().toISOString(),
                            motivo: `MONTAGEM PNEU ${pneu.codigo} — ${veh.placa} (${posMeta.code})`,
                            responsavel: getUserEmail().toUpperCase(),
                            valor_unitario: Number(pneu.valor_compra) || Number(prod.valor_custo) || 0,
                            lucro: 0,
                            empresa_id: window.currentEmpresaId || null
                        }]);
                        estoqueBaixado = true;
                    }
                } catch (stErr) {
                    console.warn('[Pneus] Aviso ao dar baixa automática no estoque:', stErr);
                }
            }

            const { error } = await sb.from('pneus').update({
                status: 'EM_USO',
                veiculo_id: vehicleId,
                eixo: posMeta.eixo,
                lado: posMeta.lado,
                posicao: posMeta.code,
                km_instalacao: km,
                sulco_atual_mm: sulco_mm !== null ? sulco_mm : pneu.sulco_atual_mm,
                estoque_baixado: estoqueBaixado
            }).eq('id', pneuId);
            if (error) throw error;

            await sb.from('pneus_movimentacoes').insert([{
                pneu_id: pneuId,
                tipo_evento: 'MONTAGEM',
                data_evento: dataEvt,
                veiculo_id: vehicleId,
                veiculo_placa: veh.placa,
                eixo: posMeta.eixo,
                lado: posMeta.lado,
                posicao: posMeta.code,
                km_veiculo: km,
                km_rodado_ciclo: 0,
                sulco_mm,
                manutencao_id: manutencaoId,
                observacao: obs || `Montado em ${veh.placa} na posição ${posMeta.label}`,
                usuario_email: getUserEmail()
            }]);

            if (window.registrarLog) {
                window.registrarLog('manutencao', 'ALTERAÇÃO', `Montou pneu ${pneu.codigo} em ${veh.placa} (${posMeta.code}) com ${km} km`);
            }
            pState.selectedVehicleId = vehicleId;
            window.closePneuMontarModal();
            notify(`Pneu ${pneu.codigo} montado em ${veh.placa} (${posMeta.code})!`);
            await window.renderPneusView();
        } catch (err) {
            console.error('[Pneus] Erro ao montar:', err);
            notify('Erro ao montar pneu: ' + (err.message || err), 'error');
        } finally {
            if (btn) btn.disabled = false;
        }
    };

    // ==================== MODAL: RETIRAR PNEU ====================
    window.openPneuRetirarModal = function (pneuId) {
        if (!hasPerm('edit')) {
            notify('Sem permissão para retirar pneus.', 'error');
            return;
        }
        const pneu = pState.pneus.find(p => p.id === pneuId);
        if (!pneu || pneu.status !== 'EM_USO') return;
        pState.activePneuId = pneuId;
        const { vehicleMap, vehicleKmMap } = getVehicleMaps();
        const veh = vehicleMap[pneu.veiculo_id];
        const kmAtual = Math.max(Number(pneu.km_instalacao) || 0, Number(vehicleKmMap[pneu.veiculo_id]) || 0);

        document.getElementById('pneuRetirarHeader').innerHTML =
            `<strong>${esc(pneu.codigo)}</strong> · ${esc(veh?.placa || '-')} · ${esc(getPositionMeta(pneu.posicao).label)} · Montado em <strong>${fmtKm(pneu.km_instalacao)}</strong>`;
        document.getElementById('pneuRetirarData').value = todayLocalIso();
        document.getElementById('pneuRetirarKm').value = Math.round(kmAtual);
        document.getElementById('pneuRetirarSulco').value = (pneu.sulco_atual_mm !== null && pneu.sulco_atual_mm !== undefined) ? pneu.sulco_atual_mm : '';
        document.getElementById('pneuRetirarDestino').value = 'EM_ESTOQUE_USADO';
        document.getElementById('pneuRetirarCustoConserto').value = '';
        document.getElementById('pneuRetirarOficina').value = '';
        document.getElementById('pneuRetirarMotivoDescarte').value = '';
        document.getElementById('pneuRetirarObs').value = '';
        window.updatePneuRetirarPreview();
        window.togglePneuRetirarDestinoFields();

        document.getElementById('pneuRetirarModal').style.display = 'flex';
        if (window.lucide) lucide.createIcons();
    };

    window.updatePneuRetirarPreview = function () {
        const pneu = pState.pneus.find(p => p.id === pState.activePneuId);
        const el = document.getElementById('pneuRetirarKmPreview');
        if (!pneu || !el) return;
        const kmSaida = parseFloat(document.getElementById('pneuRetirarKm')?.value) || 0;
        const kmInst = Number(pneu.km_instalacao) || 0;
        const ciclo = Math.max(0, kmSaida - kmInst);
        const novoTotal = (Number(pneu.km_acumulado) || 0) + ciclo;
        el.innerHTML = `KM rodado neste veículo: <strong>${fmtKm(ciclo)}</strong> · Novo KM acumulado do pneu: <strong>${fmtKm(novoTotal)}</strong>`;
    };

    window.togglePneuRetirarDestinoFields = function () {
        const dest = document.getElementById('pneuRetirarDestino')?.value;
        const consBox = document.getElementById('pneuRetirarConsertoBox');
        const descBox = document.getElementById('pneuRetirarDescarteBox');
        if (consBox) consBox.style.display = dest === 'EM_CONSERTO' ? 'grid' : 'none';
        if (descBox) descBox.style.display = dest === 'DESCARTADO' ? 'block' : 'none';
    };

    window.closePneuRetirarModal = function () {
        const modal = document.getElementById('pneuRetirarModal');
        if (modal) modal.style.display = 'none';
        pState.activePneuId = null;
    };

    window.confirmPneuRetirar = async function () {
        const sb = getSb();
        const pneu = pState.pneus.find(p => p.id === pState.activePneuId);
        if (!sb || !pneu) return;
        const { vehicleMap } = getVehicleMaps();
        const veh = vehicleMap[pneu.veiculo_id];
        const dataEvt = document.getElementById('pneuRetirarData')?.value || todayLocalIso();
        const kmSaida = parseFloat(document.getElementById('pneuRetirarKm')?.value) || 0;
        const kmInst = Number(pneu.km_instalacao) || 0;
        if (kmSaida < kmInst) {
            notify(`O KM de retirada (${kmSaida}) não pode ser menor que o KM de montagem (${kmInst}).`, 'error');
            return;
        }
        const destino = document.getElementById('pneuRetirarDestino')?.value || 'EM_ESTOQUE_USADO';
        const sulcoRaw = (document.getElementById('pneuRetirarSulco')?.value || '').trim();
        const sulco_mm = sulcoRaw === '' ? null : parseFloat(sulcoRaw);
        const custoConserto = destino === 'EM_CONSERTO' ? (parseFloat(document.getElementById('pneuRetirarCustoConserto')?.value) || 0) : 0;
        const oficina = (document.getElementById('pneuRetirarOficina')?.value || '').trim();
        const motivoDescarte = (document.getElementById('pneuRetirarMotivoDescarte')?.value || '').trim();
        const obs = (document.getElementById('pneuRetirarObs')?.value || '').trim();

        const kmCiclo = Math.max(0, kmSaida - kmInst);
        const novoKmAcumulado = (Number(pneu.km_acumulado) || 0) + kmCiclo;
        const novoCustoConsertos = (Number(pneu.custo_consertos) || 0) + custoConserto;

        const btn = document.getElementById('btnConfirmPneuRetirar');
        if (btn) btn.disabled = true;
        try {
            const updatePayload = {
                status: destino,
                veiculo_id: null,
                eixo: null,
                lado: null,
                posicao: null,
                km_instalacao: 0,
                km_acumulado: novoKmAcumulado,
                custo_consertos: novoCustoConsertos,
                sulco_atual_mm: sulco_mm !== null ? sulco_mm : pneu.sulco_atual_mm
            };
            if (destino === 'DESCARTADO') {
                updatePayload.motivo_descarte = motivoDescarte || obs || 'Descarte na retirada';
                updatePayload.data_descarte = dataEvt;
            }
            const { error } = await sb.from('pneus').update(updatePayload).eq('id', pneu.id);
            if (error) throw error;

            const tipoEvento = destino === 'EM_CONSERTO'
                ? 'ENVIO_CONSERTO'
                : (destino === 'DESCARTADO' ? 'DESCARTE' : 'RETIRADA_ESTOQUE');

            await sb.from('pneus_movimentacoes').insert([{
                pneu_id: pneu.id,
                tipo_evento: tipoEvento,
                data_evento: dataEvt,
                veiculo_id: pneu.veiculo_id,
                veiculo_placa: veh?.placa || '',
                eixo: pneu.eixo,
                lado: pneu.lado,
                posicao: pneu.posicao,
                km_veiculo: kmSaida,
                km_rodado_ciclo: kmCiclo,
                sulco_mm,
                custo_evento: custoConserto,
                fornecedor_nome: oficina,
                observacao: obs || (destino === 'DESCARTADO' ? motivoDescarte : `Retirado de ${veh?.placa || '-'} (${pneu.posicao || '-'}) após ${Math.round(kmCiclo).toLocaleString('pt-BR')} km`),
                usuario_email: getUserEmail()
            }]);

            if (window.registrarLog) {
                window.registrarLog('manutencao', 'ALTERAÇÃO', `Retirou pneu ${pneu.codigo} de ${veh?.placa || '-'} (${kmCiclo} km no ciclo) -> ${destino}`);
            }
            window.closePneuRetirarModal();
            notify(`Pneu ${pneu.codigo} retirado (${fmtKm(kmCiclo)} registrados)!`);
            await window.renderPneusView();
        } catch (err) {
            console.error('[Pneus] Erro ao retirar:', err);
            notify('Erro ao retirar pneu: ' + (err.message || err), 'error');
        } finally {
            if (btn) btn.disabled = false;
        }
    };

    // ==================== MODAL ÚNICO: TROCAR PNEU NA POSIÇÃO ====================
    window.openPneuTrocarModal = function (oldPneuId, newPneuId, vehicleId, posCode) {
        if (!hasPerm('edit')) {
            notify('Sem permissão para trocar pneus.', 'error');
            return;
        }
        const oldPneu = pState.pneus.find(p => p.id === oldPneuId);
        const newPneu = pState.pneus.find(p => p.id === newPneuId);
        const { vehicleMap, vehicleKmMap } = getVehicleMaps();
        const veh = vehicleMap[vehicleId];
        if (!oldPneu || !newPneu || !veh) return;

        pState.activeSwapCtx = { oldPneuId, newPneuId, vehicleId, posCode };
        const kmAtual = Math.max(Number(oldPneu.km_instalacao) || 0, Number(vehicleKmMap[vehicleId]) || 0);
        const posMeta = getPositionMeta(posCode);

        const hdr = document.getElementById('pneuTrocarHeader');
        if (hdr) {
            hdr.innerHTML = `
                <div style="font-weight:800; color:var(--text-main); margin-bottom:0.25rem;">${esc(veh.placa)} · ${esc(posMeta.label)} (${esc(posMeta.code)})</div>
                <div style="display:flex; align-items:center; gap:0.5rem; flex-wrap:wrap; font-size:0.78rem;">
                    <span style="color:#dc2626; font-weight:800;">Sai: ${esc(oldPneu.codigo)} (${esc(oldPneu.marca || '—')})</span>
                    <span>→</span>
                    <span style="color:#059669; font-weight:800;">Entra: ${esc(newPneu.codigo)} (${esc(newPneu.marca || '—')})</span>
                </div>
            `;
        }
        document.getElementById('pneuTrocarData').value = todayLocalIso();
        document.getElementById('pneuTrocarKm').value = Math.round(kmAtual);
        document.getElementById('pneuTrocarSulcoOld').value = (oldPneu.sulco_atual_mm !== null && oldPneu.sulco_atual_mm !== undefined) ? oldPneu.sulco_atual_mm : '';
        document.getElementById('pneuTrocarSulcoNew').value = (newPneu.sulco_atual_mm !== null && newPneu.sulco_atual_mm !== undefined) ? newPneu.sulco_atual_mm : '';
        document.getElementById('pneuTrocarDestinoOld').value = 'EM_ESTOQUE_USADO';
        document.getElementById('pneuTrocarCustoConserto').value = '';
        document.getElementById('pneuTrocarOficina').value = '';
        document.getElementById('pneuTrocarMotivoDescarte').value = '';
        document.getElementById('pneuTrocarObs').value = '';
        window.updatePneuTrocarPreview();
        window.togglePneuTrocarDestinoFields();

        document.getElementById('pneuTrocarModal').style.display = 'flex';
        if (window.lucide) lucide.createIcons();
    };

    window.updatePneuTrocarPreview = function () {
        const ctx = pState.activeSwapCtx;
        const el = document.getElementById('pneuTrocarKmPreview');
        if (!ctx || !el) return;
        const oldPneu = pState.pneus.find(p => p.id === ctx.oldPneuId);
        if (!oldPneu) return;
        const kmTroca = parseFloat(document.getElementById('pneuTrocarKm')?.value) || 0;
        const ciclo = Math.max(0, kmTroca - (Number(oldPneu.km_instalacao) || 0));
        const novoAcum = (Number(oldPneu.km_acumulado) || 0) + ciclo;
        el.innerHTML = `<strong>${esc(oldPneu.codigo)}</strong> rodou <strong>${fmtKm(ciclo)}</strong> neste veículo · Novo KM acumulado: <strong>${fmtKm(novoAcum)}</strong>`;
    };

    window.togglePneuTrocarDestinoFields = function () {
        const dest = document.getElementById('pneuTrocarDestinoOld')?.value;
        const consBox = document.getElementById('pneuTrocarConsertoBox');
        const descBox = document.getElementById('pneuTrocarDescarteBox');
        if (consBox) consBox.style.display = dest === 'EM_CONSERTO' ? 'grid' : 'none';
        if (descBox) descBox.style.display = dest === 'DESCARTADO' ? 'block' : 'none';
    };

    window.closePneuTrocarModal = function () {
        const modal = document.getElementById('pneuTrocarModal');
        if (modal) modal.style.display = 'none';
        pState.activeSwapCtx = null;
    };

    window.confirmPneuTrocar = async function () {
        const sb = getSb();
        const ctx = pState.activeSwapCtx;
        if (!sb || !ctx) return;
        const oldPneu = pState.pneus.find(p => p.id === ctx.oldPneuId);
        const newPneu = pState.pneus.find(p => p.id === ctx.newPneuId);
        const veh = getMState().vehicles.find(v => v.id === ctx.vehicleId);
        if (!oldPneu || !newPneu || !veh) return;

        const dataEvt = document.getElementById('pneuTrocarData')?.value || todayLocalIso();
        const kmTroca = parseFloat(document.getElementById('pneuTrocarKm')?.value) || 0;
        const kmInstOld = Number(oldPneu.km_instalacao) || 0;
        if (kmTroca < kmInstOld) {
            notify(`O KM da troca (${kmTroca}) não pode ser menor que o KM de montagem de ${oldPneu.codigo} (${kmInstOld}).`, 'error');
            return;
        }

        const sulcoOldRaw = (document.getElementById('pneuTrocarSulcoOld')?.value || '').trim();
        const sulcoOld = sulcoOldRaw === '' ? null : parseFloat(sulcoOldRaw);
        const sulcoNewRaw = (document.getElementById('pneuTrocarSulcoNew')?.value || '').trim();
        const sulcoNew = sulcoNewRaw === '' ? null : parseFloat(sulcoNewRaw);
        const destinoOld = document.getElementById('pneuTrocarDestinoOld')?.value || 'EM_ESTOQUE_USADO';
        const custoConserto = destinoOld === 'EM_CONSERTO' ? (parseFloat(document.getElementById('pneuTrocarCustoConserto')?.value) || 0) : 0;
        const oficina = (document.getElementById('pneuTrocarOficina')?.value || '').trim();
        const motivoDescarte = (document.getElementById('pneuTrocarMotivoDescarte')?.value || '').trim();
        const obs = (document.getElementById('pneuTrocarObs')?.value || '').trim();
        const posMeta = getPositionMeta(ctx.posCode);

        const kmCicloOld = Math.max(0, kmTroca - kmInstOld);
        const oldBackup = {
            status: oldPneu.status,
            veiculo_id: oldPneu.veiculo_id,
            eixo: oldPneu.eixo,
            lado: oldPneu.lado,
            posicao: oldPneu.posicao,
            km_instalacao: oldPneu.km_instalacao,
            km_acumulado: oldPneu.km_acumulado,
            custo_consertos: oldPneu.custo_consertos,
            sulco_atual_mm: oldPneu.sulco_atual_mm
        };

        const btn = document.getElementById('btnConfirmPneuTrocar');
        if (btn) btn.disabled = true;

        try {
            // 1. Retira o pneu antigo
            const oldUpdate = {
                status: destinoOld,
                veiculo_id: null,
                eixo: null,
                lado: null,
                posicao: null,
                km_instalacao: 0,
                km_acumulado: (Number(oldPneu.km_acumulado) || 0) + kmCicloOld,
                custo_consertos: (Number(oldPneu.custo_consertos) || 0) + custoConserto,
                sulco_atual_mm: sulcoOld !== null ? sulcoOld : oldPneu.sulco_atual_mm
            };
            if (destinoOld === 'DESCARTADO') {
                oldUpdate.motivo_descarte = motivoDescarte || obs || 'Descarte na troca';
                oldUpdate.data_descarte = dataEvt;
            }
            const { error: oldErr } = await sb.from('pneus').update(oldUpdate).eq('id', oldPneu.id);
            if (oldErr) throw oldErr;

            // 2. Baixa automática de 1 un. no Estoque se for pneu novo ainda não baixado
            let estoqueBaixado = !!newPneu.estoque_baixado;
            if (newPneu.status === 'EM_ESTOQUE_NOVO' && newPneu.estoque_item_id && !newPneu.estoque_baixado) {
                try {
                    const { data: prod } = await sb.from('estoque').select('estoque_atual, valor_custo').eq('id', newPneu.estoque_item_id).single();
                    if (prod) {
                        const newStock = Math.max(0, (parseFloat(prod.estoque_atual) || 0) - 1);
                        await sb.from('estoque').update({ estoque_atual: newStock }).eq('id', newPneu.estoque_item_id);
                        await sb.from('estoque_movimentacoes').insert([{
                            item_id: newPneu.estoque_item_id,
                            tipo: 'SAIDA',
                            quantidade: 1,
                            data: new Date().toISOString(),
                            motivo: `TROCA PNEU ${newPneu.codigo} (SAIU ${oldPneu.codigo}) — ${veh.placa} (${posMeta.code})`,
                            responsavel: getUserEmail().toUpperCase(),
                            valor_unitario: Number(newPneu.valor_compra) || Number(prod.valor_custo) || 0,
                            lucro: 0,
                            empresa_id: window.currentEmpresaId || null
                        }]);
                        estoqueBaixado = true;
                    }
                } catch (stErr) {
                    console.warn('[Pneus] Aviso ao dar baixa automática no estoque na troca:', stErr);
                }
            }

            // 3. Monta o novo pneu na mesma posição
            const { error: newErr } = await sb.from('pneus').update({
                status: 'EM_USO',
                veiculo_id: veh.id,
                eixo: posMeta.eixo,
                lado: posMeta.lado,
                posicao: posMeta.code,
                km_instalacao: kmTroca,
                sulco_atual_mm: sulcoNew !== null ? sulcoNew : newPneu.sulco_atual_mm,
                estoque_baixado: estoqueBaixado
            }).eq('id', newPneu.id);
            if (newErr) {
                // Tenta reverter o pneu antigo em caso de falha na montagem do novo
                await sb.from('pneus').update(oldBackup).eq('id', oldPneu.id);
                throw newErr;
            }

            // 4. Registra as duas movimentações
            const tipoEvtOld = destinoOld === 'EM_CONSERTO' ? 'ENVIO_CONSERTO' : (destinoOld === 'DESCARTADO' ? 'DESCARTE' : 'RETIRADA_ESTOQUE');
            await sb.from('pneus_movimentacoes').insert([
                {
                    pneu_id: oldPneu.id,
                    tipo_evento: tipoEvtOld,
                    data_evento: dataEvt,
                    veiculo_id: veh.id,
                    veiculo_placa: veh.placa,
                    eixo: posMeta.eixo,
                    lado: posMeta.lado,
                    posicao: posMeta.code,
                    km_veiculo: kmTroca,
                    km_rodado_ciclo: kmCicloOld,
                    sulco_mm: sulcoOld,
                    custo_evento: custoConserto,
                    fornecedor_nome: oficina,
                    observacao: obs || `Substituído por ${newPneu.codigo} em ${veh.placa} (${posMeta.code})`,
                    usuario_email: getUserEmail()
                },
                {
                    pneu_id: newPneu.id,
                    tipo_evento: 'MONTAGEM',
                    data_evento: dataEvt,
                    veiculo_id: veh.id,
                    veiculo_placa: veh.placa,
                    eixo: posMeta.eixo,
                    lado: posMeta.lado,
                    posicao: posMeta.code,
                    km_veiculo: kmTroca,
                    km_rodado_ciclo: 0,
                    sulco_mm: sulcoNew,
                    observacao: obs || `Montado em ${veh.placa} (${posMeta.code}) no lugar de ${oldPneu.codigo}`,
                    usuario_email: getUserEmail()
                }
            ]);

            if (window.registrarLog) {
                window.registrarLog('manutencao', 'ALTERAÇÃO', `Trocou pneu ${oldPneu.codigo} por ${newPneu.codigo} em ${veh.placa} (${posMeta.code}) com ${kmTroca} km`);
            }
            pState.selectedVehicleId = veh.id;
            window.closePneuTrocarModal();
            notify(`Troca concluída: ${oldPneu.codigo} retirado e ${newPneu.codigo} montado em ${posMeta.code}!`);
            await window.renderPneusView();
        } catch (err) {
            console.error('[Pneus] Erro ao trocar pneu:', err);
            notify('Erro ao trocar pneu: ' + (err.message || err), 'error');
        } finally {
            if (btn) btn.disabled = false;
        }
    };

    // ==================== MODAL: RODÍZIO ====================
    window.openPneuRodizioModal = function (preDraftOverride = null) {
        if (!hasPerm('edit')) {
            notify('Sem permissão para realizar rodízio.', 'error');
            return;
        }
        const vehId = pState.selectedVehicleId;
        const { vehicleMap, vehicleKmMap } = getVehicleMaps();
        const veh = vehicleMap[vehId];
        if (!veh) return;
        const mounted = pState.pneus.filter(p => p.status === 'EM_USO' && p.veiculo_id === vehId);
        if (mounted.length < (preDraftOverride ? 1 : 2)) {
            notify('É necessário ter pelo menos 2 pneus montados no veículo para fazer rodízio.', 'error');
            return;
        }
        pState.activeVehicleForRodizio = vehId;
        pState.rodizioDraft = {};
        mounted.forEach(p => { pState.rodizioDraft[p.id] = p.posicao; });
        if (preDraftOverride && typeof preDraftOverride === 'object') {
            Object.entries(preDraftOverride).forEach(([pid, pos]) => {
                if (pos) pState.rodizioDraft[pid] = pos;
            });
        }

        document.getElementById('pneuRodizioVehicleHeader').textContent = `${veh.placa} · ${veh.modelo || ''}`;
        document.getElementById('pneuRodizioData').value = todayLocalIso();
        document.getElementById('pneuRodizioKm').value = Math.round(vehicleKmMap[vehId] || 0);
        document.getElementById('pneuRodizioObs').value = '';
        renderRodizioRows();
        document.getElementById('pneuRodizioModal').style.display = 'flex';
        if (window.lucide) lucide.createIcons();
    };

    function renderRodizioRows() {
        const container = document.getElementById('pneuRodizioRows');
        const veh = getMState().vehicles.find(v => v.id === pState.activeVehicleForRodizio);
        if (!container || !veh) return;
        const mounted = pState.pneus.filter(p => p.status === 'EM_USO' && p.veiculo_id === veh.id);
        const isDual = !!veh.rodado_duplo || mounted.some(p => ['TEE', 'TEI', 'TDI', 'TDE'].includes(p.posicao));
        const positions = getPositionsForVehicle(isDual);

        container.innerHTML = mounted.map(p => {
            const newPos = pState.rodizioDraft[p.id] || p.posicao;
            return `
                <div class="pneu-rodizio-row">
                    <div>
                        <strong style="color:var(--primary);">${esc(p.codigo)}</strong>
                        <span style="font-size:0.75rem; color:var(--text-muted); margin-left:0.4rem;">${esc(p.marca)} · Atual: <strong>${esc(p.posicao)}</strong></span>
                    </div>
                    <select class="form-input" style="max-width:210px; height:36px;" onchange="setPneuRodizioDraft('${esc(p.id)}', this.value)">
                        ${positions.map(pos => `<option value="${esc(pos.code)}" ${pos.code === newPos ? 'selected' : ''}>${esc(pos.code)} — ${esc(pos.shortLabel)}</option>`).join('')}
                    </select>
                </div>
            `;
        }).join('');
    }

    window.setPneuRodizioDraft = function (pneuId, newPos) {
        pState.rodizioDraft[pneuId] = newPos;
    };

    window.applyPneuRodizioPreset = function (preset) {
        const mounted = pState.pneus.filter(p => p.status === 'EM_USO' && p.veiculo_id === pState.activeVehicleForRodizio);
        const map = preset === 'x'
            ? { DE: 'TD', DD: 'TE', TE: 'DD', TD: 'DE' }
            : { DE: 'TE', DD: 'TD', TE: 'DE', TD: 'DD' };
        mounted.forEach(p => {
            pState.rodizioDraft[p.id] = map[p.posicao] || p.posicao;
        });
        renderRodizioRows();
    };

    window.closePneuRodizioModal = function () {
        const modal = document.getElementById('pneuRodizioModal');
        if (modal) modal.style.display = 'none';
        pState.activeVehicleForRodizio = null;
    };

    window.confirmPneuRodizio = async function () {
        const sb = getSb();
        const vehId = pState.activeVehicleForRodizio;
        const veh = getMState().vehicles.find(v => v.id === vehId);
        if (!sb || !veh) return;

        const mounted = pState.pneus.filter(p => p.status === 'EM_USO' && p.veiculo_id === vehId);
        const targets = Object.values(pState.rodizioDraft);
        if (new Set(targets).size !== targets.length) {
            notify('Há posições duplicadas no rodízio. Cada pneu precisa ficar em uma posição única.', 'error');
            return;
        }
        const changed = mounted.filter(p => pState.rodizioDraft[p.id] && pState.rodizioDraft[p.id] !== p.posicao);
        if (changed.length === 0) {
            notify('Nenhuma posição foi alterada.', 'error');
            return;
        }
        const dataEvt = document.getElementById('pneuRodizioData')?.value || todayLocalIso();
        const km = parseFloat(document.getElementById('pneuRodizioKm')?.value) || 0;
        const obs = (document.getElementById('pneuRodizioObs')?.value || '').trim();

        const btn = document.getElementById('btnConfirmPneuRodizio');
        if (btn) btn.disabled = true;
        try {
            for (const p of changed) {
                const newCode = pState.rodizioDraft[p.id];
                const newMeta = getPositionMeta(newCode);
                const { error } = await sb.from('pneus').update({
                    eixo: newMeta.eixo,
                    lado: newMeta.lado,
                    posicao: newMeta.code
                }).eq('id', p.id);
                if (error) throw error;

                await sb.from('pneus_movimentacoes').insert([{
                    pneu_id: p.id,
                    tipo_evento: 'RODIZIO',
                    data_evento: dataEvt,
                    veiculo_id: vehId,
                    veiculo_placa: veh.placa,
                    eixo: newMeta.eixo,
                    lado: newMeta.lado,
                    posicao: newMeta.code,
                    posicao_anterior: p.posicao,
                    km_veiculo: km,
                    observacao: obs || `Rodízio em ${veh.placa}: ${p.posicao} → ${newMeta.code}`,
                    usuario_email: getUserEmail()
                }]);
            }
            if (window.registrarLog) {
                window.registrarLog('manutencao', 'ALTERAÇÃO', `Rodízio de ${changed.length} pneu(s) no veículo ${veh.placa} (${km} km)`);
            }
            window.closePneuRodizioModal();
            notify(`Rodízio concluído (${changed.length} pneu(s) movido(s))!`);
            await window.renderPneusView();
        } catch (err) {
            console.error('[Pneus] Erro no rodízio:', err);
            notify('Erro ao realizar rodízio: ' + (err.message || err), 'error');
        } finally {
            if (btn) btn.disabled = false;
        }
    };

    // ==================== MODAL: RETORNO DO CONSERTO ====================
    window.openPneuConsertoRetornoModal = function (pneuId) {
        if (!hasPerm('edit')) {
            notify('Sem permissão para atualizar pneus.', 'error');
            return;
        }
        const pneu = pState.pneus.find(p => p.id === pneuId);
        if (!pneu) return;
        pState.activePneuId = pneuId;
        document.getElementById('pneuConsertoHeader').textContent = `${pneu.codigo} · ${pneu.marca || ''} ${pneu.medida || ''}`;
        document.getElementById('pneuConsertoData').value = todayLocalIso();
        document.getElementById('pneuConsertoCustoAdd').value = '';
        document.getElementById('pneuConsertoOficina').value = '';
        document.getElementById('pneuConsertoDestino').value = 'EM_ESTOQUE_USADO';
        document.getElementById('pneuConsertoObs').value = '';
        document.getElementById('pneuConsertoRetornoModal').style.display = 'flex';
    };

    window.closePneuConsertoRetornoModal = function () {
        const modal = document.getElementById('pneuConsertoRetornoModal');
        if (modal) modal.style.display = 'none';
        pState.activePneuId = null;
    };

    window.confirmPneuConsertoRetorno = async function () {
        const sb = getSb();
        const pneu = pState.pneus.find(p => p.id === pState.activePneuId);
        if (!sb || !pneu) return;
        const dataEvt = document.getElementById('pneuConsertoData')?.value || todayLocalIso();
        const custoAdd = parseFloat(document.getElementById('pneuConsertoCustoAdd')?.value) || 0;
        const oficina = (document.getElementById('pneuConsertoOficina')?.value || '').trim();
        const destino = document.getElementById('pneuConsertoDestino')?.value || 'EM_ESTOQUE_USADO';
        const obs = (document.getElementById('pneuConsertoObs')?.value || '').trim();

        try {
            const payload = {
                status: destino,
                custo_consertos: (Number(pneu.custo_consertos) || 0) + custoAdd
            };
            if (destino === 'DESCARTADO') {
                payload.motivo_descarte = obs || 'Reprovado no conserto/borracharia';
                payload.data_descarte = dataEvt;
            }
            const { error } = await sb.from('pneus').update(payload).eq('id', pneu.id);
            if (error) throw error;

            await sb.from('pneus_movimentacoes').insert([{
                pneu_id: pneu.id,
                tipo_evento: destino === 'DESCARTADO' ? 'DESCARTE' : 'RETORNO_CONSERTO',
                data_evento: dataEvt,
                custo_evento: custoAdd,
                fornecedor_nome: oficina,
                observacao: obs || (destino === 'DESCARTADO' ? 'Descartado após análise de conserto' : 'Retornou do conserto para estoque usado'),
                usuario_email: getUserEmail()
            }]);
            window.closePneuConsertoRetornoModal();
            notify(`Status de ${pneu.codigo} atualizado!`);
            await window.renderPneusView();
        } catch (err) {
            notify('Erro ao registrar retorno: ' + (err.message || err), 'error');
        }
    };

    // ==================== MODAL: HISTÓRICO / TIMELINE ====================
    window.openPneuHistoricoModal = async function (pneuId) {
        const pneu = pState.pneus.find(p => p.id === pneuId);
        if (!pneu) return;
        const modal = document.getElementById('pneuHistoricoModal');
        const kpisEl = document.getElementById('pneuHistKpis');
        const listEl = document.getElementById('pneuHistTimeline');
        if (!modal || !kpisEl || !listEl) return;

        const { vehicleMap, vehicleKmMap } = getVehicleMaps();
        const m = computePneuMetrics(pneu, vehicleKmMap);
        const veh = pneu.veiculo_id ? vehicleMap[pneu.veiculo_id] : null;

        document.getElementById('pneuHistTitle').innerHTML = `${esc(pneu.codigo)} · ${esc(pneu.marca || '—')} ${esc(pneu.medida || '')} ${renderStatusBadge(pneu.status)}`;
        document.getElementById('pneuHistSubtitle').textContent =
            `${pneu.modelo || ''}${pneu.dot_fogo ? ` · DOT: ${pneu.dot_fogo}` : ''}${pneu.numero_nota ? ` · NF #${pneu.numero_nota}` : ''}${veh ? ` · Atual: ${veh.placa} (${pneu.posicao})` : ''}`;

        kpisEl.innerHTML = `
            <div class="pneu-hist-kpi"><span>Compra</span><strong>${fmtMoney(m.valorCompra)}</strong></div>
            <div class="pneu-hist-kpi"><span>Consertos</span><strong>${fmtMoney(m.custoConsertos)}</strong></div>
            <div class="pneu-hist-kpi"><span>Custo Total</span><strong>${fmtMoney(m.custoTotal)}</strong></div>
            <div class="pneu-hist-kpi"><span>KM Total</span><strong>${fmtKm(m.kmTotal)}</strong></div>
            <div class="pneu-hist-kpi"><span>R$ / km</span><strong>${m.custoPorKm !== null ? fmtMoney(m.custoPorKm) : '—'}</strong></div>
            <div class="pneu-hist-kpi"><span>R$ / 1.000 km</span><strong>${m.custoPor1000Km !== null ? fmtMoney(m.custoPor1000Km) : '—'}</strong></div>
        `;

        listEl.innerHTML = '<div style="text-align:center; padding:1.5rem; color:var(--text-muted);">Carregando histórico...</div>';
        modal.style.display = 'flex';
        if (window.lucide) lucide.createIcons();

        const sb = getSb();
        try {
            const { data, error } = await sb
                .from('pneus_movimentacoes')
                .select('*')
                .eq('pneu_id', pneuId)
                .order('created_at', { ascending: false });
            if (error) throw error;
            const events = data || [];
            if (events.length === 0) {
                listEl.innerHTML = '<div style="text-align:center; padding:1.5rem; color:var(--text-muted);">Nenhuma movimentação registrada.</div>';
                return;
            }
            listEl.innerHTML = events.map((ev, i) => {
                const em = EVENT_META[ev.tipo_evento] || { label: ev.tipo_evento, icon: 'activity', color: '#64748b' };
                const details = [];
                if (ev.veiculo_placa) details.push(`<span><strong>Veículo:</strong> ${esc(ev.veiculo_placa)}</span>`);
                if (ev.posicao_anterior && ev.posicao) details.push(`<span><strong>Posição:</strong> ${esc(ev.posicao_anterior)} → ${esc(ev.posicao)}</span>`);
                else if (ev.posicao) details.push(`<span><strong>Posição:</strong> ${esc(ev.posicao)}</span>`);
                if (ev.km_veiculo) details.push(`<span><strong>KM Veículo:</strong> ${fmtKm(ev.km_veiculo)}</span>`);
                if (Number(ev.km_rodado_ciclo) > 0) details.push(`<span><strong>KM Rodado:</strong> ${fmtKm(ev.km_rodado_ciclo)}</span>`);
                if (ev.sulco_mm !== null && ev.sulco_mm !== undefined) details.push(`<span><strong>Sulco:</strong> ${Number(ev.sulco_mm).toFixed(1)} mm</span>`);
                if (Number(ev.custo_evento) > 0) details.push(`<span><strong>Valor:</strong> ${fmtMoney(ev.custo_evento)}</span>`);
                if (ev.fornecedor_nome) details.push(`<span><strong>Fornecedor:</strong> ${esc(ev.fornecedor_nome)}</span>`);

                return `
                    <div class="v-timeline-card ${i === 0 ? 'is-latest' : ''}" style="margin-bottom:0.65rem;">
                        <div class="v-timeline-header">
                            <span class="v-timeline-badge" style="background:${em.color}18; color:${em.color}; border:1px solid ${em.color}44;">
                                <i data-lucide="${em.icon}" style="width:12px; height:12px;"></i> ${esc(em.label)}
                            </span>
                            <span class="v-timeline-date">${fmtDateBr(ev.data_evento)} · ${esc((ev.usuario_email || '').split('@')[0] || 'sistema')}</span>
                        </div>
                        ${ev.observacao ? `<div class="v-timeline-desc">${esc(ev.observacao)}</div>` : ''}
                        ${details.length > 0 ? `<div class="v-timeline-details-grid">${details.join('')}</div>` : ''}
                    </div>
                `;
            }).join('');
            if (window.lucide) lucide.createIcons();
        } catch (err) {
            listEl.innerHTML = `<div style="color:#dc2626; padding:1rem;">Erro ao carregar histórico: ${esc(err.message || err)}</div>`;
        }
    };

    window.closePneuHistoricoModal = function () {
        const modal = document.getElementById('pneuHistoricoModal');
        if (modal) modal.style.display = 'none';
    };

    // ==================== EXCLUIR ====================
    window.deletePneu = async function (pneuId) {
        if (!hasPerm('delete')) {
            notify('Você não tem permissão para excluir pneus.', 'error');
            return;
        }
        const p = pState.pneus.find(x => x.id === pneuId);
        if (!p) return;
        if (!confirm(`Excluir definitivamente o pneu ${p.codigo} e todo o seu histórico?`)) return;
        const sb = getSb();
        try {
            const { error } = await sb.from('pneus').delete().eq('id', pneuId);
            if (error) throw error;
            if (window.registrarLog) {
                window.registrarLog('manutencao', 'EXCLUSÃO', `Excluiu pneu ${p.codigo} (${p.marca} ${p.medida || ''})`);
            }
            notify(`Pneu ${p.codigo} excluído.`);
            await window.renderPneusView();
        } catch (err) {
            notify('Erro ao excluir pneu: ' + (err.message || err), 'error');
        }
    };

    // Expõe helpers puros para testes unitários
    window._pneusHelpers = {
        computePneuMetrics,
        getPositionsForVehicle,
        matchesPneuSearch
    };
})();
