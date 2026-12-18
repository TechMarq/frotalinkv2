// ==============================================================================
//  consulta-frota.js — Painel Público de Consulta Rápida da Frota
//  Somente leitura via RPC SECURITY DEFINER (get_frota_consulta_publica)
// ==============================================================================
(function () {
    'use strict';

    const THEME_KEY = 'frotalink_consulta_theme';
    let supabaseClient = null;
    let currentToken = '';
    let allVehicles = [];
    let activeFuelFilter = 'ALL';
    let searchQuery = '';
    let selectedVehicle = null;
    let toastTimer = null;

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
            .toUpperCase()
            .trim();
    }

    function parseFuels(raw) {
        const str = String(raw || '').trim();
        if (!str) return [];
        const parts = str.split(',').map(s => s.trim()).filter(Boolean);
        return Array.from(new Set(parts.map(p => p.toUpperCase())));
    }

    function getFuelMeta(fuelName) {
        const t = normalizeText(fuelName);
        if (t.includes('GAS NATURAL') || t === 'GNV') {
            return { cls: 'cf-fuel-gnv', icon: 'wind' };
        }
        if (t.includes('GASOLINA')) {
            return { cls: 'cf-fuel-gasolina', icon: 'flame' };
        }
        if (t.includes('DIESEL')) {
            return { cls: 'cf-fuel-diesel', icon: 'fuel' };
        }
        if (t.includes('ETANOL') || t.includes('ALCOOL')) {
            return { cls: 'cf-fuel-etanol', icon: 'droplets' };
        }
        if (t.includes('FLEX')) {
            return { cls: 'cf-fuel-flex', icon: 'layers' };
        }
        if (t.includes('ELETRIC') || t.includes('HIBRID')) {
            return { cls: 'cf-fuel-eletrico', icon: 'zap' };
        }
        return { cls: 'cf-fuel-outro', icon: 'fuel' };
    }

    function renderFuelTags(raw, large) {
        const fuels = parseFuels(raw);
        if (fuels.length === 0) {
            return `<span class="cf-fuel-tag cf-fuel-outro${large ? ' is-lg' : ''}"><i data-lucide="help-circle"></i> Não informado</span>`;
        }
        return fuels.map(f => {
            const meta = getFuelMeta(f);
            return `<span class="cf-fuel-tag ${meta.cls}${large ? ' is-lg' : ''}"><i data-lucide="${meta.icon}"></i> ${escapeHtml(f)}</span>`;
        }).join('');
    }

    function formatDateBR(dateStr) {
        if (!dateStr) return 'Não informado';
        const raw = String(dateStr).trim().slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
            const [y, m, d] = raw.split('-');
            return `${d}/${m}/${y}`;
        }
        return raw;
    }

    function getInsuranceStatus(vencStr) {
        if (!vencStr) {
            return { cls: 'cf-ins-none', icon: 'shield-question', label: 'Seguro não informado', dateText: 'Não informado' };
        }
        const raw = String(vencStr).trim().slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
            return { cls: 'cf-ins-none', icon: 'shield', label: raw, dateText: raw };
        }
        const [y, m, d] = raw.split('-').map(Number);
        const target = new Date(y, m - 1, d);
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const diffDays = Math.ceil((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
        const dateText = formatDateBR(raw);

        if (diffDays < 0) {
            return { cls: 'cf-ins-danger', icon: 'shield-alert', label: `Vencido há ${Math.abs(diffDays)}d`, dateText };
        }
        if (diffDays === 0) {
            return { cls: 'cf-ins-warn', icon: 'shield-alert', label: 'Vence hoje', dateText };
        }
        if (diffDays <= 30) {
            return { cls: 'cf-ins-warn', icon: 'shield-alert', label: `Vence em ${diffDays}d`, dateText };
        }
        return { cls: 'cf-ins-ok', icon: 'shield-check', label: 'Seguro vigente', dateText };
    }

    function maskPhone(raw) {
        const digits = String(raw || '').replace(/\D/g, '');
        if (!digits) return '';
        if (digits.length === 11 && digits.startsWith('0800')) {
            return `${digits.slice(0, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`;
        }
        if (digits.length === 11 && (digits.startsWith('0300') || digits.startsWith('4004'))) {
            return `${digits.slice(0, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`;
        }
        if (digits.length === 11) {
            return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
        }
        if (digits.length === 10) {
            return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
        }
        return String(raw).trim();
    }

    function formatYear(v) {
        const af = v.ano_fabricacao || '';
        const am = v.ano_modelo || '';
        if (af && am) return `${af}/${am}`;
        return String(am || af || '');
    }

    function formatModel(v) {
        return `${v.marca || ''} ${v.modelo || ''}`.trim() || 'Modelo não informado';
    }

    function formatTipoSeguro(val) {
        const raw = String(val || '').trim();
        if (!raw) return 'Não informado';
        const up = raw.toUpperCase();
        if (up === 'SEGURO COMPLETO') return 'Seguro Completo';
        if (up === 'TERCEIROS') return 'Terceiros';
        if (up === 'ROUBO E FURTO') return 'Roubo e Furto';
        return raw;
    }

    function showToast(msg) {
        const el = document.getElementById('cfToast');
        if (!el) return;
        el.textContent = msg;
        el.classList.add('show');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
    }

    function copyText(text, label) {
        const value = String(text || '').trim();
        if (!value || value === '-') {
            showToast('Nada para copiar.');
            return;
        }
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            navigator.clipboard.writeText(value).then(() => {
                showToast(`${label} copiado!`);
            }).catch(() => fallbackCopy(value, label));
        } else {
            fallbackCopy(value, label);
        }
    }

    function fallbackCopy(value, label) {
        try {
            const ta = document.createElement('textarea');
            ta.value = value;
            ta.setAttribute('readonly', '');
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            document.body.removeChild(ta);
            showToast(`${label} copiado!`);
        } catch (_) {
            showToast('Não foi possível copiar.');
        }
    }

    function applyTheme(themeId) {
        const valid = themeId === 'dark' ? 'dark' : 'green_pastel';
        document.documentElement.setAttribute('data-theme', valid);
        localStorage.setItem(THEME_KEY, valid);
        const meta = document.getElementById('cfThemeColorMeta');
        if (meta) meta.setAttribute('content', valid === 'dark' ? '#0f172a' : '#2d9e6b');
        const btn = document.getElementById('cfThemeToggleBtn');
        if (btn) {
            btn.innerHTML = `<i data-lucide="${valid === 'dark' ? 'sun' : 'moon'}"></i>`;
            btn.title = valid === 'dark' ? 'Mudar para Clean Verde' : 'Mudar para Tema Escuro';
        }
        if (window.lucide) window.lucide.createIcons();
    }

    function setStateView(mode) {
        const loading = document.getElementById('cfLoadingState');
        const invalid = document.getElementById('cfInvalidState');
        const empty = document.getElementById('cfEmptyState');
        const list = document.getElementById('cfVehiclesList');
        const controls = document.getElementById('cfControlsSection');

        if (loading) loading.style.display = mode === 'loading' ? 'flex' : 'none';
        if (invalid) invalid.style.display = mode === 'invalid' ? 'flex' : 'none';
        if (empty) empty.style.display = mode === 'empty' ? 'flex' : 'none';
        if (list) list.style.display = mode === 'list' ? 'flex' : 'none';
        if (controls) controls.style.display = (mode === 'list' || mode === 'empty') ? 'flex' : 'none';
    }

    function showInvalid(title, msg) {
        const t = document.getElementById('cfInvalidTitle');
        const m = document.getElementById('cfInvalidMsg');
        const sub = document.getElementById('cfVehicleCountText');
        if (t) t.textContent = title;
        if (m) m.textContent = msg;
        if (sub) sub.textContent = 'Acesso bloqueado';
        setStateView('invalid');
        if (window.lucide) window.lucide.createIcons();
    }

    function renderFuelFilterChips() {
        const container = document.getElementById('cfFuelFilters');
        if (!container) return;

        const counts = new Map();
        allVehicles.forEach(v => {
            parseFuels(v.tipo_combustivel).forEach(f => {
                counts.set(f, (counts.get(f) || 0) + 1);
            });
        });

        const sortedFuels = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
        const chips = [
            `<button type="button" class="cf-chip${activeFuelFilter === 'ALL' ? ' active' : ''}" onclick="window.cfSetFuelFilter('ALL')">Todos <span class="cf-chip-count">${allVehicles.length}</span></button>`
        ];
        sortedFuels.forEach(([fuel, count]) => {
            const safeAttr = escapeHtml(fuel).replace(/'/g, '&#39;');
            chips.push(
                `<button type="button" class="cf-chip${activeFuelFilter === fuel ? ' active' : ''}" onclick="window.cfSetFuelFilter('${safeAttr}')">${escapeHtml(fuel)} <span class="cf-chip-count">${count}</span></button>`
            );
        });
        container.innerHTML = chips.join('');
    }

    function getFilteredVehicles() {
        const qNorm = normalizeText(searchQuery);
        const qPlate = qNorm.replace(/[^A-Z0-9]/g, '');

        return allVehicles.filter(v => {
            if (activeFuelFilter !== 'ALL') {
                const fuels = parseFuels(v.tipo_combustivel);
                if (!fuels.includes(activeFuelFilter)) return false;
            }
            if (!qNorm) return true;

            const placa = normalizeText(v.placa);
            const placaClean = placa.replace(/[^A-Z0-9]/g, '');
            const model = normalizeText(formatModel(v));
            const chassi = normalizeText(v.chassi);
            const seg = normalizeText(v.seguradora);

            return (
                placa.includes(qNorm) ||
                (qPlate && placaClean.includes(qPlate)) ||
                model.includes(qNorm) ||
                chassi.includes(qNorm) ||
                seg.includes(qNorm)
            );
        });
    }

    function renderVehicles() {
        const listEl = document.getElementById('cfVehiclesList');
        const countEl = document.getElementById('cfVehicleCountText');
        if (!listEl) return;

        const filtered = getFilteredVehicles();
        if (countEl) {
            if (filtered.length === allVehicles.length) {
                countEl.textContent = `${allVehicles.length} ${allVehicles.length === 1 ? 'veículo ativo' : 'veículos ativos'}`;
            } else {
                countEl.textContent = `${filtered.length} de ${allVehicles.length} veículos`;
            }
        }

        if (filtered.length === 0) {
            setStateView('empty');
            if (window.lucide) window.lucide.createIcons();
            return;
        }

        listEl.innerHTML = filtered.map(v => {
            const year = formatYear(v);
            const model = formatModel(v);
            const ins = getInsuranceStatus(v.vencimento_seguro);
            const segLabel = v.seguradora ? escapeHtml(v.seguradora) : 'Sem seguradora';
            const placaSafe = escapeHtml(v.placa || '-');
            const idx = allVehicles.indexOf(v);

            return `
                <button type="button" class="cf-card" onclick="window.cfOpenDetail(${idx})">
                    <div class="cf-card-top">
                        <div style="min-width:0; display:flex; flex-direction:column; gap:0.28rem;">
                            <div class="cf-plate-wrap">
                                <span class="cf-plate">${placaSafe}</span>
                                ${year ? `<span class="cf-year">${escapeHtml(year)}</span>` : ''}
                            </div>
                            <div class="cf-model">${escapeHtml(model)}</div>
                        </div>
                        <i data-lucide="chevron-right" class="cf-card-chevron"></i>
                    </div>
                    <div class="cf-fuel-row">
                        ${renderFuelTags(v.tipo_combustivel, false)}
                    </div>
                    <div class="cf-card-footer">
                        <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${segLabel}</span>
                        <span class="cf-ins-status ${ins.cls}">
                            <i data-lucide="${ins.icon}"></i> ${escapeHtml(ins.label)}
                        </span>
                    </div>
                </button>
            `;
        }).join('');

        setStateView('list');
        if (window.lucide) window.lucide.createIcons();
    }

    function openDetail(idx) {
        const v = allVehicles[idx];
        if (!v) return;
        selectedVehicle = v;

        const modal = document.getElementById('cfDetailModal');
        const plateEl = document.getElementById('cfDetailPlate');
        const modelEl = document.getElementById('cfDetailModel');
        const bodyEl = document.getElementById('cfDetailBody');
        if (!modal || !bodyEl) return;

        const year = formatYear(v);
        const model = formatModel(v);
        const ins = getInsuranceStatus(v.vencimento_seguro);
        const chassi = String(v.chassi || '').trim();
        const apolice = String(v.numero_apolice || '').trim();
        const contatoRaw = String(v.contato_seguro || '').trim();
        const contatoDigits = contatoRaw.replace(/\D/g, '');
        const contatoFormatted = maskPhone(contatoRaw);
        const tipoSeguro = formatTipoSeguro(v.tipo_seguro);

        if (plateEl) plateEl.textContent = v.placa || '-';
        if (modelEl) modelEl.textContent = year ? `${model} · ${year}` : model;

        bodyEl.innerHTML = `
            <div class="cf-section">
                <div class="cf-section-title"><i data-lucide="fuel"></i> Combustível Permitido</div>
                <div class="cf-fuel-row">
                    ${renderFuelTags(v.tipo_combustivel, true)}
                </div>
            </div>

            <div class="cf-section">
                <div class="cf-section-title"><i data-lucide="car"></i> Identificação do Veículo</div>
                <div class="cf-detail-row">
                    <div class="cf-detail-info">
                        <span class="cf-detail-label">Placa</span>
                        <span class="cf-detail-value is-mono">${escapeHtml(v.placa || '-')}</span>
                    </div>
                    <button type="button" class="cf-copy-btn" onclick="window.cfCopyValue('placa')">
                        <i data-lucide="copy"></i> Copiar
                    </button>
                </div>
                <div class="cf-detail-row">
                    <div class="cf-detail-info">
                        <span class="cf-detail-label">Chassi</span>
                        <span class="cf-detail-value is-mono">${escapeHtml(chassi || 'Não informado')}</span>
                    </div>
                    ${chassi ? `<button type="button" class="cf-copy-btn" onclick="window.cfCopyValue('chassi')"><i data-lucide="copy"></i> Copiar</button>` : ''}
                </div>
            </div>

            <div class="cf-section">
                <div class="cf-section-title"><i data-lucide="shield-check"></i> Dados do Seguro</div>
                <div class="cf-detail-row">
                    <div class="cf-detail-info">
                        <span class="cf-detail-label">Vigência / Status</span>
                        <span class="cf-detail-value">${escapeHtml(ins.dateText)}</span>
                    </div>
                    <span class="cf-ins-status ${ins.cls}"><i data-lucide="${ins.icon}"></i> ${escapeHtml(ins.label)}</span>
                </div>
                <div class="cf-detail-row">
                    <div class="cf-detail-info">
                        <span class="cf-detail-label">Tipo de Seguro</span>
                        <span class="cf-detail-value">${escapeHtml(tipoSeguro)}</span>
                    </div>
                </div>
                <div class="cf-detail-row">
                    <div class="cf-detail-info">
                        <span class="cf-detail-label">Seguradora</span>
                        <span class="cf-detail-value">${escapeHtml(v.seguradora || 'Não informada')}</span>
                    </div>
                </div>
                <div class="cf-detail-row">
                    <div class="cf-detail-info">
                        <span class="cf-detail-label">Nº Apólice</span>
                        <span class="cf-detail-value is-mono">${escapeHtml(apolice || 'Não informada')}</span>
                    </div>
                    ${apolice ? `<button type="button" class="cf-copy-btn" onclick="window.cfCopyValue('apolice')"><i data-lucide="copy"></i> Copiar</button>` : ''}
                </div>
                <div class="cf-detail-row">
                    <div class="cf-detail-info">
                        <span class="cf-detail-label">Contato 0800 / Assistência</span>
                        <span class="cf-detail-value is-mono">${escapeHtml(contatoFormatted || 'Não informado')}</span>
                    </div>
                    ${contatoDigits ? `<button type="button" class="cf-copy-btn" onclick="window.cfCopyValue('contato')"><i data-lucide="copy"></i> Copiar</button>` : ''}
                </div>
                ${contatoDigits ? `
                    <a href="tel:${escapeHtml(contatoDigits)}" class="cf-btn cf-btn-call">
                        <i data-lucide="phone-call"></i> Ligar Agora (${escapeHtml(contatoFormatted)})
                    </a>
                ` : ''}
            </div>
        `;

        modal.classList.add('active');
        modal.setAttribute('aria-hidden', 'false');
        document.body.style.overflow = 'hidden';
        if (window.lucide) window.lucide.createIcons();
    }

    function closeDetail() {
        const modal = document.getElementById('cfDetailModal');
        if (modal) {
            modal.classList.remove('active');
            modal.setAttribute('aria-hidden', 'true');
        }
        document.body.style.overflow = '';
    }

    async function loadVehicles() {
        const refreshBtn = document.getElementById('cfRefreshBtn');
        if (refreshBtn) refreshBtn.classList.add('is-spinning');
        setStateView('loading');

        try {
            if (!currentToken) {
                showInvalid(
                    'Link Incompleto',
                    'Falta o código de acesso no endereço. Abra exatamente o link enviado pelo responsável pela frota.'
                );
                return;
            }
            if (!supabaseClient) {
                throw new Error('Serviço de consulta indisponível no momento.');
            }

            const { data, error } = await supabaseClient.rpc('get_frota_consulta_publica', {
                p_token: currentToken
            });

            if (error) throw error;
            if (!data || data.valid !== true) {
                showInvalid(
                    'Link Inválido ou Pausado',
                    'Este link de consulta não está ativo. Solicite um link atualizado ao responsável pela frota.'
                );
                return;
            }

            if (data.titulo) {
                const titleEl = document.getElementById('cfHeaderTitle');
                if (titleEl) titleEl.textContent = data.titulo;
            }

            allVehicles = Array.isArray(data.veiculos) ? data.veiculos : [];
            if (activeFuelFilter !== 'ALL') {
                const stillExists = allVehicles.some(v => parseFuels(v.tipo_combustivel).includes(activeFuelFilter));
                if (!stillExists) activeFuelFilter = 'ALL';
            }

            const updEl = document.getElementById('cfLastUpdated');
            if (updEl && data.atualizado_em) {
                const dt = new Date(data.atualizado_em);
                if (!isNaN(dt.getTime())) {
                    updEl.textContent = `Atualizado às ${dt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
                }
            }

            renderFuelFilterChips();
            renderVehicles();
        } catch (err) {
            console.error('[ConsultaFrota] Erro ao carregar:', err);
            showInvalid(
                'Não foi possível carregar',
                'Verifique sua conexão com a internet e tente novamente em instantes.'
            );
        } finally {
            if (refreshBtn) refreshBtn.classList.remove('is-spinning');
        }
    }

    // API Global da Página
    window.cfToggleTheme = () => {
        const current = document.documentElement.getAttribute('data-theme');
        applyTheme(current === 'dark' ? 'green_pastel' : 'dark');
    };

    window.cfReload = () => loadVehicles();

    window.cfSetFuelFilter = (fuel) => {
        activeFuelFilter = fuel || 'ALL';
        renderFuelFilterChips();
        renderVehicles();
    };

    window.cfClearSearch = () => {
        searchQuery = '';
        const inp = document.getElementById('cfSearchInput');
        const clr = document.getElementById('cfClearSearch');
        if (inp) {
            inp.value = '';
            inp.focus();
        }
        if (clr) clr.style.display = 'none';
        renderVehicles();
    };

    window.cfResetFilters = () => {
        activeFuelFilter = 'ALL';
        searchQuery = '';
        const inp = document.getElementById('cfSearchInput');
        const clr = document.getElementById('cfClearSearch');
        if (inp) inp.value = '';
        if (clr) clr.style.display = 'none';
        renderFuelFilterChips();
        renderVehicles();
    };

    window.cfOpenDetail = (idx) => openDetail(idx);
    window.cfCloseDetail = () => closeDetail();

    window.cfCopyValue = (field) => {
        if (!selectedVehicle) return;
        if (field === 'placa') copyText(selectedVehicle.placa, 'Placa');
        else if (field === 'chassi') copyText(selectedVehicle.chassi, 'Chassi');
        else if (field === 'apolice') copyText(selectedVehicle.numero_apolice, 'Apólice');
        else if (field === 'contato') copyText(maskPhone(selectedVehicle.contato_seguro), 'Contato');
    };

    window.cfCopySummary = () => {
        if (!selectedVehicle) return;
        const v = selectedVehicle;
        const ins = getInsuranceStatus(v.vencimento_seguro);
        const year = formatYear(v);
        const model = formatModel(v);
        const summary = [
            `🚗 *${v.placa || '-'}* · ${model}${year ? ` (${year})` : ''}`,
            `⛽ *Combustível:* ${parseFuels(v.tipo_combustivel).join(', ') || 'Não informado'}`,
            `🔢 *Chassi:* ${v.chassi || 'Não informado'}`,
            `🛡️ *Seguro:* ${formatTipoSeguro(v.tipo_seguro)}`,
            `🏢 *Seguradora:* ${v.seguradora || 'Não informada'}`,
            `📞 *Contato:* ${maskPhone(v.contato_seguro) || 'Não informado'}`,
            `📄 *Apólice:* ${v.numero_apolice || 'Não informada'}`,
            `📅 *Vigência:* ${ins.dateText} (${ins.label})`
        ].join('\n');
        copyText(summary, 'Resumo');
    };

    function init() {
        applyTheme(localStorage.getItem(THEME_KEY) || 'green_pastel');
        currentToken = (new URLSearchParams(window.location.search).get('k') || '').trim();

        if (window.supabase && typeof SUPABASE_URL !== 'undefined' && typeof SUPABASE_KEY !== 'undefined') {
            supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
                auth: { persistSession: false, autoRefreshToken: false }
            });
        }

        const searchInput = document.getElementById('cfSearchInput');
        const clearBtn = document.getElementById('cfClearSearch');
        if (searchInput) {
            searchInput.addEventListener('input', (e) => {
                searchQuery = e.target.value || '';
                if (clearBtn) clearBtn.style.display = searchQuery ? 'inline-flex' : 'none';
                renderVehicles();
            });
        }

        const modal = document.getElementById('cfDetailModal');
        if (modal) {
            modal.addEventListener('click', (e) => {
                if (e.target === modal) closeDetail();
            });
        }

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') closeDetail();
        });

        loadVehicles();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
