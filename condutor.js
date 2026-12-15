// ==============================================================================
//  condutor.js — Painel do Condutor (Versão APP Mobile-First)
// ==============================================================================
(function (globalScope) {
    'use strict';

    // --------------------------------------------------------------------------
    // 1. Helpers Puros (Exportados para UI e Testes Node)
    // --------------------------------------------------------------------------

    function escapeHtml(str) {
        return String(str == null ? '' : str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function normalizeText(str) {
        return String(str || '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[.\-\/,]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .toUpperCase();
    }

    function normalizePlate(str) {
        return String(str || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    }

    function parseLocalDate(dateStr) {
        if (!dateStr) return null;
        if (dateStr instanceof Date) {
            return isNaN(dateStr.getTime()) ? null : new Date(dateStr.getFullYear(), dateStr.getMonth(), dateStr.getDate());
        }
        const raw = String(dateStr).trim().slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
            const [y, m, d] = raw.split('-').map(Number);
            const dt = new Date(y, m - 1, d);
            return isNaN(dt.getTime()) ? null : dt;
        }
        if (/^\d{2}\/\d{2}\/\d{4}$/.test(raw)) {
            const [d, m, y] = raw.split('/').map(Number);
            const dt = new Date(y, m - 1, d);
            return isNaN(dt.getTime()) ? null : dt;
        }
        return null;
    }

    function toISODateLocal(dateObj = new Date()) {
        const d = dateObj instanceof Date ? dateObj : new Date(dateObj);
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
    }

    function formatDateBR(dateStr) {
        if (!dateStr) return '--';
        const d = parseLocalDate(dateStr);
        if (!d) return String(dateStr);
        return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
    }

    function getWeekdayShort(dateStr) {
        const d = parseLocalDate(dateStr);
        if (!d) return '';
        const names = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
        return names[d.getDay()] || '';
    }

    function formatMoneyBR(val) {
        return (parseFloat(val) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    }

    function formatNumberBR(val, decimals = 0) {
        return (parseFloat(val) || 0).toLocaleString('pt-BR', {
            minimumFractionDigits: decimals,
            maximumFractionDigits: decimals
        });
    }

    function parseDecimalBR(val) {
        if (typeof val === 'number') return isFinite(val) ? val : 0;
        if (val == null) return 0;
        let s = String(val).replace(/R\$/gi, '').trim();
        if (!s) return 0;
        if (s.includes(',') && s.includes('.')) {
            s = s.replace(/\./g, '').replace(',', '.');
        } else if (s.includes(',')) {
            s = s.replace(',', '.');
        }
        const n = parseFloat(s);
        return isFinite(n) ? n : 0;
    }

    function normalizeFuelTime(val) {
        const raw = String(val || '').trim();
        if (!raw) return '';
        if (/^(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(raw)) {
            const parts = raw.split(':');
            return parts.map(p => p.padStart(2, '0')).join(':');
        }
        return raw;
    }

    function isValidFuelTime(val) {
        return /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(normalizeFuelTime(val));
    }

    function daysDiffFromToday(dateStr, todayStr) {
        const target = parseLocalDate(dateStr);
        const today = parseLocalDate(todayStr || toISODateLocal(new Date()));
        if (!target || !today) return null;
        return Math.ceil((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
    }

    /**
     * Espelha exatamente as regras de status do módulo Manutenção:
     * - AGENDADO -> 'AGENDADO'
     * - CONCLUIDO -> 'CONCLUIDO'
     * - Caso contrário, avalia itens:
     *     currentKm >= proxima_troca_km ou proxima_troca_data <= todayStr -> 'VENCIDO'
     *     currentKm >= (proxima_troca_km - 2000) ou diasFaltantes <= 15 -> 'PROXIMO'
     *     senão -> 'PENDENTE'
     */
    function classifyMaintenanceItem(maint, currentKm = 0, todayStr = toISODateLocal(new Date())) {
        if (!maint) {
            return { category: 'PENDENTE', kmFaltante: null, diasFaltantes: null };
        }
        const rawStatus = String(maint.status || '').toUpperCase();
        if (rawStatus === 'AGENDADO') {
            return { category: 'AGENDADO', kmFaltante: null, diasFaltantes: null };
        }
        if (rawStatus === 'CONCLUIDO') {
            return { category: 'CONCLUIDO', kmFaltante: null, diasFaltantes: null };
        }

        const kmAtual = parseFloat(currentKm) || 0;
        const items = Array.isArray(maint.manutencao_itens) ? maint.manutencao_itens : [];
        let highestAlert = 0; // 0: ok/pendente, 1: proximo, 2: vencido
        let minKmFaltante = null;
        let minDiasFaltantes = null;

        const inspectTarget = (proxKmRaw, proxDataRaw) => {
            if (proxKmRaw != null && proxKmRaw !== '') {
                const limit = parseFloat(proxKmRaw);
                if (isFinite(limit) && limit > 0) {
                    const falt = limit - kmAtual;
                    if (minKmFaltante === null || falt < minKmFaltante) minKmFaltante = falt;
                    if (kmAtual >= limit) {
                        highestAlert = 2;
                    } else if (kmAtual >= (limit - 2000) && highestAlert < 2) {
                        highestAlert = 1;
                    }
                }
            }
            if (proxDataRaw) {
                const targetIso = String(proxDataRaw).slice(0, 10);
                const diffDays = daysDiffFromToday(targetIso, todayStr);
                if (diffDays !== null) {
                    if (minDiasFaltantes === null || diffDays < minDiasFaltantes) minDiasFaltantes = diffDays;
                    if (targetIso <= todayStr) {
                        highestAlert = 2;
                    } else if (diffDays <= 15 && highestAlert < 2) {
                        highestAlert = 1;
                    }
                }
            }
        };

        if (items.length > 0) {
            items.forEach(it => inspectTarget(it.proxima_troca_km, it.proxima_troca_data));
        } else {
            inspectTarget(maint.proxima_troca_km, maint.proxima_troca_data);
        }

        let category = 'PENDENTE';
        if (rawStatus === 'VENCIDO' || highestAlert === 2) category = 'VENCIDO';
        else if (highestAlert === 1) category = 'PROXIMO';

        return {
            category,
            kmFaltante: minKmFaltante,
            diasFaltantes: minDiasFaltantes
        };
    }

    /**
     * Calcula indicadores de desempenho de abastecimento e média por trecho.
     */
    function computeFuelPerformance(records) {
        const list = Array.isArray(records) ? records.slice() : [];
        if (list.length === 0) {
            return {
                count: 0,
                totalValor: 0,
                totalLitros: 0,
                kmRodados: 0,
                mediaKmL: 0,
                custoPorKm: 0,
                precoMedioLitro: 0,
                enrichedRecords: []
            };
        }

        // Ordenar cronologicamente (data ASC, horario ASC, km_atual ASC) para calcular trecho
        const asc = list.map((r, idx) => ({ ...r, _origIdx: idx })).sort((a, b) => {
            const da = String(a.data || '').slice(0, 10);
            const db = String(b.data || '').slice(0, 10);
            if (da !== db) return da.localeCompare(db);
            const ha = String(a.horario || '00:00:00');
            const hb = String(b.horario || '00:00:00');
            if (ha !== hb) return ha.localeCompare(hb);
            return (parseFloat(a.km_atual) || 0) - (parseFloat(b.km_atual) || 0);
        });

        let totalValor = 0;
        let totalLitros = 0;
        let validKmRodados = 0;
        let validLitrosDelta = 0;
        let validValorDelta = 0;
        let fallbackMediaSum = 0;
        let fallbackMediaCount = 0;

        for (let i = 0; i < asc.length; i++) {
            const r = asc[i];
            const val = parseFloat(r.valor_total) || 0;
            const lit = parseFloat(r.litros) || 0;
            const km = parseFloat(r.km_atual) || 0;
            totalValor += val;
            totalLitros += lit;

            let kmTrecho = null;
            let mediaTrecho = null;

            if (i > 0) {
                const prevKm = parseFloat(asc[i - 1].km_atual) || 0;
                const delta = km - prevKm;
                if (delta > 0 && delta < 5000 && lit > 0) {
                    kmTrecho = delta;
                    mediaTrecho = delta / lit;
                    validKmRodados += delta;
                    validLitrosDelta += lit;
                    validValorDelta += val;
                }
            }

            if (mediaTrecho === null && parseFloat(r.media_calculada) > 0) {
                mediaTrecho = parseFloat(r.media_calculada);
            }
            if (mediaTrecho !== null && mediaTrecho > 0 && mediaTrecho < 60) {
                fallbackMediaSum += mediaTrecho;
                fallbackMediaCount++;
            }

            r._kmTrecho = kmTrecho;
            r._mediaTrecho = mediaTrecho;
        }

        const mediaKmL = validLitrosDelta > 0
            ? (validKmRodados / validLitrosDelta)
            : (fallbackMediaCount > 0 ? fallbackMediaSum / fallbackMediaCount : 0);

        const custoPorKm = validKmRodados > 0
            ? (validValorDelta / validKmRodados)
            : 0;

        const precoMedioLitro = totalLitros > 0 ? (totalValor / totalLitros) : 0;

        // Retorna mais recentes primeiro para listagem
        const desc = asc.slice().reverse();

        return {
            count: list.length,
            totalValor,
            totalLitros,
            kmRodados: validKmRodados,
            mediaKmL,
            custoPorKm,
            precoMedioLitro,
            enrichedRecords: desc
        };
    }

    /**
     * Filtra lançamentos financeiros vinculados ao cadastro do condutor/prestador.
     */
    function matchFinancialRecordsForDriver(lancamentos, candidateNames) {
        if (!Array.isArray(lancamentos) || !Array.isArray(candidateNames)) return [];
        const normalizedTargets = Array.from(new Set(
            candidateNames
                .map(n => normalizeText(n))
                .filter(n => n.length >= 3)
        ));
        if (normalizedTargets.length === 0) return [];

        return lancamentos.filter(l => {
            if (!l) return false;
            const tipo = String(l.tipo || 'PAGAR').toUpperCase();
            if (tipo !== 'PAGAR') return false;
            const ent = normalizeText(l.entidade_nome);
            if (!ent) return false;
            return normalizedTargets.some(t => ent === t);
        });
    }

    /**
     * Resolve política final combinando regra global (condutor_config) + permissão individual.
     */
    function resolveManualEntryPolicy(globalMode, hasIndividualAddPerm, isAdmin) {
        const normMode = ['bloqueado', 'direto', 'aprovacao'].includes(globalMode)
            ? globalMode
            : 'aprovacao';

        if (normMode === 'bloqueado') {
            return {
                allowed: false,
                mode: 'bloqueado',
                reason: 'Lançamentos manuais estão bloqueados globalmente pela administração.'
            };
        }
        if (!isAdmin && !hasIndividualAddPerm) {
            return {
                allowed: false,
                mode: 'bloqueado',
                reason: 'Seu perfil individual não está habilitado para incluir registros manualmente.'
            };
        }
        return {
            allowed: true,
            mode: normMode,
            reason: ''
        };
    }

    const HELPERS = {
        escapeHtml,
        normalizeText,
        normalizePlate,
        parseLocalDate,
        toISODateLocal,
        formatDateBR,
        getWeekdayShort,
        formatMoneyBR,
        formatNumberBR,
        parseDecimalBR,
        normalizeFuelTime,
        isValidFuelTime,
        daysDiffFromToday,
        classifyMaintenanceItem,
        computeFuelPerformance,
        matchFinancialRecordsForDriver,
        resolveManualEntryPolicy
    };

    globalScope.__condutorHelpers = HELPERS;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = HELPERS;
    }

    if (typeof document === 'undefined') return; // Execução pura em testes Node

    // --------------------------------------------------------------------------
    // 2. Estado do App
    // --------------------------------------------------------------------------
    const appState = {
        client: null,
        isAdmin: false,
        allDrivers: [],
        allPrestadores: [],
        allVehicles: [],
        selectedTarget: null, // { kind: 'motorista'|'prestador', id }
        driver: null,         // registro completo de motoristas ou com_prestadores
        driverKind: null,     // 'motorista' | 'prestador'
        vehicle: null,
        currentKm: 0,
        config: { manutencao_modo: 'aprovacao', abastecimento_modo: 'aprovacao' },
        manutencoes: [],
        ordensServico: [],
        abastecimentos: [],
        submissions: [],
        finRecords: [],
        lookups: {
            servicos: [],
            acoes: [],
            tipos: [],
            oficinas: [],
            postos: [],
            combustiveis: []
        },
        maintFilter: 'ALERTAS',
        fuelPeriod: 'MES',
        finPeriod: 'MES'
    };

    function getClient() {
        return appState.client || globalScope.authClient;
    }

    function showToast(msg, duration = 3000) {
        const el = document.getElementById('appToast');
        if (!el) return;
        el.textContent = msg;
        el.classList.add('show');
        clearTimeout(el._timer);
        el._timer = setTimeout(() => el.classList.remove('show'), duration);
    }

    function canCondutor(key, action = 'view') {
        if (appState.isAdmin) return true;
        const perms = globalScope.currentUserPermissions || {};
        if (perms[key] && perms[key][action] !== undefined) {
            return !!perms[key][action];
        }
        // Fallback compatível para role='condutor' recém criado sem sub-chaves preenchidas:
        // permite visualizar painéis básicos se não explicitamente desabilitado, mas NUNCA 'add' sem marcação explícita!
        if ((globalScope.currentUserRole || '').toLowerCase() === 'condutor' && action === 'view') {
            if (key === 'condutor_painel') return true;
            // Se nenhuma chave condutor_* existe ainda no objeto permissions, libera visualizações padrão
            const hasExplicitCondutorKeys = Object.keys(perms).some(k => k.startsWith('condutor_'));
            return !hasExplicitCondutorKeys;
        }
        return false;
    }

    // --------------------------------------------------------------------------
    // 3. Inicialização & Carregamento
    // --------------------------------------------------------------------------
    function waitForAuthReady(cb, attempt = 0) {
        if (globalScope.authClient && globalScope.currentUser && globalScope.currentUserRole !== null) {
            cb();
        } else if (attempt < 80) {
            setTimeout(() => waitForAuthReady(cb, attempt + 1), 100);
        }
    }

    document.addEventListener('DOMContentLoaded', () => {
        if (globalScope.lucide) globalScope.lucide.createIcons();

        waitForAuthReady(async () => {
            appState.client = globalScope.authClient;
            appState.isAdmin = String(globalScope.currentUserRole || '').toLowerCase() === 'admin';

            const hubBtn = document.getElementById('btnBackHub');
            if (hubBtn) {
                hubBtn.style.display = appState.isAdmin || String(globalScope.currentUserRole || '').toLowerCase() !== 'condutor'
                    ? 'inline-flex'
                    : 'none';
            }

            const compName = globalScope.currentEmpresa?.nome_fantasia || globalScope.currentEmpresa?.razao_social || 'FrotaLink';
            const compEl = document.getElementById('topbarCompany');
            if (compEl) compEl.textContent = `${compName} • App Condutor`;

            await loadBaseCatalogsAndConfig();

            if (appState.isAdmin) {
                setupAdminPreviewBar();
            } else {
                resolveLoggedDriverTarget();
            }

            await loadTargetData();
        });
    });

    async function loadBaseCatalogsAndConfig() {
        const client = getClient();
        if (!client) return;

        try {
            const [motRes, presRes, veiRes, cfgRes, srvRes, acRes, tpRes, fornRes, postRes, combRes] = await Promise.all([
                client.from('motoristas').select('*').order('nome_completo'),
                client.from('com_prestadores').select('*').order('nome_prestador'),
                client.from('veiculos').select('*').order('placa'),
                client.from('condutor_config').select('*').order('created_at', { ascending: true }).limit(1),
                client.from('manutencao_servicos').select('id, descricao, acao_id, tipo_id').order('descricao'),
                client.from('manutencao_acoes').select('id, descricao').order('descricao'),
                client.from('manutencao_tipos').select('id, descricao').order('descricao'),
                client.from('fornecedores').select('id, nome, nome_fantasia').order('nome'),
                client.from('postos').select('id, nome, cidade, estado, categoria_id').order('nome'),
                client.from('tipos_combustivel').select('id, descricao').order('descricao')
            ]);

            appState.allDrivers = motRes.data || [];
            appState.allPrestadores = presRes.data || [];
            appState.allVehicles = veiRes.data || [];

            if (!cfgRes.error && cfgRes.data && cfgRes.data[0]) {
                appState.config = cfgRes.data[0];
            }

            appState.lookups = {
                servicos: srvRes.data || [],
                acoes: acRes.data || [],
                tipos: tpRes.data || [],
                oficinas: fornRes.data || [],
                postos: postRes.data || [],
                combustiveis: combRes.data || []
            };

            populateFormSelects();
        } catch (err) {
            console.error('[condutor] Erro ao carregar catálogos:', err);
        }
    }

    function populateFormSelects() {
        const tipoSel = document.getElementById('cm_tipo');
        if (tipoSel) {
            tipoSel.innerHTML = `<option value="">-- Selecione --</option>` +
                appState.lookups.tipos.map(t => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.descricao)}</option>`).join('');
        }
        const acaoSel = document.getElementById('cm_acao');
        if (acaoSel) {
            acaoSel.innerHTML = `<option value="">-- Selecione --</option>` +
                appState.lookups.acoes.map(a => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.descricao)}</option>`).join('');
        }
        const combSel = document.getElementById('cf_combustivel');
        if (combSel) {
            const list = appState.lookups.combustiveis.length
                ? appState.lookups.combustiveis.map(c => c.descricao).filter(Boolean)
                : ['GASOLINA', 'ETANOL', 'DIESEL S10', 'DIESEL', 'GNV'];
            combSel.innerHTML = `<option value="">-- Selecione --</option>` +
                list.map(nome => `<option value="${escapeHtml(nome)}">${escapeHtml(nome)}</option>`).join('');
        }
    }

    function resolveLoggedDriverTarget() {
        const mId = globalScope.currentUserMotoristaId;
        const pId = globalScope.currentUserPrestadorId;

        if (mId) {
            appState.selectedTarget = { kind: 'motorista', id: mId };
            return;
        }
        if (pId) {
            appState.selectedTarget = { kind: 'prestador', id: pId };
            return;
        }
        // Fallback pelo nome se o usuário tiver mesmo nome completo em motoristas
        const userName = normalizeText(globalScope.currentUserAccess?.nome_completo || '');
        if (userName) {
            const matchedDriver = appState.allDrivers.find(d => normalizeText(d.nome_completo) === userName);
            if (matchedDriver) {
                appState.selectedTarget = { kind: 'motorista', id: matchedDriver.id };
                return;
            }
            const matchedPrest = appState.allPrestadores.find(p => normalizeText(p.nome_prestador) === userName);
            if (matchedPrest) {
                appState.selectedTarget = { kind: 'prestador', id: matchedPrest.id };
                return;
            }
        }
        appState.selectedTarget = null;
    }

    function setupAdminPreviewBar() {
        const bar = document.getElementById('adminPreviewBar');
        const sel = document.getElementById('adminDriverSwitcher');
        if (!bar || !sel) return;
        bar.style.display = 'flex';

        const findPlate = (mId) => {
            const v = appState.allVehicles.find(x =>
                String(x.motorista_alocado_id || '') === String(mId) ||
                String(x.motorista_alocado_2_id || '') === String(mId)
            );
            return v ? v.placa : '';
        };

        const motOpts = appState.allDrivers.map(m => {
            const pl = findPlate(m.id);
            return `<option value="motorista:${escapeHtml(m.id)}">🚗 Motorista: ${escapeHtml(m.nome_completo)}${pl ? ` (${escapeHtml(pl)})` : ''}</option>`;
        }).join('');

        const presOpts = appState.allPrestadores.map(p => {
            return `<option value="prestador:${escapeHtml(p.id)}">🚚 Prestador: ${escapeHtml(p.nome_prestador)}${p.placa ? ` (${escapeHtml(p.placa)})` : ''}</option>`;
        }).join('');

        sel.innerHTML = `<optgroup label="Motoristas da Frota">${motOpts}</optgroup><optgroup label="Prestadores Comerciais">${presOpts}</optgroup>`;

        // Pré-seleciona o vínculo próprio do usuário ou o primeiro motorista com veículo alocado
        if (globalScope.currentUserMotoristaId) {
            sel.value = `motorista:${globalScope.currentUserMotoristaId}`;
        } else if (globalScope.currentUserPrestadorId) {
            sel.value = `prestador:${globalScope.currentUserPrestadorId}`;
        } else {
            const firstWithVehicle = appState.allDrivers.find(m => !!findPlate(m.id)) || appState.allDrivers[0];
            if (firstWithVehicle) {
                sel.value = `motorista:${firstWithVehicle.id}`;
            } else if (appState.allPrestadores[0]) {
                sel.value = `prestador:${appState.allPrestadores[0].id}`;
            }
        }

        if (sel.value && sel.value.includes(':')) {
            const [kind, id] = sel.value.split(':');
            appState.selectedTarget = { kind, id };
        }
    }

    globalScope.onAdminDriverSwitch = async function (val) {
        if (!val || !val.includes(':')) return;
        const [kind, id] = val.split(':');
        appState.selectedTarget = { kind, id };
        await loadTargetData();
    };

    globalScope.refreshCondutorData = async function () {
        showToast('Atualizando dados...', 1400);
        await loadBaseCatalogsAndConfig();
        await loadTargetData();
        showToast('Dados atualizados!');
    };

    async function loadTargetData() {
        const loadingCard = document.getElementById('condutorLoadingCard');
        const noLinkCard = document.getElementById('condutorNoLinkCard');
        if (loadingCard) loadingCard.style.display = 'block';
        if (noLinkCard) noLinkCard.style.display = 'none';

        const target = appState.selectedTarget;
        if (!target || !target.id) {
            appState.driver = null;
            appState.driverKind = null;
            appState.vehicle = null;
            updateTopbarHeader();
            if (loadingCard) loadingCard.style.display = 'none';
            if (noLinkCard) noLinkCard.style.display = 'block';
            document.querySelectorAll('.app-tab-view').forEach(el => el.classList.remove('active'));
            return;
        }

        appState.driverKind = target.kind;
        if (target.kind === 'motorista') {
            appState.driver = appState.allDrivers.find(d => String(d.id) === String(target.id)) || null;
            appState.vehicle = appState.allVehicles.find(v =>
                String(v.motorista_alocado_id || '') === String(target.id) ||
                String(v.motorista_alocado_2_id || '') === String(target.id) ||
                String(v.condutor_principal_id || '') === String(target.id)
            ) || null;
        } else {
            appState.driver = appState.allPrestadores.find(p => String(p.id) === String(target.id)) || null;
            const normPlate = normalizePlate(appState.driver?.placa);
            appState.vehicle = normPlate
                ? (appState.allVehicles.find(v => normalizePlate(v.placa) === normPlate) || null)
                : null;

            // Se o prestador tiver placa própria e não existir na tabela veiculos, cria ficha virtual
            if (!appState.vehicle && appState.driver && appState.driver.placa) {
                appState.vehicle = {
                    id: null,
                    _virtualPrestador: true,
                    placa: appState.driver.placa,
                    marca: appState.driver.marca || '',
                    modelo: appState.driver.modelo || 'Veículo do Prestador',
                    cor: appState.driver.cor || '',
                    nome_documento: appState.driver.nome_documento || appState.driver.nome_prestador,
                    drive_folder_url: appState.driver.link_documentos || '',
                    status: appState.driver.status || 'ATIVO'
                };
            }
        }

        await fetchDriverOperationalData();

        if (loadingCard) loadingCard.style.display = 'none';
        renderAllViews();

        const currentActive = document.querySelector('.app-tab-view.active');
        if (!currentActive) {
            globalScope.switchCondutorTab('tab-home');
        }
    }

    async function fetchVehicleKm(vehicleId) {
        const client = getClient();
        if (!client || !vehicleId) return 0;
        try {
            const { data, error } = await client
                .from('view_veiculo_km_atual')
                .select('veiculo_id, km_atual')
                .eq('veiculo_id', vehicleId)
                .limit(1);
            if (!error && data && data[0]) {
                return parseFloat(data[0].km_atual) || 0;
            }
        } catch (_) {}
        return 0;
    }

    async function fetchDriverOperationalData() {
        const client = getClient();
        appState.manutencoes = [];
        appState.ordensServico = [];
        appState.abastecimentos = [];
        appState.submissions = [];
        appState.finRecords = [];
        appState.currentKm = 0;

        if (!client || !appState.driver) return;

        const vehicleId = appState.vehicle && !appState.vehicle._virtualPrestador ? appState.vehicle.id : null;
        const driverId = appState.driverKind === 'motorista' ? appState.driver.id : null;

        // 1. KM Atual via view + Carregamento paralelo
        const promises = [];

        if (vehicleId) {
            promises.push(fetchVehicleKm(vehicleId));
            promises.push(
                client.from('manutencoes')
                    .select('*, manutencao_itens(*, manutencao_acoes(descricao), manutencao_servicos(descricao)), fornecedores:oficina_id(nome, nome_fantasia), manutencao_tipos:tipo_id(descricao)')
                    .eq('veiculo_id', vehicleId)
                    .order('data', { ascending: false })
                    .limit(1000)
            );
            promises.push(
                client.from('abastecimentos')
                    .select('*, postos(nome, cidade, estado)')
                    .eq('veiculo_id', vehicleId)
                    .order('data', { ascending: false })
                    .order('horario', { ascending: false })
                    .limit(1000)
            );
            promises.push(
                client.from('manutencao_ordens_servico')
                    .select('id, numero_os, status, data_agendamento, oficina_id, origem_manutencao_ids, manutencao_os_itens(manutencao_origem_id)')
                    .eq('veiculo_id', vehicleId)
                    .in('status', ['ABERTA', 'EM_EXECUCAO'])
            );
        } else if (driverId) {
            promises.push(Promise.resolve(0));
            promises.push(Promise.resolve({ data: [] }));
            promises.push(
                client.from('abastecimentos')
                    .select('*, postos(nome, cidade, estado)')
                    .eq('motorista_id', driverId)
                    .order('data', { ascending: false })
                    .order('horario', { ascending: false })
                    .limit(1000)
            );
            promises.push(Promise.resolve({ data: [] }));
        } else {
            promises.push(Promise.resolve(0), Promise.resolve({ data: [] }), Promise.resolve({ data: [] }), Promise.resolve({ data: [] }));
        }

        // Solicitações pendentes / histórico de envio pelo App
        const subQuery = (() => {
            let q = client.from('condutor_lancamentos_pendentes')
                .select('*')
                .order('created_at', { ascending: false })
                .limit(100);
            if (appState.driverKind === 'motorista') {
                q = q.eq('motorista_id', appState.driver.id);
            } else if (appState.driverKind === 'prestador') {
                q = q.eq('prestador_id', appState.driver.id);
            }
            return q;
        })();
        promises.push(subQuery);

        // Financeiro: busca lançamentos PAGAR (somente se permissão permitir)
        const finPromise = canCondutor('condutor_financeiro', 'view')
            ? fetchMatchingFinanceRecords()
            : Promise.resolve([]);
        promises.push(finPromise);

        const [viewKm, maintRes, fuelRes, osRes, subRes, matchedFin] = await Promise.all(promises);

        appState.manutencoes = maintRes?.data || [];
        appState.abastecimentos = fuelRes?.data || [];
        appState.ordensServico = (!osRes?.error && osRes?.data) ? osRes.data : [];
        appState.submissions = (!subRes?.error && subRes?.data) ? subRes.data : [];
        appState.finRecords = matchedFin || [];

        // Maior KM conhecido entre view, abastecimentos e manutenções
        let maxKm = parseFloat(viewKm) || 0;
        appState.abastecimentos.forEach(a => {
            const k = parseFloat(a.km_atual) || 0;
            if (k > maxKm) maxKm = k;
        });
        appState.manutencoes.forEach(m => {
            const k = parseFloat(m.km_atual) || 0;
            if (k > maxKm) maxKm = k;
        });
        appState.currentKm = maxKm;
    }

    async function fetchMatchingFinanceRecords() {
        const client = getClient();
        if (!client || !appState.driver) return [];

        const candidates = [
            appState.driver.nome_completo,
            appState.driver.pj_razao_social,
            appState.driver.pj_nome_fantasia,
            appState.driver.nome_prestador,
            appState.driver.razao_social
        ].filter(Boolean);

        if (candidates.length === 0) return [];

        let allRows = [];
        let from = 0;
        let finished = false;
        while (!finished) {
            const { data, error } = await client
                .from('fin_lancamentos')
                .select('id, tipo, descricao, entidade_nome, valor_total, valor_pago, data_vencimento, data_competencia, data_pagamento, status, forma_pagamento, num_nf, observacoes')
                .eq('tipo', 'PAGAR')
                .order('data_vencimento', { ascending: false })
                .range(from, from + 999);

            if (error || !data || data.length === 0) {
                finished = true;
                break;
            }
            allRows = allRows.concat(data);
            if (data.length < 1000) finished = true;
            else from += 1000;
        }

        return matchFinancialRecordsForDriver(allRows, candidates);
    }

    // --------------------------------------------------------------------------
    // 4. Renderização Geral e por Aba
    // --------------------------------------------------------------------------
    function renderAllViews() {
        updateTopbarHeader();
        renderHomeTab();
        renderMaintTab();
        renderFuelTab();
        renderFinanceVisibilityAndTab();
        if (globalScope.lucide) globalScope.lucide.createIcons();
    }

    function updateTopbarHeader() {
        const d = appState.driver;
        const name = d ? (d.nome_completo || d.nome_prestador || 'Condutor') : (globalScope.currentUserAccess?.nome_completo || 'Condutor');
        const firstName = String(name).trim().split(/\s+/)[0] || 'Condutor';
        const parts = String(name).trim().split(/\s+/);
        const initials = parts.length >= 2
            ? `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
            : name.substring(0, 2).toUpperCase();

        const avEl = document.getElementById('topbarAvatar');
        const grEl = document.getElementById('topbarGreeting');
        const plEl = document.getElementById('topbarPlateInfo');
        const kmEl = document.getElementById('topbarKmInfo');

        if (avEl) avEl.textContent = initials || 'CD';
        if (grEl) grEl.textContent = `Olá, ${firstName}`;

        if (appState.vehicle) {
            const modelTxt = [appState.vehicle.marca, appState.vehicle.modelo].filter(Boolean).join(' ');
            if (plEl) plEl.textContent = `🚗 ${appState.vehicle.placa || 'SEM PLACA'}${modelTxt ? ` • ${modelTxt}` : ''}`;
            if (kmEl) kmEl.textContent = appState.currentKm > 0 ? `${formatNumberBR(appState.currentKm)} km` : 'KM não inf.';
        } else {
            if (plEl) plEl.textContent = '🚗 Sem veículo vinculado no momento';
            if (kmEl) kmEl.textContent = '-- km';
        }
    }

    function renderHomeTab() {
        const d = appState.driver;
        const v = appState.vehicle;
        const todayStr = toISODateLocal(new Date());

        // 1. Classificar manutenções para alertas
        const maintAnalyzed = appState.manutencoes.map(m => ({
            raw: m,
            info: classifyMaintenanceItem(m, appState.currentKm, todayStr)
        }));
        const vencidas = maintAnalyzed.filter(x => x.info.category === 'VENCIDO').length;
        const proximas = maintAnalyzed.filter(x => x.info.category === 'PROXIMO').length;
        const agendadas = maintAnalyzed.filter(x => x.info.category === 'AGENDADO').length;

        // Atualizar badge de manutenção na bottom nav
        const navMaintBadge = document.getElementById('navMaintBadge');
        const totalAlertsMaint = vencidas + proximas;
        if (navMaintBadge) {
            navMaintBadge.textContent = totalAlertsMaint;
            navMaintBadge.style.display = totalAlertsMaint > 0 ? 'inline-flex' : 'none';
        }

        // CNH status & Seguro status para banner de atenção
        const cnhDays = d?.vencimento_cnh ? daysDiffFromToday(d.vencimento_cnh, todayStr) : null;
        const segDays = v?.vencimento_seguro ? daysDiffFromToday(v.vencimento_seguro, todayStr) : null;

        const alerts = [];
        if (vencidas > 0) alerts.push(`<strong>${vencidas}</strong> manutenção(ões) vencida(s) no veículo.`);
        else if (proximas > 0) alerts.push(`<strong>${proximas}</strong> manutenção(ões) próxima(s) do vencimento.`);
        if (cnhDays !== null && cnhDays < 0) alerts.push(`<strong>CNH vencida</strong> há ${Math.abs(cnhDays)} dia(s)!`);
        else if (cnhDays !== null && cnhDays <= 30) alerts.push(`CNH vence em <strong>${cnhDays} dia(s)</strong> (${formatDateBR(d.vencimento_cnh)}).`);
        if (segDays !== null && segDays < 0) alerts.push(`<strong>Seguro do veículo vencido</strong> (${formatDateBR(v.vencimento_seguro)}).`);
        else if (segDays !== null && segDays <= 20) alerts.push(`Seguro vence em <strong>${segDays} dia(s)</strong>.`);

        const bannerEl = document.getElementById('homeAttentionBanner');
        if (bannerEl) {
            if (alerts.length > 0) {
                const isUrgent = vencidas > 0 || (cnhDays !== null && cnhDays < 0) || (segDays !== null && segDays < 0);
                bannerEl.innerHTML = `
                    <div class="alert-banner ${isUrgent ? '' : 'warn'}">
                        <span style="font-size:1.15rem;">${isUrgent ? '🚨' : '⚠️'}</span>
                        <div>
                            <div style="font-weight:800; margin-bottom:2px;">Atenção Importante</div>
                            <div>${alerts.join('<br>')}</div>
                        </div>
                    </div>`;
            } else {
                bannerEl.innerHTML = '';
            }
        }

        // 2. Card do Veículo
        const vehCard = document.getElementById('homeVehicleCard');
        if (vehCard) {
            if (!v) {
                vehCard.innerHTML = `
                    <div style="text-align:center; padding:1.25rem 0.5rem;">
                        <div style="font-size:2rem; margin-bottom:0.35rem;">🚘</div>
                        <div style="font-weight:800; font-size:1rem;">Nenhum veículo alocado no momento</div>
                        <div style="font-size:0.8rem; color:#cbd5e1; margin-top:4px;">Quando a frota vincular um veículo a você, ele aparecerá aqui com documentos e seguro.</div>
                    </div>`;
            } else {
                const docsUrl = v.drive_folder_url || d?.link_documentos || '';
                const anoTxt = [v.ano_fabricacao, v.ano_modelo].filter(Boolean).join('/') || '--';
                vehCard.innerHTML = `
                    <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:0.75rem;">
                        <div class="mercosul-plate">
                            <div class="mercosul-plate-top">BRASIL</div>
                            <div class="mercosul-plate-num">${escapeHtml(v.placa || '---')}</div>
                        </div>
                        <div style="text-align:right;">
                            <span class="status-pill pill-green" style="background:rgba(16,185,129,0.22); color:#6ee7b7;">${escapeHtml(v.status || 'ATIVO')}</span>
                            <div style="font-size:0.75rem; color:#94a3b8; margin-top:6px;">${escapeHtml(v.classificacao || 'Frota')}</div>
                        </div>
                    </div>

                    <div style="margin-top:0.85rem;">
                        <div style="font-size:1.12rem; font-weight:800; color:#fff;">${escapeHtml([v.marca, v.modelo].filter(Boolean).join(' ') || 'Veículo')}</div>
                        <div style="font-size:0.78rem; color:#cbd5e1; margin-top:2px;">
                            ${v.cor ? `Cor ${escapeHtml(v.cor)} • ` : ''}Ano ${escapeHtml(anoTxt)}
                        </div>
                    </div>

                    <div class="vehicle-specs-row">
                        <div class="vehicle-spec-box">
                            <small>KM Atual</small>
                            <strong>${appState.currentKm > 0 ? formatNumberBR(appState.currentKm) + ' km' : '--'}</strong>
                        </div>
                        <div class="vehicle-spec-box">
                            <small>Combustível</small>
                            <strong>${escapeHtml(v.tipo_combustivel || '--')}</strong>
                        </div>
                        <div class="vehicle-spec-box">
                            <small>Renavam</small>
                            <strong>${escapeHtml(v.renavam || '--')}</strong>
                        </div>
                    </div>

                    <div class="hero-btn-row">
                        <button type="button" class="hero-btn hero-btn-primary" onclick="openDocVeiculoModal()">
                            📄 Documento do Veículo
                        </button>
                        ${docsUrl ? `
                            <a href="${escapeHtml(docsUrl)}" target="_blank" rel="noopener noreferrer" class="hero-btn hero-btn-glass">
                                📂 Pasta de Docs
                            </a>` : ''}
                    </div>`;
            }
        }

        // 3. Home KPI: Manutenções
        const kpiMaintEl = document.getElementById('kpiHomeMaint');
        if (kpiMaintEl) {
            const canViewMaint = canCondutor('condutor_manutencao', 'view');
            kpiMaintEl.style.display = canViewMaint ? 'block' : 'none';
            const badge = document.getElementById('kpiHomeMaintBadge');
            const valEl = document.getElementById('kpiHomeMaintVal');
            const subEl = document.getElementById('kpiHomeMaintSub');
            if (badge && valEl && subEl) {
                if (vencidas > 0) {
                    badge.className = 'status-pill pill-red';
                    badge.textContent = `${vencidas} Vencida(s)`;
                } else if (proximas > 0) {
                    badge.className = 'status-pill pill-amber';
                    badge.textContent = `${proximas} Próxima(s)`;
                } else if (agendadas > 0) {
                    badge.className = 'status-pill pill-purple';
                    badge.textContent = `${agendadas} Agendada(s)`;
                } else {
                    badge.className = 'status-pill pill-green';
                    badge.textContent = 'Em dia';
                }
                valEl.textContent = totalAlertsMaint > 0 ? `${totalAlertsMaint} alerta(s)` : `${appState.manutencoes.length} reg.`;
                subEl.textContent = agendadas > 0 ? `${agendadas} agendada(s) em oficina` : 'Toque para acompanhar';
            }
        }

        // 4. Home KPI: Abastecimento (Mês Atual)
        const kpiFuelEl = document.getElementById('kpiHomeFuel');
        if (kpiFuelEl) {
            const canViewFuel = canCondutor('condutor_abastecimento', 'view');
            kpiFuelEl.style.display = canViewFuel ? 'block' : 'none';
            const monthPrefix = todayStr.slice(0, 7);
            const monthFuel = appState.abastecimentos.filter(a => String(a.data || '').startsWith(monthPrefix));
            const perf = computeFuelPerformance(monthFuel.length ? monthFuel : appState.abastecimentos.slice(0, 15));
            const perfMonth = computeFuelPerformance(monthFuel);

            const avgBadge = document.getElementById('kpiHomeFuelAvgBadge');
            const valEl = document.getElementById('kpiHomeFuelVal');
            const subEl = document.getElementById('kpiHomeFuelSub');
            if (avgBadge) avgBadge.textContent = perf.mediaKmL > 0 ? `${formatNumberBR(perf.mediaKmL, 2)} km/L` : '-- km/L';
            if (valEl) valEl.textContent = formatMoneyBR(perfMonth.totalValor);
            if (subEl) subEl.textContent = `${perfMonth.count} abastec. • ${formatNumberBR(perfMonth.totalLitros, 1)} L`;
        }

        // 5. Card Seguro do Veículo
        const insCard = document.getElementById('homeInsuranceCard');
        if (insCard) {
            if (!v || (!v.seguradora && !v.numero_apolice && !v.tipo_seguro && !v.vencimento_seguro)) {
                insCard.innerHTML = `
                    <div class="app-card-header">
                        <div class="app-card-title"><i data-lucide="shield" style="width:18px;color:#0284c7;"></i> Dados do Seguro</div>
                        <span class="status-pill pill-gray">Não informado</span>
                    </div>
                    <div class="empty-box" style="padding:0.75rem 0;">Nenhum dado de apólice cadastrado para este veículo.</div>`;
            } else {
                let segPill = '<span class="status-pill pill-green">Vigente</span>';
                if (segDays !== null) {
                    if (segDays < 0) segPill = '<span class="status-pill pill-red">Vencido</span>';
                    else if (segDays <= 20) segPill = `<span class="status-pill pill-amber">Vence em ${segDays}d</span>`;
                }
                const tipoSegLabel = v.tipo_seguro === 'TERCEIRO_RCFV'
                    ? 'Apenas Terceiros (RCFV)'
                    : (v.tipo_seguro === 'COMPLETO' ? 'Seguro Completo' : (v.tipo_seguro || 'Não informado'));
                const phoneDigits = String(v.contato_seguro || '').replace(/\D/g, '');
                const telHref = phoneDigits ? `tel:${phoneDigits}` : '';
                const whatsHref = phoneDigits ? `https://wa.me/${phoneDigits.startsWith('55') ? phoneDigits : '55' + phoneDigits}` : '';

                insCard.innerHTML = `
                    <div class="app-card-header">
                        <div class="app-card-title"><i data-lucide="shield-check" style="width:18px;color:#059669;"></i> Dados do Seguro</div>
                        ${segPill}
                    </div>
                    <div class="kv-grid">
                        <div class="kv-item"><small>Seguradora</small><strong>${escapeHtml(v.seguradora || '--')}</strong></div>
                        <div class="kv-item"><small>Modalidade</small><strong>${escapeHtml(tipoSegLabel)}</strong></div>
                        <div class="kv-item"><small>Nº Apólice</small><strong>${escapeHtml(v.numero_apolice || '--')}</strong></div>
                        <div class="kv-item"><small>Vencimento</small><strong>${formatDateBR(v.vencimento_seguro)}</strong></div>
                        <div class="kv-item"><small>Franquia</small><strong>${v.valor_franquia ? formatMoneyBR(v.valor_franquia) : '--'}</strong></div>
                        <div class="kv-item"><small>Corretor / Contato</small><strong>${escapeHtml(v.corretor_seguro || v.contato_seguro || '--')}</strong></div>
                    </div>
                    <div style="display:flex; gap:0.5rem; flex-wrap:wrap; margin-top:0.9rem;">
                        ${telHref ? `<a href="${telHref}" class="app-btn app-btn-blue" style="flex:1; padding:0.55rem 0.75rem; font-size:0.78rem;">📞 Ligar Assistência</a>` : ''}
                        ${whatsHref ? `<a href="${whatsHref}" target="_blank" rel="noopener noreferrer" class="app-btn app-btn-primary" style="flex:1; padding:0.55rem 0.75rem; font-size:0.78rem;">💬 WhatsApp Seguro</a>` : ''}
                        <button type="button" class="app-btn app-btn-outline" style="flex:1; padding:0.55rem 0.75rem; font-size:0.78rem;" onclick="copyInsuranceSummary()">📋 Copiar Apólice</button>
                    </div>`;
            }
        }

        // 6. Card Dados do Condutor & CNH
        const drvCard = document.getElementById('homeDriverCard');
        if (drvCard && d) {
            let cnhPill = '';
            if (appState.driverKind === 'motorista') {
                if (cnhDays !== null && cnhDays < 0) cnhPill = '<span class="status-pill pill-red">CNH Vencida</span>';
                else if (cnhDays !== null && cnhDays <= 30) cnhPill = `<span class="status-pill pill-amber">CNH vence em ${cnhDays}d</span>`;
                else if (d.vencimento_cnh) cnhPill = '<span class="status-pill pill-green">CNH Regular</span>';
            } else {
                cnhPill = `<span class="status-pill pill-blue">${escapeHtml(d.tipo_contrato || 'Prestador')}</span>`;
            }

            const docCpfCnpj = d.cpf || d.cnpj || d.pj_cnpj || '--';
            const whats = d.contato_whatsapp || d.telefone || '--';

            drvCard.innerHTML = `
                <div class="app-card-header">
                    <div class="app-card-title"><i data-lucide="id-card" style="width:18px;color:#0284c7;"></i> Meus Dados</div>
                    ${cnhPill}
                </div>
                <div class="kv-grid">
                    <div class="kv-item" style="grid-column:span 2;"><small>Nome Completo / Razão</small><strong>${escapeHtml(d.nome_completo || d.nome_prestador || '--')}</strong></div>
                    <div class="kv-item"><small>CPF / CNPJ</small><strong>${escapeHtml(docCpfCnpj)}</strong></div>
                    <div class="kv-item"><small>Contato</small><strong>${escapeHtml(whats)}</strong></div>
                    ${appState.driverKind === 'motorista' ? `
                        <div class="kv-item"><small>Registro CNH</small><strong>${escapeHtml(d.registro_cnh || '--')}</strong></div>
                        <div class="kv-item"><small>Categoria / Validade</small><strong>${escapeHtml(d.categoria_cnh || '--')} • ${formatDateBR(d.vencimento_cnh)}</strong></div>
                    ` : `
                        <div class="kv-item"><small>Tipo Contrato</small><strong>${escapeHtml(d.tipo_contrato || '--')}</strong></div>
                        <div class="kv-item"><small>Status</small><strong>${escapeHtml(d.status || 'ATIVO')}</strong></div>
                    `}
                </div>`;
        }
    }

    // --------------------------------------------------------------------------
    // 5. Aba Manutenção
    // --------------------------------------------------------------------------
    function renderMaintTab() {
        const vehBadge = document.getElementById('maintVehicleBadge');
        if (vehBadge) vehBadge.textContent = appState.vehicle?.placa || 'Sem veículo';

        const todayStr = toISODateLocal(new Date());
        const analyzed = appState.manutencoes.map(m => ({
            raw: m,
            info: classifyMaintenanceItem(m, appState.currentKm, todayStr)
        }));

        const countVencido = analyzed.filter(x => x.info.category === 'VENCIDO').length;
        const countProximo = analyzed.filter(x => x.info.category === 'PROXIMO').length;

        const elV = document.getElementById('maintCountVencido');
        const elP = document.getElementById('maintCountProximo');
        if (elV) elV.textContent = countVencido;
        if (elP) elP.textContent = countProximo;

        // Botão Registrar Manutenção (sujeito a regra global + permissão individual)
        const actionWrap = document.getElementById('maintActionWrap');
        if (actionWrap) {
            const policy = resolveManualEntryPolicy(
                appState.config?.manutencao_modo,
                canCondutor('condutor_manutencao', 'add'),
                appState.isAdmin
            );
            if (!appState.vehicle || appState.vehicle._virtualPrestador) {
                actionWrap.innerHTML = `<button type="button" class="app-btn app-btn-full locked-action-btn" onclick="showToast('É necessário possuir um veículo da frota vinculado para lançar manutenção.')">🔒 Sem veículo da frota vinculado</button>`;
            } else if (!policy.allowed) {
                actionWrap.innerHTML = `
                    <button type="button" class="app-btn app-btn-full locked-action-btn" onclick="notifyLockedEntry('${escapeHtml(policy.reason)}')">
                        🔒 Registrar Manutenção Manual
                    </button>
                    <div style="font-size:0.72rem; color:#64748b; text-align:center; margin-top:4px;">${escapeHtml(policy.reason)}</div>`;
            } else {
                const modeTag = policy.mode === 'direto' ? '⚡ Lançamento direto' : '⏳ Vai para aprovação';
                actionWrap.innerHTML = `
                    <button type="button" class="app-btn app-btn-primary app-btn-full" onclick="openCondutorMaintModal()">
                        + Registrar Manutenção Manual <span style="font-size:0.7rem; opacity:0.9;">(${modeTag})</span>
                    </button>`;
            }
        }

        renderMaintList(analyzed);
    }

    globalScope.setMaintFilter = function (f) {
        appState.maintFilter = f;
        document.querySelectorAll('#maintFilterPills .filter-pill').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.filter === f);
        });
        renderMaintTab();
    };

    function renderMaintList(analyzed) {
        const container = document.getElementById('maintListContainer');
        if (!container) return;

        if (!canCondutor('condutor_manutencao', 'view')) {
            container.innerHTML = `<div class="empty-box">🔒 Você não tem permissão para visualizar manutenções.</div>`;
            return;
        }

        if (appState.maintFilter === 'SOLICITACOES') {
            const subs = appState.submissions.filter(s => s.tipo === 'MANUTENCAO');
            if (!subs.length) {
                container.innerHTML = `<div class="empty-box">Você ainda não enviou solicitações manuais de manutenção.</div>`;
                return;
            }
            container.innerHTML = subs.map(s => renderSubmissionItem(s)).join('');
            return;
        }

        let items = analyzed;
        if (appState.maintFilter === 'ALERTAS') {
            items = analyzed.filter(x => x.info.category === 'VENCIDO' || x.info.category === 'PROXIMO')
                .sort((a, b) => (a.info.kmFaltante ?? 999999) - (b.info.kmFaltante ?? 999999));
        } else if (appState.maintFilter === 'AGENDADOS') {
            items = analyzed.filter(x => x.info.category === 'AGENDADO');
        }

        if (!items.length) {
            const emptyTxt = appState.maintFilter === 'ALERTAS'
                ? '✅ Nenhuma manutenção vencida ou prestes a vencer para este veículo!'
                : (appState.maintFilter === 'AGENDADOS' ? 'Nenhuma manutenção agendada no momento.' : 'Nenhum registro de manutenção encontrado.');
            container.innerHTML = `<div class="empty-box">${emptyTxt}</div>`;
            return;
        }

        container.innerHTML = items.map(({ raw: m, info }) => {
            const subItens = m.manutencao_itens || [];
            const descMain = subItens.length
                ? subItens.map(i => i.manutencao_servicos?.descricao || i.descricao).filter(Boolean).join(', ')
                : (m.descricao || 'Serviço de Manutenção');
            const oficina = m.fornecedores?.nome || m.fornecedores?.nome_fantasia || 'Oficina não informada';

            let cssClass = '';
            let pillHtml = '<span class="status-pill pill-gray">Pendente</span>';
            if (info.category === 'VENCIDO') {
                cssClass = 'urgent';
                pillHtml = '<span class="status-pill pill-red">Vencida</span>';
            } else if (info.category === 'PROXIMO') {
                cssClass = 'warn';
                pillHtml = '<span class="status-pill pill-amber">Prestes a vencer</span>';
            } else if (info.category === 'AGENDADO') {
                cssClass = 'scheduled';
                pillHtml = '<span class="status-pill pill-purple">Agendada</span>';
            } else if (info.category === 'CONCLUIDO') {
                pillHtml = '<span class="status-pill pill-green">Concluída</span>';
            }

            let alertDetail = '';
            if (info.kmFaltante !== null) {
                alertDetail = info.kmFaltante <= 0
                    ? `<strong style="color:#dc2626;">Passou ${formatNumberBR(Math.abs(info.kmFaltante))} km do prazo</strong>`
                    : `<strong style="color:#d97706;">Faltam ${formatNumberBR(info.kmFaltante)} km</strong>`;
            } else if (info.diasFaltantes !== null) {
                alertDetail = info.diasFaltantes <= 0
                    ? `<strong style="color:#dc2626;">Prazo vencido há ${Math.abs(info.diasFaltantes)} dia(s)</strong>`
                    : `<strong style="color:#d97706;">Vence em ${info.diasFaltantes} dia(s)</strong>`;
            }

            let schedLine = '';
            if (info.category === 'AGENDADO') {
                const openOs = (appState.ordensServico || []).find(os => {
                    const target = String(m.id);
                    if (Array.isArray(os.origem_manutencao_ids) && os.origem_manutencao_ids.some(x => String(x) === target)) return true;
                    return (os.manutencao_os_itens || []).some(it => String(it.manutencao_origem_id || '') === target);
                });
                if (openOs) {
                    const osOf = openOs.oficina_id ? appState.lookups.oficinas.find(o => String(o.id) === String(openOs.oficina_id)) : null;
                    const osOfNome = osOf ? (osOf.nome || osOf.nome_fantasia || '') : '';
                    const schedDate = openOs.data_agendamento
                        ? `${formatDateBR(openOs.data_agendamento)} (${getWeekdayShort(openOs.data_agendamento)})`
                        : '';
                    schedLine = `<div style="margin-top:4px; color:#5b21b6; font-weight:700;">📅 ${escapeHtml(openOs.numero_os || 'O.S.')}${schedDate ? ` • ${escapeHtml(schedDate)}` : ''}${osOfNome ? ` • ${escapeHtml(osOfNome)}` : ''}</div>`;
                } else if (m.autorizacao_motivo) {
                    schedLine = `<div style="margin-top:4px; color:#5b21b6; font-weight:700;">📅 ${escapeHtml(m.autorizacao_motivo)}</div>`;
                }
            }

            return `
                <div class="feed-item ${cssClass}">
                    <div class="feed-top">
                        <div class="feed-title">${escapeHtml(descMain)}</div>
                        ${pillHtml}
                    </div>
                    <div class="feed-meta">
                        <div>📅 Feita em <strong>${formatDateBR(m.data)}</strong> • ${formatNumberBR(m.km_atual)} km</div>
                        <div>🏭 ${escapeHtml(oficina)}${m.numero_nf ? ` • NF ${escapeHtml(m.numero_nf)}` : ''}</div>
                        ${alertDetail ? `<div style="margin-top:3px;">${alertDetail}</div>` : ''}
                        ${schedLine}
                    </div>
                </div>`;
        }).join('');
    }

    function renderSubmissionItem(s) {
        let badge = '<span class="status-pill pill-amber">⏳ Aguardando Aprovação</span>';
        if (s.status === 'APROVADO') badge = '<span class="status-pill pill-green">✅ Aprovado</span>';
        if (s.status === 'REJEITADO') badge = '<span class="status-pill pill-red">❌ Rejeitado</span>';

        return `
            <div class="feed-item ${s.status === 'PENDENTE' ? 'warn' : ''}">
                <div class="feed-top">
                    <div class="feed-title">${escapeHtml(s.resumo || (s.tipo === 'ABASTECIMENTO' ? 'Abastecimento' : 'Manutenção'))}</div>
                    ${badge}
                </div>
                <div class="feed-meta">
                    <div>📅 ${formatDateBR(s.data_evento)} • ${formatNumberBR(s.km_atual)} km • <strong>${formatMoneyBR(s.valor_total)}</strong></div>
                    ${s.motivo_rejeicao ? `<div style="color:#dc2626; margin-top:3px;"><strong>Motivo:</strong> ${escapeHtml(s.motivo_rejeicao)}</div>` : ''}
                </div>
            </div>`;
    }

    // --------------------------------------------------------------------------
    // 6. Aba Abastecimento & Desempenho
    // --------------------------------------------------------------------------
    globalScope.setFuelPeriod = function (p) {
        appState.fuelPeriod = p;
        document.querySelectorAll('#fuelPeriodPills .filter-pill').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.period === p);
        });
        const labelMap = { MES: 'Mês Atual', '30D': 'Últimos 30d', '90D': 'Últimos 90d', TODOS: 'Todo Período' };
        const badge = document.getElementById('fuelPeriodBadge');
        if (badge) badge.textContent = labelMap[p] || p;
        renderFuelTab();
    };

    function filterByPeriod(records, dateField, period) {
        if (period === 'TODOS') return records;
        const todayStr = toISODateLocal(new Date());
        if (period === 'MES') {
            const prefix = todayStr.slice(0, 7);
            return records.filter(r => String(r[dateField] || '').startsWith(prefix));
        }
        const daysBack = period === '30D' ? 30 : 90;
        const today = parseLocalDate(todayStr);
        const cutoff = new Date(today.getFullYear(), today.getMonth(), today.getDate() - daysBack);
        return records.filter(r => {
            const dt = parseLocalDate(r[dateField]);
            return dt && dt >= cutoff;
        });
    }

    function renderFuelTab() {
        const actionWrap = document.getElementById('fuelActionWrap');
        if (actionWrap) {
            const policy = resolveManualEntryPolicy(
                appState.config?.abastecimento_modo,
                canCondutor('condutor_abastecimento', 'add'),
                appState.isAdmin
            );
            if (!appState.vehicle || appState.vehicle._virtualPrestador) {
                actionWrap.innerHTML = `<button type="button" class="app-btn app-btn-full locked-action-btn" onclick="showToast('É necessário possuir um veículo da frota vinculado para lançar abastecimento.')">🔒 Sem veículo da frota vinculado</button>`;
            } else if (!policy.allowed) {
                actionWrap.innerHTML = `
                    <button type="button" class="app-btn app-btn-full locked-action-btn" onclick="notifyLockedEntry('${escapeHtml(policy.reason)}')">
                        🔒 Registrar Abastecimento Manual
                    </button>
                    <div style="font-size:0.72rem; color:#64748b; text-align:center; margin-top:4px;">${escapeHtml(policy.reason)}</div>`;
            } else {
                const modeTag = policy.mode === 'direto' ? '⚡ Lançamento direto' : '⏳ Vai para aprovação';
                actionWrap.innerHTML = `
                    <button type="button" class="app-btn app-btn-primary app-btn-full" onclick="openCondutorFuelModal()">
                        + Registrar Abastecimento Manual <span style="font-size:0.7rem; opacity:0.9;">(${modeTag})</span>
                    </button>`;
            }
        }

        const perfGrid = document.getElementById('fuelPerformanceGrid');
        const chartEl = document.getElementById('fuelChartContainer');
        const histEl = document.getElementById('fuelHistoryList');
        const countEl = document.getElementById('fuelHistoryCount');
        const pendCard = document.getElementById('fuelPendingSubmissionsCard');
        const pendList = document.getElementById('fuelPendingSubmissionsList');

        if (!canCondutor('condutor_abastecimento', 'view')) {
            if (perfGrid) perfGrid.innerHTML = '';
            if (chartEl) chartEl.innerHTML = '';
            if (histEl) histEl.innerHTML = `<div class="empty-box">🔒 Você não tem permissão para visualizar abastecimentos.</div>`;
            return;
        }

        const filtered = filterByPeriod(appState.abastecimentos, 'data', appState.fuelPeriod);
        const perf = computeFuelPerformance(filtered);

        if (perfGrid) {
            perfGrid.innerHTML = `
                <div class="kv-item"><small>Custo Total</small><strong style="color:#059669; font-size:1rem;">${formatMoneyBR(perf.totalValor)}</strong></div>
                <div class="kv-item"><small>Média Consumo</small><strong style="color:#0284c7; font-size:1rem;">${perf.mediaKmL > 0 ? formatNumberBR(perf.mediaKmL, 2) + ' km/L' : '--'}</strong></div>
                <div class="kv-item"><small>Custo por KM</small><strong>${perf.custoPorKm > 0 ? formatMoneyBR(perf.custoPorKm) + '/km' : '--'}</strong></div>
                <div class="kv-item"><small>Volume / Preço Médio</small><strong>${formatNumberBR(perf.totalLitros, 2)} L (${formatMoneyBR(perf.precoMedioLitro)})</strong></div>
            `;
        }

        // Mini gráfico de barras dos últimos 6 abastecimentos (ou custo por mês)
        if (chartEl) {
            const withMedia = perf.enrichedRecords.filter(r => r._mediaTrecho > 0).slice(0, 6).reverse();
            if (withMedia.length >= 2) {
                const maxVal = Math.max(...withMedia.map(r => r._mediaTrecho), 1);
                chartEl.innerHTML = `
                    <div style="font-size:0.72rem; font-weight:700; color:var(--app-muted); text-transform:uppercase;">Últimas Médias (km/L)</div>
                    <div class="fuel-chart-bars">
                        ${withMedia.map(r => {
                            const pct = Math.max(12, Math.round((r._mediaTrecho / maxVal) * 100));
                            return `
                                <div class="fuel-bar-col">
                                    <span class="fuel-bar-val">${formatNumberBR(r._mediaTrecho, 1)}</span>
                                    <div class="fuel-bar-fill" style="height:${pct}%;"></div>
                                    <span class="fuel-bar-label">${formatDateBR(r.data).slice(0, 5)}</span>
                                </div>`;
                        }).join('')}
                    </div>`;
            } else {
                chartEl.innerHTML = '';
            }
        }

        // Solicitações enviadas de abastecimento
        const fuelSubs = appState.submissions.filter(s => s.tipo === 'ABASTECIMENTO').slice(0, 5);
        if (pendCard && pendList) {
            if (fuelSubs.length > 0) {
                pendCard.style.display = 'block';
                pendList.innerHTML = fuelSubs.map(s => renderSubmissionItem(s)).join('');
            } else {
                pendCard.style.display = 'none';
            }
        }

        if (countEl) countEl.textContent = perf.count;
        if (histEl) {
            if (!perf.enrichedRecords.length) {
                histEl.innerHTML = `<div class="empty-box">Nenhum abastecimento registrado neste período.</div>`;
            } else {
                histEl.innerHTML = perf.enrichedRecords.map(a => {
                    const postoNome = a.postos?.nome || 'Posto não informado';
                    const loc = [a.postos?.cidade || a.cidade_posto, a.postos?.estado || a.estado_posto].filter(Boolean).join('/');
                    const mediaTag = a._mediaTrecho > 0
                        ? `<span class="status-pill pill-blue">${formatNumberBR(a._mediaTrecho, 2)} km/L</span>`
                        : '';
                    return `
                        <div class="feed-item">
                            <div class="feed-top">
                                <div>
                                    <div class="feed-title">${escapeHtml(postoNome)}</div>
                                    <div style="font-size:0.72rem; color:var(--app-muted);">${formatDateBR(a.data)}${a.horario ? ` às ${escapeHtml(String(a.horario).slice(0, 5))}` : ''}${loc ? ` • ${escapeHtml(loc)}` : ''}</div>
                                </div>
                                <div style="text-align:right;">
                                    <strong style="font-size:0.92rem; color:#059669;">${formatMoneyBR(a.valor_total)}</strong>
                                    <div style="margin-top:3px;">${mediaTag}</div>
                                </div>
                            </div>
                            <div class="feed-meta">
                                ⛽ ${escapeHtml(a.tipo_combustivel || 'Combustível')} • <strong>${formatNumberBR(a.litros, 3)} L</strong> (${formatMoneyBR(a.valor_unitario)}/L) • KM <strong>${formatNumberBR(a.km_atual)}</strong>
                            </div>
                        </div>`;
                }).join('');
            }
        }
    }

    // --------------------------------------------------------------------------
    // 7. Aba Financeiro / Valores Recebidos (Condicional)
    // --------------------------------------------------------------------------
    globalScope.setFinPeriod = function (p) {
        appState.finPeriod = p;
        document.querySelectorAll('#finPeriodPills .filter-pill').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.period === p);
        });
        renderFinanceVisibilityAndTab();
    };

    function renderFinanceVisibilityAndTab() {
        const hasPerm = canCondutor('condutor_financeiro', 'view');
        const hasRecords = appState.finRecords && appState.finRecords.length > 0;
        const shouldShow = hasPerm && hasRecords;

        const homeKpi = document.getElementById('kpiHomeFinance');
        const navBtn = document.getElementById('navBtnFinance');
        if (homeKpi) homeKpi.style.display = shouldShow ? 'block' : 'none';
        if (navBtn) navBtn.style.display = shouldShow ? 'flex' : 'none';

        if (!shouldShow) {
            const activeTab = document.querySelector('.app-tab-view.active');
            if (activeTab && activeTab.id === 'tab-financeiro') {
                globalScope.switchCondutorTab('tab-home');
            }
            return;
        }

        // KPI na Home (mês atual pago)
        const todayStr = toISODateLocal(new Date());
        const monthPrefix = todayStr.slice(0, 7);
        const monthRecs = appState.finRecords.filter(r => {
            const dRef = String(r.data_pagamento || r.data_vencimento || '');
            return dRef.startsWith(monthPrefix);
        });
        const monthPaid = monthRecs
            .filter(r => String(r.status || '').toUpperCase() === 'PAGO')
            .reduce((acc, r) => acc + (parseFloat(r.valor_pago || r.valor_total) || 0), 0);
        const monthPending = monthRecs
            .filter(r => String(r.status || '').toUpperCase() !== 'PAGO')
            .reduce((acc, r) => acc + (parseFloat(r.valor_total) || 0), 0);

        const homeVal = document.getElementById('kpiHomeFinanceVal');
        const homeSub = document.getElementById('kpiHomeFinanceSub');
        if (homeVal) homeVal.textContent = formatMoneyBR(monthPaid);
        if (homeSub) homeSub.textContent = monthPending > 0 ? `${formatMoneyBR(monthPending)} previsto(s)` : `${monthRecs.length} lançamento(s) no mês`;

        // Aba Financeiro
        const filtered = filterByPeriod(appState.finRecords, 'data_vencimento', appState.finPeriod);
        const totalPago = filtered
            .filter(r => String(r.status || '').toUpperCase() === 'PAGO')
            .reduce((acc, r) => acc + (parseFloat(r.valor_pago || r.valor_total) || 0), 0);
        const totalPendente = filtered
            .filter(r => String(r.status || '').toUpperCase() !== 'PAGO')
            .reduce((acc, r) => acc + (parseFloat(r.valor_total) || 0), 0);
        const lastPaid = filtered.find(r => String(r.status || '').toUpperCase() === 'PAGO');

        const sumGrid = document.getElementById('finSummaryGrid');
        if (sumGrid) {
            sumGrid.innerHTML = `
                <div class="kv-item"><small>Total Recebido (Pago)</small><strong style="color:#059669; font-size:1rem;">${formatMoneyBR(totalPago)}</strong></div>
                <div class="kv-item"><small>Em Aberto / Previsto</small><strong style="color:#d97706; font-size:1rem;">${formatMoneyBR(totalPendente)}</strong></div>
                <div class="kv-item" style="grid-column:span 2;"><small>Último Pagamento</small><strong>${lastPaid ? `${formatMoneyBR(lastPaid.valor_pago || lastPaid.valor_total)} em ${formatDateBR(lastPaid.data_pagamento || lastPaid.data_vencimento)}` : '--'}</strong></div>
            `;
        }

        const countEl = document.getElementById('finHistoryCount');
        const listEl = document.getElementById('finHistoryList');
        if (countEl) countEl.textContent = filtered.length;
        if (listEl) {
            if (!filtered.length) {
                listEl.innerHTML = `<div class="empty-box">Nenhum lançamento financeiro neste período.</div>`;
            } else {
                listEl.innerHTML = filtered.map(r => {
                    const st = String(r.status || 'PENDENTE').toUpperCase();
                    const pill = st === 'PAGO'
                        ? '<span class="status-pill pill-green">Pago</span>'
                        : (r.data_vencimento && r.data_vencimento < todayStr
                            ? '<span class="status-pill pill-red">Em atraso</span>'
                            : '<span class="status-pill pill-amber">Previsto</span>');
                    const valShow = st === 'PAGO' ? (r.valor_pago || r.valor_total) : r.valor_total;
                    return `
                        <div class="feed-item">
                            <div class="feed-top">
                                <div class="feed-title">${escapeHtml(r.descricao || 'Pagamento')}</div>
                                ${pill}
                            </div>
                            <div class="feed-meta">
                                <div><strong style="color:#0f172a; font-size:0.88rem;">${formatMoneyBR(valShow)}</strong> ${r.forma_pagamento ? `• ${escapeHtml(r.forma_pagamento)}` : ''}</div>
                                <div>Venc: ${formatDateBR(r.data_vencimento)}${r.data_pagamento ? ` • Pago em ${formatDateBR(r.data_pagamento)}` : ''}${r.num_nf ? ` • Doc ${escapeHtml(r.num_nf)}` : ''}</div>
                            </div>
                        </div>`;
                }).join('');
            }
        }
    }

    // --------------------------------------------------------------------------
    // 8. Modais e Ações de Lançamento Manual (Manutenção & Abastecimento)
    // --------------------------------------------------------------------------
    globalScope.switchCondutorTab = function (tabId) {
        document.querySelectorAll('.app-tab-view').forEach(el => el.classList.remove('active'));
        document.querySelectorAll('.bottom-nav-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.tab === tabId);
        });
        const target = document.getElementById(tabId);
        if (target) target.classList.add('active');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        if (globalScope.lucide) globalScope.lucide.createIcons();
    };

    globalScope.notifyLockedModule = function (name) {
        globalScope.switchCondutorTab('tab-checklists');
        showToast(`🔒 ${name}: em breve este módulo estará funcionando!`);
    };

    globalScope.notifyLockedEntry = function (reason) {
        showToast(`🔒 ${reason || 'Recurso bloqueado pela administração.'}`, 3400);
    };

    globalScope.openDocVeiculoModal = function () {
        const v = appState.vehicle;
        const d = appState.driver;
        const body = document.getElementById('modalDocVeiculoBody');
        if (!v || !body) return;

        const docsUrl = v.drive_folder_url || d?.link_documentos || '';
        const fipeVal = v.valor_fipe_mes ? formatMoneyBR(v.valor_fipe_mes) : '--';

        body.innerHTML = `
            <div class="kv-grid" style="margin-bottom:1rem;">
                <div class="kv-item"><small>Placa</small><strong>${escapeHtml(v.placa || '--')}</strong></div>
                <div class="kv-item"><small>Renavam</small><strong>${escapeHtml(v.renavam || '--')}</strong></div>
                <div class="kv-item"><small>Marca / Modelo</small><strong>${escapeHtml([v.marca, v.modelo].filter(Boolean).join(' ') || '--')}</strong></div>
                <div class="kv-item"><small>Ano Fab / Mod</small><strong>${escapeHtml([v.ano_fabricacao, v.ano_modelo].filter(Boolean).join('/') || '--')}</strong></div>
                <div class="kv-item" style="grid-column:span 2;"><small>Chassi</small><strong>${escapeHtml(v.chassi || '--')}</strong></div>
                <div class="kv-item"><small>Nº Motor</small><strong>${escapeHtml(v.numero_motor || '--')}</strong></div>
                <div class="kv-item"><small>Cor / Combustível</small><strong>${escapeHtml([v.cor, v.tipo_combustivel].filter(Boolean).join(' • ') || '--')}</strong></div>
                <div class="kv-item" style="grid-column:span 2;"><small>Proprietário</small><strong>${escapeHtml(v.proprietario || '--')}</strong></div>
                <div class="kv-item" style="grid-column:span 2;"><small>Nome no Documento</small><strong>${escapeHtml(v.nome_documento || '--')}</strong></div>
                <div class="kv-item"><small>CPF / CNPJ Doc.</small><strong>${escapeHtml(v.cpf_cnpj || '--')}</strong></div>
                <div class="kv-item"><small>Código FIPE / Valor</small><strong>${escapeHtml(v.codigo_fipe || '--')} (${fipeVal})</strong></div>
            </div>
            ${docsUrl ? `
                <a href="${escapeHtml(docsUrl)}" target="_blank" rel="noopener noreferrer" class="app-btn app-btn-primary app-btn-full">
                    📂 Abrir Pasta de Documentos no Drive
                </a>` : `<div class="empty-box" style="padding:0.75rem 0;">Nenhum link de documentos anexado para este veículo.</div>`}
        `;
        document.getElementById('modalDocVeiculo').classList.add('open');
    };

    globalScope.closeSheetModal = function (id) {
        const el = document.getElementById(id);
        if (el) el.classList.remove('open');
    };

    globalScope.copyInsuranceSummary = async function () {
        const v = appState.vehicle;
        if (!v) return;
        const tipoSeg = v.tipo_seguro === 'TERCEIRO_RCFV' ? 'Terceiros (RCFV)' : 'Completo';
        const text = [
            `SEGURO VEÍCULO ${v.placa || ''}`,
            `Modelo: ${[v.marca, v.modelo].filter(Boolean).join(' ')}`,
            `Seguradora: ${v.seguradora || '-'}`,
            `Modalidade: ${tipoSeg}`,
            `Apólice: ${v.numero_apolice || '-'}`,
            `Vigência: ${formatDateBR(v.vencimento_seguro)}`,
            `Contato/Corretor: ${v.contato_seguro || v.corretor_seguro || '-'}`
        ].join('\n');

        try {
            await navigator.clipboard.writeText(text);
            showToast('Dados da apólice copiados!');
        } catch (_) {
            showToast('Não foi possível copiar automaticamente.');
        }
    };

    globalScope.openCondutorMaintModal = function () {
        const policy = resolveManualEntryPolicy(
            appState.config?.manutencao_modo,
            canCondutor('condutor_manutencao', 'add'),
            appState.isAdmin
        );
        if (!policy.allowed) {
            showToast(`🔒 ${policy.reason}`);
            return;
        }
        document.getElementById('formCondutorMaint').reset();
        document.getElementById('cm_data').value = toISODateLocal(new Date());
        document.getElementById('cm_km').value = appState.currentKm > 0 ? Math.round(appState.currentKm) : '';
        document.getElementById('cm_servico_id').value = '';
        document.getElementById('cm_oficina_id').value = '';

        const notice = document.getElementById('condutorMaintModeNotice');
        if (notice) {
            notice.innerHTML = policy.mode === 'direto'
                ? `<div class="status-pill pill-green" style="width:100%; justify-content:center; padding:0.45rem;">⚡ Este registro entrará diretamente no histórico oficial</div>`
                : `<div class="status-pill pill-amber" style="width:100%; justify-content:center; padding:0.45rem;">⏳ Este registro será enviado para aprovação do gestor</div>`;
        }
        document.getElementById('modalCondutorMaint').classList.add('open');
    };

    globalScope.openCondutorFuelModal = function () {
        const policy = resolveManualEntryPolicy(
            appState.config?.abastecimento_modo,
            canCondutor('condutor_abastecimento', 'add'),
            appState.isAdmin
        );
        if (!policy.allowed) {
            showToast(`🔒 ${policy.reason}`);
            return;
        }
        const now = new Date();
        document.getElementById('formCondutorFuel').reset();
        document.getElementById('cf_data').value = toISODateLocal(now);
        document.getElementById('cf_horario').value = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
        document.getElementById('cf_km').value = appState.currentKm > 0 ? Math.round(appState.currentKm) : '';
        document.getElementById('cf_posto_id').value = '';
        document.getElementById('cf_categoria_id').value = '';

        if (appState.vehicle?.tipo_combustivel) {
            const combSel = document.getElementById('cf_combustivel');
            const targetNorm = normalizeText(appState.vehicle.tipo_combustivel);
            Array.from(combSel.options).forEach(opt => {
                if (normalizeText(opt.value) === targetNorm) combSel.value = opt.value;
            });
        }

        const notice = document.getElementById('condutorFuelModeNotice');
        if (notice) {
            notice.innerHTML = policy.mode === 'direto'
                ? `<div class="status-pill pill-green" style="width:100%; justify-content:center; padding:0.45rem;">⚡ Este abastecimento entrará diretamente no módulo oficial</div>`
                : `<div class="status-pill pill-amber" style="width:100%; justify-content:center; padding:0.45rem;">⏳ Este abastecimento será enviado para aprovação do gestor</div>`;
        }
        document.getElementById('modalCondutorFuel').classList.add('open');
    };

    globalScope.recalcCondutorFuel = function (sourceField) {
        const lit = parseDecimalBR(document.getElementById('cf_litros')?.value);
        const unitEl = document.getElementById('cf_unitario');
        const totEl = document.getElementById('cf_total');
        const unit = parseDecimalBR(unitEl?.value);
        const tot = parseDecimalBR(totEl?.value);

        if (sourceField === 'total' && lit > 0 && tot > 0 && unitEl) {
            unitEl.value = (tot / lit).toFixed(3).replace('.', ',');
        } else if ((sourceField === 'unitario' || sourceField === 'litros') && lit > 0 && unit > 0 && totEl) {
            totEl.value = (lit * unit).toFixed(2).replace('.', ',');
        } else if (sourceField === 'litros' && lit > 0 && tot > 0 && unitEl) {
            unitEl.value = (tot / lit).toFixed(3).replace('.', ',');
        }
    };

    // Autocomplete para Serviço, Oficina e Posto
    globalScope.filterCondutorAutocomplete = function (prefix) {
        const input = document.getElementById(`${prefix}_search`);
        const listEl = document.getElementById(`${prefix}_list`);
        if (!input || !listEl) return;

        const q = normalizeText(input.value);
        let matches = [];
        if (prefix === 'cm_servico') {
            document.getElementById('cm_servico_id').value = '';
            matches = appState.lookups.servicos
                .filter(s => !q || normalizeText(s.descricao).includes(q))
                .slice(0, 15)
                .map(s => ({ id: s.id, label: s.descricao, acao_id: s.acao_id, tipo_id: s.tipo_id }));
        } else if (prefix === 'cm_oficina') {
            document.getElementById('cm_oficina_id').value = '';
            matches = appState.lookups.oficinas
                .filter(o => !q || normalizeText(o.nome || o.nome_fantasia).includes(q))
                .slice(0, 15)
                .map(o => ({ id: o.id, label: o.nome || o.nome_fantasia || 'Oficina' }));
        } else if (prefix === 'cf_posto') {
            document.getElementById('cf_posto_id').value = '';
            document.getElementById('cf_categoria_id').value = '';
            matches = appState.lookups.postos
                .filter(p => !q || normalizeText(p.nome).includes(q) || normalizeText(p.cidade).includes(q))
                .slice(0, 15)
                .map(p => ({
                    id: p.id,
                    label: `${p.nome}${p.cidade ? ` — ${p.cidade}/${p.estado || ''}` : ''}`,
                    nome: p.nome,
                    cidade: p.cidade || '',
                    estado: p.estado || '',
                    categoria_id: p.categoria_id || ''
                }));
        }

        if (!matches.length) {
            listEl.classList.remove('open');
            listEl.innerHTML = '';
            return;
        }

        listEl.innerHTML = matches.map((m, idx) =>
            `<div class="ac-opt" data-idx="${idx}">${escapeHtml(m.label)}</div>`
        ).join('');
        listEl._matches = matches;
        listEl.querySelectorAll('.ac-opt').forEach(opt => {
            opt.addEventListener('click', () => {
                const chosen = listEl._matches[Number(opt.dataset.idx)];
                if (!chosen) return;
                if (prefix === 'cm_servico') {
                    input.value = chosen.label;
                    document.getElementById('cm_servico_id').value = chosen.id;
                    if (chosen.acao_id) document.getElementById('cm_acao').value = chosen.acao_id;
                    if (chosen.tipo_id) document.getElementById('cm_tipo').value = chosen.tipo_id;
                } else if (prefix === 'cm_oficina') {
                    input.value = chosen.label;
                    document.getElementById('cm_oficina_id').value = chosen.id;
                } else if (prefix === 'cf_posto') {
                    input.value = chosen.nome;
                    document.getElementById('cf_posto_id').value = chosen.id;
                    document.getElementById('cf_categoria_id').value = chosen.categoria_id;
                    if (chosen.cidade) document.getElementById('cf_cidade').value = chosen.cidade;
                    if (chosen.estado) document.getElementById('cf_estado').value = chosen.estado;
                }
                listEl.classList.remove('open');
            });
        });
        listEl.classList.add('open');
    };

    document.addEventListener('click', (e) => {
        if (!e.target.closest('.ac-wrap')) {
            document.querySelectorAll('.ac-list').forEach(el => el.classList.remove('open'));
        }
    });

    globalScope.submitCondutorMaint = async function (e) {
        e.preventDefault();
        const client = getClient();
        if (!client || !appState.vehicle || appState.vehicle._virtualPrestador) return;

        const policy = resolveManualEntryPolicy(
            appState.config?.manutencao_modo,
            canCondutor('condutor_manutencao', 'add'),
            appState.isAdmin
        );
        if (!policy.allowed) {
            showToast(`🔒 ${policy.reason}`);
            return;
        }

        const dataVal = document.getElementById('cm_data').value;
        const kmVal = parseFloat(document.getElementById('cm_km').value) || 0;
        const tipoId = document.getElementById('cm_tipo').value || null;
        const acaoSel = document.getElementById('cm_acao');
        const acaoId = acaoSel?.value || null;
        const acaoNome = acaoSel && acaoSel.selectedIndex > 0 ? acaoSel.options[acaoSel.selectedIndex].text : '';
        const servicoDesc = document.getElementById('cm_servico_search').value.trim();
        const servicoId = document.getElementById('cm_servico_id').value || null;
        const oficinaNome = document.getElementById('cm_oficina_search').value.trim();
        let oficinaId = document.getElementById('cm_oficina_id').value || null;
        if (!oficinaId && oficinaNome) {
            const matchOf = appState.lookups.oficinas.find(o => normalizeText(o.nome || o.nome_fantasia) === normalizeText(oficinaNome));
            if (matchOf) oficinaId = matchOf.id;
        }
        const valorPecas = parseDecimalBR(document.getElementById('cm_pecas').value);
        const valorServ = parseDecimalBR(document.getElementById('cm_servicos').value);
        const total = valorPecas + valorServ;
        const numNf = document.getElementById('cm_nf').value.trim();
        const obs = document.getElementById('cm_obs').value.trim();

        if (!dataVal || !servicoDesc) {
            showToast('Preencha a data e o serviço executado.');
            return;
        }

        const btn = document.getElementById('btnSubmitCondutorMaint');
        const origTxt = btn.textContent;
        btn.disabled = true;
        btn.textContent = 'Salvando...';

        try {
            if (policy.mode === 'direto') {
                const headerPayload = {
                    veiculo_id: appState.vehicle.id,
                    motorista_id: appState.driverKind === 'motorista' ? appState.driver.id : null,
                    data: dataVal,
                    km_atual: kmVal,
                    oficina_id: oficinaId,
                    tipo_id: tipoId,
                    valor_total: total,
                    numero_nf: numNf || null,
                    descricao: [servicoDesc, !oficinaId && oficinaNome ? `Oficina: ${oficinaNome}` : '', obs].filter(Boolean).join(' — '),
                    origem: 'Via App Condutor',
                    status: 'CONCLUIDO',
                    empresa_id: globalScope.currentEmpresaId || null
                };
                const { data: newH, error: hErr } = await client.from('manutencoes').insert([headerPayload]).select().single();
                if (hErr) throw hErr;

                const { error: iErr } = await client.from('manutencao_itens').insert([{
                    manutencao_id: newH.id,
                    servico_id: servicoId,
                    descricao: servicoDesc,
                    acao_id: acaoId,
                    valor_pecas: valorPecas,
                    valor_servicos: valorServ,
                    controle_proxima_troca: 'NENHUMA',
                    possui_garantia: false
                }]);
                if (iErr) throw iErr;

                showToast('✅ Manutenção registrada diretamente!');
            } else {
                const pendingPayload = {
                    tipo: 'MANUTENCAO',
                    status: 'PENDENTE',
                    veiculo_id: appState.vehicle.id,
                    placa: appState.vehicle.placa,
                    motorista_id: appState.driverKind === 'motorista' ? appState.driver.id : null,
                    prestador_id: appState.driverKind === 'prestador' ? appState.driver.id : null,
                    solicitante_email: globalScope.currentUser?.email || '',
                    solicitante_nome: appState.driver?.nome_completo || appState.driver?.nome_prestador || '',
                    data_evento: dataVal,
                    km_atual: kmVal,
                    valor_total: total,
                    resumo: servicoDesc,
                    empresa_id: globalScope.currentEmpresaId || null,
                    payload: {
                        veiculo_id: appState.vehicle.id,
                        motorista_id: appState.driverKind === 'motorista' ? appState.driver.id : null,
                        data: dataVal,
                        km_atual: kmVal,
                        tipo_id: tipoId,
                        acao_id: acaoId,
                        acao_nome: acaoNome,
                        servico_id: servicoId,
                        descricao: servicoDesc,
                        oficina_id: oficinaId,
                        oficina_nome: oficinaNome,
                        valor_pecas: valorPecas,
                        valor_servicos: valorServ,
                        numero_nf: numNf,
                        observacoes: obs
                    }
                };
                const { error } = await client.from('condutor_lancamentos_pendentes').insert([pendingPayload]);
                if (error) throw error;
                showToast('⏳ Manutenção enviada para aprovação da gestão!');
            }

            globalScope.closeSheetModal('modalCondutorMaint');
            await fetchDriverOperationalData();
            renderAllViews();
        } catch (err) {
            showToast('Erro ao salvar: ' + err.message, 4000);
        } finally {
            btn.disabled = false;
            btn.textContent = origTxt;
        }
    };

    globalScope.submitCondutorFuel = async function (e) {
        e.preventDefault();
        const client = getClient();
        if (!client || !appState.vehicle || appState.vehicle._virtualPrestador) return;

        const policy = resolveManualEntryPolicy(
            appState.config?.abastecimento_modo,
            canCondutor('condutor_abastecimento', 'add'),
            appState.isAdmin
        );
        if (!policy.allowed) {
            showToast(`🔒 ${policy.reason}`);
            return;
        }

        const dataVal = document.getElementById('cf_data').value;
        const horario = normalizeFuelTime(document.getElementById('cf_horario').value);
        const kmVal = parseFloat(document.getElementById('cf_km').value) || 0;
        const combustivel = document.getElementById('cf_combustivel').value;
        const litros = parseDecimalBR(document.getElementById('cf_litros').value);
        const total = parseDecimalBR(document.getElementById('cf_total').value);
        let unitario = parseDecimalBR(document.getElementById('cf_unitario').value);
        if (!(unitario > 0) && litros > 0 && total > 0) {
            unitario = Number((total / litros).toFixed(3));
        }

        const postoNome = document.getElementById('cf_posto_search').value.trim();
        let postoId = document.getElementById('cf_posto_id').value || null;
        let catId = document.getElementById('cf_categoria_id').value || null;
        if (!postoId && postoNome) {
            const matchPost = appState.lookups.postos.find(p => normalizeText(p.nome) === normalizeText(postoNome));
            if (matchPost) {
                postoId = matchPost.id;
                catId = matchPost.categoria_id || null;
            }
        }
        const cidade = document.getElementById('cf_cidade').value.trim();
        const estado = document.getElementById('cf_estado').value.trim().toUpperCase();
        const obs = document.getElementById('cf_obs').value.trim();

        if (!isValidFuelTime(horario)) {
            showToast('Horário inválido. Informe HH:MM ou HH:MM:SS (ex: 14:35 ou 14:35:22).');
            return;
        }
        if (!(litros > 0) || !(total > 0)) {
            showToast('Informe Quantidade (L/m³) e Valor Total maiores que zero.');
            return;
        }

        const btn = document.getElementById('btnSubmitCondutorFuel');
        const origTxt = btn.textContent;
        btn.disabled = true;
        btn.textContent = 'Salvando...';

        try {
            if (policy.mode === 'direto') {
                const newId = (globalScope.crypto && globalScope.crypto.randomUUID)
                    ? globalScope.crypto.randomUUID()
                    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
                const obsFinal = [
                    '[Via App Condutor]',
                    !postoId && postoNome ? `Posto: ${postoNome}` : '',
                    obs
                ].filter(Boolean).join(' ');

                const fuelPayload = {
                    id: newId,
                    veiculo_id: appState.vehicle.id,
                    motorista_id: appState.driverKind === 'motorista' ? appState.driver.id : null,
                    data: dataVal,
                    horario,
                    km_atual: kmVal,
                    litros,
                    valor_unitario: unitario,
                    valor_subtotal: total,
                    valor_desconto: 0,
                    valor_total: total,
                    posto_id: postoId,
                    categoria_id: catId,
                    cidade_posto: cidade || null,
                    estado_posto: estado || null,
                    tipo_combustivel: combustivel,
                    observacoes: obsFinal,
                    importacao_id: null,
                    empresa_id: globalScope.currentEmpresaId || null
                };
                const { error } = await client.from('abastecimentos').insert([fuelPayload]);
                if (error) throw error;

                showToast('✅ Abastecimento lançado diretamente!');
            } else {
                const pendingPayload = {
                    tipo: 'ABASTECIMENTO',
                    status: 'PENDENTE',
                    veiculo_id: appState.vehicle.id,
                    placa: appState.vehicle.placa,
                    motorista_id: appState.driverKind === 'motorista' ? appState.driver.id : null,
                    prestador_id: appState.driverKind === 'prestador' ? appState.driver.id : null,
                    solicitante_email: globalScope.currentUser?.email || '',
                    solicitante_nome: appState.driver?.nome_completo || appState.driver?.nome_prestador || '',
                    data_evento: dataVal,
                    km_atual: kmVal,
                    valor_total: total,
                    resumo: `${postoNome || 'Abastecimento'} (${formatNumberBR(litros, 3)} L)`,
                    empresa_id: globalScope.currentEmpresaId || null,
                    payload: {
                        veiculo_id: appState.vehicle.id,
                        motorista_id: appState.driverKind === 'motorista' ? appState.driver.id : null,
                        data: dataVal,
                        horario,
                        km_atual: kmVal,
                        litros,
                        valor_unitario: unitario,
                        valor_subtotal: total,
                        valor_desconto: 0,
                        valor_total: total,
                        posto_id: postoId,
                        posto_nome: postoNome,
                        categoria_id: catId,
                        cidade_posto: cidade,
                        estado_posto: estado,
                        tipo_combustivel: combustivel,
                        observacoes: obs
                    }
                };
                const { error } = await client.from('condutor_lancamentos_pendentes').insert([pendingPayload]);
                if (error) throw error;
                showToast('⏳ Abastecimento enviado para aprovação da gestão!');
            }

            globalScope.closeSheetModal('modalCondutorFuel');
            await fetchDriverOperationalData();
            renderAllViews();
        } catch (err) {
            showToast('Erro ao salvar: ' + err.message, 4000);
        } finally {
            btn.disabled = false;
            btn.textContent = origTxt;
        }
    };

    globalScope.handleCondutorLogout = async function () {
        if (!confirm('Deseja sair da sua conta?')) return;
        const client = getClient();
        if (client) {
            await client.auth.signOut();
        }
        globalScope.location.href = 'login.html';
    };
})(typeof window !== 'undefined' ? window : globalThis);
