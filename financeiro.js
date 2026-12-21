/**
 * 💰 Módulo Financeiro FrotaLink
 * Gestão de Contas a Pagar, Receber, Fluxo de Caixa e DRE
 */

// --- Configuração Supabase (Reutilizando do app.js) ---
let supabaseClient = null;

// --- Estado Global ---
const state = {
    lancamentos: [],
    transferencias: [],
    contas: [],
    categorias: [],
    centrosCusto: [],
    fornecedores: [],
    clientes: [],
    motoristasFrota: [],
    funcionariosDP: [],
    prestadoresComercial: [],
    favorecidoFiltroTipo: 'ALL',
    formasPagamento: [],
    especiesNota: [],
    veiculos: [],
    veiculosMap: {},
    compraPlacasMap: {},
    compraNotasMap: {},
    finItensPlacasMap: {},
    periodoFluxo: new Date(),
    filtros: {
        PAGAR: { status: 'UNPAID', busca: '', fornecedor: '', categoria: '', origem: '', periodoTipo: 'VENCIMENTO', periodo: '', dataIni: '', dataFim: '' },
        RECEBER: { status: 'UNPAID', busca: '', fornecedor: '', categoria: '', origem: '', periodoTipo: 'VENCIMENTO', periodo: '', dataIni: '', dataFim: '' }
    },
    sort: {
        PAGAR: { key: 'data_vencimento', dir: 'asc' },
        RECEBER: { key: 'data_vencimento', dir: 'asc' }
    },
    adminMode: true,
    importedXmlCnpj: ""
};

// --- Paginação do Módulo Financeiro (Alinhada com Compras) ---
let currentPagePagar = 1;
let currentPageReceber = 1;
let currentPageFhist = 1;
const financialPageSize = 50;

// --- Helper de Data Local (Seguro contra fuso horário UTC) ---
function getLocalDateStr(d = new Date()) {
    if (!d) return '';
    if (typeof d === 'string') {
        const clean = d.split('T')[0].trim();
        if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
        d = new Date(d);
    }
    if (isNaN(d.getTime())) return '';
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}
window.getLocalDateStr = getLocalDateStr;

// --- Inicialização ---
document.addEventListener('DOMContentLoaded', async () => {
    if (typeof window.showLoader === 'function') window.showLoader();
    try {
        initSupabase();
        await loadInitialData();
        renderAll();
        setupEventListeners();
        setupSearchableInputs();
        
        // Abrir aba específica pelo hash da URL (ex: financeiro.html#pagar)
        const hash = window.location.hash.replace('#', '');
        if (hash && ['dashboard', 'pagar', 'receber', 'fluxo', 'conciliacao', 'config'].includes(hash)) {
            switchMainTab(hash);
        }
        
        if (window.lucide) lucide.createIcons();
    } catch (err) {
        console.error("❌ Erro durante a inicialização do módulo financeiro:", err);
    } finally {
        if (typeof window.hideLoader === 'function') window.hideLoader();
    }
});

function setupSearchableInputs() {
    const input = document.getElementById('entryCategoriaName');
    const hidden = document.getElementById('entryCategoriaId');
    if (input && hidden) {
        input.addEventListener('input', () => {
            const val = input.value;
            const match = state.categorias.find(c => `${c.codigo} - ${c.nome}` === val);
            hidden.value = match ? match.id : '';
        });
    }

    const inputEntidade = document.getElementById('entryEntidadeSearch');
    if (inputEntidade) {
        inputEntidade.addEventListener('change', () => {
            const val = inputEntidade.value.trim();
            if (val) {
                window.selectFinEntidade(val, inputEntidade);
            }
        });
    }
}

function initSupabase() {
    try {
        if (typeof supabase !== 'undefined') {
            supabaseClient = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
            console.log('Financeiro: Supabase ok');
        }
    } catch (e) {
        console.error('Erro Supabase:', e);
    }
}

// Helper unificado para obter o número da NF/Documento (do Financeiro, de Compras ou extraído da Descrição)
function getLancamentoNumNF(l) {
    if (!l) return '';
    // 1. Já informado no campo específico da tabela fin_lancamentos
    if (l.num_nf && String(l.num_nf).trim()) {
        const nfStr = String(l.num_nf).trim();
        if (nfStr.toUpperCase() !== 'NULL' && nfStr.toUpperCase() !== 'UNDEFINED') {
            return nfStr;
        }
    }
    // 2. Vindo de compra vinculada (state.compraNotasMap)
    if (l.compra_id && state.compraNotasMap && state.compraNotasMap[l.compra_id]) {
        return state.compraNotasMap[l.compra_id];
    }
    // 3. Extrair da descrição (ex: "Referente NF 11402/1842", "NF: 11402", "Doc: 12345", "NF 227062")
    if (l.descricao) {
        const m = l.descricao.match(/(?:NF[\/Doc]*|Nota\s+Fiscal|Doc(?:\.|\:|\s))\s*[:#-]?\s*([A-Za-z0-9\/\-\.]+)/i);
        if (m && m[1]) {
            const clean = m[1].replace(/[\(\),;].*$/, '').trim();
            if (clean && clean.toUpperCase() !== 'MANUAL' && clean.toUpperCase() !== 'S/N' && clean.toUpperCase() !== 'NULL') {
                return clean;
            }
        }
    }
    // 4. Extrair de observações se houver menção
    if (l.observacoes) {
        const mObs = l.observacoes.match(/(?:NF[\/Doc]*|Nota\s+Fiscal|Doc(?:\.|\:|\s))\s*[:#-]?\s*([A-Za-z0-9\/\-\.]+)/i);
        if (mObs && mObs[1]) {
            const clean = mObs[1].replace(/[\(\),;].*$/, '').trim();
            if (clean && clean.toUpperCase() !== 'MANUAL' && clean.toUpperCase() !== 'S/N') {
                return clean;
            }
        }
    }
    return '';
}
window.getLancamentoNumNF = getLancamentoNumNF;

// --- Busca paginada completa (sem truncamento no limite de 1.000 linhas do Supabase) ---
async function fetchAllFinLancamentosPaginated() {
    if (!supabaseClient) return null;
    let all = [];
    let from = 0;
    const step = 1000;
    while (true) {
        const { data, error } = await supabaseClient
            .from('fin_lancamentos')
            .select('*')
            .order('data_vencimento', { ascending: false })
            .range(from, from + step - 1);
        if (error) {
            console.error('Financeiro: Erro ao buscar lançamentos paginados:', error);
            return null;
        }
        if (!data || data.length === 0) break;
        all = all.concat(data);
        if (data.length < step) break;
        from += step;
    }
    return all;
}

async function fetchAllFinTransferenciasPaginated() {
    if (!supabaseClient) return null;
    const fetchFrom = async (tableOrView) => {
        let all = [];
        let from = 0;
        const step = 1000;
        while (true) {
            const { data, error } = await supabaseClient
                .from(tableOrView)
                .select('*')
                .order('data_transferencia', { ascending: false })
                .range(from, from + step - 1);
            if (error) return { error, data: null };
            if (!data || data.length === 0) break;
            all = all.concat(data);
            if (data.length < step) break;
            from += step;
        }
        return { error: null, data: all };
    };

    const viewRes = await fetchFrom('view_transferencias_detalhada');
    if (!viewRes.error) return viewRes.data;

    console.warn('Financeiro: Fallback para fin_transferencias_bancarias:', viewRes.error.message);
    const tableRes = await fetchFrom('fin_transferencias_bancarias');
    if (!tableRes.error) return tableRes.data;

    console.error('Financeiro: Erro ao buscar transferências paginadas:', tableRes.error);
    return null;
}

/**
 * Recalcula e sincroniza o saldo_atual real de cada conta bancária a partir do histórico completo:
 * saldo_inicial + recebimentos liquidados - pagamentos liquidados + transferências recebidas - transferências enviadas.
 */
async function syncBankBalancesFromHistory(persistToDb = true) {
    const contas = state.contas || [];
    if (!contas.length) return;
    if (!Array.isArray(state.lancamentos) || !Array.isArray(state.transferencias)) return;

    const saldos = {};
    contas.forEach(c => {
        saldos[c.id] = parseFloat(c.saldo_inicial) || 0;
    });

    (state.lancamentos || []).forEach(l => {
        if (!l.conta_bancaria_id || saldos[l.conta_bancaria_id] === undefined) return;
        const vp = parseFloat(l.valor_pago) || 0;
        const isLiquidado = l.status === 'PAGO' || (l.status === 'PARCIAL' && vp > 0);
        if (!isLiquidado) return;

        const val = vp > 0 ? vp : (parseFloat(l.valor_total) || 0);
        if (l.tipo === 'RECEBER') saldos[l.conta_bancaria_id] += val;
        else if (l.tipo === 'PAGAR') saldos[l.conta_bancaria_id] -= val;
    });

    (state.transferencias || []).forEach(t => {
        const val = Math.abs(parseFloat(t.valor) || 0);
        if (t.conta_origem_id && saldos[t.conta_origem_id] !== undefined) {
            saldos[t.conta_origem_id] -= val;
        }
        if (t.conta_destino_id && saldos[t.conta_destino_id] !== undefined) {
            saldos[t.conta_destino_id] += val;
        }
    });

    for (const c of contas) {
        const saldoReal = Math.round((saldos[c.id] || 0) * 100) / 100;
        const saldoAtual = parseFloat(c.saldo_atual) || 0;
        if (Math.abs(saldoReal - saldoAtual) > 0.005) {
            c.saldo_atual = saldoReal;
            if (persistToDb && supabaseClient) {
                try {
                    const { error } = await supabaseClient
                        .from('fin_contas_bancarias')
                        .update({ saldo_atual: saldoReal })
                        .eq('id', c.id);
                    if (error) {
                        console.warn(`[syncBankBalancesFromHistory] Erro ao atualizar saldo da conta ${c.nome}:`, error.message);
                    }
                } catch (errSync) {
                    console.warn(`[syncBankBalancesFromHistory] Falha ao persistir saldo da conta ${c.nome}:`, errSync);
                }
            }
        }
    }
}
window.syncBankBalancesFromHistory = syncBankBalancesFromHistory;

async function loadInitialData() {
    if (!supabaseClient) return;

    try {
        const fetchClientesSafely = async () => {
            let listaClientes = [];
            try {
                const { data: d2 } = await supabaseClient.from('com_contratos').select('*');
                if (d2 && d2.length) {
                    d2.forEach(item => {
                        const name = item.cliente_nome;
                        const doc = item.cliente_cnpj_cpf;
                        if (name || doc) {
                            const sanitize = (v) => (v || '').toString().replace(/\D/g, '');
                            const existing = listaClientes.find(c => {
                                const sameName = (c.nome || '').toLowerCase().trim() === (name || '').toLowerCase().trim();
                                const sameDoc = sanitize(c.cnpj_cpf) === sanitize(doc);
                                return sameName && (sameDoc || (!c.cnpj_cpf && !doc));
                            });
                            if (!existing) {
                                listaClientes.push({
                                    id: item.id,
                                    nome: name || doc,
                                    cnpj_cpf: doc,
                                    email: item.cliente_email,
                                    contato: item.cliente_telefone
                                });
                            }
                        }
                    });
                }
            } catch (err) {}

            return { data: listaClientes.sort((a,b) => (a.nome||'').localeCompare(b.nome||'')) };
        };

        const fetchMotoristasSafely = async () => {
            try {
                const { data, error } = await supabaseClient.from('motoristas').select('id, nome_completo, cpf, status, registro_cnh').order('nome_completo');
                if (error) throw error;
                return data || [];
            } catch (e) {
                console.warn('Financeiro: Não foi possível carregar motoristas da frota:', e.message);
                return [];
            }
        };

        const fetchFuncionariosDPSafely = async () => {
            try {
                const { data, error } = await supabaseClient.from('dp_funcionarios').select('id, nome_completo, cpf, status').order('nome_completo');
                if (error) throw error;
                return data || [];
            } catch (e) {
                console.warn('Financeiro: Não foi possível carregar funcionários do DP:', e.message);
                return [];
            }
        };

        const fetchPrestadoresSafely = async () => {
            try {
                const { data, error } = await supabaseClient.from('com_prestadores').select('id, nome_prestador, cpf, cnpj, status, tipo_contrato').order('nome_prestador');
                if (error) throw error;
                return data || [];
            } catch (e) {
                console.warn('Financeiro: Não foi possível carregar prestadores do comercial:', e.message);
                return [];
            }
        };

        const fetchVeiculosSafely = async () => {
            try {
                const { data, error } = await supabaseClient.from('veiculos').select('id, placa, modelo').order('placa');
                if (error) throw error;
                return data || [];
            } catch (e) {
                console.warn('Financeiro: Não foi possível carregar veículos da frota:', e.message);
                return [];
            }
        };

        const [allLancamentos, allTransferencias, c, cat, cc, forn, cl, formas, especies, motFrota, funcDP, prestCom, veics] = await Promise.all([
            fetchAllFinLancamentosPaginated(),
            fetchAllFinTransferenciasPaginated(),
            supabaseClient.from('fin_contas_bancarias').select('*'),
            supabaseClient.from('fin_plano_contas').select('*').order('codigo'),
            supabaseClient.from('fin_centros_custo').select('*').order('codigo'),
            supabaseClient.from('fornecedores').select('*').order('nome'),
            fetchClientesSafely(),
            supabaseClient.from('formas_pagamento').select('*').order('nome'),
            supabaseClient.from('especies_nota').select('*').order('nome'),
            fetchMotoristasSafely(),
            fetchFuncionariosDPSafely(),
            fetchPrestadoresSafely(),
            fetchVeiculosSafely()
        ]);

        state.lancamentos = allLancamentos || [];
        state.transferencias = allTransferencias || [];
        state.contas = c.data || [];

        if (allLancamentos !== null && allTransferencias !== null) {
            await syncBankBalancesFromHistory(true);
        }
        state.categorias = cat.data || [];
        state.centrosCusto = cc.data || [];
        state.fornecedores = forn.data || [];
        state.clientes = (cl.data || []).map(item => ({
            id: item.id,
            nome: item.nome || item.cliente_nome,
            cnpj_cpf: item.cnpj_cpf || item.cliente_cnpj_cpf,
            email: item.email || item.cliente_email,
            contato: item.contato || item.cliente_telefone
        }));
        state.formasPagamento = formas.data || [];
        state.especiesNota = especies.data || [];
        state.motoristasFrota = motFrota || [];
        state.funcionariosDP = funcDP || [];
        state.prestadoresComercial = prestCom || [];
        state.veiculos = veics || [];
        
        // Mapear veículos por ID para lookup instantâneo O(1)
        state.veiculosMap = {};
        (state.veiculos || []).forEach(v => {
            if (v && v.id) {
                state.veiculosMap[v.id] = v;
            }
        });

        // Carregar mapeamento de placas e notas fiscais para compras vinculadas
        try {
            const compraIds = [...new Set((state.lancamentos || [])
                .filter(lanc => lanc.compra_id)
                .map(lanc => lanc.compra_id))];

            state.compraPlacasMap = {};
            state.compraNotasMap = {};
            if (compraIds.length > 0) {
                // Realizar busca em blocos caso haja muitos compra_id
                const chunkSize = 200;
                for (let i = 0; i < compraIds.length; i += chunkSize) {
                    const chunk = compraIds.slice(i, i + chunkSize);

                    // 1. Carregar números de nota fiscal das compras vinculadas
                    try {
                        const { data: cNotas, error: cNotasErr } = await supabaseClient
                            .from('compras')
                            .select('id, numero_nota')
                            .in('id', chunk);

                        if (!cNotasErr && cNotas) {
                            cNotas.forEach(c => {
                                if (c.id && c.numero_nota) {
                                    state.compraNotasMap[c.id] = String(c.numero_nota).trim();
                                }
                            });
                        }
                    } catch (eCNotas) {
                        console.warn("Aviso ao carregar números de nota de compras:", eCNotas);
                    }

                    // 2. Carregar placas vinculadas
                    const { data: cItens, error: cItensErr } = await supabaseClient
                        .from('compra_itens')
                        .select('compra_id, vinculo_veiculo_id')
                        .in('compra_id', chunk)
                        .not('vinculo_veiculo_id', 'is', null);

                    if (!cItensErr && cItens) {
                        cItens.forEach(item => {
                            if (!item.compra_id || !item.vinculo_veiculo_id) return;
                            const vObj = state.veiculosMap[item.vinculo_veiculo_id];
                            if (vObj && vObj.placa) {
                                if (!state.compraPlacasMap[item.compra_id]) {
                                    state.compraPlacasMap[item.compra_id] = [];
                                }
                                const exists = state.compraPlacasMap[item.compra_id].some(x => x.placa === vObj.placa);
                                if (!exists) {
                                    state.compraPlacasMap[item.compra_id].push({
                                        id: vObj.id,
                                        placa: vObj.placa,
                                        modelo: vObj.modelo || ''
                                    });
                                }
                            }
                        });
                    }
                }
            }
        } catch (eComprasPlacas) {
            console.warn("Aviso ao carregar placas/notas vinculadas a compras no Financeiro:", eComprasPlacas);
        }

        // Carregar mapeamento de placas para itens lançados no próprio Financeiro (fin_lancamento_itens)
        try {
            state.finItensPlacasMap = {};
            const finLancIds = [...new Set((state.lancamentos || []).map(l => l.id))];
            if (finLancIds.length > 0) {
                const chunkSize = 200;
                for (let i = 0; i < finLancIds.length; i += chunkSize) {
                    const chunk = finLancIds.slice(i, i + chunkSize);
                    const { data: fItens, error: fItensErr } = await supabaseClient
                        .from('fin_lancamento_itens')
                        .select('lancamento_id, veiculo_id')
                        .in('lancamento_id', chunk)
                        .not('veiculo_id', 'is', null);

                    if (fItensErr) {
                        break;
                    }
                    if (fItens) {
                        fItens.forEach(item => {
                            if (!item.lancamento_id || !item.veiculo_id) return;
                            const vObj = state.veiculosMap[item.veiculo_id];
                            if (vObj && vObj.placa) {
                                if (!state.finItensPlacasMap[item.lancamento_id]) {
                                    state.finItensPlacasMap[item.lancamento_id] = [];
                                }
                                const exists = state.finItensPlacasMap[item.lancamento_id].some(x => x.placa === vObj.placa);
                                if (!exists) {
                                    state.finItensPlacasMap[item.lancamento_id].push({
                                        id: vObj.id,
                                        placa: vObj.placa,
                                        modelo: vObj.modelo || ''
                                    });
                                }
                            }
                        });
                    }
                }
            }
        } catch (eFinPlacas) {
            console.warn("Aviso ao carregar placas de itens do Financeiro:", eFinPlacas);
        }

        // Sincronizar número de NF/documento em memória para todos os lançamentos
        (state.lancamentos || []).forEach(lanc => {
            if (!lanc.num_nf) {
                const notaResolvida = getLancamentoNumNF(lanc);
                if (notaResolvida) {
                    lanc.num_nf = notaResolvida;
                }
            }
        });

        updateDropdowns();
        renderAll();
    } catch (err) {
        console.error('Erro ao carregar dados:', err);
    }
}

// --- Navegação ---
function switchMainTab(tabId) {
    // 1. Ocultar todas as seções de abas
    document.querySelectorAll('.tab-content').forEach(c => {
        c.classList.remove('active');
        c.style.display = 'none';
    });

    // 2. Desativar todos os botões de abas
    document.querySelectorAll('.tab-item').forEach(b => b.classList.remove('active'));

    // 3. Exibir a seção ativada
    const tabEl = document.getElementById(`tab-${tabId}`);
    if (tabEl) {
        tabEl.classList.add('active');
        tabEl.style.display = 'block';
    }

    // 4. Marcar o botão correspondente como ativo
    document.querySelectorAll('.tab-item').forEach(btn => {
        const attr = btn.getAttribute('onclick') || '';
        if (attr.includes(`'${tabId}'`)) {
            btn.classList.add('active');
        }
    });

    // 5. Executar atualizações dinâmicas da aba de forma 100% segura
    try {
        if (tabId === 'pagar' && typeof renderLancamentos === 'function') {
            renderLancamentos('PAGAR');
        } else if (tabId === 'receber' && typeof renderLancamentos === 'function') {
            renderLancamentos('RECEBER');
        } else if (tabId === 'fluxo') {
            if (typeof switchFluxoSubTab === 'function') {
                switchFluxoSubTab('bancos');
            } else if (typeof renderBancoSubTab === 'function') {
                renderBancoSubTab();
            }
        } else if (tabId === 'config' && typeof renderConfig === 'function') {
            renderConfig();
        } else if ((tabId === 'relatorios' || tabId === 'historico') && typeof fhistPopulateSelects === 'function') {
            fhistPopulateSelects();
        }
    } catch (e) {
        console.error('[switchMainTab] Erro ao atualizar visualização da aba:', e);
    }
}

window.switchMainTab = switchMainTab;

function toggleAdminMode(tipo) {
    // Modo edição removido. As opções de ação agora estão sempre visíveis.
    console.log("Modo edição unificado.");
}

// --- Configuração de Ordenação Semântica ---
const COL_DEFS = {
    PAGAR: [
        { key: 'codigo_sequencial', label: 'Cód.', sortable: true },
        { key: 'data_vencimento', label: 'Vencimento', sortable: true },
        { key: 'entidade_nome', label: 'Fornecedor / Favorecido', sortable: true },
        { key: 'descricao', label: 'Descrição Principal', sortable: true },
        { key: 'valor_total', label: 'Valor Total', sortable: true, align: 'right' },
        { key: 'valor_pago', label: 'Valor Pago', sortable: true, align: 'right' },
        { key: 'status', label: 'Status', sortable: true },
        { key: 'actions', label: 'Ações', sortable: false, align: 'center' }
    ],
    RECEBER: [
        { key: 'codigo_sequencial', label: 'Cód.', sortable: true },
        { key: 'previsao_pagamento', label: 'Previsão', sortable: true },
        { key: 'entidade_nome', label: 'Cliente', sortable: true },
        { key: 'descricao', label: 'Descrição', sortable: true },
        { key: 'tipo_nota', label: 'Tipo / Pgto', sortable: true },
        { key: 'valor_total', label: 'Vlr. Bruto', sortable: true, align: 'right' },
        { key: 'valor_liquido', label: 'Vlr. Líquido', sortable: true, align: 'right' },
        { key: 'status', label: 'Status', sortable: true },
        { key: 'data_competencia', label: 'Competência', sortable: true },
        { key: 'actions', label: 'Ações', sortable: false, align: 'center' }
    ]
};

function renderThead(tipo) {
    const table = document.getElementById(`table-${tipo.toLowerCase()}`);
    if (!table) return;
    const thead = table.querySelector('thead');
    if (!thead) return;

    const cols = COL_DEFS[tipo];
    const sort = state.sort[tipo];
    const chkId = tipo === 'PAGAR' ? 'chkAllPagar' : 'chkAllReceber';

    thead.innerHTML = `
        <tr>
            <th style="width: 40px; text-align: center; vertical-align: middle;">
                <input type="checkbox" id="${chkId}" onclick="toggleSelectAll('${tipo}', this)">
            </th>
            ${cols.map(c => {
                const isCurrent = sort.key === c.key;
                let icon = '';
                if (c.sortable) {
                    if (isCurrent) {
                        icon = sort.dir === 'asc' 
                            ? '<i data-lucide="chevron-up" style="width:14px; color:var(--primary);"></i>' 
                            : '<i data-lucide="chevron-down" style="width:14px; color:var(--primary);"></i>';
                    } else {
                        icon = '<i data-lucide="chevrons-up-down" style="width:12px; opacity:0.2;"></i>';
                    }
                }
                const alignStyle = c.align ? `text-align:${c.align};` : '';
                const cursorStyle = c.sortable ? 'cursor:pointer; user-select:none;' : '';
                const justify = c.align === 'right' ? 'flex-end' : (c.align === 'center' ? 'center' : 'flex-start');

                return `
                    <th ${c.sortable ? `onclick="handleSort('${tipo}', '${c.key}')"` : ''} 
                        style="${alignStyle} ${cursorStyle} transition: all 0.2s;" 
                        class="${c.sortable ? 'sortable-header' : ''} ${isCurrent ? 'active-sort' : ''}">
                        <div style="display:flex; align-items:center; gap:0.5rem; justify-content: ${justify}">
                            ${c.label}
                            ${c.sortable ? `<span class="sort-icon-wrapper" style="display:flex; align-items:center;">${icon}</span>` : ''}
                        </div>
                    </th>`;
            }).join('')}
        </tr>
    `;
    if (window.lucide) lucide.createIcons();
}

window.handleSort = (tipo, key) => {
    if (state.sort[tipo].key === key) {
        state.sort[tipo].dir = state.sort[tipo].dir === 'asc' ? 'desc' : 'asc';
    } else {
        state.sort[tipo].key = key;
        state.sort[tipo].dir = 'asc';
    }
    renderLancamentos(tipo);
};

// --- Renderização de Listas ---
function renderAll() {
    renderLancamentos('PAGAR');
    renderLancamentos('RECEBER');
    renderDashboard();
    renderConfig();
}

// --- Helper: Resolução de Placas do Lançamento (Compras / Frota) ---
function getPlacasLancamento(l) {
    if (!l) return [];
    const placas = [];

    // 1. Placas vindas da integração com Compras (via compra_itens -> vinculo_veiculo_id)
    if (l.compra_id && state.compraPlacasMap && state.compraPlacasMap[l.compra_id]) {
        state.compraPlacasMap[l.compra_id].forEach(item => {
            if (item && item.placa && !placas.some(p => p.placa === item.placa)) {
                placas.push(item);
            }
        });
    }

    // 2. Placa vinculada diretamente no lançamento (se houver veiculo_id ou vinculo_veiculo_id)
    const directVeicId = l.veiculo_id || l.vinculo_veiculo_id;
    if (directVeicId && state.veiculosMap && state.veiculosMap[directVeicId]) {
        const v = state.veiculosMap[directVeicId];
        if (v && v.placa && !placas.some(p => p.placa === v.placa)) {
            placas.push({ id: v.id, placa: v.placa, modelo: v.modelo || '' });
        }
    }

    // 3. Placas vinculadas nos itens do próprio lançamento (fin_lancamento_itens)
    if (l.id && state.finItensPlacasMap && state.finItensPlacasMap[l.id]) {
        state.finItensPlacasMap[l.id].forEach(item => {
            if (item && item.placa && !placas.some(p => p.placa === item.placa)) {
                placas.push(item);
            }
        });
    }

    // 4. Herança de placas via pai_id caso seja parcela vinculada
    if (l.pai_id) {
        if (state.finItensPlacasMap && state.finItensPlacasMap[l.pai_id]) {
            state.finItensPlacasMap[l.pai_id].forEach(item => {
                if (item && item.placa && !placas.some(p => p.placa === item.placa)) {
                    placas.push(item);
                }
            });
        }
        const parentLanc = (state.lancamentos || []).find(p => p.id === l.pai_id);
        if (parentLanc) {
            const parentDirectVeic = parentLanc.veiculo_id || parentLanc.vinculo_veiculo_id;
            if (parentDirectVeic && state.veiculosMap && state.veiculosMap[parentDirectVeic]) {
                const vp = state.veiculosMap[parentDirectVeic];
                if (vp && vp.placa && !placas.some(p => p.placa === vp.placa)) {
                    placas.push({ id: vp.id, placa: vp.placa, modelo: vp.modelo || '' });
                }
            }
        }
    }

    return placas;
}

function renderLancamentos(tipo) {
    const tbody = document.getElementById(`tbody-${tipo.toLowerCase()}`);
    if (!tbody) return;

    renderThead(tipo);

    // Reset master checkbox
    const masterChk = document.getElementById(`chkAll${tipo === 'PAGAR' ? 'Pagar' : 'Receber'}`);
    if (masterChk) masterChk.checked = false;

    // 1. Filter & Sort
    const filter = state.filtros[tipo];
    const sort = state.sort[tipo];

    let filtered = state.lancamentos.filter(l => l.tipo === tipo);

    if (filter.status) {
        const todayStr = getLocalDateStr();

        if (filter.status === 'UNPAID') {
            filtered = filtered.filter(l => l.status !== 'PAGO' && l.status !== 'CANCELADO');
        } else if (filter.status === 'ATRASADO') {
            filtered = filtered.filter(l => {
                if (l.status === 'PAGO' || l.status === 'CANCELADO') return false;
                const dVenc = (l.data_vencimento || l.previsao_pagamento || l.data_emissao || '').substring(0, 10);
                return dVenc && dVenc < todayStr;
            });
        } else if (filter.status === 'ABERTO') {
            filtered = filtered.filter(l => {
                if (l.status === 'PAGO' || l.status === 'CANCELADO') return false;
                const dVenc = (l.data_vencimento || l.previsao_pagamento || l.data_emissao || '').substring(0, 10);
                return !dVenc || dVenc >= todayStr;
            });
        } else {
            filtered = filtered.filter(l => l.status === filter.status);
        }
    }

    // Filtro de Período (Vencimento ou Pagamento)
    if (filter.periodo) {
        const todayStr = getLocalDateStr();

        function matchPeriodDate(dateStr) {
            if (!dateStr) return false;
            const dStr = dateStr.slice(0, 10);

            if (filter.periodo === 'today') {
                return dStr === todayStr;
            }
            if (filter.periodo === 'yesterday') {
                const yest = new Date();
                yest.setDate(yest.getDate() - 1);
                return dStr === getLocalDateStr(yest);
            }
            if (filter.periodo === 'current_month') {
                return dStr.substring(0, 7) === todayStr.substring(0, 7);
            }
            if (filter.periodo === 'last_month') {
                const lm = new Date();
                lm.setMonth(lm.getMonth() - 1);
                return dStr.substring(0, 7) === getLocalDateStr(lm).substring(0, 7);
            }
            if (filter.periodo === 'custom') {
                if (filter.dataIni && dStr < filter.dataIni) return false;
                if (filter.dataFim && dStr > filter.dataFim) return false;
                return true;
            }
            return true;
        }

        filtered = filtered.filter(l => {
            const isPgto = filter.periodoTipo === 'PAGAMENTO';
            if (isPgto) {
                // Se o filtro é por pagamento, exige data_pagamento
                return l.data_pagamento ? matchPeriodDate(l.data_pagamento) : false;
            } else {
                // Vencimento
                const refDate = l.data_vencimento || l.previsao_pagamento;
                return matchPeriodDate(refDate);
            }
        });
    }

    if (filter.fornecedor) {
        const fNorm = filter.fornecedor.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
        filtered = filtered.filter(l => {
            const ent = (l.entidade_nome || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
            return ent === fNorm || ent.includes(fNorm);
        });
    }

    if (filter.busca) {
        const rawSearch = filter.busca.trim();
        const b = rawSearch.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
        const searchCleanPlate = rawSearch.toUpperCase().replace(/[^A-Z0-9]/g, '');
        const searchCleanDigits = rawSearch.replace(/\D/g, '');
        const searchCleanAlphanum = rawSearch.toLowerCase().replace(/[^a-z0-9]/g, '');

        const numSearch = rawSearch.replace('R$', '').replace(/\s/g, '').replace('.', '').replace(',', '.');
        const numVal = parseFloat(numSearch);

        filtered = filtered.filter(l => {
            // 1. Número da Nota / Documento (Lançado no Financeiro ou vindo de Compras)
            const numNf = getLancamentoNumNF(l);
            let matchNf = false;
            if (numNf) {
                const nfLower = numNf.toLowerCase();
                const nfCleanAlphanum = nfLower.replace(/[^a-z0-9]/g, '');
                const nfCleanDigits = nfLower.replace(/\D/g, '');

                if (nfLower.includes(b) || b.includes(nfLower)) {
                    matchNf = true;
                } else if (searchCleanAlphanum.length >= 2 && nfCleanAlphanum.includes(searchCleanAlphanum)) {
                    matchNf = true;
                } else if (searchCleanDigits.length >= 2 && (nfCleanDigits.includes(searchCleanDigits) || searchCleanDigits.includes(nfCleanDigits))) {
                    matchNf = true;
                } else {
                    const parts = numNf.split(/[\/\-\s\.]+/);
                    if (parts.some(p => p.toLowerCase().trim() === b || (searchCleanDigits && p.replace(/\D/g, '') === searchCleanDigits))) {
                        matchNf = true;
                    }
                }
            }

            // 2. Descrição Principal (onde notas de compras frequentemente constam: "Referente NF 11402/1842...", etc.)
            const descNorm = (l.descricao || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
            let matchDesc = descNorm.includes(b);
            if (!matchDesc && searchCleanDigits.length >= 3) {
                matchDesc = descNorm.replace(/\D/g, '').includes(searchCleanDigits);
            }

            // 3. Fornecedor / Favorecido / Cliente
            const entidade = (l.entidade_nome || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
            const matchEntidade = entidade.includes(b);

            // 4. Código Sequencial (ex: CAP-0589, REC-0010, ou 0589)
            const codSeq = (l.codigo_sequencial || '').toLowerCase();
            const matchCod = codSeq.includes(b) || (searchCleanDigits.length >= 2 && codSeq.replace(/\D/g, '').includes(searchCleanDigits));

            // 5. Placas de Veículos vinculadas
            let matchPlaca = false;
            if (searchCleanPlate.length >= 2) {
                const lPlacas = getPlacasLancamento(l);
                matchPlaca = lPlacas.some(p => {
                    const cleanP = (p.placa || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
                    return cleanP.includes(searchCleanPlate);
                });
            }

            // 6. Cheque
            const matchCheque = (l.numero_cheque || '').toLowerCase().includes(b);

            // 7. Observações
            const obsNorm = (l.observacoes || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
            const matchObs = obsNorm.includes(b);

            // 8. Valor Monetário Total ou Pago
            let matchValor = false;
            if (!isNaN(numVal) && numSearch !== '') {
                const vt = parseFloat(l.valor_total) || 0;
                const vp = parseFloat(l.valor_pago) || 0;
                const vTotalStr = (l.valor_total != null ? String(l.valor_total) : '').replace('.', ',');
                const vPagoStr = (l.valor_pago != null ? String(l.valor_pago) : '').replace('.', ',');

                matchValor = Math.abs(vt - numVal) < 0.009 || Math.abs(vp - numVal) < 0.009 ||
                             String(l.valor_total || '').includes(numSearch) ||
                             String(l.valor_pago || '').includes(numSearch) ||
                             vTotalStr.includes(rawSearch) ||
                             vPagoStr.includes(rawSearch);
            }

            return matchNf || matchDesc || matchEntidade || matchCod || matchPlaca || matchCheque || matchObs || matchValor;
        });
    }

    filtered.sort((a, b) => {
        let vA = a[sort.key], vB = b[sort.key];
        if (sort.key.includes('data') || sort.key === 'previsao_pagamento' || sort.key === 'data_competencia') { 
            vA = new Date(vA || 0); 
            vB = new Date(vB || 0); 
        }
        else if (sort.key === 'valor_total' || sort.key === 'valor_pago' || sort.key === 'valor_liquido') {
            if (sort.key === 'valor_liquido') {
                vA = (parseFloat(a.valor_total) || 0) - (parseFloat(a.valor_tributo_total) || 0);
                vB = (parseFloat(b.valor_total) || 0) - (parseFloat(b.valor_tributo_total) || 0);
            } else {
                vA = parseFloat(vA) || 0;
                vB = parseFloat(vB) || 0;
            }
        } else {
            vA = (vA || '').toString().toLowerCase();
            vB = (vB || '').toString().toLowerCase();
        }
        if (vA < vB) return sort.dir === 'asc' ? -1 : 1;
        if (vA > vB) return sort.dir === 'asc' ? 1 : -1;
        return 0;
    });

    // 2. Lógica de Paginação (Client-Side Pagination)
    const totalRecords = filtered.length;
    let page = tipo === 'PAGAR' ? currentPagePagar : currentPageReceber;
    const totalPages = Math.ceil(totalRecords / financialPageSize) || 1;
    if (page > totalPages) page = totalPages;
    if (page < 1) page = 1;

    if (tipo === 'PAGAR') currentPagePagar = page;
    else currentPageReceber = page;

    const startIdx = (page - 1) * financialPageSize;
    const endIdx = startIdx + financialPageSize;
    const pageRecords = filtered.slice(startIdx, endIdx);

    updateFinancialPaginationUI(tipo, totalRecords, startIdx, endIdx, totalPages, page);

    // 3. Render Table
    tbody.innerHTML = pageRecords.map(l => {
        const cat = state.categorias.find(c => c.id === l.categoria_id);
        const cc = state.centrosCusto.find(c => c.id === l.centro_custo_id);
        
        // Lógica de Vencimento e Status
        const todayStr = getLocalDateStr();
        const dateStr = (l.data_vencimento || l.previsao_pagamento || l.data_emissao || '').substring(0, 10);
        const isDatePast = dateStr ? dateStr < todayStr : false;
        
        const vTotCheck = parseFloat(l.valor_total) || 0;
        const vPagoCheck = parseFloat(l.valor_pago) || 0;
        const isLiquidado = (l.status === 'PAGO' || l.status === 'RECEBIDO' || l.status === 'CONCLUIDO') || 
                            (vPagoCheck > 0 && vTotCheck > 0 && (vPagoCheck >= vTotCheck || Math.abs(vPagoCheck - vTotCheck) < 0.05));

        let isOverdue = false;
        let displayStatus = l.status;
        let statusClass = `status-${(l.status || '').toLowerCase()}`;
        
        if (isLiquidado) {
            displayStatus = tipo === 'RECEBER' ? 'RECEBIDO' : 'PAGO';
            statusClass = tipo === 'RECEBER' ? 'status-recebido' : 'status-pago';
            isOverdue = false;
        } else if (l.status === 'ABERTO') {
            if (isDatePast) {
                isOverdue = true;
                displayStatus = 'ATRASADO';
                statusClass = 'status-atrasado';
            }
        } else if (l.status === 'PARCIAL') {
            if (isDatePast) {
                isOverdue = true;
                displayStatus = 'PARCIAL';
                statusClass = 'status-atrasado'; // Badge Vermelho + linha vermelha para PARCIAL Atrasado
            } else {
                displayStatus = 'PARCIAL';
                statusClass = 'status-aberto';   // Badge Laranja para PARCIAL em Aberto (no prazo)
            }
        }

        if (tipo === 'RECEBER') {
            const vBruto = parseFloat(l.valor_total) || 0;
            const vTributo = parseFloat(l.valor_tributo_total) || 0;
            const vLiquido = vBruto - vTributo;
            const vPago = parseFloat(l.valor_pago) || 0;
            const vFalta = Math.max(0, vLiquido - vPago);
            const competencia = l.data_competencia ? l.data_competencia.substring(0, 7) : '-';

            return `
                <tr class="${isOverdue ? 'overdue-row' : ''}">
                    <td style="text-align: center; vertical-align: middle;">
                        <input type="checkbox" class="chk-bulk-select" value="${l.id}" onchange="updateBulkActionBar('${tipo}')">
                    </td>
                    <td data-label="Código">
                        <div onclick="viewEntry('${l.id}')" class="clickable-view-link" style="font-weight:800; color:var(--primary); font-family:'JetBrains Mono'; cursor:pointer;" title="Clique para visualizar os detalhes">${l.codigo_sequencial || '-'}</div>
                    </td>
                    <td data-label="Previsão">
                        <div style="font-weight:700">${formatDate(l.previsao_pagamento || l.data_vencimento)}</div>
                        ${l.data_pagamento ? `<div style="font-size:0.65rem; color:var(--success)">Recebido: ${formatDate(l.data_pagamento)}</div>` : ''}
                    </td>
                    <td data-label="Cliente">
                        <div onclick="viewEntry('${l.id}')" class="clickable-view-link" style="font-weight:700; cursor:pointer;" title="Clique para visualizar os detalhes">${l.entidade_nome || '-'}</div>
                    </td>
                    <td data-label="Descrição">
                        ${(l.num_nf || getLancamentoNumNF(l)) ? `<div onclick="viewEntry('${l.id}')" class="clickable-view-link" style="font-size:0.75rem; font-weight:700; color:var(--primary); margin-bottom:2px; cursor:pointer;" title="Clique para visualizar os detalhes">NF/Doc: ${l.num_nf || getLancamentoNumNF(l)}</div>` : ''}
                        <div style="font-size:0.85rem">${l.descricao}</div>
                    </td>
                    <td data-label="Tipo/Pgto">
                        <div style="display:flex; flex-direction:column; gap:2px; align-items:flex-start;">
                            <span style="font-size:0.68rem; font-weight:800; color:#0284c7; background:rgba(2,132,199,0.12); padding:1px 6px; border-radius:4px; line-height:1.2; display:inline-block;">${l.tipo_nota || '-'}</span>
                            <span style="font-size:0.68rem; font-weight:800; color:#6b21a8; background:rgba(147,51,234,0.12); padding:1px 6px; border-radius:4px; line-height:1.2; display:inline-block;">${l.forma_pagamento || '-'}</span>
                        </div>
                    </td>
                    <td data-label="Vlr. Bruto" style="text-align:right; font-weight:700">${formatCurrency(vBruto)}</td>
                    <td data-label="Vlr. Líquido" style="text-align:right;">
                        <div style="color:#10b981; font-weight:700;">${formatCurrency(vLiquido)}</div>
                        ${(() => {
                            const contaObj = (state.contas || []).find(c => c.id === l.conta_bancaria_id);
                            if (contaObj && (vPago > 0 || l.status === 'PAGO' || l.status === 'RECEBIDO')) {
                                return `<div class="bank-paid-badge" title="Conta bancária de recebimento: ${contaObj.nome}">
                                    <i data-lucide="landmark" style="width:11px; height:11px; flex-shrink:0;"></i>
                                    <span class="bank-paid-name">${contaObj.nome}</span>
                                </div>`;
                            }
                            return '';
                        })()}
                        ${l.status === 'PARCIAL' ? `<div style="font-size:0.72rem; font-weight:800; color:#ef4444; margin-top:2px;" title="Valor restante a receber">Falta: ${formatCurrency(vFalta)}</div>` : ''}
                        ${((l.status === 'PAGO' || l.status === 'RECEBIDO') && parseFloat(l.valor_desconto) > 0) ? `<div style="font-size:0.68rem; font-weight:800; color:#1d4ed8; margin-top:1px;" title="Abatimento/desconto concedido na baixa da nota">(-${formatCurrency(l.valor_desconto)} desconto)</div>` : ''}
                    </td>
                    <td data-label="Status">
                        <span class="status-badge ${statusClass}">${displayStatus}</span>
                    </td>
                    <td data-label="Competência">${competencia}</td>
                    <td class="actions-cell">
                        <div class="actions-wrapper">
                            <button class="btn-action history" onclick="showRecordHistory('${l.id}')" title="Histórico de Alterações"><i data-lucide="history"></i></button>
                            ${(l.status === 'PAGO' || l.status === 'RECEBIDO' || isLiquidado)
                                ? `<button class="btn-action edit-pay" onclick="openEditPaymentModal('${l.id}')" title="Alterar Recebimento (Banco, Forma ou Valor)"><i data-lucide="credit-card"></i></button>
                                   <button class="btn-action unpay" onclick="reverterPagamento('${l.id}')" title="Estornar / Voltar para Pendente"><i data-lucide="rotate-ccw"></i></button>`
                                : l.status === 'PARCIAL'
                                ? `<button class="btn-action pay" onclick="openPaymentModal('${l.id}')" title="Baixar Restante / Receber"><i data-lucide="check-square"></i></button>
                                   <button class="btn-action unpay" onclick="reverterPagamento('${l.id}')" title="Estornar Baixa Parcial"><i data-lucide="rotate-ccw"></i></button>`
                                : `<button class="btn-action pay" onclick="openPaymentModal('${l.id}')" title="Baixar / Receber"><i data-lucide="check-square"></i></button>`
                            }
                            ${(() => {
                                const isTotalmenteLiquidado = (l.status === 'PAGO' || l.status === 'RECEBIDO' || isLiquidado);
                                const parcelasFilhas = (state.lancamentos || []).filter(p => p.pai_id === l.id);
                                const temParcelaAberta = parcelasFilhas.length > 0 
                                    ? parcelasFilhas.some(p => p.status === 'ABERTO' || p.status === 'PARCIAL' || p.status === 'ATRASADO')
                                    : false;
                                
                                const bloqueiaAcao = isTotalmenteLiquidado && !temParcelaAberta;
                                if (bloqueiaAcao) {
                                    return `
                                        <button class="btn-action edit disabled" style="opacity: 0.35; filter: grayscale(1); cursor: not-allowed;" onclick="event.stopPropagation(); showToast('O título só poderá ser alterado se houver o estorno / voltar para pendente.', 'warning');" title="O título só poderá ser alterado se houver o estorno / voltar para pendente."><i data-lucide="edit-2"></i></button>
                                        <button class="btn-action delete disabled" style="opacity: 0.35; filter: grayscale(1); cursor: not-allowed;" onclick="event.stopPropagation(); showToast('O título só poderá ser excluído se houver o estorno / voltar para pendente.', 'warning');" title="O título só poderá ser excluído se houver o estorno / voltar para pendente."><i data-lucide="trash-2"></i></button>
                                    `;
                                }

                                const isIntegrado = l.origem_modulo && l.origem_modulo !== 'MANUAL' && l.origem_modulo !== 'FINANCEIRO';
                                const editBtn = isIntegrado
                                    ? `<button class="btn-action edit is-integrado" onclick="editEntry('${l.id}', '${tipo}')" title="Ajustar Vencimentos e Parcelas (Integrado via ${l.origem_modulo})"><i data-lucide="calendar-clock"></i></button>`
                                    : `<button class="btn-action edit" onclick="editEntry('${l.id}', '${tipo}')" title="Editar"><i data-lucide="edit-2"></i></button>`;

                                return `
                                    ${editBtn}
                                    <button class="btn-action delete" onclick="deleteEntry('${l.id}')" title="Excluir"><i data-lucide="trash-2"></i></button>
                                `;
                            })()}
                        </div>
                    </td>
                </tr>
            `;
        }

        const vTotalPagar = parseFloat(l.valor_total) || 0;
        const vPagoPagar = parseFloat(l.valor_pago) || 0;
        const vFaltaPagar = Math.max(0, vTotalPagar - vPagoPagar);

        return `
            <tr class="${isOverdue ? 'overdue-row' : ''}">
                <td style="text-align: center; vertical-align: middle;">
                    <input type="checkbox" class="chk-bulk-select" value="${l.id}" onchange="updateBulkActionBar('${tipo}')">
                </td>
                <td data-label="Código">
                    <div onclick="viewEntry('${l.id}')" class="clickable-view-link" style="font-weight:800; color:var(--primary); font-family:'JetBrains Mono'; cursor:pointer;" title="Clique para visualizar os detalhes">${l.codigo_sequencial || '-'}</div>
                </td>
                <td data-label="Vencimento">
                    <div style="font-weight:700">${formatDate(l.data_vencimento)}</div>
                    ${l.data_pagamento ? `<div style="font-size:0.65rem; color:var(--success)">Pago: ${formatDate(l.data_pagamento)}</div>` : ''}
                </td>
                <td data-label="Entidade">
                    <div onclick="viewEntry('${l.id}')" class="clickable-view-link" style="font-weight:700; cursor:pointer;" title="Clique para visualizar os detalhes">${l.entidade_nome || '-'}</div>
                    <div style="font-size:0.7rem; color:var(--text-muted)">${l.recorrencia !== 'NAO' ? '<i data-lucide="repeat" style="width:10px"></i> Recorrência' : ''}</div>
                </td>
                <td data-label="Descrição">
                    ${(l.num_nf || getLancamentoNumNF(l)) ? `<div onclick="viewEntry('${l.id}')" class="clickable-view-link" style="font-size:0.75rem; font-weight:700; color:var(--primary); margin-bottom:2px; cursor:pointer;" title="Clique para visualizar os detalhes">NF/Doc: ${l.num_nf || getLancamentoNumNF(l)}</div>` : ''}
                    <div>${l.descricao}</div>
                    ${(() => {
                        const lPlacas = getPlacasLancamento(l);
                        let placaBadgeHtml = '';

                        if (lPlacas.length > 0) {
                            const pPrincipal = lPlacas[0];
                            const tooltipPlacas = lPlacas.map(p => p.placa + (p.modelo ? ' (' + p.modelo + ')' : '')).join(', ');
                            const maisPlacasBadge = lPlacas.length > 1
                                ? `<span style="display:inline-flex; align-items:center; font-size:0.62rem; font-weight:800; padding:1px 5px; border-radius:6px; background:rgba(30, 41, 59, 0.08); color:var(--text-muted); border:1px solid rgba(0,0,0,0.1); cursor:help;" title="${tooltipPlacas}">+${lPlacas.length - 1}</span>`
                                : '';

                            placaBadgeHtml = `
                                <span class="badge-placa-frota" title="${tooltipPlacas}" style="display:inline-flex; align-items:center; gap:4px; font-size:0.68rem; font-weight:800; font-family:'JetBrains Mono', monospace; padding:2px 7px; border-radius:6px; background:rgba(15, 23, 42, 0.06); color:#1e293b; border:1px solid rgba(15, 23, 42, 0.15); letter-spacing:0.3px; vertical-align:middle;">
                                    <i data-lucide="truck" style="width:11px; height:11px; color:#0284c7;"></i>
                                    ${pPrincipal.placa}
                                </span>
                                ${maisPlacasBadge}
                            `;
                        }

                        let origemBadgeHtml = '';
                        if (l.origem_modulo === 'COMPRAS' || l.compra_id) {
                            const setor = l.setor_origem ? ` • ${l.setor_origem}` : '';
                            origemBadgeHtml = `<span class="badge-origem-compras" style="display:inline-flex; align-items:center; gap:4px; font-size:0.68rem; font-weight:700; padding:2px 7px; border-radius:12px; background:rgba(79, 70, 229, 0.12); color:#4f46e5; border:1px solid rgba(79, 70, 229, 0.25);" title="Integrado via Módulo de Compras"><i data-lucide="shopping-cart" style="width:11px; height:11px;"></i> Compras${setor}</span>`;
                        } else if (l.origem_modulo === 'MANUTENCAO' || l.manutencao_id) {
                            origemBadgeHtml = `<span class="badge-origem-manutencao" style="display:inline-flex; align-items:center; gap:4px; font-size:0.68rem; font-weight:700; padding:2px 7px; border-radius:12px; background:rgba(217, 119, 6, 0.12); color:#d97706; border:1px solid rgba(217, 119, 6, 0.25);" title="Integrado via Módulo de Manutenção"><i data-lucide="wrench" style="width:11px; height:11px;"></i> Manutenção</span>`;
                        } else if (l.origem_modulo && l.origem_modulo !== 'MANUAL') {
                            origemBadgeHtml = `<span class="badge-origem-outros" style="display:inline-flex; align-items:center; gap:4px; font-size:0.68rem; font-weight:700; padding:2px 7px; border-radius:12px; background:rgba(107, 114, 128, 0.12); color:#4b5563; border:1px solid rgba(107, 114, 128, 0.25);"><i data-lucide="link" style="width:11px; height:11px;"></i> ${l.origem_modulo}</span>`;
                        }

                        if (origemBadgeHtml || placaBadgeHtml) {
                            return `<div style="display:inline-flex; align-items:center; flex-wrap:wrap; gap:5px; margin-top:4px;">${origemBadgeHtml}${placaBadgeHtml}</div>`;
                        }
                        return '';
                    })()}
                </td>
                <td data-label="Total" style="text-align:right; font-weight:700">${formatCurrency(vTotalPagar)}</td>
                <td data-label="Pago" style="text-align:right;">
                    <div style="color:var(--success); font-weight:700;">${formatCurrency(vPagoPagar)}</div>
                    ${(parseFloat(l.valor_juros) > 0) ? `<div style="font-size:0.68rem; font-weight:800; color:#dc2626; margin-top:1px;" title="Acréscimo de Juros pago na baixa">+${formatCurrency(l.valor_juros)} juros</div>` : ''}
                    ${(() => {
                        const contaObj = (state.contas || []).find(c => c.id === l.conta_bancaria_id);
                        if (contaObj && (vPagoPagar > 0 || l.status === 'PAGO')) {
                            return `<div class="bank-paid-badge" title="Banco de liquidação: ${contaObj.nome}">
                                <i data-lucide="landmark" style="width:11px; height:11px; flex-shrink:0;"></i>
                                <span class="bank-paid-name">${contaObj.nome}</span>
                            </div>`;
                        }
                        return '';
                    })()}
                    ${l.status === 'PARCIAL' ? `<div style="font-size:0.72rem; font-weight:800; color:#ef4444; margin-top:2px;" title="Valor restante a pagar">Falta: ${formatCurrency(vFaltaPagar)}</div>` : ''}
                    ${((l.status === 'PAGO' || l.status === 'RECEBIDO') && parseFloat(l.valor_desconto) > 0) ? `<div style="font-size:0.68rem; font-weight:800; color:#1d4ed8; margin-top:1px;" title="Abatimento/desconto obtido na baixa da nota">(-${formatCurrency(l.valor_desconto)} desconto)</div>` : ''}
                </td>
                <td data-label="Status">
                    <span class="status-badge ${statusClass}">${displayStatus}</span>
                </td>
                <td class="actions-cell">
                    <div class="actions-wrapper">
                        <button class="btn-action history" onclick="showRecordHistory('${l.id}')" title="Histórico de Alterações"><i data-lucide="history"></i></button>
                        ${(l.status === 'PAGO' || isLiquidado)
                            ? `<button class="btn-action edit-pay" onclick="openEditPaymentModal('${l.id}')" title="Alterar Pagamento (Banco, Forma ou Valor)"><i data-lucide="credit-card"></i></button>
                               <button class="btn-action unpay" onclick="reverterPagamento('${l.id}')" title="Estornar / Voltar para Pendente"><i data-lucide="rotate-ccw"></i></button>`
                            : l.status === 'PARCIAL'
                            ? `<button class="btn-action pay" onclick="openPaymentModal('${l.id}')" title="Baixar Restante / Pagar"><i data-lucide="check-square"></i></button>
                               <button class="btn-action unpay" onclick="reverterPagamento('${l.id}')" title="Estornar Baixa Parcial"><i data-lucide="rotate-ccw"></i></button>`
                            : `<button class="btn-action pay" onclick="openPaymentModal('${l.id}')" title="Baixar / Pagar"><i data-lucide="check-square"></i></button>`
                        }
                        ${(() => {
                            const isTotalmentePago = (l.status === 'PAGO' || isLiquidado);
                            const parcelasFilhas = (state.lancamentos || []).filter(p => p.pai_id === l.id);
                            const temParcelaAberta = parcelasFilhas.length > 0 
                                ? parcelasFilhas.some(p => p.status === 'ABERTO' || p.status === 'PARCIAL' || p.status === 'ATRASADO')
                                : false;
                            
                            const bloqueiaAcao = isTotalmentePago && !temParcelaAberta;

                            if (bloqueiaAcao) {
                                return `
                                    <button class="btn-action edit disabled" style="opacity: 0.35; filter: grayscale(1); cursor: not-allowed;" onclick="event.stopPropagation(); showToast('O título só poderá ser alterado se houver o estorno / voltar para pendente.', 'warning');" title="O título só poderá ser alterado se houver o estorno / voltar para pendente."><i data-lucide="edit-2"></i></button>
                                    <button class="btn-action delete disabled" style="opacity: 0.35; filter: grayscale(1); cursor: not-allowed;" onclick="event.stopPropagation(); showToast('O título só poderá ser excluído se houver o estorno / voltar para pendente.', 'warning');" title="O título só poderá ser excluído se houver o estorno / voltar para pendente."><i data-lucide="trash-2"></i></button>
                                `;
                            }

                            const isIntegrado = l.origem_modulo && l.origem_modulo !== 'MANUAL' && l.origem_modulo !== 'FINANCEIRO';
                            const isCompraOuManut = l.compra_id || l.manutencao_id;
                            const editBtn = (isIntegrado || isCompraOuManut)
                                ? (() => {
                                    const mod = l.origem_modulo === 'COMPRAS' || l.compra_id ? 'Compras' : l.origem_modulo === 'MANUTENCAO' || l.manutencao_id ? 'Manutenção' : (l.origem_modulo || 'outro setor');
                                    return `<button class="btn-action edit is-integrado" onclick="editEntry('${l.id}', '${tipo}')" title="Ajustar Vencimentos e Parcelas (Integrado via ${mod})"><i data-lucide="calendar-clock"></i></button>`;
                                })()
                                : `<button class="btn-action edit" onclick="editEntry('${l.id}', '${tipo}')" title="Editar"><i data-lucide="edit-2"></i></button>`;

                            return `
                                ${editBtn}
                                <button class="btn-action delete" onclick="deleteEntry('${l.id}')" title="Excluir"><i data-lucide="trash-2"></i></button>
                            `;
                        })()}
                    </div>
                </td>
            </tr>
        `;
    }).join('');

    if (window.lucide) lucide.createIcons();
    renderDashboardPagar();
    renderDashboardReceber();
    updateBulkActionBar(tipo);
}

// --- Funções de Paginação da Tabela (Sync com Compras) ---
function changePageFinancial(tipo, delta) {
    if (tipo === 'PAGAR') {
        currentPagePagar += delta;
    } else if (tipo === 'RECEBER') {
        currentPageReceber += delta;
    }
    renderTable(tipo);
}

function setPageFinancial(tipo, page) {
    if (tipo === 'PAGAR') {
        currentPagePagar = page;
    } else if (tipo === 'RECEBER') {
        currentPageReceber = page;
    }
    renderTable(tipo);
}

function updateFinancialPaginationUI(tipo, totalRecords, startIdx, endIdx, totalPages, currentPage) {
    const infoEl = document.getElementById(tipo === 'PAGAR' ? 'paginationInfoPagar' : 'paginationInfoReceber');
    const prevBtn = document.getElementById(tipo === 'PAGAR' ? 'btnPrevPagePagar' : 'btnPrevPageReceber');
    const nextBtn = document.getElementById(tipo === 'PAGAR' ? 'btnNextPagePagar' : 'btnNextPageReceber');
    const numbersEl = document.getElementById(tipo === 'PAGAR' ? 'pageNumbersPagar' : 'pageNumbersReceber');

    if (infoEl) {
        infoEl.innerText = totalRecords === 0
            ? 'Mostrando 0-0 de 0 registros'
            : `Mostrando ${startIdx + 1}-${Math.min(endIdx, totalRecords)} de ${totalRecords} registros`;
    }
    if (prevBtn) prevBtn.disabled = currentPage <= 1;
    if (nextBtn) nextBtn.disabled = currentPage >= totalPages;

    if (numbersEl) {
        let html = '';
        const maxButtons = 5;
        let startPage = Math.max(1, currentPage - Math.floor(maxButtons / 2));
        let endPage = Math.min(totalPages, startPage + maxButtons - 1);
        if (endPage - startPage + 1 < maxButtons) {
            startPage = Math.max(1, endPage - maxButtons + 1);
        }

        for (let i = startPage; i <= endPage; i++) {
            html += `<button class="page-num ${i === currentPage ? 'active' : ''}" onclick="setPageFinancial('${tipo}', ${i})">${i}</button>`;
        }
        numbersEl.innerHTML = html;
    }
}

// --- Dashboard Logic ---
function renderDashboard() {
    const now = new Date();
    const currentMonth = now.getMonth();
    const currentYear = now.getFullYear();

    const monthEntries = state.lancamentos.filter(l => {
        if (!l.data_vencimento) return false;
        const d = new Date(l.data_vencimento + 'T12:00:00');
        return d.getMonth() === currentMonth && d.getFullYear() === currentYear;
    });

    const totalPagar = monthEntries.filter(l => l.tipo === 'PAGAR' && l.status !== 'CANCELADO').reduce((acc, l) => acc + (parseFloat(l.valor_total) || 0), 0);
    const totalReceber = monthEntries.filter(l => l.tipo === 'RECEBER' && l.status !== 'CANCELADO').reduce((acc, l) => acc + (parseFloat(l.valor_total) || 0), 0);
    const saldoTotal = state.contas.reduce((acc, c) => acc + (parseFloat(c.saldo_atual) || 0), 0);

    // Previsto 30 dias: saldo atual + a receber (próximos 30 dias) - a pagar (próximos 30 dias) em aberto
    const trintaDias = new Date();
    trintaDias.setDate(now.getDate() + 30);
    const entries30d = state.lancamentos.filter(l => {
        if (!l.data_vencimento || l.status === 'PAGO' || l.status === 'CANCELADO') return false;
        const d = new Date(l.data_vencimento + 'T12:00:00');
        return d >= now && d <= trintaDias;
    });
    const receber30d = entries30d.filter(l => l.tipo === 'RECEBER').reduce((acc, l) => acc + (parseFloat(l.valor_total) || 0), 0);
    const pagar30d = entries30d.filter(l => l.tipo === 'PAGAR').reduce((acc, l) => acc + (parseFloat(l.valor_total) || 0), 0);
    const kpiPrevistoVal = saldoTotal + receber30d - pagar30d;

    const elPagar = document.getElementById('kpi-pagar');
    if (elPagar) elPagar.innerText = formatCurrency(totalPagar);
    const elReceber = document.getElementById('kpi-receber');
    if (elReceber) elReceber.innerText = formatCurrency(totalReceber);
    const elSaldo = document.getElementById('kpi-saldo');
    if (elSaldo) elSaldo.innerText = formatCurrency(saldoTotal);
    const elPrevisto = document.getElementById('kpi-previsto');
    if (elPrevisto) elPrevisto.innerText = formatCurrency(kpiPrevistoVal);

    initCharts();
}

let cashflowChart = null;
let categoryChart = null;

function initCharts() {
    // 1. Chart: Cashflow (Entradas vs Saídas últimos 12 meses)
    const ctx = document.getElementById('cashflowChart');
    if (ctx) {
        if (cashflowChart) cashflowChart.destroy();

        // Calcular últimos 12 meses
        const labels = [];
        const dataIn = [];
        const dataOut = [];
        const now = new Date();

        for (let i = 11; i >= 0; i--) {
            const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
            labels.push(getMonthName(d.getMonth()) + '/' + d.getFullYear().toString().substring(2));
            
            const entries = state.lancamentos.filter(l => {
                if (!l.data_vencimento || l.status === 'CANCELADO') return false;
                const entryDate = new Date(l.data_vencimento + 'T12:00:00');
                return entryDate.getMonth() === d.getMonth() && entryDate.getFullYear() === d.getFullYear();
            });

            const totalIn = entries.filter(l => l.tipo === 'RECEBER').reduce((acc, l) => acc + (parseFloat(l.valor_total) || 0), 0);
            const totalOut = entries.filter(l => l.tipo === 'PAGAR').reduce((acc, l) => acc + (parseFloat(l.valor_total) || 0), 0);
            
            dataIn.push(totalIn);
            dataOut.push(totalOut);
        }

        cashflowChart = new Chart(ctx, {
            type: 'bar',
            data: {
                labels,
                datasets: [
                    { label: 'Entradas', data: dataIn, backgroundColor: '#10b981', borderRadius: 6 },
                    { label: 'Saídas', data: dataOut, backgroundColor: '#ef4444', borderRadius: 6 }
                ]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                scales: {
                    y: { grid: { color: 'rgba(255,255,255,0.05)' }, ticks: { color: '#94a3b8' } },
                    x: { grid: { display: false }, ticks: { color: '#94a3b8' } }
                },
                plugins: {
                    legend: { labels: { color: '#94a3b8', font: { family: 'Inter' } } }
                }
            }
        });
    }

    // 2. Chart: Despesas por Categoria (Doughnut)
    const ctxCat = document.getElementById('categoryChart');
    if (ctxCat) {
        if (categoryChart) categoryChart.destroy();

        // Filtrar despesas pagar ativas do ano corrente
        const currentYear = new Date().getFullYear();
        const despesasAno = state.lancamentos.filter(l => {
            if (l.tipo !== 'PAGAR' || l.status === 'CANCELADO' || !l.data_vencimento) return false;
            return new Date(l.data_vencimento + 'T12:00:00').getFullYear() === currentYear;
        });

        // Agrupar por categoria
        const categoryTotals = {};
        despesasAno.forEach(l => {
            const cat = state.categorias.find(c => c.id === l.categoria_id);
            const catName = cat ? cat.nome : 'Outras / Geral';
            categoryTotals[catName] = (categoryTotals[catName] || 0) + (parseFloat(l.valor_total) || 0);
        });

        const labels = Object.keys(categoryTotals);
        const data = Object.values(categoryTotals);

        // Palette harmoniosa e premium
        const colors = [
            '#6366f1', '#10b981', '#f59e0b', '#ec4899', 
            '#3b82f6', '#ef4444', '#8b5cf6', '#06b6d4', 
            '#84cc16', '#14b8a6', '#f43f5e', '#a855f7'
        ];

        categoryChart = new Chart(ctxCat, {
            type: 'doughnut',
            data: {
                labels,
                datasets: [{
                    data,
                    backgroundColor: colors.slice(0, labels.length),
                    borderWidth: 1,
                    borderColor: 'rgba(30, 41, 59, 0.8)'
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: {
                        position: 'right',
                        labels: { color: '#94a3b8', font: { family: 'Inter', size: 11 } }
                    }
                },
                cutout: '70%'
            }
        });
    }
}

// --- Sub-abas do Fluxo de Caixa ---
window.switchFluxoSubTab = function(subtab, event) {
    document.querySelectorAll('#tab-fluxo .subtab-item').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('#tab-fluxo .fluxo-subtab-content').forEach(c => c.style.display = 'none');

    if (event && event.target) {
        const btn = event.target.closest('.subtab-item');
        if (btn) btn.classList.add('active');
    } else {
        const btn = document.getElementById('btn-subtab-fluxo-' + subtab);
        if (btn) btn.classList.add('active');
    }
    const targetContent = document.getElementById('subtab-fluxo-' + subtab);
    if (targetContent) targetContent.style.display = 'block';

    if (subtab === 'contas') {
        renderFluxo();
    } else if (subtab === 'bancos') {
        renderBancoSubTab();
    }
};

window.changeFluxoPeriod = function(dir) {
    if (!state.periodoFluxo) state.periodoFluxo = new Date();
    state.periodoFluxo.setMonth(state.periodoFluxo.getMonth() + dir);
    renderFluxo();
};

window.fluxoViewMode = '3m';
window.fluxoActiveGroup = '';
window.fluxoMaxLevel = 0;
window.fluxoCollapsedCodes = new Set();

function isFluxoCodeHiddenByCollapse(code) {
    if (!code || !window.fluxoCollapsedCodes || window.fluxoCollapsedCodes.size === 0) return false;
    const parts = code.split('.');
    for (let i = 1; i < parts.length; i++) {
        const ancestor = parts.slice(0, i).join('.');
        if (window.fluxoCollapsedCodes.has(ancestor)) return true;
    }
    return false;
}

function calcFluxoMoM(atualPago, antPago, mainGroupCode) {
    const cur = parseFloat(atualPago) || 0;
    const prev = parseFloat(antPago) || 0;
    const isOutflow = (mainGroupCode === '02' || mainGroupCode === '04');

    if (Math.abs(prev) <= 0.001) {
        if (Math.abs(cur) > 0.001) {
            return {
                text: 'Novo',
                pdfText: 'Novo',
                pct: null,
                cls: isOutflow ? 'dre-mom-bad' : 'dre-mom-good'
            };
        }
        return null;
    }

    const pct = ((cur - prev) / Math.abs(prev)) * 100;
    const rounded = pct.toFixed(1).replace('.', ',');
    if (Math.abs(pct) < 0.05) {
        return { text: '0,0%', pdfText: '0,0%', pct: 0, cls: 'dre-mom-neutral' };
    }
    if (pct > 0) {
        return {
            text: `▲ +${rounded}%`,
            pdfText: `+${rounded}%`,
            pct,
            cls: isOutflow ? 'dre-mom-bad' : 'dre-mom-good'
        };
    }
    return {
        text: `▼ ${rounded}%`,
        pdfText: `${rounded}%`,
        pct,
        cls: isOutflow ? 'dre-mom-good' : 'dre-mom-bad'
    };
}

window.setFluxoViewMode = function(mode) {
    window.fluxoViewMode = (mode === '1m') ? '1m' : '3m';
    const btn3m = document.getElementById('btn-fluxo-mode-3m');
    const btn1m = document.getElementById('btn-fluxo-mode-1m');
    if (btn3m) btn3m.classList.toggle('active', window.fluxoViewMode === '3m');
    if (btn1m) btn1m.classList.toggle('active', window.fluxoViewMode === '1m');

    const tbl = document.getElementById('fluxo-dre-table');
    if (tbl) tbl.classList.toggle('fluxo-mode-1m', window.fluxoViewMode === '1m');

    window.filterFluxoPlanoTree();
};

window.setFluxoGroupFilter = function(groupCode) {
    if (groupCode && window.fluxoActiveGroup === groupCode) {
        window.fluxoActiveGroup = '';
    } else {
        window.fluxoActiveGroup = groupCode || '';
    }
    document.querySelectorAll('.fluxo-kpi-card').forEach(card => {
        const g = card.getAttribute('data-group') || '';
        const isActive = g === window.fluxoActiveGroup;
        card.classList.toggle('fluxo-kpi-active', isActive);
    });
    window.filterFluxoPlanoTree();
};

window.setFluxoLevel = function(lvl) {
    const levelNum = parseInt(lvl, 10) || 0;
    window.fluxoMaxLevel = levelNum;
    const btn1 = document.getElementById('btn-fluxo-lvl-1');
    const btn2 = document.getElementById('btn-fluxo-lvl-2');
    const btn0 = document.getElementById('btn-fluxo-lvl-0');
    if (btn1) btn1.classList.toggle('active', levelNum === 1);
    if (btn2) btn2.classList.toggle('active', levelNum === 2);
    if (btn0) btn0.classList.toggle('active', levelNum === 0);

    window.fluxoCollapsedCodes.clear();
    if (levelNum > 0 && fluxoPlanoCacheData && fluxoPlanoCacheData.categorias) {
        const parentCodes = fluxoPlanoCacheData.parentCodes || new Set();
        fluxoPlanoCacheData.categorias.forEach(c => {
            const code = c.codigo || '';
            const cLvl = code.split('.').length;
            if (parentCodes.has(code) && cLvl >= levelNum) {
                window.fluxoCollapsedCodes.add(code);
            }
        });
    }
    window.filterFluxoPlanoTree();
};

window.toggleFluxoNode = function(code) {
    if (!code) return;
    if (window.fluxoCollapsedCodes.has(code)) {
        window.fluxoCollapsedCodes.delete(code);
    } else {
        window.fluxoCollapsedCodes.add(code);
    }
    ['btn-fluxo-lvl-1', 'btn-fluxo-lvl-2', 'btn-fluxo-lvl-0'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.classList.remove('active');
    });
    window.filterFluxoPlanoTree();
};

window.filterFluxoPlanoTree = function() {
    const query = (document.getElementById('fluxo-search-input')?.value || '').toLowerCase().trim();
    const isOneMonth = window.fluxoViewMode === '1m';
    const activeGroup = window.fluxoActiveGroup || '';
    const rows = document.querySelectorAll('#fluxoPlanoTbody tr[data-code]');
    rows.forEach(tr => {
        const code = tr.getAttribute('data-code') || '';
        const name = tr.getAttribute('data-name') || '';
        const group = tr.getAttribute('data-group') || code.split('.')[0];
        const hasVal = isOneMonth
            ? (tr.getAttribute('data-has-value-atual') === 'true')
            : (tr.getAttribute('data-has-value') === 'true');
        const matchesQuery = !query || code.toLowerCase().includes(query) || name.toLowerCase().includes(query);
        const matchesZerado = !window.fluxoHideZeradosActive || hasVal;
        const matchesGroup = !activeGroup || group === activeGroup;
        const hiddenByCollapse = !query && isFluxoCodeHiddenByCollapse(code);

        tr.classList.toggle('dre-node-collapsed', window.fluxoCollapsedCodes.has(code));

        if (matchesQuery && matchesZerado && matchesGroup && !hiddenByCollapse) {
            tr.style.display = '';
        } else {
            tr.style.display = 'none';
        }
    });
};

function populateFluxoBankSelect() {
    const sel = document.getElementById('fluxo-banco-filter');
    if (!sel) return;
    const currentVal = sel.value;
    const options = (state.contas || []).map(c => `<option value="${c.id}">${c.nome_banco || c.nome} (${c.agencia || ''}-${c.conta || ''})</option>`).join('');
    sel.innerHTML = '<option value="">(TODOS OS BANCOS)</option>' + options;
    sel.value = currentVal;
}

async function refreshFluxoView() {
    const btns = document.querySelectorAll('button[onclick*="refreshFluxoView"], button[onclick*="renderFluxo"]');
    btns.forEach(b => {
        b.disabled = true;
        b.innerHTML = '<i data-lucide="refresh-cw" class="spin"></i> Atualizando...';
    });
    if (window.lucide) lucide.createIcons();

    try {
        await loadInitialData();
        await renderFluxo();
        if (typeof showToast === 'function') {
            showToast('Dados do Fluxo de Caixa recarregados com sucesso!', 'success');
        }
    } catch (e) {
        console.error('[refreshFluxoView] Erro ao recarregar dados:', e);
    } finally {
        btns.forEach(b => {
            b.disabled = false;
            b.innerHTML = '<i data-lucide="refresh-cw"></i> Atualizar View';
        });
        if (window.lucide) lucide.createIcons();
    }
}
window.refreshFluxoView = refreshFluxoView;

let fluxoPlanoCacheData = [];

async function renderFluxo() {
    const tbody = document.getElementById('fluxoPlanoTbody');
    if (!tbody) return;

    populateFluxoBankSelect();

    if (!state.periodoFluxo) state.periodoFluxo = new Date();
    const refDate = state.periodoFluxo;

    // Calcular as 3 datas dos meses: Anterior, Atual e Posterior
    const dateAnt   = new Date(refDate.getFullYear(), refDate.getMonth() - 1, 1);
    const dateAtual = new Date(refDate.getFullYear(), refDate.getMonth(), 1);
    const datePost  = new Date(refDate.getFullYear(), refDate.getMonth() + 1, 1);

    const monthNames = ['JANEIRO', 'FEVEREIRO', 'MARÇO', 'ABRIL', 'MAIO', 'JUNHO', 'JULHO', 'AGOSTO', 'SETEMBRO', 'OUTUBRO', 'NOVEMBRO', 'DEZEMBRO'];

    const keyAnt   = `${dateAnt.getFullYear()}-${String(dateAnt.getMonth() + 1).padStart(2, '0')}`;
    const keyAtual = `${dateAtual.getFullYear()}-${String(dateAtual.getMonth() + 1).padStart(2, '0')}`;
    const keyPost  = `${datePost.getFullYear()}-${String(datePost.getMonth() + 1).padStart(2, '0')}`;

    const labelAnt   = `${monthNames[dateAnt.getMonth()]} / ${dateAnt.getFullYear()}`;
    const labelAtual = `${monthNames[dateAtual.getMonth()]} / ${dateAtual.getFullYear()}`;
    const labelPost  = `${monthNames[datePost.getMonth()]} / ${datePost.getFullYear()}`;

    // Atualizar títulos na interface
    const spanPeriod = document.getElementById('fluxo-current-period');
    if (spanPeriod) spanPeriod.innerText = `${monthNames[dateAtual.getMonth()]} ${dateAtual.getFullYear()}`;

    const bancoId = document.getElementById('fluxo-banco-filter')?.value || '';

    // 1. Tentar consultar a View SQL 'view_fin_fluxo_plano_contas_mensal'
    const totalsByCat = {}; // catId -> { ant:{pago:0,prev:0}, atual:{pago:0,prev:0}, post:{pago:0,prev:0} }
    let viewSuccess = false;

    try {
        if (!supabaseClient) throw new Error('supabaseClient não inicializado');
        let q = supabaseClient.from('view_fin_fluxo_plano_contas_mensal').select('*').in('ano_mes', [keyAnt, keyAtual, keyPost]);
        if (bancoId) q = q.eq('conta_bancaria_id', bancoId);
        const { data, error } = await q;

        if (!error && data && data.length > 0) {
            let hasNonZeroData = false;
            data.forEach(r => {
                const catId = r.categoria_id;
                if (!totalsByCat[catId]) {
                    totalsByCat[catId] = {
                        ant:   { pago: 0, prev: 0 },
                        atual: { pago: 0, prev: 0 },
                        post:  { pago: 0, prev: 0 }
                    };
                }

                // Suportar tanto a nova view (total_realizado) quanto a view legada (total_valor)
                let valPago = 0;
                let valPrev = 0;

                if (r.total_realizado !== undefined || r.total_previsao !== undefined) {
                    valPago = parseFloat(r.total_realizado) || 0;
                    valPrev = parseFloat(r.total_previsao) || 0;
                } else if (r.total_valor !== undefined) {
                    valPago = parseFloat(r.total_valor) || 0;
                }

                if (valPago > 0 || valPrev > 0) hasNonZeroData = true;

                if (r.ano_mes === keyAnt)   { totalsByCat[catId].ant.pago   += valPago; totalsByCat[catId].ant.prev   += valPrev; }
                if (r.ano_mes === keyAtual) { totalsByCat[catId].atual.pago += valPago; totalsByCat[catId].atual.prev += valPrev; }
                if (r.ano_mes === keyPost)  { totalsByCat[catId].post.pago  += valPago; totalsByCat[catId].post.prev  += valPrev; }
            });

            if (hasNonZeroData) viewSuccess = true;
        }
    } catch(e) {
        console.warn('[FluxoView] Não foi possível consultar a view SQL, utilizando agregação local:', e);
    }

    // 2. Agregação local de alta precisão a partir do state.lancamentos (executada caso a view SQL não tenha retornado dados)
    if (!viewSuccess) {
        (state.lancamentos || []).forEach(l => {
            if (l.status === 'CANCELADO' || !l.categoria_id) return;
            if (bancoId && l.conta_bancaria_id !== bancoId) return;

            const isPago = (l.status === 'PAGO' || l.status === 'RECEBIDO');
            const isParcial = (l.status === 'PARCIAL');

            const catId = l.categoria_id;
            if (!totalsByCat[catId]) {
                totalsByCat[catId] = {
                    ant:   { pago: 0, prev: 0 },
                    atual: { pago: 0, prev: 0 },
                    post:  { pago: 0, prev: 0 }
                };
            }

            // Cálculo da base (Valor Líquido para RECEBER vs Bruto para PAGAR)
            let valValido = 0;
            let valPrevisao = 0;

            if (l.tipo === 'RECEBER') {
                const bruto = parseFloat(l.valor_total) || 0;
                const trib = parseFloat(l.valor_tributo_total) || ( (parseFloat(l.valor_inss)||0) + (parseFloat(l.valor_iss)||0) + (parseFloat(l.valor_ir)||0) );
                const liquido = Math.max(0, bruto - trib);
                valValido = parseFloat(l.valor_pago) || liquido;
                valPrevisao = liquido;
            } else {
                valValido = parseFloat(l.valor_pago) || parseFloat(l.valor_total) || 0;
                valPrevisao = parseFloat(l.valor_total) || parseFloat(l.valor_pago) || 0;
            }

            if (isParcial) {
                const pagoVal = parseFloat(l.valor_pago) || 0;
                const prevVal = Math.max(0, valPrevisao - pagoVal);

                // 1. Realizado no mês do pagamento (Regime de Caixa)
                if (pagoVal > 0) {
                    const datePagStr = l.data_pagamento || l.data_vencimento || l.data_competencia;
                    const anoMesPag = datePagStr ? datePagStr.substring(0, 7) : null;
                    if (anoMesPag === keyAnt) totalsByCat[catId].ant.pago += pagoVal;
                    else if (anoMesPag === keyAtual) totalsByCat[catId].atual.pago += pagoVal;
                    else if (anoMesPag === keyPost) totalsByCat[catId].post.pago += pagoVal;
                }

                // 2. Previsão restante no mês do vencimento (Saldo a Quitar)
                if (prevVal > 0) {
                    const dateVencStr = l.data_vencimento || l.data_competencia || l.data_pagamento;
                    const anoMesVenc = dateVencStr ? dateVencStr.substring(0, 7) : null;
                    if (anoMesVenc === keyAnt) totalsByCat[catId].ant.prev += prevVal;
                    else if (anoMesVenc === keyAtual) totalsByCat[catId].atual.prev += prevVal;
                    else if (anoMesVenc === keyPost) totalsByCat[catId].post.prev += prevVal;
                }
            } else {
                const dateStr = isPago
                    ? (l.data_pagamento || l.data_vencimento || l.data_competencia)
                    : (l.data_vencimento || l.data_competencia || l.data_pagamento);
                if (!dateStr) return;

                const anoMes = dateStr.substring(0, 7);
                if (anoMes !== keyAnt && anoMes !== keyAtual && anoMes !== keyPost) return;

                const targetMonth = (anoMes === keyAnt) ? totalsByCat[catId].ant : ((anoMes === keyAtual) ? totalsByCat[catId].atual : totalsByCat[catId].post);

                if (isPago) {
                    targetMonth.pago += valValido;
                } else {
                    targetMonth.prev += valPrevisao;
                }
            }
        });
    }

    // 2.1 Segregação Contábil de Juros no Plano de Contas
    // Garante que o valor da despesa original fique com o valor base e a diferença de juros seja alocada em Despesas Financeiras / Juros
    const catJuros = (state.categorias || []).find(c =>
        (c.codigo && (c.codigo.includes('04.004.0009.0268') || c.codigo === '4.3.01')) ||
        (c.nome && c.nome.toUpperCase().includes('JUROS PAGOS')) ||
        (c.nome && c.nome.toUpperCase().includes('JUROS PASSIVOS')) ||
        (c.nome && c.nome.toUpperCase().includes('JUROS'))
    );

    if (catJuros) {
        (state.lancamentos || []).forEach(l => {
            if (l.status === 'CANCELADO' || !l.categoria_id) return;
            if (bancoId && l.conta_bancaria_id !== bancoId) return;
            const isPago = (l.status === 'PAGO' || l.status === 'RECEBIDO');
            if (!isPago || l.tipo !== 'PAGAR') return;
            const valJuros = parseFloat(l.valor_juros) || 0;
            if (valJuros <= 0) return;

            const dateStr = l.data_pagamento || l.data_vencimento || l.data_competencia;
            if (!dateStr) return;
            const anoMes = dateStr.substring(0, 7);
            if (anoMes !== keyAnt && anoMes !== keyAtual && anoMes !== keyPost) return;

            const catId = l.categoria_id;
            const jurosCatId = catJuros.id;

            if (!totalsByCat[jurosCatId]) {
                totalsByCat[jurosCatId] = {
                    ant:   { pago: 0, prev: 0 },
                    atual: { pago: 0, prev: 0 },
                    post:  { pago: 0, prev: 0 }
                };
            }

            const targetCat = (anoMes === keyAnt) ? totalsByCat[catId]?.ant : ((anoMes === keyAtual) ? totalsByCat[catId]?.atual : totalsByCat[catId]?.post);
            const targetJuros = (anoMes === keyAnt) ? totalsByCat[jurosCatId]?.ant : ((anoMes === keyAtual) ? totalsByCat[jurosCatId]?.atual : totalsByCat[jurosCatId]?.post);

            if (targetCat && targetJuros && targetCat !== targetJuros) {
                targetCat.pago = Math.max(0, targetCat.pago - valJuros);
                targetJuros.pago += valJuros;
            }
        });
    }

    // 3. Rollup Hierárquico dos Valores por Código de Plano de Contas
    const categorias = [...(state.categorias || [])].sort((a,b) => a.codigo.localeCompare(b.codigo, undefined, { numeric: true }));

    const nodeValues = {}; // code -> { ant:{pago:0,prev:0}, atual:{pago:0,prev:0}, post:{pago:0,prev:0} }
    categorias.forEach(c => {
        nodeValues[c.codigo] = {
            ant:   { pago: 0, prev: 0 },
            atual: { pago: 0, prev: 0 },
            post:  { pago: 0, prev: 0 }
        };
    });

    // Atribuir valores diretos das categorias
    categorias.forEach(c => {
        const direct = totalsByCat[c.id];
        if (direct) {
            nodeValues[c.codigo].ant.pago   += direct.ant.pago;
            nodeValues[c.codigo].ant.prev   += direct.ant.prev;
            nodeValues[c.codigo].atual.pago += direct.atual.pago;
            nodeValues[c.codigo].atual.prev += direct.atual.prev;
            nodeValues[c.codigo].post.pago  += direct.post.pago;
            nodeValues[c.codigo].post.prev  += direct.post.prev;
        }
    });

    // Somar filhos nos pais hierarquicamente
    const sortedDesc = [...categorias].sort((a,b) => b.codigo.length - a.codigo.length);
    sortedDesc.forEach(cat => {
        const code = cat.codigo;
        const parts = code.split('.');
        if (parts.length > 1) {
            const parentCode = parts.slice(0, -1).join('.');
            if (nodeValues[parentCode]) {
                nodeValues[parentCode].ant.pago   += nodeValues[code].ant.pago;
                nodeValues[parentCode].ant.prev   += nodeValues[code].ant.prev;
                nodeValues[parentCode].atual.pago += nodeValues[code].atual.pago;
                nodeValues[parentCode].atual.prev += nodeValues[code].atual.prev;
                nodeValues[parentCode].post.pago  += nodeValues[code].post.pago;
                nodeValues[parentCode].post.prev  += nodeValues[code].post.prev;
            }
        }
    });

    // 4. Calcular KPIs Principais para o Mês Atual (Foco Principal: REALIZADO PAGO + PREVISÃO EM LARANJA)
    const emptyMonth = { pago: 0, prev: 0 };
    const gAtivo   = nodeValues['01'] || { ant: emptyMonth, atual: emptyMonth, post: emptyMonth };
    const gPassivo = nodeValues['02'] || { ant: emptyMonth, atual: emptyMonth, post: emptyMonth };
    const gReceita = nodeValues['03'] || { ant: emptyMonth, atual: emptyMonth, post: emptyMonth };
    const gDespesa = nodeValues['04'] || { ant: emptyMonth, atual: emptyMonth, post: emptyMonth };

    const resAntPago   = gReceita.ant.pago - gDespesa.ant.pago;
    const resAtualPago = gReceita.atual.pago - gDespesa.atual.pago;
    const resPostPago  = gReceita.post.pago - gDespesa.post.pago;

    const resAntPrev   = gReceita.ant.prev - gDespesa.ant.prev;
    const resAtualPrev = gReceita.atual.prev - gDespesa.atual.prev;
    const resPostPrev  = gReceita.post.prev - gDespesa.post.prev;

    const renderHeaderTitle = (title, valPago, valPrev) => {
        let prevSub = '';
        if (valPrev && Math.abs(valPrev) > 0.001) {
            prevSub = `<span style="font-size:0.75rem; font-weight:700; color:#d97706; background:rgba(245,158,11,0.12); padding:1px 6px; border-radius:4px; margin-top:3px; display:inline-block;">Prev: ${formatCurrency(valPrev)}</span>`;
        }
        return `
            <div style="display:flex; flex-direction:column; align-items:flex-end; gap:2px;">
                <span>${title}</span>
                <span class="dre-header-total-val">${formatCurrency(valPago)}</span>
                ${prevSub}
            </div>
        `;
    };

    const thAntElement   = document.getElementById('th-mes-anterior');
    const thAtualElement = document.getElementById('th-mes-atual');
    const thPostElement  = document.getElementById('th-mes-posterior');

    if (thAntElement)   thAntElement.innerHTML   = renderHeaderTitle(labelAnt, resAntPago, resAntPrev);
    if (thAtualElement) thAtualElement.innerHTML = renderHeaderTitle(labelAtual, resAtualPago, resAtualPrev);
    if (thPostElement)  thPostElement.innerHTML  = renderHeaderTitle(labelPost, resPostPago, resPostPrev);

    const kpiAtivo   = document.getElementById('fluxo-kpi-ativo');
    const kpiPassivo = document.getElementById('fluxo-kpi-passivo');
    const kpiReceita = document.getElementById('fluxo-kpi-receita');
    const kpiDespesa = document.getElementById('fluxo-kpi-despesa');
    const kpiRes     = document.getElementById('fluxo-kpi-resultado');

    const renderKpiValue = (el, valPago, valPrev) => {
        if (!el) return;
        let html = `<span>${formatCurrency(valPago)}</span>`;
        if (valPrev && Math.abs(valPrev) > 0.001) {
            html += `<span style="font-size:0.72rem; font-weight:700; color:#d97706; display:block; margin-top:2px;">Prev: ${formatCurrency(valPrev)}</span>`;
        }
        el.innerHTML = html;
    };

    renderKpiValue(kpiAtivo, gAtivo.atual.pago, gAtivo.atual.prev);
    renderKpiValue(kpiPassivo, gPassivo.atual.pago, gPassivo.atual.prev);
    renderKpiValue(kpiReceita, gReceita.atual.pago, gReceita.atual.prev);
    renderKpiValue(kpiDespesa, gDespesa.atual.pago, gDespesa.atual.prev);
    renderKpiValue(kpiRes, resAtualPago, resAtualPrev);

    if (!categorias.length) {
        tbody.innerHTML = '<tr><td colspan="4" class="table-empty">Nenhum plano de contas cadastrado. Cadastre em Configurações > Plano de Contas.</td></tr>';
        return;
    }

    const bancoSel = document.getElementById('fluxo-banco-filter');
    const bancoLabel = bancoSel ? (bancoSel.options[bancoSel.selectedIndex]?.text || '(TODOS OS BANCOS)') : '(TODOS OS BANCOS)';

    const parentCodes = new Set();
    categorias.forEach(c => {
        const parts = (c.codigo || '').split('.');
        for (let i = 1; i < parts.length; i++) {
            parentCodes.add(parts.slice(0, i).join('.'));
        }
    });

    fluxoPlanoCacheData = {
        labelAnt,
        labelAtual,
        labelPost,
        keyAnt,
        keyAtual,
        keyPost,
        bancoId,
        bancoLabel,
        categorias,
        nodeValues,
        parentCodes,
        kpis: {
            ativo: gAtivo.atual,
            passivo: gPassivo.atual,
            receita: gReceita.atual,
            despesa: gDespesa.atual,
            resultado: { pago: resAtualPago, prev: resAtualPrev }
        },
        headerTotals: {
            ant: { pago: resAntPago, prev: resAntPrev },
            atual: { pago: resAtualPago, prev: resAtualPrev },
            post: { pago: resPostPago, prev: resPostPrev }
        }
    };

    // 5. Renderizar Tabela DRE (Foco Principal: REALIZADO PAGO + PREVISÃO EM LARANJA)
    tbody.innerHTML = categorias.map(c => {
        const code = c.codigo;
        const safeCodeAttr = String(code).replace(/'/g, "\\'");
        const level = code.split('.').length;
        const hasChildren = parentCodes.has(code);
        const emptyNode = { pago: 0, prev: 0 };
        const vals = nodeValues[code] || { ant: emptyNode, atual: emptyNode, post: emptyNode };
        const mainGroupCode = code.split('.')[0];
        const groupBaseVal = nodeValues[mainGroupCode] || { ant: emptyNode, atual: emptyNode, post: emptyNode };

        const indentPx = (level - 1) * 18;
        const levelClass = `dre-row-level-${Math.min(level, 4)}`;

        const formatCol = (itemMonth, groupMonth, momInfo = null) => {
            const valPago = itemMonth.pago || 0;
            const valPrev = itemMonth.prev || 0;
            const basePago = groupMonth.pago || 0;

            const numStrPago = formatCurrency(valPago);
            const pctPago = basePago > 0 ? ((valPago / basePago) * 100).toFixed(2) + '%' : '0,00%';

            let momBadgeHtml = '';
            if (momInfo) {
                momBadgeHtml = `<span class="dre-mom-badge ${momInfo.cls}" title="Variação em relação ao mês anterior (${labelAnt})">${momInfo.text}</span>`;
            }

            let prevBadge = '';
            if (valPrev && Math.abs(valPrev) > 0.001) {
                prevBadge = `<span style="font-size:0.72rem; font-weight:700; color:#d97706; background:rgba(245,158,11,0.12); padding:1px 6px; border-radius:4px; margin-top:3px; display:inline-block;" title="Previsão de contas a pagar/pendentes">Prev: ${formatCurrency(valPrev)}</span>`;
            }

            return `<div style="display:flex; flex-direction:column; align-items:flex-end;">
                        <span style="font-weight:700; color:${valPago > 0 ? 'inherit' : 'var(--text-muted)'}">${numStrPago}</span>
                        <span style="font-size:0.72rem; opacity:0.85; display:inline-flex; align-items:center; justify-content:flex-end; flex-wrap:wrap; gap:2px;">(${pctPago})${momBadgeHtml}</span>
                        ${prevBadge}
                    </div>`;
        };

        const momInfo = calcFluxoMoM(vals.atual.pago, vals.ant.pago, mainGroupCode);

        const hasValueAtual = Math.abs(vals.atual.pago) > 0.001 || Math.abs(vals.atual.prev) > 0.001;
        const hasValue = Math.abs(vals.ant.pago) > 0.001 || Math.abs(vals.ant.prev) > 0.001 ||
                         hasValueAtual ||
                         Math.abs(vals.post.pago) > 0.001 || Math.abs(vals.post.prev) > 0.001;

        const nameControlHtml = hasChildren
            ? `<span class="dre-tree-chevron"><i data-lucide="chevron-down" style="width:13px;height:13px;"></i></span>`
            : `<span style="display:inline-block; width:18px; margin-right:4px;"></span>`;

        return `
            <tr data-code="${code}" data-name="${c.nome}" data-level="${level}" data-group="${mainGroupCode}" data-has-children="${hasChildren}" data-has-value="${hasValue}" data-has-value-atual="${hasValueAtual}" class="${levelClass}">
                <td class="${hasChildren ? 'dre-name-clickable' : ''}" ${hasChildren ? `onclick="toggleFluxoNode('${safeCodeAttr}')"` : ''} style="padding: 0.65rem 1rem 0.65rem ${indentPx + 12}px;" title="${hasChildren ? 'Clique para expandir ou recolher subcontas' : ''}">
                    ${nameControlHtml}<span class="dre-code-badge" style="margin-right: 8px;">${code}</span><span>${c.nome}</span>
                </td>
                <td class="dre-col-ant dre-val-cell" onclick="openFluxoDrilldown('${safeCodeAttr}', 'ant')" title="Clique para ver os lançamentos de ${labelAnt}" style="padding: 0.65rem 1rem; text-align: right; font-family: 'JetBrains Mono', monospace;">
                    ${formatCol(vals.ant, groupBaseVal.ant)}
                </td>
                <td class="dre-cell-mes-atual dre-val-cell" onclick="openFluxoDrilldown('${safeCodeAttr}', 'atual')" title="Clique para ver os lançamentos de ${labelAtual}" style="padding: 0.65rem 1rem; text-align: right; font-family: 'JetBrains Mono', monospace;">
                    ${formatCol(vals.atual, groupBaseVal.atual, momInfo)}
                </td>
                <td class="dre-col-post dre-val-cell" onclick="openFluxoDrilldown('${safeCodeAttr}', 'post')" title="Clique para ver os lançamentos de ${labelPost}" style="padding: 0.65rem 1rem; text-align: right; font-family: 'JetBrains Mono', monospace;">
                    ${formatCol(vals.post, groupBaseVal.post)}
                </td>
            </tr>
        `;
    }).join('');

    if (window.lucide) lucide.createIcons();

    const tbl = document.getElementById('fluxo-dre-table');
    if (tbl) tbl.classList.toggle('fluxo-mode-1m', window.fluxoViewMode === '1m');

    // Re-aplicar ocultação de zerados, grupo, árvore e busca rápida
    if (typeof window.filterFluxoPlanoTree === 'function') {
        window.filterFluxoPlanoTree();
    }
}

window.fluxoHideZeradosActive = false;

window.toggleFluxoZerados = function() {
    window.fluxoHideZeradosActive = !window.fluxoHideZeradosActive;
    const btn = document.getElementById('btn-toggle-fluxo-zerados');
    if (btn) {
        if (window.fluxoHideZeradosActive) {
            btn.className = 'fhist-btn-gerar';
            btn.style.height = '40px';
            btn.style.borderRadius = '10px';
            btn.style.fontSize = '0.85rem';
            btn.style.padding = '0 1.1rem';
            btn.innerHTML = `<i data-lucide="eye" style="width:16px;height:16px;"></i> <span>Exibir Todos</span>`;
        } else {
            btn.className = 'fhist-btn-clear';
            btn.style.height = '40px';
            btn.style.borderRadius = '10px';
            btn.style.fontSize = '0.85rem';
            btn.style.padding = '0 1.1rem';
            btn.style.background = '#ffffff';
            btn.style.borderColor = 'rgba(45, 158, 107, 0.3)';
            btn.style.color = '#2d9e6b';
            btn.innerHTML = `<i data-lucide="eye-off" style="width:16px;height:16px;color:#059669;"></i> <span>Ocultar Zerados</span>`;
        }
        if (window.lucide) lucide.createIcons();
    }
    window.applyFluxoZeradosFilter();
};

window.applyFluxoZeradosFilter = function() {
    if (typeof window.filterFluxoPlanoTree === 'function') {
        window.filterFluxoPlanoTree();
    }
};

function getVisibleFluxoPlanoRows() {
    if (!fluxoPlanoCacheData || !fluxoPlanoCacheData.categorias) return [];
    const { categorias, nodeValues } = fluxoPlanoCacheData;
    const query = (document.getElementById('fluxo-search-input')?.value || '').toLowerCase().trim();
    const hideZerados = !!window.fluxoHideZeradosActive;
    const isOneMonth = window.fluxoViewMode === '1m';
    const activeGroup = window.fluxoActiveGroup || '';
    const emptyNode = { pago: 0, prev: 0 };

    return categorias.filter(c => {
        const code = c.codigo || '';
        const name = c.nome || '';
        const group = code.split('.')[0];
        const vals = nodeValues[code] || { ant: emptyNode, atual: emptyNode, post: emptyNode };
        const hasValAtual = Math.abs(vals.atual?.pago || 0) > 0.001 || Math.abs(vals.atual?.prev || 0) > 0.001;
        const hasVal = isOneMonth
            ? hasValAtual
            : (Math.abs(vals.ant?.pago || 0) > 0.001 || Math.abs(vals.ant?.prev || 0) > 0.001 ||
               hasValAtual ||
               Math.abs(vals.post?.pago || 0) > 0.001 || Math.abs(vals.post?.prev || 0) > 0.001);
        const matchesQuery = !query || code.toLowerCase().includes(query) || name.toLowerCase().includes(query);
        const matchesZerado = !hideZerados || hasVal;
        const matchesGroup = !activeGroup || group === activeGroup;
        const hiddenByCollapse = !query && isFluxoCodeHiddenByCollapse(code);
        return matchesQuery && matchesZerado && matchesGroup && !hiddenByCollapse;
    });
}

function getFluxoExportMeta() {
    const query = (document.getElementById('fluxo-search-input')?.value || '').trim();
    const bancoSel = document.getElementById('fluxo-banco-filter');
    const bancoLabel = bancoSel
        ? (bancoSel.options[bancoSel.selectedIndex]?.text || fluxoPlanoCacheData?.bancoLabel || '(TODOS OS BANCOS)')
        : (fluxoPlanoCacheData?.bancoLabel || '(TODOS OS BANCOS)');
    const emptyMonth = { pago: 0, prev: 0 };
    const kpis = fluxoPlanoCacheData?.kpis || {
        ativo: emptyMonth,
        passivo: emptyMonth,
        receita: emptyMonth,
        despesa: emptyMonth,
        resultado: emptyMonth
    };
    const headerTotals = fluxoPlanoCacheData?.headerTotals || {
        ant: emptyMonth,
        atual: emptyMonth,
        post: emptyMonth
    };
    const groupLabels = {
        '01': '01 - ATIVO',
        '02': '02 - PASSIVO',
        '03': '03 - RECEITA',
        '04': '04 - DESPESA'
    };
    const activeGroup = window.fluxoActiveGroup || '';
    const viewMode = window.fluxoViewMode === '1m' ? '1m' : '3m';
    return {
        query,
        bancoLabel,
        hideZerados: !!window.fluxoHideZeradosActive,
        viewMode,
        activeGroup,
        activeGroupLabel: groupLabels[activeGroup] || 'Todos',
        kpis,
        headerTotals
    };
}

window.exportFluxoPlanoExcel = function() {
    if (typeof XLSX === 'undefined') {
        alert('Biblioteca XLSX não carregada. Recarregue a página.');
        return;
    }
    if (!fluxoPlanoCacheData || !fluxoPlanoCacheData.categorias) {
        alert('Nenhum dado do movimento de contas para exportar.');
        return;
    }

    const visibleRows = getVisibleFluxoPlanoRows();
    if (!visibleRows.length) {
        if (typeof showToast === 'function') showToast('Nenhum registro visível com os filtros atuais.', 'info');
        else alert('Nenhum registro visível com os filtros atuais.');
        return;
    }

    const { labelAnt, labelAtual, labelPost, nodeValues } = fluxoPlanoCacheData;
    const { query, bancoLabel, hideZerados, viewMode, activeGroup, activeGroupLabel, kpis, headerTotals } = getFluxoExportMeta();
    const isOneMonth = viewMode === '1m';
    const emptyNode = { pago: 0, prev: 0 };
    const toNum = (v) => Number((parseFloat(v) || 0).toFixed(2));

    const filterParts = [
        `Competência: ${labelAtual}`,
        `Exibição: ${isOneMonth ? 'Apenas Mês Selecionado' : '3 Meses'}`,
        `Banco: ${bancoLabel}`,
        `Ocultar Zerados: ${hideZerados ? 'SIM' : 'NÃO'}`,
        `Contas Exibidas: ${visibleRows.length}`
    ];
    if (activeGroup) filterParts.push(`Grupo: ${activeGroupLabel}`);
    if (query) filterParts.push(`Busca: "${query}"`);

    const headerRow = isOneMonth
        ? [
            'Código',
            'Plano de Contas / Conta',
            'Tipo',
            `${labelAtual} (Realizado)`,
            `${labelAtual} (Previsão)`,
            `Var. % vs ${labelAnt}`
        ]
        : [
            'Código',
            'Plano de Contas / Conta',
            'Tipo',
            `${labelAnt} (Realizado)`,
            `${labelAnt} (Previsão)`,
            `${labelAtual} (Realizado)`,
            `${labelAtual} (Previsão)`,
            `${labelPost} (Realizado)`,
            `${labelPost} (Previsão)`,
            `Var. % vs ${labelAnt}`
        ];

    const totalMom = calcFluxoMoM(headerTotals.atual?.pago, headerTotals.ant?.pago, '03');
    const totalRow = isOneMonth
        ? [
            'TOTAL',
            'RESULTADO LÍQUIDO DO PERÍODO',
            '',
            toNum(headerTotals.atual?.pago),
            toNum(headerTotals.atual?.prev),
            totalMom ? totalMom.pdfText : '-'
        ]
        : [
            'TOTAL',
            'RESULTADO LÍQUIDO DO PERÍODO',
            '',
            toNum(headerTotals.ant?.pago),
            toNum(headerTotals.ant?.prev),
            toNum(headerTotals.atual?.pago),
            toNum(headerTotals.atual?.prev),
            toNum(headerTotals.post?.pago),
            toNum(headerTotals.post?.prev),
            totalMom ? totalMom.pdfText : '-'
        ];

    const aoa = [
        ['FROTALINK - MOVIMENTAÇÃO DO PLANO DE CONTAS'],
        [filterParts.join('  |  ')],
        [],
        [
            `01 - ATIVO: ${formatCurrency(kpis.ativo.pago)} (Prev: ${formatCurrency(kpis.ativo.prev)})`,
            `02 - PASSIVO: ${formatCurrency(kpis.passivo.pago)} (Prev: ${formatCurrency(kpis.passivo.prev)})`,
            `03 - RECEITA: ${formatCurrency(kpis.receita.pago)} (Prev: ${formatCurrency(kpis.receita.prev)})`,
            `04 - DESPESA: ${formatCurrency(kpis.despesa.pago)} (Prev: ${formatCurrency(kpis.despesa.prev)})`,
            `RESULTADO LÍQUIDO: ${formatCurrency(kpis.resultado.pago)} (Prev: ${formatCurrency(kpis.resultado.prev)})`
        ],
        [],
        headerRow,
        totalRow
    ];

    visibleRows.forEach(c => {
        const code = c.codigo || '';
        const level = Math.max(1, code.split('.').length);
        const indent = '  '.repeat(level - 1);
        const mainGroupCode = code.split('.')[0];
        const vals = nodeValues[code] || { ant: emptyNode, atual: emptyNode, post: emptyNode };
        const momInfo = calcFluxoMoM(vals.atual?.pago, vals.ant?.pago, mainGroupCode);

        if (isOneMonth) {
            aoa.push([
                code,
                `${indent}${c.nome || ''}`,
                c.tipo || '',
                toNum(vals.atual?.pago),
                toNum(vals.atual?.prev),
                momInfo ? momInfo.pdfText : '-'
            ]);
        } else {
            aoa.push([
                code,
                `${indent}${c.nome || ''}`,
                c.tipo || '',
                toNum(vals.ant?.pago),
                toNum(vals.ant?.prev),
                toNum(vals.atual?.pago),
                toNum(vals.atual?.prev),
                toNum(vals.post?.pago),
                toNum(vals.post?.prev),
                momInfo ? momInfo.pdfText : '-'
            ]);
        }
    });

    const lastColIdx = headerRow.length - 1;
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!merges'] = [
        { s: { r: 0, c: 0 }, e: { r: 0, c: lastColIdx } },
        { s: { r: 1, c: 0 }, e: { r: 1, c: lastColIdx } }
    ];
    ws['!cols'] = isOneMonth
        ? [
            { wch: 18 },
            { wch: 48 },
            { wch: 11 },
            { wch: 22 },
            { wch: 22 },
            { wch: 18 }
        ]
        : [
            { wch: 18 },
            { wch: 46 },
            { wch: 11 },
            { wch: 21 },
            { wch: 21 },
            { wch: 21 },
            { wch: 21 },
            { wch: 21 },
            { wch: 21 },
            { wch: 18 }
        ];

    const lastNumCol = isOneMonth ? 4 : 8;
    for (let r = 6; r < aoa.length; r++) {
        for (let c = 3; c <= lastNumCol; c++) {
            const addr = XLSX.utils.encode_cell({ r, c });
            if (ws[addr] && typeof ws[addr].v === 'number') {
                ws[addr].t = 'n';
                ws[addr].z = 'R$ #,##0.00;[Red]-R$ #,##0.00';
            }
        }
    }

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Movimento de Contas');
    XLSX.writeFile(wb, `fluxo_movimento_contas_${new Date().toISOString().slice(0, 10)}.xlsx`);
    if (typeof showToast === 'function') showToast('Planilha Excel gerada com sucesso!', 'success');
};

window.exportFluxoPlanoPDF = function() {
    if (!window.jspdf || !window.jspdf.jsPDF) {
        alert('Biblioteca jsPDF não carregada. Recarregue a página.');
        return;
    }
    if (!fluxoPlanoCacheData || !fluxoPlanoCacheData.categorias) {
        alert('Nenhum dado do movimento de contas para gerar o PDF.');
        return;
    }

    const visibleRows = getVisibleFluxoPlanoRows();
    if (!visibleRows.length) {
        if (typeof showToast === 'function') showToast('Nenhum registro visível com os filtros atuais.', 'info');
        else alert('Nenhum registro visível com os filtros atuais.');
        return;
    }

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF('p', 'mm', 'a4');
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const margin = 7;
    const contentW = pageW - margin * 2;

    const { labelAnt, labelAtual, labelPost, nodeValues } = fluxoPlanoCacheData;
    const { query, bancoLabel, hideZerados, viewMode, activeGroup, activeGroupLabel, kpis, headerTotals } = getFluxoExportMeta();
    const isOneMonth = viewMode === '1m';
    const emptyNode = { pago: 0, prev: 0 };

    // 1. Cabeçalho Clean Verde
    doc.setFillColor(236, 253, 245);
    doc.setDrawColor(167, 243, 208);
    doc.roundedRect(margin, 6, contentW, 12.5, 2, 2, 'FD');

    doc.setFillColor(5, 150, 105);
    doc.rect(margin, 6, 2.2, 12.5, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(6, 95, 70);
    doc.text('FROTALINK - MOVIMENTAÇÃO DE PLANO DE CONTAS', margin + 4.5, 11.2);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(51, 65, 85);
    doc.text(`Competência: ${labelAtual}   |   Banco: ${bancoLabel}`, margin + 4.5, 15.8);

    const now = new Date();
    const emittedAt = `Emissão: ${now.toLocaleDateString('pt-BR')} ${now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
    const filterInfo = `Modo: ${isOneMonth ? 'Só o Mês' : '3 Meses'} | ${hideZerados ? 'Zerados Ocultos' : 'Todos'}${activeGroup ? ` | ${activeGroupLabel}` : ''}${query ? ` | Busca: "${query}"` : ''} (${visibleRows.length})`;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.6);
    doc.setTextColor(5, 150, 105);
    doc.text(emittedAt, pageW - margin - 2.5, 10.8, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(71, 85, 105);
    doc.text(filterInfo, pageW - margin - 2.5, 15.8, { align: 'right' });

    // 2. Faixa dos 5 Cards KPI (mesma disposição visual da tela)
    const kpiGap = 2;
    const kpiW = (contentW - kpiGap * 4) / 5;
    const kpiY = 20.5;
    const kpiH = 13.5;

    const kpiCards = [
        { group: '01', title: '01 - ATIVO', val: kpis.ativo, color: [2, 132, 199] },
        { group: '02', title: '02 - PASSIVO', val: kpis.passivo, color: [217, 119, 6] },
        { group: '03', title: '03 - RECEITA', val: kpis.receita, color: [5, 150, 105] },
        { group: '04', title: '04 - DESPESA', val: kpis.despesa, color: [220, 38, 38] },
        { group: '', title: 'RESULTADO LÍQUIDO', val: kpis.resultado, color: (kpis.resultado?.pago || 0) >= 0 ? [5, 150, 105] : [124, 58, 237] }
    ];

    kpiCards.forEach((card, idx) => {
        const x = margin + idx * (kpiW + kpiGap);
        const isSelected = activeGroup && card.group === activeGroup;
        doc.setFillColor(isSelected ? 236 : 255, isSelected ? 253 : 255, isSelected ? 245 : 255);
        if (isSelected) doc.setDrawColor(5, 150, 105);
        else doc.setDrawColor(209, 250, 229);
        doc.roundedRect(x, kpiY, kpiW, kpiH, 1.5, 1.5, 'FD');

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(5.8);
        doc.setTextColor(100, 116, 139);
        doc.text(card.title, x + 2, kpiY + 4);

        doc.setFontSize(7.6);
        doc.setTextColor(...card.color);
        doc.text(formatCurrency(card.val?.pago || 0), x + 2, kpiY + 8.3);

        const prevVal = card.val?.prev || 0;
        if (Math.abs(prevVal) > 0.001) {
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(5.6);
            doc.setTextColor(217, 119, 6);
            doc.text(`Prev: ${formatCurrency(prevVal)}`, x + 2, kpiY + 11.7);
        }
    });

    // 3. Densidade adaptativa para caber em 1 única página A4 vertical sempre que possível
    const rowCount = visibleRows.length;
    let densityMode = 'full';
    let bodyFontSize = 7.0;
    let headFontSize = 6.8;
    let cellPadV = 1.4;
    if (rowCount > 28 && rowCount <= 44) {
        densityMode = 'compact2';
        bodyFontSize = 6.2;
        headFontSize = 6.4;
        cellPadV = 0.95;
    } else if (rowCount > 44 && rowCount <= 68) {
        densityMode = 'single';
        bodyFontSize = 5.6;
        headFontSize = 6.1;
        cellPadV = 0.7;
    } else if (rowCount > 68) {
        densityMode = 'single';
        bodyFontSize = 5.2;
        headFontSize = 5.9;
        cellPadV = 0.55;
    }

    const formatMonthCell = (itemMonth, groupMonth, momInfo = null) => {
        const valPago = itemMonth?.pago || 0;
        const valPrev = itemMonth?.prev || 0;
        const basePago = groupMonth?.pago || 0;
        const pct = basePago > 0 ? ((valPago / basePago) * 100).toFixed(2).replace('.', ',') + '%' : '0,00%';
        const hasPrev = Math.abs(valPrev) > 0.001;
        const momTag = momInfo ? ` | ${momInfo.pdfText}` : '';

        if (densityMode === 'full') {
            let txt = `${formatCurrency(valPago)}\n(${pct})${momTag}`;
            if (hasPrev) txt += `\nPrev: ${formatCurrency(valPrev)}`;
            return txt;
        }
        if (densityMode === 'compact2') {
            let txt = `${formatCurrency(valPago)} (${pct})${momTag}`;
            if (hasPrev) txt += `\nPrev: ${formatCurrency(valPrev)}`;
            return txt;
        }
        let txt = `${formatCurrency(valPago)} (${pct})${momTag}`;
        if (hasPrev) txt += ` | P: ${formatCurrency(valPrev)}`;
        return txt;
    };

    const formatHeaderCol = (title, tot) => {
        const pago = tot?.pago || 0;
        const prev = tot?.prev || 0;
        let txt = `${title}\n${formatCurrency(pago)}`;
        if (Math.abs(prev) > 0.001) txt += `\nPrev: ${formatCurrency(prev)}`;
        return txt;
    };

    const head = isOneMonth
        ? [[
            'PLANO DE CONTAS / CONTA',
            formatHeaderCol(labelAtual, headerTotals.atual)
        ]]
        : [[
            'PLANO DE CONTAS / CONTA',
            formatHeaderCol(labelAnt, headerTotals.ant),
            formatHeaderCol(labelAtual, headerTotals.atual),
            formatHeaderCol(labelPost, headerTotals.post)
        ]];

    const rowLevels = [];
    const body = visibleRows.map(c => {
        const code = c.codigo || '';
        const level = Math.max(1, code.split('.').length);
        rowLevels.push(level);

        const vals = nodeValues[code] || { ant: emptyNode, atual: emptyNode, post: emptyNode };
        const mainGroupCode = code.split('.')[0];
        const groupBaseVal = nodeValues[mainGroupCode] || { ant: emptyNode, atual: emptyNode, post: emptyNode };
        const momInfo = calcFluxoMoM(vals.atual?.pago, vals.ant?.pago, mainGroupCode);

        const labelText = `${code}  ${c.nome}`;
        if (isOneMonth) {
            return [
                labelText,
                formatMonthCell(vals.atual, groupBaseVal.atual, momInfo)
            ];
        }
        return [
            labelText,
            formatMonthCell(vals.ant, groupBaseVal.ant),
            formatMonthCell(vals.atual, groupBaseVal.atual, momInfo),
            formatMonthCell(vals.post, groupBaseVal.post)
        ];
    });

    const colStyles = isOneMonth
        ? {
            0: { cellWidth: 126, halign: 'left' },
            1: { cellWidth: 70, halign: 'right' }
        }
        : {
            0: { cellWidth: 82, halign: 'left' },
            1: { cellWidth: 38, halign: 'right' },
            2: { cellWidth: 38, halign: 'right' },
            3: { cellWidth: 38, halign: 'right' }
        };

    const centerColIndex = isOneMonth ? 1 : 2;

    doc.autoTable({
        startY: kpiY + kpiH + 2.5,
        margin: { left: margin, right: margin, bottom: 9 },
        head,
        body,
        theme: 'grid',
        showHead: 'everyPage',
        rowPageBreak: 'avoid',
        styles: {
            font: 'helvetica',
            fontSize: bodyFontSize,
            lineColor: [209, 250, 229],
            lineWidth: 0.15,
            cellPadding: { top: cellPadV, bottom: cellPadV, left: 1.4, right: 1.4 },
            valign: 'middle',
            overflow: 'linebreak'
        },
        headStyles: {
            fillColor: [220, 247, 232],
            textColor: [6, 95, 70],
            fontStyle: 'bold',
            fontSize: headFontSize,
            cellPadding: { top: 1.3, bottom: 1.3, left: 1.4, right: 1.4 },
            valign: 'middle'
        },
        columnStyles: colStyles,
        didParseCell: function(data) {
            if (data.section === 'head') {
                data.cell.styles.halign = data.column.index === 0 ? 'left' : 'right';
                if (data.column.index === centerColIndex) {
                    data.cell.styles.fillColor = [187, 247, 208];
                    data.cell.styles.textColor = [4, 78, 56];
                }
                return;
            }
            if (data.section !== 'body') return;

            const level = rowLevels[data.row.index] || 1;
            const isCenterCol = data.column.index === centerColIndex;

            if (level === 1) {
                data.cell.styles.fillColor = isCenterCol ? [167, 243, 208] : [209, 250, 229];
                data.cell.styles.textColor = [6, 95, 70];
                data.cell.styles.fontStyle = 'bold';
            } else if (level === 2) {
                data.cell.styles.fillColor = isCenterCol ? [209, 250, 229] : [236, 253, 245];
                data.cell.styles.textColor = [4, 120, 87];
                data.cell.styles.fontStyle = 'bold';
            } else if (level === 3) {
                data.cell.styles.fillColor = isCenterCol ? [236, 253, 245] : [255, 255, 255];
                data.cell.styles.textColor = [30, 41, 59];
                data.cell.styles.fontStyle = 'bold';
            } else {
                data.cell.styles.fillColor = isCenterCol ? [240, 253, 244] : [255, 255, 255];
                data.cell.styles.textColor = [71, 85, 105];
                data.cell.styles.fontStyle = 'normal';
            }

            if (data.column.index === 0) {
                const baseLeft = 1.4;
                const indentMm = Math.min(level - 1, 4) * 3.0;
                data.cell.styles.cellPadding = {
                    top: cellPadV,
                    bottom: cellPadV,
                    left: baseLeft + indentMm,
                    right: 1.4
                };
            }
        }
    });

    const totalPages = doc.internal.getNumberOfPages();
    for (let i = 1; i <= totalPages; i++) {
        doc.setPage(i);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.8);
        doc.setTextColor(100, 116, 139);
        doc.text('FrotaLink • Financeiro - Movimentação de Plano de Contas', margin, pageH - 4);
        doc.text(`Página ${i} de ${totalPages}`, pageW - margin, pageH - 4, { align: 'right' });
    }

    const safeComp = (labelAtual || 'periodo').replace(/[^a-zA-Z0-9_-]+/g, '_');
    doc.save(`fluxo_plano_contas_${safeComp}_${now.toISOString().slice(0, 10)}.pdf`);
    if (typeof showToast === 'function') showToast('PDF do Fluxo de Caixa gerado com sucesso!', 'success');
};

window.fluxoDrilldownItems = [];
window.fluxoDrilldownFilter = 'ALL';

window.openFluxoDrilldown = function(code, monthSlot) {
    if (!fluxoPlanoCacheData || !fluxoPlanoCacheData.categorias) return;
    const { categorias, keyAnt, keyAtual, keyPost, labelAnt, labelAtual, labelPost, bancoId, bancoLabel, nodeValues } = fluxoPlanoCacheData;

    const slotMap = {
        ant:   { key: keyAnt,   label: labelAnt },
        atual: { key: keyAtual, label: labelAtual },
        post:  { key: keyPost,  label: labelPost }
    };
    const slot = slotMap[monthSlot] || slotMap.atual;
    if (!slot.key) return;

    const targetCat = categorias.find(c => c.codigo === code);
    const catName = targetCat ? `${targetCat.codigo} - ${targetCat.nome}` : code;
    const targetCatIds = new Set(
        categorias
            .filter(c => c.codigo === code || (c.codigo || '').startsWith(code + '.'))
            .map(c => c.id)
    );

    const catJuros = (state.categorias || []).find(c =>
        (c.codigo && (c.codigo.includes('04.004.0009.0268') || c.codigo === '4.3.01')) ||
        (c.nome && c.nome.toUpperCase().includes('JUROS PAGOS')) ||
        (c.nome && c.nome.toUpperCase().includes('JUROS PASSIVOS')) ||
        (c.nome && c.nome.toUpperCase().includes('JUROS'))
    );
    const includesJurosCat = !!(catJuros && targetCatIds.has(catJuros.id));

    const catById = new Map((state.categorias || []).map(c => [c.id, c]));
    const contaById = new Map((state.contas || []).map(c => [c.id, c]));

    const items = [];
    (state.lancamentos || []).forEach(l => {
        if (l.status === 'CANCELADO' || !l.categoria_id) return;
        if (bancoId && l.conta_bancaria_id !== bancoId) return;

        const isPago = (l.status === 'PAGO' || l.status === 'RECEBIDO');
        const isParcial = (l.status === 'PARCIAL');

        let valValido = 0;
        let valPrevisao = 0;
        if (l.tipo === 'RECEBER') {
            const bruto = parseFloat(l.valor_total) || 0;
            const trib = parseFloat(l.valor_tributo_total) || ((parseFloat(l.valor_inss) || 0) + (parseFloat(l.valor_iss) || 0) + (parseFloat(l.valor_ir) || 0));
            const liquido = Math.max(0, bruto - trib);
            valValido = parseFloat(l.valor_pago) || liquido;
            valPrevisao = liquido;
        } else {
            valValido = parseFloat(l.valor_pago) || parseFloat(l.valor_total) || 0;
            valPrevisao = parseFloat(l.valor_total) || parseFloat(l.valor_pago) || 0;
        }

        const catObj = catById.get(l.categoria_id);
        const contaObj = contaById.get(l.conta_bancaria_id);
        const bancoNome = contaObj ? (contaObj.nome_banco || contaObj.nome || '-') : '-';
        const catSubNome = catObj ? `${catObj.codigo} - ${catObj.nome}` : '-';

        if (targetCatIds.has(l.categoria_id)) {
            if (isParcial) {
                const pagoVal = parseFloat(l.valor_pago) || 0;
                const prevVal = Math.max(0, valPrevisao - pagoVal);
                if (pagoVal > 0) {
                    const datePagStr = l.data_pagamento || l.data_vencimento || l.data_competencia;
                    if (datePagStr && datePagStr.substring(0, 7) === slot.key) {
                        items.push({ ...l, ddTipo: 'REALIZADO', ddValor: pagoVal, ddData: datePagStr, ddNota: 'Pgto Parcial', ddSubconta: catSubNome, ddBanco: bancoNome });
                    }
                }
                if (prevVal > 0) {
                    const dateVencStr = l.data_vencimento || l.data_competencia || l.data_pagamento;
                    if (dateVencStr && dateVencStr.substring(0, 7) === slot.key) {
                        items.push({ ...l, ddTipo: 'PREVISAO', ddValor: prevVal, ddData: dateVencStr, ddNota: 'Saldo Parcial', ddSubconta: catSubNome, ddBanco: bancoNome });
                    }
                }
            } else if (isPago) {
                const dateStr = l.data_pagamento || l.data_vencimento || l.data_competencia;
                if (dateStr && dateStr.substring(0, 7) === slot.key) {
                    const valJuros = parseFloat(l.valor_juros) || 0;
                    if (l.tipo === 'PAGAR' && valJuros > 0 && catJuros && l.categoria_id !== catJuros.id && !includesJurosCat) {
                        const baseVal = Math.max(0, valValido - valJuros);
                        items.push({ ...l, ddTipo: 'REALIZADO', ddValor: baseVal, ddData: dateStr, ddNota: 'Base (juros segregado)', ddSubconta: catSubNome, ddBanco: bancoNome });
                    } else {
                        items.push({ ...l, ddTipo: 'REALIZADO', ddValor: valValido, ddData: dateStr, ddNota: '', ddSubconta: catSubNome, ddBanco: bancoNome });
                    }
                }
            } else {
                const dateStr = l.data_vencimento || l.data_competencia || l.data_pagamento;
                if (dateStr && dateStr.substring(0, 7) === slot.key) {
                    items.push({ ...l, ddTipo: 'PREVISAO', ddValor: valPrevisao, ddData: dateStr, ddNota: '', ddSubconta: catSubNome, ddBanco: bancoNome });
                }
            }
        } else if (includesJurosCat && isPago && l.tipo === 'PAGAR') {
            const valJuros = parseFloat(l.valor_juros) || 0;
            if (valJuros > 0) {
                const dateStr = l.data_pagamento || l.data_vencimento || l.data_competencia;
                if (dateStr && dateStr.substring(0, 7) === slot.key) {
                    items.push({ ...l, ddTipo: 'REALIZADO', ddValor: valJuros, ddData: dateStr, ddNota: 'Juros segregado da conta original', ddSubconta: catSubNome, ddBanco: bancoNome });
                }
            }
        }
    });

    items.sort((a, b) => (b.ddData || '').localeCompare(a.ddData || ''));
    window.fluxoDrilldownItems = items;

    const totReal = items.filter(i => i.ddTipo === 'REALIZADO').reduce((s, i) => s + (i.ddValor || 0), 0);
    const totPrev = items.filter(i => i.ddTipo === 'PREVISAO').reduce((s, i) => s + (i.ddValor || 0), 0);
    const cacheNode = nodeValues[code]?.[monthSlot] || { pago: 0, prev: 0 };

    const titleEl = document.getElementById('fluxoDdTitle');
    const subEl = document.getElementById('fluxoDdSubtitle');
    const realEl = document.getElementById('fluxoDdRealizado');
    const prevEl = document.getElementById('fluxoDdPrevisao');
    const cntEl = document.getElementById('fluxoDdCount');

    if (titleEl) titleEl.textContent = catName;
    if (subEl) subEl.textContent = `${slot.label}   |   Banco: ${bancoLabel}`;
    if (realEl) realEl.textContent = formatCurrency(items.length ? totReal : (cacheNode.pago || 0));
    if (prevEl) prevEl.textContent = formatCurrency(items.length ? totPrev : (cacheNode.prev || 0));
    if (cntEl) cntEl.textContent = `${items.length} registro(s)`;

    window.filterFluxoDrilldown('ALL');
    openModal('modalFluxoPlanoDrilldown');
};

window.filterFluxoDrilldown = function(filterType) {
    window.fluxoDrilldownFilter = filterType || 'ALL';
    ['ALL', 'REALIZADO', 'PREVISAO'].forEach(key => {
        const btn = document.getElementById(`btn-dd-filter-${key}`);
        if (btn) btn.classList.toggle('active', key === window.fluxoDrilldownFilter);
    });
    renderFluxoDrilldownTable();
};

function renderFluxoDrilldownTable() {
    const tbody = document.getElementById('fluxoDdTbody');
    if (!tbody) return;

    const list = (window.fluxoDrilldownItems || []).filter(item => {
        if (window.fluxoDrilldownFilter === 'ALL') return true;
        return item.ddTipo === window.fluxoDrilldownFilter;
    });

    if (!list.length) {
        const hasTotal = (window.fluxoDrilldownItems || []).length > 0;
        const msg = hasTotal
            ? 'Nenhum lançamento encontrado para este filtro de status.'
            : 'Nenhum lançamento detalhado encontrado em memória para este período/conta.';
        tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; padding:1.5rem; color:#64748b; font-weight:600;">${msg}</td></tr>`;
        return;
    }

    const fmtData = (d) => {
        if (!d) return '-';
        if (typeof formatDate === 'function') return formatDate(d);
        return d.substring(0, 10).split('-').reverse().join('/');
    };

    tbody.innerHTML = list.map(item => {
        const isReal = item.ddTipo === 'REALIZADO';
        const statusBadge = isReal
            ? `<span style="background:#dcfce7; color:#15803d; padding:2px 7px; border-radius:999px; font-size:0.7rem; font-weight:800;">REALIZADO</span>`
            : `<span style="background:#fef3c7; color:#b45309; padding:2px 7px; border-radius:999px; font-size:0.7rem; font-weight:800;">PREVISÃO</span>`;
        const tipoTag = item.tipo === 'RECEBER'
            ? `<span style="color:#059669; font-weight:800; font-size:0.72rem;">REC</span>`
            : `<span style="color:#dc2626; font-weight:800; font-size:0.72rem;">PAG</span>`;
        const descText = item.descricao || item.historico || '-';
        const entidadeText = item.entidade_nome || item.fornecedor_nome || item.cliente_nome || '-';
        const notaHtml = item.ddNota ? `<div style="font-size:0.68rem; color:#d97706; font-weight:700;">${item.ddNota}</div>` : '';
        const safeId = String(item.id || '').replace(/'/g, "\\'");

        return `
            <tr class="fluxo-dd-row" onclick="closeModal('modalFluxoPlanoDrilldown'); if (typeof viewEntry === 'function') viewEntry('${safeId}');">
                <td style="font-family:'JetBrains Mono', monospace; font-weight:700; color:#059669;">${item.codigo_sequencial || '-'}</td>
                <td style="white-space:nowrap;">${fmtData(item.ddData)}</td>
                <td style="font-weight:700;">${entidadeText}</td>
                <td>
                    <div style="font-weight:600; color:#0f172a;">${descText}</div>
                    <div style="font-size:0.7rem; color:#64748b;">${item.ddSubconta}</div>
                    ${notaHtml}
                </td>
                <td style="font-size:0.76rem; color:#334155;">${item.ddBanco}</td>
                <td>${tipoTag} ${statusBadge}</td>
                <td style="text-align:right; font-family:'JetBrains Mono', monospace; font-weight:800; color:${isReal ? '#065f46' : '#d97706'}; white-space:nowrap;">
                    ${formatCurrency(item.ddValor)}
                </td>
            </tr>
        `;
    }).join('');
}


// --- CRUD Operations ---
function setEntrySubmitButtonsBlockState(blockKey, isBlocked, titleText = '') {
    let btns = Array.from(document.querySelectorAll('#btnSaveEntry, #btnSaveAndContinueEntry'));
    if (btns.length === 0) {
        const fallbackBtn = document.querySelector('#entryForm button[type="submit"]');
        if (fallbackBtn) btns = [fallbackBtn];
    }
    btns.forEach(btn => {
        if (!btn) return;
        if (blockKey === 'ALL' && !isBlocked) {
            delete btn.dataset.blockedFavorecido;
            delete btn.dataset.blockedDuplicate;
            btn.style.opacity = '';
            btn.style.cursor = 'pointer';
            btn.title = '';
            return;
        }
        if (isBlocked) {
            btn.dataset[blockKey] = 'true';
            btn.style.opacity = '0.5';
            btn.style.cursor = 'not-allowed';
            if (titleText) btn.title = titleText;
        } else {
            delete btn.dataset[blockKey];
            if (!btn.dataset.blockedFavorecido && !btn.dataset.blockedDuplicate) {
                btn.style.opacity = '';
                btn.style.cursor = 'pointer';
                btn.title = '';
            }
        }
    });
}

function setFormSavingState(btnIds, isSaving) {
    (btnIds || []).forEach(btnId => {
        const btn = document.getElementById(btnId);
        if (!btn) return;
        btn.disabled = Boolean(isSaving);
        btn.style.pointerEvents = isSaving ? 'none' : '';
        if (isSaving) {
            btn.style.opacity = '0.65';
        } else if (!btn.dataset.blockedFavorecido && !btn.dataset.blockedDuplicate) {
            btn.style.opacity = '';
        }
    });
}

window.submitEntryForm = function(continueAfterSave = false) {
    const form = document.getElementById('entryForm');
    if (!form) return;
    if (form.dataset.isSaving === '1') return;

    const hasId = Boolean((document.getElementById('entryId')?.value || '').trim());
    if (continueAfterSave && !hasId) {
        form.dataset.continueAfterSave = '1';
    } else {
        delete form.dataset.continueAfterSave;
    }

    if (typeof form.requestSubmit === 'function') {
        form.requestSubmit();
    } else {
        form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    }
};

window.submitReceberForm = function(continueAfterSave = false) {
    const form = document.getElementById('receberForm');
    if (!form) return;
    if (form.dataset.isSaving === '1') return;

    const hasId = Boolean((document.getElementById('receberId')?.value || '').trim());
    if (continueAfterSave && !hasId) {
        form.dataset.continueAfterSave = '1';
    } else {
        delete form.dataset.continueAfterSave;
    }

    if (typeof form.requestSubmit === 'function') {
        form.requestSubmit();
    } else {
        form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    }
};

async function openEntryModal(tipo, id = null) {
    if (typeof window.showLoader === 'function') window.showLoader();
    setTimeout(() => {
        if (typeof window.hideLoader === 'function') window.hideLoader();
    }, 250);
    if (tipo === 'RECEBER') {
        if (typeof canDo === 'function' && !canDo('financeiro_receber', id ? 'edit' : 'add')) {
            showToast('Você não tem permissão para esta ação.', 'error');
            return;
        }
        return openReceberModal(id);
    }
    if (typeof canDo === 'function' && !canDo('financeiro_pagar', id ? 'edit' : 'add')) {
        showToast('Você não tem permissão para esta ação.', 'error');
        return;
    }
    const modal = document.getElementById('entryModal');
    const form = document.getElementById('entryForm');
    if (!modal || !form) return;

    form.reset();
    document.getElementById('entryId').value = id || '';
    document.getElementById('entryTipo').value = tipo;

    // UI Reset
    document.getElementById('itemsContainer').innerHTML = '';
    document.getElementById('additionalContainer').innerHTML = '';
    const discountCont = document.getElementById('discountContainer');
    if (discountCont) discountCont.innerHTML = '';
    document.getElementById('installmentsContainer').innerHTML = '';
    document.getElementById('installmentsWrapper').style.display = 'none';
    const chkFixar = document.getElementById('chkFixarMesmoDia');
    if (chkFixar) chkFixar.checked = false;
    const qtdInputEl = document.getElementById('qtdParcelas');
    if (qtdInputEl) {
        qtdInputEl.min = '1';
        delete qtdInputEl.dataset.minPaid;
    }
    // Reset dos chips de favorecido
    state.favorecidoFiltroTipo = 'ALL';
    const chipsContainer = document.getElementById('entryFavChips');
    if (chipsContainer) {
        chipsContainer.querySelectorAll('.fav-chip').forEach(c => {
            if (c.getAttribute('data-tipo') === 'ALL') c.classList.add('active');
            else c.classList.remove('active');
        });
    }

    // Popular select de Conta Bancária para Cheque
    const cbSelect = document.getElementById('entryContaBancaria');
    if (cbSelect) {
        cbSelect.innerHTML = '<option value="">Selecione a conta bancária...</option>' + 
            (state.contas || []).map(c => `<option value="${c.id}">${c.nome}</option>`).join('');
    }

    // Reset de mensagens de validação e duplicidade em tempo real
    const favMsg = document.getElementById('entryFavorecidoValidationMsg');
    if (favMsg) favMsg.style.display = 'none';
    const dupAlert = document.getElementById('entryDuplicateNfAlert');
    if (dupAlert) dupAlert.style.display = 'none';
    setEntrySubmitButtonsBlockState('ALL', false);
    const elSearchInput = document.getElementById('entryEntidadeSearch');
    if (elSearchInput) {
        elSearchInput.style.borderColor = '';
        elSearchInput.style.boxShadow = '';
    }
    const elNumNfInput = document.getElementById('entryNumNF');
    if (elNumNfInput) {
        elNumNfInput.style.borderColor = '';
        elNumNfInput.style.boxShadow = '';
    }

    if (id) {
        const item = state.lancamentos.find(l => l.id === id);
        if (item) {
            populateForm(form, item);

            // Tratar forma de pagamento e campos de cheque
            const isCheque = (item.forma_pagamento || '').toUpperCase() === 'CHEQUE';
            if (typeof window.handleFinFormaPgtoChange === 'function') {
                window.handleFinFormaPgtoChange(item.forma_pagamento || 'BOLETO');
            }
            if (isCheque) {
                if (cbSelect && item.conta_bancaria_id) cbSelect.value = item.conta_bancaria_id;
                const numChequeInput = document.getElementById('entryNumCheque');
                if (numChequeInput) numChequeInput.value = item.numero_cheque || '';
            }

            // Carregar itens do banco
            try {
                const { data: it } = await supabaseClient.from('fin_lancamento_itens').select('*').eq('lancamento_id', id);
                if (it && it.length > 0) {
                    it.forEach(row => addFinItemRow(row));
                    // Recalcula totais após carregar os itens do banco
                    setTimeout(() => calculateFinTotal(false), 200);
                } else {
                    addFinItemRow();
                }

                const { data: ad } = await supabaseClient.from('fin_lancamento_adicionais').select('*').eq('lancamento_id', id);
                if (ad && ad.length > 0) {
                    ad.forEach(row => addFinAdditionalRow(row));
                    setTimeout(() => calculateFinTotal(false), 250);
                }

                // Carregar descontos do banco
                try {
                    const { data: ds } = await supabaseClient.from('fin_lancamento_descontos').select('*').eq('lancamento_id', id);
                    if (ds && ds.length > 0) {
                        ds.forEach(row => addFinDiscountRow(row));
                        setTimeout(() => calculateFinTotal(false), 250);
                    }
                } catch (eDs) {
                    console.warn("Aviso ao carregar descontos:", eDs);
                }

                // Carregar parcelas e lançamentos vinculados (para checar status de pagamento)
                const [parcRes, lancGroupRes] = await Promise.all([
                    supabaseClient.from('fin_lancamento_parcelas').select('*').eq('lancamento_id', id).order('numero_parcela'),
                    supabaseClient.from('fin_lancamentos').select('id, codigo_sequencial, descricao, status, valor_total, valor_pago, data_pagamento, pai_id, conta_bancaria_id, numero_cheque, data_vencimento').or(`id.eq.${id},pai_id.eq.${id}`).order('created_at', { ascending: true })
                ]);
                let parc = parcRes.data || [];
                const lancGroup = lancGroupRes.data || [];

                // Fallback: se fin_lancamento_parcelas estiver vazio mas houver lançamentos filhos em fin_lancamentos
                if (parc.length <= 1 && lancGroup.length > 1) {
                    const sortedLanc = [...lancGroup].sort((a, b) => {
                        const mA = (a.descricao || '').match(/Parc\s*(\d+)\//i);
                        const mB = (b.descricao || '').match(/Parc\s*(\d+)\//i);
                        if (mA && mB) return parseInt(mA[1]) - parseInt(mB[1]);
                        if (a.id === id) return -1;
                        if (b.id === id) return 1;
                        return new Date(a.data_vencimento || 0) - new Date(b.data_vencimento || 0);
                    });
                    parc = sortedLanc.map((lItem, idx) => {
                        const m = (lItem.descricao || '').match(/Parc\s*(\d+)\//i);
                        const numP = m ? parseInt(m[1]) : (idx + 1);
                        return {
                            id: lItem.id,
                            lancamento_id: id,
                            numero_parcela: numP,
                            data_vencimento: lItem.data_vencimento,
                            valor: lItem.valor_total,
                            status: lItem.status,
                            valor_pago: lItem.valor_pago,
                            data_pagamento: lItem.data_pagamento,
                            conta_bancaria_id: lItem.conta_bancaria_id,
                            numero_cheque: lItem.numero_cheque
                        };
                    });
                }

                const formatDt = (d) => {
                    if (!d) return '';
                    const s = String(d).substring(0, 10);
                    const pts = s.split('-');
                    return pts.length === 3 ? `${pts[2]}/${pts[1]}/${pts[0]}` : s;
                };

                if (parc && parc.length > 1) {
                    const isChequeParc = (item.forma_pagamento || '').toUpperCase() === 'CHEQUE';
                    const qtdTotalParcs = item.qtd_parcelas || parc.length;
                    document.getElementById('qtdParcelas').value = qtdTotalParcs;
                    document.getElementById('installmentsWrapper').style.display = 'block';

                    const prazoGroup = document.getElementById('prazoDiasGroup');
                    if (prazoGroup) prazoGroup.style.display = 'block';

                    const chequeWrap = document.getElementById('chequeFieldsWrapper');
                    if (chequeWrap && isChequeParc) chequeWrap.style.display = 'none';

                    const headerLabels = document.getElementById('installmentsHeaderLabels');
                    if (headerLabels) {
                        if (isChequeParc) {
                            headerLabels.style.gridTemplateColumns = '45px 1.1fr 1fr 1.3fr 1fr';
                            headerLabels.style.gap = '0.8rem';
                            headerLabels.innerHTML = `
                                <div>Nº</div>
                                <div>Data de Vencimento</div>
                                <div>Valor da Parcela</div>
                                <div>Conta Bancária (Emissão) <span style="color:#ef4444;">*</span></div>
                                <div>Nº do Cheque <span style="color:#ef4444;">*</span></div>
                            `;
                        } else {
                            headerLabels.style.gridTemplateColumns = '70px 1.1fr 1fr';
                            headerLabels.style.gap = '1rem';
                            headerLabels.innerHTML = `
                                <div>Nº</div>
                                <div>Data de Vencimento</div>
                                <div>Valor da Parcela</div>
                            `;
                        }
                    }

                    let paidCount = 0;
                    document.getElementById('installmentsContainer').innerHTML = parc.map((p, idx) => {
                        const rowContaId = p.conta_bancaria_id || item.conta_bancaria_id || '';
                        const contasOptions = (state.contas || []).map(c => 
                            `<option value="${c.id}" ${c.id === rowContaId ? 'selected' : ''}>${c.nome}</option>`
                        ).join('');

                        // Vincular ao lançamento real correspondente por número de parcela
                        const lancObj = lancGroup.find(l => {
                            const m = (l.descricao || '').match(/Parc\s*(\d+)\//i);
                            if (m && parseInt(m[1]) === p.numero_parcela) return true;
                            if (p.numero_parcela === 1 && (l.id === id || !l.pai_id)) return true;
                            return false;
                        }) || (lancGroup.length > idx ? lancGroup[idx] : null);

                        const vPagoLanc = parseFloat(lancObj?.valor_pago || p.valor_pago || 0);
                        const vTotalLanc = parseFloat(lancObj?.valor_total || p.valor || 0);
                        const isPaid = (p.status === 'PAGO' || p.status === 'CONCLUIDO') || 
                                       (lancObj && (lancObj.status === 'PAGO' || lancObj.status === 'CONCLUIDO')) ||
                                       (vPagoLanc > 0 && vTotalLanc > 0 && (vPagoLanc >= vTotalLanc || Math.abs(vPagoLanc - vTotalLanc) < 0.05));

                        if (isPaid) paidCount++;
                        const paidDateRaw = lancObj?.data_pagamento || p.data_pagamento;
                        const paidDateStr = formatDt(paidDateRaw);
                        const paidValFormatted = (vPagoLanc || parseFloat(p.valor || 0)).toLocaleString('pt-BR', { minimumFractionDigits: 2 });

                        return `
                        <div class="installment-row" data-index="${idx}" data-paid="${isPaid ? 'true' : 'false'}" style="${isChequeParc ? 'display: grid; grid-template-columns: 45px 1.1fr 1fr 1.3fr 1fr; gap: 0.8rem;' : 'display: grid; grid-template-columns: 70px 1.1fr 1fr; gap: 1rem;'} margin-bottom: 0.6rem; align-items: center; background: ${isPaid ? 'rgba(16, 185, 129, 0.06)' : 'rgba(255,255,255,0.03)'}; padding: 0.65rem 0.8rem; border-radius: 8px; border: 1px solid ${isPaid ? 'rgba(16, 185, 129, 0.35)' : 'rgba(255,255,255,0.05)'}; transition: border-color 0.2s;">
                            <div>
                                <div style="font-weight: 800; color: ${isPaid ? '#059669' : '#818cf8'}; font-size: 0.85rem; padding-left: 4px;">#${p.numero_parcela}</div>
                                ${isPaid ? `<span style="font-size: 0.65rem; font-weight: 800; color: #047857; background: #d1fae5; border: 1px solid #a7f3d0; padding: 2px 6px; border-radius: 4px; display: inline-flex; align-items: center; gap: 2px; margin-top: 3px;" title="Parcela já baixada em ${paidDateStr}"><i data-lucide="check" style="width:10px;height:10px;"></i> PAGA</span>` : ''}
                            </div>
                            <div class="input-group" style="margin:0;">
                                <input type="date" class="financeiro-input parc-date" value="${lancObj?.data_vencimento || p.data_vencimento}"
                                    ${isPaid ? `readonly disabled style="background: rgba(16, 185, 129, 0.08) !important; border-color: #a7f3d0 !important; color: #047857 !important; font-weight: 700; cursor: not-allowed;" title="Esta parcela já foi paga em ${paidDateStr} e não pode ter o vencimento alterado."` : `oninput="window.onInstallmentDateChange(${idx})" onchange="window.onInstallmentDateChange(${idx})"`}>
                            </div>
                            <div class="input-group" style="margin:0;">
                                <input type="text" inputmode="decimal" class="financeiro-input parc-val" value="${(vTotalLanc || parseFloat(p.valor || 0)).toFixed(2)}"
                                    placeholder="0,00"
                                    ${isPaid ? `readonly disabled style="background: rgba(16, 185, 129, 0.08) !important; border-color: #a7f3d0 !important; color: #047857 !important; font-weight: 800; cursor: not-allowed;" title="Esta parcela já foi paga (R$ ${paidValFormatted}) e não pode ter o valor alterado."` : `oninput="window.onInstallmentValueChange(${idx})" onchange="window.onInstallmentValueChange(${idx})"`}>
                            </div>
                            ${isChequeParc ? `
                            <div class="input-group" style="margin:0;">
                                <select class="financeiro-input parc-conta" title="Conta bancária da parcela #${idx + 1}" ${isPaid ? 'disabled style="background: rgba(16,185,129,0.08); cursor: not-allowed;"' : 'required'}>
                                    <option value="">Selecione a conta...</option>
                                    ${contasOptions}
                                </select>
                            </div>
                            <div class="input-group" style="margin:0;">
                                <input type="text" class="financeiro-input parc-cheque" value="${p.numero_cheque || ''}" placeholder="Nº Cheque #${idx + 1}" title="Número da folha de cheque da parcela #${idx + 1}" ${isPaid ? 'readonly disabled style="background: rgba(16,185,129,0.08); cursor: not-allowed;"' : 'required'}>
                            </div>` : ''}
                        </div>
                    `;
                    }).join('');

                    const qtdInputEl = document.getElementById('qtdParcelas');
                    if (qtdInputEl) {
                        qtdInputEl.dataset.minPaid = paidCount;
                        if (paidCount > 0) qtdInputEl.min = paidCount;
                    }

                    if (window.lucide && typeof window.lucide.createIcons === 'function') lucide.createIcons();
                    setTimeout(updateInstallmentsSummary, 300);
                } else if (item.qtd_parcelas && item.qtd_parcelas > 1) {
                    document.getElementById('qtdParcelas').value = item.qtd_parcelas;
                    const prazoGroup = document.getElementById('prazoDiasGroup');
                    if (prazoGroup) prazoGroup.style.display = 'block';
                    document.getElementById('installmentsWrapper').style.display = 'block';
                    if (typeof window.generateInstallmentFields === 'function') {
                        window.generateInstallmentFields();
                    }
                }
            } catch (e) {
                console.error("Erro ao carregar detalhes:", e);
            }
        }
    } else {
        document.getElementById('entryVencimento').value = new Date().toISOString().split('T')[0];
        document.getElementById('entryEmissao').value = new Date().toISOString().split('T')[0];
        document.getElementById('entryEntidadeSearch').value = '';
        document.getElementById('entryEntidade').value = '';
        document.getElementById('entryCategoriaSearch').value = '';
        document.getElementById('entryCategoriaId').value = '';
        if (typeof window.handleFinFormaPgtoChange === 'function') {
            window.handleFinFormaPgtoChange('BOLETO');
        }
        const numChequeInput = document.getElementById('entryNumCheque');
        if (numChequeInput) numChequeInput.value = '';
        if (cbSelect) cbSelect.value = '';
        addFinItemRow(); // Inicia com uma linha vazia
    }

    // Mostrar botão excluir apenas se for edição e "Salvar e Continuar" apenas em novo lançamento
    const deleteBtn = document.getElementById('btnDeleteEntry');
    if (deleteBtn) {
        deleteBtn.style.display = id ? 'flex' : 'none';
    }
    const continueEntryBtn = document.getElementById('btnSaveAndContinueEntry');
    if (continueEntryBtn) {
        continueEntryBtn.style.display = id ? 'none' : 'inline-flex';
    }
    if (window.lucide && typeof window.lucide.createIcons === 'function') {
        window.lucide.createIcons();
    }

    const scrollBody = modal.querySelector('.modal-body-scroll');
    if (scrollBody) scrollBody.scrollTop = 0;

    modal.classList.add('active');
    calculateFinTotal(false);

    // Foca automaticamente no campo de emissão após a abertura
    setTimeout(() => {
        const focusField = document.getElementById('entryEmissao');
        if (focusField) focusField.focus();
    }, 100);
}

async function editEntry(id, tipo) {
    let item = state.lancamentos.find(l => l.id === id);
    if (!item) return;

    // Se for parcela vinculada (filha), abre a nota completa pelo lançamento pai
    if (item.pai_id) {
        const parentItem = state.lancamentos.find(l => l.id === item.pai_id);
        if (parentItem) {
            id = parentItem.id;
            item = parentItem;
        }
    }

    // Validação de Título Quitado / Pago sem parcelas em aberto
    const parcelasFilhas = (state.lancamentos || []).filter(p => p.pai_id === item.id);
    const temParcelaAberta = parcelasFilhas.length > 0 
        ? parcelasFilhas.some(p => p.status === 'ABERTO' || p.status === 'PARCIAL' || p.status === 'ATRASADO')
        : (item.status === 'ABERTO' || item.status === 'PARCIAL' || item.status === 'ATRASADO');

    const isLiquidado = (item.status === 'PAGO' || item.status === 'RECEBIDO' || item.status === 'CONCLUIDO');
    if (isLiquidado && !temParcelaAberta) {
        showToast('O título só poderá ser alterado se houver o estorno / voltar para pendente.', 'warning');
        alert('Título Quitado / Pago!\n\nEste lançamento não possui parcelas em aberto e está com status de PAGO.\n\nO título só poderá ser alterado se houver o estorno / voltar para pendente.');
        return;
    }

    // Lançamentos integrados de outros módulos (Compras, Manutenção, etc.):
    // Permite ajustar exclusivamente prazos/vencimentos e valores das parcelas
    const isIntegrado = item.origem_modulo && item.origem_modulo !== 'MANUAL' && item.origem_modulo !== 'FINANCEIRO';
    const isCompraOuManut = item.compra_id || item.manutencao_id;

    if (isIntegrado || isCompraOuManut) {
        return openEditParcelasIntegradasModal(id, tipo);
    }

    await openEntryModal(tipo, id);
}

function populateForm(form, item) {
    if (document.getElementById('entryId')) document.getElementById('entryId').value = item.id;
    if (document.getElementById('entryEntidade')) document.getElementById('entryEntidade').value = item.entidade_nome || '';
    if (document.getElementById('entryEntidadeSearch')) document.getElementById('entryEntidadeSearch').value = item.entidade_nome || '';

    // Configura Categoria (Nome e ID)
    const cat = state.categorias.find(c => c.id === item.categoria_id);
    if (document.getElementById('entryCategoriaId')) document.getElementById('entryCategoriaId').value = item.categoria_id || '';
    if (document.getElementById('entryCategoriaSearch')) document.getElementById('entryCategoriaSearch').value = cat ? `${cat.codigo} - ${cat.nome}` : '';

    if (document.getElementById('entryVencimento')) document.getElementById('entryVencimento').value = item.data_vencimento || '';
    if (document.getElementById('entryConta')) document.getElementById('entryConta').value = item.conta_bancaria_id || '';
    if (document.getElementById('entryForma')) document.getElementById('entryForma').value = item.forma_pagamento || 'BOLETO';
    if (document.getElementById('entryObs')) document.getElementById('entryObs').value = item.observacoes || '';

    if (document.getElementById('entryLoja')) document.getElementById('entryLoja').value = item.loja_unidade || '';
    if (document.getElementById('entryNumNF')) document.getElementById('entryNumNF').value = item.num_nf || '';
    if (document.getElementById('entryEmissao')) document.getElementById('entryEmissao').value = item.data_emissao || '';
}

// --- Filters ---
function filterFinancial(tipo, val) {
    if (!state.filtros[tipo]) return;
    state.filtros[tipo].busca = val || '';
    renderLancamentos(tipo);
}
window.filterFinancial = filterFinancial;

function filterFornecedor(tipo, val) {
    if (!state.filtros[tipo]) return;
    state.filtros[tipo].fornecedor = val || '';
    renderLancamentos(tipo);
}
window.filterFornecedor = filterFornecedor;

function filterOrigem(tipo, val) {
    if (!state.filtros[tipo]) return;
    state.filtros[tipo].origem = val;
    renderLancamentos(tipo);
}
window.filterOrigem = filterOrigem;


let pinCallback = null;
let currentPinChallenge = "";

function movePinFocus(input) {
    if (input.value.length === 1) {
        const next = input.nextElementSibling;
        if (next && next.classList.contains('pin-field')) {
            next.focus();
        }
    }
}

function openPinModal(callback) {
    pinCallback = callback;
    const modal = document.getElementById('pinModal');
    if (!modal) return;
    
    // Reset fields
    document.querySelectorAll('.pin-field').forEach(input => {
        input.value = '';
        input.classList.remove('error');
    });
    
    // Gerar novo desafio de 6 dígitos
    currentPinChallenge = Math.floor(100000 + Math.random() * 900000).toString();
    const display = document.getElementById('pinChallengeValue');
    if (display) display.innerText = currentPinChallenge;

    modal.classList.add('active');
    setTimeout(() => {
        const first = document.querySelector('.pin-field[data-index="0"]');
        if (first) first.focus();
    }, 100);
}

function confirmPin() {
    let pin = "";
    document.querySelectorAll('.pin-field').forEach(input => pin += input.value);
    
    if (pin === currentPinChallenge) {
        closeModal('pinModal');
        if (typeof pinCallback === 'function') pinCallback();
        pinCallback = null;
    } else {
        document.querySelectorAll('.pin-field').forEach(input => {
            input.classList.add('error');
            input.value = '';
        });
        const first = document.querySelector('.pin-field[data-index="0"]');
        if (first) first.focus();
        showToast('Código Incorreto! Tente novamente.', 'error');
    }
}

// --- Modal de Decisão de Exclusão de Parcela (FrotaLink Design) ---
function promptParcelaDeleteChoice(entry, sisterLancamentos) {
    return new Promise((resolve) => {
        const modalId = 'modalParcelaDeleteChoiceOverlay';
        let overlay = document.getElementById(modalId);
        if (!overlay) {
            overlay = document.createElement('div');
            overlay.id = modalId;
            overlay.style.cssText = 'display:none; position:fixed; inset:0; background:rgba(0,0,0,0.85); backdrop-filter:blur(8px); z-index:10001; align-items:center; justify-content:center; padding:1rem; font-family:"Inter",sans-serif;';
            document.body.appendChild(overlay);
        }

        const count = sisterLancamentos.length;
        const totalVal = sisterLancamentos.reduce((acc, c) => acc + (parseFloat(c.valor_total) || 0), 0);
        const entryVal = parseFloat(entry.valor_total) || 0;

        overlay.innerHTML = `
            <div style="background:#0d1322; border:1px solid rgba(255,255,255,0.08); border-radius:20px; width:100%; max-width:480px; padding:2rem 1.75rem; text-align:center; box-shadow:0 25px 50px -12px rgba(0,0,0,0.8); display:flex; flex-direction:column; align-items:center; animation:sysModalFadeIn 0.2s ease-out;">
                
                <div style="width:56px; height:56px; border-radius:50%; display:flex; align-items:center; justify-content:center; margin-bottom:1.25rem; background:rgba(239, 68, 68, 0.12); border:1px solid rgba(239, 68, 68, 0.3); color:#ef4444;">
                    <i data-lucide="alert-triangle" style="width:28px; height:28px;"></i>
                </div>

                <h3 style="font-size:1.25rem; font-weight:800; color:#ffffff; margin-bottom:0.4rem; letter-spacing:-0.02em;">Excluir Parcela</h3>
                
                <div style="font-size:0.88rem; color:#94a3b8; line-height:1.5; margin-bottom:1.25rem; text-align:center; width:100%;">
                    Este lançamento faz parte de uma nota parcelada em <strong style="color:#ffffff;">${count} parcelas</strong>.
                    <div style="margin-top:0.75rem; padding:0.75rem 1rem; background:rgba(255,255,255,0.03); border:1px solid rgba(255,255,255,0.08); border-radius:10px; text-align:left; font-size:0.8rem; font-family:'JetBrains Mono', monospace;">
                        <div style="color:var(--text-muted); font-size:0.72rem; text-transform:uppercase;">Parcela Selecionada:</div>
                        <div style="color:#ffffff; font-weight:700; margin-top:2px;">${entry.codigo_sequencial || '-'} • ${entry.descricao || ''}</div>
                        <div style="display:flex; justify-content:space-between; margin-top:6px; font-size:0.78rem;">
                            <span>Valor desta parcela: <strong style="color:#38bdf8;">${formatCurrency(entryVal)}</strong></span>
                            <span>Total da nota: <strong style="color:#10b981;">${formatCurrency(totalVal)}</strong></span>
                        </div>
                    </div>
                    <div style="margin-top:1rem; font-size:0.85rem; color:#cbd5e1;">Como você deseja prosseguir com a exclusão?</div>
                </div>

                <div style="display:flex; flex-direction:column; gap:0.6rem; width:100%;">
                    <button id="btnDeleteSingleParcel" style="width:100%; padding:0.75rem 1rem; background:rgba(245, 158, 11, 0.12); border:1px solid rgba(245, 158, 11, 0.35); border-radius:10px; color:#fbbf24; font-size:0.85rem; font-weight:700; cursor:pointer; transition:all 0.2s; display:flex; align-items:center; justify-content:center; gap:8px;" onmouseover="this.style.background='rgba(245, 158, 11, 0.25)'" onmouseout="this.style.background='rgba(245, 158, 11, 0.12)'">
                        <i data-lucide="file-minus" style="width:16px; height:16px;"></i>
                        Excluir Apenas Esta Parcela
                    </button>

                    <button id="btnDeleteAllParcels" style="width:100%; padding:0.75rem 1rem; background:#dc2626; border:none; border-radius:10px; color:#ffffff; font-size:0.85rem; font-weight:800; cursor:pointer; transition:all 0.2s; display:flex; align-items:center; justify-content:center; gap:8px; box-shadow:0 4px 12px rgba(220,38,38,0.3);" onmouseover="this.style.background='#b91c1c'" onmouseout="this.style.background='#dc2626'">
                        <i data-lucide="trash-2" style="width:16px; height:16px;"></i>
                        Excluir Todas as ${count} Parcelas da Nota
                    </button>

                    <button id="btnCancelDeleteParcel" style="width:100%; height:38px; background:transparent; border:1px solid #334155; border-radius:10px; color:#94a3b8; font-size:0.82rem; font-weight:700; cursor:pointer; transition:all 0.2s; margin-top:0.25rem;" onmouseover="this.style.color='#ffffff'; this.style.borderColor='#64748b';" onmouseout="this.style.color='#94a3b8'; this.style.borderColor='#334155';">
                        CANCELAR
                    </button>
                </div>
            </div>
        `;

        overlay.style.display = 'flex';
        if (window.lucide) lucide.createIcons();

        document.getElementById('btnDeleteSingleParcel').onclick = () => {
            overlay.style.display = 'none';
            resolve('SINGLE');
        };

        document.getElementById('btnDeleteAllParcels').onclick = () => {
            overlay.style.display = 'none';
            resolve('ALL');
        };

        document.getElementById('btnCancelDeleteParcel').onclick = () => {
            overlay.style.display = 'none';
            resolve('CANCEL');
        };
    });
}

async function deleteEntry(id) {
    if (!id) return;
    let l = state.lancamentos.find(item => item.id === id);
    if (!l) {
        try {
            const { data: dbL } = await supabaseClient.from('fin_lancamentos').select('*').eq('id', id).maybeSingle();
            l = dbL;
        } catch (_) {}
    }
    if (!l) return;

    // Bloqueio de exclusão em notas pagas / liquidadas sem parcelas em aberto
    const isPagoOuLiquidado = (l.status === 'PAGO' || l.status === 'RECEBIDO' || (parseFloat(l.valor_pago) >= parseFloat(l.valor_total) && parseFloat(l.valor_total) > 0));
    const parcelasFilhas = (state.lancamentos || []).filter(p => p.pai_id === l.id);
    const temParcelaAberta = parcelasFilhas.length > 0 
        ? parcelasFilhas.some(p => p.status === 'ABERTO' || p.status === 'PARCIAL' || p.status === 'ATRASADO')
        : false;

    if (isPagoOuLiquidado && !temParcelaAberta) {
        showToast('O título só poderá ser excluído se houver o estorno / voltar para pendente.', 'warning');
        alert('Não é possível excluir este lançamento:\n\nO título está quitado/pago e não possui parcelas em aberto.\n\nPara excluir, realize primeiro o estorno da baixa para que ele retorne ao status pendente.');
        return;
    }

    const mod = l.tipo === 'RECEBER' ? 'financeiro_receber' : 'financeiro_pagar';
    if (typeof canDo === 'function' && !canDo(mod, 'delete')) {
        showToast('Você não tem permissão para esta ação.', 'error');
        return;
    }

    // Identificar se faz parte de uma nota com múltiplas parcelas vinculadas
    const parentId = l.pai_id || l.id;
    let sisterLancamentos = [];

    try {
        const { data: sisters } = await supabaseClient
            .from('fin_lancamentos')
            .select('id, codigo_sequencial, pai_id, descricao, valor_total, data_vencimento, status, compra_id')
            .or(`id.eq.${parentId},pai_id.eq.${parentId}`)
            .order('data_vencimento', { ascending: true });
        
        if (sisters && sisters.length > 0) {
            sisterLancamentos = sisters;
        }
    } catch (err) {
        console.warn('Erro ao consultar parcelas vinculadas:', err);
    }

    let deleteMode = 'SINGLE'; // 'SINGLE' | 'ALL'
    if (sisterLancamentos.length > 1) {
        const choice = await promptParcelaDeleteChoice(l, sisterLancamentos);
        if (choice === 'CANCEL') return;
        deleteMode = choice;
    }
    
    openPinModal(async () => {
        try {
            if (typeof window.showLoader === 'function') window.showLoader();

            if (deleteMode === 'ALL' && sisterLancamentos.length > 1) {
                // Excluir todas as parcelas vinculadas
                const childIds = sisterLancamentos.filter(s => s.id !== parentId).map(s => s.id);
                if (childIds.length > 0) {
                    await supabaseClient.from('fin_lancamentos').delete().in('id', childIds);
                }
                const { error } = await supabaseClient.from('fin_lancamentos').delete().eq('id', parentId);
                if (error) throw error;

                if (typeof registrarLog === 'function') {
                    registrarLog('financeiro', 'EXCLUSÃO', `DETALHE: Excluiu todas as ${sisterLancamentos.length} parcelas do lançamento ${l.tipo}: ${parentId} (${l.descricao})`);
                }
            } else {
                // Excluir APENAS esta parcela
                if (l.id === parentId && sisterLancamentos.length > 1) {
                    // O lançamento a ser excluído é o PAI da estrutura.
                    // Para evitar que ON DELETE CASCADE apague os filhos no Postgres:
                    const remainingChildren = sisterLancamentos.filter(s => s.id !== parentId);
                    const newParent = remainingChildren[0];

                    // 1. Promover o primeiro filho para ser o novo pai (pai_id: null)
                    await supabaseClient
                        .from('fin_lancamentos')
                        .update({ pai_id: null, is_parcelado: remainingChildren.length > 1 })
                        .eq('id', newParent.id);

                    // 2. Re-vincular os demais filhos ao novo pai
                    const otherChildrenIds = remainingChildren.slice(1).map(c => c.id);
                    if (otherChildrenIds.length > 0) {
                        await supabaseClient
                            .from('fin_lancamentos')
                            .update({ pai_id: newParent.id })
                            .in('id', otherChildrenIds);
                    }

                    // 3. Re-vincular o cronograma de parcelas ao novo pai e remover a linha da parcela excluída
                    await supabaseClient
                        .from('fin_lancamento_parcelas')
                        .update({ lancamento_id: newParent.id })
                        .eq('lancamento_id', parentId);

                    const { data: parcsDb } = await supabaseClient
                        .from('fin_lancamento_parcelas')
                        .select('id, numero_parcela, data_vencimento, valor')
                        .eq('lancamento_id', newParent.id);

                    if (parcsDb && parcsDb.length > 0) {
                        const match = parcsDb.find(p => p.numero_parcela === 1 || (p.data_vencimento === l.data_vencimento && Math.abs(parseFloat(p.valor) - parseFloat(l.valor_total)) < 0.01));
                        if (match) {
                            await supabaseClient.from('fin_lancamento_parcelas').delete().eq('id', match.id);
                        }
                    }

                    // 4. Agora pode apagar o antigo pai com total segurança
                    const { error } = await supabaseClient.from('fin_lancamentos').delete().eq('id', parentId);
                    if (error) throw error;
                } else {
                    // É uma parcela filha ou lançamento avulso
                    const { error } = await supabaseClient.from('fin_lancamentos').delete().eq('id', l.id);
                    if (error) throw error;

                    // Remover linha correspondente em fin_lancamento_parcelas se existir
                    if (parentId) {
                        const { data: parcsDb } = await supabaseClient
                            .from('fin_lancamento_parcelas')
                            .select('id, numero_parcela, data_vencimento, valor')
                            .eq('lancamento_id', parentId);

                        if (parcsDb && parcsDb.length > 0) {
                            const match = parcsDb.find(p => p.data_vencimento === l.data_vencimento && Math.abs(parseFloat(p.valor) - parseFloat(l.valor_total)) < 0.01);
                            if (match) {
                                await supabaseClient.from('fin_lancamento_parcelas').delete().eq('id', match.id);
                            }
                        }
                    }
                }

                if (typeof registrarLog === 'function') {
                    registrarLog('financeiro', 'EXCLUSÃO', `DETALHE: Excluiu lançamento ${l ? l.tipo : ''}: ${l ? l.descricao : id} (Valor: R$ ${l ? l.valor_total : 0})`);
                }
            }
            
            // Reverter integrado_financeiro se for o último lançamento daquela compra
            if (l && l.compra_id) {
                const { data: outros } = await supabaseClient
                    .from('fin_lancamentos')
                    .select('id')
                    .eq('compra_id', l.compra_id);
                
                if (!outros || outros.length === 0) {
                    const updatePayload = { 
                        integrado_financeiro: false, 
                        data_integracao: null,
                        retorno_integracao: true,
                        motivo_retorno_integracao: `Excluído no Financeiro em ${new Date().toLocaleDateString('pt-BR')} às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
                    };

                    let { error: updErr } = await supabaseClient
                        .from('compras')
                        .update(updatePayload)
                        .eq('id', l.compra_id);

                    if (updErr && (updErr.message.includes('retorno_integracao') || updErr.message.includes('motivo_retorno_integracao'))) {
                        // Fallback se a coluna não existir no schema
                        await supabaseClient
                            .from('compras')
                            .update({ 
                                integrado_financeiro: false, 
                                data_integracao: null,
                                observacoes: `[RETORNO FINANCEIRO: Lançamento excluído no setor financeiro em ${new Date().toLocaleDateString('pt-BR')} ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}] ` + (l.observacoes || '')
                            })
                            .eq('id', l.compra_id);
                    }
                }
            }

            await loadInitialData();
            renderAll();
            showToast(deleteMode === 'ALL' ? 'Todas as parcelas foram excluídas com sucesso!' : 'Lançamento excluído com sucesso!', 'success');
            
            // Fecha o modal de edição se estiver aberto
            closeModal('entryModal');
        } catch (err) { 
            console.error('Erro ao excluir lançamento:', err);
            showToast('Erro ao excluir: ' + err.message, 'error'); 
        } finally {
            if (typeof window.hideLoader === 'function') window.hideLoader();
        }
    });
}

function formatCnpjDisplay(doc) {
    if (!doc) return '—';
    const clean = doc.toString().replace(/\D/g, '');
    if (clean.length === 14) {
        return clean.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
    }
    if (clean.length === 11) {
        return clean.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4");
    }
    return doc;
}

function updateReceberClientCnpjInfo() {
    const elEnt = document.getElementById('receberEntidade');
    const elCnpj = document.getElementById('receberCNPJ');
    const elWarning = document.getElementById('receberClienteWarning');
    if (!elCnpj) return;

    const val = (elEnt ? elEnt.value : '').toLowerCase().trim();
    if (state.importedXmlCnpj) {
        elCnpj.value = formatCnpjDisplay(state.importedXmlCnpj);
        if (elWarning) elWarning.style.display = 'none';
        if (elEnt) elEnt.style.borderColor = '';
        return;
    }

    if (!val) {
        elCnpj.value = '—';
        if (elWarning) elWarning.style.display = 'none';
        if (elEnt) elEnt.style.borderColor = '';
        return;
    }

    const clienteExato = (state.clientes || []).find(c => (c.nome || '').toLowerCase().trim() === val);

    if (clienteExato && clienteExato.cnpj_cpf) {
        elCnpj.value = formatCnpjDisplay(clienteExato.cnpj_cpf);
        if (elWarning) elWarning.style.display = 'none';
        if (elEnt) elEnt.style.borderColor = '';
    } else {
        // Busca flexível apenas para preencher o CNPJ como sugestão caso o usuário ainda esteja digitando
        const firstWordTyped = val.split(/\s+/)[0];
        const foundFlex = (state.clientes || []).find(c => {
            const cNome = (c.nome || '').toLowerCase().trim();
            if (!cNome || !c.cnpj_cpf) return false;
            if (cNome.includes(val) || val.includes(cNome)) return true;
            const firstWordDb = cNome.split(/\s+/)[0];
            if (firstWordTyped.length >= 4 && (cNome.includes(firstWordTyped) || val.includes(firstWordDb))) return true;
            return false;
        });

        if (foundFlex && foundFlex.cnpj_cpf) {
            elCnpj.value = formatCnpjDisplay(foundFlex.cnpj_cpf);
        } else {
            elCnpj.value = '—';
        }

        if (elWarning && val.length > 2 && !clienteExato) {
            elWarning.style.display = 'block';
            elWarning.querySelector('span').innerText = 'Aviso: O cliente informado foi alterado ou não bate exatamente com o cadastro Comercial! O salvamento será bloqueado.';
            if (elEnt) elEnt.style.borderColor = '#ef4444';
        } else if (elWarning) {
            elWarning.style.display = 'none';
            if (elEnt) elEnt.style.borderColor = '';
        }
    }
}
window.updateReceberClientCnpjInfo = updateReceberClientCnpjInfo;

async function openReceberModal(id = null) {
    if (typeof canDo === 'function' && !canDo('financeiro_receber', id ? 'edit' : 'add')) {
        showToast('Você não tem permissão para esta ação.', 'error');
        return;
    }
    const modal = document.getElementById('receberModal');
    const form = document.getElementById('receberForm');
    if (!modal || !form) return;

    form.reset();
    document.getElementById('receberId').value = id || '';
    document.getElementById('receberCodUnico').innerText = id ? 'EDITANDO REGISTRO' : 'NOVO REGISTRO';
    if (document.getElementById('receberCNPJ')) document.getElementById('receberCNPJ').value = '—';

    state.importedXmlCnpj = "";
    const xmlInput = document.getElementById('receberXmlImport');
    if (xmlInput) xmlInput.value = '';
    const warningDiv = document.getElementById('receberClienteWarning');
    if (warningDiv) warningDiv.style.display = 'none';
    const elRecEnt = document.getElementById('receberEntidade');
    if (elRecEnt) elRecEnt.style.borderColor = '';
    const elRecCat = document.getElementById('receberCategoriaSearch');
    if (elRecCat) elRecCat.style.borderColor = '';

    if (id) {
        const item = state.lancamentos.find(l => l.id === id);
        if (item) {
            document.getElementById('receberId').value = item.id;
            document.getElementById('receberData').value = item.data_emissao || '';
            document.getElementById('receberEntidade').value = item.entidade_nome || '';
            document.getElementById('receberNumNF').value = item.num_nf || '';
            document.getElementById('receberCompetencia').value = item.data_competencia ? item.data_competencia.substring(0, 7) : '';
            document.getElementById('receberDescricao').value = item.descricao || '';
            if (document.getElementById('receberTipoServico')) document.getElementById('receberTipoServico').value = item.tipo_servico_produto || 'SERVICO';
            if (document.getElementById('receberTipoNota')) document.getElementById('receberTipoNota').value = item.tipo_nota || 'NFSE';
            if (document.getElementById('receberFormaPagamento')) document.getElementById('receberFormaPagamento').value = item.forma_pagamento || 'BOLETO';
            document.getElementById('receberValorBruto').value = item.valor_total || 0;
            document.getElementById('receberValorINSS').value = item.valor_inss || 0;
            document.getElementById('receberValorISS').value = item.valor_iss || 0;
            document.getElementById('receberValorIR').value = item.valor_ir || 0;
            document.getElementById('receberPrazo').value = item.prazo_pagamento || 0;
            document.getElementById('receberPrevisao').value = item.previsao_pagamento || '';
            
            const cat = state.categorias.find(c => c.id === item.categoria_id);
            if (document.getElementById('receberCategoriaId')) document.getElementById('receberCategoriaId').value = item.categoria_id || '';
            if (document.getElementById('receberCategoriaSearch')) document.getElementById('receberCategoriaSearch').value = cat ? `${cat.codigo} - ${cat.nome}` : '';

            calculateReceberTaxes();
            updateReceberPrevisaoAlert();
        }
    } else {
        document.getElementById('receberData').value = new Date().toISOString().split('T')[0];
        document.getElementById('receberCompetencia').value = new Date().toISOString().substring(0, 7);
        document.getElementById('receberDescricao').value = '';
        if (document.getElementById('receberTipoNota')) document.getElementById('receberTipoNota').value = 'NFSE';
        if (document.getElementById('receberFormaPagamento')) document.getElementById('receberFormaPagamento').value = 'BOLETO';
        
        // Novo Lançamento: Inicializar Plano de Contas estritamente em BRANCO
        if (document.getElementById('receberCategoriaId')) document.getElementById('receberCategoriaId').value = '';
        if (document.getElementById('receberCategoriaSearch')) document.getElementById('receberCategoriaSearch').value = '';

        calculateReceberTaxes();
        calculateReceberForecast();
        updateReceberPrevisaoAlert();
    }

    const continueReceberBtn = document.getElementById('btnSaveAndContinueReceber');
    if (continueReceberBtn) {
        continueReceberBtn.style.display = id ? 'none' : 'inline-flex';
    }
    if (window.lucide && typeof window.lucide.createIcons === 'function') {
        window.lucide.createIcons();
    }

    updateReceberClientCnpjInfo();
    const recModalBox = modal.querySelector('.modal-v2');
    if (recModalBox) recModalBox.scrollTop = 0;
    modal.classList.add('active');

    setTimeout(() => {
        const focusField = document.getElementById('receberData');
        if (focusField) focusField.focus();
    }, 100);
}

function handleReceberXMLUpload(input) {
    const file = input.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async function(e) {
        try {
            const xmlText = e.target.result;
            const parser = new DOMParser();
            const xmlDoc = parser.parseFromString(xmlText, "text/xml");

            // Verifica erros no parser XML
            const parserError = xmlDoc.getElementsByTagName("parsererror");
            if (parserError.length > 0) {
                showToast("Erro ao processar arquivo XML: Formato inválido.", "error");
                return;
            }

            // Função auxiliar de busca segura de texto da tag
            const getTagText = (parent, tagName) => {
                const els = parent.getElementsByTagName(tagName);
                return els.length > 0 ? els[0].textContent.trim() : null;
            };

            // 1. Data de Emissão / Competência
            let dataEmi = getTagText(xmlDoc, "dCompet") || getTagText(xmlDoc, "dhEmi") || getTagText(xmlDoc, "dEmi") || getTagText(xmlDoc, "DataEmissao") || getTagText(xmlDoc, "DtEmissao");
            if (dataEmi) {
                dataEmi = dataEmi.substring(0, 10);
            } else {
                dataEmi = new Date().toISOString().split('T')[0];
            }

            // 2. Número da Nota Fiscal / CT-e / NFSe
            const numNF = getTagText(xmlDoc, "nNFSe") || getTagText(xmlDoc, "nCT") || getTagText(xmlDoc, "nNF") || getTagText(xmlDoc, "Numero") || getTagText(xmlDoc, "NumeroNfse");

            // 3. Cliente / Razão Social (Tomador do Serviço na NFSe/CT-e, Destinatário na NFe)
            let cliente = null;
            let tomadorCnpjCpf = null;

            const getCnpjCpfFromElement = (element) => {
                if (!element) return null;
                return getTagText(element, "CNPJ") || getTagText(element, "Cnpj") || getTagText(element, "CPF") || getTagText(element, "Cpf");
            };

            const dest = xmlDoc.getElementsByTagName("dest")[0];
            if (dest) {
                cliente = getTagText(dest, "xNome");
                tomadorCnpjCpf = getCnpjCpfFromElement(dest);
            }
            if (!cliente) {
                const toma = xmlDoc.getElementsByTagName("toma")[0] || xmlDoc.getElementsByTagName("toma3")[0] || xmlDoc.getElementsByTagName("toma4")[0];
                if (toma) {
                    cliente = getTagText(toma, "xNome");
                    tomadorCnpjCpf = getCnpjCpfFromElement(toma);
                }
            }
            if (!cliente) {
                const tomador = xmlDoc.getElementsByTagName("TomadorServico")[0] || xmlDoc.getElementsByTagName("Tomador")[0] || xmlDoc.getElementsByTagName("TomadorServicoId")[0];
                if (tomador) {
                    cliente = getTagText(tomador, "RazaoSocial") || getTagText(tomador, "NomeTomador") || getTagText(tomador, "xNome");
                    const cpfCnpj = tomador.getElementsByTagName("CpfCnpj")[0] || tomador.getElementsByTagName("IdentificacaoTomador")[0] || tomador;
                    tomadorCnpjCpf = getCnpjCpfFromElement(cpfCnpj);
                }
            }
            if (!cliente) {
                cliente = getTagText(xmlDoc, "RazaoSocialTomador") || getTagText(xmlDoc, "xNome");
            }
            if (!tomadorCnpjCpf) {
                tomadorCnpjCpf = getTagText(xmlDoc, "CnpjTomador") || getTagText(xmlDoc, "CNPJTomador") || getTagText(xmlDoc, "Cnpj") || getTagText(xmlDoc, "CNPJ") || getTagText(xmlDoc, "Cpf") || getTagText(xmlDoc, "CPF");
            }

            // Validação estrita EXCLUSIVAMENTE por CNPJ contra a base do Comercial
            const cleanCnpj = tomadorCnpjCpf ? tomadorCnpjCpf.replace(/\D/g, '') : '';
            state.importedXmlCnpj = cleanCnpj;
            state.importedXmlNome = cliente || '';

            const cnpjCheck = await isCnpjCadastrado(cleanCnpj, cliente);
            const warningDiv = document.getElementById('receberClienteWarning');
            if (warningDiv) {
                if (!cnpjCheck.valid) {
                    warningDiv.style.display = 'block';
                    warningDiv.querySelector('span').innerText = `Aviso: O CNPJ do Tomador (${cleanCnpj || 'não informado'}) não está cadastrado no Comercial! O salvamento será bloqueado.`;
                    showToast(`Aviso: CNPJ do Tomador (${cleanCnpj || 'não informado'}) não cadastrado no Comercial.`, "error");
                } else {
                    warningDiv.style.display = 'none';
                }
            }

            // 4. Descrição (Serviço ou discriminação)
            let descricao = "";
            const servico = xmlDoc.getElementsByTagName("serv")[0] || xmlDoc.getElementsByTagName("Servico")[0];
            if (servico) {
                descricao = getTagText(servico, "Discriminacao") || getTagText(servico, "xServ") || "";
            }
            if (!descricao) {
                const infServ = xmlDoc.getElementsByTagName("infServ")[0];
                if (infServ) {
                    descricao = getTagText(infServ, "xDescServ") || "";
                }
            }
            if (!descricao) {
                descricao = getTagText(xmlDoc, "xDescServ") || getTagText(xmlDoc, "Discriminacao") || getTagText(xmlDoc, "xProd") || "";
            }
            if (!descricao) {
                descricao = `Recebimento referente à Nota Fiscal/CT-e ${numNF || ''}`;
            }

            // 5. Valor Bruto
            let valorBruto = 0;
            let valorTexto = getTagText(xmlDoc, "vTPrest") || getTagText(xmlDoc, "vServ") || getTagText(xmlDoc, "vBC") || getTagText(xmlDoc, "vNF") || getTagText(xmlDoc, "ValorServicos") || getTagText(xmlDoc, "ValorTotal");
            if (valorTexto) {
                valorBruto = parseFloat(valorTexto) || 0;
            }

            // 6. Impostos
            let valorINSS = parseFloat(getTagText(xmlDoc, "vRetCP") || getTagText(xmlDoc, "vRetINSS") || getTagText(xmlDoc, "vINSS") || getTagText(xmlDoc, "ValorInss") || "0.00") || 0;
            let valorISS = parseFloat(getTagText(xmlDoc, "vISSQN") || getTagText(xmlDoc, "vRetISS") || getTagText(xmlDoc, "vISS") || getTagText(xmlDoc, "ValorIss") || getTagText(xmlDoc, "ValorIssRetido") || "0.00") || 0;
            let valorIR = parseFloat(getTagText(xmlDoc, "vRetIRRF") || getTagText(xmlDoc, "vRetIR") || getTagText(xmlDoc, "vIRRF") || getTagText(xmlDoc, "ValorIr") || getTagText(xmlDoc, "ValorIrrf") || getTagText(xmlDoc, "vIR") || "0.00") || 0;

            // Preenche os campos do form
            if (dataEmi) document.getElementById('receberData').value = dataEmi;
            if (cliente) document.getElementById('receberEntidade').value = cliente;
            if (numNF) document.getElementById('receberNumNF').value = numNF;
            if (descricao) document.getElementById('receberDescricao').value = descricao;
            document.getElementById('receberCompetencia').value = "";
            document.getElementById('receberPrazo').value = "";
            document.getElementById('receberPrevisao').value = "";
            
            document.getElementById('receberValorBruto').value = valorBruto.toFixed(2);
            document.getElementById('receberValorINSS').value = valorINSS.toFixed(2);
            document.getElementById('receberValorISS').value = valorISS.toFixed(2);
            document.getElementById('receberValorIR').value = valorIR.toFixed(2);

            // Auto-detectar Tipo de Nota do XML baseado na tabela de especies_nota
            let matchedEspecie = null;
            if (state.especiesNota && state.especiesNota.length > 0) {
                const isNfse = xmlDoc.getElementsByTagName("nNFSe").length > 0 || xmlDoc.getElementsByTagName("NumeroNfse").length > 0 || xmlDoc.getElementsByTagName("Servico").length > 0;
                const isCte = xmlDoc.getElementsByTagName("nCT").length > 0 || xmlDoc.getElementsByTagName("cteProc").length > 0 || xmlDoc.getElementsByTagName("infCte").length > 0;
                const isNfe = xmlDoc.getElementsByTagName("nNF").length > 0 || xmlDoc.getElementsByTagName("nfeProc").length > 0 || xmlDoc.getElementsByTagName("infNFe").length > 0;

                matchedEspecie = state.especiesNota.find(e => {
                    const n = (e.nome || '').toUpperCase();
                    if (isNfse) return n.includes('NFS') || n.includes('SERVI');
                    if (isCte) return n.includes('CTE') || n.includes('TRANSP');
                    if (isNfe) return n.includes('NFE') || n.includes('PROD') || n.includes('ELETRONICA');
                    return false;
                });
            }
            if (document.getElementById('receberTipoNota') && matchedEspecie) {
                document.getElementById('receberTipoNota').value = matchedEspecie.nome;
            }

            // Executa atualizações e recálculos automáticos do modal
            updateReceberClientCnpjInfo();
            calculateReceberTaxes();
            calculateReceberForecast();

            showToast("XML importado com sucesso!", "success");
        } catch (err) {
            console.error("Erro ao ler XML:", err);
            showToast("Falha ao analisar o arquivo XML: " + err.message, "error");
        }
    };
    reader.readAsText(file);
    input.value = "";
}

function calculateReceberTaxes() {
    const bruto = parseFloat(document.getElementById('receberValorBruto').value) || 0;
    const inss = parseFloat(document.getElementById('receberValorINSS').value) || 0;
    const iss = parseFloat(document.getElementById('receberValorISS').value) || 0;
    const ir = parseFloat(document.getElementById('receberValorIR').value) || 0;

    const totalTributos = inss + iss + ir;
    const valorLiquido = bruto - totalTributos;

    document.getElementById('receberTotalTributo').value = formatCurrency(totalTributos);
    document.getElementById('receberValorLiquido').value = valorLiquido.toFixed(2);
}

const _brBankHolidaysCache = {};

function parseLocalIsoDate(isoStr) {
    if (!isoStr || typeof isoStr !== 'string') return null;
    const match = isoStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return null;
    const year = parseInt(match[1], 10);
    const month = parseInt(match[2], 10);
    const day = parseInt(match[3], 10);
    const d = new Date(year, month - 1, day);
    if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) {
        return null;
    }
    return d;
}

function formatLocalIsoDate(date) {
    const yyyy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const dd = String(date.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
}

function formatBrDate(date) {
    const dd = String(date.getDate()).padStart(2, '0');
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const yyyy = date.getFullYear();
    return `${dd}/${mm}/${yyyy}`;
}

function addDaysLocal(date, days) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

function getBrazilianEasterDate(year) {
    // Algoritmo gregoriano de Meeus/Jones/Butcher
    const a = year % 19;
    const b = Math.floor(year / 100);
    const c = year % 100;
    const d = Math.floor(b / 4);
    const e = b % 4;
    const f = Math.floor((b + 8) / 25);
    const g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4);
    const k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const month = Math.floor((h + l - 7 * m + 114) / 31);
    const day = ((h + l - 7 * m + 114) % 31) + 1;
    return new Date(year, month - 1, day);
}

function getBrazilianBankHolidaysMap(year) {
    if (_brBankHolidaysCache[year]) return _brBankHolidaysCache[year];
    const map = {
        [`${year}-01-01`]: 'Confraternização Universal',
        [`${year}-04-21`]: 'Tiradentes',
        [`${year}-05-01`]: 'Dia do Trabalho',
        [`${year}-09-07`]: 'Independência do Brasil',
        [`${year}-10-12`]: 'Nossa Senhora Aparecida',
        [`${year}-11-02`]: 'Finados',
        [`${year}-11-15`]: 'Proclamação da República',
        [`${year}-11-20`]: 'Dia Nacional de Zumbi e da Consciência Negra',
        [`${year}-12-25`]: 'Natal'
    };
    const easter = getBrazilianEasterDate(year);
    map[formatLocalIsoDate(addDaysLocal(easter, -48))] = 'Carnaval (Segunda-feira)';
    map[formatLocalIsoDate(addDaysLocal(easter, -47))] = 'Carnaval (Terça-feira)';
    map[formatLocalIsoDate(addDaysLocal(easter, -2))] = 'Sexta-Feira Santa (Paixão de Cristo)';
    map[formatLocalIsoDate(addDaysLocal(easter, 60))] = 'Corpus Christi';

    _brBankHolidaysCache[year] = map;
    return map;
}

function inspectBrazilianBusinessDay(isoStr) {
    const date = parseLocalIsoDate(isoStr);
    if (!date) return null;

    const weekdayNames = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
    const weekdayShort = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
    const dow = date.getDay();
    const isWeekend = (dow === 0 || dow === 6);
    const normalizedIso = formatLocalIsoDate(date);
    const holidayName = getBrazilianBankHolidaysMap(date.getFullYear())[normalizedIso] || null;
    const isHoliday = !!holidayName;
    const isNonBusinessDay = isWeekend || isHoliday;

    let nextBusinessDayIso = normalizedIso;
    let nextBusinessDayBr = formatBrDate(date);
    let nextBusinessDayShort = weekdayShort[dow];

    if (isNonBusinessDay) {
        let cand = addDaysLocal(date, 1);
        for (let step = 0; step < 30; step++) {
            const candDow = cand.getDay();
            const candIso = formatLocalIsoDate(cand);
            const candHoliday = getBrazilianBankHolidaysMap(cand.getFullYear())[candIso];
            if (candDow !== 0 && candDow !== 6 && !candHoliday) {
                nextBusinessDayIso = candIso;
                nextBusinessDayBr = formatBrDate(cand);
                nextBusinessDayShort = weekdayShort[candDow];
                break;
            }
            cand = addDaysLocal(cand, 1);
        }
    }

    return {
        iso: normalizedIso,
        br: formatBrDate(date),
        weekdayName: weekdayNames[dow],
        weekdayShort: weekdayShort[dow],
        isWeekend,
        isHoliday,
        holidayName,
        isNonBusinessDay,
        nextBusinessDayIso,
        nextBusinessDayBr,
        nextBusinessDayShort
    };
}

function updateReceberPrevisaoAlert() {
    const inputEl = document.getElementById('receberPrevisao');
    const alertEl = document.getElementById('receberPrevisaoAlert');
    const titleEl = document.getElementById('receberPrevisaoAlertTitle');
    const descEl = document.getElementById('receberPrevisaoAlertDesc');
    const btnEl = document.getElementById('btnReceberNextBusinessDay');
    const btnLabelEl = document.getElementById('btnReceberNextBusinessDayLabel');
    if (!inputEl || !alertEl) return;

    const info = inspectBrazilianBusinessDay(inputEl.value);
    if (!info || !info.isNonBusinessDay) {
        alertEl.style.display = 'none';
        inputEl.classList.remove('input-warning-date');
        if (btnEl) delete btnEl.dataset.nextBusinessDay;
        return;
    }

    inputEl.classList.add('input-warning-date');
    let title = '';
    let desc = '';
    if (info.isHoliday && info.isWeekend) {
        title = `Feriado e Final de Semana (${info.weekdayName})`;
        desc = `A previsão ${info.br} cai em ${info.weekdayName} e é feriado nacional: ${info.holidayName}.`;
    } else if (info.isHoliday) {
        title = `Feriado Nacional — ${info.holidayName}`;
        desc = `A previsão ${info.br} (${info.weekdayName}) é feriado bancário nacional (${info.holidayName}).`;
    } else {
        title = `Final de Semana (${info.weekdayName})`;
        desc = `A previsão ${info.br} cai em um ${info.weekdayName}.`;
    }

    if (titleEl) titleEl.textContent = title;
    if (descEl) descEl.textContent = desc;
    if (btnEl) btnEl.dataset.nextBusinessDay = info.nextBusinessDayIso;
    if (btnLabelEl) btnLabelEl.textContent = `Próximo dia útil (${info.nextBusinessDayBr} · ${info.nextBusinessDayShort})`;
    alertEl.style.display = 'flex';

    if (alertEl.querySelector('i[data-lucide]') && window.lucide && typeof window.lucide.createIcons === 'function') {
        window.lucide.createIcons();
    }
}

window.applyReceberNextBusinessDay = function () {
    const inputEl = document.getElementById('receberPrevisao');
    const btnEl = document.getElementById('btnReceberNextBusinessDay');
    const nextIso = btnEl?.dataset?.nextBusinessDay;
    if (!inputEl || !nextIso) return;

    const parsedNext = parseLocalIsoDate(nextIso);
    inputEl.value = nextIso;
    updateReceberPrevisaoAlert();
    if (typeof showToast === 'function' && parsedNext) {
        showToast(`Previsão ajustada para o próximo dia útil: ${formatBrDate(parsedNext)}`, 'info');
    }
};

window.inspectBrazilianBusinessDay = inspectBrazilianBusinessDay;
window.updateReceberPrevisaoAlert = updateReceberPrevisaoAlert;

function calculateReceberForecast() {
    const dataRef = document.getElementById('receberData').value;
    const prazoVal = document.getElementById('receberPrazo').value;
    
    if (prazoVal === "" || prazoVal === null || prazoVal === undefined) {
        document.getElementById('receberPrevisao').value = "";
        updateReceberPrevisaoAlert();
        return;
    }

    const prazo = parseInt(prazoVal) || 0;
    if (dataRef) {
        const parts = dataRef.split('-');
        if (parts.length === 3) {
            const date = new Date(parseInt(parts[0]), parseInt(parts[1]) - 1, parseInt(parts[2]));
            date.setDate(date.getDate() + prazo);
            const yyyy = date.getFullYear();
            const mm = String(date.getMonth() + 1).padStart(2, '0');
            const dd = String(date.getDate()).padStart(2, '0');
            document.getElementById('receberPrevisao').value = `${yyyy}-${mm}-${dd}`;
        }
    }
    updateReceberPrevisaoAlert();
}

async function isCnpjCadastrado(cnpjInput, clienteNomeTyped = '') {
    // Carrega a base comercial (contratos) se a lista em memória estiver vazia
    if (!state.clientes || state.clientes.length === 0) {
        try {
            const { data: db2 } = await supabaseClient.from('com_contratos').select('cliente_cnpj_cpf, cliente_nome');
            const list = [];
            (db2 || []).forEach(c => {
                if (c.cliente_cnpj_cpf || c.cliente_nome) list.push({ nome: c.cliente_nome || '', cnpj_cpf: c.cliente_cnpj_cpf || '' });
            });
            state.clientes = list;
        } catch (e) {}
    }

    // Função de sanitização inteligente: remove pontos, barras, hífens e espaços
    const sanitizeCnpj = (val) => (val || '').toString().replace(/\D/g, '');

    let targetCnpj = sanitizeCnpj(cnpjInput);

    // Se o CNPJ não veio direto do XML, tenta localizar o CNPJ do cliente na base comercial pelo Nome (busca flexível)
    if (!targetCnpj && clienteNomeTyped) {
        const normTyped = clienteNomeTyped.toLowerCase().trim();
        const firstWordTyped = normTyped.split(/\s+/)[0];

        const found = (state.clientes || []).find(c => {
            const cNome = (c.nome || '').toLowerCase().trim();
            if (!cNome || !c.cnpj_cpf) return false;

            if (cNome === normTyped || cNome.includes(normTyped) || normTyped.includes(cNome)) return true;

            const firstWordDb = cNome.split(/\s+/)[0];
            if (firstWordTyped.length >= 4 && (cNome.includes(firstWordTyped) || normTyped.includes(firstWordDb))) return true;

            return false;
        });

        if (found && found.cnpj_cpf) {
            targetCnpj = sanitizeCnpj(found.cnpj_cpf);
        }
    }

    if (!targetCnpj) {
        return { valid: false, cnpj: '', reason: 'CNPJ do Tomador/Cliente é obrigatório para validação Comercial.' };
    }

    const targetRoot = targetCnpj.length >= 8 ? targetCnpj.substring(0, 8) : targetCnpj;

    // Higieniza todos os CNPJs do banco (ex: 17.469.701/0260-52 -> 17469701026052) e compara por CNPJ ou Raiz
    const matched = (state.clientes || []).some(c => {
        const cCnpj = sanitizeCnpj(c.cnpj_cpf);
        if (!cCnpj) return false;

        const cRoot = cCnpj.length >= 8 ? cCnpj.substring(0, 8) : cCnpj;

        // Validação por CNPJ: 14 dígitos exatos ou 8 dígitos da Raiz (Matriz / Filial)
        return (targetCnpj === cCnpj) || (targetRoot.length >= 8 && targetRoot === cRoot);
    });

    return { valid: matched, cnpj: targetCnpj };
}

// ==============================================================================
// VALIDAÇÃO EM TEMPO REAL: FORNECEDOR / FAVORECIDO CADASTRADO (CONTAS A PAGAR)
// ==============================================================================
window.validateFavorecidoRealtime = function(showInlineError = true) {
    const elSearch = document.getElementById('entryEntidadeSearch');
    const elHidden = document.getElementById('entryEntidade');
    const msgEl = document.getElementById('entryFavorecidoValidationMsg');
    const tipo = document.getElementById('entryTipo')?.value || 'PAGAR';
    
    if (!elSearch || tipo !== 'PAGAR') {
        if (msgEl) msgEl.style.display = 'none';
        return true;
    }

    const val = (elHidden?.value || elSearch.value || '').trim();
    if (!val) {
        if (msgEl) msgEl.style.display = 'none';
        elSearch.style.borderColor = '';
        elSearch.style.boxShadow = '';
        setEntrySubmitButtonsBlockState('blockedFavorecido', false);
        return false;
    }

    const valNorm = val.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();

    const matchedFornecedor = (state.fornecedores || []).find(f => {
        const n1 = (f.nome || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
        const n2 = (f.nome_fantasia || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
        const n3 = (f.razao_social || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
        return n1 === valNorm || n2 === valNorm || n3 === valNorm;
    });

    const matchedMotorista = (state.motoristasFrota || []).find(m => (m.nome_completo || m.nome || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim() === valNorm);
    const matchedFuncionario = (state.funcionariosDP || []).find(d => (d.nome_completo || d.nome || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim() === valNorm);
    const matchedPrestador = (state.prestadoresComercial || []).find(p => (p.nome_prestador || p.nome || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim() === valNorm);
    const matchedCliente = (state.clientes || []).find(c => (c.nome || c.razao_social || c.cliente_nome || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim() === valNorm);

    const isCadastrado = Boolean(matchedFornecedor || matchedMotorista || matchedFuncionario || matchedPrestador || matchedCliente);

    if (!isCadastrado) {
        elSearch.style.borderColor = '#ef4444';
        elSearch.style.boxShadow = '0 0 0 2px rgba(239, 68, 68, 0.15)';
        if (msgEl) {
            msgEl.innerHTML = `
                <div style="display:flex; justify-content:space-between; align-items:center; background:rgba(239, 68, 68, 0.08); border:1px solid #ef4444; color:#dc2626; padding:8px 12px; border-radius:8px; gap:8px;">
                    <div style="display:flex; align-items:center; gap:6px;">
                        <i data-lucide="alert-circle" style="width:16px;height:16px;flex-shrink:0;"></i>
                        <span><strong>Favorecido não cadastrado!</strong> É obrigatório cadastrar o fornecedor antes de lançar a nota.</span>
                    </div>
                    <button type="button" onclick="openModal('fornecedorModal')" style="background:#ef4444; color:#fff; border:none; border-radius:6px; padding:4px 10px; font-size:0.75rem; font-weight:700; cursor:pointer; flex-shrink:0; white-space:nowrap;">Cadastrar Fornecedor</button>
                </div>
            `;
            msgEl.style.display = 'block';
            if (typeof lucide !== 'undefined') lucide.createIcons({ root: msgEl });
        }
        setEntrySubmitButtonsBlockState('blockedFavorecido', true, 'Preencha um favorecido cadastrado para salvar');
        return false;
    } else {
        elSearch.style.borderColor = '#10b981';
        elSearch.style.boxShadow = '0 0 0 2px rgba(16, 185, 129, 0.12)';
        const matchedName = (matchedFornecedor?.nome || matchedMotorista?.nome_completo || matchedFuncionario?.nome_completo || matchedPrestador?.nome_prestador || matchedCliente?.nome || val);
        if (msgEl) {
            msgEl.innerHTML = `
                <div style="display:flex; align-items:center; gap:6px; color:#059669; font-size:0.78rem; font-weight:700; padding:4px 8px;">
                    <i data-lucide="check-circle-2" style="width:14px;height:14px;color:#10b981;"></i>
                    <span>Fornecedor validado no cadastro: <strong>${matchedName}</strong></span>
                </div>
            `;
            msgEl.style.display = 'block';
            if (typeof lucide !== 'undefined') lucide.createIcons({ root: msgEl });
        }
        setEntrySubmitButtonsBlockState('blockedFavorecido', false);
        return true;
    }
};

// ==============================================================================
// VALIDAÇÃO EM TEMPO REAL: DUPLICIDADE DE NOTA FISCAL (CONTAS A PAGAR)
// ==============================================================================
let duplicateCheckTimeout = null;
window.debounceCheckPagarRealtime = function() {
    clearTimeout(duplicateCheckTimeout);
    duplicateCheckTimeout = setTimeout(() => {
        checkPagarDuplicateRealtime();
    }, 300);
};

window.checkPagarDuplicateRealtime = async function() {
    const elNumNF = document.getElementById('entryNumNF');
    const elSearch = document.getElementById('entryEntidadeSearch');
    const elHidden = document.getElementById('entryEntidade');
    const alertBox = document.getElementById('entryDuplicateNfAlert');
    const alertText = document.getElementById('entryDuplicateNfText');
    const btnVer = document.getElementById('btnVerNotaDuplicada');
    const currentId = document.getElementById('entryId')?.value || null;
    const tipo = document.getElementById('entryTipo')?.value || 'PAGAR';

    if (!elNumNF || !elSearch || tipo !== 'PAGAR') {
        if (alertBox) alertBox.style.display = 'none';
        return null;
    }

    const rawNf = (elNumNF.value || '').trim();
    const cleanNf = rawNf.replace(/^0+/, '').toLowerCase();
    const favorecidoNome = (elHidden?.value || elSearch.value || '').trim();

    if (!cleanNf || !favorecidoNome) {
        if (alertBox) alertBox.style.display = 'none';
        setEntrySubmitButtonsBlockState('blockedDuplicate', false);
        return null;
    }

    const normFav = favorecidoNome.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();

    // 1. Busca local rápida em state.lancamentos
    let duplicate = (state.lancamentos || []).find(l => {
        if (l.tipo !== 'PAGAR') return false;
        if (currentId && (l.id === currentId || l.pai_id === currentId)) return false;

        const lNf = (l.num_nf || getLancamentoNumNF(l) || '').toString().trim().replace(/^0+/, '').toLowerCase();
        if (!lNf || lNf !== cleanNf) return false;

        const lNome = (l.entidade_nome || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
        if (lNome === normFav || (normFav.length >= 4 && lNome.includes(normFav)) || (lNome.length >= 4 && normFav.includes(lNome))) {
            return true;
        }
        return false;
    });

    // 2. Se não achou localmente, consulta no Supabase para garantir
    if (!duplicate && supabaseClient) {
        try {
            let q = supabaseClient
                .from('fin_lancamentos')
                .select('id, codigo_sequencial, num_nf, entidade_nome, valor_total, data_vencimento, data_emissao, status, pai_id')
                .eq('tipo', 'PAGAR')
                .ilike('num_nf', rawNf);

            if (currentId) {
                q = q.neq('id', currentId).neq('pai_id', currentId);
            }

            const { data: dbDups } = await q.limit(5);
            if (dbDups && dbDups.length > 0) {
                duplicate = dbDups.find(d => {
                    const dNome = (d.entidade_nome || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
                    return dNome === normFav || (normFav.length >= 4 && dNome.includes(normFav)) || (dNome.length >= 4 && normFav.includes(dNome));
                });
            }
        } catch (e) {
            console.warn('Erro ao consultar duplicidade remota:', e);
        }
    }

    if (duplicate) {
        elNumNF.style.borderColor = '#ef4444';
        elNumNF.style.boxShadow = '0 0 0 2px rgba(239, 68, 68, 0.15)';
        elSearch.style.borderColor = '#ef4444';

        if (alertBox && alertText) {
            alertText.innerHTML = `⚠️ <strong>Nota Fiscal Duplicada!</strong> Já existe uma nota lançada com o Nº <strong>${rawNf}</strong> para este fornecedor. Lançamento: <strong>${duplicate.codigo_sequencial || duplicate.id}</strong> | Valor: <strong>${formatCurrency(duplicate.valor_total)}</strong> | Vencimento: <strong>${formatDate(duplicate.data_vencimento || duplicate.data_emissao)}</strong>.`;
            if (btnVer) {
                btnVer.style.display = 'block';
                btnVer.onclick = () => {
                    if (typeof viewEntry === 'function') viewEntry(duplicate.id);
                };
            }
            alertBox.style.display = 'flex';
            if (typeof lucide !== 'undefined') lucide.createIcons({ root: alertBox });
        }

        setEntrySubmitButtonsBlockState('blockedDuplicate', true, 'Lançamento bloqueado: Nota Fiscal já cadastrada para este fornecedor');

        showToast(`Atenção: A NF "${rawNf}" já existe para "${favorecidoNome}". Lançamento bloqueado!`, 'warning');
        return duplicate;
    } else {
        if (alertBox) alertBox.style.display = 'none';
        if (elNumNF.style.borderColor === 'rgb(239, 68, 68)') {
            elNumNF.style.borderColor = '';
            elNumNF.style.boxShadow = '';
        }

        setEntrySubmitButtonsBlockState('blockedDuplicate', false);
        return null;
    }
};

async function isNotaFiscalDuplicada(tipo, numNf, clienteNome, clienteCnpj, currentId = null) {
    const cleanNf = (numNf || '').toString().trim().replace(/^0+/, '');
    if (!cleanNf) return { duplicate: false };

    const targetCnpj = (clienteCnpj || '').replace(/\D/g, '');
    const targetRoot = targetCnpj.length >= 8 ? targetCnpj.substring(0, 8) : targetCnpj;
    const normNome = (clienteNome || '').toLowerCase().trim();

    try {
        let query = supabaseClient.from('fin_lancamentos').select('id, num_nf, entidade_nome, tipo').eq('tipo', tipo);
        if (currentId) query = query.neq('id', currentId);
        
        const { data: dbNfs, error } = await query;
        const listToSearch = (error || !dbNfs || !dbNfs.length) ? state.lancamentos.filter(l => l.tipo === tipo) : dbNfs;

        const duplicate = listToSearch.find(l => {
            if (currentId && (l.id === currentId || String(l.id) === String(currentId))) return false;

            const lNf = (l.num_nf || '').toString().trim().replace(/^0+/, '');
            if (!lNf || lNf !== cleanNf) return false;

            // Se o número de nota é idêntico, verifica se pertence ao mesmo cliente (por CNPJ ou Razão Social)
            const lNome = (l.entidade_nome || '').toLowerCase().trim();

            if (normNome && lNome) {
                if (normNome === lNome || normNome.includes(lNome) || lNome.includes(normNome)) return true;
                const firstWord1 = normNome.split(/\s+/)[0];
                const firstWord2 = lNome.split(/\s+/)[0];
                if (firstWord1.length >= 4 && (lNome.includes(firstWord1) || normNome.includes(firstWord2))) return true;
            }

            if (targetCnpj) {
                const cFound = (state.clientes || []).find(c => (c.nome || '').toLowerCase().trim() === lNome);
                if (cFound && cFound.cnpj_cpf) {
                    const cCnpj = cFound.cnpj_cpf.replace(/\D/g, '');
                    const cRoot = cCnpj.length >= 8 ? cCnpj.substring(0, 8) : cCnpj;
                    if (targetCnpj === cCnpj || (targetRoot.length >= 8 && targetRoot === cRoot)) return true;
                }
            }

            return false;
        });

        if (duplicate) {
            return { duplicate: true, existingNf: cleanNf, cliente: duplicate.entidade_nome };
        }
    } catch (e) {
        console.warn("Erro ao verificar duplicidade de NF:", e);
    }

    return { duplicate: false };
}

async function handleReceberSubmit(e) {
    e.preventDefault();
    const formEl = e.target;
    if (formEl.dataset.isSaving === '1') return;
    const requestedContinue = formEl.dataset.continueAfterSave === '1';
    delete formEl.dataset.continueAfterSave;
    const formData = new FormData(formEl);

    // Validação OBRIGATÓRIA e EXCLUSIVA do Cliente no módulo Comercial
    const entidadeNomeForm = (formData.get('entidade_nome') || state.importedXmlNome || '').trim();
    const cnpjForm = state.importedXmlCnpj || '';

    // Verifica se o nome e/ou CNPJ correspondem exatamente a um cliente cadastrado nos contratos comerciais
    const clienteExato = (state.clientes || []).find(c => {
        const sameName = (c.nome || '').toLowerCase().trim() === entidadeNomeForm.toLowerCase().trim();
        const elCnpjVal = (document.getElementById('receberCNPJ')?.value || '').replace(/\D/g, '');
        const cCnpjVal = (c.cnpj_cpf || '').replace(/\D/g, '');
        if (sameName) {
            return !elCnpjVal || !cCnpjVal || elCnpjVal === cCnpjVal;
        }
        return false;
    });

    if (!clienteExato) {
        showToast(`Bloqueado: O cliente "${entidadeNomeForm}" foi alterado ou não bate com o Comercial.`, "error");
        const elWarning = document.getElementById('receberClienteWarning');
        const elEnt = document.getElementById('receberEntidade');
        if (elWarning) {
            elWarning.style.display = 'block';
            elWarning.querySelector('span').innerText = 'Aviso: O cliente informado foi alterado ou não bate exatamente com o cadastro Comercial! O salvamento foi bloqueado.';
        }
        if (elEnt) {
            elEnt.style.borderColor = '#ef4444';
            elEnt.focus();
        }
        return;
    }

    // Atualiza com a Razão Social exata do cadastro comercial
    formData.set('entidade_nome', clienteExato.nome);

    const cnpjCheck = await isCnpjCadastrado(cnpjForm || clienteExato.cnpj_cpf, clienteExato.nome);
    if (!cnpjCheck.valid) {
        showToast(`Bloqueado: CNPJ do Tomador/Cliente não localizado no cadastro Comercial.`, "error");
        return;
    }

    const id = document.getElementById('receberId').value;
    const numNfForm = (formData.get('num_nf') || '').trim();
    const tipoNotaForm = (formData.get('tipo_nota') || '').trim();
    const formaPagamentoForm = (formData.get('forma_pagamento') || '').trim();

    // Validações de Campos Obrigatórios
    if (!tipoNotaForm) {
        showToast('Campos obrigatórios: Selecione o Tipo de Nota.', "error");
        alert('Não é possível salvar: O campo TIPO DE NOTA é obrigatório.');
        return;
    }

    if (!numNfForm) {
        showToast('Campos obrigatórios: Informe o Nº da Nota Fiscal.', "error");
        alert('Não é possível salvar: O campo Nº NOTA FISCAL é obrigatório.');
        return;
    }

    if (!formaPagamentoForm) {
        showToast('Campos obrigatórios: Selecione o Tipo de Pagamento.', "error");
        alert('Não é possível salvar: O campo TIPO DE PAGAMENTO é obrigatório.');
        return;
    }

    // Validação Anti-Duplicidade de Nota Fiscal para o mesmo Cliente/CNPJ
    if (numNfForm) {
        const dupCheck = await isNotaFiscalDuplicada('RECEBER', numNfForm, entidadeNomeForm, cnpjCheck.cnpj, id);
        if (dupCheck.duplicate) {
            showToast(`Bloqueado: A Nota Fiscal Nº ${numNfForm} já foi lançada para este cliente!`, "error");
            alert(`Não é possível salvar: A Nota Fiscal de número "${numNfForm}" já está cadastrada no sistema para o cliente "${dupCheck.cliente || entidadeNomeForm}". Lançamentos duplicados com a mesma Nota Fiscal e mesmo Cliente/CNPJ não são permitidos.`);
            return;
        }
    }
    
    const bruto = parseFloat(formData.get('valor_total')) || 0;
    const inss = parseFloat(formData.get('valor_inss')) || 0;
    const iss = parseFloat(formData.get('valor_iss')) || 0;
    const ir = parseFloat(formData.get('valor_ir')) || 0;
    const totalTributos = inss + iss + ir;

    let catId = document.getElementById('receberCategoriaId')?.value || formData.get('categoria_id') || null;

    // Auto-resolução do ID caso o usuário tenha digitado o código/nome sem clicar no item do autocomplete
    if (!catId) {
        const searchText = (document.getElementById('receberCategoriaSearch')?.value || '').toLowerCase().trim();
        if (searchText) {
            const matched = (state.categorias || []).find(c => {
                const label = `${c.codigo || ''} - ${c.nome || ''}`.toLowerCase().trim();
                return label === searchText || (c.codigo && searchText.startsWith(c.codigo.toLowerCase())) || label.includes(searchText) || (c.nome && c.nome.toLowerCase().includes(searchText));
            });
            if (matched) {
                catId = matched.id;
                if (document.getElementById('receberCategoriaId')) document.getElementById('receberCategoriaId').value = matched.id;
            }
        }
    }

    if (!catId) {
        showToast("O preenchimento do Plano de Contas (Receita) é obrigatório!", "error");
        alert("Não é possível salvar: Por favor, selecione uma Conta de Receita no Plano de Contas.");
        const catInput = document.getElementById('receberCategoriaSearch');
        if (catInput) {
            catInput.focus();
            catInput.style.borderColor = '#ef4444';
        }
        return;
    }

    const record = {
        tipo: 'RECEBER',
        categoria_id: catId,
        data_emissao: formData.get('data_emissao'),
        entidade_nome: formData.get('entidade_nome'),
        num_nf: formData.get('num_nf'),
        data_competencia: formData.get('data_competencia') ? formData.get('data_competencia') + '-01' : null,
        tipo_servico_produto: formData.get('tipo_servico_produto'),
        tipo_nota: formData.get('tipo_nota') || 'NFSE',
        forma_pagamento: formData.get('forma_pagamento') || 'BOLETO',
        valor_total: bruto,
        valor_inss: inss,
        valor_iss: iss,
        valor_ir: ir,
        valor_tributo_total: totalTributos,
        prazo_pagamento: parseInt(formData.get('prazo_pagamento')) || 0,
        previsao_pagamento: formData.get('previsao_pagamento'),
        data_vencimento: formData.get('previsao_pagamento'), // Usando previsão como vencimento real
        descricao: formData.get('descricao'),
        status: 'ABERTO'
    };

    formEl.dataset.isSaving = '1';
    setFormSavingState(['btnSaveReceber', 'btnSaveAndContinueReceber'], true);
    try {
        if (id) {
            const existingItem = state.lancamentos.find(l => l.id === id);
            if (existingItem && existingItem.status) {
                record.status = existingItem.status;
            }
            const { error } = await supabaseClient.from('fin_lancamentos').update(record).eq('id', id);
            if (error) throw error;

            // Atualiza o objeto na memória local imediatamente
            if (existingItem) {
                Object.assign(existingItem, record);
            }

            if (typeof registrarLog === 'function') registrarLog('financeiro', 'ALTERAÇÃO', `DETALHE: Editou recebimento: ${record.descricao} - Cliente/Entidade: ${record.entidade_nome} (Valor: R$ ${record.valor_total})`);
        } else {
            const { data: insertedList, error } = await supabaseClient.from('fin_lancamentos').insert([record]).select();
            if (error) throw error;

            if (insertedList && insertedList.length > 0) {
                state.lancamentos.unshift(insertedList[0]);
            }

            if (typeof registrarLog === 'function') registrarLog('financeiro', 'INCLUSÃO', `DETALHE: Lançou recebimento: ${record.descricao} - Cliente/Entidade: ${record.entidade_nome} (Valor: R$ ${record.valor_total})`);
        }

        const shouldContinue = requestedContinue && !id;
        if (shouldContinue) {
            await loadInitialData();
            renderAll();
            await openReceberModal(null);
            showToast('Recebimento salvo! Pronto para a próxima nota.', 'success');
        } else {
            closeModal('receberModal');
            await loadInitialData();
            renderAll();
            showToast('Recebimento salvo com sucesso!', 'success');
        }
    } catch (err) {
        console.error("Erro ao salvar recebimento:", err);
        showToast('Erro ao salvar: ' + err.message, 'error');
    } finally {
        delete formEl.dataset.isSaving;
        setFormSavingState(['btnSaveReceber', 'btnSaveAndContinueReceber'], false);
    }
}

function generateNF() {
    showToast("Integração com Bsoft em desenvolvimento. Em breve você poderá gerar NFs diretamente por aqui!", "info");
}

async function handleEntrySubmit(e) {
    e.preventDefault();
    const formEl = e.target;
    if (formEl.dataset.isSaving === '1') return;
    const requestedContinue = formEl.dataset.continueAfterSave === '1';
    delete formEl.dataset.continueAfterSave;

    // 1. Limpar bordas vermelhas anteriores do modal
    const clearFieldErrors = () => {
        const modal = document.getElementById('entryModal');
        if (!modal) return;
        modal.querySelectorAll('.financeiro-input, select, input').forEach(el => {
            el.style.borderColor = '';
        });
    };
    clearFieldErrors();

    const missingFields = [];
    let firstErrorEl = null;

    const markError = (el, name) => {
        if (!el) return;
        el.style.borderColor = '#ef4444';
        el.style.boxShadow = '0 0 0 2px rgba(239, 68, 68, 0.2)';
        missingFields.push(name);
        if (!firstErrorEl) firstErrorEl = el;
    };

    // Tipo do lançamento (PAGAR ou RECEBER)
    const tipo = document.getElementById('entryTipo')?.value || 'PAGAR';

    // Campos Principais do Cabeçalho
    const elEmissao = document.getElementById('entryEmissao');
    const elNumNF = document.getElementById('entryNumNF');
    const elEntidadeSearch = document.getElementById('entryEntidadeSearch');
    const elEntidadeHidden = document.getElementById('entryEntidade');
    const elCatSearch = document.getElementById('entryCategoriaSearch');
    const elCatHidden = document.getElementById('entryCategoriaId');

    // Auto-resolução da Categoria caso digitada sem clicar
    let catId = elCatHidden?.value || null;
    if (!catId && elCatSearch && elCatSearch.value.trim()) {
        const searchText = elCatSearch.value.toLowerCase().trim();
        const matched = (state.categorias || []).find(c => {
            const label = `${c.codigo || ''} - ${c.nome || ''}`.toLowerCase().trim();
            return label === searchText || (c.codigo && searchText.startsWith(c.codigo.toLowerCase())) || label.includes(searchText) || (c.nome && c.nome.toLowerCase().includes(searchText));
        });
        if (matched) {
            catId = matched.id;
            elCatHidden.value = matched.id;
        }
    }

    // Auto-resolução da Entidade caso digitada sem clicar
    let entidadeNome = (elEntidadeHidden?.value || elEntidadeSearch?.value || '').trim();
    if (elEntidadeHidden && !elEntidadeHidden.value && elEntidadeSearch && elEntidadeSearch.value.trim()) {
        elEntidadeHidden.value = elEntidadeSearch.value.trim();
        entidadeNome = elEntidadeSearch.value.trim();
    }

    if (!elEmissao || !elEmissao.value) markError(elEmissao, 'Data de Emissão');
    if (!elNumNF || !elNumNF.value.trim()) markError(elNumNF, 'Número da Nota / Documento');
    if (!entidadeNome) {
        markError(elEntidadeSearch, 'Favorecido');
    } else if (tipo === 'PAGAR') {
        const isCadastrado = typeof validateFavorecidoRealtime === 'function' ? validateFavorecidoRealtime(true) : true;
        if (!isCadastrado) {
            markError(elEntidadeSearch, 'Favorecido (Não cadastrado)');
            showToast(`Fornecedor "${entidadeNome}" não está cadastrado! Selecione um fornecedor cadastrado ou realize o cadastro antes de lançar a nota.`, 'error');
            alert(`Fornecedor Não Cadastrado!\n\nO favorecido "${entidadeNome}" não foi encontrado na base de fornecedores cadastrados.\n\nPara garantir a integridade e evitar inconsistências, não é permitido lançar notas sem o fornecedor estar cadastrado.\n\nPor favor, cadastre o fornecedor na aba "CADASTRO" antes de continuar.`);
            if (elEntidadeSearch) {
                elEntidadeSearch.scrollIntoView({ behavior: 'smooth', block: 'center' });
                elEntidadeSearch.focus();
            }
            return;
        }
    }
    if (!catId) markError(elCatSearch, 'Tipo Despesa (Plano de Contas)');

    // Validação de Itens / Detalhamento
    const itemRows = document.querySelectorAll('#itemsContainer .item-row-v2');
    if (!itemRows || itemRows.length === 0) {
        missingFields.push('Pelo menos 1 Item Detalhado');
        const btnAddItem = document.querySelector('.btn-add-item');
        if (btnAddItem && !firstErrorEl) firstErrorEl = btnAddItem;
    } else {
        itemRows.forEach((row, idx) => {
            const descEl = row.querySelector('.item-desc');
            const qtdEl = row.querySelector('.item-qtd');
            const unitEl = row.querySelector('.item-unit');

            const descVal = (descEl?.value || '').trim();
            const qtdVal = parseFloat(qtdEl?.value) || 0;
            const unitVal = parseFloat(unitEl?.value) || 0;

            if (!descVal) markError(descEl, `Item #${idx + 1}: Descrição`);
            if (qtdVal <= 0) markError(qtdEl, `Item #${idx + 1}: Quantidade`);
            if (unitVal <= 0) markError(unitEl, `Item #${idx + 1}: Valor Unitário`);
        });
    }

    // Informações de Pagamento
    const elQtdParcelas = document.getElementById('qtdParcelas');
    const elForma = document.getElementById('entryForma');
    const elVencimento = document.getElementById('entryVencimento');

    const qtdParcVal = parseInt(elQtdParcelas?.value) || 0;
    if (!elQtdParcelas || qtdParcVal < 1) markError(elQtdParcelas, 'Parcelas');
    if (!elForma || !elForma.value) markError(elForma, 'Forma de Pagamento');
    if (!elVencimento || !elVencimento.value) markError(elVencimento, 'Data de Vencimento');

    const formaPgtoVal = elForma?.value;
    const isChequeForma = formaPgtoVal === 'CHEQUE';
    if (isChequeForma && qtdParcVal <= 1) {
        const elContaBancaria = document.getElementById('entryContaBancaria');
        const elNumCheque = document.getElementById('entryNumCheque');
        if (!elContaBancaria || !elContaBancaria.value) markError(elContaBancaria, 'Conta Bancária (Emissão do Cheque)');
        if (!elNumCheque || !elNumCheque.value.trim()) markError(elNumCheque, 'Número do Cheque');
    }

    // Validação das Parcelas Individuais (quando parcelado)
    if (qtdParcVal > 1) {
        const parcRows = document.querySelectorAll('#installmentsContainer .installment-row');
        parcRows.forEach((row, idx) => {
            const parcDateEl = row.querySelector('.parc-date');
            const parcValEl = row.querySelector('.parc-val');
            if (!parcDateEl || !parcDateEl.value) markError(parcDateEl, `Parcela #${idx + 1}: Vencimento`);
            if (!parcValEl || parseFloat(parcValEl.value) <= 0) markError(parcValEl, `Parcela #${idx + 1}: Valor`);

            if (isChequeForma) {
                const parcContaEl = row.querySelector('.parc-conta');
                const parcChequeEl = row.querySelector('.parc-cheque');
                if (!parcContaEl || !parcContaEl.value) markError(parcContaEl, `Parcela #${idx + 1}: Conta Bancária do Cheque`);
                if (!parcChequeEl || !parcChequeEl.value.trim()) markError(parcChequeEl, `Parcela #${idx + 1}: Número do Cheque`);
            }
        });
    }

    // Se houver qualquer campo faltante, interrompe o salvamento e informa o usuário
    if (missingFields.length > 0) {
        const errorMsg = `Preenchimento obrigatório:\n• ` + missingFields.join('\n• ');
        showToast('Campos obrigatórios não preenchidos. Verifique os campos destacados em vermelho.', 'error');
        alert(`Não foi possível salvar o lançamento.\n\nPor favor, preencha todos os campos obrigatórios destacados em vermelho:\n\n${errorMsg}`);
        if (firstErrorEl) {
            firstErrorEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
            if (typeof firstErrorEl.focus === 'function') firstErrorEl.focus();
        }
        return;
    }

    const finalTotal = calculateFinTotal(false);
    if (finalTotal <= 0) {
        showToast('O valor total do lançamento deve ser maior que zero.', 'error');
        return alert('O valor total deve ser maior que zero.');
    }

    // Validação de segurança: O valor total da nota não pode ser inferior ao valor das parcelas já pagas
    const paidRowsCheck = document.querySelectorAll('#installmentsContainer .installment-row[data-paid="true"]');
    if (paidRowsCheck.length > 0) {
        let totalPagoCentavos = 0;
        paidRowsCheck.forEach(r => {
            const v = parseFinNumber(r.querySelector('.parc-val')?.value);
            totalPagoCentavos += Math.round(v * 100);
        });
        const finalTotalCentavos = Math.round(finalTotal * 100);
        if (finalTotalCentavos < totalPagoCentavos) {
            const totalPagoStr = (totalPagoCentavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
            const totalNotaStr = finalTotal.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
            showToast(`O valor total da nota (${totalNotaStr}) não pode ser inferior às parcelas já pagas (${totalPagoStr})!`, 'error');
            alert(`Atenção: O valor total da nota (${totalNotaStr}) não pode ser menor do que o montante já pago das parcelas quitadas (${totalPagoStr}).\n\nPor favor, revise os itens e deduções da nota.`);
            return;
        }
    }

    // Validação estrita da soma das parcelas vs Total do lançamento
    if (qtdParcVal > 1) {
        const bateu = updateInstallmentsSummary();
        if (!bateu) {
            const totalDisplay = document.getElementById('installmentsTotalDisplay')?.innerText || 'R$ 0,00';
            const totalNotaStr = finalTotal.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
            showToast(`A soma das parcelas (${totalDisplay}) não bate com o valor total da nota (${totalNotaStr})!`, 'error');
            const rebalance = confirm(`A soma das parcelas (${totalDisplay}) é diferente do valor total da nota (${totalNotaStr}).\n\nDeseja que o sistema reequilibre automaticamente as parcelas agora para bater com o valor da nota?`);
            if (rebalance) {
                rebalanceInstallments();
            } else {
                const wrapper = document.getElementById('installmentsWrapper');
                if (wrapper) wrapper.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
            return;
        }
    }

    const formData = new FormData(e.target);
    const id = document.getElementById('entryId').value;
    const numNFVal = (formData.get('num_nf') || '').trim();

    // Validação de Duplicidade de Nota Fiscal / Documento para o mesmo Favorecido/Fornecedor
    if (tipo === 'PAGAR' && typeof checkPagarDuplicateRealtime === 'function') {
        const dup = await checkPagarDuplicateRealtime();
        if (dup) {
            showToast(`A nota fiscal "${numNFVal}" já está lançada para "${entidadeNome}". Lançamento bloqueado!`, 'error');
            alert(`Nota Fiscal Duplicada!\n\nO número de nota fiscal "${numNFVal}" já foi lançado para o fornecedor "${entidadeNome}".\n\nCódigo do lançamento: ${dup.codigo_sequencial || dup.id}\nValor: ${formatCurrency(dup.valor_total)}\nVencimento: ${formatDate(dup.data_vencimento || dup.data_emissao)}\n\nPara evitar duplicidade de despesas e pagamentos, não é permitido lançar a mesma nota fiscal.`);
            markError(elNumNF, 'Número Nota / Documento (Já existe para este fornecedor)');
            if (elNumNF) {
                elNumNF.scrollIntoView({ behavior: 'smooth', block: 'center' });
                elNumNF.focus();
            }
            return;
        }
    }

    const qtdParcelas = parseInt(document.getElementById('qtdParcelas').value) || 1;
    const isParcelado = qtdParcelas > 1;

    const firstItemDesc = document.querySelector('.item-desc')?.value || 'Lançamento sem itens';
    const firstParcConta = document.querySelector('#installmentsContainer .installment-row .parc-conta')?.value || null;
    const firstParcCheque = document.querySelector('#installmentsContainer .installment-row .parc-cheque')?.value || null;

    const mainContaBancaria = isChequeForma 
        ? (qtdParcelas > 1 ? firstParcConta : (formData.get('conta_bancaria_id') || null)) 
        : null;
    const mainNumCheque = isChequeForma 
        ? (qtdParcelas > 1 ? firstParcCheque : (formData.get('numero_cheque') || null)) 
        : null;

    const loggedUser = window.currentUser?.user_metadata?.nome_completo || window.currentUser?.email || localStorage.getItem('user_email') || 'Operador';

    const mainRecord = {
        data_emissao: formData.get('data_emissao'),
        num_nf: formData.get('num_nf'),
        entidade_nome: entidadeNome,
        categoria_id: catId,
        forma_pagamento: formaPgtoVal,
        data_vencimento: formData.get('data_vencimento'),
        conta_bancaria_id: mainContaBancaria,
        numero_cheque: mainNumCheque,
        observacoes: formData.get('observacoes') || '',
        valor_total: finalTotal,
        descricao: firstItemDesc,
        tipo: tipo,
        is_parcelado: isParcelado,
        qtd_parcelas: qtdParcelas,
        status: 'ABERTO',
        created_by: loggedUser
    };

    formEl.dataset.isSaving = '1';
    setFormSavingState(['btnSaveEntry', 'btnSaveAndContinueEntry'], true);
    try {
        let lancamentoId = id;
        let allLancamentoIds = [];

        if (id) {
            // Edição de registro existente
            if (isParcelado) {
                // Edição de lançamento parcelado
                const installmentRows = document.querySelectorAll('#installmentsContainer .installment-row');
                const totalParcs = installmentRows.length || qtdParcelas;

                // Buscar dados atuais do pai e irmãs para preservar status e pagamentos
                const [currentParentRes, sistersRes] = await Promise.all([
                    supabaseClient.from('fin_lancamentos').select('id, status, valor_pago, data_pagamento, conta_bancaria_id, codigo_sequencial, descricao, valor_total, data_vencimento').eq('id', id).maybeSingle(),
                    supabaseClient.from('fin_lancamentos').select('id, status, valor_pago, data_pagamento, conta_bancaria_id, codigo_sequencial, descricao, valor_total, data_vencimento').eq('pai_id', id).order('created_at', { ascending: true })
                ]);
                const currentParent = currentParentRes.data;
                const sisters = sistersRes.data || [];

                // Mapear irmãs existentes pelo número de parcela contido na descrição (Parc X/Y)
                const sisterByParcNum = {};
                sisters.forEach(s => {
                    const match = (s.descricao || '').match(/Parc\s+(\d+)\s*\/\s*(\d+)/i);
                    if (match) {
                        sisterByParcNum[parseInt(match[1])] = s;
                    }
                });

                const nowStr = new Date().toLocaleString('pt-BR');
                const userStr = window.currentUser?.email || localStorage.getItem('user_email') || 'Operador';
                const obsParcelasModificadas = [];
                const logsParaInserir = [];

                // 1ª parcela (Pai)
                const row1 = installmentRows[0];
                const row1IsPaidAttr = row1 ? (row1.getAttribute('data-paid') === 'true') : false;
                const curParentPago = parseFloat(currentParent?.valor_pago || 0);
                const parc1ValInput = row1 ? (parseFinNumber(row1.querySelector('.parc-val')?.value) || (finalTotal / totalParcs)) : finalTotal;

                const parentIsPaid = row1IsPaidAttr ||
                    currentParent?.status === 'PAGO' ||
                    currentParent?.status === 'CONCLUIDO' ||
                    (curParentPago > 0 && Math.abs(curParentPago - parc1ValInput) < 0.05) ||
                    (curParentPago >= parc1ValInput && curParentPago > 0);

                const parc1Venc = (parentIsPaid && currentParent?.data_vencimento)
                    ? currentParent.data_vencimento
                    : (row1 ? row1.querySelector('.parc-date').value : formData.get('data_vencimento'));

                const parc1Val = (parentIsPaid && currentParent?.valor_total)
                    ? parseFloat(currentParent.valor_total)
                    : parc1ValInput;

                const parc1Conta = isChequeForma && row1 ? (row1.querySelector('.parc-conta')?.value || null) : null;
                const parc1Cheque = isChequeForma && row1 ? (row1.querySelector('.parc-cheque')?.value || null) : null;

                // Auditoria da Parcela 1 (Pai)
                const oldP1Val = parseFloat(currentParent?.valor_total || 0);
                const oldP1Venc = currentParent?.data_vencimento || '';
                const p1ValDiff = Math.abs(oldP1Val - parc1Val) > 0.01;
                const p1VencDiff = oldP1Venc && oldP1Venc !== parc1Venc;
                if ((p1ValDiff || p1VencDiff) && !parentIsPaid && currentParent) {
                    const p1Msg = `Parcela #1 (${currentParent?.codigo_sequencial || 'Pai'}) reajustada: Valor de ${formatCurrency(oldP1Val)} para ${formatCurrency(parc1Val)}${p1VencDiff ? ` | Vencimento de ${formatDate(oldP1Venc)} para ${formatDate(parc1Venc)}` : ''}`;
                    obsParcelasModificadas.push(p1Msg);
                    logsParaInserir.push({
                        usuario_email: userStr,
                        acao: 'ALTERAÇÃO',
                        modulo: 'financeiro',
                        descricao: `[${currentParent?.codigo_sequencial || 'NF ' + numNFVal}] ${p1Msg}`,
                        data_hora: new Date().toISOString()
                    });
                }

                // Processar irmãs e capturar alterações individuais de cada parcela
                const sisterUpdates = [];
                for (let idx = 1; idx < installmentRows.length; idx++) {
                    const row = installmentRows[idx];
                    const parcNum = idx + 1;
                    const rowIsPaidAttr = row.getAttribute('data-paid') === 'true';
                    const sisterIndex = idx - 1;
                    const existingSister = sisterByParcNum[parcNum] || (sisterIndex < sisters.length ? sisters[sisterIndex] : null);

                    const pValInput = parseFinNumber(row.querySelector('.parc-val')?.value) || (finalTotal / totalParcs);
                    const curSisterPago = parseFloat(existingSister?.valor_pago || 0);

                    const sisterIsPaid = rowIsPaidAttr || (existingSister && (
                        existingSister.status === 'PAGO' ||
                        existingSister.status === 'CONCLUIDO' ||
                        (curSisterPago > 0 && Math.abs(curSisterPago - pValInput) < 0.05) ||
                        (curSisterPago >= pValInput && curSisterPago > 0)
                    ));

                    const pVenc = (sisterIsPaid && existingSister?.data_vencimento)
                        ? existingSister.data_vencimento
                        : row.querySelector('.parc-date').value;

                    const pVal = (sisterIsPaid && existingSister?.valor_total)
                        ? parseFloat(existingSister.valor_total)
                        : pValInput;

                    const pConta = isChequeForma ? (row.querySelector('.parc-conta')?.value || null) : null;
                    const pCheque = isChequeForma ? (row.querySelector('.parc-cheque')?.value || null) : null;

                    // Auditoria individual da parcela
                    let sisterObsLine = '';
                    if (existingSister && !sisterIsPaid) {
                        const oldSisVal = parseFloat(existingSister.valor_total || 0);
                        const oldSisVenc = existingSister.data_vencimento || '';
                        const sisValDiff = Math.abs(oldSisVal - pVal) > 0.01;
                        const sisVencDiff = oldSisVenc && oldSisVenc !== pVenc;
                        if (sisValDiff || sisVencDiff) {
                            sisterObsLine = `Parcela #${parcNum} (${existingSister.codigo_sequencial || 'Parc ' + parcNum}) reajustada: Valor de ${formatCurrency(oldSisVal)} para ${formatCurrency(pVal)}${sisVencDiff ? ` | Vencimento de ${formatDate(oldSisVenc)} para ${formatDate(pVenc)}` : ''}`;
                            obsParcelasModificadas.push(sisterObsLine);
                            logsParaInserir.push({
                                usuario_email: userStr,
                                acao: 'ALTERAÇÃO',
                                modulo: 'financeiro',
                                descricao: `[${existingSister.codigo_sequencial || currentParent?.codigo_sequencial || 'NF ' + numNFVal}] ${sisterObsLine}`,
                                data_hora: new Date().toISOString()
                            });
                        }
                    }

                    const curSisObs = existingSister?.observacoes || (formData.get('observacoes') || '');
                    const newSisObs = sisterObsLine 
                        ? (curSisObs ? `${curSisObs}\n[AJUSTE DE PARCELA (${nowStr}) por ${userStr}]: ${sisterObsLine}` : `[AJUSTE DE PARCELA (${nowStr}) por ${userStr}]: ${sisterObsLine}`)
                        : curSisObs;

                    const sisterData = {
                        ...mainRecord,
                        descricao: `${firstItemDesc} (Parc ${parcNum}/${totalParcs})`,
                        data_vencimento: pVenc,
                        valor_total: pVal,
                        conta_bancaria_id: sisterIsPaid ? (existingSister?.conta_bancaria_id || pConta) : pConta,
                        numero_cheque: pCheque,
                        is_parcelado: true,
                        qtd_parcelas: totalParcs,
                        pai_id: id,
                        status: sisterIsPaid ? 'PAGO' : 'ABERTO',
                        valor_pago: sisterIsPaid ? (existingSister?.valor_pago || pVal) : 0,
                        data_pagamento: sisterIsPaid ? (existingSister?.data_pagamento || new Date().toISOString().split('T')[0]) : null,
                        observacoes: newSisObs
                    };

                    sisterUpdates.push({ existingSister, sisterData });
                }

                // Montar observações do Pai incluindo alterações de parcelas
                let obsEditLine = `[ALTERAÇÃO DE NOTA (${nowStr}) por ${userStr}]: Alterou dados da nota (${mainRecord.descricao}, Favorecido: ${mainRecord.entidade_nome}, Valor Total: ${formatCurrency(finalTotal)}).`;
                if (obsParcelasModificadas.length > 0) {
                    obsEditLine += `\n[AJUSTE DE PARCELAS (${nowStr}) por ${userStr}]:\n• ` + obsParcelasModificadas.join('\n• ');
                }

                const parentUpdate = {
                    ...mainRecord,
                    descricao: `${firstItemDesc} (Parc 1/${totalParcs})`,
                    data_vencimento: parc1Venc,
                    valor_total: parc1Val,
                    conta_bancaria_id: parentIsPaid ? (currentParent?.conta_bancaria_id || parc1Conta) : parc1Conta,
                    numero_cheque: parc1Cheque,
                    is_parcelado: true,
                    qtd_parcelas: totalParcs,
                    pai_id: null,
                    status: parentIsPaid ? 'PAGO' : 'ABERTO',
                    valor_pago: parentIsPaid ? (currentParent?.valor_pago || parc1Val) : 0,
                    data_pagamento: parentIsPaid ? (currentParent?.data_pagamento || new Date().toISOString().split('T')[0]) : null
                };

                const curParentObs = currentParent?.observacoes || (state.lancamentos.find(x => x.id === id)?.observacoes) || '';
                parentUpdate.observacoes = curParentObs ? `${curParentObs}\n${obsEditLine}` : obsEditLine;

                const { error: upErr } = await supabaseClient.from('fin_lancamentos').update(parentUpdate).eq('id', id);
                if (upErr) throw upErr;
                allLancamentoIds.push(id);

                // Executar gravação das irmãs
                for (const su of sisterUpdates) {
                    if (su.existingSister) {
                        const sisterId = su.existingSister.id;
                        await supabaseClient.from('fin_lancamentos').update(su.sisterData).eq('id', sisterId);
                        allLancamentoIds.push(sisterId);
                    } else {
                        const { data: insertedSister, error: inSisterErr } = await supabaseClient
                            .from('fin_lancamentos')
                            .insert([su.sisterData])
                            .select()
                            .single();
                        if (inSisterErr) throw inSisterErr;
                        if (insertedSister) allLancamentoIds.push(insertedSister.id);
                    }
                }

                // Inserir logs de auditoria em logs_atividade para histórico completo
                if (logsParaInserir.length > 0) {
                    try {
                        await supabaseClient.from('logs_atividade').insert(logsParaInserir);
                    } catch (eLogs) {
                        console.warn('Aviso ao gravar logs de parcelas:', eLogs);
                    }
                }

                // Se diminuiu parcelas, remove as excedentes (NUNCA DELETA SE ESTIVER PAGA)
                const neededSistersCount = totalParcs - 1;
                if (sisters.length > neededSistersCount) {
                    const sistersToDelete = sisters.filter(s => {
                        const match = (s.descricao || '').match(/Parc\s+(\d+)\s*\/\s*(\d+)/i);
                        const pNum = match ? parseInt(match[1]) : null;
                        const isExceeding = pNum ? (pNum > totalParcs) : false;
                        const isPaid = s.status === 'PAGO' || s.status === 'CONCLUIDO' || parseFloat(s.valor_pago || 0) > 0;
                        return isExceeding && !isPaid;
                    }).map(s => s.id);
                    if (sistersToDelete.length > 0) {
                        await supabaseClient.from('fin_lancamentos').delete().in('id', sistersToDelete);
                    }
                }
            } else {
                // Edição de registro não parcelado - Preservar status de pagamento
                const { data: currentRec } = await supabaseClient.from('fin_lancamentos').select('codigo_sequencial, observacoes, status, valor_pago, data_pagamento, conta_bancaria_id, valor_total').eq('id', id).maybeSingle();
                const curPago = parseFloat(currentRec?.valor_pago || 0);
                const isPaidRec = currentRec && (
                    currentRec.status === 'PAGO' ||
                    currentRec.status === 'CONCLUIDO' ||
                    (curPago > 0 && Math.abs(curPago - finalTotal) < 0.05) ||
                    (curPago >= finalTotal && curPago > 0)
                );

                const nowStr = new Date().toLocaleString('pt-BR');
                const userStr = window.currentUser?.email || localStorage.getItem('user_email') || 'Operador';
                const obsEditLine = `[ALTERAÇÃO DE NOTA (${nowStr}) por ${userStr}]: Alterou dados da nota (${mainRecord.descricao}, Favorecido: ${mainRecord.entidade_nome}, Valor Total: ${formatCurrency(finalTotal)}).`;
                const curRecObs = currentRec?.observacoes || (state.lancamentos.find(x => x.id === id)?.observacoes) || '';
                
                const singleUpdate = {
                    ...mainRecord,
                    observacoes: curRecObs ? `${curRecObs}\n${obsEditLine}` : obsEditLine,
                    status: isPaidRec ? 'PAGO' : 'ABERTO',
                    valor_pago: isPaidRec ? (currentRec.valor_pago || finalTotal) : 0,
                    data_pagamento: isPaidRec ? (currentRec.data_pagamento || new Date().toISOString().split('T')[0]) : null,
                    conta_bancaria_id: isPaidRec ? (currentRec.conta_bancaria_id || mainRecord.conta_bancaria_id) : mainRecord.conta_bancaria_id
                };
                const { error: upErr } = await supabaseClient.from('fin_lancamentos').update(singleUpdate).eq('id', id);
                if (upErr) throw upErr;
                allLancamentoIds.push(id);
            }

            if (typeof registrarLog === 'function') {
                const itemDb = state.lancamentos.find(x => x.id === id);
                const codSeq = itemDb?.codigo_sequencial || (mainRecord.num_nf ? `NF ${mainRecord.num_nf}` : '');
                const codLabel = codSeq ? `[${codSeq}] ` : (id ? `[Ref: ${id.substring(0,8)}] ` : '');
                registrarLog('financeiro', 'ALTERAÇÃO', `DETALHE: ${codLabel}Editou nota/lançamento (${mainRecord.tipo}): ${mainRecord.descricao} - Favorecido: ${mainRecord.entidade_nome} (Valor Total: R$ ${finalTotal}) (RefID: ${id})`);
            }

            // Deletar itens antigos de todos os lançamentos do grupo
            if (allLancamentoIds.length > 0) {
                await supabaseClient.from('fin_lancamento_itens').delete().in('lancamento_id', allLancamentoIds);
            }
            await supabaseClient.from('fin_lancamento_adicionais').delete().eq('lancamento_id', id);
            await supabaseClient.from('fin_lancamento_descontos').delete().eq('lancamento_id', id);
            await supabaseClient.from('fin_lancamento_parcelas').delete().eq('lancamento_id', id);
        } else if (isParcelado) {
            // Novo lançamento parcelado: cria 1 registro pai para a 1ª parcela e filhas com pai_id
            const installmentRows = document.querySelectorAll('#installmentsContainer .installment-row');
            const totalParcs = installmentRows.length || qtdParcelas;

            // 1ª parcela (Pai)
            const row1 = installmentRows[0];
            const parc1Venc = row1 ? row1.querySelector('.parc-date').value : formData.get('data_vencimento');
            const parc1Val = row1 ? (parseFinNumber(row1.querySelector('.parc-val')?.value) || (finalTotal / totalParcs)) : finalTotal;
            const parc1Conta = isChequeForma && row1 ? (row1.querySelector('.parc-conta')?.value || null) : null;
            const parc1Cheque = isChequeForma && row1 ? (row1.querySelector('.parc-cheque')?.value || null) : null;

            const parentRecord = {
                ...mainRecord,
                descricao: `${firstItemDesc} (Parc 1/${totalParcs})`,
                data_vencimento: parc1Venc,
                valor_total: parc1Val,
                conta_bancaria_id: parc1Conta,
                numero_cheque: parc1Cheque,
                is_parcelado: true,
                qtd_parcelas: totalParcs,
                pai_id: null,
                status: 'ABERTO'
            };

            const { data: parentInserted, error: pErr } = await supabaseClient
                .from('fin_lancamentos')
                .insert([parentRecord])
                .select()
                .single();

            if (pErr) throw pErr;
            lancamentoId = parentInserted.id;
            allLancamentoIds.push(parentInserted.id);

            // Parcelas 2..N (Filhas vinculadas via pai_id)
            const sisterRecords = [];
            for (let idx = 1; idx < installmentRows.length; idx++) {
                const row = installmentRows[idx];
                const parcNum = idx + 1;
                const pVenc = row.querySelector('.parc-date').value;
                const pVal = parseFinNumber(row.querySelector('.parc-val')?.value) || (finalTotal / totalParcs);
                const pConta = isChequeForma ? (row.querySelector('.parc-conta')?.value || null) : null;
                const pCheque = isChequeForma ? (row.querySelector('.parc-cheque')?.value || null) : null;

                sisterRecords.push({
                    ...mainRecord,
                    descricao: `${firstItemDesc} (Parc ${parcNum}/${totalParcs})`,
                    data_vencimento: pVenc,
                    valor_total: pVal,
                    conta_bancaria_id: pConta,
                    numero_cheque: pCheque,
                    is_parcelado: true,
                    qtd_parcelas: totalParcs,
                    pai_id: lancamentoId,
                    status: 'ABERTO'
                });
            }

            if (sisterRecords.length > 0) {
                const { data: insertedSisters, error: sErr } = await supabaseClient
                    .from('fin_lancamentos')
                    .insert(sisterRecords)
                    .select();
                if (sErr) throw sErr;
                if (insertedSisters) {
                    insertedSisters.forEach(s => allLancamentoIds.push(s.id));
                }
            }

            if (typeof registrarLog === 'function') {
                const codLabel = parentInserted.codigo_sequencial ? `[${parentInserted.codigo_sequencial}] ` : '';
                const nfTag = mainRecord.num_nf ? `[NF: ${mainRecord.num_nf}] ` : '';
                registrarLog('financeiro', 'INCLUSÃO', `DETALHE: ${codLabel}${nfTag}(RefID: ${parentInserted.id}) Lançou ${allLancamentoIds.length} parcelas vinculadas para (${mainRecord.tipo.toLowerCase()}): ${firstItemDesc} - Entidade: ${mainRecord.entidade_nome} (Valor Total: R$ ${finalTotal})`);
            }
        } else {
            // Novo lançamento único (não parcelado)
            const { data: inserted, error: inErr } = await supabaseClient.from('fin_lancamentos').insert([mainRecord]).select().single();
            if (inErr) throw inErr;
            lancamentoId = inserted.id;
            allLancamentoIds.push(inserted.id);
            if (typeof registrarLog === 'function') {
                const codLabel = inserted.codigo_sequencial ? `[${inserted.codigo_sequencial}] ` : '';
                const nfTag = mainRecord.num_nf ? `[NF: ${mainRecord.num_nf}] ` : '';
                registrarLog('financeiro', 'INCLUSÃO', `DETALHE: ${codLabel}${nfTag}(RefID: ${inserted.id}) Lançou ${mainRecord.tipo.toLowerCase()}: ${mainRecord.descricao} - Fornecedor/Entidade: ${mainRecord.entidade_nome} (Valor: R$ ${mainRecord.valor_total})`);
            }
        }

        // 3. Salvar Itens (Peças/Serviços) - Replicados para todas as parcelas da nota
        const rawItens = [];
        document.querySelectorAll('#itemsContainer .item-row-v2').forEach(row => {
            const desc = row.querySelector('.item-desc').value.trim();
            const qtd = parseFloat(row.querySelector('.item-qtd').value) || 0;
            const unit = parseFloat(row.querySelector('.item-unit').value) || 0;
            const ccEl = row.querySelector('.item-cc');
            const veicId = row.querySelector('.item-veiculo-id')?.value || null;
            
            if (desc || unit > 0) {
                rawItens.push({
                    descricao: desc,
                    tipo: row.querySelector('.item-tipo')?.value || 'SERVICO',
                    quantidade: qtd || 1,
                    valor_unitario: unit,
                    centro_custo_id: ccEl ? (ccEl.value || null) : null,
                    veiculo_id: veicId
                });
            }
        });

        console.log("Tentando salvar itens detalhados para os IDs:", allLancamentoIds, rawItens);
        if (rawItens.length > 0) {
            const itensToInsert = [];
            allLancamentoIds.forEach(targetLancId => {
                rawItens.forEach(itemTemplate => {
                    itensToInsert.push({
                        ...itemTemplate,
                        lancamento_id: targetLancId
                    });
                });
            });

            let { error: itemErr } = await supabaseClient
                .from('fin_lancamento_itens')
                .insert(itensToInsert);

            if (itemErr && (itemErr.message?.includes('veiculo_id') || itemErr.code === 'PGRST204')) {
                console.warn("Coluna veiculo_id ausente em fin_lancamento_itens. Salvando itens sem a coluna...", itemErr);
                const itensFallback = itensToInsert.map(({ veiculo_id, ...resto }) => resto);
                const fallbackRes = await supabaseClient
                    .from('fin_lancamento_itens')
                    .insert(itensFallback);
                if (fallbackRes.error) {
                    console.error("Erro no fallback de itens:", fallbackRes.error);
                    throw fallbackRes.error;
                }
                itemErr = null;
                if (typeof showToast === 'function') {
                    showToast("Lançamento salvo! Para gravar a placa, execute o SQL veiculo_id no Supabase.", "warning");
                }
            }

            if (itemErr) {
                console.error("Erro crítico ao salvar itens:", itemErr);
                throw new Error("Falha ao salvar itens detalhados: " + (itemErr.message || ''));
            }
        }

        // 4. Salvar Custos Adicionais
        const adds = [];
        document.querySelectorAll('#additionalContainer .item-row-v2').forEach(row => {
            const addDesc = row.querySelector('.add-desc').value.trim();
            const addVal = parseFloat(row.querySelector('.add-val').value) || 0;
            if (addDesc || addVal > 0) {
                adds.push({
                    lancamento_id: lancamentoId,
                    descricao: addDesc,
                    valor: addVal
                });
            }
        });

        if (adds.length > 0) {
            const { error: addErr } = await supabaseClient
                .from('fin_lancamento_adicionais')
                .insert(adds);
            if (addErr) console.error("Erro Adicionais:", addErr);
        }

        // 5. Salvar Descontos / Deduções
        const discounts = [];
        document.querySelectorAll('#discountContainer .item-row-v2').forEach(row => {
            const discDesc = row.querySelector('.discount-desc').value.trim();
            const discVal = parseFloat(row.querySelector('.discount-val').value) || 0;
            if (discDesc || discVal > 0) {
                discounts.push({
                    lancamento_id: lancamentoId,
                    descricao: discDesc,
                    valor: discVal
                });
            }
        });

        if (discounts.length > 0) {
            const { error: discErr } = await supabaseClient
                .from('fin_lancamento_descontos')
                .insert(discounts);
            if (discErr) console.error("Erro Descontos:", discErr);
        }

        // Salvar Parcelas se houver
        if (isParcelado) {
            const parcelas = [];
            document.querySelectorAll('#installmentsContainer .installment-row').forEach((row, idx) => {
                const isRowPaid = row.getAttribute('data-paid') === 'true';
                const pConta = isChequeForma ? (row.querySelector('.parc-conta')?.value || null) : null;
                const pCheque = isChequeForma ? (row.querySelector('.parc-cheque')?.value || null) : null;
                parcelas.push({
                    lancamento_id: lancamentoId,
                    numero_parcela: idx + 1,
                    data_vencimento: row.querySelector('.parc-date').value,
                    valor: parseFinNumber(row.querySelector('.parc-val')?.value) || 0,
                    numero_cheque: pCheque || null,
                    conta_bancaria_id: pConta || null,
                    status: isRowPaid ? 'PAGO' : 'ABERTO'
                });
            });
            if (parcelas.length > 0) await supabaseClient.from('fin_lancamento_parcelas').insert(parcelas);
        }

        const shouldContinue = requestedContinue && !id;
        if (shouldContinue) {
            await loadInitialData();
            renderAll();
            await openEntryModal(tipo, null);
            showToast('Lançamento salvo! Pronto para a próxima nota.', 'success');
        } else {
            closeModal('entryModal');
            await loadInitialData();
            renderAll();
            showToast('Lançamento salvo com sucesso!', 'success');
        }
    } catch (err) {
        showToast('Erro ao salvar: ' + err.message, 'error');
    } finally {
        delete formEl.dataset.isSaving;
        setFormSavingState(['btnSaveEntry', 'btnSaveAndContinueEntry'], false);
    }
}

// --- Payment (Baixa) ---
let currentModalParcelas = [];
let currentPayExpectedValue = 0;

window.selectPaymentDivergenceType = function(type) {
    const valorInput = parseFloat(document.getElementById('payValor')?.value) || 0;
    const rawDiff = Math.round((valorInput - currentPayExpectedValue) * 100) / 100;
    const absDiff = Math.abs(rawDiff);

    // Mapeamento semântico dinâmico baseado na direção da diferença:
    // Se valor pago for MENOR: 'JUROS' mapeia para 'DESCONTO' (Botão 1) e 'OUTROS' mapeia para 'PARCIAL' (Botão 2)
    // Se valor pago for MAIOR: 'DESCONTO' mapeia para 'JUROS' (Botão 1) e 'PARCIAL' mapeia para 'OUTROS' (Botão 2)
    let effectiveType = type;
    if (rawDiff < -0.05) {
        if (type === 'JUROS') effectiveType = 'DESCONTO';
        else if (type === 'OUTROS') effectiveType = 'PARCIAL';
    } else if (rawDiff > 0.05) {
        if (type === 'DESCONTO') effectiveType = 'JUROS';
        else if (type === 'PARCIAL') effectiveType = 'OUTROS';
    }

    const inputTipo = document.getElementById('payTipoDivergencia');
    if (inputTipo) inputTipo.value = effectiveType;

    const btn1 = document.getElementById('btnPayDivJuros');
    const btn2 = document.getElementById('btnPayDivOutros');
    const check1 = document.getElementById('btnPayDivJurosCheck');
    const check2 = document.getElementById('btnPayDivOutrosCheck');
    const notice = document.getElementById('payDivergenciaNotice');
    const noticeText = document.getElementById('payDivergenciaNoticeText');
    const novoVencGroup = document.getElementById('payNovoVencimentoGroup');
    const saldoBadge = document.getElementById('paySaldoRestanteBadge');
    const motivoInput = document.getElementById('payMotivo');
    const motivoLabel = document.getElementById('payMotivoLabel');

    if (effectiveType === 'DESCONTO') {
        // Botão 1 Ativo (Verde: Quitação total da nota com desconto)
        if (btn1) {
            btn1.style.borderColor = '#059669';
            btn1.style.background = '#ecfdf5';
            btn1.style.color = '#065f46';
        }
        if (btn2) {
            btn2.style.borderColor = '#d1d5db';
            btn2.style.background = '#ffffff';
            btn2.style.color = '#4b5563';
        }
        if (check1) {
            check1.setAttribute('data-lucide', 'check-circle-2');
            check1.style.color = '#059669';
        }
        if (check2) {
            check2.setAttribute('data-lucide', 'circle');
            check2.style.color = '#9ca3af';
        }
        if (novoVencGroup) novoVencGroup.style.display = 'none';
        if (notice) notice.style.display = 'flex';
        if (noticeText) {
            noticeText.innerText = `A nota será liquidada integralmente considerando o desconto/abatimento de -${formatCurrency(absDiff)}. Não restará saldo pendente.`;
        }
        if (motivoInput) {
            motivoInput.removeAttribute('required');
            motivoInput.placeholder = 'Observações adicionais sobre o abatimento/desconto (opcional)...';
        }
        if (motivoLabel) {
            motivoLabel.innerText = 'Observação Adicional (Opcional)';
            motivoLabel.style.color = '#374151';
        }
    } else if (effectiveType === 'PARCIAL') {
        // Botão 2 Ativo (Azul: Pagamento parcial, gerando saldo restante)
        if (btn1) {
            btn1.style.borderColor = '#d1d5db';
            btn1.style.background = '#ffffff';
            btn1.style.color = '#4b5563';
        }
        if (btn2) {
            btn2.style.borderColor = '#0284c7';
            btn2.style.background = '#f0f9ff';
            btn2.style.color = '#0369a1';
        }
        if (check1) {
            check1.setAttribute('data-lucide', 'circle');
            check1.style.color = '#9ca3af';
        }
        if (check2) {
            check2.setAttribute('data-lucide', 'check-circle-2');
            check2.style.color = '#0284c7';
        }
        if (novoVencGroup) {
            novoVencGroup.style.display = 'block';
            if (saldoBadge) saldoBadge.innerText = `Saldo: ${formatCurrency(absDiff)}`;
        }
        if (notice) notice.style.display = 'flex';
        if (noticeText) {
            noticeText.innerText = `O valor pago de ${formatCurrency(valorInput)} será registrado no fluxo de caixa e o saldo restante de ${formatCurrency(absDiff)} permanecerá pendente.`;
        }
        if (motivoInput) {
            motivoInput.removeAttribute('required');
            motivoInput.placeholder = 'Observações adicionais sobre este pagamento parcial (opcional)...';
        }
        if (motivoLabel) {
            motivoLabel.innerText = 'Observação Adicional (Opcional)';
            motivoLabel.style.color = '#374151';
        }
    } else if (effectiveType === 'JUROS') {
        // Botão 1 Ativo (Verde: Acréscimo / Juros)
        if (btn1) {
            btn1.style.borderColor = '#059669';
            btn1.style.background = '#ecfdf5';
            btn1.style.color = '#065f46';
        }
        if (btn2) {
            btn2.style.borderColor = '#d1d5db';
            btn2.style.background = '#ffffff';
            btn2.style.color = '#4b5563';
        }
        if (check1) {
            check1.setAttribute('data-lucide', 'check-circle-2');
            check1.style.color = '#059669';
        }
        if (check2) {
            check2.setAttribute('data-lucide', 'circle');
            check2.style.color = '#9ca3af';
        }
        if (novoVencGroup) novoVencGroup.style.display = 'none';
        if (notice) notice.style.display = 'flex';
        if (noticeText) {
            noticeText.innerText = `O valor do juros (+${formatCurrency(absDiff)}) será contabilizado em Juros Pagos a Fornecedores no Plano de Contas e Conciliação.`;
        }
        if (motivoInput) {
            motivoInput.removeAttribute('required');
            motivoInput.placeholder = 'Observações adicionais sobre esta baixa (opcional)...';
        }
        if (motivoLabel) {
            motivoLabel.innerText = 'Observação Adicional (Opcional)';
            motivoLabel.style.color = '#374151';
        }
    } else { // 'OUTROS'
        // Botão 2 Ativo (Amarelo: Justificativa informativa)
        if (btn1) {
            btn1.style.borderColor = '#d1d5db';
            btn1.style.background = '#ffffff';
            btn1.style.color = '#4b5563';
        }
        if (btn2) {
            btn2.style.borderColor = '#d97706';
            btn2.style.background = '#fffbeb';
            btn2.style.color = '#92400e';
        }
        if (check1) {
            check1.setAttribute('data-lucide', 'circle');
            check1.style.color = '#9ca3af';
        }
        if (check2) {
            check2.setAttribute('data-lucide', 'check-circle-2');
            check2.style.color = '#d97706';
        }
        if (novoVencGroup) novoVencGroup.style.display = 'none';
        if (notice) notice.style.display = 'none';
        if (motivoInput) {
            motivoInput.setAttribute('required', 'required');
            motivoInput.placeholder = 'Descreva obrigatoriamente a justificativa desta diferença para liberar a baixa...';
        }
        if (motivoLabel) {
            motivoLabel.innerText = 'Motivo da Divergência (Obrigatório) *';
            motivoLabel.style.color = '#b45309';
        }
    }

    if (window.lucide) lucide.createIcons();
};

function checkPaymentDivergence() {
    const valorInput = parseFloat(document.getElementById('payValor')?.value) || 0;
    const rawDiff = Math.round((valorInput - currentPayExpectedValue) * 100) / 100;
    const absDiff = Math.abs(rawDiff);
    const motivoGroup = document.getElementById('payMotivoGroup');
    const motivoInput = document.getElementById('payMotivo');
    const diffBadge = document.getElementById('payDiffBadge');
    const diffInput = document.getElementById('payValorDiferenca');
    const tipoInput = document.getElementById('payTipoDivergencia');
    const btn1Title = document.getElementById('btnPayDivJurosTitle');
    const btn1Sub = document.getElementById('btnPayDivJurosSub');
    const btn2Title = document.getElementById('btnPayDivOutrosTitle');
    const btn2Sub = document.getElementById('btnPayDivOutrosSub');
    const novoVencGroup = document.getElementById('payNovoVencimentoGroup');

    if (!motivoGroup) return;

    if (absDiff > 0.05) {
        motivoGroup.style.display = 'block';
        if (diffInput) diffInput.value = absDiff.toFixed(2);

        if (rawDiff > 0) {
            // Valor pago maior (Acréscimo / Juros vs Outros)
            if (diffBadge) {
                diffBadge.style.background = '#fef2f2';
                diffBadge.style.borderColor = '#fecaca';
                diffBadge.style.color = '#dc2626';
                diffBadge.innerText = `Diferença: +${formatCurrency(absDiff)} (Acréscimo)`;
            }
            if (btn1Title) btn1Title.innerText = 'Juros / Encargos';
            if (btn1Sub) btn1Sub.innerText = 'Calcula no Plano de Contas e Conciliação';
            if (btn2Title) btn2Title.innerText = 'Outros (Informativo)';
            if (btn2Sub) btn2Sub.innerText = 'Apenas justificativa informativa na nota';
            
            const curType = tipoInput?.value === 'OUTROS' ? 'OUTROS' : 'JUROS';
            selectPaymentDivergenceType(curType);
        } else {
            // Valor pago menor (Desconto / Abatimento vs Pagamento Parcial)
            if (diffBadge) {
                diffBadge.style.background = '#eff6ff';
                diffBadge.style.borderColor = '#bfdbfe';
                diffBadge.style.color = '#1d4ed8';
                diffBadge.innerText = `Diferença: -${formatCurrency(absDiff)} (Menor que o devido)`;
            }
            if (btn1Title) btn1Title.innerText = 'Desconto / Abatimento (Liquidar Total)';
            if (btn1Sub) btn1Sub.innerText = 'Quita a nota integralmente sem gerar pendência';
            if (btn2Title) btn2Title.innerText = 'Pagamento Parcial';
            if (btn2Sub) btn2Sub.innerText = 'Mantém saldo restante pendente com novo vencimento';

            // Mantém a seleção anterior se já era DESCONTO ou PARCIAL, caso contrário inicia como DESCONTO
            const curType = (tipoInput?.value === 'PARCIAL') ? 'PARCIAL' : 'DESCONTO';
            selectPaymentDivergenceType(curType);
        }
    } else {
        motivoGroup.style.display = 'none';
        if (novoVencGroup) novoVencGroup.style.display = 'none';
        if (diffInput) diffInput.value = '0';
        if (tipoInput) tipoInput.value = 'NENHUM';
        if (motivoInput) {
            motivoInput.removeAttribute('required');
            motivoInput.value = '';
        }
    }

    if (window.lucide) lucide.createIcons();
}

window.checkPaymentDivergence = checkPaymentDivergence;

window.handlePayFormaChange = function(forma) {
    const isCheque = (forma || '').toUpperCase() === 'CHEQUE';
    const chequeInfoWrapper = document.getElementById('payChequeInfoWrapper');
    const inputNumeroCheque = document.getElementById('payNumeroCheque');
    const labelConta = document.getElementById('payContaLabel');

    if (isCheque) {
        if (chequeInfoWrapper) chequeInfoWrapper.style.display = 'flex';
        if (inputNumeroCheque) inputNumeroCheque.required = true;
        if (labelConta) labelConta.innerHTML = 'Conta Bancária (Emissão do Cheque) <span style="color:#ef4444; font-weight:800;">*</span>';
    } else {
        if (chequeInfoWrapper) chequeInfoWrapper.style.display = 'none';
        if (inputNumeroCheque) inputNumeroCheque.required = false;
        if (labelConta) labelConta.innerHTML = 'Conta de Origem/Destino <span style="color:#ef4444; font-weight:800;">*</span>';
    }
};

window.handleEditPayFormaChange = function(forma) {
    const isCheque = (forma || '').toUpperCase() === 'CHEQUE';
    const wrapper = document.getElementById('editPayChequeWrapper');
    const input = document.getElementById('editPayNumeroCheque');
    if (wrapper) wrapper.style.display = isCheque ? 'flex' : 'none';
    if (input) input.required = isCheque;
};

async function openPaymentModal(id) {
    const l = state.lancamentos.find(item => item.id === id);
    if (!l) return;

    const mod = l.tipo === 'RECEBER' ? 'financeiro_receber' : 'financeiro_pagar';
    if (typeof canDo === 'function' && !canDo(mod, 'edit')) {
        showToast('Você não tem permissão para esta ação.', 'error');
        return;
    }

    document.getElementById('payLancamentoId').value = l.id;
    document.getElementById('payData').value = new Date().toISOString().split('T')[0];
    if (document.getElementById('payMotivo')) {
        document.getElementById('payMotivo').value = '';
        document.getElementById('payMotivoGroup').style.display = 'none';
    }
    if (document.getElementById('payTipoDivergencia')) {
        document.getElementById('payTipoDivergencia').value = 'NENHUM';
    }
    if (document.getElementById('payValorDiferenca')) {
        document.getElementById('payValorDiferenca').value = '0';
    }
    const novoVencInput = document.getElementById('payNovoVencimento');
    if (novoVencInput) {
        novoVencInput.value = l.data_vencimento || new Date().toISOString().split('T')[0];
    }
    const novoVencGroup = document.getElementById('payNovoVencimentoGroup');
    if (novoVencGroup) novoVencGroup.style.display = 'none';

    // 1. Forma de Pagamento - Totalmente liberada para alteração na baixa
    const selectForma = document.getElementById('payForma');
    if (selectForma) {
        let formas = state.formasPagamento || [];
        if (!formas.length && supabaseClient) {
            try {
                const { data: fData } = await supabaseClient.from('formas_pagamento').select('*').order('nome');
                if (fData && fData.length) {
                    state.formasPagamento = fData;
                    formas = fData;
                }
            } catch (errFormas) {
                console.warn('Erro ao carregar formas_pagamento para o modal de baixa:', errFormas);
            }
        }

        if (formas.length > 0) {
            selectForma.innerHTML = formas.map(f => `<option value="${f.nome}">${f.nome}</option>`).join('');
            if (!formas.some(f => (f.nome || '').toUpperCase() === 'CHEQUE')) {
                selectForma.innerHTML += `<option value="CHEQUE">Cheque</option>`;
            }
            if (!formas.some(f => (f.nome || '').toUpperCase() === 'DINHEIRO')) {
                selectForma.innerHTML += `<option value="DINHEIRO">Dinheiro</option>`;
            }
        }

        if (l.forma_pagamento) {
            const formaUpper = l.forma_pagamento.toUpperCase();
            const matched = Array.from(selectForma.options).find(opt => opt.value.toUpperCase() === formaUpper || opt.text.toUpperCase() === formaUpper);
            if (matched) {
                selectForma.value = matched.value;
            } else {
                selectForma.value = l.forma_pagamento;
            }
        }
        selectForma.disabled = false;
        selectForma.style.opacity = '1';
        selectForma.style.cursor = 'default';
        selectForma.style.background = '';
    }

    // 2. Preencher número do cheque se já existir
    const inputNumeroCheque = document.getElementById('payNumeroCheque');
    if (inputNumeroCheque) {
        inputNumeroCheque.value = l.numero_cheque || '';
    }

    // Disparar sincronização visual da forma de pagamento
    window.handlePayFormaChange(selectForma ? selectForma.value : (l.forma_pagamento || 'BOLETO'));

    // 3. Conta Bancária - Sempre liberada para o operador escolher/confirmar o banco
    const selectConta = document.getElementById('payConta');
    const contasOptions = state.contas.map(c => `<option value="${c.id}">${c.nome} (Saldo: ${formatCurrency(c.saldo_atual)})</option>`).join('');

    selectConta.innerHTML = `<option value="">Selecione a conta de origem/destino...</option>` + contasOptions;
    if (l.conta_bancaria_id) {
        selectConta.value = l.conta_bancaria_id;
    } else {
        selectConta.value = '';
    }
    selectConta.disabled = false;
    selectConta.style.opacity = '1';
    selectConta.style.cursor = 'default';
    selectConta.style.background = '';

    // Cálculo do Valor Líquido (se houver tributos) vs Valor Bruto
    const bruto = parseFloat(l.valor_total) || 0;
    const tributos = parseFloat(l.valor_tributo_total) || 0;
    const liquido = bruto - tributos;
    const valorJaPago = parseFloat(l.valor_pago) || 0;

    // Se for RECEBER, o valor base a receber é o VALOR LÍQUIDO menos o que já foi pago
    const valorBase = l.tipo === 'RECEBER' ? liquido : bruto;
    currentPayExpectedValue = Math.round(Math.max(0, valorBase - valorJaPago) * 100) / 100;

    // Atualizar Card Informativo do Modal
    const payValBrutoText = document.getElementById('payValBrutoText');
    const payRetencoesWrapper = document.getElementById('payRetencoesWrapper');
    const payRetencoesText = document.getElementById('payRetencoesText');
    const payJaPagoWrapper = document.getElementById('payJaPagoWrapper');
    const payJaPagoText = document.getElementById('payJaPagoText');
    const payValEsperadoLabel = document.getElementById('payValEsperadoLabel');
    const payValEsperadoText = document.getElementById('payValEsperadoText');

    if (payValBrutoText) payValBrutoText.innerText = formatCurrency(bruto);

    if (l.tipo === 'RECEBER' && tributos > 0) {
        if (payRetencoesWrapper) payRetencoesWrapper.style.display = 'flex';
        if (payRetencoesText) payRetencoesText.innerText = `- ${formatCurrency(tributos)}`;
    } else {
        if (payRetencoesWrapper) payRetencoesWrapper.style.display = 'none';
    }

    if (valorJaPago > 0) {
        if (payJaPagoWrapper) payJaPagoWrapper.style.display = 'flex';
        if (payJaPagoText) payJaPagoText.innerText = `- ${formatCurrency(valorJaPago)}`;
        if (payValEsperadoLabel) payValEsperadoLabel.innerText = l.tipo === 'RECEBER' ? 'Saldo Restante a Receber:' : 'Saldo Restante a Pagar:';
    } else {
        if (payJaPagoWrapper) payJaPagoWrapper.style.display = 'none';
        if (payValEsperadoLabel) payValEsperadoLabel.innerText = l.tipo === 'RECEBER' ? 'Valor Líquido a Receber:' : 'Valor a Pagar:';
    }

    if (payValEsperadoText) payValEsperadoText.innerText = formatCurrency(currentPayExpectedValue);

    // Ocultar sempre o seletor de parcelas: cada linha da tabela já representa sua parcela individual
    const parcelaGroup = document.getElementById('payParcelaGroup');
    if (parcelaGroup) parcelaGroup.style.display = 'none';
    const payValorEl = document.getElementById('payValor');
    if (payValorEl) payValorEl.value = currentPayExpectedValue.toFixed(2);

    // Se for cheque e o lançamento não tiver conta/número de cheque explícito, busca na parcela correspondente
    const formaAtualModal = selectForma ? selectForma.value : (l.forma_pagamento || '');
    const isChequeAtual = (formaAtualModal || '').toUpperCase() === 'CHEQUE';
    if (isChequeAtual && (!l.numero_cheque || !l.conta_bancaria_id)) {
        try {
            const parentId = l.pai_id || l.id;
            const { data: parcs } = await supabaseClient
                .from('fin_lancamento_parcelas')
                .select('*')
                .eq('lancamento_id', parentId)
                .order('numero_parcela');

            if (parcs && parcs.length > 0) {
                let target = null;
                if (!l.pai_id) {
                    target = parcs.find(p => p.numero_parcela === 1) || parcs[0];
                } else {
                    target = parcs.find(p => p.data_vencimento === l.data_vencimento && Math.abs(parseFloat(p.valor) - bruto) < 0.05);
                    if (!target) {
                        const matchDesc = (l.descricao || '').match(/Parc\s+(\d+)\//i);
                        if (matchDesc && matchDesc[1]) {
                            target = parcs.find(p => p.numero_parcela === parseInt(matchDesc[1]));
                        }
                    }
                }

                if (target) {
                    if (!l.numero_cheque && target.numero_cheque && inputNumeroCheque) {
                        inputNumeroCheque.value = target.numero_cheque;
                    }
                    if (!l.conta_bancaria_id && target.conta_bancaria_id && selectConta) {
                        selectConta.value = target.conta_bancaria_id;
                    }
                }
            }
        } catch (errParc) {
            console.warn('Aviso ao consultar detalhes do cheque da parcela:', errParc);
        }
    }

    checkPaymentDivergence();

    const modal = document.getElementById('paymentModal');
    if (modal) modal.classList.add('active');
}

window.handleParcelaBaixaChange = () => {
    checkPaymentDivergence();
};

async function handlePayment(e) {
    e.preventDefault();
    const id = document.getElementById('payLancamentoId').value;
    const l = state.lancamentos.find(item => item.id === id);
    const valorPagoInput = parseFloat(document.getElementById('payValor').value) || 0;
    const dataPagamento = document.getElementById('payData').value;
    const forma = document.getElementById('payForma').value || (l ? l.forma_pagamento : '');
    const isCheque = (forma || '').toUpperCase() === 'CHEQUE';
    const contaId = document.getElementById('payConta').value || (isCheque && l ? l.conta_bancaria_id : null);
    const motivoText = (document.getElementById('payMotivo')?.value || '').trim();
    const numCheque = isCheque ? (document.getElementById('payNumeroCheque')?.value || '').trim() : null;

    try {
        if (!l) throw new Error('Lançamento não encontrado');

        const conta = state.contas.find(c => c.id === contaId);
        if (!contaId || !conta) {
            showToast('Por favor, selecione a Conta de Origem/Destino antes de confirmar a baixa.', 'warning');
            alert('Por favor, selecione a Conta Bancária de Origem/Destino para efetuar a baixa.');
            document.getElementById('payConta')?.focus();
            return;
        }

        if (isCheque && !numCheque) {
            showToast('Por favor, informe o Número do Cheque antes de confirmar a baixa.', 'warning');
            alert('Por favor, preencha o campo "Número da Folha de Cheque" para efetuar o pagamento com cheque.');
            document.getElementById('payNumeroCheque')?.focus();
            return;
        }

        // VALIDAÇÃO E TRATAMENTO SEMÂNTICO DE DIVERGÊNCIA
        const rawDiff = Math.round((valorPagoInput - currentPayExpectedValue) * 100) / 100;
        const absDiff = Math.abs(rawDiff);
        const tipoDivergencia = (document.getElementById('payTipoDivergencia')?.value || 'NENHUM').toUpperCase();
        
        let valorJurosBaixa = 0;
        let valorDescontoBaixa = 0;
        let finalTipoDivergencia = 'NENHUM';
        let novoStatus = l.tipo === 'RECEBER' ? 'RECEBIDO' : 'PAGO';

        if (absDiff > 0.05) {
            if (rawDiff > 0) {
                // Acréscimo / Juros ou Outros
                if (tipoDivergencia === 'OUTROS') {
                    if (!motivoText) {
                        showToast('Divergência de valor: Informe o motivo da diferença para confirmar a baixa.', 'error');
                        alert(`Não é possível salvar a baixa:\n\nO valor digitado (${formatCurrency(valorPagoInput)}) é maior do que o esperado (${formatCurrency(currentPayExpectedValue)}).\n\nComo você selecionou "Outros", por favor, preencha a observação informando a justificativa.`);
                        document.getElementById('payMotivo')?.focus();
                        return;
                    }
                    finalTipoDivergencia = 'OUTROS';
                } else {
                    finalTipoDivergencia = 'JUROS';
                    valorJurosBaixa = absDiff;
                }
                novoStatus = l.tipo === 'RECEBER' ? 'RECEBIDO' : 'PAGO';
            } else {
                // Valor pago menor
                if (tipoDivergencia === 'PARCIAL') {
                    finalTipoDivergencia = 'PARCIAL';
                    novoStatus = 'PARCIAL';
                } else {
                    // DESCONTO / ABATIMENTO (Liquidação Total da nota)
                    finalTipoDivergencia = 'DESCONTO';
                    valorDescontoBaixa = absDiff;
                    novoStatus = l.tipo === 'RECEBER' ? 'RECEBIDO' : 'PAGO';
                }
            }
        } else {
            // Pagamento integral do saldo esperado
            novoStatus = l.tipo === 'RECEBER' ? 'RECEBIDO' : 'PAGO';
        }

        const novoValorPago = (parseFloat(l.valor_pago) || 0) + valorPagoInput;

        // 1. Sincroniza o status da parcela correspondente em fin_lancamento_parcelas
        try {
            const parentId = l.pai_id || l.id;
            const { data: parcs } = await supabaseClient
                .from('fin_lancamento_parcelas')
                .select('id, numero_parcela, data_vencimento, valor')
                .eq('lancamento_id', parentId)
                .order('numero_parcela');

            if (parcs && parcs.length > 0) {
                let targetParc = null;
                if (!l.pai_id) {
                    targetParc = parcs.find(p => p.numero_parcela === 1) || parcs.find(p => p.data_vencimento === l.data_vencimento) || parcs[0];
                } else {
                    targetParc = parcs.find(p => p.data_vencimento === l.data_vencimento && Math.abs(parseFloat(p.valor) - parseFloat(l.valor_total)) < 0.05);
                    if (!targetParc) {
                        const matchDesc = (l.descricao || '').match(/Parc\s+(\d+)\//i);
                        if (matchDesc && matchDesc[1]) {
                            targetParc = parcs.find(p => p.numero_parcela === parseInt(matchDesc[1]));
                        }
                    }
                }

                if (targetParc) {
                    const parcUpdateObj = { status: novoStatus };
                    if (isCheque && numCheque) {
                        parcUpdateObj.numero_cheque = numCheque;
                    }
                    if (contaId) {
                        parcUpdateObj.conta_bancaria_id = contaId;
                    }
                    await supabaseClient
                        .from('fin_lancamento_parcelas')
                        .update(parcUpdateObj)
                        .eq('id', targetParc.id);
                }
            }
        } catch (errSyncParc) {
            console.warn('Aviso ao sincronizar fin_lancamento_parcelas na baixa:', errSyncParc);
        }

        // 2. Atualiza Lançamento mestre
        const updateObj = {
            valor_pago: novoValorPago,
            status: novoStatus,
            data_pagamento: dataPagamento,
            conta_bancaria_id: contaId,
            forma_pagamento: forma
        };
        if (isCheque && numCheque) {
            updateObj.numero_cheque = numCheque;
        }

        const loggedUser = window.currentUser?.user_metadata?.nome_completo || window.currentUser?.email || localStorage.getItem('user_email') || 'Operador';

        if (absDiff > 0.05) {
            updateObj.tipo_divergencia = finalTipoDivergencia;
            if (finalTipoDivergencia === 'JUROS') {
                updateObj.valor_juros = (parseFloat(l.valor_juros) || 0) + valorJurosBaixa;
            } else if (finalTipoDivergencia === 'DESCONTO') {
                updateObj.valor_desconto = (parseFloat(l.valor_desconto) || 0) + valorDescontoBaixa;
            } else if (finalTipoDivergencia === 'PARCIAL') {
                const novoVenc = document.getElementById('payNovoVencimento')?.value;
                if (novoVenc) {
                    updateObj.data_vencimento = novoVenc;
                }
            }
        }

        let infoLog = '';
        if (finalTipoDivergencia === 'JUROS') {
            infoLog = `[BAIXA COM JUROS (+${formatCurrency(valorJurosBaixa)}) em ${formatDate(dataPagamento)} por ${loggedUser}]${motivoText ? ': ' + motivoText : ''}`;
        } else if (finalTipoDivergencia === 'DESCONTO') {
            infoLog = `[BAIXA TOTAL COM DESCONTO (-${formatCurrency(valorDescontoBaixa)}) em ${formatDate(dataPagamento)} por ${loggedUser}]${motivoText ? ': ' + motivoText : ''}`;
        } else if (finalTipoDivergencia === 'PARCIAL') {
            const novoVenc = document.getElementById('payNovoVencimento')?.value;
            const vencLog = (novoVenc && novoVenc !== l.data_vencimento) ? ` | Próximo Vencimento: ${formatDate(novoVenc)}` : ` | Vencimento mantido: ${formatDate(l.data_vencimento)}`;
            infoLog = `[BAIXA PARCIAL (Pago: ${formatCurrency(valorPagoInput)} | Saldo Restante: ${formatCurrency(absDiff)}${vencLog}) em ${formatDate(dataPagamento)} por ${loggedUser}]${motivoText ? ': ' + motivoText : ''}`;
        } else if (motivoText) {
            infoLog = `[MOTIVO DIVERGÊNCIA BAIXA (${formatDate(dataPagamento)}) por ${loggedUser}]: ${motivoText}`;
        } else {
            infoLog = `[LIQUIDAÇÃO DE NOTA (${formatDate(dataPagamento)}) por ${loggedUser}]: Baixa realizada no valor de ${formatCurrency(valorPagoInput)} via ${forma || '—'}. Conta: ${conta.nome}.`;
        }
        if (motivoText) {
            updateObj.motivo_divergencia = motivoText;
        }
        updateObj.observacoes = l.observacoes ? `${l.observacoes}\n${infoLog}` : infoLog;

        let { error: errL } = await supabaseClient.from('fin_lancamentos').update(updateObj).eq('id', id);
        if (errL && (errL.message?.includes('valor_juros') || errL.message?.includes('valor_desconto') || errL.message?.includes('tipo_divergencia') || errL.message?.includes('motivo_divergencia'))) {
            console.warn("Alguma coluna de juros/divergência/desconto não encontrada no banco. Salvando com payload seguro:", errL.message);
            delete updateObj.valor_juros;
            delete updateObj.valor_desconto;
            delete updateObj.tipo_divergencia;
            delete updateObj.motivo_divergencia;
            const { error: retryErr } = await supabaseClient.from('fin_lancamentos').update(updateObj).eq('id', id);
            if (retryErr) throw retryErr;
        } else if (errL) {
            throw errL;
        }

        // Se foi liquidado com desconto, registra também na tabela fin_lancamento_descontos se existir
        if (finalTipoDivergencia === 'DESCONTO') {
            try {
                await supabaseClient.from('fin_lancamento_descontos').insert({
                    lancamento_id: id,
                    descricao: motivoText ? `Desconto na baixa: ${motivoText}` : 'Desconto / Abatimento concedido na baixa',
                    valor: valorDescontoBaixa
                });
            } catch (errDesc) {
                console.warn('Aviso ao registrar desconto em fin_lancamento_descontos:', errDesc);
            }
        }

        // 3. Atualiza Saldo da Conta Bancária
        const fator = l.tipo === 'PAGAR' ? -1 : 1;
        const novoSaldo = parseFloat(conta.saldo_atual) + (valorPagoInput * fator);
        const { error: errC } = await supabaseClient.from('fin_contas_bancarias').update({
            saldo_atual: novoSaldo
        }).eq('id', contaId);
        if (errC) throw errC;

        if (typeof registrarLog === 'function') {
            const jurosDesc = finalTipoDivergencia === 'JUROS' ? ` - Juros: +${formatCurrency(valorJurosBaixa)}` : '';
            const codSeq = l.codigo_sequencial ? `[${l.codigo_sequencial}] ` : '';
            const nfTag = (l.num_nf || getLancamentoNumNF(l)) ? `[NF: ${l.num_nf || getLancamentoNumNF(l)}] ` : '';
            registrarLog('financeiro', 'ALTERAÇÃO', `DETALHE: ${codSeq}${nfTag}(RefID: ${l.id}) Baixou/Registrou pagamento no lançamento (${l.tipo}): ${l.descricao} - Favorecido: ${l.entidade_nome || '—'} - Valor Baixado: R$ ${valorPagoInput} (Esperado: R$ ${currentPayExpectedValue})${jurosDesc}. Conta: ${conta.nome}${motivoText ? ' - Motivo: ' + motivoText : ''}`);
        }

        closeModal('paymentModal');
        await loadInitialData();
        renderAll();
        if (typeof renderFluxo === 'function') renderFluxo();
        if (typeof renderJurosSection === 'function') renderJurosSection();
        showToast('Pagamento registrado com sucesso!', 'success');
    } catch (err) {
        showToast('Erro ao registrar pagamento: ' + err.message, 'error');
    }
}

async function duplicateEntry(id) {
    const l = state.lancamentos.find(item => item.id === id);
    if (!l) return;

    const mod = l.tipo === 'RECEBER' ? 'financeiro_receber' : 'financeiro_pagar';
    if (typeof canDo === 'function' && !canDo(mod, 'add')) {
        showToast('Você não tem permissão para esta ação.', 'error');
        return;
    }

    try {
        const copy = { ...l };
        delete copy.id;
        delete copy.created_at;
        copy.status = 'ABERTO';
        copy.valor_pago = 0;
        copy.data_pagamento = null;
        copy.descricao = `${l.descricao} (Cópia)`;

        const { error } = await supabaseClient.from('fin_lancamentos').insert([copy]);
        if (error) throw error;
        if (typeof registrarLog === 'function') registrarLog('financeiro', 'INCLUSÃO', `DETALHE: Duplicou lançamento (${l.tipo}): ${l.descricao}`);

        await loadInitialData();
        renderAll();
        showToast('Duplicado!', 'success');
    } catch (err) {
        showToast('Erro: ' + err.message, 'error');
    }
}

/** Abre o modal de confirmação de estorno/reversão */
function reverterPagamento(id) {
    const l = state.lancamentos.find(item => item.id === id);
    if (!l) return;

    const mod = l.tipo === 'RECEBER' ? 'financeiro_receber' : 'financeiro_pagar';
    if (typeof canDo === 'function' && !canDo(mod, 'edit')) {
        showToast('Você não tem permissão para esta ação.', 'error');
        return;
    }

    const tipoText = l.tipo === 'PAGAR' ? 'o Pagamento' : 'o Recebimento';
    const valorText = formatCurrency(l.valor_pago || l.valor_total);

    document.getElementById('estornoLancamentoId').value = l.id;
    document.getElementById('estornoMotivoText').value = '';
    document.getElementById('estornoTituloText').innerText = `Estornar ${tipoText} (${l.codigo_sequencial || 'Ref'})`;
    document.getElementById('estornoInfoText').innerText = `Lançamento: "${l.descricao}" (${valorText}). O status retornará para ABERTO e o saldo pago será estornado da conta bancária.`;

    const modal = document.getElementById('estornoModal');
    if (modal) {
        modal.classList.add('active');
        if (window.lucide) lucide.createIcons();
    }
}

/** Executa o estorno/reversão de baixa com o motivo obrigatório */
async function handleEstornoSubmit(e) {
    e.preventDefault();
    const id = document.getElementById('estornoLancamentoId').value;
    const motivoText = document.getElementById('estornoMotivoText').value.trim();

    if (!motivoText) {
        showToast('Motivo obrigatório: Informe a justificativa do estorno.', 'error');
        alert('Não é possível concluir o estorno sem informar o motivo da reversão.');
        return;
    }

    const l = state.lancamentos.find(item => item.id === id);
    if (!l) return;

    try {
        if (typeof window.showLoader === 'function') window.showLoader();

        const valorPagoAtual = parseFloat(l.valor_pago) || parseFloat(l.valor_total) || 0;
        const contaId = l.conta_bancaria_id;

        // 1. Estorna saldo da Conta Bancária (se houve conta vinculada)
        if (contaId && valorPagoAtual > 0) {
            const { data: contaObj } = await supabaseClient.from('fin_contas_bancarias').select('*').eq('id', contaId).single();
            if (contaObj) {
                // Para PAGAR (saída), a reversão DEVOLVE o saldo (+). Para RECEBER (entrada), SUBTRAI (-).
                const fator = l.tipo === 'PAGAR' ? 1 : -1;
                const novoSaldo = parseFloat(contaObj.saldo_atual || 0) + (valorPagoAtual * fator);
                await supabaseClient.from('fin_contas_bancarias').update({
                    saldo_atual: novoSaldo
                }).eq('id', contaId);
            }
        }

        // 2. Reseta status da parcela correspondente em fin_lancamento_parcelas se existir
        try {
            const parentId = l.pai_id || l.id;
            const { data: parcs } = await supabaseClient
                .from('fin_lancamento_parcelas')
                .select('id, numero_parcela, data_vencimento, valor')
                .eq('lancamento_id', parentId)
                .order('numero_parcela');

            if (parcs && parcs.length > 0) {
                let targetParc = null;
                if (!l.pai_id) {
                    targetParc = parcs.find(p => p.numero_parcela === 1) || parcs.find(p => p.data_vencimento === l.data_vencimento) || parcs[0];
                } else {
                    targetParc = parcs.find(p => p.data_vencimento === l.data_vencimento && Math.abs(parseFloat(p.valor) - (parseFloat(l.valor_pago) || parseFloat(l.valor_total))) < 0.05);
                    if (!targetParc) {
                        const matchDesc = (l.descricao || '').match(/Parc\s+(\d+)\//i);
                        if (matchDesc && matchDesc[1]) {
                            targetParc = parcs.find(p => p.numero_parcela === parseInt(matchDesc[1]));
                        }
                    }
                }

                if (targetParc) {
                    await supabaseClient
                        .from('fin_lancamento_parcelas')
                        .update({ status: 'ABERTO' })
                        .eq('id', targetParc.id);
                }
            }
        } catch (errEstornoParc) {
            console.warn('Aviso ao sincronizar estorno em fin_lancamento_parcelas:', errEstornoParc);
        }

        // 3. Atualiza o lançamento mestre para ABERTO e anexa o motivo do estorno
        const loggedUser = window.currentUser?.user_metadata?.nome_completo || window.currentUser?.email || localStorage.getItem('user_email') || 'Operador';
        const dataHojeStr = formatDate(new Date().toISOString().split('T')[0]);
        const logEstorno = `[MOTIVO ESTORNO/REVERSÃO (${dataHojeStr}) por ${loggedUser}]: ${motivoText}`;
        const novasObs = l.observacoes ? `${l.observacoes}\n${logEstorno}` : logEstorno;

        const updateObj = {
            valor_pago: 0,
            status: 'ABERTO',
            data_pagamento: null,
            observacoes: novasObs,
            motivo_estorno: motivoText
        };

        let { error: errL } = await supabaseClient.from('fin_lancamentos').update(updateObj).eq('id', id);
        if (errL && errL.message && errL.message.includes('motivo_estorno')) {
            delete updateObj.motivo_estorno;
            const { error: retryErr } = await supabaseClient.from('fin_lancamentos').update(updateObj).eq('id', id);
            if (retryErr) throw retryErr;
        } else if (errL) {
            throw errL;
        }

        if (typeof registrarLog === 'function') {
            registrarLog('financeiro', 'ALTERAÇÃO', `DETALHE: Estornou/Reverteu pagamento do lançamento (${l.tipo}): ${l.descricao} - Status retornado para ABERTO. Motivo do Estorno: ${motivoText}`);
        }

        closeModal('estornoModal');
        await loadInitialData();
        renderAll();
        showToast(`Estorno realizado com sucesso! O lançamento retornou para ABERTO.`, 'success');
    } catch (err) {
        console.error('Erro ao estornar:', err);
        showToast('Erro ao estornar lançamento: ' + err.message, 'error');
    } finally {
        if (typeof window.hideLoader === 'function') window.hideLoader();
    }
}

window.handleEstornoSubmit = handleEstornoSubmit;

/**
 * Abre o modal para alterar dados do pagamento (Valor, Conta Bancária, Forma) de um lançamento PAGO
 */
window.openEditPaymentModal = async function(id) {
    const l = state.lancamentos.find(item => item.id === id);
    if (!l) return;

    if (l.status !== 'PAGO') {
        showToast('Apenas lançamentos com status PAGO podem ter seus dados de pagamento alterados.', 'warning');
        return;
    }

    const mod = l.tipo === 'RECEBER' ? 'financeiro_receber' : 'financeiro_pagar';
    if (typeof canDo === 'function' && !canDo(mod, 'edit')) {
        showToast('Você não tem permissão para alterar este pagamento.', 'error');
        return;
    }

    document.getElementById('editPayLancamentoId').value = l.id;
    document.getElementById('editPayDescricao').innerText = `${l.codigo_sequencial ? l.codigo_sequencial + ' - ' : ''}${l.descricao || '-'}`;
    document.getElementById('editPayEntidade').innerText = `${l.tipo === 'RECEBER' ? 'Cliente' : 'Fornecedor'}: ${l.entidade_nome || '-'}`;

    // Data de pagamento travada (apenas leitura)
    const dtPgto = l.data_pagamento ? l.data_pagamento.slice(0, 10) : '';
    document.getElementById('editPayData').value = dtPgto;

    // Valor pago atual
    const vPagoAtual = parseFloat(l.valor_pago) || parseFloat(l.valor_total) || 0;
    document.getElementById('editPayValor').value = vPagoAtual.toFixed(2);

    // Popular contas bancárias
    const selConta = document.getElementById('editPayConta');
    selConta.innerHTML = (state.contas || []).map(c => `
        <option value="${c.id}">${c.nome} (Saldo: ${formatCurrency(c.saldo_atual)})</option>
    `).join('');
    if (l.conta_bancaria_id) {
        selConta.value = l.conta_bancaria_id;
    }

    // Forma de pagamento atual
    const selForma = document.getElementById('editPayForma');
    if (l.forma_pagamento && selForma) {
        selForma.value = l.forma_pagamento;
    }

    // Cheque número e exibição se for CHEQUE
    const inputNumChequeEdit = document.getElementById('editPayNumeroCheque');
    if (inputNumChequeEdit) {
        inputNumChequeEdit.value = l.numero_cheque || '';
    }
    if (window.handleEditPayFormaChange && selForma) {
        window.handleEditPayFormaChange(selForma.value);
    }

    const isReceber = l.tipo === 'RECEBER';
    const titleEl = document.getElementById('editPaymentModalTitle');
    if (titleEl) {
        titleEl.innerHTML = `<i data-lucide="edit-3" style="width:20px;"></i> Alterar Dados do ${isReceber ? 'Recebimento' : 'Pagamento'}`;
    }
    const labelData = document.getElementById('labelEditPayData');
    if (labelData) {
        labelData.innerText = `Data de ${isReceber ? 'Recebimento' : 'Pagamento'} (Bloqueada)`;
    }
    const labelValor = document.getElementById('labelEditPayValor');
    if (labelValor) {
        labelValor.innerText = `Valor ${isReceber ? 'Recebido' : 'Pago'}`;
    }
    const labelConta = document.getElementById('labelEditPayConta');
    if (labelConta) {
        labelConta.innerText = `Conta Bancária / Banco de ${isReceber ? 'Entrada (Depósito)' : 'Saída'}`;
    }
    const labelForma = document.getElementById('labelEditPayForma');
    if (labelForma) {
        labelForma.innerText = `Forma de ${isReceber ? 'Recebimento' : 'Pagamento'}`;
    }

    // Limpar motivo
    const txtMotivo = document.getElementById('editPayMotivo');
    if (txtMotivo) txtMotivo.value = '';

    const modal = document.getElementById('editPaymentModal');
    if (modal) modal.classList.add('active');
    if (window.lucide) lucide.createIcons();
};

/**
 * Handler acionado pelo botão "Alterar Pagamento" de dentro do viewModal
 */
window.handleViewAlterarPagamentoClick = function() {
    const btn = document.getElementById('btnViewAlterarPagamento');
    const lancamentoId = btn ? btn.dataset.lancamentoId : null;
    if (!lancamentoId) return;
    closeModal('viewModal');
    openEditPaymentModal(lancamentoId);
};

/**
 * Handler acionado pelo botão "Ajustar Vencimentos / Parcelas" de dentro do viewModal
 */
window.handleViewAjustarParcelasClick = function() {
    const btn = document.getElementById('btnViewAjustarParcelas');
    const lancamentoId = btn ? btn.dataset.lancamentoId : null;
    const tipo = btn ? (btn.dataset.tipo || 'PAGAR') : 'PAGAR';
    if (!lancamentoId) return;
    closeModal('viewModal');
    openEditParcelasIntegradasModal(lancamentoId, tipo);
};

/**
 * Modal Dedicado: Ajustar Vencimentos e Parcelas de Notas Integradas (Compras, Manutenção, etc.)
 * Permite ajustar datas de vencimento e valores das parcelas em aberto, exigindo que a soma
 * coincida exatamente com o valor total original da nota. Registros de origem permanecem intactos.
 */
async function openEditParcelasIntegradasModal(id, tipo = 'PAGAR') {
    let item = (state.lancamentos || []).find(l => l.id === id);
    if (!item) {
        try {
            const { data: dbItem } = await supabaseClient.from('fin_lancamentos').select('*').eq('id', id).maybeSingle();
            item = dbItem;
        } catch (e) {
            console.error('Erro ao buscar lançamento:', e);
        }
    }
    if (!item) {
        showToast('Lançamento não encontrado.', 'error');
        return;
    }

    const permMod = (tipo === 'RECEBER' || item.tipo === 'RECEBER') ? 'financeiro_receber' : 'financeiro_pagar';
    if (typeof canDo === 'function' && !canDo(permMod, 'edit')) {
        showToast('Você não tem permissão para editar lançamentos.', 'error');
        return;
    }

    // Buscar todas as parcelas vinculadas à mesma nota
    let sisters = [];
    try {
        if (item.compra_id) {
            const { data } = await supabaseClient
                .from('fin_lancamentos')
                .select('*')
                .eq('compra_id', item.compra_id);
            if (data && data.length > 0) sisters = data;
        } else if (item.manutencao_id) {
            const { data } = await supabaseClient
                .from('fin_lancamentos')
                .select('*')
                .eq('manutencao_id', item.manutencao_id);
            if (data && data.length > 0) sisters = data;
        } else if (item.pai_id || item.is_parcelado) {
            const parentId = item.pai_id || item.id;
            const { data } = await supabaseClient
                .from('fin_lancamentos')
                .select('*')
                .or(`id.eq.${parentId},pai_id.eq.${parentId}`);
            if (data && data.length > 0) sisters = data;
        }
    } catch (errQuery) {
        console.warn('Erro ao consultar parcelas da nota integrada:', errQuery);
    }

    if (!sisters || sisters.length === 0) {
        sisters = [item];
    }

    // Ordenar parcelas pelo número (ex: Parc 1/3) ou data de vencimento
    sisters.sort((a, b) => {
        const mA = (a.descricao || '').match(/Parc\s*(\d+)\//i);
        const mB = (b.descricao || '').match(/Parc\s*(\d+)\//i);
        if (mA && mB) return parseInt(mA[1]) - parseInt(mB[1]);
        return new Date(a.data_vencimento || 0) - new Date(b.data_vencimento || 0);
    });

    // Validar se todas as parcelas já foram quitadas
    const openParcs = sisters.filter(s => s.status !== 'PAGO' && s.status !== 'RECEBIDO');
    if (openParcs.length === 0) {
        if (typeof showAlertModal === 'function') {
            await showAlertModal({
                title: 'Todas as Parcelas Estão Pagas',
                message: 'Todas as parcelas desta nota já foram quitadas/baixadas. Não há parcelas em aberto disponíveis para alteração.',
                type: 'info',
                confirmText: 'ENTENDIDO'
            });
        } else {
            alert('Todas as parcelas desta nota já foram quitadas.');
        }
        return;
    }

    // Salvar estado em escopo do modal
    window._editingIntegratedState = {
        mainItem: item,
        sisters: sisters,
        tipo: tipo
    };

    const totalNota = sisters.reduce((acc, s) => acc + (parseFloat(s.valor_total) || 0), 0);
    const totalPago = sisters.filter(s => s.status === 'PAGO' || s.status === 'RECEBIDO').reduce((acc, s) => acc + (parseFloat(s.valor_total) || 0), 0);
    const saldoRestante = Math.max(0, totalNota - totalPago);

    const modNome = item.origem_modulo === 'COMPRAS' || item.compra_id ? 'Compras'
                  : item.origem_modulo === 'MANUTENCAO' || item.manutencao_id ? 'Manutenção'
                  : (item.origem_modulo || 'Outro Módulo');

    // Preencher cabeçalho com resumo da nota
    const resumoEl = document.getElementById('editParcResumoNota');
    if (resumoEl) {
        resumoEl.innerHTML = `
            <div style="display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:0.75rem;">
                <div>
                    <div style="display:flex; align-items:center; gap:0.5rem; margin-bottom:0.25rem;">
                        <span style="font-size:0.72rem; font-weight:700; text-transform:uppercase; color:#5a7a6a; letter-spacing:0.04em;">Favorecido / Fornecedor</span>
                        <span style="display:inline-flex; align-items:center; gap:4px; font-size:0.68rem; font-weight:700; padding:2px 8px; border-radius:12px; background:rgba(45, 158, 107, 0.12); color:#1a7a50; border:1px solid rgba(45, 158, 107, 0.25);">
                            <i data-lucide="link" style="width:11px; height:11px;"></i> Integrado via ${modNome}
                        </span>
                    </div>
                    <div style="font-size:1.05rem; font-weight:800; color:#1a2e25;">${item.entidade_nome || 'Não informado'}</div>
                    <div style="font-size:0.8rem; color:#5a7a6a; margin-top:2px;">
                        NF / Doc: <strong style="color:#1a2e25;">${item.num_nf || 'S/N'}</strong>
                        ${item.data_emissao ? ` • Emissão: <strong style="color:#1a2e25;">${formatDate(item.data_emissao)}</strong>` : ''}
                    </div>
                </div>
                <div style="text-align:right;">
                    <div style="font-size:0.72rem; font-weight:700; text-transform:uppercase; color:#5a7a6a; letter-spacing:0.04em;">Total da Nota</div>
                    <div style="font-size:1.3rem; font-weight:800; color:#1a7a50;">${formatCurrency(totalNota)}</div>
                    <div style="font-size:0.75rem; color:#5a7a6a; margin-top:2px;">${sisters.length} parcela(s) • Saldo em Aberto: <strong style="color:#1a2e25;">${formatCurrency(saldoRestante)}</strong></div>
                </div>
            </div>
        `;
    }

    const qtdInfo = document.getElementById('editParcInfoQtd');
    if (qtdInfo) qtdInfo.textContent = `${sisters.length} parcela(s) no total (${openParcs.length} em aberto)`;

    // Renderizar tabela de parcelas
    const listContainer = document.getElementById('editParcListContainer');
    if (listContainer) {
        listContainer.innerHTML = sisters.map((s, idx) => {
            const isPago = s.status === 'PAGO' || s.status === 'RECEBIDO';
            const matchNum = (s.descricao || '').match(/Parc\s*(\d+)\//i);
            const numDisplay = matchNum ? `#${matchNum[1]}` : `#${idx + 1}`;
            const valNum = parseFloat(s.valor_total) || 0;
            const valInputFormatted = valNum.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

            return `
                <div class="edit-parc-row ${isPago ? 'is-paid' : 'is-open'}" data-id="${s.id}" data-pago="${isPago ? '1' : '0'}"
                    style="display:grid; grid-template-columns: 55px 1.4fr 1.3fr 90px; gap:0.6rem; align-items:center; background:${isPago ? 'rgba(45,158,107,0.06)' : '#ffffff'}; border:1px solid ${isPago ? 'rgba(45,158,107,0.25)' : 'rgba(45,158,107,0.2)'}; border-radius:8px; padding:0.6rem 0.8rem;">
                    <div style="font-weight:800; color:${isPago ? '#15803d' : '#1a7a50'}; font-size:0.88rem;">
                        ${numDisplay}
                    </div>
                    <div>
                        <input type="date" class="financeiro-input parc-int-date" data-id="${s.id}" value="${s.data_vencimento || ''}"
                            ${isPago ? 'disabled title="Parcela já baixada (somente leitura)" style="opacity:0.7; cursor:not-allowed; background:#f4f8f5; border:1px solid rgba(45,158,107,0.2); color:#5a7a6a;"' : 'required style="background:#ffffff; border:1px solid rgba(45,158,107,0.25); color:#1a2e25;"'}
                            oninput="window.recalcEditParcIntegradas()" onchange="window.recalcEditParcIntegradas()">
                    </div>
                    <div>
                        <div class="input-money" style="margin:0; ${isPago ? 'opacity:0.7; cursor:not-allowed;' : ''}">
                            <span style="color:#5a7a6a;">R$</span>
                            <input type="text" inputmode="decimal" class="financeiro-input parc-int-val" data-id="${s.id}" value="${valInputFormatted}" placeholder="0,00"
                                ${isPago ? 'disabled title="Parcela já baixada (somente leitura)" style="border:none; background:transparent; cursor:not-allowed; color:#5a7a6a;"' : 'required style="border:none; background:transparent; color:#1a2e25;"'}
                                oninput="window.recalcEditParcIntegradas()" onchange="window.recalcEditParcIntegradas()">
                        </div>
                    </div>
                    <div style="text-align:center;">
                        ${isPago 
                            ? `<span style="display:inline-flex; align-items:center; gap:3px; font-size:0.68rem; font-weight:800; padding:2px 8px; border-radius:12px; background:rgba(45,158,107,0.15); color:#15803d; border:1px solid rgba(45,158,107,0.3);"><i data-lucide="check" style="width:11px;height:11px;"></i> PAGO</span>`
                            : `<span style="display:inline-flex; align-items:center; gap:3px; font-size:0.68rem; font-weight:700; padding:2px 8px; border-radius:12px; background:rgba(45,158,107,0.12); color:#1a7a50; border:1px solid rgba(45,158,107,0.25);"><i data-lucide="clock" style="width:11px;height:11px;"></i> ABERTO</span>`
                        }
                    </div>
                </div>
            `;
        }).join('');
    }

    // Painel de totais
    const totalNotaEl = document.getElementById('editParcValTotalNota');
    const totalPagoEl = document.getElementById('editParcValTotalPago');
    if (totalNotaEl) totalNotaEl.textContent = formatCurrency(totalNota);
    if (totalPagoEl) totalPagoEl.textContent = formatCurrency(totalPago);

    window.recalcEditParcIntegradas();

    const modal = document.getElementById('modalEditParcelasIntegradas');
    if (modal) {
        modal.classList.add('active');
        if (window.lucide) lucide.createIcons();
    }
}
window.openEditParcelasIntegradasModal = openEditParcelasIntegradasModal;

window.recalcEditParcIntegradas = function() {
    const st = window._editingIntegratedState;
    if (!st || !st.sisters) return;

    const totalNota = st.sisters.reduce((acc, s) => acc + (parseFloat(s.valor_total) || 0), 0);
    const rows = document.querySelectorAll('#editParcListContainer .edit-parc-row');

    let somaAtual = 0;
    rows.forEach(r => {
        const isPago = r.getAttribute('data-pago') === '1';
        if (isPago) {
            const sisterId = r.getAttribute('data-id');
            const sister = st.sisters.find(s => s.id === sisterId);
            somaAtual += parseFloat(sister?.valor_total) || 0;
        } else {
            const valInput = r.querySelector('.parc-int-val');
            somaAtual += parseFinNumber(valInput?.value) || 0;
        }
    });

    somaAtual = Number(somaAtual.toFixed(2));
    const diff = Number((somaAtual - totalNota).toFixed(2));
    const absDiff = Math.abs(diff);

    const lastSister = st.sisters && st.sisters.length > 0 ? st.sisters[st.sisters.length - 1] : null;
    const isLastSisterOpen = lastSister && lastSister.status !== 'PAGO' && lastSister.status !== 'RECEBIDO';

    const somaEl = document.getElementById('editParcValSomaDigitada');
    const diffEl = document.getElementById('editParcValDiferenca');
    const statusMsg = document.getElementById('editParcStatusMsg');
    const btnSave = document.getElementById('btnSalvarParcelasIntegradas');

    if (somaEl) somaEl.textContent = formatCurrency(somaAtual);
    if (diffEl) {
        diffEl.textContent = (diff > 0 ? '+ ' : '') + formatCurrency(diff);
        if (absDiff < 0.009) {
            diffEl.style.color = '#15803d';
        } else if (absDiff <= 0.99 && isLastSisterOpen) {
            diffEl.style.color = '#d97706';
        } else {
            diffEl.style.color = '#dc2626';
        }
    }

    if (statusMsg) {
        if (absDiff < 0.009) {
            statusMsg.innerHTML = `<i data-lucide="check-circle" style="width:14px;height:14px;color:#15803d;"></i> <span style="color:#15803d;">Os valores das parcelas coincidem perfeitamente com o total da nota.</span>`;
            if (btnSave) {
                btnSave.disabled = false;
                btnSave.style.opacity = '1';
                btnSave.style.cursor = 'pointer';
            }
        } else if (absDiff <= 0.99 && isLastSisterOpen) {
            statusMsg.innerHTML = `<i data-lucide="alert-triangle" style="width:14px;height:14px;color:#d97706;"></i> <span style="color:#b45309;">Diferença mínima de <strong>${formatCurrency(absDiff)}</strong> (${diff > 0 ? '+' : '-'}) permitida na última parcela (arredondamento). Será gravado no histórico.</span>`;
            if (btnSave) {
                btnSave.disabled = false;
                btnSave.style.opacity = '1';
                btnSave.style.cursor = 'pointer';
            }
        } else if (absDiff <= 0.99 && !isLastSisterOpen) {
            statusMsg.innerHTML = `<i data-lucide="alert-circle" style="width:14px;height:14px;color:#dc2626;"></i> <span style="color:#dc2626;">Diferença de <strong>${formatCurrency(absDiff)}</strong> não permitida: a última parcela já está quitada e não pode absorver arredondamento.</span>`;
            if (btnSave) {
                btnSave.disabled = true;
                btnSave.style.opacity = '0.5';
                btnSave.style.cursor = 'not-allowed';
            }
        } else if (diff > 0) {
            statusMsg.innerHTML = `<i data-lucide="alert-circle" style="width:14px;height:14px;color:#dc2626;"></i> <span style="color:#dc2626;">A soma das parcelas ultrapassa o total da nota em <strong>${formatCurrency(diff)}</strong> (tolerância máx: R$ 0,99 na última parcela).</span>`;
            if (btnSave) {
                btnSave.disabled = true;
                btnSave.style.opacity = '0.5';
                btnSave.style.cursor = 'not-allowed';
            }
        } else {
            statusMsg.innerHTML = `<i data-lucide="alert-circle" style="width:14px;height:14px;color:#dc2626;"></i> <span style="color:#dc2626;">Falta distribuir <strong>${formatCurrency(absDiff)}</strong> para bater o total da nota (tolerância máx: R$ 0,99 na última parcela).</span>`;
            if (btnSave) {
                btnSave.disabled = true;
                btnSave.style.opacity = '0.5';
                btnSave.style.cursor = 'not-allowed';
            }
        }
        if (window.lucide) lucide.createIcons();
    }
};

window.handleSalvarParcelasIntegradas = async function(e) {
    if (e) e.preventDefault();

    const st = window._editingIntegratedState;
    if (!st || !st.sisters || st.sisters.length === 0) {
        showToast('Nenhum dado selecionado para salvar.', 'error');
        return;
    }

    const totalNota = st.sisters.reduce((acc, s) => acc + (parseFloat(s.valor_total) || 0), 0);
    const rows = document.querySelectorAll('#editParcListContainer .edit-parc-row');

    const updates = [];
    let somaAtual = 0;
    let hasEmptyDate = false;
    let hasInvalidVal = false;

    rows.forEach(r => {
        const isPago = r.getAttribute('data-pago') === '1';
        const id = r.getAttribute('data-id');
        const sister = st.sisters.find(s => s.id === id);

        if (isPago) {
            somaAtual += parseFloat(sister?.valor_total) || 0;
        } else {
            const dateInput = r.querySelector('.parc-int-date');
            const valInput = r.querySelector('.parc-int-val');

            const dateVal = dateInput?.value;
            const numVal = parseFinNumber(valInput?.value) || 0;

            if (!dateVal) hasEmptyDate = true;
            if (numVal <= 0) hasInvalidVal = true;

            somaAtual += numVal;
            updates.push({
                id: id,
                data_vencimento: dateVal,
                valor_total: numVal,
                sister: sister
            });
        }
    });

    if (hasEmptyDate) {
        showToast('Preencha a data de vencimento de todas as parcelas em aberto.', 'error');
        return;
    }

    if (hasInvalidVal) {
        showToast('O valor de cada parcela em aberto deve ser maior que zero.', 'error');
        return;
    }

    somaAtual = Number(somaAtual.toFixed(2));
    const diff = Number((somaAtual - totalNota).toFixed(2));
    const absDiff = Math.abs(diff);

    const lastSister = st.sisters && st.sisters.length > 0 ? st.sisters[st.sisters.length - 1] : null;
    const isLastSisterOpen = lastSister && lastSister.status !== 'PAGO' && lastSister.status !== 'RECEBIDO';

    if (absDiff >= 0.01) {
        if (absDiff > 0.99) {
            showToast(`A diferença de ${formatCurrency(absDiff)} excede o limite tolerado de centavos (máximo R$ 0,99)!`, 'error');
            return;
        }
        if (!isLastSisterOpen) {
            showToast('A diferença de centavos só é permitida se a última parcela da nota estiver em aberto!', 'error');
            return;
        }
    }

    const btnSave = document.getElementById('btnSalvarParcelasIntegradas');
    const originalBtnHtml = btnSave ? btnSave.innerHTML : '';
    if (btnSave) {
        btnSave.disabled = true;
        btnSave.innerHTML = `<i data-lucide="loader" class="spin" style="width:16px;height:16px;"></i> Salvando...`;
    }

    try {
        if (typeof window.showLoader === 'function') window.showLoader();

        const alteracoesDetalhadas = [];
        const loggedUser = window.currentUser?.user_metadata?.nome_completo || window.currentUser?.email || localStorage.getItem('user_email') || 'Operador';
        const hojeStr = formatDate(getLocalDateStr());

        const diffLogMsg = absDiff >= 0.01 
            ? `[ARREDONDAMENTO DE CENTAVOS (${hojeStr}) por ${loggedUser}]: Diferença de ${diff > 0 ? '+' : ''}${formatCurrency(diff)} na última parcela. Total parcelas: ${formatCurrency(somaAtual)} vs Total nota: ${formatCurrency(totalNota)}.`
            : null;

        for (const up of updates) {
            const oldVenc = (up.sister.data_vencimento || '').substring(0, 10);
            const newVenc = (up.data_vencimento || '').substring(0, 10);
            const oldVal = parseFloat(up.sister.valor_total) || 0;
            const newVal = parseFloat(up.valor_total) || 0;

            const mudouVenc = oldVenc !== newVenc;
            const mudouVal = Math.abs(oldVal - newVal) >= 0.01;
            const isLast = lastSister && up.id === lastSister.id;

            if (mudouVenc || mudouVal) {
                const parts = [];
                if (mudouVenc) parts.push(`Vencimento: ${formatDate(oldVenc)} -> ${formatDate(newVenc)}`);
                if (mudouVal) parts.push(`Valor: ${formatCurrency(oldVal)} -> ${formatCurrency(newVal)}`);
                alteracoesDetalhadas.push(`Parcela (${up.sister.codigo_sequencial || up.id.substring(0, 8)}): ${parts.join(', ')}`);
            }

            const payload = {
                data_vencimento: up.data_vencimento,
                valor_total: up.valor_total
            };

            // Se houve alteração de vencimento ou valor, grava na observação da própria parcela
            if (mudouVenc || mudouVal) {
                const logItem = `[AJUSTE DE PARCELA (${hojeStr}) por ${loggedUser}]: ${mudouVenc ? `Vencimento ${formatDate(oldVenc)} -> ${formatDate(newVenc)}. ` : ''}${mudouVal ? `Valor ${formatCurrency(oldVal)} -> ${formatCurrency(newVal)}` : ''}`;
                payload.observacoes = up.sister.observacoes ? `${up.sister.observacoes}\n${logItem}` : logItem;
            }

            // Grava a observação específica de arredondamento de centavos na última parcela
            if (diffLogMsg && isLast) {
                const currentObs = payload.observacoes || up.sister.observacoes || '';
                payload.observacoes = currentObs ? `${currentObs}\n${diffLogMsg}` : diffLogMsg;
            }

            const { error: updErr } = await supabaseClient
                .from('fin_lancamentos')
                .update(payload)
                .eq('id', up.id);

            if (updErr) throw updErr;
        }

        // Se houve divergência de centavos, registrar também no lançamento pai (se houver)
        if (diffLogMsg && lastSister && lastSister.pai_id && lastSister.pai_id !== lastSister.id) {
            try {
                const { data: parentData } = await supabaseClient
                    .from('fin_lancamentos')
                    .select('id, observacoes')
                    .eq('id', lastSister.pai_id)
                    .maybeSingle();
                if (parentData) {
                    const parentObs = parentData.observacoes ? `${parentData.observacoes}\n${diffLogMsg}` : diffLogMsg;
                    await supabaseClient.from('fin_lancamentos').update({ observacoes: parentObs }).eq('id', lastSister.pai_id);
                }
            } catch (errParent) {
                console.warn('Erro ao atualizar observações do lançamento pai:', errParent);
            }
        }

        // Se a nota veio integrada de Compras ou Manutenção, gravar também na nota de origem
        if (diffLogMsg) {
            const compraId = st.mainItem?.compra_id || st.sisters.find(s => s.compra_id)?.compra_id;
            if (compraId) {
                try {
                    const { data: cData } = await supabaseClient
                        .from('compras')
                        .select('id, observacoes')
                        .eq('id', compraId)
                        .maybeSingle();
                    if (cData) {
                        const novaObs = cData.observacoes ? `${cData.observacoes}\n${diffLogMsg}` : diffLogMsg;
                        await supabaseClient.from('compras').update({ observacoes: novaObs }).eq('id', compraId);
                    }
                } catch (errC) {
                    console.warn('Erro ao gravar histórico na compra integrada:', errC);
                }
            }

            const manutId = st.mainItem?.manutencao_id || st.sisters.find(s => s.manutencao_id)?.manutencao_id;
            if (manutId) {
                try {
                    const { data: mData } = await supabaseClient
                        .from('manutencoes')
                        .select('id, observacoes')
                        .eq('id', manutId)
                        .maybeSingle();
                    if (mData) {
                        const novaObs = mData.observacoes ? `${mData.observacoes}\n${diffLogMsg}` : diffLogMsg;
                        await supabaseClient.from('manutencoes').update({ observacoes: novaObs }).eq('id', manutId);
                    }
                } catch (errM) {
                    console.warn('Erro ao gravar histórico na manutenção integrada:', errM);
                }
            }
        }

        // Registrar em logs_atividade para auditoria geral
        if ((alteracoesDetalhadas.length > 0 || diffLogMsg) && typeof registrarLog === 'function') {
            const mainSister = updates[0]?.sister || st.mainItem;
            let logText = `DETALHE: Ajustou parcelas integradas ${mainSister?.codigo_sequencial ? '(' + mainSister.codigo_sequencial + ')' : ''} [${mainSister?.id}]: ${alteracoesDetalhadas.join(' | ')}`;
            if (diffLogMsg) {
                logText += ` | ${diffLogMsg}`;
            }
            await registrarLog('financeiro', 'ALTERAÇÃO', logText);
        }

        showToast('Parcelas e vencimentos atualizados com sucesso!', 'success');
        closeModal('modalEditParcelasIntegradas');

        if (typeof loadLancamentos === 'function') {
            await loadLancamentos();
        }
    } catch (err) {
        console.error('Erro ao salvar parcelas integradas:', err);
        showToast('Erro ao salvar alterações: ' + (err.message || err), 'error');
    } finally {
        if (typeof window.hideLoader === 'function') window.hideLoader();
        if (btnSave) {
            btnSave.disabled = false;
            btnSave.innerHTML = originalBtnHtml;
            if (window.lucide) lucide.createIcons();
        }
    }
};

/**
 * Salva as alterações de pagamento de um lançamento já pago, ajustando saldos bancários e gerando log
 */
window.handleEditPaymentSubmit = async function(e) {
    e.preventDefault();
    const id = document.getElementById('editPayLancamentoId').value;
    const l = state.lancamentos.find(item => item.id === id);
    if (!l) return;

    const novoValorPago = parseFloat(document.getElementById('editPayValor').value) || 0;
    const novaContaId = document.getElementById('editPayConta').value;
    const novaForma = document.getElementById('editPayForma').value;
    const isCheque = (novaForma || '').toUpperCase() === 'CHEQUE';
    const novoNumCheque = isCheque ? (document.getElementById('editPayNumeroCheque')?.value || '').trim() : null;
    const motivoText = document.getElementById('editPayMotivo').value.trim();

    if (novoValorPago <= 0) {
        showToast('Informe um valor pago válido maior que zero.', 'error');
        return;
    }
    if (!novaContaId) {
        showToast('Selecione a conta bancária.', 'error');
        return;
    }
    if (isCheque && !novoNumCheque) {
        showToast('Por favor, informe o Número do Cheque.', 'error');
        document.getElementById('editPayNumeroCheque')?.focus();
        return;
    }
    if (!motivoText) {
        showToast('A justificativa da alteração é obrigatória para fins de auditoria.', 'error');
        return;
    }

    const valorPagoAntigo = parseFloat(l.valor_pago) || parseFloat(l.valor_total) || 0;
    const contaAntigaId = l.conta_bancaria_id;

    try {
        if (typeof window.showLoader === 'function') window.showLoader();

        const btnSalvar = document.getElementById('btnSalvarEditPayment');
        if (btnSalvar) btnSalvar.disabled = true;

        // Fator: Para PAGAR, saída é (-) no saldo. Reversão é (+). Para RECEBER, entrada é (+).
        const fatorSaida = l.tipo === 'PAGAR' ? -1 : 1;

        // 1. Ajustar saldos bancários
        if (contaAntigaId === novaContaId) {
            // Mesma conta: ajusta apenas a diferença
            const diff = novoValorPago - valorPagoAntigo; // se aumentou o pagamento no PAGAR, subtrai mais do saldo
            if (diff !== 0) {
                const { data: contaAtual } = await supabaseClient.from('fin_contas_bancarias').select('*').eq('id', novaContaId).single();
                if (contaAtual) {
                    const novoSaldo = parseFloat(contaAtual.saldo_atual || 0) + (diff * fatorSaida);
                    await supabaseClient.from('fin_contas_bancarias').update({ saldo_atual: novoSaldo }).eq('id', novaContaId);
                }
            }
        } else {
            // Contas diferentes: Devolve o saldo antigo para a conta antiga e deduz da nova conta
            if (contaAntigaId && valorPagoAntigo > 0) {
                const { data: cAntiga } = await supabaseClient.from('fin_contas_bancarias').select('*').eq('id', contaAntigaId).single();
                if (cAntiga) {
                    const saldoRestaurado = parseFloat(cAntiga.saldo_atual || 0) - (valorPagoAntigo * fatorSaida);
                    await supabaseClient.from('fin_contas_bancarias').update({ saldo_atual: saldoRestaurado }).eq('id', contaAntigaId);
                }
            }

            const { data: cNova } = await supabaseClient.from('fin_contas_bancarias').select('*').eq('id', novaContaId).single();
            if (cNova) {
                const saldoAtualizado = parseFloat(cNova.saldo_atual || 0) + (novoValorPago * fatorSaida);
                await supabaseClient.from('fin_contas_bancarias').update({ saldo_atual: saldoAtualizado }).eq('id', novaContaId);
            }
        }

        // 2. Montar texto de observações e histórico
        const loggedUser = window.currentUser?.user_metadata?.nome_completo || window.currentUser?.email || localStorage.getItem('user_email') || 'Operador';
        const hojeStr = formatDate(new Date().toISOString().split('T')[0]);
        const contaNovaObj = (state.contas || []).find(c => c.id === novaContaId);
        const contaAntigaObj = (state.contas || []).find(c => c.id === contaAntigaId);
        const nomeContaNova = contaNovaObj ? contaNovaObj.nome : novaContaId;
        const nomeContaAntiga = contaAntigaObj ? contaAntigaObj.nome : (contaAntigaId || 'Não definida');

        const chequeLog = isCheque ? ` | Cheque: #${novoNumCheque}` : '';
        const logAlteracao = `[ALTERAÇÃO DE PAGAMENTO (${hojeStr}) por ${loggedUser}]: Valor anterior: ${formatCurrency(valorPagoAntigo)} -> Novo valor: ${formatCurrency(novoValorPago)} | Conta anterior: ${nomeContaAntiga} -> Nova conta: ${nomeContaNova} | Forma: ${novaForma}${chequeLog} | Motivo: ${motivoText}`;
        const novasObs = l.observacoes ? `${l.observacoes}\n${logAlteracao}` : logAlteracao;

        // 3. Atualizar o lançamento no Supabase
        const updateData = {
            valor_pago: novoValorPago,
            conta_bancaria_id: novaContaId,
            forma_pagamento: novaForma,
            observacoes: novasObs
        };
        if (isCheque && novoNumCheque) {
            updateData.numero_cheque = novoNumCheque;
        }

        const { error: errUp } = await supabaseClient.from('fin_lancamentos').update(updateData).eq('id', id);
        if (errUp) throw errUp;

        // Sincronizar parcela correspondente se houver
        try {
            const parentId = l.pai_id || l.id;
            const { data: parcs } = await supabaseClient
                .from('fin_lancamento_parcelas')
                .select('id, numero_parcela, data_vencimento, valor')
                .eq('lancamento_id', parentId)
                .order('numero_parcela');

            if (parcs && parcs.length > 0) {
                let targetParc = null;
                if (!l.pai_id) {
                    targetParc = parcs.find(p => p.numero_parcela === 1) || parcs[0];
                } else {
                    targetParc = parcs.find(p => p.data_vencimento === l.data_vencimento && Math.abs(parseFloat(p.valor) - parseFloat(l.valor_total)) < 0.05);
                    if (!targetParc) {
                        const matchDesc = (l.descricao || '').match(/Parc\s+(\d+)\//i);
                        if (matchDesc && matchDesc[1]) {
                            targetParc = parcs.find(p => p.numero_parcela === parseInt(matchDesc[1]));
                        }
                    }
                }

                if (targetParc) {
                    const parcUpdate = {
                        conta_bancaria_id: novaContaId
                    };
                    if (isCheque && novoNumCheque) {
                        parcUpdate.numero_cheque = novoNumCheque;
                    }
                    await supabaseClient
                        .from('fin_lancamento_parcelas')
                        .update(parcUpdate)
                        .eq('id', targetParc.id);
                }
            }
        } catch (errSyncParc) {
            console.warn('Aviso ao sincronizar parcela no editPayment:', errSyncParc);
        }

        // 4. Registrar em logs_atividade para auditoria completa
        if (typeof registrarLog === 'function') {
            await registrarLog('financeiro', 'ALTERAÇÃO', `DETALHE: Alterou pagamento do lançamento ${l.codigo_sequencial ? '(' + l.codigo_sequencial + ')' : ''} [${l.id}]: Valor: ${formatCurrency(valorPagoAntigo)} -> ${formatCurrency(novoValorPago)} (Conta: ${nomeContaNova}, Forma: ${novaForma}${chequeLog}) - Motivo: ${motivoText}`);
        }

        closeModal('editPaymentModal');
        await loadInitialData();
        renderAll();
        showToast('Dados do pagamento atualizados com sucesso!', 'success');
    } catch (err) {
        console.error('Erro ao alterar pagamento:', err);
        showToast('Erro ao atualizar pagamento: ' + (err.message || err), 'error');
    } finally {
        const btnSalvar = document.getElementById('btnSalvarEditPayment');
        if (btnSalvar) btnSalvar.disabled = false;
        if (typeof window.hideLoader === 'function') window.hideLoader();
    }
};

function renderDashboardPagar() {
    const elements = {
        total: document.getElementById('kpi-pagar-total'),
        hoje: document.getElementById('kpi-pagar-hoje'),
        atraso: document.getElementById('kpi-pagar-atrasadas'),
        pagas: document.getElementById('kpi-pagar-pagas')
    };
    if (!elements.total) return;

    const pagarList = state.lancamentos.filter(l => l.tipo === 'PAGAR' && l.status !== 'CANCELADO');
    const todayStr = getLocalDateStr();
    const currentYearMonth = todayStr.substring(0, 7);

    // Total a Pagar (Apenas saldo restante das contas não quitadas)
    const total = pagarList
        .filter(l => l.status !== 'PAGO')
        .reduce((acc, l) => {
            const vTotal = parseFloat(l.valor_total) || 0;
            const vPago = parseFloat(l.valor_pago) || 0;
            return acc + Math.max(0, vTotal - vPago);
        }, 0);

    // Vencendo Hoje (Saldo restante das contas não pagas que vencem hoje)
    const hoje = pagarList
        .filter(l => {
            const dVenc = (l.data_vencimento || l.previsao_pagamento || '').substring(0, 10);
            return dVenc === todayStr && l.status !== 'PAGO';
        })
        .reduce((acc, l) => {
            const vTotal = parseFloat(l.valor_total) || 0;
            const vPago = parseFloat(l.valor_pago) || 0;
            return acc + Math.max(0, vTotal - vPago);
        }, 0);

    // Atrasadas (Saldo restante das contas não pagas vencidas antes de hoje)
    const atraso = pagarList
        .filter(l => {
            const dVenc = (l.data_vencimento || l.previsao_pagamento || '').substring(0, 10);
            return dVenc && dVenc < todayStr && l.status !== 'PAGO';
        })
        .reduce((acc, l) => {
            const vTotal = parseFloat(l.valor_total) || 0;
            const vPago = parseFloat(l.valor_pago) || 0;
            return acc + Math.max(0, vTotal - vPago);
        }, 0);

    // Pagas no Mês (Total liquidado ou valor pago com pagamento no mês atual)
    const pagas = pagarList
        .filter(l => {
            const dPgto = (l.data_pagamento || '').substring(0, 7);
            return dPgto === currentYearMonth && (l.status === 'PAGO' || (parseFloat(l.valor_pago) || 0) > 0);
        })
        .reduce((acc, l) => {
            const vPago = parseFloat(l.valor_pago);
            if (!isNaN(vPago) && vPago > 0) return acc + vPago;
            return acc + (parseFloat(l.valor_total) || 0);
        }, 0);

    elements.total.innerText = formatCurrency(total);
    elements.hoje.innerText = formatCurrency(hoje);
    elements.atraso.innerText = formatCurrency(atraso);
    elements.pagas.innerText = formatCurrency(pagas);
}

function renderDashboardReceber() {
    const elements = {
        total: document.getElementById('kpi-receber-total'),
        hoje: document.getElementById('kpi-receber-hoje'),
        atraso: document.getElementById('kpi-receber-atrasadas'),
        recebidas: document.getElementById('kpi-receber-recebidas')
    };
    if (!elements.total) return;

    const receberList = state.lancamentos.filter(l => l.tipo === 'RECEBER' && l.status !== 'CANCELADO');
    const todayStr = getLocalDateStr();
    const currentYearMonth = todayStr.substring(0, 7);

    // Total a Receber (Saldo restante: Valor Total - Já Recebido)
    const total = receberList
        .filter(l => l.status !== 'PAGO')
        .reduce((acc, l) => {
            const vTotal = parseFloat(l.valor_total) || 0;
            const vPago = parseFloat(l.valor_pago) || 0;
            return acc + Math.max(0, vTotal - vPago);
        }, 0);
    
    // Recebendo Hoje (Saldo restante com vencimento/previsão hoje)
    const hoje = receberList
        .filter(l => {
            const dVenc = (l.data_vencimento || l.previsao_pagamento || '').substring(0, 10);
            return dVenc === todayStr && l.status !== 'PAGO';
        })
        .reduce((acc, l) => {
            const vTotal = parseFloat(l.valor_total) || 0;
            const vPago = parseFloat(l.valor_pago) || 0;
            return acc + Math.max(0, vTotal - vPago);
        }, 0);
    
    // Atrasadas (Saldo restante com vencimento antes de hoje e ainda não liquidado)
    const atraso = receberList
        .filter(l => {
            const dVenc = (l.data_vencimento || l.previsao_pagamento || '').substring(0, 10);
            return dVenc && dVenc < todayStr && l.status !== 'PAGO';
        })
        .reduce((acc, l) => {
            const vTotal = parseFloat(l.valor_total) || 0;
            const vPago = parseFloat(l.valor_pago) || 0;
            return acc + Math.max(0, vTotal - vPago);
        }, 0);

    // Recebidas no mês (Valor recebido no mês atual)
    const recebidas = receberList
        .filter(l => {
            const dPgto = (l.data_pagamento || '').substring(0, 7);
            return dPgto === currentYearMonth && (l.status === 'PAGO' || (parseFloat(l.valor_pago) || 0) > 0);
        })
        .reduce((acc, l) => {
            const vPago = parseFloat(l.valor_pago);
            if (!isNaN(vPago) && vPago > 0) return acc + vPago;
            return acc + (parseFloat(l.valor_total) || 0);
        }, 0);

    elements.total.innerText = formatCurrency(total);
    elements.hoje.innerText = formatCurrency(hoje);
    elements.atraso.innerText = formatCurrency(atraso);
    elements.recebidas.innerText = formatCurrency(recebidas);
}

// --- Helpers ---
function formatCurrency(v) { return Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }); }
function formatDate(d) {
    if (!d) return '-';
    if (typeof d === 'string') {
        const clean = d.split('T')[0];
        const parts = clean.split('-');
        if (parts.length === 3) {
            const [yyyy, mm, dd] = parts;
            return `${dd.padStart(2, '0')}/${mm.padStart(2, '0')}/${yyyy}`;
        }
    }
    const dateObj = new Date(d);
    return isNaN(dateObj.getTime()) ? '-' : dateObj.toLocaleDateString('pt-BR');
}
function getMonthName(i) { return ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'][i]; }
function getWeekday(d) { return ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'][d.getDay()]; }

function updateDropdowns() {
    const selects = ['entryCategoriaName', 'entryConta', 'entryCentroCusto', 'payConta', 'planoParentId', 'custoParentId', 'entryForma', 'filterFornecedorPagar', 'filterClienteReceber', 'filterCCPagar', 'concContaSelect'];

    // Função auxiliar para identificar se um item é folha (não tem filhos)
    const isLeaf = (item, list) => !list.some(other => other.parent_id === item.id);

    selects.forEach(id => {
        const el = document.getElementById(id);
        if (!el) {
            // Se for entryCategoriaName, popula o datalist mesmo se o el id for diferente
            if (id === 'entryCategoriaName') {
                const datalist = document.getElementById('categoriasDatalist');
                if (datalist) {
                    const leaves = state.categorias.filter(c => isLeaf(c, state.categorias));
                    datalist.innerHTML = leaves.map(c => `<option value="${c.codigo} - ${c.nome}">`).join('');
                }
            }
            return;
        }

        if (id === 'entryCategoriaName') {
            const datalist = document.getElementById('categoriasDatalist');
            if (datalist) {
                const leaves = state.categorias.filter(c => isLeaf(c, state.categorias));
                datalist.innerHTML = leaves.map(c => `<option value="${c.codigo} - ${c.nome}">`).join('');
            }
        }

        if (id === 'entryConta' || id === 'payConta' || id === 'concContaSelect') {
            el.innerHTML = state.contas.map(c => `<option value="${c.id}">${c.nome}</option>`).join('');
        }

        if (id === 'entryCentroCusto') {
            const leaves = state.centrosCusto.filter(c => isLeaf(c, state.centrosCusto));
            el.innerHTML = leaves.map(c => `<option value="${c.id}">${c.codigo} - ${c.nome}</option>`).join('');
        }

        if (id === 'entryForma') {
            el.innerHTML = state.formasPagamento.map(f => `<option value="${f.nome}">${f.nome}</option>`).join('');
        }

        if (id === 'planoParentId') {
            const options = state.categorias
                .filter(c => (c.codigo.split('.').length < 4))
                .map(c => `<option value="${c.id}" data-code="${c.codigo}">${c.codigo} - ${c.nome}</option>`);
            el.innerHTML = '<option value="">Nenhum (Grau 1)</option>' + options.join('');
        }

        if (id === 'custoParentId') {
            const options = state.centrosCusto
                .filter(c => !c.parent_id)
                .map(c => `<option value="${c.id}" data-code="${c.codigo}">${c.codigo} - ${c.nome}</option>`);
            el.innerHTML = '<option value="">Nenhum (Grupo Principal)</option>' + options.join('');
        }

        if (id === 'filterFornecedorPagar') {
            const options = state.fornecedores.map(f => `<option value="${f.nome}">${f.nome}</option>`);
            el.innerHTML = '<option value="">Todos os Fornecedores</option>' + options.join('');
        }
        if (id === 'filterClienteReceber') {
            const options = (state.clientes || []).map(c => `<option value="${c.nome}">${c.nome}</option>`);
            el.innerHTML = '<option value="">Todos os Clientes</option>' + options.join('');
        }
        if (id === 'filterCCPagar') {
            const options = state.centrosCusto.map(c => `<option value="${c.id}">${c.codigo} - ${c.nome}</option>`);
            el.innerHTML = '<option value="">Todos os Centros</option>' + options.join('');
        }
    });

    const datalist = document.getElementById('fornecedoresDatalist');
    if (datalist) {
        datalist.innerHTML = state.fornecedores.map(f => `<option value="${f.nome}">`).join('');
    }

    const clientesDatalist = document.getElementById('clientesDatalist');
    if (clientesDatalist) {
        clientesDatalist.innerHTML = state.clientes.map(f => `<option value="${f.nome}">`).join('');
    }

    populateFhistEntidadesSelect();

    const receberFormaSelect = document.getElementById('receberFormaPagamento');
    if (receberFormaSelect) {
        receberFormaSelect.innerHTML = (state.formasPagamento || []).map(f => `<option value="${f.nome}">${f.nome}</option>`).join('');
    }

    const receberTipoNotaSelect = document.getElementById('receberTipoNota');
    if (receberTipoNotaSelect) {
        receberTipoNotaSelect.innerHTML = (state.especiesNota || []).map(e => `<option value="${e.nome}">${e.nome}</option>`).join('');
    }
}

function openModal(id) {
    const el = document.getElementById(id);
    if (el) {
        el.classList.add('active');
        if (window.lucide) lucide.createIcons();
    }
}
window.openModal = openModal;

function closeModal(id) {
    const el = document.getElementById(id);
    if (el) el.classList.remove('active');
}
window.closeModal = closeModal;

function showToast(msg, type) {
    const t = document.createElement('div');
    t.className = `toast active ${type}`;
    t.innerHTML = `<i data-lucide="${type === 'success' ? 'check' : 'alert-circle'}"></i> <span>${msg}</span>`;
    document.body.appendChild(t);
    setTimeout(() => { t.classList.remove('active'); setTimeout(() => t.remove(), 400); }, 3000);
    if (window.lucide) lucide.createIcons();
}

function handleSort(tipo, key) {
    const s = state.sort[tipo];
    if (s.key === key) s.dir = s.dir === 'asc' ? 'desc' : 'asc';
    else { s.key = key; s.dir = 'asc'; }
    renderLancamentos(tipo);
}

function sortFinancial(tipo, key) { handleSort(tipo, key); }

function filterFinancial(tipo, val) {
    if (!state.filtros[tipo]) return;
    state.filtros[tipo].busca = val || '';
    renderLancamentos(tipo);
}
window.filterFinancial = filterFinancial;

function filterFornecedor(tipo, val) {
    if (!state.filtros[tipo]) return;
    state.filtros[tipo].fornecedor = val || '';
    renderLancamentos(tipo);
}
window.filterFornecedor = filterFornecedor;

async function filterStatus(tipo, val) {
    state.filtros[tipo].status = val;
    
    // Se o usuário solicitou ver contas PAGAS ou TODOS e ainda não carregamos itens pagos no estado:
    const needsFetch = (val === 'PAGO' || val === '' || val === 'TODOS') && state.lancamentos.every(l => l.status !== 'PAGO');
    if (needsFetch && supabaseClient) {
        if (typeof window.showLoader === 'function') window.showLoader();
        try {
            let query = supabaseClient.from('fin_lancamentos').select('*').order('data_vencimento', { ascending: false });
            if (val === 'PAGO') {
                query = query.eq('status', 'PAGO').limit(2000);
            } else {
                query = query.limit(2000);
            }
            const { data } = await query;
            if (data && data.length > 0) {
                const existingIds = new Set(state.lancamentos.map(l => l.id));
                const newItems = data.filter(d => !existingIds.has(d.id));
                state.lancamentos = [...state.lancamentos, ...newItems];
            }
        } catch (e) {
            console.error("❌ Erro ao buscar lançamentos por status sob demanda:", e);
        } finally {
            if (typeof window.hideLoader === 'function') window.hideLoader();
        }
    }
    
    renderLancamentos(tipo);
}

function filterByCategory(tipo, val) {
    state.filtros[tipo].categoria = val;
    renderLancamentos(tipo);
}

window.handlePeriodoFilterChange = function(tipo) {
    const selTipo = document.getElementById(`filterPeriodoTipo${tipo === 'PAGAR' ? 'Pagar' : 'Receber'}`);
    if (selTipo && state.filtros[tipo]) {
        state.filtros[tipo].periodoTipo = selTipo.value;
        renderLancamentos(tipo);
    }
};

window.handlePeriodoSelectChange = function(tipo, val) {
    if (!state.filtros[tipo]) return;
    state.filtros[tipo].periodo = val;
    const customDiv = document.getElementById(`filterCustomDates${tipo === 'PAGAR' ? 'Pagar' : 'Receber'}`);
    if (customDiv) {
        customDiv.style.display = val === 'custom' ? 'flex' : 'none';
    }
    if (val !== 'custom') {
        state.filtros[tipo].dataIni = '';
        state.filtros[tipo].dataFim = '';
        renderLancamentos(tipo);
    }
};

window.handleCustomDateChange = function(tipo) {
    if (!state.filtros[tipo]) return;
    const sfx = tipo === 'PAGAR' ? 'Pagar' : 'Receber';
    state.filtros[tipo].dataIni = document.getElementById(`filterDataIni${sfx}`)?.value || '';
    state.filtros[tipo].dataFim = document.getElementById(`filterDataFim${sfx}`)?.value || '';
    renderLancamentos(tipo);
};

function clearFilters(tipo) {
    state.filtros[tipo] = { status: '', busca: '', fornecedor: '', categoria: '', origem: '', periodoTipo: 'VENCIMENTO', periodo: '', dataIni: '', dataFim: '' };

    // Reset inputs
    if (tipo === 'PAGAR') {
        if (document.getElementById('pagarSearch')) document.getElementById('pagarSearch').value = '';
        if (document.getElementById('filterStatusPagar')) document.getElementById('filterStatusPagar').value = '';
        if (document.getElementById('filterFornecedorPagar')) document.getElementById('filterFornecedorPagar').value = '';
        if (document.getElementById('filterCCPagar')) document.getElementById('filterCCPagar').value = '';
        if (document.getElementById('filterOrigemPagar')) document.getElementById('filterOrigemPagar').value = '';
        if (document.getElementById('filterPeriodoTipoPagar')) document.getElementById('filterPeriodoTipoPagar').value = 'VENCIMENTO';
        if (document.getElementById('filterPeriodoPagar')) document.getElementById('filterPeriodoPagar').value = '';
        if (document.getElementById('filterCustomDatesPagar')) document.getElementById('filterCustomDatesPagar').style.display = 'none';
        if (document.getElementById('filterDataIniPagar')) document.getElementById('filterDataIniPagar').value = '';
        if (document.getElementById('filterDataFimPagar')) document.getElementById('filterDataFimPagar').value = '';
    } else {
        if (document.getElementById('receberSearch')) document.getElementById('receberSearch').value = '';
        if (document.getElementById('filterStatusReceber')) document.getElementById('filterStatusReceber').value = '';
        if (document.getElementById('filterClienteReceber')) document.getElementById('filterClienteReceber').value = '';
        if (document.getElementById('filterPeriodoTipoReceber')) document.getElementById('filterPeriodoTipoReceber').value = 'VENCIMENTO';
        if (document.getElementById('filterPeriodoReceber')) document.getElementById('filterPeriodoReceber').value = '';
        if (document.getElementById('filterCustomDatesReceber')) document.getElementById('filterCustomDatesReceber').style.display = 'none';
        if (document.getElementById('filterDataIniReceber')) document.getElementById('filterDataIniReceber').value = '';
        if (document.getElementById('filterDataFimReceber')) document.getElementById('filterDataFimReceber').value = '';
    }

    renderLancamentos(tipo);
}

// --- LÓGICA DE ITENS DINÂMICOS (Inspirado no módulo Compras) ---

window.addFinItemRow = function(data = null, shouldFocus = false) {
    const container = document.getElementById('itemsContainer');
    const rowId = 'row-' + Date.now() + Math.random().toString(36).substr(2, 5);

    const row = document.createElement('div');
    row.className = 'item-row-v2';
    row.id = rowId;

    const veicId = data ? (data.veiculo_id || data.vinculo_veiculo_id || '') : '';
    const vObj = veicId ? (state.veiculosMap[veicId] || (state.veiculos || []).find(v => v.id === veicId)) : null;
    const veicPlaca = vObj ? vObj.placa : (data && data.placa ? data.placa : '');

    row.innerHTML = `
        <input type="hidden" class="item-tipo" value="SERVICO">

        <!-- Linha principal: descrição | qtd | valor | total | placa | lixeira -->
        <div class="item-main-row">
            <div class="item-desc-wrap">
                <i data-lucide="search" class="item-search-icon"></i>
                <input type="text" class="financeiro-input item-desc" value="${data ? (data.descricao || '') : ''}" placeholder="Descrição do item..." required>
            </div>
            <input type="number" class="financeiro-input item-qtd" value="${data && data.quantidade !== undefined && data.quantidade !== null ? data.quantidade : ''}" step="any" oninput="calculateFinTotal()" onchange="calculateFinTotal()" placeholder="Qtd" title="Quantidade">
            <input type="number" class="financeiro-input item-unit" value="${data && data.valor_unitario !== undefined && data.valor_unitario !== null ? data.valor_unitario : ''}" step="any" oninput="calculateFinTotal()" onchange="calculateFinTotal()" placeholder="Vlr. Unitário" title="Valor Unitário">
            <input type="text" class="financeiro-input item-total item-total-display" value="R$ 0,00" readonly title="Total do Item">
            <div class="item-veiculo-wrap autocomplete-wrapper">
                <i data-lucide="truck" class="item-veiculo-icon"></i>
                <input type="text" class="financeiro-input item-veiculo-search" placeholder="Placa..." value="${veicPlaca}" oninput="handleFinVeiculoSearch(this)" onfocus="handleFinVeiculoSearch(this)" onkeydown="handleFinAutocompleteKeydown(event, this)" autocomplete="off" title="Vincular Placa do Veículo (Frota)">
                <input type="hidden" class="item-veiculo-id" value="${veicId}">
                <div class="autocomplete-results"></div>
            </div>
            <button type="button" class="btn-remove" onclick="removeFinRow('${rowId}')" title="Excluir Item">
                <i data-lucide="trash-2"></i>
            </button>
        </div>
    `;

    container.appendChild(row);
    if (window.lucide) lucide.createIcons();
    calculateFinTotal();

    if (shouldFocus) {
        setTimeout(() => {
            row.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            const descInput = row.querySelector('.item-desc');
            if (descInput) descInput.focus();
        }, 40);
    }
};

window.handleFinVeiculoSearch = function(input) {
    const wrapper = input.closest('.item-veiculo-wrap');
    if (!wrapper) return;
    const resultsContainer = wrapper.querySelector('.autocomplete-results');
    const hiddenId = wrapper.querySelector('.item-veiculo-id');
    const rawVal = input.value || '';
    const query = rawVal.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

    if (!rawVal.trim()) {
        hiddenId.value = '';
    }

    const veics = state.veiculos || [];
    const filtered = query.length === 0
        ? veics.slice(0, 15)
        : veics.filter(v => {
            const p = (v.placa || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
            const m = (v.modelo || '').toUpperCase();
            return p.includes(query) || m.includes(rawVal.trim().toUpperCase());
        }).slice(0, 20);

    if (filtered.length === 0) {
        resultsContainer.innerHTML = `
            <div class="autocomplete-item" style="color: #94a3b8; font-style: italic; cursor: default; padding: 0.6rem 0.8rem;">
                Nenhum veículo encontrado
            </div>
        `;
        resultsContainer.style.display = 'block';
        return;
    }

    resultsContainer.innerHTML = filtered.map(v => `
        <div class="autocomplete-item" onclick="selectFinVeiculo('${v.id}', '${v.placa}', this)" style="padding: 0.55rem 0.8rem; cursor: pointer;">
            <span class="prod-name" style="display:flex; align-items:center; gap:6px;">
                <i data-lucide="truck" style="width:12px; height:12px; color:#0284c7;"></i>
                <span style="font-family:'JetBrains Mono', monospace; font-weight:800; font-size:0.8rem;">${v.placa}</span>
            </span>
            <span class="prod-meta" style="color: #64748b; font-size: 0.65rem; margin-top: 1px;">${v.modelo || 'Sem modelo'}${v.marca ? ' • ' + v.marca : ''}</span>
        </div>
    `).join('');

    resultsContainer.style.display = 'block';
    if (window.lucide) lucide.createIcons();
};

window.selectFinVeiculo = function(id, placa, itemEl) {
    const wrapper = itemEl.closest('.item-veiculo-wrap');
    if (!wrapper) return;
    const searchInput = wrapper.querySelector('.item-veiculo-search');
    const hiddenId = wrapper.querySelector('.item-veiculo-id');
    const resultsContainer = wrapper.querySelector('.autocomplete-results');

    if (hiddenId) hiddenId.value = id;
    if (searchInput) searchInput.value = placa;
    if (resultsContainer) resultsContainer.style.display = 'none';
};

window.handleFinFormaPgtoChange = function(forma) {
    const isCheque = (forma || '').toUpperCase() === 'CHEQUE';
    const wrapper = document.getElementById('chequeFieldsWrapper');
    const contaSelect = document.getElementById('entryContaBancaria');
    const numChequeInput = document.getElementById('entryNumCheque');
    const qtdInput = document.getElementById('qtdParcelas');
    const qtd = parseInt(qtdInput ? qtdInput.value : 1) || 1;

    // Se for cheque E parcela única (qtd <= 1), exibe os campos no topo.
    // Se for parcelado (qtd > 1), o vínculo de banco e número do cheque é feito diretamente em cada parcela!
    if (wrapper) {
        wrapper.style.display = (isCheque && qtd <= 1) ? 'grid' : 'none';
    }

    if (contaSelect) {
        contaSelect.required = isCheque && qtd <= 1;
        if (!isCheque) {
            contaSelect.value = '';
        } else if (state.contas && state.contas.length > 0) {
            if (contaSelect.options.length <= 1) {
                contaSelect.innerHTML = '<option value="">Selecione a conta bancária...</option>' + 
                    state.contas.map(c => `<option value="${c.id}">${c.nome}</option>`).join('');
            }
        }
    }

    if (numChequeInput) {
        numChequeInput.required = isCheque && qtd <= 1;
        if (!isCheque) numChequeInput.value = '';
    }

    // Se o lançamento for parcelado, regenera/atualiza parcelas com os campos adequados
    if (typeof window.generateInstallmentFields === 'function') {
        window.generateInstallmentFields();
    }
};

function setItemTipo(rowId, tipo, btn) {
    // Mantido por compatibilidade
}

// Helper universal para parse numérico aceitando formato pt-BR (vírgula e ponto)
function parseFinNumber(val) {
    if (val === null || val === undefined) return 0;
    if (typeof val === 'number') return isNaN(val) ? 0 : val;
    let s = String(val).trim();
    if (!s) return 0;
    // Se tiver tanto '.' quanto ',', remove os pontos de milhar e substitui a vírgula por ponto
    if (s.includes('.') && s.includes(',')) {
        s = s.replace(/\./g, '').replace(',', '.');
    } else if (s.includes(',')) {
        s = s.replace(',', '.');
    }
    const num = parseFloat(s);
    return isNaN(num) ? 0 : num;
}

/**
 * 📦 GERAÇÃO DINÂMICA E REDISTRIBUIÇÃO INTELIGENTE DE PARCELAS
 */
window.updateInstallmentsSummary = function() {
    const wrapper = document.getElementById('installmentsWrapper');
    if (!wrapper || wrapper.style.display === 'none') return true;

    // Obtém o total diretamente pela função pura getFinTotalAmount sem disparar recálculos
    const totalLancamento = typeof window.getFinTotalAmount === 'function' ? window.getFinTotalAmount() : 0;
    const parcRows = document.querySelectorAll('#installmentsContainer .installment-row');
    if (parcRows.length === 0) return true;

    let somaParcelas = 0;
    parcRows.forEach(row => {
        const inp = row.querySelector('.parc-val');
        if (inp) somaParcelas += parseFinNumber(inp.value);
    });

    somaParcelas = Math.round(somaParcelas * 100) / 100;
    const totalArredondado = Math.round(totalLancamento * 100) / 100;
    const diff = Math.round((somaParcelas - totalArredondado) * 100) / 100;

    const totalDisplay = document.getElementById('installmentsTotalDisplay');
    if (totalDisplay) {
        totalDisplay.innerText = somaParcelas.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    }

    const badge = document.getElementById('installmentsDiffBadge');
    if (badge) {
        if (Math.abs(diff) < 0.01) {
            badge.style.background = 'rgba(16, 185, 129, 0.12)';
            badge.style.color = '#10b981';
            badge.style.borderColor = 'rgba(16, 185, 129, 0.3)';
            badge.innerHTML = `<svg style="width:14px;height:14px;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg> <span>Valores batem 100%</span>`;
        } else if (diff > 0) {
            const sobra = diff.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
            badge.style.background = 'rgba(239, 68, 68, 0.15)';
            badge.style.color = '#ef4444';
            badge.style.borderColor = 'rgba(239, 68, 68, 0.35)';
            badge.innerHTML = `<svg style="width:14px;height:14px;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg> <span>Excesso de +${sobra}</span>`;
        } else {
            const falta = Math.abs(diff).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
            badge.style.background = 'rgba(245, 158, 11, 0.15)';
            badge.style.color = '#f59e0b';
            badge.style.borderColor = 'rgba(245, 158, 11, 0.35)';
            badge.innerHTML = `<svg style="width:14px;height:14px;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg> <span>Faltam -${falta}</span>`;
        }
    }

    return Math.abs(diff) < 0.01;
};

window.onInstallmentValueChange = function(changedIndex) {
    const totalNota = typeof window.getFinTotalAmount === 'function' ? window.getFinTotalAmount() : 0;
    const parcRows = Array.from(document.querySelectorAll('#installmentsContainer .installment-row'));
    const totalParcs = parcRows.length;
    if (totalParcs <= 1) return updateInstallmentsSummary();

    // 1. Somar os valores das parcelas até a modificada (incluindo ela)
    let somaFixada = 0;
    for (let i = 0; i <= changedIndex; i++) {
        const valInput = parcRows[i].querySelector('.parc-val');
        somaFixada += parseFinNumber(valInput?.value);
    }

    // 2. Identificar parcelas posteriores em aberto vs quitadas
    const openPosteriores = [];
    for (let i = changedIndex + 1; i < totalParcs; i++) {
        const isPaid = parcRows[i].getAttribute('data-paid') === 'true';
        if (isPaid) {
            const valInput = parcRows[i].querySelector('.parc-val');
            somaFixada += parseFinNumber(valInput?.value);
        } else {
            openPosteriores.push(parcRows[i]);
        }
    }

    const saldoRestante = Math.max(0, Math.round((totalNota - somaFixada) * 100) / 100);

    // 3. Se houver parcelas posteriores em aberto, divide o saldo restante entre elas
    if (openPosteriores.length > 0) {
        let centavosRestantes = Math.round(saldoRestante * 100);
        const baseCentavos = Math.floor(centavosRestantes / openPosteriores.length);
        let restoCentavos = centavosRestantes % openPosteriores.length;

        openPosteriores.forEach(row => {
            let parcelaCentavos = baseCentavos;
            if (restoCentavos > 0) {
                parcelaCentavos += 1;
                restoCentavos--;
            }
            const valInput = row.querySelector('.parc-val');
            if (valInput) {
                valInput.value = (parcelaCentavos / 100).toFixed(2);
            }
        });
    }

    updateInstallmentsSummary();
};

window.rebalanceInstallments = function(quiet = false) {
    const totalNota = typeof window.getFinTotalAmount === 'function' ? window.getFinTotalAmount() : 0;
    const parcRows = Array.from(document.querySelectorAll('#installmentsContainer .installment-row'));
    const totalParcs = parcRows.length;
    if (totalParcs <= 0) return;

    let paidTotalCentavos = 0;
    const openRows = [];

    parcRows.forEach(row => {
        const isPaid = row.getAttribute('data-paid') === 'true';
        if (isPaid) {
            const valInput = row.querySelector('.parc-val');
            const val = parseFinNumber(valInput?.value) || 0;
            paidTotalCentavos += Math.round(val * 100);
        } else {
            openRows.push(row);
        }
    });

    if (openRows.length === 0) {
        if (!quiet && typeof showToast === 'function') {
            showToast('Todas as parcelas deste lançamento já estão quitadas.', 'info');
        }
        updateInstallmentsSummary();
        return;
    }

    const totalCentavos = Math.round(totalNota * 100);
    const remainingCentavos = totalCentavos - paidTotalCentavos;

    if (remainingCentavos < 0) {
        const paidTotalStr = (paidTotalCentavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
        const totalNotaStr = totalNota.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
        if (typeof showToast === 'function') {
            showToast(`O valor já pago (${paidTotalStr}) é maior que o valor total da nota (${totalNotaStr}).`, 'error');
        }
        updateInstallmentsSummary();
        return;
    }

    const baseCentavos = Math.floor(remainingCentavos / openRows.length);
    let restoCentavos = remainingCentavos % openRows.length;

    openRows.forEach(row => {
        let parcelaCentavos = baseCentavos;
        if (restoCentavos > 0) {
            parcelaCentavos += 1;
            restoCentavos--;
        }
        const valInput = row.querySelector('.parc-val');
        if (valInput) {
            valInput.value = (parcelaCentavos / 100).toFixed(2);
        }
    });

    updateInstallmentsSummary();
    if (!quiet && typeof showToast === 'function') {
        showToast('Parcelas em aberto reequilibradas com sucesso!', 'success');
    }
};

function calculateInstallmentDate(firstDateStr, index, intervalDays, fixarMesmoDia) {
    if (index === 0) return firstDateStr || '';
    if (!firstDateStr) return '';
    const parts = firstDateStr.split('-').map(Number);
    if (parts.length !== 3 || parts.some(isNaN)) return firstDateStr;
    const [y, m, d] = parts;
    if (fixarMesmoDia) {
        const totalMonths = (m - 1) + index;
        const targetYear = y + Math.floor(totalMonths / 12);
        const targetMonth = ((totalMonths % 12) + 12) % 12;
        const daysInMonth = new Date(targetYear, targetMonth + 1, 0).getDate();
        const clampedDay = Math.min(d, daysInMonth);
        return `${targetYear}-${String(targetMonth + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
    } else {
        const baseDate = new Date(y, m - 1, d);
        baseDate.setDate(baseDate.getDate() + (index * intervalDays));
        const targetYear = baseDate.getFullYear();
        const targetMonth = baseDate.getMonth() + 1;
        const targetDay = baseDate.getDate();
        return `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(targetDay).padStart(2, '0')}`;
    }
}
window.calculateInstallmentDate = calculateInstallmentDate;

window.onInstallmentDateChange = function(changedIndex) {
    const parcRows = Array.from(document.querySelectorAll('#installmentsContainer .installment-row'));
    if (!parcRows[changedIndex]) return;

    const changedInput = parcRows[changedIndex].querySelector('.parc-date');
    if (!changedInput || !changedInput.value) return;

    const intervalInput = document.getElementById('intervaloPrazoDias');
    const intervalDays = parseInt(intervalInput ? intervalInput.value : 30) || 30;
    const chk = document.getElementById('chkFixarMesmoDia');
    const fixarMesmoDia = chk ? chk.checked : false;

    // Se alterou a primeira parcela (#1), sincroniza o vencimento do cabeçalho e cascateia
    if (changedIndex === 0) {
        const topVenc = document.getElementById('entryVencimento');
        if (topVenc) topVenc.value = changedInput.value;

        for (let i = 1; i < parcRows.length; i++) {
            const nextDateStr = calculateInstallmentDate(changedInput.value, i, intervalDays, fixarMesmoDia);
            const dateInput = parcRows[i].querySelector('.parc-date');
            if (dateInput) {
                dateInput.value = nextDateStr;
            }
        }
    } else {
        // Se o usuário editar manualmente qualquer parcela após a primeira (#2, #3...),
        // desmarca a opção 'Fixar mesmo dia' para permitir a customização livre dessa parcela.
        if (chk && chk.checked) {
            chk.checked = false;
        }
    }
};

window.onTopVencimentoChange = function() {
    const topVenc = document.getElementById('entryVencimento')?.value;
    if (!topVenc) return;
    const parcRows = Array.from(document.querySelectorAll('#installmentsContainer .installment-row'));
    if (parcRows.length === 0) {
        if (typeof window.generateInstallmentFields === 'function') window.generateInstallmentFields();
        return;
    }

    const intervalInput = document.getElementById('intervaloPrazoDias');
    const intervalDays = parseInt(intervalInput ? intervalInput.value : 30) || 30;
    const fixarMesmoDia = document.getElementById('chkFixarMesmoDia')?.checked || false;

    parcRows.forEach((row, idx) => {
        if (row.getAttribute('data-paid') === 'true') return; // Não altera vencimento de parcelas já pagas
        const dateInput = row.querySelector('.parc-date');
        if (dateInput) {
            dateInput.value = calculateInstallmentDate(topVenc, idx, intervalDays, fixarMesmoDia);
        }
    });
};

window.onIntervaloPrazoChange = function() {
    const parcRows = Array.from(document.querySelectorAll('#installmentsContainer .installment-row'));
    if (parcRows.length <= 1) return;
    const firstDateInput = parcRows[0].querySelector('.parc-date');
    const firstDate = firstDateInput?.value || document.getElementById('entryVencimento')?.value;
    if (!firstDate) return;

    const intervalInput = document.getElementById('intervaloPrazoDias');
    const intervalDays = parseInt(intervalInput ? intervalInput.value : 30) || 30;
    const fixarMesmoDia = document.getElementById('chkFixarMesmoDia')?.checked || false;

    for (let i = 1; i < parcRows.length; i++) {
        if (parcRows[i].getAttribute('data-paid') === 'true') continue; // Pula parcelas já pagas
        const dateInput = parcRows[i].querySelector('.parc-date');
        if (dateInput) {
            dateInput.value = calculateInstallmentDate(firstDate, i, intervalDays, fixarMesmoDia);
        }
    }
};

window.onFixarMesmoDiaToggle = function(checked) {
    const parcRows = Array.from(document.querySelectorAll('#installmentsContainer .installment-row'));
    if (parcRows.length <= 1) return;
    const firstDateInput = parcRows[0].querySelector('.parc-date');
    const firstDate = firstDateInput?.value || document.getElementById('entryVencimento')?.value;
    if (!firstDate) return;

    const intervalInput = document.getElementById('intervaloPrazoDias');
    const intervalDays = parseInt(intervalInput ? intervalInput.value : 30) || 30;

    for (let i = 1; i < parcRows.length; i++) {
        if (parcRows[i].getAttribute('data-paid') === 'true') continue; // Pula parcelas já pagas
        const dateInput = parcRows[i].querySelector('.parc-date');
        if (dateInput) {
            dateInput.value = calculateInstallmentDate(firstDate, i, intervalDays, checked);
        }
    }
};

window.generateInstallmentFields = function(forcedTotal = null) {
    const qtdInput = document.getElementById('qtdParcelas');
    let qtd = parseInt(qtdInput ? qtdInput.value : 1) || 1;
    const wrapper = document.getElementById('installmentsWrapper');
    const container = document.getElementById('installmentsContainer');
    const firstDate = document.getElementById('entryVencimento')?.value;
    const total = forcedTotal !== null ? forcedTotal : (typeof window.getFinTotalAmount === 'function' ? window.getFinTotalAmount() : 0);
    const prazoGroup = document.getElementById('prazoDiasGroup');
    const intervalInput = document.getElementById('intervaloPrazoDias');
    const intervalDays = parseInt(intervalInput ? intervalInput.value : 30) || 30;
    const fixarMesmoDia = document.getElementById('chkFixarMesmoDia')?.checked || false;

    const formaVal = document.getElementById('entryForma')?.value || '';
    const isCheque = formaVal.toUpperCase() === 'CHEQUE';
    const chequeWrapper = document.getElementById('chequeFieldsWrapper');
    const contaSelect = document.getElementById('entryContaBancaria');
    const numChequeInput = document.getElementById('entryNumCheque');

    // Sincroniza a exibição dos campos de cheque do cabeçalho
    if (chequeWrapper) {
        chequeWrapper.style.display = (isCheque && qtd <= 1) ? 'grid' : 'none';
    }
    if (contaSelect) {
        contaSelect.required = isCheque && qtd <= 1;
    }
    if (numChequeInput) {
        numChequeInput.required = isCheque && qtd <= 1;
    }

    // 1. Verificação de parcelas pagas existentes no container
    const existingRows = container ? Array.from(container.querySelectorAll('.installment-row')) : [];
    const paidRows = existingRows.filter(r => r.getAttribute('data-paid') === 'true');
    const minPaid = paidRows.length;

    // Se o usuário tentar reduzir abaixo da quantidade de parcelas já quitadas, bloqueia e restaura
    if (minPaid > 0 && qtd < minPaid) {
        if (qtdInput) qtdInput.value = minPaid;
        qtd = minPaid;
        if (typeof showToast === 'function') {
            showToast(`Não é possível reduzir para menos de ${minPaid} parcela(s), pois já existem parcelas quitadas.`, 'warning');
        }
    }

    if (qtd <= 1 && minPaid === 0) {
        if (wrapper) wrapper.style.display = 'none';
        if (prazoGroup) prazoGroup.style.display = 'none';
        if (container) container.innerHTML = '';
        return;
    }

    if (prazoGroup) prazoGroup.style.display = 'block';
    if (wrapper) wrapper.style.display = 'block';

    // Atualiza o cabeçalho das colunas das parcelas
    const headerLabels = document.getElementById('installmentsHeaderLabels');
    if (headerLabels) {
        if (isCheque) {
            headerLabels.style.gridTemplateColumns = '45px 1.1fr 1fr 1.3fr 1fr';
            headerLabels.style.gap = '0.8rem';
            headerLabels.innerHTML = `
                <div>Nº</div>
                <div>Data de Vencimento</div>
                <div>Valor da Parcela</div>
                <div>Conta Bancária (Emissão) <span style="color:#ef4444;">*</span></div>
                <div>Nº do Cheque <span style="color:#ef4444;">*</span></div>
            `;
        } else {
            headerLabels.style.gridTemplateColumns = '70px 1.1fr 1fr';
            headerLabels.style.gap = '1rem';
            headerLabels.innerHTML = `
                <div>Nº</div>
                <div>Data de Vencimento</div>
                <div>Valor da Parcela</div>
            `;
        }
    }

    const currentCount = existingRows.length;

    // 2. Se já existirem parcelas carregadas no container (edição ou já iniciadas):
    if (currentCount > 0) {
        if (currentCount === qtd) {
            // Mesma quantidade: apenas atualiza o resumo sem sobrescrever valores editados pelo usuário
            updateInstallmentsSummary();
            return;
        }

        if (qtd > currentCount) {
            // AUMENTOU parcelas: Preserva 100% das existentes (bloqueadas e abertas) e adiciona apenas as novas
            let defaultContaId = contaSelect?.value || '';
            if (!defaultContaId && state.contas && state.contas.length > 0) {
                defaultContaId = state.contas[0].id;
            }
            const contasOptionsHtml = (state.contas || []).map(c => 
                `<option value="${c.id}" ${c.id === defaultContaId ? 'selected' : ''}>${c.nome}</option>`
            ).join('');

            const baseChequeNumRaw = (document.getElementById('entryNumCheque')?.value || '').trim();
            const baseChequeInt = parseInt(baseChequeNumRaw);

            // Data base para cálculo sequencial: usa a primeira parcela existente ou vencimento do cabeçalho
            const firstRowDateInput = existingRows[0]?.querySelector('.parc-date');
            const baseDateStr = firstRowDateInput?.value || firstDate || new Date().toISOString().split('T')[0];

            for (let i = currentCount; i < qtd; i++) {
                const dateStr = calculateInstallmentDate(baseDateStr, i, intervalDays, fixarMesmoDia);

                let sugeridoCheque = '';
                if (isCheque) {
                    if (!isNaN(baseChequeInt) && String(baseChequeInt) === baseChequeNumRaw) {
                        sugeridoCheque = String(baseChequeInt + i);
                    } else if (baseChequeNumRaw) {
                        sugeridoCheque = `${baseChequeNumRaw}-${i + 1}`;
                    }
                }

                const row = document.createElement('div');
                row.className = 'installment-row';
                row.dataset.index = i;
                row.setAttribute('data-paid', 'false');
                row.style = isCheque 
                    ? "display: grid; grid-template-columns: 45px 1.1fr 1fr 1.3fr 1fr; gap: 0.8rem; margin-bottom: 0.6rem; align-items: center; background: rgba(255,255,255,0.03); padding: 0.65rem 0.8rem; border-radius: 8px; border: 1px solid rgba(255,255,255,0.05); transition: border-color 0.2s;"
                    : "display: grid; grid-template-columns: 70px 1.1fr 1fr; gap: 1rem; margin-bottom: 0.6rem; align-items: center; background: rgba(255,255,255,0.03); padding: 0.65rem 0.8rem; border-radius: 8px; border: 1px solid rgba(255,255,255,0.05); transition: border-color 0.2s;";

                row.innerHTML = `
                    <div style="font-weight: 800; color: #818cf8; font-size: 0.85rem; padding-left: 4px;">#${i + 1}</div>
                    <div class="input-group" style="margin:0;">
                        <input type="date" class="financeiro-input parc-date" value="${dateStr}"
                            oninput="window.onInstallmentDateChange(${i})" onchange="window.onInstallmentDateChange(${i})">
                    </div>
                    <div class="input-group" style="margin:0;">
                        <input type="text" inputmode="decimal" class="financeiro-input parc-val" value="0.00"
                            placeholder="0,00"
                            oninput="window.onInstallmentValueChange(${i})" onchange="window.onInstallmentValueChange(${i})">
                    </div>
                    ${isCheque ? `
                    <div class="input-group" style="margin:0;">
                        <select class="financeiro-input parc-conta" title="Conta bancária de emissão do cheque da parcela #${i + 1}" required>
                            <option value="">Selecione a conta...</option>
                            ${contasOptionsHtml}
                        </select>
                    </div>
                    <div class="input-group" style="margin:0;">
                        <input type="text" class="financeiro-input parc-cheque" value="${sugeridoCheque}" placeholder="Nº Cheque #${i + 1}" title="Número da folha de cheque da parcela #${i + 1}" required>
                    </div>` : ''}
                `;
                container.appendChild(row);
            }

            if (window.lucide && typeof window.lucide.createIcons === 'function') lucide.createIcons();
            if (typeof window.rebalanceInstallments === 'function') {
                window.rebalanceInstallments(true);
            }
            return;
        }

        if (qtd < currentCount) {
            // DIMINUIU parcelas: remove apenas linhas em aberto do final para o início
            const allRows = Array.from(container.querySelectorAll('.installment-row'));
            for (let i = allRows.length - 1; i >= qtd; i--) {
                const r = allRows[i];
                if (r.getAttribute('data-paid') === 'true') {
                    // Nunca remove parcela quitada
                    continue;
                }
                r.remove();
            }

            // Atualiza numeração visual (#1, #2...) e índices das que sobraram
            const remainingRows = Array.from(container.querySelectorAll('.installment-row'));
            remainingRows.forEach((r, idx) => {
                r.dataset.index = idx;
                const numEl = r.querySelector('div:first-child > div');
                if (numEl) numEl.innerText = `#${idx + 1}`;
            });

            if (typeof window.rebalanceInstallments === 'function') {
                window.rebalanceInstallments(true);
            }
            return;
        }
    }

    // 3. Caso não haja parcelas anteriores no container (geração do zero):
    if (container) container.innerHTML = '';

    // Determina a conta padrão a sugerir para as parcelas
    let defaultContaId = contaSelect?.value || '';
    if (!defaultContaId && state.contas && state.contas.length > 0) {
        defaultContaId = state.contas[0].id;
    }

    const contasOptionsHtml = (state.contas || []).map(c => 
        `<option value="${c.id}" ${c.id === defaultContaId ? 'selected' : ''}>${c.nome}</option>`
    ).join('');

    let centavosRestantes = Math.round(total * 100);
    const baseCentavos = Math.floor(centavosRestantes / qtd);
    let restoCentavos = centavosRestantes % qtd;

    const baseDateStr = firstDate || new Date().toISOString().split('T')[0];

    const baseChequeNumRaw = (document.getElementById('entryNumCheque')?.value || '').trim();
    const baseChequeInt = parseInt(baseChequeNumRaw);

    for (let i = 0; i < qtd; i++) {
        const dateStr = calculateInstallmentDate(baseDateStr, i, intervalDays, fixarMesmoDia);

        let parcelaCentavos = baseCentavos;
        if (restoCentavos > 0) {
            parcelaCentavos += 1;
            restoCentavos--;
        }
        const valorParcela = (parcelaCentavos / 100).toFixed(2);

        let sugeridoCheque = '';
        if (isCheque) {
            if (!isNaN(baseChequeInt) && String(baseChequeInt) === baseChequeNumRaw) {
                sugeridoCheque = String(baseChequeInt + i);
            } else if (baseChequeNumRaw) {
                sugeridoCheque = i === 0 ? baseChequeNumRaw : `${baseChequeNumRaw}-${i + 1}`;
            }
        }

        const row = document.createElement('div');
        row.className = 'installment-row';
        row.dataset.index = i;
        row.setAttribute('data-paid', 'false');
        row.style = isCheque 
            ? "display: grid; grid-template-columns: 45px 1.1fr 1fr 1.3fr 1fr; gap: 0.8rem; margin-bottom: 0.6rem; align-items: center; background: rgba(255,255,255,0.03); padding: 0.65rem 0.8rem; border-radius: 8px; border: 1px solid rgba(255,255,255,0.05); transition: border-color 0.2s;"
            : "display: grid; grid-template-columns: 70px 1.1fr 1fr; gap: 1rem; margin-bottom: 0.6rem; align-items: center; background: rgba(255,255,255,0.03); padding: 0.65rem 0.8rem; border-radius: 8px; border: 1px solid rgba(255,255,255,0.05); transition: border-color 0.2s;";

        row.innerHTML = `
            <div style="font-weight: 800; color: #818cf8; font-size: 0.85rem; padding-left: 4px;">#${i + 1}</div>
            <div class="input-group" style="margin:0;">
                <input type="date" class="financeiro-input parc-date" value="${dateStr}"
                    oninput="window.onInstallmentDateChange(${i})" onchange="window.onInstallmentDateChange(${i})">
            </div>
            <div class="input-group" style="margin:0;">
                <input type="text" inputmode="decimal" class="financeiro-input parc-val" value="${valorParcela}"
                    placeholder="0,00"
                    oninput="window.onInstallmentValueChange(${i})" onchange="window.onInstallmentValueChange(${i})">
            </div>
            ${isCheque ? `
            <div class="input-group" style="margin:0;">
                <select class="financeiro-input parc-conta" title="Conta bancária de emissão do cheque da parcela #${i + 1}" required>
                    <option value="">Selecione a conta...</option>
                    ${contasOptionsHtml}
                </select>
            </div>
            <div class="input-group" style="margin:0;">
                <input type="text" class="financeiro-input parc-cheque" value="${sugeridoCheque}" placeholder="Nº Cheque #${i + 1}" title="Número da folha de cheque da parcela #${i + 1}" required>
            </div>` : ''}
        `;
        container.appendChild(row);
    }

    if (window.lucide) lucide.createIcons();
    updateInstallmentsSummary();
};

window.addFinAdditionalRow = function(data = null) {
    const container = document.getElementById('additionalContainer');
    const rowId = 'add-' + Date.now();

    const div = document.createElement('div');
    div.className = 'compact-subrow';
    div.id = rowId;

    div.innerHTML = `
        <input type="text" class="compact-input-desc add-desc" value="${data ? data.descricao : ''}" placeholder="Descrição do Custo Adicional (ex: Frete, Taxa, Seguro...)">
        <input type="number" class="compact-input-val add-val" value="${data ? data.valor : ''}" step="any" oninput="calculateFinTotal()" onchange="calculateFinTotal()" placeholder="0,00" title="Valor do Adicional (+)">
        <button type="button" class="btn-remove-subrow" onclick="removeFinRow('${rowId}')" title="Excluir adicional">
            <i data-lucide="trash-2" style="width: 15px; height: 15px;"></i>
        </button>
    `;
    container.appendChild(div);
    if (window.lucide) lucide.createIcons();
    calculateFinTotal();
};

window.addFinDiscountRow = function(data = null) {
    const container = document.getElementById('discountContainer');
    const rowId = 'desc-' + Date.now() + Math.random().toString(36).substr(2, 4);

    const div = document.createElement('div');
    div.className = 'compact-subrow discount-row';
    div.id = rowId;

    div.innerHTML = `
        <input type="text" class="compact-input-desc discount-desc" value="${data ? data.descricao : ''}" placeholder="Descrição do Desconto (ex: Vale, Adiantamento, Abatimento...)">
        <input type="number" class="compact-input-val discount-val" value="${data ? data.valor : ''}" step="any" oninput="calculateFinTotal()" onchange="calculateFinTotal()" placeholder="0,00" title="Valor do Desconto (-)">
        <button type="button" class="btn-remove-subrow" onclick="removeFinRow('${rowId}')" title="Excluir desconto">
            <i data-lucide="trash-2" style="width: 15px; height: 15px;"></i>
        </button>
    `;
    container.appendChild(div);
    if (window.lucide) lucide.createIcons();
    calculateFinTotal();
};

window.removeFinRow = function(id) {
    const row = document.getElementById(id);
    if (row) row.remove();
    calculateFinTotal();
};

window.getFinTotalAmount = function() {
    let totalItems = 0;
    const parseNum = (val) => parseFinNumber(val);

    // Itens
    document.querySelectorAll('.item-row-v2:not([id^="add-"]):not([id^="desc-"])').forEach(row => {
        const qtdInput = row.querySelector('.item-qtd');
        const unitInput = row.querySelector('.item-unit');
        if (!qtdInput || !unitInput) return;
        totalItems += (parseNum(qtdInput.value) * parseNum(unitInput.value));
    });

    // Adicionais
    let totalAdds = 0;
    document.querySelectorAll('.add-val').forEach(input => {
        totalAdds += parseNum(input.value);
    });

    // Descontos
    let totalDiscounts = 0;
    document.querySelectorAll('.discount-val').forEach(input => {
        totalDiscounts += parseNum(input.value);
    });

    return Math.max(0, totalItems + totalAdds - totalDiscounts);
};

let _isCalculatingFinTotal = false;
window.calculateFinTotal = function(autoRegenerateInstallments = true) {
    let totalItems = 0;
    let countItems = 0;

    const parseNum = (val) => parseFinNumber(val);

    // Itens
    document.querySelectorAll('.item-row-v2:not([id^="add-"]):not([id^="desc-"])').forEach(row => {
        const qtdInput = row.querySelector('.item-qtd');
        const unitInput = row.querySelector('.item-unit');
        const totalDisplay = row.querySelector('.item-total');
        if (!qtdInput || !unitInput) return;

        const qtd = parseNum(qtdInput.value);
        const unit = parseNum(unitInput.value);
        const sub = qtd * unit;
        totalItems += sub;
        countItems++;
        if (totalDisplay) {
            totalDisplay.value = sub.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
        }
    });

    // Adicionais
    let totalAdds = 0;
    let countAdds = 0;
    document.querySelectorAll('.add-val').forEach(input => {
        totalAdds += parseNum(input.value);
        countAdds++;
    });

    // Descontos
    let totalDiscounts = 0;
    let countDiscounts = 0;
    document.querySelectorAll('.discount-val').forEach(input => {
        totalDiscounts += parseNum(input.value);
        countDiscounts++;
    });

    const finalTotal = Math.max(0, totalItems + totalAdds - totalDiscounts);

    const totalEl = document.getElementById('totalVisual');
    if (totalEl) {
        totalEl.innerText = finalTotal.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    }
    const summaryEl = document.getElementById('summaryText');
    if (summaryEl) {
        let summaryParts = [`${countItems} itens`, `${countAdds} adicionais`];
        if (countDiscounts > 0) {
            summaryParts.push(`<span style="color:#ef4444;">${countDiscounts} descontos (- ${totalDiscounts.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })})</span>`);
        }
        summaryEl.innerHTML = summaryParts.join(' + ');
    }

    // Evita recursão infinita
    if (!_isCalculatingFinTotal) {
        _isCalculatingFinTotal = true;
        try {
            const instWrapper = document.getElementById('installmentsWrapper');
            if (instWrapper && instWrapper.style.display !== 'none') {
                const isEditingMode = !!document.getElementById('entryId')?.value;
                const existingRows = document.querySelectorAll('#installmentsContainer .installment-row');
                if (autoRegenerateInstallments && !isEditingMode && existingRows.length === 0) {
                    generateInstallmentFields(finalTotal);
                } else {
                    // Na edição ou quando as parcelas já existem no container,
                    // apenas atualiza o resumo dos totais sem sobrescrever os valores editados pelo usuário
                    updateInstallmentsSummary();
                }
            }
        } finally {
            _isCalculatingFinTotal = false;
        }
    }

    return finalTotal;
};

// A inicialização e os event listeners agora estão unificados no topo do arquivo.

function setupEventListeners() {
    const entryForm = document.getElementById('entryForm');
    const paymentForm = document.getElementById('paymentForm');
    const fornecedorForm = document.getElementById('fornecedorForm');
    const planoForm = document.getElementById('planoForm');
    const custoForm = document.getElementById('custoForm');
    const bankForm = document.getElementById('bankForm');
    const formaForm = document.getElementById('formaForm');
    const especieNotaForm = document.getElementById('especieNotaForm');

    const receberForm = document.getElementById('receberForm');

    if (entryForm) entryForm.addEventListener('submit', handleEntrySubmit);
    if (receberForm) receberForm.addEventListener('submit', handleReceberSubmit);
    if (paymentForm) paymentForm.addEventListener('submit', handlePayment);
    if (fornecedorForm) fornecedorForm.addEventListener('submit', handleFornecedorSubmit);
    if (planoForm) planoForm.addEventListener('submit', handlePlanoSubmit);
    if (custoForm) custoForm.addEventListener('submit', handleCustoSubmit);
    if (bankForm) bankForm.addEventListener('submit', handleBankSubmit);
    if (formaForm) formaForm.addEventListener('submit', handleFormaSubmit);
    if (especieNotaForm) especieNotaForm.addEventListener('submit', handleEspecieNotaSubmit);

    const bulkPaymentForm = document.getElementById('bulkPaymentForm');
    if (bulkPaymentForm) bulkPaymentForm.addEventListener('submit', handleBulkPayment);

    // Listeners em tempo real para Contas a Pagar: Favorecido e Duplicidade de NF
    const elEntryNF = document.getElementById('entryNumNF');
    const elEntrySearch = document.getElementById('entryEntidadeSearch');

    if (elEntryNF) {
        elEntryNF.addEventListener('input', () => {
            if (typeof debounceCheckPagarRealtime === 'function') debounceCheckPagarRealtime();
        });
        elEntryNF.addEventListener('blur', () => {
            if (typeof checkPagarDuplicateRealtime === 'function') checkPagarDuplicateRealtime();
        });
    }

    if (elEntrySearch) {
        elEntrySearch.addEventListener('input', () => {
            if (typeof validateFavorecidoRealtime === 'function') validateFavorecidoRealtime(false);
            if (typeof debounceCheckPagarRealtime === 'function') debounceCheckPagarRealtime();
        });
        elEntrySearch.addEventListener('blur', () => {
            if (typeof validateFavorecidoRealtime === 'function') validateFavorecidoRealtime(true);
            if (typeof checkPagarDuplicateRealtime === 'function') checkPagarDuplicateRealtime();
        });
    }

    // Aplicar máscaras de CPF/CNPJ e Telefone no Fornecedor
    const fDocEl = document.getElementById('fDoc');
    if (fDocEl) applyMask(fDocEl, maskCnpjCpf);
    const fTelEl = document.getElementById('fTel');
    if (fTelEl) applyMask(fTelEl, maskTelefone);

    // Listeners para automação do Receber
    const recData = document.getElementById('receberData');
    const recPrazo = document.getElementById('receberPrazo');
    const recPrevisao = document.getElementById('receberPrevisao');
    if (recData) recData.addEventListener('change', calculateReceberForecast);
    if (recPrazo) recPrazo.addEventListener('input', calculateReceberForecast);
    if (recPrevisao) {
        recPrevisao.addEventListener('input', updateReceberPrevisaoAlert);
        recPrevisao.addEventListener('change', updateReceberPrevisaoAlert);
    }

    document.addEventListener('keydown', (e) => {
        // 1. ESC: Fechar qualquer modal ativo
        if (e.key === 'Escape') {
            const activeModal = document.querySelector('.modal-overlay.active');
            if (activeModal) {
                closeModal(activeModal.id);
            }
        }
        // 2. F2: Abrir o modal de lançamento rápido dependendo da aba ativa
        if (e.key === 'F2') {
            e.preventDefault();
            const tabReceberActive = document.getElementById('tab-receber')?.classList.contains('active');
            const activeBtn = document.querySelector('.tab-item.active');
            const isReceber = tabReceberActive || (activeBtn && activeBtn.getAttribute('onclick')?.includes('receber'));
            
            openEntryModal(isReceber ? 'RECEBER' : 'PAGAR');
        }
        // 3. Ctrl + Enter / Ctrl + Shift + Enter: Salvar (ou Salvar e Continuar) no modal ativo (Pagar ou Receber)
        if (e.ctrlKey && e.key === 'Enter') {
            const receberModal = document.getElementById('receberModal');
            if (receberModal && receberModal.classList.contains('active')) {
                e.preventDefault();
                if (e.shiftKey) {
                    if (!document.getElementById('receberId')?.value) {
                        submitReceberForm(true);
                    }
                    return;
                }
                submitReceberForm(false);
                return;
            }

            const activeModal = document.getElementById('entryModal');
            if (activeModal && activeModal.classList.contains('active')) {
                e.preventDefault();
                if (e.shiftKey) {
                    if (!document.getElementById('entryId')?.value) {
                        submitEntryForm(true);
                    }
                    return;
                }
                submitEntryForm(false);
                return;
            }
        }
        // 4. F4: Adicionar Novo Item dentro do modal de lançamento (#entryModal)
        if (e.key === 'F4' && !e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey) {
            const activeModals = Array.from(document.querySelectorAll('.modal-overlay.active'));
            if (activeModals.length === 1 && activeModals[0].id === 'entryModal') {
                e.preventDefault();
                e.stopImmediatePropagation();
                if (typeof window.addFinItemRow === 'function') {
                    window.addFinItemRow(null, true);
                }
                return;
            }
        }
    });

    // Auto-calculo de total ao abrir/alterar campos? 
}

    async function viewEntry(id) {
    console.log("Visualizando lançamento ID:", id);
    try {
        const l = state.lancamentos.find(item => item.id === id);
        if (!l) {
            console.error("Lançamento não encontrado no estado local:", id);
            return showToast("Lançamento não encontrado.", "error");
        }

        const modal = document.getElementById('viewModal');
        if (!modal) return;

        // Se o lançamento for de COMPRAS ou tiver compra_id, podemos recuperar dados originais da nota se estiverem ausentes
        let compraData = null;
        let especieNomeComp = null;
        let formaPgtoNomeComp = null;

        if (l.compra_id || l.origem_modulo === 'COMPRAS') {
            try {
                if (l.compra_id) {
                    const { data: compRes } = await supabaseClient
                        .from('compras')
                        .select('*')
                        .eq('id', l.compra_id)
                        .maybeSingle();
                    if (compRes) {
                        compraData = compRes;

                        if (compRes.especie_id) {
                            const { data: espRes } = await supabaseClient
                                .from('especies_nota')
                                .select('nome')
                                .eq('id', compRes.especie_id)
                                .maybeSingle();
                            if (espRes && espRes.nome) especieNomeComp = espRes.nome;
                        }

                        if (compRes.forma_pagamento_id) {
                            const { data: pgtoRes } = await supabaseClient
                                .from('formas_pagamento')
                                .select('nome')
                                .eq('id', compRes.forma_pagamento_id)
                                .maybeSingle();
                            if (pgtoRes && pgtoRes.nome) formaPgtoNomeComp = pgtoRes.nome;
                        }
                    }
                }
            } catch (cErr) {
                console.warn("Aviso ao carregar dados da compra vinculada:", cErr);
            }
        }

        // 1. Código e Valores
        document.getElementById('viewCod').innerText = l.codigo_sequencial || (compraData ? `NC-${compraData.numero_nota || compraData.id.slice(0,6)}` : '-');
        
        const parentLancamentoId = l.pai_id || l.id;
        const grupoParcelas = (state.lancamentos || []).filter(item => {
            if (l.compra_id && item.compra_id) return item.compra_id === l.compra_id;
            if (l.manutencao_id && item.manutencao_id) return item.manutencao_id === l.manutencao_id;
            return item.id === parentLancamentoId || item.pai_id === parentLancamentoId;
        });

        // Ordenar grupo de parcelas por número ou data de vencimento
        grupoParcelas.sort((a, b) => {
            const mA = (a.descricao || '').match(/Parc\s*(\d+)\//i);
            const mB = (b.descricao || '').match(/Parc\s*(\d+)\//i);
            if (mA && mB) return parseInt(mA[1]) - parseInt(mB[1]);
            return new Date(a.data_vencimento || 0) - new Date(b.data_vencimento || 0);
        });

        const totalNotaCalculado = (compraData && compraData.valor_total)
            ? parseFloat(compraData.valor_total)
            : (grupoParcelas.length > 1
                ? grupoParcelas.reduce((acc, curr) => acc + (parseFloat(curr.valor_total) || 0), 0)
                : (parseFloat(l.valor_total) || 0));

        const viewValorEl = document.getElementById('viewValor');
        if (viewValorEl) {
            const isParceladoEntry = l.is_parcelado || l.pai_id || grupoParcelas.length > 1 || (compraData && compraData.qtd_parcelas > 1);
            if (isParceladoEntry) {
                const qtdP = (compraData && compraData.qtd_parcelas) || l.qtd_parcelas || grupoParcelas.length;
                viewValorEl.innerHTML = `
                    <div>${formatCurrency(l.valor_total)}</div>
                    <div style="font-size:0.75rem; font-weight:700; color:var(--text-muted); margin-top:3px;">
                        Total da Nota: <strong style="color:var(--primary);">${formatCurrency(totalNotaCalculado)}</strong> (${qtdP}x)
                    </div>
                `;
            } else {
                viewValorEl.innerText = formatCurrency(l.valor_total);
            }
        }
        document.getElementById('viewVenc').innerText = formatDate(l.data_vencimento || l.previsao_pagamento);
        
        // Status Badge
        const statusEl = document.getElementById('viewStatus');
        const hoje = new Date();
        hoje.setHours(0, 0, 0, 0);
        const dataVenc = new Date((l.data_vencimento || l.previsao_pagamento || l.data_emissao) + 'T00:00:00');
        const isOverdue = dataVenc < hoje && l.status === 'ABERTO';

        if (isOverdue) {
            statusEl.innerText = 'ATRASADO';
            statusEl.className = `status-badge status-atrasado`;
        } else {
            statusEl.innerText = l.status || 'ABERTO';
            statusEl.className = `status-badge status-${(l.status || 'aberto').toLowerCase()}`;
        }

        // Cliente / Entidade & CNPJ
        document.getElementById('viewEntidade').innerText = l.entidade_nome || (compraData ? compraData.fornecedor_nome : '-');
        
        let docCliente = l.cnpj_cpf || '';
        if (!docCliente && state.clientes) {
            const foundClient = state.clientes.find(c => (c.nome || '').trim().toLowerCase() === (l.entidade_nome || '').trim().toLowerCase());
            if (foundClient && foundClient.cnpj_cpf) docCliente = foundClient.cnpj_cpf;
        }
        if (!docCliente && state.fornecedores) {
            const foundForn = state.fornecedores.find(f => (f.nome || '').trim().toLowerCase() === (l.entidade_nome || '').trim().toLowerCase());
            if (foundForn && (foundForn.cnpj || foundForn.doc || foundForn.cnpj_cpf)) docCliente = foundForn.cnpj || foundForn.doc || foundForn.cnpj_cpf;
        }
        document.getElementById('viewCNPJ').innerText = docCliente ? `CNPJ/CPF: ${maskCnpjCpf(docCliente)}` : 'CNPJ/CPF: Não informado';

        // Categoria / Plano de Contas
        const catId = l.categoria_id || (compraData ? compraData.categoria_id : null);
        let cat = (state.categorias || []).find(c => c.id === catId);
        let planoText = '-';
        if (cat) {
            planoText = `${cat.codigo ? cat.codigo + ' - ' : ''}${cat.nome}`;
        } else if (catId) {
            try {
                const { data: dbCat } = await supabaseClient.from('fin_plano_contas').select('codigo, nome').eq('id', catId).maybeSingle();
                if (dbCat) {
                    planoText = `${dbCat.codigo ? dbCat.codigo + ' - ' : ''}${dbCat.nome}`;
                }
            } catch (eCat) {
                console.warn("Aviso ao buscar plano de contas:", eCat);
            }
        }
        document.getElementById('viewCategoria').innerText = `Plano de Contas: ${planoText}`;

        // Documentos & Tipos
        const numNfVal = l.num_nf || (compraData ? compraData.numero_nota : null);
        document.getElementById('viewDoc').innerText = `NF: ${numNfVal || '-'}`;

        const tipoNotaVal = l.tipo_nota || especieNomeComp || (compraData ? compraData.especie_nota : null);
        document.getElementById('viewTipoNotaVal').innerText = tipoNotaVal || '-';

        // Resolução de Veículo / Placa
        const elVeiculoDisplay = document.getElementById('viewVeiculoDisplay');
        const elVeiculoVal = document.getElementById('viewVeiculoVal');
        const lPlacasModal = getPlacasLancamento(l);
        if (elVeiculoDisplay && elVeiculoVal) {
            if (lPlacasModal.length > 0) {
                elVeiculoDisplay.style.display = 'block';
                elVeiculoVal.innerHTML = lPlacasModal.map(p => `
                    <span style="display:inline-flex; align-items:center; gap:4px; font-family:'JetBrains Mono', monospace; font-size:0.75rem; font-weight:800; background:rgba(2,132,199,0.1); color:#0284c7; padding:2px 8px; border-radius:6px; border:1px solid rgba(2,132,199,0.25); margin-right:4px;">
                        <i data-lucide="truck" style="width:12px; height:12px;"></i> ${p.placa}${p.modelo ? ' • ' + p.modelo : ''}
                    </span>
                `).join('');
            } else {
                elVeiculoDisplay.style.display = 'none';
                elVeiculoVal.innerText = '-';
            }
        }

        // Resolução da Forma de Pagamento (tratando UUIDs)
        let formaPgtoVal = l.forma_pagamento || formaPgtoNomeComp;
        if (!formaPgtoVal || (formaPgtoVal.length === 36 && formaPgtoVal.includes('-'))) {
            const targetUuid = (formaPgtoVal && formaPgtoVal.length === 36) ? formaPgtoVal : (compraData ? compraData.forma_pagamento_id : null);
            if (targetUuid) {
                const foundPgto = (state.formasPagamento || []).find(p => p.id === targetUuid) || (state.tiposPgto || []).find(p => p.id === targetUuid);
                if (foundPgto && foundPgto.nome) {
                    formaPgtoVal = foundPgto.nome;
                } else if (formaPgtoNomeComp) {
                    formaPgtoVal = formaPgtoNomeComp;
                }
            }
        }
        let formaPgtoExibicao = formaPgtoVal || '-';
        if (l.numero_cheque) {
            formaPgtoExibicao += ` (Cheque nº ${l.numero_cheque})`;
        }
        document.getElementById('viewFormaPagamentoVal').innerText = formaPgtoExibicao;

        // Datas e Prazos
        const dataEmissaoVal = l.data_emissao || (compraData ? compraData.data_emissao : null);
        document.getElementById('viewEmissaoVal').innerText = formatDate(dataEmissaoVal);
        
        const dataCompVal = l.data_competencia || (compraData ? (compraData.data_competencia || compraData.data_emissao) : null);
        document.getElementById('viewCompetenciaVal').innerText = dataCompVal ? dataCompVal.substring(0, 7) : '-';

        let prazoVal = l.prazo_pagamento || (compraData ? compraData.prazo_pagamento : null);
        if (!prazoVal && dataEmissaoVal && (l.data_vencimento || l.previsao_pagamento)) {
            const d1 = new Date(dataEmissaoVal + 'T00:00:00');
            const d2 = new Date((l.data_vencimento || l.previsao_pagamento) + 'T00:00:00');
            if (!isNaN(d1.getTime()) && !isNaN(d2.getTime())) {
                prazoVal = Math.max(0, Math.round((d2 - d1) / (1000 * 60 * 60 * 24)));
            }
        }
        document.getElementById('viewPrazoVal').innerText = prazoVal ? `${prazoVal} dias` : '-';
        
        const dataPgtoWrapper = document.getElementById('viewDataPagamentoWrapper');
        const btnAlterarPgto = document.getElementById('btnViewAlterarPagamento');
        if (l.data_pagamento || l.status === 'PAGO') {
            dataPgtoWrapper.style.display = 'block';
            document.getElementById('viewDataPagamentoVal').innerText = formatDate(l.data_pagamento) || 'Baixado';
            
            // Resolver nome do banco / conta
            const contaObj = (state.contas || []).find(c => c.id === l.conta_bancaria_id);
            const bancoNome = contaObj ? contaObj.nome : '—';
            const elBanco = document.getElementById('viewBancoPagamentoVal');
            if (elBanco) elBanco.innerText = bancoNome;

            // Forma de pagamento e valor pago
            const elFormaRealizada = document.getElementById('viewFormaPgtoRealizadaVal');
            if (elFormaRealizada) {
                let fRealizada = l.forma_pagamento || formaPgtoVal || '—';
                if (l.numero_cheque) fRealizada += ` (Cheque nº ${l.numero_cheque})`;
                elFormaRealizada.innerText = fRealizada;
            }

            const elValorPago = document.getElementById('viewValorPagoVal');
            const vPagoRealizado = parseFloat(l.valor_pago) || parseFloat(l.valor_total) || 0;
            if (elValorPago) elValorPago.innerText = formatCurrency(vPagoRealizado);

            if (btnAlterarPgto) {
                btnAlterarPgto.style.display = l.status === 'PAGO' ? 'inline-flex' : 'none';
                btnAlterarPgto.dataset.lancamentoId = l.id;
                btnAlterarPgto.innerHTML = `<i data-lucide="credit-card" style="width:16px;height:16px;"></i> Alterar ${l.tipo === 'RECEBER' ? 'Recebimento' : 'Pagamento'}`;
            }
        } else {
            dataPgtoWrapper.style.display = 'none';
            if (btnAlterarPgto) btnAlterarPgto.style.display = 'none';
        }

        const btnAjustarParc = document.getElementById('btnViewAjustarParcelas');
        const isIntegradoNota = (l.origem_modulo && l.origem_modulo !== 'MANUAL' && l.origem_modulo !== 'FINANCEIRO') || l.compra_id || l.manutencao_id;
        if (btnAjustarParc) {
            if (isIntegradoNota) {
                btnAjustarParc.style.display = 'inline-flex';
                btnAjustarParc.dataset.lancamentoId = l.id;
                btnAjustarParc.dataset.tipo = l.tipo || 'PAGAR';
            } else {
                btnAjustarParc.style.display = 'none';
            }
        }

        // Observações
        const obsEl = document.getElementById('viewObs');
        const obsWrapper = document.getElementById('viewObsWrapper');
        if (l.observacoes) {
            obsEl.innerText = l.observacoes;
            obsWrapper.style.display = 'block';
        } else {
            obsWrapper.style.display = 'none';
        }

        // Detalhamento de Tributos
        const taxWrapper = document.getElementById('viewTaxWrapper');
        if (l.tipo === 'RECEBER' || (l.valor_inss || l.valor_iss || l.valor_ir)) {
            taxWrapper.style.display = 'block';
            document.getElementById('viewINSS').innerText = formatCurrency(l.valor_inss || 0);
            document.getElementById('viewISS').innerText = formatCurrency(l.valor_iss || 0);
            document.getElementById('viewIR').innerText = formatCurrency(l.valor_ir || 0);
            
            const vBruto = parseFloat(l.valor_total) || 0;
            const vTributo = parseFloat(l.valor_tributo_total) || 0;
            document.getElementById('viewLiquido').innerText = formatCurrency(vBruto - vTributo);
        } else {
            taxWrapper.style.display = 'none';
        }

        // Abrir modal
        modal.classList.add('active');
        if (window.lucide) lucide.createIcons();

        // 2. Carregar Itens, Adicionais, Descontos e Parcelas (Assíncrono)
        try {
            const [itensRes, addsRes, discsRes, parcsRes, lancGroupRes] = await Promise.all([
                supabaseClient.from('fin_lancamento_itens').select('*').eq('lancamento_id', id),
                supabaseClient.from('fin_lancamento_adicionais').select('*').eq('lancamento_id', parentLancamentoId),
                supabaseClient.from('fin_lancamento_descontos').select('*').eq('lancamento_id', parentLancamentoId),
                supabaseClient.from('fin_lancamento_parcelas').select('*').eq('lancamento_id', parentLancamentoId).order('numero_parcela'),
                supabaseClient.from('fin_lancamentos').select('id, codigo_sequencial, descricao, status, valor_total, valor_pago, data_pagamento, pai_id, conta_bancaria_id, numero_cheque, data_vencimento').or(`id.eq.${parentLancamentoId},pai_id.eq.${parentLancamentoId}`).order('created_at', { ascending: true })
            ]);

            const dbLancGroup = lancGroupRes.data || [];
            if (dbLancGroup.length > 0) {
                dbLancGroup.forEach(item => {
                    const idx = grupoParcelas.findIndex(g => g.id === item.id);
                    if (idx >= 0) grupoParcelas[idx] = item;
                    else grupoParcelas.push(item);
                });
            }

            let itens = itensRes.data || [];
            // Fallback de itens: se a parcela consultada não possuir itens salvos e for filha, busca do pai
            if (itens.length === 0 && l.pai_id) {
                const { data: parentItens } = await supabaseClient.from('fin_lancamento_itens').select('*').eq('lancamento_id', l.pai_id);
                if (parentItens && parentItens.length > 0) itens = parentItens;
            }

            const adicionais = addsRes.data || [];
            const descontos = discsRes.data || [];
            let parcelas = parcsRes.data || [];

            // Se fin_lancamento_parcelas estiver vazio mas for parcelado ou integrado com múltiplas parcelas
            if (parcelas.length === 0) {
                let todasParcelasGrupo = [...grupoParcelas];

                // Para lançamentos integrados de Compras ou Manutenção, busca todas as parcelas no banco
                // caso algumas estejam em outro mês/status ou não tenham sido carregadas em state.lancamentos
                if (l.compra_id) {
                    try {
                        const { data: dbCompParcs } = await supabaseClient
                            .from('fin_lancamentos')
                            .select('*')
                            .eq('compra_id', l.compra_id)
                            .order('data_vencimento', { ascending: true });
                        if (dbCompParcs && dbCompParcs.length > 0) {
                            todasParcelasGrupo = dbCompParcs;
                        }
                    } catch (errDbParcs) {
                        console.warn("Aviso ao carregar parcelas da compra vinculada:", errDbParcs);
                    }
                } else if (l.manutencao_id) {
                    try {
                        const { data: dbManutParcs } = await supabaseClient
                            .from('fin_lancamentos')
                            .select('*')
                            .eq('manutencao_id', l.manutencao_id)
                            .order('data_vencimento', { ascending: true });
                        if (dbManutParcs && dbManutParcs.length > 0) {
                            todasParcelasGrupo = dbManutParcs;
                        }
                    } catch (errDbParcs) {
                        console.warn("Aviso ao carregar parcelas da manutenção vinculada:", errDbParcs);
                    }
                }

                // Ordenar por número de parcela (extraído de "Parc X/Y") ou vencimento
                todasParcelasGrupo.sort((a, b) => {
                    const mA = (a.descricao || '').match(/Parc\s*(\d+)\//i);
                    const mB = (b.descricao || '').match(/Parc\s*(\d+)\//i);
                    if (mA && mB) return parseInt(mA[1]) - parseInt(mB[1]);
                    return new Date(a.data_vencimento || 0) - new Date(b.data_vencimento || 0);
                });

                const isParceladoGrupo = l.is_parcelado || l.pai_id || todasParcelasGrupo.length > 1 || (compraData && compraData.qtd_parcelas > 1);

                if (isParceladoGrupo && todasParcelasGrupo.length > 1) {
                    parcelas = todasParcelasGrupo.map((gp, idx) => {
                        const matchNum = (gp.descricao || '').match(/Parc\s*(\d+)\//i);
                        const numParc = matchNum ? parseInt(matchNum[1]) : (idx + 1);
                        return {
                            id: gp.id,
                            lancamento_id: gp.id,
                            numero_parcela: numParc,
                            data_vencimento: gp.data_vencimento,
                            valor: gp.valor_total,
                            numero_cheque: gp.numero_cheque || null,
                            conta_bancaria_id: gp.conta_bancaria_id || null,
                            status: gp.status || 'ABERTO'
                        };
                    });
                }
            }

            const itemsList = document.getElementById('viewItemsList');
            let rowsHtml = '';

            if (itens.length > 0) {
                rowsHtml += itens.map(i => {
                    const veicItemObj = (i.veiculo_id || i.vinculo_veiculo_id) ? (state.veiculosMap[i.veiculo_id || i.vinculo_veiculo_id]) : null;
                    const veicBadge = veicItemObj && veicItemObj.placa ? `
                        <span style="display:inline-flex; align-items:center; gap:3px; font-family:'JetBrains Mono', monospace; font-size:0.68rem; font-weight:800; background:rgba(2,132,199,0.08); color:#0284c7; padding:1px 5px; border-radius:4px; margin-left:6px; border:1px solid rgba(2,132,199,0.2);">
                            <i data-lucide="truck" style="width:10px; height:10px;"></i> ${veicItemObj.placa}
                        </span>` : '';

                    return `
                    <tr>
                        <td style="padding: 0.8rem;">
                            <div style="font-weight:700; display:flex; align-items:center; flex-wrap:wrap;">
                                <span>${i.descricao || i.produto || i.nome || 'Item sem descrição'}</span>
                                ${veicBadge}
                            </div>
                            <div style="font-size:0.75rem; opacity:0.7;">${i.tipo || 'SERVICO'}</div>
                        </td>
                        <td style="padding: 0.8rem; text-align:center;">${i.quantidade}</td>
                        <td style="padding: 0.8rem; text-align:right;">${formatCurrency(i.valor_unitario)}</td>
                        <td style="padding: 0.8rem; text-align:right; font-weight:800;">${formatCurrency(i.quantidade * i.valor_unitario)}</td>
                    </tr>
                `;
                }).join('');
            } else if (l.compra_id) {
                // Fallback: carregar itens de compra_itens se fin_lancamento_itens estiver vazio
                const { data: compItens } = await supabaseClient.from('compra_itens').select('*').eq('compra_id', l.compra_id);
                if (compItens && compItens.length > 0) {
                    rowsHtml += compItens.map(i => {
                        const veicItemObj = i.vinculo_veiculo_id ? (state.veiculosMap[i.vinculo_veiculo_id]) : null;
                        const veicBadge = veicItemObj && veicItemObj.placa ? `
                            <span style="display:inline-flex; align-items:center; gap:3px; font-family:'JetBrains Mono', monospace; font-size:0.68rem; font-weight:800; background:rgba(2,132,199,0.08); color:#0284c7; padding:1px 5px; border-radius:4px; margin-left:6px; border:1px solid rgba(2,132,199,0.2);">
                                <i data-lucide="truck" style="width:10px; height:10px;"></i> ${veicItemObj.placa}
                            </span>` : '';

                        return `
                        <tr>
                            <td style="padding: 0.8rem;">
                                <div style="font-weight:700; display:flex; align-items:center; flex-wrap:wrap;">
                                    <span>${i.produto || i.descricao || i.nome || 'Item da Compra'}</span>
                                    ${veicBadge}
                                </div>
                                <div style="font-size:0.75rem; opacity:0.7;">${(i.tipo || 'PRODUTO').toUpperCase()}</div>
                            </td>
                            <td style="padding: 0.8rem; text-align:center;">${i.quantidade || 1}</td>
                            <td style="padding: 0.8rem; text-align:right;">${formatCurrency(i.valor_unitario || i.valor_total || 0)}</td>
                            <td style="padding: 0.8rem; text-align:right; font-weight:800;">${formatCurrency((i.quantidade || 1) * (i.valor_unitario || i.valor_total || 0))}</td>
                        </tr>
                    `;
                    }).join('');
                }
            }

            // Exibir Adicionais na tabela de detalhes
            if (adicionais.length > 0) {
                rowsHtml += adicionais.map(ad => `
                    <tr style="background: rgba(99,102,241,0.03);">
                        <td style="padding: 0.8rem;">
                            <div style="font-weight:700; color:#818cf8;">${ad.descricao || 'Custo Adicional'}</div>
                            <div style="font-size:0.75rem; color:#818cf8; opacity:0.8;">ACRÉSCIMO / ADICIONAL</div>
                        </td>
                        <td style="padding: 0.8rem; text-align:center;">-</td>
                        <td style="padding: 0.8rem; text-align:right;">+ ${formatCurrency(ad.valor)}</td>
                        <td style="padding: 0.8rem; text-align:right; font-weight:800; color:#818cf8;">+ ${formatCurrency(ad.valor)}</td>
                    </tr>
                `).join('');
            }

            // Exibir Descontos na tabela de detalhes
            if (descontos.length > 0) {
                rowsHtml += descontos.map(ds => `
                    <tr style="background: rgba(239,68,68,0.04);">
                        <td style="padding: 0.8rem;">
                            <div style="font-weight:700; color:#ef4444;">${ds.descricao || 'Desconto / Vale'}</div>
                            <div style="font-size:0.75rem; color:#ef4444; opacity:0.8;">DEDUÇÃO / DESCONTO</div>
                        </td>
                        <td style="padding: 0.8rem; text-align:center;">-</td>
                        <td style="padding: 0.8rem; text-align:right; color:#ef4444;">- ${formatCurrency(ds.valor)}</td>
                        <td style="padding: 0.8rem; text-align:right; font-weight:800; color:#ef4444;">- ${formatCurrency(ds.valor)}</td>
                    </tr>
                `).join('');
            }

            if (!rowsHtml) {
                rowsHtml = `
                    <tr>
                        <td style="padding: 0.8rem;">
                            <div style="font-weight:700;">${l.descricao || 'Lançamento Geral'}</div>
                            <div style="font-size:0.75rem; opacity:0.7;">SINTÉTICO</div>
                        </td>
                        <td style="padding: 0.8rem; text-align:center;">1</td>
                        <td style="padding: 0.8rem; text-align:right;">${formatCurrency(l.valor_total)}</td>
                        <td style="padding: 0.8rem; text-align:right; font-weight:800;">${formatCurrency(l.valor_total)}</td>
                    </tr>
                `;
            }

            itemsList.innerHTML = rowsHtml;

            const parcWrapper = document.getElementById('viewParcelasWrapper');
            const parcList = document.getElementById('viewParcelasList');
            if (parcelas && parcelas.length > 0) {
                parcWrapper.style.display = 'block';

                // Identificar qual número da parcela corresponde ao lançamento consultado
                let numParcAtual = null;
                const matchDesc = (l.descricao || '').match(/Parc\s*(\d+)\//i);
                if (matchDesc) {
                    numParcAtual = parseInt(matchDesc[1]);
                } else if (!l.pai_id && (l.is_parcelado || parcelas.length > 1)) {
                    numParcAtual = 1;
                }

                parcList.innerHTML = parcelas.map(p => {
                    // Sincronizar com o registro real em grupoParcelas (fin_lancamentos) estritamente pelo número da parcela
                    const liveLanc = (grupoParcelas || []).find(g => {
                        let numG = null;
                        const matchG = (g.descricao || '').match(/Parc\s*(\d+)\s*\//i);
                        if (matchG) {
                            numG = parseInt(matchG[1]);
                        } else if (g.id === parentLancamentoId || !g.pai_id) {
                            numG = 1;
                        }
                        if (numG !== null && numG === p.numero_parcela) return true;
                        if (g.id === p.id) return true;
                        return false;
                    });

                    const isCurrentParc = (liveLanc && liveLanc.id === l.id) || (p.id === l.id) || (numParcAtual !== null && p.numero_parcela === numParcAtual);

                    const effectiveValor = liveLanc ? (parseFloat(liveLanc.valor_total) || p.valor) : p.valor;
                    const effectiveStatus = liveLanc ? (liveLanc.status || p.status) : (p.status || 'ABERTO');
                    const effectiveVenc = liveLanc ? (liveLanc.data_vencimento || p.data_vencimento) : p.data_vencimento;
                    const effectiveContaId = liveLanc ? (liveLanc.conta_bancaria_id || p.conta_bancaria_id) : p.conta_bancaria_id;
                    const effectiveCheque = liveLanc ? (liveLanc.numero_cheque || p.numero_cheque) : p.numero_cheque;

                    const chequeInfo = effectiveCheque ? `<div style="font-size:0.75rem; color:#6366f1; font-weight:700; margin-top:2px;"><i data-lucide="ticket" style="width:11px; height:11px; display:inline-block; vertical-align:middle;"></i> Cheque nº ${effectiveCheque}</div>` : '';
                    const contaObj = effectiveContaId ? (state.contas || []).find(c => c.id === effectiveContaId) : null;
                    const bancoInfo = contaObj ? `<div style="font-size:0.72rem; color:var(--text-muted); margin-top:2px;"><i data-lucide="landmark" style="width:10px; height:10px; display:inline-block; vertical-align:middle;"></i> ${contaObj.nome}</div>` : '';

                    const borderHighlight = isCurrentParc 
                        ? 'border: 2px solid #6366f1; box-shadow: 0 0 10px rgba(99,102,241,0.25); background: rgba(99,102,241,0.04);' 
                        : '';

                    const currentBadge = isCurrentParc 
                        ? `<span style="background:rgba(99,102,241,0.15); color:#6366f1; border:1px solid rgba(99,102,241,0.3); font-size:0.62rem; font-weight:800; padding:1px 5px; border-radius:4px; margin-left:6px;">ESTA PARCELA</span>` 
                        : '';

                    // Checagem dinâmica de atraso da parcela no cronograma
                    const todayStr = getLocalDateStr();
                    const pVencStr = (effectiveVenc || '').substring(0, 10);
                    const isParcOverdue = pVencStr && pVencStr < todayStr && effectiveStatus === 'ABERTO';
                    const displayStatus = isParcOverdue ? 'ATRASADO' : (effectiveStatus || 'ABERTO');
                    const badgeClass = isParcOverdue ? 'status-atrasado' : `status-${(effectiveStatus || 'aberto').toLowerCase()}`;
                    const borderLeftColor = effectiveStatus === 'PAGO' ? '#10b981' : (isParcOverdue ? '#ef4444' : '#f59e0b');

                    return `
                    <div class="info-card" style="padding:0.8rem; border-left: 3px solid ${borderLeftColor}; ${borderHighlight}">
                        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
                            <div style="display:flex; align-items:center;">
                                <span style="font-weight:800; font-size:0.8rem;">Parc #${p.numero_parcela}</span>
                                ${currentBadge}
                            </div>
                            <span class="status-badge ${badgeClass}" style="font-size:0.65rem; padding:2px 6px;">${displayStatus}</span>
                        </div>
                        <div style="font-weight:800; font-size:0.95rem;">${formatCurrency(effectiveValor)}</div>
                        <div style="font-size:0.75rem; opacity:0.7; margin-top:2px;">Venc: ${formatDate(effectiveVenc)}</div>
                        ${chequeInfo}
                        ${bancoInfo}
                    </div>
                `;
                }).join('');
            } else {
                parcWrapper.style.display = 'none';
            }

            if (window.lucide) lucide.createIcons();
        } catch (dbErr) {
            console.error("Erro ao buscar detalhes no DB:", dbErr);
        }
    } catch (err) {
        console.error("Erro crítico em viewEntry:", err);
        showToast("Erro ao abrir detalhes: " + err.message, "error");
    }
}

function importData(tipo, input) { alert('Importação via CSV em desenvolvimento.'); }
function exportToExcel(tipo) { alert('Exportação em preparação.'); }

function switchSubTab(tabId, el) {
    const parentContainer = document.getElementById('tab-config') || document.getElementById('tab-cadastro') || document.querySelector('.cadastro-wrapper');
    if (parentContainer) {
        parentContainer.querySelectorAll('.subtab-item').forEach(btn => btn.classList.remove('active'));
        parentContainer.querySelectorAll('.subtab-content').forEach(content => {
            content.classList.remove('active');
            content.style.display = 'none';
        });
    }

    let clickedBtn = el;
    if (!clickedBtn && window.event) {
        clickedBtn = window.event.target.closest('.subtab-item');
    }
    if (!clickedBtn && parentContainer) {
        clickedBtn = parentContainer.querySelector(`.subtab-item[onclick*="${tabId}"]`);
    }
    if (clickedBtn) {
        clickedBtn.classList.add('active');
    }
    const targetContent = document.getElementById('subtab-' + tabId);
    if (targetContent) {
        targetContent.classList.add('active');
        targetContent.style.display = 'block';
    }
    renderConfig();
    if (window.lucide && typeof window.lucide.createIcons === 'function') {
        window.lucide.createIcons();
    }
}
window.switchSubTab = switchSubTab;

function renderConfig() {
    // 1. Fornecedores
    const fornList = document.getElementById('fornecedoresList');
    if (fornList) {
        const query = (document.getElementById('fornecedorSearch')?.value || '').toLowerCase().trim();
        const cleanQueryDoc = query.replace(/\D/g, '');

        const filteredFornecedores = (state.fornecedores || []).filter(f => {
            if (!query) return true;
            const nome = (f.nome || '').toLowerCase();
            const fantasia = (f.nome_fantasia || '').toLowerCase();
            const doc = (f.cnpj_cpf || f.cnpj || f.doc || '').toString().toLowerCase();
            const docClean = doc.replace(/\D/g, '');

            const matchNome = nome.includes(query);
            const matchFantasia = fantasia.includes(query);
            const matchDoc = doc.includes(query) || (cleanQueryDoc && docClean.includes(cleanQueryDoc));

            // Permite filtrar pelo Plano de Contas padrão vinculado
            let matchPlano = false;
            if (f.plano_contas_id && state.categorias) {
                const cat = state.categorias.find(c => c.id === f.plano_contas_id);
                if (cat) {
                    const catNome = (cat.nome || '').toLowerCase();
                    const catCod = (cat.codigo || '').toLowerCase();
                    matchPlano = catNome.includes(query) || catCod.includes(query);
                }
            }

            return matchNome || matchFantasia || matchDoc || matchPlano;
        });

        if (filteredFornecedores.length === 0) {
            fornList.innerHTML = `<tr><td colspan="5" style="text-align:center; padding:2rem; color:var(--text-muted); font-size:0.85rem;">Nenhum fornecedor encontrado para a pesquisa.</td></tr>`;
        } else {
            fornList.innerHTML = filteredFornecedores.map(f => {
                let planoBadge = '<span class="badge secondary" style="opacity:0.7;">Sem vínculo</span>';
                if (f.plano_contas_id && state.categorias) {
                    const cat = state.categorias.find(c => c.id === f.plano_contas_id);
                    if (cat) {
                        const label = (cat.codigo ? `${cat.codigo} - ` : '') + cat.nome;
                        planoBadge = `<span class="badge" style="background:rgba(5, 150, 105, 0.12); color:#059669; border:1px solid rgba(5, 150, 105, 0.25); font-weight:700; font-size:0.75rem;">${label}</span>`;
                    }
                } else if (f.categoria) {
                    planoBadge = `<span class="badge secondary">${f.categoria}</span>`;
                }

                return `
                <tr>
                    <td style="font-weight:700">
                        ${f.nome}
                        ${f.nome_fantasia && f.nome_fantasia !== f.nome ? `<div style="font-size:0.75rem; color:var(--text-muted); font-weight:500;">${f.nome_fantasia}</div>` : ''}
                    </td>
                    <td>${f.cnpj_cpf || f.cnpj || f.doc || '-'}</td>
                    <td>${planoBadge}</td>
                    <td style="font-size:0.8rem">${f.contato || f.email || f.tel || '-'}</td>
                    <td>
                        <div class="table-actions">
                            <button class="btn-edit" onclick="openFornecedorModal('${f.id}')"><i data-lucide="edit"></i></button>
                            <button class="btn-delete" onclick="deleteFornecedor('${f.id}')"><i data-lucide="trash"></i></button>
                        </div>
                    </td>
                </tr>
                `;
            }).join('');
        }
    }

    // 2. Contas Bancárias
    const bankList = document.getElementById('bankAccountsList');
    if (bankList) {
        bankList.innerHTML = state.contas.map(c => `
            <div class="conc-item" style="display:flex; justify-content:space-between; align-items:center; padding:1.2rem; border-bottom:1px solid #e2e8f0; background:#ffffff; border-radius:12px; margin-bottom:0.8rem; border:1px solid #e2e8f0; box-shadow:0 1px 3px rgba(0,0,0,0.04);">
                <div style="display:flex; align-items:center; gap:1.2rem;">
                    <div style="width:40px; height:40px; border-radius:10px; background:rgba(5, 150, 105, 0.1); display:flex; align-items:center; justify-content:center; color:#059669;">
                        <i data-lucide="landmark"></i>
                    </div>
                    <div>
                        <div style="font-weight:700; font-size:1rem; color:#0f172a;">${c.nome}</div>
                        <div style="font-size:0.75rem; color:#64748b">${c.banco ? `Cód. Banco: ${c.banco}` : 'Cód. Banco: -'} | Ag: ${c.agencia || '-'} | CC: ${c.numero_conta || '-'}</div>
                        ${c.pix ? `<div style="font-size:0.65rem; color:#059669; font-weight:700; margin-top:4px;">PIX: ${c.pix}</div>` : ''}
                    </div>
                </div>
                <div style="text-align:right; display:flex; align-items:center; gap:1.5rem;">
                    <div>
                        <div style="font-size:0.65rem; color:#64748b; text-transform:uppercase; font-weight:800;">Saldo Disponível</div>
                        <div style="font-weight:900; font-size:1.4rem; color:${(parseFloat(c.saldo_atual)||0) >= 0 ? '#059669' : '#dc2626'};">${formatCurrency(c.saldo_atual)}</div>
                    </div>
                    <div class="table-actions" style="display:flex; gap:0.4rem;">
                        <button class="btn-edit" style="background:#dbeafe; color:#2563eb; padding:8px; border-radius:8px; border:1px solid #bfdbfe; cursor:pointer;" onclick="openBankAccountModal('${c.id}')"><i data-lucide="edit-2" style="width:16px;"></i></button>
                        <button class="btn-delete" style="background:#fee2e2; color:#dc2626; padding:8px; border-radius:8px; border:1px solid #fca5a5; cursor:pointer;" onclick="deleteBankItem('${c.id}')"><i data-lucide="trash" style="width:16px;"></i></button>
                    </div>
                </div>
            </div>
        `).join('');
    }

    // 3. Plano de Contas (Hierárquico)
    const planoList = document.getElementById('planoContasTree');
    if (planoList) {
        const query = (document.getElementById('planoSearch')?.value || '').toLowerCase().trim();
        const filteredCategorias = state.categorias.filter(c => {
            if (!query) return true;
            return c.codigo.toLowerCase().includes(query) || c.nome.toLowerCase().includes(query);
        });
        
        planoList.innerHTML = filteredCategorias.map(c => {
            const level = c.codigo.split('.').length;
            const indent = (level - 1) * 20;
            return `
                <div style="padding: 0.8rem; border-bottom: 1px solid #f1f5f9; display:flex; justify-content:space-between; align-items:center; padding-left: ${indent + 10}px; background:#ffffff;">
                    <div>
                        <strong style="color:#059669">${c.codigo}</strong> <span style="color:#0f172a; font-weight:600;">${c.nome}</span>
                        <span class="badge secondary" style="font-size:0.65rem; margin-left:10px; background:#e2e8f0; color:#334155;">G${level}</span>
                    </div>
                    <div class="table-actions" style="display:flex; gap:0.4rem;">
                        <button class="btn-edit" style="padding:6px; background:#dbeafe; color:#2563eb; border-radius:6px; border:1px solid #bfdbfe; cursor:pointer;" onclick="openPlanoModal('${c.id}')"><i data-lucide="edit" style="width:14px;"></i></button>
                        <button class="btn-delete" style="padding:6px; background:#fee2e2; color:#dc2626; border-radius:6px; border:1px solid #fca5a5; cursor:pointer;" onclick="deletePlanoItem('${c.id}')"><i data-lucide="trash" style="width:14px;"></i></button>
                    </div>
                </div>
            `;
        }).join('');
    }

    // 4. Centros de Custo (Hierárquico)
    const ccList = document.getElementById('centroCustoTree');
    if (ccList) {
        ccList.innerHTML = state.centrosCusto.map(c => {
            const level = c.codigo.split('.').length;
            const indent = (level - 1) * 20;
            return `
                <div style="padding: 0.8rem; border-bottom: 1px solid #f1f5f9; display:flex; justify-content:space-between; align-items:center; padding-left: ${indent + 10}px; background:#ffffff;">
                    <div>
                        <strong style="color:#059669">${c.codigo}</strong> <span style="color:#0f172a; font-weight:600;">${c.nome}</span>
                    </div>
                    <div class="table-actions" style="display:flex; gap:0.4rem;">
                        <button class="btn-edit" style="padding:6px; background:#dbeafe; color:#2563eb; border-radius:6px; border:1px solid #bfdbfe; cursor:pointer;" onclick="openCustoModal('${c.id}')"><i data-lucide="edit" style="width:14px;"></i></button>
                        <button class="btn-delete" style="padding:6px; background:#fee2e2; color:#dc2626; border-radius:6px; border:1px solid #fca5a5; cursor:pointer;" onclick="deleteCustoItem('${c.id}')"><i data-lucide="trash" style="width:14px;"></i></button>
                    </div>
                </div>
            `;
        }).join('');
    }

    // 5. Formas de Pagamento
    const formasPagamentoList = document.getElementById('formasPagamentoList');
    if (formasPagamentoList) {
        formasPagamentoList.innerHTML = state.formasPagamento.map(f => `
            <tr style="border-bottom: 1px solid rgba(255,255,255,0.02);">
                <td style="padding: 0.8rem; font-weight:700;">${f.nome}</td>
                <td style="padding: 0.8rem; text-align: right;">
                    <div class="table-actions">
                        <button class="btn-edit" style="padding:4px;" onclick="openFormaModal('${f.id}')"><i data-lucide="edit-2" style="width:14px;"></i></button>
                        <button class="btn-delete" style="padding:4px; color:#ff4757;" onclick="deleteFormaItem('${f.id}')"><i data-lucide="trash" style="width:14px;"></i></button>
                    </div>
                </td>
            </tr>
        `).join('');
    }

    // 6. Espécie de Nota
    const especiesNotaList = document.getElementById('especiesNotaList');
    if (especiesNotaList) {
        especiesNotaList.innerHTML = state.especiesNota.map(e => `
            <tr style="border-bottom: 1px solid rgba(255,255,255,0.02);">
                <td style="padding: 0.8rem; font-weight:700;">${e.nome}</td>
                <td style="padding: 0.8rem; text-align: right;">
                    <div class="table-actions">
                        <button class="btn-edit" style="padding:4px;" onclick="openEspecieNotaModal('${e.id}')"><i data-lucide="edit-2" style="width:14px;"></i></button>
                        <button class="btn-delete" style="padding:4px; color:#ff4757;" onclick="deleteEspecieNotaItem('${e.id}')"><i data-lucide="trash" style="width:14px;"></i></button>
                    </div>
                </td>
            </tr>
        `).join('');
    }

    if (window.lucide) lucide.createIcons();
}

// --- Máscaras de Input ---
function maskCnpjCpf(value) {
    if (!value) return '';
    const d = value.replace(/\D/g, '').slice(0, 14);
    const n = d.length;
    if (n === 0) return '';

    if (n <= 11) {
        // CPF: XXX.XXX.XXX-XX
        let r = d;
        if (n > 9) r = d.slice(0,3) + '.' + d.slice(3,6) + '.' + d.slice(6,9) + '-' + d.slice(9);
        else if (n > 6) r = d.slice(0,3) + '.' + d.slice(3,6) + '.' + d.slice(6);
        else if (n > 3) r = d.slice(0,3) + '.' + d.slice(3);
        return r;
    } else {
        // CNPJ: XX.XXX.XXX/XXXX-XX
        let r = d.slice(0,2) + '.' + d.slice(2,5) + '.' + d.slice(5,8) + '/' + d.slice(8,12);
        if (n > 12) r += '-' + d.slice(12,14);
        return r;
    }
}

function maskTelefone(value) {
    if (!value) return '';
    const digits = value.replace(/\D/g, '').slice(0, 11);
    if (digits.length === 0) return '';
    if (digits.length <= 2) return `(${digits}`;
    if (digits.length <= 6) return `(${digits.slice(0,2)}) ${digits.slice(2)}`;
    if (digits.length <= 10) {
        // (XX) XXXX-XXXX
        return `(${digits.slice(0,2)}) ${digits.slice(2,6)}-${digits.slice(6)}`;
    }
    // (XX) X XXXX-XXXX - celular 9 dígitos
    return `(${digits.slice(0,2)}) ${digits.slice(2,3)} ${digits.slice(3,7)}-${digits.slice(7)}`;
}

function applyMask(inputEl, maskFn) {
    if (!inputEl) return;
    inputEl.addEventListener('input', (e) => {
        const pos = e.target.selectionStart;
        const oldLen = e.target.value.length;
        e.target.value = maskFn(e.target.value);
        const newLen = e.target.value.length;
        // Ajusta cursor
        const newPos = pos + (newLen - oldLen);
        try { e.target.setSelectionRange(newPos, newPos); } catch (_) {}
    });
}

// === CRUD FORNECEDORES ===
function openFornecedorModal(id = null) {
    if (typeof canDo === 'function' && !canDo('financeiro_config', id ? 'edit' : 'add')) {
        showToast('Você não tem permissão para esta ação.', 'error');
        return;
    }
    const modal = document.getElementById('fornecedorModal');
    const form = document.getElementById('fornecedorForm');
    const title = document.getElementById('fornecedorModalTitle');

    form.reset();
    document.getElementById('fornecedorId').value = id || '';

    if (id) {
        const forn = state.fornecedores.find(f => f.id === id);
        if (forn) {
            title.innerText = 'Editar Fornecedor';
            document.getElementById('fNome').value = forn.nome;
            document.getElementById('fNomeFantasia').value = forn.nome_fantasia || '';
            document.getElementById('fDoc').value = maskCnpjCpf(forn.cnpj || forn.doc || forn.cnpj_cpf || '');
            document.getElementById('fIE').value = forn.inscricao_estadual || '';
            document.getElementById('fRua').value = forn.endereco || '';
            document.getElementById('fCidade').value = forn.cidade || '';
            document.getElementById('fTel').value = maskTelefone(forn.tel || forn.contato || '');
            document.getElementById('fEmail').value = forn.email || '';

            // Preenche Plano de Contas padrão vinculado
            const planoHidden = document.getElementById('fornecedorPlanoId');
            const planoSearch = document.getElementById('fornecedorPlanoSearch');
            if (planoHidden && planoSearch) {
                planoHidden.value = forn.plano_contas_id || '';
                if (forn.plano_contas_id && state.categorias) {
                    const cat = state.categorias.find(c => c.id === forn.plano_contas_id);
                    planoSearch.value = cat ? ((cat.codigo ? `${cat.codigo} - ` : '') + cat.nome) : '';
                } else {
                    planoSearch.value = '';
                }
            }
        }
    } else {
        title.innerText = 'Cadastro de Fornecedor';
        const planoHidden = document.getElementById('fornecedorPlanoId');
        const planoSearch = document.getElementById('fornecedorPlanoSearch');
        if (planoHidden) planoHidden.value = '';
        if (planoSearch) planoSearch.value = '';
    }

    modal.classList.add('active');
    if (window.lucide) lucide.createIcons();
}

// Funções de busca e seleção de Plano de Contas no modal do Fornecedor
window.handleFornecedorPlanoSearch = (el) => {
    currentFinAutocompleteIndex = -1;
    const query = el.value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    const resultsDiv = el.parentElement.querySelector('.autocomplete-results');
    const hiddenId = document.getElementById('fornecedorPlanoId');
    
    if (el.value.trim() === '') {
        if (hiddenId) hiddenId.value = '';
    }

    let matches = [];
    if (query.length === 0) {
        matches = [...(state.categorias || [])];
        matches.sort((a, b) => {
            const aCod = a.codigo || '';
            const bCod = b.codigo || '';
            return aCod.localeCompare(bCod, undefined, { numeric: true, sensitivity: 'base' });
        });
    } else {
        const directMatches = (state.categorias || []).filter(c => {
            const nameNorm = (c.nome || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
            const cod = (c.codigo || '').toLowerCase();
            return nameNorm.includes(query) || cod.includes(query);
        });

        const matchedIds = new Set();
        directMatches.forEach(dm => {
            matchedIds.add(dm.id);
            if (dm.codigo) {
                const parts = dm.codigo.split('.');
                for (let i = 1; i < parts.length; i++) {
                    const parentCode = parts.slice(0, i).join('.');
                    const parentCat = (state.categorias || []).find(cat => cat.codigo === parentCode);
                    if (parentCat) matchedIds.add(parentCat.id);
                }
            }
            if (dm.codigo) {
                (state.categorias || []).forEach(cat => {
                    if (cat.codigo && cat.codigo.startsWith(dm.codigo + '.')) {
                        matchedIds.add(cat.id);
                    }
                });
            }
        });

        matches = (state.categorias || []).filter(c => matchedIds.has(c.id));
        matches.sort((a, b) => {
            const aCod = a.codigo || '';
            const bCod = b.codigo || '';
            return aCod.localeCompare(bCod, undefined, { numeric: true, sensitivity: 'base' });
        });
    }

    if (matches.length === 0) {
        resultsDiv.innerHTML = '<div class="autocomplete-item" style="color:var(--text-muted); font-size:0.75rem;">Nenhum plano de contas encontrado...</div>';
    } else {
        resultsDiv.innerHTML = matches.map(c => {
            const label = (c.codigo ? `${c.codigo} - ` : '') + c.nome;
            const level = c.codigo ? c.codigo.split('.').length - 1 : 0;
            const indentStyle = `padding-left: ${1 + level * 1.2}rem;`;
            const isParent = (state.categorias || []).some(cat => cat.parent_id === c.id || (cat.codigo && c.codigo && cat.codigo.startsWith(c.codigo + '.')));
            
            if (isParent) {
                return `
                    <div class="autocomplete-item" style="opacity: 0.6; cursor: not-allowed; background: rgba(255,255,255,0.02); font-weight: bold; border-left: 3px solid rgba(255,255,255,0.1); ${indentStyle}" onclick="event.stopPropagation();">
                        <span class="prod-name" style="color: var(--text-muted);">${label} (Grupo)</span>
                    </div>
                `;
            } else {
                return `
                    <div class="autocomplete-item" style="${indentStyle}" onclick="selectFornecedorPlano('${c.id}', '${label.replace(/'/g, "\\'")}', this)">
                        <span class="prod-name">${label}</span>
                    </div>
                `;
            }
        }).join('');
    }
    
    positionFinDropdown(el, resultsDiv);
    resultsDiv.style.display = 'block';
};

window.selectFornecedorPlano = (id, label, itemEl) => {
    const wrapper = itemEl.closest('.autocomplete-wrapper');
    const searchInput = document.getElementById('fornecedorPlanoSearch');
    const hiddenId = document.getElementById('fornecedorPlanoId');
    const resultsDiv = wrapper.querySelector('.autocomplete-results');

    if (searchInput) searchInput.value = label;
    if (hiddenId) hiddenId.value = id;
    if (resultsDiv) {
        resultsDiv.style.display = 'none';
        resultsDiv.innerHTML = '';
    }
};

window.clearFornecedorPlano = () => {
    const searchInput = document.getElementById('fornecedorPlanoSearch');
    const hiddenId = document.getElementById('fornecedorPlanoId');
    if (searchInput) searchInput.value = '';
    if (hiddenId) hiddenId.value = '';
};

async function handleFornecedorSubmit(e) {
    e.preventDefault();
    const id = document.getElementById('fornecedorId').value;
    const formData = new FormData(e.target);
    const data = Object.fromEntries(formData.entries());

    delete data.id;

    const searchInput = document.getElementById('fornecedorPlanoSearch');
    const searchText = (searchInput?.value || '').trim();

    // Auto-resolução do Plano de Contas caso o usuário tenha digitado sem clicar explicitamente na lista
    if (!data.plano_contas_id && searchText && state.categorias) {
        const queryNorm = searchText.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
        const matched = (state.categorias || []).find(c => {
            const labelNorm = `${c.codigo || ''} - ${c.nome || ''}`.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
            const nomeNorm = (c.nome || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
            const cod = (c.codigo || '').toLowerCase().trim();
            return labelNorm === queryNorm || nomeNorm === queryNorm || (cod && (cod === queryNorm || queryNorm.startsWith(cod))) || labelNorm.includes(queryNorm) || nomeNorm.includes(queryNorm);
        });
        if (matched) {
            data.plano_contas_id = matched.id;
            const hiddenId = document.getElementById('fornecedorPlanoId');
            if (hiddenId) hiddenId.value = matched.id;
        }
    }

    if (!searchText) {
        data.plano_contas_id = null;
    } else if (!data.plano_contas_id && id) {
        // Se estiver editando e o texto não foi apagado, preserva o plano_contas_id anterior para evitar desvinculação acidental
        const currentForn = (state.fornecedores || []).find(f => f.id === id);
        if (currentForn && currentForn.plano_contas_id) {
            data.plano_contas_id = currentForn.plano_contas_id;
        }
    }

    if (!data.plano_contas_id) {
        data.plano_contas_id = null;
    }

    try {
        if (id) {
            const { error } = await supabaseClient.from('fornecedores').update(data).eq('id', id);
            if (error) throw error;
            if (typeof registrarLog === 'function') registrarLog('financeiro', 'ALTERAÇÃO', `DETALHE: Editou fornecedor: ${data.nome}`);
        } else {
            const { error } = await supabaseClient.from('fornecedores').insert([data]);
            if (error) throw error;
            if (typeof registrarLog === 'function') registrarLog('financeiro', 'INCLUSÃO', `DETALHE: Cadastrou fornecedor: ${data.nome}`);
        }

        showToast('Fornecedor salvo!', 'success');
        closeModal('fornecedorModal');
        await loadInitialData();
        renderConfig();
        updateDropdowns();
    } catch (err) {
        showToast('Erro ao salvar: ' + err.message, 'error');
    }
}

async function deleteFornecedor(id) {
    if (!confirm('Excluir este fornecedor? Ele pode estar vinculado a compras ou abastecimentos.')) return;
    try {
        const f = state.fornecedores.find(item => item.id === id);
        const { error } = await supabaseClient.from('fornecedores').delete().eq('id', id);
        if (error) throw error;
        if (typeof registrarLog === 'function') registrarLog('financeiro', 'EXCLUSÃO', `DETALHE: Excluiu fornecedor: ${f ? f.nome : id}`);
        await loadInitialData();
        renderConfig();
        updateDropdowns();
        showToast('Fornecedor removido!', 'success');
    } catch (e) { showToast('Erro: ' + e.message, 'error'); }
}

// === CRUD PLANO DE CONTAS ===
function openPlanoModal(id = null) {
    if (typeof canDo === 'function' && !canDo('financeiro_config', id ? 'edit' : 'add')) {
        showToast('Você não tem permissão para esta ação.', 'error');
        return;
    }
    const modal = document.getElementById('planoModal');
    const form = document.getElementById('planoForm');
    const title = document.getElementById('planoModalTitle');

    form.reset();
    document.getElementById('planoId').value = id || '';

    if (id) {
        const item = state.categorias.find(c => c.id === id);
        if (item) {
            title.innerText = 'Editar Conta';
            document.getElementById('planoParentId').value = item.parent_id || '';
            document.getElementById('planoCodigo').value = item.codigo;
            document.getElementById('planoNome').value = item.nome;
            document.getElementById('planoTipo').value = item.tipo;
        }
    } else {
        title.innerText = 'Nova Conta (Plano de Contas)';
        generatePlanoCode();
    }

    modal.classList.add('active');
}

function generatePlanoCode() {
    const parentId = document.getElementById('planoParentId').value;
    const parent = state.categorias.find(c => c.id === parentId);
    const parentCode = parent ? parent.codigo : '';

    if (!parent) {
        // Grau 1 (G1): 01, 02, 03...
        const g1Cats = (state.categorias || []).filter(c => !c.parent_id && c.codigo && !c.codigo.includes('.'));
        const codes = g1Cats.map(c => parseInt(c.codigo, 10)).filter(n => !isNaN(n));
        const nextNum = Math.max(...codes, 0) + 1;
        document.getElementById('planoCodigo').value = nextNum.toString().padStart(2, '0');
        return;
    }

    const parentLevel = parentCode.split('.').length; // 1 = G1, 2 = G2, 3 = G3...
    const targetLevel = parentLevel + 1; // 2 = G2, 3 = G3, 4 = G4...

    // Buscar TODAS as contas existentes do mesmo nível (targetLevel) no sistema para manter a sequência global contínua
    const sameLevelCats = (state.categorias || []).filter(c => c.codigo && c.codigo.split('.').length === targetLevel);

    // Extrair o último bloco numérico de cada conta para achar o maior número global já utilizado no sistema
    const globalLastNumbers = sameLevelCats.map(c => {
        const parts = c.codigo.split('.');
        const lastPart = parts[parts.length - 1];
        return parseInt(lastPart, 10);
    }).filter(n => !isNaN(n));

    const globalNextNum = Math.max(...globalLastNumbers, 0) + 1;

    let padLen = 4;
    if (sameLevelCats.length > 0) {
        // Mantém a mesma quantidade de dígitos usada pelas contas do mesmo nível no sistema
        const sampleLastPart = sameLevelCats[0].codigo.split('.').pop();
        padLen = sampleLastPart.length;
    } else {
        if (targetLevel === 2) padLen = 3;      // G2: 3 dígitos (Ex: 011, 012)
        else if (targetLevel >= 3) padLen = 4;  // G3, G4: 4 dígitos (Ex: 0089, 0090)
    }

    const code = `${parentCode}.${globalNextNum.toString().padStart(padLen, '0')}`;
    document.getElementById('planoCodigo').value = code;
}

async function handlePlanoSubmit(e) {
    e.preventDefault();
    const id = document.getElementById('planoId').value;
    const formData = new FormData(e.target);
    const data = Object.fromEntries(formData.entries());
    if (!data.parent_id) data.parent_id = null;

    delete data.id;

    try {
        if (id) {
            const { error } = await supabaseClient.from('fin_plano_contas').update(data).eq('id', id);
            if (error) throw error;
            if (typeof registrarLog === 'function') registrarLog('financeiro', 'ALTERAÇÃO', `DETALHE: Editou conta no plano: ${data.codigo} - ${data.nome}`);
        } else {
            const { error } = await supabaseClient.from('fin_plano_contas').insert([data]);
            if (error) throw error;
            if (typeof registrarLog === 'function') registrarLog('financeiro', 'INCLUSÃO', `DETALHE: Cadastrou conta no plano: ${data.codigo} - ${data.nome}`);
        }

        showToast('Conta salva!', 'success');
        closeModal('planoModal');
        await loadInitialData();
        renderConfig();
        updateDropdowns();
    } catch (err) {
        showToast('Erro: ' + err.message, 'error');
    }
}

async function deletePlanoItem(id) {
    if (!confirm('Deseja excluir esta conta? Subcontas também serão removidas.')) return;
    try {
        const item = state.categorias.find(c => c.id === id);
        const { error } = await supabaseClient.from('fin_plano_contas').delete().eq('id', id);
        if (error) throw error;
        if (typeof registrarLog === 'function') registrarLog('financeiro', 'EXCLUSÃO', `DETALHE: Excluiu conta do plano: ${item ? item.codigo + ' - ' + item.nome : id}`);
        await loadInitialData();
        renderConfig();
        updateDropdowns();
        showToast('Conta excluída!', 'success');
    } catch (e) { 
        let errMsg = e.message || String(e);
        if (errMsg.includes('violates foreign key constraint')) {
            if (errMsg.includes('on table "compras"')) {
                errMsg = 'Esta conta não pode ser excluída porque já está vinculada a um ou mais lançamentos no módulo de Compras.';
            } else if (errMsg.includes('on table "fin_lancamentos"')) {
                errMsg = 'Esta conta não pode ser excluída porque já possui lançamentos financeiros vinculados a ela.';
            } else {
                errMsg = 'Esta conta não pode ser excluída porque está sendo usada em outros registros do sistema.';
            }
        }
        showToast('Erro: ' + errMsg, 'error'); 
    }
}

// === CRUD CENTROS DE CUSTO ===
function openCustoModal(id = null) {
    if (typeof canDo === 'function' && !canDo('financeiro_config', id ? 'edit' : 'add')) {
        showToast('Você não tem permissão para esta ação.', 'error');
        return;
    }
    const modal = document.getElementById('custoModal');
    const form = document.getElementById('custoForm');
    const title = document.getElementById('custoModalTitle');

    form.reset();
    document.getElementById('custoId').value = id || '';

    if (id) {
        const item = state.centrosCusto.find(c => c.id === id);
        if (item) {
            title.innerText = 'Editar Centro de Custo';
            document.getElementById('custoParentId').value = item.parent_id || '';
            document.getElementById('custoCodigo').value = item.codigo;
            document.getElementById('custoNome').value = item.nome;
        }
    } else {
        title.innerText = 'Novo Centro de Custo';
        generateCustoCode();
    }

    modal.classList.add('active');
}

function generateCustoCode() {
    const parentId = document.getElementById('custoParentId').value;
    const parent = state.centrosCusto.find(c => c.id === parentId);
    const parentCode = parent ? parent.codigo : '';

    const children = state.centrosCusto.filter(c => c.parent_id === (parentId || null));
    let nextNum = 1;
    if (children.length > 0) {
        const codes = children.map(c => {
            const parts = c.codigo.split('.');
            return parseInt(parts[parts.length - 1]);
        }).filter(n => !isNaN(n));
        nextNum = Math.max(...codes, 0) + 1;
    }

    const code = parent ? `${parentCode}.${nextNum}` : nextNum.toString();
    document.getElementById('custoCodigo').value = code;
}

async function handleCustoSubmit(e) {
    e.preventDefault();
    const id = document.getElementById('custoId').value;
    const formData = new FormData(e.target);
    const data = Object.fromEntries(formData.entries());
    if (!data.parent_id) data.parent_id = null;
    delete data.id;

    try {
        if (id) {
            const { error } = await supabaseClient.from('fin_centros_custo').update(data).eq('id', id);
            if (error) throw error;
            if (typeof registrarLog === 'function') registrarLog('financeiro', 'ALTERAÇÃO', `DETALHE: Editou centro de custo: ${data.codigo} - ${data.nome}`);
        } else {
            const { error } = await supabaseClient.from('fin_centros_custo').insert([data]);
            if (error) throw error;
            if (typeof registrarLog === 'function') registrarLog('financeiro', 'INCLUSÃO', `DETALHE: Cadastrou centro de custo: ${data.codigo} - ${data.nome}`);
        }

        showToast('Centro de custo salvo!', 'success');
        closeModal('custoModal');
        await loadInitialData();
        renderConfig();
        updateDropdowns();
    } catch (err) {
        showToast('Erro: ' + err.message, 'error');
    }
}

async function deleteCustoItem(id) {
    if (!confirm('Deseja excluir este centro de custo?')) return;
    try {
        const item = state.centrosCusto.find(cc => cc.id === id);
        const { error } = await supabaseClient.from('fin_centros_custo').delete().eq('id', id);
        if (error) throw error;
        if (typeof registrarLog === 'function') registrarLog('financeiro', 'EXCLUSÃO', `DETALHE: Excluiu centro de custo: ${item ? item.codigo + ' - ' + item.nome : id}`);
        await loadInitialData();
        renderConfig();
        updateDropdowns();
        showToast('Centro de custo excluído!', 'success');
    } catch (e) { showToast('Erro: ' + e.message, 'error'); }
}

// === CRUD CONTAS BANCÁRIAS ===
function openBankAccountModal(id = null) {
    if (typeof canDo === 'function' && !canDo('financeiro_config', id ? 'edit' : 'add')) {
        showToast('Você não tem permissão para esta ação.', 'error');
        return;
    }
    const modal = document.getElementById('bankAccountModal');
    const form = document.getElementById('bankForm');
    const title = document.getElementById('bankModalTitle');

    form.reset();
    document.getElementById('bankId').value = id || '';

    if (id) {
        const item = state.contas.find(c => c.id === id);
        if (item) {
            title.innerText = 'Editar Conta Bancária';
            document.getElementById('bankNome').value = item.nome;
            document.getElementById('bankBanco').value = item.banco || '';
            document.getElementById('bankAgencia').value = item.agencia || '';
            document.getElementById('bankNumero').value = item.numero_conta || '';
            document.getElementById('bankSaldo').value = item.saldo_inicial || 0;
            document.getElementById('bankPix').value = item.pix || '';
        }
    } else {
        title.innerText = 'Nova Conta Bancária';
    }

    modal.classList.add('active');
}

async function handleBankSubmit(e) {
    e.preventDefault();
    const id = document.getElementById('bankId').value;
    const formData = new FormData(e.target);
    const data = Object.fromEntries(formData.entries());
    delete data.id;

    // Se for nova conta, saldo_atual = saldo_inicial
    if (!id) data.saldo_atual = data.saldo_inicial;

    try {
        if (id) {
            const { error } = await supabaseClient.from('fin_contas_bancarias').update(data).eq('id', id);
            if (error) throw error;
            if (typeof registrarLog === 'function') registrarLog('financeiro', 'ALTERAÇÃO', `DETALHE: Editou conta bancária: ${data.nome}`);
        } else {
            const { error } = await supabaseClient.from('fin_contas_bancarias').insert([data]);
            if (error) throw error;
            if (typeof registrarLog === 'function') registrarLog('financeiro', 'INCLUSÃO', `DETALHE: Cadastrou conta bancária: ${data.nome} (Saldo Inicial: R$ ${data.saldo_inicial})`);
        }

        showToast('Conta bancária salva!', 'success');
        closeModal('bankAccountModal');
        await loadInitialData();
        renderConfig();
        updateDropdowns();
    } catch (err) {
        showToast('Erro: ' + err.message, 'error');
    }
}

async function deleteBankItem(id) {
    if (!confirm('Deseja excluir esta conta bancária?')) return;
    try {
        const item = state.contas.find(c => c.id === id);
        const { error } = await supabaseClient.from('fin_contas_bancarias').delete().eq('id', id);
        if (error) throw error;
        if (typeof registrarLog === 'function') registrarLog('financeiro', 'EXCLUSÃO', `DETALHE: Excluiu conta bancária: ${item ? item.nome : id}`);
        await loadInitialData();
        renderConfig();
        updateDropdowns();
        showToast('Conta excluída!', 'success');
    } catch (e) { showToast('Erro: ' + e.message, 'error'); }
}

// === CRUD FORMAS DE PAGAMENTO ===
function openFormaModal(id = null) {
    if (typeof canDo === 'function' && !canDo('financeiro_config', id ? 'edit' : 'add')) {
        showToast('Você não tem permissão para esta ação.', 'error');
        return;
    }
    const modal = document.getElementById('formaModal');
    const form = document.getElementById('formaForm');
    const title = document.getElementById('formaModalTitle');

    form.reset();
    document.getElementById('formaId').value = id || '';

    if (id) {
        const item = state.formasPagamento.find(f => f.id === id);
        if (item) {
            title.innerText = 'Editar Forma de Pagamento';
            document.getElementById('formaNome').value = item.nome;
        }
    } else {
        title.innerText = 'Nova Forma de Pagamento';
    }

    modal.classList.add('active');
}

async function handleFormaSubmit(e) {
    e.preventDefault();
    const id = document.getElementById('formaId').value;
    const formData = new FormData(e.target);
    const data = Object.fromEntries(formData.entries());
    delete data.id;

    try {
        if (id) {
            const { error } = await supabaseClient.from('formas_pagamento').update(data).eq('id', id);
            if (error) throw error;
            if (typeof registrarLog === 'function') registrarLog('financeiro', 'ALTERAÇÃO', `DETALHE: Editou forma de pagamento: ${data.nome}`);
        } else {
            const { error } = await supabaseClient.from('formas_pagamento').insert([data]);
            if (error) throw error;
            if (typeof registrarLog === 'function') registrarLog('financeiro', 'INCLUSÃO', `DETALHE: Cadastrou forma de pagamento: ${data.nome}`);
        }

        showToast('Forma de pagamento salva!', 'success');
        closeModal('formaModal');
        await loadInitialData();
        renderConfig();
        updateDropdowns();
    } catch (err) {
        showToast('Erro: ' + err.message, 'error');
    }
}

async function deleteFormaItem(id) {
    if (!confirm('Deseja excluir esta forma de pagamento?')) return;
    try {
        const item = state.formasPagamento.find(f => f.id === id);
        const { error } = await supabaseClient.from('formas_pagamento').delete().eq('id', id);
        if (error) throw error;
        if (typeof registrarLog === 'function') registrarLog('financeiro', 'EXCLUSÃO', `DETALHE: Excluiu forma de pagamento: ${item ? item.nome : id}`);
        await loadInitialData();
        renderConfig();
        updateDropdowns();
        showToast('Forma excluída!', 'success');
    } catch (e) { showToast('Erro: ' + e.message, 'error'); }
}

// === CRUD ESPÉCIE DE NOTA ===
function openEspecieNotaModal(id = null) {
    if (typeof canDo === 'function' && !canDo('financeiro_config', id ? 'edit' : 'add')) {
        showToast('Você não tem permissão para esta ação.', 'error');
        return;
    }
    const modal = document.getElementById('especieNotaModal');
    const form = document.getElementById('especieNotaForm');
    const title = document.getElementById('especieNotaModalTitle');

    form.reset();
    document.getElementById('especieNotaId').value = id || '';

    if (id) {
        const item = state.especiesNota.find(e => e.id === id);
        if (item) {
            title.innerText = 'Editar Espécie de Nota';
            document.getElementById('especieNotaNome').value = item.nome;
        }
    } else {
        title.innerText = 'Cadastrar Espécie de Nota';
    }

    modal.classList.add('active');
}

async function handleEspecieNotaSubmit(e) {
    e.preventDefault();
    const id = document.getElementById('especieNotaId').value;
    const formData = new FormData(e.target);
    const data = Object.fromEntries(formData.entries());
    delete data.id;

    try {
        if (id) {
            const { error } = await supabaseClient.from('especies_nota').update(data).eq('id', id);
            if (error) throw error;
            if (typeof registrarLog === 'function') registrarLog('financeiro', 'ALTERAÇÃO', `DETALHE: Editou espécie de nota: ${data.nome}`);
        } else {
            const { error } = await supabaseClient.from('especies_nota').insert([data]);
            if (error) throw error;
            if (typeof registrarLog === 'function') registrarLog('financeiro', 'INCLUSÃO', `DETALHE: Cadastrou espécie de nota: ${data.nome}`);
        }

        showToast('Espécie de Nota salva!', 'success');
        closeModal('especieNotaModal');
        await loadInitialData();
        renderConfig();
        updateDropdowns();
    } catch (err) {
        showToast('Erro: ' + err.message, 'error');
    }
}

async function deleteEspecieNotaItem(id) {
    const item = state.especiesNota.find(e => e.id === id);
    if (!item) return;

    if (!confirm(`Deseja realmente excluir a espécie de nota "${item.nome}"?`)) return;

    try {
        const { error } = await supabaseClient.from('especies_nota').delete().eq('id', id);
        if (error) throw error;

        if (typeof registrarLog === 'function') registrarLog('financeiro', 'EXCLUSÃO', `DETALHE: Excluiu espécie de nota: ${item.nome}`);
        showToast('Espécie de Nota excluída!', 'success');
        await loadInitialData();
        renderConfig();
        updateDropdowns();
    } catch (err) {
        showToast('Erro: ' + err.message, 'error');
    }
}

// ==========================================
// SELEÇÃO E AÇÕES EM LOTE
// ==========================================

let selectedType = 'PAGAR'; // Controla qual tipo de lote está ativo

window.toggleSelectAll = (tipo, masterCheckbox) => {
    selectedType = tipo;
    const tbody = document.getElementById(`tbody-${tipo.toLowerCase()}`);
    if (!tbody) return;
    
    const checkboxes = tbody.querySelectorAll('.chk-bulk-select');
    checkboxes.forEach(chk => chk.checked = masterCheckbox.checked);
    
    window.updateBulkActionBar(tipo);
};

window.updateBulkActionBar = (tipo) => {
    selectedType = tipo;
    const tbody = document.getElementById(`tbody-${tipo.toLowerCase()}`);
    if (!tbody) return;
    
    const checked = tbody.querySelectorAll('.chk-bulk-select:checked');
    const bar = document.getElementById('bulkActionsBar');
    const countSpan = document.getElementById('bulkSelectedCount');
    
    if (checked.length > 0) {
        if (countSpan) countSpan.innerText = checked.length;
        if (bar) bar.style.display = 'flex';
    } else {
        if (bar) bar.style.display = 'none';
        // Desmarcar master checkbox se tudo foi desmarcado
        const masterChk = document.getElementById(`chkAll${tipo === 'PAGAR' ? 'Pagar' : 'Receber'}`);
        if (masterChk) masterChk.checked = false;
    }
};

window.openBulkPaymentModal = () => {
    const modal = document.getElementById('bulkPaymentModal');
    const form = document.getElementById('bulkPaymentForm');
    if (!modal || !form) return;
    
    form.reset();
    document.getElementById('bulkPayData').value = new Date().toISOString().split('T')[0];
    
    const selectConta = document.getElementById('bulkPayConta');
    selectConta.innerHTML = state.contas.map(c => `<option value="${c.id}">${c.nome} (Saldo: ${formatCurrency(c.saldo_atual)})</option>`).join('');
    
    modal.classList.add('active');
};

// Enviar formulário de baixa em lote
async function handleBulkPayment(e) {
    e.preventDefault();
    const dataPagamento = document.getElementById('bulkPayData').value;
    const contaId = document.getElementById('bulkPayConta').value;
    const forma = document.getElementById('bulkPayForma').value;
    
    const tbody = document.getElementById(`tbody-${selectedType.toLowerCase()}`);
    if (!tbody) return;
    
    const checked = tbody.querySelectorAll('.chk-bulk-select:checked');
    if (checked.length === 0) return;
    
    const ids = Array.from(checked).map(chk => chk.value);
    
    try {
        const conta = state.contas.find(c => c.id === contaId);
        if (!conta) throw new Error('Conta bancária inválida');
        
        let totalPagoLote = 0;
        let countSucesso = 0;
        
        for (const id of ids) {
            const l = state.lancamentos.find(item => item.id === id);
            if (!l || l.status === 'PAGO') continue;
            
            const valorRestante = l.valor_total - l.valor_pago;
            const novoValorPago = l.valor_total; // Baixa total no lote
            
            // 1. Atualizar o lançamento
            const { error: errL } = await supabaseClient.from('fin_lancamentos').update({
                valor_pago: novoValorPago,
                status: 'PAGO',
                data_pagamento: dataPagamento,
                conta_bancaria_id: contaId,
                forma_pagamento: forma
            }).eq('id', id);
            
            if (errL) {
                console.error(`Erro ao baixar lançamento ${id}:`, errL);
                continue;
            }
            
            const fator = l.tipo === 'PAGAR' ? -1 : 1;
            totalPagoLote += (valorRestante * fator);
            countSucesso++;
        }
        
        // 2. Atualizar o saldo da conta uma única vez para o lote inteiro
        if (countSucesso > 0) {
            const novoSaldo = parseFloat(conta.saldo_atual) + totalPagoLote;
            const { error: errC } = await supabaseClient.from('fin_contas_bancarias').update({
                saldo_atual: novoSaldo
            }).eq('id', contaId);
            
            if (errC) console.error("Erro ao atualizar saldo da conta:", errC);
        }
        
        closeModal('bulkPaymentModal');
        await loadInitialData();
        renderAll();
        showToast(`${countSucesso} lançamentos baixados com sucesso!`, 'success');
        
        if (typeof registrarLog === 'function') registrarLog('financeiro', 'ALTERAÇÃO', `DETALHE: Realizou baixa em lote de ${countSucesso} lançamentos (Conta: ${conta.nome})`);

        // Esconder barra
        const bar = document.getElementById('bulkActionsBar');
        if (bar) bar.style.display = 'none';
        
    } catch (err) {
        showToast('Erro na baixa em lote: ' + err.message, 'error');
    }
}

window.deleteBulkSelected = async () => {
    const tbody = document.getElementById(`tbody-${selectedType.toLowerCase()}`);
    if (!tbody) return;
    
    const checked = tbody.querySelectorAll('.chk-bulk-select:checked');
    if (checked.length === 0) return;
    
    const ids = Array.from(checked).map(chk => chk.value);
    
    // Bloqueio de exclusão em lote para notas pagas sem parcelas em aberto
    const paidItems = ids.map(id => state.lancamentos.find(item => item.id === id)).filter(l => {
        if (!l) return false;
        const isPago = (l.status === 'PAGO' || l.status === 'RECEBIDO' || (parseFloat(l.valor_pago) >= parseFloat(l.valor_total) && parseFloat(l.valor_total) > 0));
        const parcs = (state.lancamentos || []).filter(p => p.pai_id === l.id);
        const temAberta = parcs.some(p => p.status === 'ABERTO' || p.status === 'PARCIAL' || p.status === 'ATRASADO');
        return isPago && !temAberta;
    });

    if (paidItems.length > 0) {
        showToast(`Não é possível excluir títulos pagos (${paidItems.length} selecionado(s)). É necessário estorná-los primeiro.`, 'warning');
        alert(`Operação Bloqueada!\n\nVocê selecionou ${paidItems.length} lançamento(s) que já foram quitados/pagos.\n\nTítulos quitados não podem ser excluídos. Realize primeiro o estorno da baixa para que retornem a pendente.`);
        return;
    }

    if (!confirm(`Deseja realmente excluir ${ids.length} lançamentos selecionados?`)) return;
    
    openPinModal(async () => {
        try {
            let countSucesso = 0;
            const comprasParaReverter = new Set();
            const detalhesExcluidos = [];
            
            for (const id of ids) {
                const l = state.lancamentos.find(item => item.id === id);
                if (l) {
                    if (l.compra_id) comprasParaReverter.add(l.compra_id);
                    const cod = l.codigo_sequencial ? `Cód: ${l.codigo_sequencial}` : 'S/C';
                    const valStr = formatCurrency(l.valor_total || 0);
                    detalhesExcluidos.push(`[${cod}] ${l.tipo || ''}: ${l.descricao || 'Sem descrição'} (${l.entidade_nome || 'Favorecido N/I'} - ${valStr})`);
                }
                const { error } = await supabaseClient.from('fin_lancamentos').delete().eq('id', id);
                if (!error) countSucesso++;
            }
            
            // Reverter integrado_financeiro para as compras que não possuem mais nenhum lançamento ativo
            for (const compraId of comprasParaReverter) {
                const { data: outros } = await supabaseClient
                    .from('fin_lancamentos')
                    .select('id')
                    .eq('compra_id', compraId);
                
                if (!outros || outros.length === 0) {
                    await supabaseClient
                        .from('compras')
                        .update({ integrado_financeiro: false, data_integracao: null })
                        .eq('id', compraId);
                }
            }
            
            await loadInitialData();
            renderAll();
            showToast(`${countSucesso} lançamentos excluídos!`, 'success');

            if (typeof registrarLog === 'function') {
                const descLog = `DETALHE: Excluiu ${countSucesso} lançamento(s) em lote:\n• ` + detalhesExcluidos.join('\n• ');
                registrarLog('financeiro', 'EXCLUSÃO EM LOTE', descLog);
            }
            
            const bar = document.getElementById('bulkActionsBar');
            if (bar) bar.style.display = 'none';
            
        } catch (err) {
            showToast('Erro ao excluir: ' + err.message, 'error');
        }
    });
};


// ==========================================
// CONCILIAÇÃO BANCÁRIA (OFX / CSV)
// ==========================================
state.extratoParsed = [];
state.selectedExtratoItem = null;

window.handleOFXUpload = function(input) {
    const file = input.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = function(e) {
        try {
            const text = e.target.result;
            
            // Parser Simples de OFX (SGML/XML)
            const transactions = [];
            const regex = /<STMTTRN>([\s\S]*?)<\/STMTTRN>/g;
            let match;
            
            while ((match = regex.exec(text)) !== null) {
                const content = match[1];
                
                const trntype = getValue(content, 'TRNTYPE');
                const dtposted = getValue(content, 'DTPOSTED');
                const trnamt = getValue(content, 'TRNAMT');
                const fitid = getValue(content, 'FITID');
                const memo = getValue(content, 'MEMO') || getValue(content, 'NAME') || 'Transação Bancária';
                
                if (trnamt && dtposted) {
                    const amount = parseFloat(trnamt);
                    const rawDate = dtposted.substring(0, 8); // YYYYMMDD
                    const formattedDate = `${rawDate.substring(0, 4)}-${rawDate.substring(4, 6)}-${rawDate.substring(6, 8)}`;
                    
                    transactions.push({
                        id: fitid || 'fit-' + Math.random().toString(36).substr(2, 9),
                        tipo: amount < 0 ? 'DEBIT' : 'CREDIT',
                        data: formattedDate,
                        valor: amount,
                        descricao: memo
                    });
                }
            }
            
            if (transactions.length === 0) {
                // Tenta parser CSV simples se não for OFX
                const lines = text.split('\n');
                lines.forEach((line, idx) => {
                    if (idx === 0 || !line.trim()) return;
                    const cols = line.split(/[;,]/);
                    if (cols.length >= 3) {
                        const rawDate = cols[0].replace(/\D/g, ''); // tentar DDMMAAAA ou AAAAMMDD
                        let date = new Date().toISOString().split('T')[0];
                        if (rawDate.length === 8) {
                            date = `${rawDate.substring(4, 8)}-${rawDate.substring(2, 4)}-${rawDate.substring(0, 2)}`;
                        }
                        const memo = cols[1].replace(/["']/g, '').trim();
                        const amount = parseFloat(cols[2].replace(',', '.'));
                        if (!isNaN(amount)) {
                            transactions.push({
                                id: 'csv-' + idx + '-' + Math.random().toString(36).substr(2, 5),
                                tipo: amount < 0 ? 'DEBIT' : 'CREDIT',
                                data: date,
                                valor: amount,
                                descricao: memo
                            });
                        }
                    }
                });
            }
            
            function getValue(source, tag) {
                const regexTag = new RegExp(`<${tag}>([^<\\r\\n]*)`, 'i');
                const m = source.match(regexTag);
                return m ? m[1].trim() : null;
            }
            
            if (transactions.length > 0) {
                state.extratoParsed = transactions;
                state.selectedExtratoItem = transactions[0]; // seleciona o primeiro por padrão
                showToast(`${transactions.length} transações importadas!`, 'success');
                renderConciliacao();
            } else {
                showToast("Nenhuma transação encontrada no arquivo.", "error");
            }
        } catch (err) {
            console.error("Erro OFX:", err);
            showToast("Falha ao ler arquivo: " + err.message, "error");
        }
    };
    reader.readAsText(file);
    input.value = '';
};

window.renderConciliacao = function() {
    const extratoList = document.getElementById('extratoList');
    const matchList = document.getElementById('matchList');
    if (!extratoList || !matchList) return;

    if (state.extratoParsed.length === 0) {
        extratoList.innerHTML = `
            <div class="empty-state" style="text-align: center; padding: 3rem; color: var(--text-muted);">
                <i data-lucide="info" style="width: 48px; height: 48px; margin-bottom: 1rem; opacity: 0.5;"></i>
                <p>Importe um extrato bancário para começar a conciliação.</p>
            </div>
        `;
        matchList.innerHTML = `
            <div class="empty-state" style="text-align: center; padding: 3rem; color: var(--text-muted);">
                <p>Selecione uma transação do extrato para ver as sugestões de vínculo.</p>
            </div>
        `;
        if (window.lucide) lucide.createIcons();
        return;
    }

    // Renderizar Extrato Bancário
    extratoList.innerHTML = state.extratoParsed.map(item => {
        const isSelected = state.selectedExtratoItem && state.selectedExtratoItem.id === item.id;
        const color = item.valor < 0 ? 'var(--expense)' : 'var(--income)';
        const sign = item.valor < 0 ? '' : '+';
        
        return `
            <div class="conc-item ${isSelected ? 'active' : ''}" 
                 onclick="selectExtratoItem('${item.id}')"
                 style="padding: 1rem; border: 1px solid ${isSelected ? 'var(--primary)' : 'rgba(255,255,255,0.05)'}; 
                        background: ${isSelected ? 'rgba(99, 102, 241, 0.1)' : 'rgba(255,255,255,0.01)'}; 
                        border-radius: 12px; margin-bottom: 0.8rem; cursor: pointer; display: flex; justify-content: space-between; align-items: center; transition: all 0.2s;">
                <div>
                    <div style="font-weight: 700; font-size: 0.9rem; max-width: 250px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${item.descricao}</div>
                    <div style="font-size: 0.75rem; color: var(--text-muted); margin-top: 4px;">${formatDate(item.data)}</div>
                </div>
                <div style="font-weight: 800; color: ${color}; font-size: 1.1rem; text-align: right;">
                    ${sign}${formatCurrency(item.valor)}
                </div>
            </div>
        `;
    }).join('');

    // Renderizar Sugestões para o Item Selecionado
    const selected = state.selectedExtratoItem;
    if (!selected) {
        matchList.innerHTML = `
            <div class="empty-state" style="text-align: center; padding: 3rem; color: var(--text-muted);">
                <p>Selecione uma transação do extrato.</p>
            </div>
        `;
        return;
    }

    const valorAbs = Math.abs(selected.valor);
    const targetTipo = selected.valor < 0 ? 'PAGAR' : 'RECEBER';

    // Algoritmo de Busca Inteligente de Matches (suporta notas pendentes, saldos parciais e notas já baixadas)
    const suggestions = state.lancamentos.filter(l => {
        if (l.status === 'CANCELADO') return false;
        if (l.tipo !== targetTipo) return false;
        
        const vTotal = parseFloat(l.valor_total) || 0;
        const vPago = parseFloat(l.valor_pago) || 0;
        const vTrib = l.tipo === 'RECEBER' ? (parseFloat(l.valor_tributo_total) || 0) : 0;
        const vLiquidoEsperado = Math.max(0, vTotal - vTrib);
        const vSaldoPendente = Math.max(0, vLiquidoEsperado - vPago);

        const candidateDiffs = [];
        if (l.status === 'PAGO' || l.status === 'RECEBIDO') {
            candidateDiffs.push(Math.abs(vPago - valorAbs));
            candidateDiffs.push(Math.abs(vTotal - valorAbs));
        } else if (l.status === 'PARCIAL') {
            candidateDiffs.push(Math.abs(vSaldoPendente - valorAbs));
            if (vPago > 0) candidateDiffs.push(Math.abs(vPago - valorAbs));
            candidateDiffs.push(Math.abs(vTotal - valorAbs));
        } else {
            candidateDiffs.push(Math.abs(vLiquidoEsperado - valorAbs));
            candidateDiffs.push(Math.abs(vTotal - valorAbs));
        }

        const minDiff = Math.min(...candidateDiffs);
        if (minDiff > 1.5) return false; // Diferença máxima de R$ 1,50

        // Margem de data de até 20 dias
        const refDateStr = (l.data_pagamento && (l.status === 'PAGO' || l.status === 'RECEBIDO' || l.status === 'PARCIAL'))
            ? l.data_pagamento
            : l.data_vencimento;
        const lDate = new Date((refDateStr || selected.data) + 'T12:00:00');
        const extDate = new Date(selected.data + 'T12:00:00');
        const dayDiff = Math.abs(lDate - extDate) / (1000 * 60 * 60 * 24);
        
        return dayDiff <= 20;
    });

    // Ordena por maior relevância (diferença de valor e proximidade de data)
    suggestions.sort((a, b) => {
        const getMinDiff = (item) => {
            const vt = parseFloat(item.valor_total) || 0;
            const vp = parseFloat(item.valor_pago) || 0;
            const sp = Math.max(0, vt - vp);
            return Math.min(Math.abs(vt - valorAbs), Math.abs(vp - valorAbs), Math.abs(sp - valorAbs));
        };
        const diffA = getMinDiff(a);
        const diffB = getMinDiff(b);
        if (diffA !== diffB) return diffA - diffB;

        const dateA = new Date((a.data_pagamento || a.data_vencimento || selected.data) + 'T12:00:00');
        const dateB = new Date((b.data_pagamento || b.data_vencimento || selected.data) + 'T12:00:00');
        return Math.abs(dateA - new Date(selected.data + 'T12:00:00')) - Math.abs(dateB - new Date(selected.data + 'T12:00:00'));
    });

    if (suggestions.length === 0) {
        matchList.innerHTML = `
            <div style="background: rgba(255,255,255,0.02); border: 1px dashed rgba(255,255,255,0.1); border-radius: 16px; padding: 2.5rem; text-align: center;">
                <i data-lucide="search-code" style="width: 36px; height: 36px; color: var(--text-muted); margin-bottom: 1rem; opacity: 0.5;"></i>
                <p style="font-weight: 700; color: #cbd5e1; margin-bottom: 0.5rem;">Nenhuma correspondência exata encontrada</p>
                <p style="font-size: 0.8rem; color: var(--text-muted); margin-bottom: 1.5rem;">Não encontramos nenhum lançamento com vencimento próximo e valor de ${formatCurrency(valorAbs)}.</p>
                <button class="btn-primary-new" onclick="lancarConciliacaoRapida()" style="margin: 0 auto; font-size: 0.85rem; padding: 0.6rem 1.2rem;">
                    <i data-lucide="plus-circle"></i> Criar Lançamento Rápido
                </button>
            </div>
        `;
    } else {
        matchList.innerHTML = suggestions.map((s, idx) => {
            const isJaPago = (s.status === 'PAGO' || s.status === 'RECEBIDO');
            const isParc = (s.status === 'PARCIAL');
            const sPago = parseFloat(s.valor_pago) || 0;
            const sTotal = parseFloat(s.valor_total) || 0;
            const sFalta = Math.max(0, sTotal - sPago);
            const isPerfect = Math.abs(sTotal - valorAbs) < 0.01 || Math.abs(sPago - valorAbs) < 0.01 || Math.abs(sFalta - valorAbs) < 0.01;
            
            let statusBadgeHtml = '';
            if (isJaPago) {
                statusBadgeHtml = `<span class="status-badge status-pago" style="font-size: 0.65rem; padding: 2px 6px; background: rgba(16, 185, 129, 0.15); color: #10b981;">Já Baixado (${formatCurrency(sPago)})</span>`;
            } else if (isParc) {
                statusBadgeHtml = `<span class="status-badge status-aberto" style="font-size: 0.65rem; padding: 2px 6px; background: rgba(2, 132, 199, 0.15); color: #0284c7;">Parcial (Falta: ${formatCurrency(sFalta)})</span>`;
            } else if (isPerfect) {
                statusBadgeHtml = `<span class="status-badge status-pago" style="font-size: 0.65rem; padding: 2px 6px; background: rgba(16, 185, 129, 0.15); color: #10b981;">Sugestão Ideal</span>`;
            }
            
            return `
                <div style="background: rgba(255,255,255,0.02); border: 1px solid rgba(255,255,255,0.05); border-radius: 16px; padding: 1.2rem; margin-bottom: 1rem; display: flex; justify-content: space-between; align-items: center; gap: 1rem;">
                    <div>
                        <div style="display: flex; align-items: center; gap: 0.6rem;">
                            <span style="font-weight: 800; font-family: 'JetBrains Mono'; color: var(--primary); font-size: 0.85rem;">#${s.codigo_sequencial || s.id.substring(0,8)}</span>
                            ${statusBadgeHtml}
                        </div>
                        <div style="font-weight: 700; font-size: 1rem; color: white; margin-top: 6px;">${s.entidade_nome || 'Lançamento Geral'}</div>
                        <div style="font-size: 0.8rem; color: #94a3b8; margin-top: 4px;">${s.descricao || ''}</div>
                        <div style="font-size: 0.75rem; color: var(--text-muted); margin-top: 6px;">
                            ${isJaPago ? `Data Baixa: ${formatDate(s.data_pagamento || s.data_vencimento)} | Pago: ${formatCurrency(sPago)}` : `Vencimento: ${formatDate(s.data_vencimento)} | Total: ${formatCurrency(sTotal)}${isParc ? ` (Falta: ${formatCurrency(sFalta)})` : ''}`}
                        </div>
                    </div>
                    <button class="btn-primary" onclick="vincularConciliacao('${s.id}')" style="background: #10b981; border: none; border-radius: 8px; padding: 0.6rem 1.2rem; font-weight: 800; font-size: 0.8rem; cursor: pointer; display: flex; align-items: center; gap: 0.4rem;">
                        <i data-lucide="link"></i> ${isJaPago ? 'Conciliar Baixa' : 'Conciliar e Baixar'}
                    </button>
                </div>
            `;
        }).join('');
    }

    if (window.lucide) lucide.createIcons();
};

window.selectExtratoItem = function(id) {
    const item = state.extratoParsed.find(x => x.id === id);
    if (item) {
        state.selectedExtratoItem = item;
        renderConciliacao();
    }
};

window.vincularConciliacao = async function(lancamentoId) {
    const selected = state.selectedExtratoItem;
    const contaId = document.getElementById('concContaSelect').value;
    
    if (!selected || !contaId) {
        showToast("Por favor, selecione uma conta bancária.", "error");
        return;
    }

    try {
        const l = state.lancamentos.find(item => item.id === lancamentoId);
        const conta = state.contas.find(c => c.id === contaId);
        
        if (!l || !conta) throw new Error("Lançamento ou conta não encontrada.");

        const valorAbs = Math.abs(selected.valor);
        const jaEstavaLiquidado = (l.status === 'PAGO' || l.status === 'RECEBIDO');

        if (!jaEstavaLiquidado) {
            // Se ainda não estava quitado, efetua a baixa correspondente
            const valorJaPago = parseFloat(l.valor_pago) || 0;
            const novoValorPago = valorJaPago + valorAbs;
            const valorEsperadoTotal = l.tipo === 'RECEBER'
                ? Math.max(0, (parseFloat(l.valor_total) || 0) - (parseFloat(l.valor_tributo_total) || 0))
                : (parseFloat(l.valor_total) || 0);
            const isTotal = novoValorPago >= (valorEsperadoTotal - 0.05);
            const novoStatus = isTotal ? (l.tipo === 'RECEBER' ? 'RECEBIDO' : 'PAGO') : 'PARCIAL';

            const updatePayload = {
                status: novoStatus,
                valor_pago: novoValorPago,
                data_pagamento: selected.data,
                conta_bancaria_id: contaId,
                forma_pagamento: l.forma_pagamento || 'TRANSFERENCIA'
            };

            const { error: errL } = await supabaseClient.from('fin_lancamentos').update(updatePayload).eq('id', lancamentoId);
            if (errL) throw errL;

            // Atualizar saldo da conta apenas para valores que ainda não tinham sido baixados manualmente
            const fator = l.tipo === 'PAGAR' ? -1 : 1;
            const novoSaldo = parseFloat(conta.saldo_atual) + (valorAbs * fator);
            const { error: errC } = await supabaseClient.from('fin_contas_bancarias').update({
                saldo_atual: novoSaldo
            }).eq('id', contaId);
            if (errC) throw errC;
        } else {
            // Já estava quitado previamente no sistema: vincula a conta bancária sem duplicar débito de saldo
            const { error: errL } = await supabaseClient.from('fin_lancamentos').update({
                conta_bancaria_id: contaId
            }).eq('id', lancamentoId);
            if (errL) throw errL;
        }

        // Remover do extrato temporário local
        state.extratoParsed = state.extratoParsed.filter(x => x.id !== selected.id);
        state.selectedExtratoItem = state.extratoParsed[0] || null;

        showToast("Conciliação vinculada com sucesso!", "success");
        if (typeof registrarLog === 'function') registrarLog('financeiro', 'ALTERAÇÃO', `DETALHE: Conciliou lançamento (${l.tipo}): ${l.descricao} com extrato bancário (Valor: R$ ${valorAbs})`);
        await loadInitialData();
        renderAll();
        renderConciliacao();
    } catch (err) {
        showToast("Erro ao conciliar: " + err.message, "error");
    }
};

window.lancarConciliacaoRapida = async function() {
    const selected = state.selectedExtratoItem;
    const contaId = document.getElementById('concContaSelect').value;
    
    if (!selected || !contaId) return;

    try {
        const conta = state.contas.find(c => c.id === contaId);
        if (!conta) throw new Error("Conta bancária inválida.");

        const valorAbs = Math.abs(selected.valor);
        const record = {
            tipo: selected.valor < 0 ? 'PAGAR' : 'RECEBER',
            data_emissao: selected.data,
            data_vencimento: selected.data,
            data_pagamento: selected.data,
            entidade_nome: 'Transação Extrato',
            valor_total: valorAbs,
            valor_pago: valorAbs,
            status: 'PAGO',
            descricao: selected.descricao,
            conta_bancaria_id: contaId,
            forma_pagamento: 'TRANSFERENCIA'
        };

        const { error: inErr } = await supabaseClient.from('fin_lancamentos').insert([record]);
        if (inErr) throw inErr;

        // Atualizar saldo
        const fator = selected.valor < 0 ? -1 : 1;
        const novoSaldo = parseFloat(conta.saldo_atual) + (valorAbs * fator);
        const { error: errC } = await supabaseClient.from('fin_contas_bancarias').update({
            saldo_atual: novoSaldo
        }).eq('id', contaId);

        if (errC) throw errC;

        state.extratoParsed = state.extratoParsed.filter(x => x.id !== selected.id);
        state.selectedExtratoItem = state.extratoParsed[0] || null;

        showToast("Lançamento rápido criado e conciliado!", "success");
        if (typeof registrarLog === 'function') registrarLog('financeiro', 'INCLUSÃO', `DETALHE: Lançamento rápido e conciliação criada pelo extrato: ${record.descricao} (Valor: R$ ${record.valor_total})`);
        await loadInitialData();
        renderAll();
        renderConciliacao();
    } catch (err) {
        showToast("Erro ao criar lançamento: " + err.message, "error");
    }
};

window.toggleExportPlanoDropdown = function() {
    const dropdown = document.getElementById('exportPlanoDropdown');
    if (!dropdown) return;
    if (dropdown.style.display === 'none' || !dropdown.style.display) {
        dropdown.style.display = 'block';
    } else {
        dropdown.style.display = 'none';
    }
};

// Fechar dropdown de exportação ao clicar fora
document.addEventListener('click', function(e) {
    const dropdown = document.getElementById('exportPlanoDropdown');
    const btn = document.getElementById('btn-export-plano');
    if (dropdown && btn && !btn.contains(e.target) && !dropdown.contains(e.target)) {
        dropdown.style.display = 'none';
    }
});

window.exportPlano = function(format) {
    const dropdown = document.getElementById('exportPlanoDropdown');
    if (dropdown) dropdown.style.display = 'none';

    if (!state.categorias || state.categorias.length === 0) {
        showToast('Nenhum plano de contas para exportar.', 'warning');
        return;
    }

    if (format === 'excel') {
        const rows = [
            ['FrotaLink - Plano de Contas'],
            [],
            ['Código', 'Descrição', 'Nível']
        ];
        state.categorias.forEach(c => {
            const level = c.codigo.split('.').length;
            rows.push([c.codigo, c.nome, 'G' + level]);
        });

        try {
            const ws = XLSX.utils.aoa_to_sheet(rows);
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, "Plano de Contas");
            XLSX.writeFile(wb, "Plano_de_Contas.xlsx");
            showToast("Plano de contas exportado em Excel!", "success");
        } catch(e) {
            showToast("Falha ao exportar excel: " + e.message, "error");
        }
    } else if (format === 'pdf') {
        try {
            const { jsPDF } = window.jspdf;
            const doc = new jsPDF('p', 'mm', 'a4');
            
            // Title
            doc.setFontSize(16);
            doc.setTextColor(30, 41, 59); // Slate 800
            doc.text("Plano de Contas", 14, 20);
            
            doc.setFontSize(10);
            doc.setTextColor(100, 116, 139); // Slate 500
            doc.text("Relatório de categorias cadastradas no sistema", 14, 26);
            
            // Build table rows
            const body = state.categorias.map(c => {
                const level = c.codigo.split('.').length;
                return [c.codigo, c.nome, 'G' + level];
            });
            
            doc.autoTable({
                startY: 32,
                head: [['Código', 'Descrição', 'Nível']],
                body: body,
                theme: 'striped',
                headStyles: { fillColor: [92, 96, 245] }, // primary color
                styles: { fontSize: 9 }
            });
            
            doc.save("Plano_de_Contas.pdf");
            showToast("Plano de contas exportado em PDF!", "success");
        } catch(e) {
            console.error(e);
            showToast("Falha ao exportar PDF: " + e.message, "error");
        }
    }
};

// ─────────────────────────────────────────────────────────────────────────────
// 🌿 LOGICA DE AUTOCOMPLETE PARA ENTRADA DE NOTAS (COMPRAS DESIGN HARMONIZADO)
// ─────────────────────────────────────────────────────────────────────────────

let currentFinAutocompleteIndex = -1;

function positionFinDropdown(inputEl, resultsDiv) {
    const wrapper = inputEl.closest('.autocomplete-wrapper');
    if (!wrapper) return;
    
    // Se o wrapper tem position relative e o dropdown é absolute, ele se posiciona nativamente via CSS.
    // Mas garantimos que o width seja 100% ou coincida com o input.
    const rect = inputEl.getBoundingClientRect();
    const stylePos = window.getComputedStyle(resultsDiv).position;

    if (stylePos === 'fixed') {
        resultsDiv.style.top   = (rect.bottom + 4) + 'px';
        resultsDiv.style.left  = rect.left + 'px';
        resultsDiv.style.width = rect.width + 'px';
    } else {
        resultsDiv.style.top   = (inputEl.offsetTop + inputEl.offsetHeight + 4) + 'px';
        resultsDiv.style.left  = inputEl.offsetLeft + 'px';
        resultsDiv.style.width = inputEl.offsetWidth + 'px';
    }
}

window.addEventListener('scroll', () => {
    document.querySelectorAll('.autocomplete-wrapper').forEach(wrapper => {
        const resultsDiv = wrapper.querySelector('.autocomplete-results');
        const input = wrapper.querySelector('input');
        if (resultsDiv && resultsDiv.style.display !== 'none' && input) {
            positionFinDropdown(input, resultsDiv);
        }
    });
}, { passive: true });

window.handleFinAutocompleteKeydown = (e, inputEl) => {
    const resultsDiv = inputEl.parentElement.querySelector('.autocomplete-results');
    if (!resultsDiv || resultsDiv.style.display === 'none') return;

    const items = resultsDiv.querySelectorAll('.autocomplete-item');
    if (items.length === 0) return;

    if (e.key === 'ArrowDown') {
        e.preventDefault();
        currentFinAutocompleteIndex++;
        if (currentFinAutocompleteIndex >= items.length) currentFinAutocompleteIndex = 0;
        updateFinAutocompleteHighlight(items);
    } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        currentFinAutocompleteIndex--;
        if (currentFinAutocompleteIndex < 0) currentFinAutocompleteIndex = items.length - 1;
        updateFinAutocompleteHighlight(items);
    } else if (e.key === 'Enter' || ((e.key === ' ' || e.key === 'Spacebar' || e.code === 'Space') && currentFinAutocompleteIndex >= 0)) {
        if (currentFinAutocompleteIndex >= 0) {
            e.preventDefault();
            items[currentFinAutocompleteIndex].click();
            currentFinAutocompleteIndex = -1;
        }
    } else if (e.key === 'Escape') {
        e.preventDefault();
        resultsDiv.style.display = 'none';
        currentFinAutocompleteIndex = -1;
    }
};

function updateFinAutocompleteHighlight(items) {
    items.forEach((item, idx) => {
        if (idx === currentFinAutocompleteIndex) {
            item.style.background = 'rgba(45, 158, 107, 0.2)';
            item.scrollIntoView({ block: 'nearest' });
        } else {
            item.style.background = 'transparent';
        }
    });
}

window.setFinFavorecidoTipo = (tipo, el) => {
    state.favorecidoFiltroTipo = tipo;
    
    // Atualiza classe active nos chips
    const chipsContainer = document.getElementById('entryFavChips');
    if (chipsContainer) {
        chipsContainer.querySelectorAll('.fav-chip').forEach(c => c.classList.remove('active'));
    }
    if (el) el.classList.add('active');

    // Reexecuta a busca no input
    const input = document.getElementById('entryEntidadeSearch');
    if (input) {
        handleFinEntidadeSearch(input);
        input.focus();
    }
};

window.handleFinEntidadeSearch = (el) => {
    currentFinAutocompleteIndex = -1;
    const query = el.value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    const resultsDiv = el.parentElement.querySelector('.autocomplete-results');
    const hiddenId = document.getElementById('entryEntidade');
    
    if (el.value.trim() === '') {
        if (hiddenId) hiddenId.value = '';
    }

    const filtroAtivo = state.favorecidoFiltroTipo || 'ALL';

    // 1. Fornecedores
    const fornecedoresList = (state.fornecedores || []).map(f => ({
        id: f.id || f.nome,
        fId: f.id,
        plano_contas_id: f.plano_contas_id || null,
        nome: f.nome,
        fantasia: f.nome_fantasia || '',
        doc: f.cnpj_cpf || f.cnpj || f.cpf || '',
        tipo: 'FORNECEDOR',
        badgeClass: 'fav-badge-fornecedor',
        badgeLabel: 'Fornecedor'
    }));

    // 2. Motoristas (Frota)
    const motoristasList = (state.motoristasFrota || []).map(m => ({
        id: m.nome_completo,
        nome: m.nome_completo,
        fantasia: '',
        doc: m.cpf || (m.registro_cnh ? `CNH: ${m.registro_cnh}` : ''),
        tipo: 'FROTA',
        badgeClass: 'fav-badge-frota',
        badgeLabel: 'Motorista'
    }));

    // 3. Funcionários (DP)
    const funcionariosList = (state.funcionariosDP || []).map(dp => ({
        id: dp.nome_completo,
        nome: dp.nome_completo,
        fantasia: '',
        doc: dp.cpf || '',
        tipo: 'DP',
        badgeClass: 'fav-badge-dp',
        badgeLabel: 'DP'
    }));

    // 4. Motoristas / Prestadores (Comercial)
    const prestadoresList = (state.prestadoresComercial || []).map(p => ({
        id: p.nome_prestador,
        nome: p.nome_prestador,
        fantasia: '',
        doc: p.cpf || p.cnpj || '',
        tipo: 'COMERCIAL',
        badgeClass: 'fav-badge-comercial',
        badgeLabel: 'Comercial'
    }));

    // 5. Clientes (quando em busca geral 'ALL')
    const clientesList = (state.clientes || []).map(c => ({
        id: c.nome,
        nome: c.nome,
        fantasia: c.nome_fantasia || '',
        doc: c.cnpj_cpf || '',
        tipo: 'CLIENTE',
        badgeClass: 'fav-badge-cliente',
        badgeLabel: 'Cliente'
    }));

    // Concatena conforme o filtro selecionado
    let baseList = [];
    if (filtroAtivo === 'FORNECEDOR') {
        baseList = fornecedoresList;
    } else if (filtroAtivo === 'FROTA') {
        baseList = motoristasList;
    } else if (filtroAtivo === 'DP') {
        baseList = funcionariosList;
    } else if (filtroAtivo === 'COMERCIAL') {
        baseList = prestadoresList;
    } else {
        // ALL: Todos unificados
        baseList = [
            ...fornecedoresList,
            ...motoristasList,
            ...funcionariosList,
            ...prestadoresList,
            ...clientesList
        ];
    }

    // Filtragem por texto/documento/nome fantasia
    const matches = query.length === 0
        ? baseList.slice(0, 40)
        : baseList.filter(p => {
            const nameNorm = (p.nome || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
            const fantasiaNorm = (p.fantasia || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
            const doc = (p.doc || '').replace(/\D/g, '');
            const cleanQuery = query.replace(/\D/g, '');
            return nameNorm.includes(query) || fantasiaNorm.includes(query) || (cleanQuery.length > 0 && doc.includes(cleanQuery));
          }).slice(0, 40);

    if (matches.length === 0) {
        resultsDiv.innerHTML = '<div class="autocomplete-item" style="color:var(--text-muted); font-size:0.75rem;">Nenhum favorecido encontrado...</div>';
    } else {
        resultsDiv.innerHTML = matches.map(p => {
            const displayName = p.fantasia && p.fantasia !== p.nome
                ? `${p.nome} | ${p.fantasia}`
                : p.nome;

            return `
                <div class="autocomplete-item" onclick="selectFinEntidade('${p.nome.replace(/'/g, "\\'")}', this, '${p.tipo}')" style="padding: 0.6rem 0.8rem; border-bottom: 1px solid rgba(255,255,255,0.05); cursor: pointer;">
                    <div style="display:flex; align-items:center; gap:0.4rem; margin-bottom: 2px;">
                        <span class="fav-badge ${p.badgeClass}">${p.badgeLabel}</span>
                        <span class="prod-name" style="font-weight:700; font-size:0.83rem; color: #0f172a;">${displayName}</span>
                    </div>
                    ${p.doc ? `<span class="prod-meta" style="font-size:0.68rem; color:#64748b; font-weight:600;">DOC: ${p.doc}</span>` : ''}
                </div>
            `;
        }).join('');
    }
    
    positionFinDropdown(el, resultsDiv);
    resultsDiv.style.display = 'block';
};

window.handleFinClienteSearch = (el) => {
    currentFinAutocompleteIndex = -1;
    const query = el.value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    const resultsDiv = el.parentElement.querySelector('.autocomplete-results');
    
    const clientsList = (state.clientes || []).map(c => ({
        id: c.id,
        nome: c.nome || '',
        doc: c.cnpj_cpf || ''
    }));

    const matches = query.length === 0
        ? clientsList.slice(0, 30)
        : clientsList.filter(c => {
            const nameNorm = (c.nome || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
            const doc = (c.doc || '').replace(/\D/g, '');
            const cleanQuery = query.replace(/\D/g, '');
            return nameNorm.includes(query) || (cleanQuery.length > 0 && doc.includes(cleanQuery));
          }).slice(0, 30);

    if (matches.length === 0) {
        resultsDiv.innerHTML = '<div class="autocomplete-item" style="color:var(--text-muted); font-size:0.75rem;">Nenhum cliente encontrado...</div>';
    } else {
        resultsDiv.innerHTML = matches.map(c => `
            <div class="autocomplete-item" onclick="selectFinCliente('${c.nome.replace(/'/g, "\\'")}', '${(c.doc || '').replace(/'/g, "\\'")}', this)">
                <span class="prod-name">${c.nome}</span>
                <span class="prod-meta">DOC: ${c.doc || '—'}</span>
            </div>
        `).join('');
    }
    
    positionFinDropdown(el, resultsDiv);
    resultsDiv.style.display = 'block';
};

window.selectFinCliente = (nome, doc, itemEl) => {
    const wrapper = itemEl.closest('.autocomplete-wrapper');
    const searchInput = document.getElementById('receberEntidade');
    const cnpjInput = document.getElementById('receberCNPJ');
    const resultsDiv = wrapper ? wrapper.querySelector('.autocomplete-results') : null;

    if (searchInput) searchInput.value = nome;
    if (cnpjInput && doc) cnpjInput.value = formatCnpjDisplay(doc);

    if (resultsDiv) {
        resultsDiv.style.display = 'none';
        resultsDiv.innerHTML = '';
    }
};

window.selectFinEntidade = (nome, itemEl, tipo = null) => {
    const wrapper = (itemEl && typeof itemEl.closest === 'function') ? itemEl.closest('.autocomplete-wrapper') : document.getElementById('entryEntidadeSearch')?.closest('.autocomplete-wrapper');
    const searchInput = document.getElementById('entryEntidadeSearch');
    const hiddenId = document.getElementById('entryEntidade');
    const resultsDiv = wrapper ? wrapper.querySelector('.autocomplete-results') : null;

    if (searchInput) searchInput.value = nome;
    if (hiddenId) hiddenId.value = nome;
    if (resultsDiv) {
        resultsDiv.style.display = 'none';
        resultsDiv.innerHTML = '';
    }

    const catSearch = document.getElementById('entryCategoriaSearch');
    const catId = document.getElementById('entryCategoriaId');

    // Determinar o tipo da entidade caso não tenha sido fornecido diretamente
    let entidadeTipo = tipo;
    const nomeNorm = (nome || '').trim().toLowerCase();

    if (!entidadeTipo) {
        if (state.prestadoresComercial && state.prestadoresComercial.some(p => (p.nome_prestador || '').trim().toLowerCase() === nomeNorm)) {
            entidadeTipo = 'COMERCIAL';
        } else if (state.motoristasFrota && state.motoristasFrota.some(m => (m.nome_completo || '').trim().toLowerCase() === nomeNorm)) {
            entidadeTipo = 'FROTA';
        } else if (state.fornecedores && state.fornecedores.some(f => (f.nome || '').trim().toLowerCase() === nomeNorm)) {
            entidadeTipo = 'FORNECEDOR';
        } else if (state.funcionariosDP && state.funcionariosDP.some(dp => (dp.nome_completo || '').trim().toLowerCase() === nomeNorm)) {
            entidadeTipo = 'DP';
        }
    }

    try {
        const isMotorista = entidadeTipo === 'FROTA' || entidadeTipo === 'MOTORISTA' || 
            (state.motoristasFrota && state.motoristasFrota.some(m => (m.nome_completo || '').trim().toLowerCase() === nomeNorm));

        if (isMotorista) {
            // 🚛 1. Motorista (Frota/Casa) -> Auto-preencher '04.004.0001.0493 - 0493 - COMISSAO CASA'
            const catComissaoCasa = (state.categorias || []).find(c => 
                c.codigo === '04.004.0001.0493' || 
                (c.codigo && (c.codigo.endsWith('.0493') || c.codigo === '0493')) || 
                (c.nome && c.nome.toUpperCase().includes('COMISSAO CASA'))
            );

            if (catComissaoCasa) {
                const catLabel = (catComissaoCasa.codigo ? `${catComissaoCasa.codigo} - ` : '') + catComissaoCasa.nome;
                if (catSearch) catSearch.value = catLabel;
                if (catId) catId.value = catComissaoCasa.id;
            }

            // 🚛 2. Auto-preencher Descrição do primeiro item como 'Comissão Casa' caso esteja vazia
            const firstItemDesc = document.querySelector('#itemsContainer .item-row-v2 .item-desc');
            if (firstItemDesc && !firstItemDesc.value.trim()) {
                firstItemDesc.value = 'Comissão Casa';
            }
        } else if (entidadeTipo === 'COMERCIAL') {
            // 🌿 1. Prestador Comercial -> Auto-preencher '04.004.0001.0492 - 0492 - COMISSAO AGREGADO'
            const catComissao = (state.categorias || []).find(c => 
                c.codigo === '04.004.0001.0492' || 
                (c.codigo && (c.codigo.endsWith('.0492') || c.codigo === '0492')) || 
                (c.nome && c.nome.toUpperCase().includes('COMISSAO AGREGADO'))
            );

            if (catComissao) {
                const catLabel = (catComissao.codigo ? `${catComissao.codigo} - ` : '') + catComissao.nome;
                if (catSearch) catSearch.value = catLabel;
                if (catId) catId.value = catComissao.id;
            }

            // 🌿 2. Auto-preencher Descrição do primeiro item como 'Comissão Agregado' caso esteja vazia
            const firstItemDesc = document.querySelector('#itemsContainer .item-row-v2 .item-desc');
            if (firstItemDesc && !firstItemDesc.value.trim()) {
                firstItemDesc.value = 'Comissão Agregado';
            }
        } else if (entidadeTipo === 'FORNECEDOR') {
            // Fornecedor: aplicar o plano de contas padrão cadastrado nele, se existir
            let applied = false;
            if (state.fornecedores && state.fornecedores.length > 0) {
                const forn = state.fornecedores.find(f => (f.nome || '').trim().toLowerCase() === nomeNorm);
                if (forn && forn.plano_contas_id && state.categorias) {
                    const cat = state.categorias.find(c => c.id === forn.plano_contas_id);
                    if (cat) {
                        const catLabel = (cat.codigo ? `${cat.codigo} - ` : '') + cat.nome;
                        if (catSearch) catSearch.value = catLabel;
                        if (catId) catId.value = cat.id;
                        applied = true;
                    }
                }
            }
            if (!applied) {
                if (catSearch) catSearch.value = '';
                if (catId) catId.value = '';
            }
        } else {
            // Outro favorecido (DP, Cliente, etc.) -> Limpar plano de contas
            if (catSearch) catSearch.value = '';
            if (catId) catId.value = '';
        }

        // Validação imediata e checagem de duplicidade ao selecionar da lista
        if (typeof validateFavorecidoRealtime === 'function') validateFavorecidoRealtime(true);
        if (typeof checkPagarDuplicateRealtime === 'function') checkPagarDuplicateRealtime();
    } catch (err) {
        console.warn('Erro ao auto-preencher plano de contas para o favorecido:', err);
    }
};

// ─────────────────────────────────────────────────────────────────────────────
// 🌿 MULTI-SELECT PILLS STATE & LOGIC PARA FILTROS DE RELATÓRIO
// ─────────────────────────────────────────────────────────────────────────────
window.fhistSelectedFilters = {
    entidade: [],  // Array de nomes: ['Posto Ipiranga', 'Oficina Real']
    categoria: [], // Array de { id, label }: [{ id: '...', label: '04.004 - Manutenção' }]
    cc: [],        // Array de { id, label }: [{ id: '...', label: '01 - Matriz' }]
    conta: []      // Array de { id, label }: [{ id: '...', label: 'Sicredi' }]
};

function renderFhistTags(type) {
    const container = document.getElementById(`fhist-${type}-tags`);
    const hidden = document.getElementById(`fhist-${type}`);
    const input = document.getElementById(`fhist-${type}-search`);
    if (!container) return;

    const list = window.fhistSelectedFilters[type] || [];
    container.innerHTML = list.map((item, idx) => {
        const text = typeof item === 'object' ? (item.label || item.nome) : item;
        const escText = (text || '').replace(/"/g, '&quot;');
        return `
            <span class="fhist-tag" title="${escText}">
                <span>${escText}</span>
                <span class="fhist-tag-remove" onclick="removeFhistTag('${type}', ${idx}, event)">&times;</span>
            </span>
        `;
    }).join('');

    // Atualiza o hidden value
    if (hidden) {
        if (type === 'entidade') {
            hidden.value = JSON.stringify(list);
        } else {
            hidden.value = JSON.stringify(list.map(i => i.id));
        }
    }

    if (input) {
        if (list.length > 0) {
            input.placeholder = "+ adicionar mais...";
        } else {
            const placeholders = {
                entidade: "Digitar para buscar e adicionar...",
                categoria: "Digitar conta e adicionar...",
                cc: "Digitar centro e adicionar...",
                conta: "Digitar banco/conta e adicionar..."
            };
            input.placeholder = placeholders[type] || "Digitar para adicionar...";
        }
    }
}

window.addFhistTag = (type, item) => {
    if (!window.fhistSelectedFilters[type]) window.fhistSelectedFilters[type] = [];
    
    // Evita duplicatas
    const list = window.fhistSelectedFilters[type];
    if (type === 'entidade') {
        if (item && !list.includes(item)) list.push(item);
    } else {
        if (item && item.id && !list.some(i => i.id === item.id)) list.push(item);
    }

    renderFhistTags(type);

    const input = document.getElementById(`fhist-${type}-search`);
    if (input) {
        input.value = '';
        input.focus();
    }
    const wrapper = input ? input.closest('.autocomplete-wrapper') : null;
    const resultsDiv = wrapper ? wrapper.querySelector('.autocomplete-results') : null;
    if (resultsDiv) resultsDiv.style.display = 'none';
};

window.removeFhistTag = (type, index, event) => {
    if (event) event.stopPropagation();
    if (!window.fhistSelectedFilters[type]) return;
    window.fhistSelectedFilters[type].splice(index, 1);
    renderFhistTags(type);
};

window.clearFhistAllTags = () => {
    window.fhistSelectedFilters = { entidade: [], categoria: [], cc: [], conta: [] };
    ['entidade', 'categoria', 'cc', 'conta'].forEach(type => {
        renderFhistTags(type);
        const searchInput = document.getElementById(`fhist-${type}-search`);
        if (searchInput) searchInput.value = '';
    });
};

window.handleFhistInputKeydown = (e, type, inputEl) => {
    if (e.key === 'Backspace' && inputEl.value === '') {
        const list = window.fhistSelectedFilters[type] || [];
        if (list.length > 0) {
            list.pop();
            renderFhistTags(type);
        }
    } else if (e.key === 'Enter') {
        const wrapper = inputEl.closest('.autocomplete-wrapper');
        const resultsDiv = wrapper ? wrapper.querySelector('.autocomplete-results') : null;
        const items = resultsDiv ? resultsDiv.querySelectorAll('.autocomplete-item') : [];
        if (currentFinAutocompleteIndex >= 0 && items[currentFinAutocompleteIndex]) {
            e.preventDefault();
            items[currentFinAutocompleteIndex].click();
            currentFinAutocompleteIndex = -1;
        } else if (inputEl.value.trim()) {
            e.preventDefault();
            if (type === 'entidade') {
                addFhistTag('entidade', inputEl.value.trim());
                inputEl.value = '';
                if (resultsDiv) resultsDiv.style.display = 'none';
            }
        }
    } else {
        handleFinAutocompleteKeydown(e, inputEl);
    }
};

window.handleFhistEntidadeSearch = (el) => {
    currentFinAutocompleteIndex = -1;
    const query = el.value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    const wrapper = el.closest('.autocomplete-wrapper');
    if (!wrapper) return;
    const resultsDiv = wrapper.querySelector('.autocomplete-results');

    // Reúne todos os parceiros cadastrados E também favorecidos presentes nos lançamentos financeiros
    const allPartners = [
        ...(state.fornecedores || []).map(f => ({ nome: f.nome, fantasia: f.nome_fantasia || '', doc: f.cnpj_cpf || f.cpf || f.cnpj || '', type: 'FORNECEDOR' })),
        ...(state.clientes || []).map(c => ({ nome: c.nome, fantasia: c.nome_fantasia || '', doc: c.cnpj_cpf || c.cpf || c.cnpj || '', type: 'CLIENTE' })),
        ...(state.funcionariosDP || []).map(d => ({ nome: d.nome_completo, fantasia: '', doc: d.cpf || '', type: 'DP' })),
        ...(state.lancamentos || []).map(l => ({ nome: l.entidade_nome, fantasia: '', doc: '', type: 'LANÇAMENTO' }))
    ];

    const partnerMap = new Map();
    allPartners.forEach(p => {
        if (!p.nome || !p.nome.trim()) return;
        const key = p.nome.toLowerCase().trim();
        if (!partnerMap.has(key) || (p.doc && !partnerMap.get(key).doc)) {
            partnerMap.set(key, p);
        }
    });
    const uniquePartners = Array.from(partnerMap.values()).sort((a,b) => a.nome.localeCompare(b.nome));

    const selectedNomes = window.fhistSelectedFilters.entidade || [];
    const availablePartners = uniquePartners.filter(p => !selectedNomes.includes(p.nome));

    const matches = query.length === 0
        ? availablePartners.slice(0, 40)
        : availablePartners.filter(p => {
            const nameNorm = p.nome.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
            const fanNorm = (p.fantasia || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
            const docClean = (p.doc || '').replace(/\D/g, '');
            const queryClean = query.replace(/\D/g, '');
            return nameNorm.includes(query) || fanNorm.includes(query) || (queryClean.length > 0 && docClean.includes(queryClean));
          }).slice(0, 40);

    let html = '';
    if (matches.length === 0) {
        html += '<div class="autocomplete-item" style="color:var(--text-muted); font-size:0.78rem; padding:0.8rem 1rem;">Nenhum favorecido encontrado...</div>';
    } else {
        html += matches.map(p => {
            const escName = p.nome.replace(/'/g, "\\'");
            const displayName = p.fantasia && p.fantasia !== p.nome ? `${p.nome} | ${p.fantasia}` : p.nome;
            const docStr = p.doc ? ` • DOC: ${p.doc}` : '';
            return `
                <div class="autocomplete-item" onclick="addFhistTag('entidade', '${escName}')" style="padding: 0.6rem 0.8rem; border-bottom: 1px solid rgba(255,255,255,0.05); cursor: pointer;">
                    <span class="prod-name" style="font-weight:700; font-size:0.84rem; color: #0f172a;">${displayName}</span>
                    <span class="prod-meta" style="font-size:0.68rem; color:#64748b; font-weight:600; text-transform:uppercase; margin-top:2px;">${p.type}${docStr}</span>
                </div>
            `;
        }).join('');
    }

    resultsDiv.innerHTML = html;
    positionFinDropdown(el, resultsDiv);
    resultsDiv.style.display = 'block';
};

window.handleFhistCategoriaSearch = (el) => {
    currentFinAutocompleteIndex = -1;
    const query = el.value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    const wrapper = el.closest('.autocomplete-wrapper');
    if (!wrapper) return;
    const resultsDiv = wrapper.querySelector('.autocomplete-results');

    const selectedIds = (window.fhistSelectedFilters.categoria || []).map(i => i.id);
    const categorias = (state.categorias || [])
        .filter(c => !selectedIds.includes(c.id))
        .sort((a,b) => (a.codigo||'').localeCompare(b.codigo||'', undefined, { numeric:true }));

    const matches = query.length === 0
        ? categorias
        : categorias.filter(c => {
            const nameNorm = (c.nome || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
            const cod = (c.codigo || '').toLowerCase();
            return nameNorm.includes(query) || cod.includes(query);
          });

    let html = '';
    if (matches.length === 0) {
        html += '<div class="autocomplete-item" style="color:var(--text-muted); font-size:0.78rem; padding:0.8rem 1rem;">Nenhuma categoria encontrada...</div>';
    } else {
        html += matches.map(c => {
            const label = (c.codigo ? `${c.codigo} - ` : '') + c.nome;
            const level = c.codigo ? c.codigo.split('.').length - 1 : 0;
            const indentStyle = `padding-left: ${0.8 + level * 1.1}rem;`;
            return `
                <div class="autocomplete-item" style="${indentStyle}; padding-top:0.5rem; padding-bottom:0.5rem; border-bottom:1px solid rgba(255,255,255,0.04); cursor:pointer;" onclick="addFhistTag('categoria', { id: '${c.id}', label: '${label.replace(/'/g, "\\'")}' })">
                    <span class="prod-name" style="font-weight:700; font-size:0.83rem; color:#0f172a;">${label}</span>
                </div>
            `;
        }).join('');
    }

    resultsDiv.innerHTML = html;
    positionFinDropdown(el, resultsDiv);
    resultsDiv.style.display = 'block';
};

window.handleFhistCCSearch = (el) => {
    currentFinAutocompleteIndex = -1;
    const query = el.value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    const wrapper = el.closest('.autocomplete-wrapper');
    if (!wrapper) return;
    const resultsDiv = wrapper.querySelector('.autocomplete-results');

    const selectedIds = (window.fhistSelectedFilters.cc || []).map(i => i.id);
    const centros = (state.centrosCusto || [])
        .filter(c => !selectedIds.includes(c.id))
        .sort((a,b) => (a.codigo||'').localeCompare(b.codigo||'', undefined, { numeric:true }));

    const matches = query.length === 0
        ? centros
        : centros.filter(c => {
            const nameNorm = (c.nome || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
            const cod = (c.codigo || '').toLowerCase();
            return nameNorm.includes(query) || cod.includes(query);
          });

    let html = '';
    if (matches.length === 0) {
        html += '<div class="autocomplete-item" style="color:var(--text-muted); font-size:0.78rem; padding:0.8rem 1rem;">Nenhum centro de custo encontrado...</div>';
    } else {
        html += matches.map(c => {
            const label = (c.codigo ? `${c.codigo} - ` : '') + c.nome;
            return `
                <div class="autocomplete-item" style="padding:0.6rem 0.8rem; border-bottom:1px solid rgba(255,255,255,0.04); cursor:pointer;" onclick="addFhistTag('cc', { id: '${c.id}', label: '${label.replace(/'/g, "\\'")}' })">
                    <span class="prod-name" style="font-weight:700; font-size:0.83rem; color:#0f172a;">${label}</span>
                </div>
            `;
        }).join('');
    }

    resultsDiv.innerHTML = html;
    positionFinDropdown(el, resultsDiv);
    resultsDiv.style.display = 'block';
};

window.handleFhistContaSearch = (el) => {
    currentFinAutocompleteIndex = -1;
    const query = el.value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    const wrapper = el.closest('.autocomplete-wrapper');
    if (!wrapper) return;
    const resultsDiv = wrapper.querySelector('.autocomplete-results');

    const selectedIds = (window.fhistSelectedFilters.conta || []).map(i => i.id);
    const contas = (state.contas || []).filter(c => !selectedIds.includes(c.id));

    const matches = query.length === 0
        ? contas
        : contas.filter(c => {
            const nameNorm = (c.nome || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
            const banco = (c.banco || '').toLowerCase();
            const cc = (c.numero_conta || '').toLowerCase();
            return nameNorm.includes(query) || banco.includes(query) || cc.includes(query);
          });

    let html = '';
    if (matches.length === 0) {
        html += '<div class="autocomplete-item" style="color:var(--text-muted); font-size:0.78rem; padding:0.8rem 1rem;">Nenhuma conta bancária encontrada...</div>';
    } else {
        html += matches.map(c => {
            const label = c.nome + (c.banco ? ` (${c.banco})` : '');
            return `
                <div class="autocomplete-item" style="padding:0.6rem 0.8rem; border-bottom:1px solid rgba(255,255,255,0.04); cursor:pointer;" onclick="addFhistTag('conta', { id: '${c.id}', label: '${label.replace(/'/g, "\\'")}' })">
                    <span class="prod-name" style="font-weight:700; font-size:0.83rem; color:#0f172a;">${label}</span>
                    <span class="prod-meta" style="font-size:0.68rem; color:#64748b; font-weight:600;">Ag: ${c.agencia || '-'} | CC: ${c.numero_conta || '-'}</span>
                </div>
            `;
        }).join('');
    }

    resultsDiv.innerHTML = html;
    positionFinDropdown(el, resultsDiv);
    resultsDiv.style.display = 'block';
};

window.handleFinCategoriaSearch = (el) => {
    currentFinAutocompleteIndex = -1;
    const query = el.value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    const resultsDiv = el.parentElement.querySelector('.autocomplete-results');
    const hiddenId = document.getElementById('entryCategoriaId');
    
    if (el.value.trim() === '') {
        if (hiddenId) hiddenId.value = '';
    }

    let matches = [];
    if (query.length === 0) {
        matches = [...(state.categorias || [])];
        matches.sort((a, b) => {
            const aCod = a.codigo || '';
            const bCod = b.codigo || '';
            return aCod.localeCompare(bCod, undefined, { numeric: true, sensitivity: 'base' });
        });
    } else {
        // 1. Encontrar correspondências diretas
        const directMatches = (state.categorias || []).filter(c => {
            const nameNorm = (c.nome || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
            const cod = (c.codigo || '').toLowerCase();
            return nameNorm.includes(query) || cod.includes(query);
        });

        // 2. Coletar IDs de correspondências diretas, seus descendentes E todos os seus ancestrais (pais/grupos)
        const matchedIds = new Set();
        directMatches.forEach(dm => {
            matchedIds.add(dm.id);

            // Adiciona ancestrais
            if (dm.codigo) {
                const parts = dm.codigo.split('.');
                for (let i = 1; i < parts.length; i++) {
                    const parentCode = parts.slice(0, i).join('.');
                    const parentCat = (state.categorias || []).find(cat => cat.codigo === parentCode);
                    if (parentCat) {
                        matchedIds.add(parentCat.id);
                    }
                }
            }

            // Adiciona subcategorias descendentes
            if (dm.codigo) {
                (state.categorias || []).forEach(cat => {
                    if (cat.codigo && cat.codigo.startsWith(dm.codigo + '.')) {
                        matchedIds.add(cat.id);
                    }
                });
            }
        });

        matches = (state.categorias || []).filter(c => matchedIds.has(c.id));
        
        // Ordena hierarquicamente por código
        matches.sort((a, b) => {
            const aCod = a.codigo || '';
            const bCod = b.codigo || '';
            return aCod.localeCompare(bCod, undefined, { numeric: true, sensitivity: 'base' });
        });
    }

    if (matches.length === 0) {
        resultsDiv.innerHTML = '<div class="autocomplete-item" style="color:var(--text-muted); font-size:0.75rem;">Nenhuma categoria encontrada...</div>';
    } else {
        resultsDiv.innerHTML = matches.map(c => {
            const label = (c.codigo ? `${c.codigo} - ` : '') + c.nome;
            const level = c.codigo ? c.codigo.split('.').length - 1 : 0;
            const indentStyle = `padding-left: ${1 + level * 1.2}rem;`;
            
            // Check if this category has children (is parent)
            const isParent = (state.categorias || []).some(cat => cat.parent_id === c.id || (cat.codigo && c.codigo && cat.codigo.startsWith(c.codigo + '.')));
            
            if (isParent) {
                return `
                    <div class="autocomplete-item" style="opacity: 0.6; cursor: not-allowed; background: rgba(255,255,255,0.02); font-weight: bold; border-left: 3px solid rgba(255,255,255,0.1); ${indentStyle}" onclick="event.stopPropagation();">
                        <span class="prod-name" style="color: var(--text-muted);">${label} (Grupo)</span>
                    </div>
                `;
            } else {
                return `
                    <div class="autocomplete-item" style="${indentStyle}" onclick="selectFinCategoria('${c.id}', '${label.replace(/'/g, "\\'")}', this)">
                        <span class="prod-name">${label}</span>
                    </div>
                `;
            }
        }).join('');
    }
    
    positionFinDropdown(el, resultsDiv);
    resultsDiv.style.display = 'block';
};

window.selectFinCategoria = (id, label, itemEl) => {
    const wrapper = itemEl.closest('.autocomplete-wrapper');
    const searchInput = document.getElementById('entryCategoriaSearch');
    const hiddenId = document.getElementById('entryCategoriaId');
    const resultsDiv = wrapper.querySelector('.autocomplete-results');

    searchInput.value = label;
    hiddenId.value = id;
    resultsDiv.style.display = 'none';
    resultsDiv.innerHTML = '';
};

// Autocomplete EXCLUSIVO para Contas de Receita (Grupo 03)
window.handleFinReceitaCategoriaSearch = (el) => {
    currentFinAutocompleteIndex = -1;
    const query = el.value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    const resultsDiv = el.parentElement.querySelector('.autocomplete-results');
    const hiddenId = document.getElementById('receberCategoriaId');
    
    if (el.value.trim() === '') {
        if (hiddenId) hiddenId.value = '';
    }

    // Filtrar apenas contas da classe RECEITA FINANCEIRA (Grupo 03.12 / 03.012 ou nome 'RECEITA FINANCEIRA')
    const recFinParent = (state.categorias || []).find(c => {
        const name = (c.nome || '').toUpperCase();
        const cod = (c.codigo || '');
        return cod.startsWith('03.12') || cod.startsWith('03.012') || name.includes('RECEITA FINANCEIRA');
    });

    const parentCodePrefix = recFinParent ? recFinParent.codigo : '03.12';

    const receitaCategories = (state.categorias || []).filter(c => {
        if (!c.codigo) return false;
        return c.codigo === parentCodePrefix || c.codigo.startsWith(parentCodePrefix + '.') || (recFinParent && c.parent_id === recFinParent.id);
    });

    let matches = [];
    if (query.length === 0) {
        matches = [...receitaCategories];
    } else {
        matches = receitaCategories.filter(c => {
            const nameNorm = (c.nome || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
            const cod = (c.codigo || '').toLowerCase();
            return nameNorm.includes(query) || cod.includes(query);
        });
    }

    matches.sort((a, b) => (a.codigo || '').localeCompare(b.codigo || '', undefined, { numeric: true, sensitivity: 'base' }));

    if (matches.length === 0) {
        resultsDiv.innerHTML = '<div class="autocomplete-item" style="color:var(--text-muted); font-size:0.75rem;">Nenhuma conta de Receita Financeira encontrada...</div>';
    } else {
        resultsDiv.innerHTML = matches.map(c => {
            const label = (c.codigo ? `${c.codigo} - ` : '') + c.nome;
            const level = c.codigo ? c.codigo.split('.').length - 1 : 0;
            const indentStyle = `padding-left: ${1 + level * 1.2}rem;`;
            
            const isParent = receitaCategories.some(cat => cat.parent_id === c.id || (cat.codigo && c.codigo && cat.codigo.startsWith(c.codigo + '.')));
            
            if (isParent) {
                return `
                    <div class="autocomplete-item" style="opacity: 0.6; cursor: not-allowed; background: rgba(255,255,255,0.02); font-weight: bold; border-left: 3px solid rgba(255,255,255,0.1); ${indentStyle}" onclick="event.stopPropagation();">
                        <span class="prod-name" style="color: var(--text-muted);">${label} (Grupo)</span>
                    </div>
                `;
            } else {
                return `
                    <div class="autocomplete-item" style="${indentStyle}" onclick="selectFinReceitaCategoria('${c.id}', '${label.replace(/'/g, "\\'")}', this)">
                        <span class="prod-name">${label}</span>
                    </div>
                `;
            }
        }).join('');
    }
    
    positionFinDropdown(el, resultsDiv);
    resultsDiv.style.display = 'block';
};

window.selectFinReceitaCategoria = (id, label, itemEl) => {
    const wrapper = itemEl.closest('.autocomplete-wrapper');
    const searchInput = document.getElementById('receberCategoriaSearch');
    const hiddenId = document.getElementById('receberCategoriaId');
    const resultsDiv = wrapper.querySelector('.autocomplete-results');

    if (searchInput) {
        searchInput.value = label;
        searchInput.style.borderColor = '';
    }
    if (hiddenId) hiddenId.value = id;
    if (resultsDiv) {
        resultsDiv.style.display = 'none';
        resultsDiv.innerHTML = '';
    }
};

// Fecha drop downs ao clicar fora
document.addEventListener('click', (e) => {
    document.querySelectorAll('.autocomplete-wrapper').forEach(wrapper => {
        const resultsDiv = wrapper.querySelector('.autocomplete-results');
        const input = wrapper.querySelector('input[type="text"]');
        if (resultsDiv && input && !input.contains(e.target) && !resultsDiv.contains(e.target)) {
            resultsDiv.style.display = 'none';
        }
    });
});




// ============================================================
//  RELATÓRIOS FINANCEIROS — CONSULTA SOB DEMANDA
// ============================================================

let fhistData = [];
let fhistFiltros = {};
let _fhistSortKey = null, _fhistSortDir = 'asc';
window.fhistSepararPorBanco = false;

window.handleFhistToggleSepararBanco = function(checked) {
    window.fhistSepararPorBanco = !!checked;
    const sw = document.getElementById('toggle-switch-fhist-banco');
    const knob = document.getElementById('toggle-knob-fhist-banco');
    if (sw && knob) {
        if (window.fhistSepararPorBanco) {
            sw.style.background = '#10b981';
            knob.style.transform = 'translateX(18px)';
        } else {
            sw.style.background = '#cbd5e1';
            knob.style.transform = 'translateX(0px)';
        }
    }
    // Se já existem dados gerados no relatório, re-renderiza imediatamente com ou sem agrupamento!
    if (Array.isArray(fhistData) && fhistData.length > 0) {
        fhistRenderTabela();
    }
};

/** Retorna informações e nome formatado do banco/conta */
function fhistGetContaInfo(contaId) {
    if (!contaId) {
        return {
            id: '__SEM_BANCO__',
            nome: 'Sem Banco / Não Definido',
            banco: 'Não Informado',
            display: 'Sem Banco / Conta Não Definida'
        };
    }
    const c = (state.contas || []).find(x => x.id === contaId);
    if (!c) {
        const fallback = typeof contaId === 'string' ? contaId.slice(0, 8) : contaId;
        return {
            id: contaId,
            nome: `Conta (${fallback})`,
            banco: 'Outro',
            display: `Conta (${fallback})`
        };
    }
    const nome = c.nome || c.banco || 'Conta Bancária';
    const bancoStr = c.banco && c.banco !== c.nome ? ` (${c.banco})` : '';
    const agConta = (c.agencia || c.conta) ? ` • Ag: ${c.agencia || '-'} / CC: ${c.conta || '-'}` : '';
    return {
        id: c.id,
        nome: c.nome || c.banco || 'Conta Bancária',
        banco: c.banco || c.nome,
        display: `${nome}${bancoStr}${agConta}`
    };
}

/** Renderiza a linha <tr> padronizada da tabela de lançamentos */
function fhistRenderRowHtml(l) {
    const hoje = new Date(); hoje.setHours(0,0,0,0);
    const venc = l.data_vencimento ? new Date(l.data_vencimento+'T00:00:00') : null;
    const isAtrasado = venc && venc < hoje && l.status === 'ABERTO';
    const statusDisplay = isAtrasado ? 'ATRASADO' : (l.status || '—');
    const tipoIcon = l.tipo === 'PAGAR'
        ? '<i data-lucide="arrow-up-circle" style="width:14px;color:#dc2626;vertical-align:middle"></i>'
        : '<i data-lucide="arrow-down-circle" style="width:14px;color:#16a34a;vertical-align:middle"></i>';
    return `<tr>
        <td style="font-weight:800;color:#2d9e6b;font-family:'JetBrains Mono',monospace;font-size:0.8rem">${l.codigo_sequencial||'—'}</td>
        <td>${tipoIcon} <span style="font-size:0.8rem;font-weight:700;color:${l.tipo==='PAGAR'?'#dc2626':'#16a34a'}">${l.tipo==='PAGAR'?'Pagar':'Receber'}</span></td>
        <td style="font-weight:600;color:#1e293b">${fhistFmtDate(l.data_vencimento)}</td>
        <td style="color:${l.data_pagamento?'#16a34a':'#64748b'};font-weight:600">${fhistFmtDate(l.data_pagamento)}</td>
        <td style="font-weight:700;color:#1e293b">${l.entidade_nome||'—'}</td>
        <td style="font-size:0.82rem;color:#475569;max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${(l.descricao||'').replace(/"/g,'&quot;')}">${l.descricao||'—'}</td>
        <td style="text-align:right;color:#0284c7;font-weight:800;font-size:0.88rem">${fhistFmtCurrency(l.valor_pago)}</td>
        <td>${fhistBadge(statusDisplay)}</td>
    </tr>`;
}

/** Atalhos de período rápido (Personalizado, Este Mês, Mês Passado, Ano Atual) */
function fhistSetPeriod(modo, btnEl) {
    const dataIni = document.getElementById('fhist-data-ini');
    const dataFim = document.getElementById('fhist-data-fim');
    if (!dataIni || !dataFim) return;

    // Atualiza estado ativo visual dos botões
    document.querySelectorAll('.fhist-period-shortcuts .btn-shortcut').forEach(b => b.classList.remove('active'));
    if (btnEl) {
        btnEl.classList.add('active');
    } else {
        const targetBtn = document.getElementById(`btn-period-${modo}`);
        if (targetBtn) targetBtn.classList.add('active');
    }

    const hoje = new Date();
    if (modo === 'mes_atual') {
        const primeiroDia = new Date(hoje.getFullYear(), hoje.getMonth(), 1);
        const ultimoDia = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0);
        dataIni.value = primeiroDia.toISOString().split('T')[0];
        dataFim.value = ultimoDia.toISOString().split('T')[0];
    } else if (modo === 'mes_anterior') {
        const primeiroDia = new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1);
        const ultimoDia = new Date(hoje.getFullYear(), hoje.getMonth(), 0);
        dataIni.value = primeiroDia.toISOString().split('T')[0];
        dataFim.value = ultimoDia.toISOString().split('T')[0];
    } else if (modo === 'ano_atual') {
        dataIni.value = `${hoje.getFullYear()}-01-01`;
        dataFim.value = `${hoje.getFullYear()}-12-31`;
    } else if (modo === 'personalizado' || modo === 'limpar') {
        dataIni.value = '';
        dataFim.value = '';
        dataIni.focus();
    }

    // Remove alerta de borda vermelha se houver
    dataIni.style.borderColor = '';
    dataFim.style.borderColor = '';
}

/** Popula os selects legados de categoria, CC e conta se existirem */
function fhistPopulateSelects() {
    // Categorias (apenas se for elemento SELECT legado)
    const selCat = document.getElementById('fhist-categoria');
    if (selCat && selCat.tagName === 'SELECT' && selCat.options && selCat.options.length === 1) {
        (state.categorias || []).sort((a,b)=> (a.codigo||'').localeCompare(b.codigo||'')).forEach(c => {
            const opt = document.createElement('option');
            opt.value = c.id;
            opt.textContent = `${c.codigo ? c.codigo + ' — ' : ''}${c.nome}`;
            selCat.appendChild(opt);
        });
    }
    // Centros de Custo (apenas se for elemento SELECT legado)
    const selCC = document.getElementById('fhist-cc');
    if (selCC && selCC.tagName === 'SELECT' && selCC.options && selCC.options.length === 1) {
        (state.centrosCusto || []).sort((a,b)=> (a.nome||'').localeCompare(b.nome||'')).forEach(c => {
            const opt = document.createElement('option');
            opt.value = c.id;
            opt.textContent = `${c.codigo ? c.codigo + ' — ' : ''}${c.nome}`;
            selCC.appendChild(opt);
        });
    }
    // Contas Bancárias (apenas se for elemento SELECT legado)
    const selConta = document.getElementById('fhist-conta');
    if (selConta && selConta.tagName === 'SELECT' && selConta.options && selConta.options.length === 1) {
        (state.contas || []).forEach(c => {
            const opt = document.createElement('option');
            opt.value = c.id;
            opt.textContent = c.nome;
            selConta.appendChild(opt);
        });
    }

    // Favorecidos (apenas se for elemento SELECT legado)
    populateFhistEntidadesSelect();

    if (window.lucide) lucide.createIcons();
}

function populateFhistEntidadesSelect() {
    const selEntidade = document.getElementById('fhist-entidade');
    if (!selEntidade || selEntidade.tagName !== 'SELECT') return;
    const currentVal = selEntidade.value;
    
    const allPartners = [
        ...(state.fornecedores || []).map(f => ({ nome: f.nome, doc: f.cnpj_cpf || f.cpf || f.cnpj || '', type: 'Fornecedor' })),
        ...(state.clientes || []).map(c => ({ nome: c.nome, doc: c.cnpj_cpf || c.cpf || c.cnpj || '', type: 'Cliente' }))
    ];

    const partnerMap = new Map();
    allPartners.forEach(p => {
        if (!p.nome) return;
        const key = p.nome.toLowerCase().trim();
        if (!partnerMap.has(key) || (p.doc && !partnerMap.get(key).doc)) {
            partnerMap.set(key, p);
        }
    });
    const uniquePartners = Array.from(partnerMap.values()).sort((a,b) => a.nome.localeCompare(b.nome));

    let html = '<option value="">Todos os Favorecidos (Clientes e Fornecedores)</option>';
    uniquePartners.forEach(p => {
        const docStr = p.doc ? ` — Doc: ${p.doc}` : '';
        html += `<option value="${p.nome.replace(/"/g, '&quot;')}">${p.nome} [${p.type}]${docStr}</option>`;
    });
    selEntidade.innerHTML = html;
    if (currentVal) selEntidade.value = currentVal;
}

/** Limpa todos os filtros e reset da área de resultado */
function fhistLimpar() {
    ['fhist-tipo','fhist-date-field','fhist-status','fhist-data-ini','fhist-data-fim'].forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        el.style.borderColor = '';
        if (el.tagName === 'SELECT') el.selectedIndex = 0;
        else el.value = '';
    });

    if (typeof clearFhistAllTags === 'function') {
        clearFhistAllTags();
    }

    fhistSetPeriod('personalizado');

    fhistData = [];
    fhistFiltros = {};
    const area = document.getElementById('fhist-result-area');
    if (area) area.innerHTML = `
        <div class="glass-table-container">
            <div class="fhist-empty">
                <div class="fhist-empty-icon"><i data-lucide="file-bar-chart"></i></div>
                <div class="fhist-empty-title">Configure os filtros e gere o relatório</div>
                <div class="fhist-empty-sub">Selecione o período (início/fim), tipo de lançamento, status e demais opções, depois clique em <strong>Gerar Relatório</strong> para consultar os dados.</div>
            </div>
        </div>`;
    if (window.lucide) lucide.createIcons();
}

/** Formata data para exibição */
function fhistFmtDate(val) {
    if (!val) return '—';
    try { return new Date(val + 'T00:00:00').toLocaleDateString('pt-BR'); } catch { return val; }
}

/** Formata valor monetário */
function fhistFmtCurrency(val) {
    const n = parseFloat(val);
    if (isNaN(n)) return '—';
    return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

/** Status badge para financeiro */
function fhistBadge(status) {
    const map = {
        PAGO:      { cls: 'background:rgba(22,163,74,0.12);color:#15803d;border:1px solid rgba(22,163,74,0.3)', label: 'PAGO' },
        ABERTO:    { cls: 'background:rgba(217,119,6,0.12);color:#b45309;border:1px solid rgba(217,119,6,0.3)', label: 'ABERTO' },
        CANCELADO: { cls: 'background:rgba(100,116,139,0.12);color:#475569;border:1px solid rgba(100,116,139,0.25)', label: 'CANCELADO' },
        PARCIAL:   { cls: 'background:rgba(2,132,199,0.12);color:#0369a1;border:1px solid rgba(2,132,199,0.3)', label: 'PARCIAL' },
        ATRASADO:  { cls: 'background:rgba(220,38,38,0.12);color:#b91c1c;border:1px solid rgba(220,38,38,0.3)', label: 'ATRASADO' },
    };
    const d = map[status] || { cls: 'background:rgba(45,158,107,0.12);color:#1a6b47;border:1px solid rgba(45,158,107,0.25)', label: status || '—' };
    return `<span style="display:inline-flex;align-items:center;padding:0.25rem 0.65rem;border-radius:50px;font-size:0.68rem;font-weight:700;letter-spacing:0.04rem;${d.cls}">${d.label}</span>`;
}

/** Executa a query on-demand no Supabase */
async function fhistGerar() {
    if (!supabaseClient) { console.warn('[fhist] supabaseClient not ready'); return; }

    const tipo      = document.getElementById('fhist-tipo')?.value         || '';
    const dateField = document.getElementById('fhist-date-field')?.value   || 'data_vencimento';
    const dataIni   = document.getElementById('fhist-data-ini')?.value     || '';
    const dataFim   = document.getElementById('fhist-data-fim')?.value     || '';
    const status    = document.getElementById('fhist-status')?.value       || '';

    // Recupera seleções múltiplas (Pills)
    const entidades = [...(window.fhistSelectedFilters?.entidade || [])];
    const catIds    = [...((window.fhistSelectedFilters?.categoria || []).map(i => i.id))];
    const ccIds     = [...((window.fhistSelectedFilters?.cc || []).map(i => i.id))];
    const contaIds  = [...((window.fhistSelectedFilters?.conta || []).map(i => i.id))];

    // Se o usuário digitou no campo de Favorecido e não clicou no autocomplete, inclui o texto digitado automaticamente
    const rawEntidadeInput = document.getElementById('fhist-entidade-search');
    const rawEntidadeText = (rawEntidadeInput?.value || '').trim();
    if (rawEntidadeText && !entidades.includes(rawEntidadeText)) {
        entidades.push(rawEntidadeText);
        addFhistTag('entidade', rawEntidadeText);
        if (rawEntidadeInput) rawEntidadeInput.value = '';
    }

    // Auto-resolução para Categoria caso tenha digitado sem clicar
    const rawCatInput = document.getElementById('fhist-categoria-search');
    const rawCatText = (rawCatInput?.value || '').trim().toLowerCase();
    if (rawCatText && catIds.length === 0 && state.categorias) {
        const matched = state.categorias.find(c => {
            const label = `${c.codigo || ''} - ${c.nome || ''}`.toLowerCase().trim();
            const nome = (c.nome || '').toLowerCase().trim();
            const cod = (c.codigo || '').toLowerCase().trim();
            return label === rawCatText || nome === rawCatText || (cod && rawCatText.startsWith(cod)) || label.includes(rawCatText) || nome.includes(rawCatText);
        });
        if (matched) {
            catIds.push(matched.id);
            addFhistTag('categoria', { id: matched.id, label: `${matched.codigo ? matched.codigo + ' — ' : ''}${matched.nome}` });
            if (rawCatInput) rawCatInput.value = '';
        }
    }

    // Auto-resolução para Centro de Custo caso tenha digitado sem clicar
    const rawCCInput = document.getElementById('fhist-cc-search');
    const rawCCText = (rawCCInput?.value || '').trim().toLowerCase();
    if (rawCCText && ccIds.length === 0 && state.centrosCusto) {
        const matched = state.centrosCusto.find(c => {
            const label = `${c.codigo || ''} - ${c.nome || ''}`.toLowerCase().trim();
            const nome = (c.nome || '').toLowerCase().trim();
            const cod = (c.codigo || '').toLowerCase().trim();
            return label === rawCCText || nome === rawCCText || (cod && rawCCText.startsWith(cod)) || label.includes(rawCCText) || nome.includes(rawCCText);
        });
        if (matched) {
            ccIds.push(matched.id);
            addFhistTag('cc', { id: matched.id, label: `${matched.codigo ? matched.codigo + ' — ' : ''}${matched.nome}` });
            if (rawCCInput) rawCCInput.value = '';
        }
    }

    // Auto-resolução para Conta Bancária caso tenha digitado sem clicar
    const rawContaInput = document.getElementById('fhist-conta-search');
    const rawContaText = (rawContaInput?.value || '').trim().toLowerCase();
    if (rawContaText && contaIds.length === 0 && state.contas) {
        const matched = state.contas.find(c => (c.nome || '').toLowerCase().includes(rawContaText));
        if (matched) {
            contaIds.push(matched.id);
            addFhistTag('conta', { id: matched.id, label: matched.nome });
            if (rawContaInput) rawContaInput.value = '';
        }
    }

    // Validação de Período Obrigatório
    if (!dataIni || !dataFim) {
        showToast('É obrigatório selecionar o período (Data Início e Data Fim) antes de gerar o relatório.', 'error');
        const elIni = document.getElementById('fhist-data-ini');
        const elFim = document.getElementById('fhist-data-fim');
        if (elIni) elIni.style.borderColor = !dataIni ? '#ef4444' : '';
        if (elFim) elFim.style.borderColor = !dataFim ? '#ef4444' : '';
        if (!dataIni && elIni) elIni.focus();
        else if (!dataFim && elFim) elFim.focus();
        return;
    } else {
        const elIni = document.getElementById('fhist-data-ini');
        const elFim = document.getElementById('fhist-data-fim');
        if (elIni) elIni.style.borderColor = '';
        if (elFim) elFim.style.borderColor = '';
    }

    if (dataIni > dataFim) {
        showToast('A Data Início não pode ser posterior à Data Fim.', 'error');
        return;
    }

    fhistFiltros = {
        tipo, dateField, dataIni, dataFim, status,
        entidades: [...entidades],
        catIds: [...catIds],
        ccIds: [...ccIds],
        contaIds: [...contaIds]
    };

    const btn = document.getElementById('btn-fhist-gerar');
    if (btn) { btn.disabled = true; btn.innerHTML = '<span class="fhist-spinner"></span> Consultando...'; }
    const area = document.getElementById('fhist-result-area');
    if (area) area.innerHTML = '<div class="glass-table-container"><div class="fhist-empty"><span class="fhist-spinner"></span><div class="fhist-empty-title" style="margin-top:0">Buscando dados...</div></div></div>';

    try {
        let allData = [];
        let from = 0;
        const step = 1000;
        const maxRecords = 5000;
        let finished = false;

        while (!finished && allData.length < maxRecords) {
            let query = supabaseClient.from('fin_lancamentos').select('*');

            if (tipo)    query = query.eq('tipo', tipo);
            if (status)  query = query.eq('status', status);
            if (dataIni) query = query.gte(dateField, dataIni);
            if (dataFim) query = query.lte(dateField, dataFim);

            // Filtros Múltiplos
            if (entidades.length === 1) {
                query = query.ilike('entidade_nome', `%${entidades[0].trim()}%`);
            } else if (entidades.length > 1) {
                const orConditions = entidades.map(e => `entidade_nome.ilike.%${encodeURIComponent(e.trim())}%`).join(',');
                query = query.or(orConditions);
            }

            if (catIds.length === 1) {
                query = query.eq('categoria_id', catIds[0]);
            } else if (catIds.length > 1) {
                query = query.in('categoria_id', catIds);
            }

            if (ccIds.length === 1) {
                query = query.eq('centro_custo_id', ccIds[0]);
            } else if (ccIds.length > 1) {
                query = query.in('centro_custo_id', ccIds);
            }

            if (contaIds.length === 1) {
                query = query.eq('conta_bancaria_id', contaIds[0]);
            } else if (contaIds.length > 1) {
                query = query.in('conta_bancaria_id', contaIds);
            }

            const currentStep = Math.min(step, maxRecords - allData.length);
            const { data, error } = await query
                .order(dateField, { ascending: false })
                .range(from, from + currentStep - 1);

            if (error) throw error;

            if (!data || data.length === 0) {
                finished = true;
                break;
            }

            allData = allData.concat(data);

            if (data.length < currentStep) {
                finished = true;
            } else {
                from += currentStep;
            }
        }

        fhistData = allData || [];
        fhistRenderTabela();

    } catch (err) {
        console.error('[fhist]', err);
        if (area) area.innerHTML = `
            <div class="glass-table-container">
                <div class="fhist-empty">
                    <div class="fhist-empty-icon" style="background:rgba(239,68,68,0.1);border-color:rgba(239,68,68,0.2)"><i data-lucide="alert-triangle" style="color:#ef4444"></i></div>
                    <div class="fhist-empty-title">Erro ao consultar dados</div>
                    <div class="fhist-empty-sub">${err.message || 'Verifique os filtros e tente novamente.'}</div>
                </div>
            </div>`;
        if (window.lucide) lucide.createIcons();
    } finally {
        if (btn) { btn.disabled = false; btn.innerHTML = '<i data-lucide="file-text" style="width:16px"></i> Gerar Relatório'; if (window.lucide) lucide.createIcons(); }
    }
}

/** Renderiza tabela de resultados */
function fhistRenderTabela() {
    const area = document.getElementById('fhist-result-area');
    if (!area) return;

    if (!fhistData.length) {
        area.innerHTML = `
            <div class="glass-table-container">
                <div class="fhist-empty">
                    <div class="fhist-empty-icon" style="background:rgba(245,158,11,0.08);border-color:rgba(245,158,11,0.2)"><i data-lucide="search-x" style="color:#f59e0b"></i></div>
                    <div class="fhist-empty-title">Nenhum lançamento encontrado</div>
                    <div class="fhist-empty-sub">Tente ajustar os filtros e gerar novamente.</div>
                </div>
            </div>`;
        if (window.lucide) lucide.createIcons();
        return;
    }

    // KPI totais consolidados da consulta
    const totalPagar   = fhistData.filter(l=>l.tipo==='PAGAR').reduce((s,l)=>s+(parseFloat(l.valor_total)||0),0);
    const totalReceber = fhistData.filter(l=>l.tipo==='RECEBER').reduce((s,l)=>s+(parseFloat(l.valor_total)||0),0);
    const totalPago    = fhistData.reduce((s,l)=>s+(parseFloat(l.valor_pago)||0),0);
    const saldo        = totalReceber - totalPagar;

    const kpis = `
        <div class="fhist-kpi-strip">
            <div class="fhist-kpi qtd"><div class="fhist-kpi-label">Lançamentos</div><div class="fhist-kpi-value">${fhistData.length}</div></div>
            <div class="fhist-kpi pagar"><div class="fhist-kpi-label">Total a Pagar</div><div class="fhist-kpi-value">${fhistFmtCurrency(totalPagar)}</div></div>
            <div class="fhist-kpi receber"><div class="fhist-kpi-label">Total a Receber</div><div class="fhist-kpi-value">${fhistFmtCurrency(totalReceber)}</div></div>
            <div class="fhist-kpi pago"><div class="fhist-kpi-label">Total Pago/Recebido</div><div class="fhist-kpi-value">${fhistFmtCurrency(totalPago)}</div></div>
            <div class="fhist-kpi saldo"><div class="fhist-kpi-label">Saldo Resultado</div><div class="fhist-kpi-value" style="color:${saldo>=0?'#16a34a':'#dc2626'}">${fhistFmtCurrency(saldo)}</div></div>
        </div>`;

    // Chips de filtros ativos
    const dateFieldLabels = { data_vencimento:'Vencimento', data_pagamento:'Pagamento', data_emissao:'Emissão', data_competencia:'Competência' };
    const chipsArr = [];
    if (fhistFiltros.tipo) chipsArr.push(`● Tipo: <strong>${fhistFiltros.tipo==='PAGAR'?'Contas a Pagar':'Contas a Receber'}</strong>`);
    if (fhistFiltros.dateField) chipsArr.push(`● Campo Data: <strong>${dateFieldLabels[fhistFiltros.dateField]||fhistFiltros.dateField}</strong>`);
    if (fhistFiltros.dataIni) chipsArr.push(`● De: <strong>${fhistFmtDate(fhistFiltros.dataIni)}</strong>`);
    if (fhistFiltros.dataFim) chipsArr.push(`● Até: <strong>${fhistFmtDate(fhistFiltros.dataFim)}</strong>`);
    if (fhistFiltros.status) chipsArr.push(`● Status: <strong>${fhistFiltros.status}</strong>`);
    if (fhistFiltros.entidades?.length) chipsArr.push(`● Favorecidos (${fhistFiltros.entidades.length}): <strong>${fhistFiltros.entidades.join(', ')}</strong>`);
    if (fhistFiltros.catIds?.length) {
        const names = fhistFiltros.catIds.map(id => {
            const c = (state.categorias||[]).find(x=>x.id===id);
            return c ? `${c.codigo?c.codigo+' ':''}${c.nome}` : id;
        });
        chipsArr.push(`● Categorias (${names.length}): <strong>${names.join('; ')}</strong>`);
    }
    if (fhistFiltros.ccIds?.length) {
        const names = fhistFiltros.ccIds.map(id => {
            const c = (state.centrosCusto||[]).find(x=>x.id===id);
            return c ? c.nome : id;
        });
        chipsArr.push(`● Centros de Custo (${names.length}): <strong>${names.join(', ')}</strong>`);
    }
    if (fhistFiltros.contaIds?.length) {
        const names = fhistFiltros.contaIds.map(id => {
            const c = (state.contas||[]).find(x=>x.id===id);
            return c ? c.nome : id;
        });
        chipsArr.push(`● Contas (${names.length}): <strong>${names.join(', ')}</strong>`);
    }

    const chips = chipsArr.map(c => `<span class="fhist-chip">${c}</span>`).join('');

    const sortIco = `<i data-lucide="chevrons-up-down" style="width:11px;opacity:0.25;vertical-align:middle;margin-left:3px;"></i>`;
    const thead = `<thead><tr>
        <th onclick="fhistSort('codigo_sequencial')" style="cursor:pointer">Cód.${sortIco}</th>
        <th onclick="fhistSort('tipo')" style="cursor:pointer">Tipo${sortIco}</th>
        <th onclick="fhistSort('data_vencimento')" style="cursor:pointer">Vencimento${sortIco}</th>
        <th onclick="fhistSort('data_pagamento')" style="cursor:pointer">Pagamento${sortIco}</th>
        <th onclick="fhistSort('entidade_nome')" style="cursor:pointer">Favorecido${sortIco}</th>
        <th onclick="fhistSort('descricao')" style="cursor:pointer">Descrição${sortIco}</th>
        <th onclick="fhistSort('valor_pago')" style="cursor:pointer;text-align:right">Valor Pago${sortIco}</th>
        <th onclick="fhistSort('status')" style="cursor:pointer">Status${sortIco}</th>
    </tr></thead>`;

    // MODO AGRUPADO POR BANCO
    if (window.fhistSepararPorBanco) {
        const groupsMap = new Map();
        fhistData.forEach(item => {
            const key = item.conta_bancaria_id || '__SEM_BANCO__';
            if (!groupsMap.has(key)) {
                groupsMap.set(key, {
                    info: fhistGetContaInfo(item.conta_bancaria_id),
                    items: []
                });
            }
            groupsMap.get(key).items.push(item);
        });

        // Ordena bancos alfabeticamente; Sem Banco fica no final
        const sortedGroups = Array.from(groupsMap.values()).sort((a, b) => {
            if (a.info.id === '__SEM_BANCO__') return 1;
            if (b.info.id === '__SEM_BANCO__') return -1;
            return (a.info.nome || '').localeCompare(b.info.nome || '');
        });

        const groupsHtml = sortedGroups.map(grp => {
            const grpPagar   = grp.items.filter(l => l.tipo === 'PAGAR').reduce((s, l) => s + (parseFloat(l.valor_total) || 0), 0);
            const grpReceber = grp.items.filter(l => l.tipo === 'RECEBER').reduce((s, l) => s + (parseFloat(l.valor_total) || 0), 0);
            const grpPago    = grp.items.reduce((s, l) => s + (parseFloat(l.valor_pago) || 0), 0);
            const grpSaldo   = grpReceber - grpPagar;

            const rowsHtml = grp.items.map(l => fhistRenderRowHtml(l)).join('');

            return `
            <div class="fhist-bank-group-card">
                <div class="fhist-bank-group-header">
                    <div class="fhist-bank-title-area">
                        <div class="fhist-bank-icon-box">
                            <i data-lucide="landmark" style="width:20px;height:20px"></i>
                        </div>
                        <div>
                            <h4 class="fhist-bank-title-text">
                                ${grp.info.display}
                                <span class="fhist-bank-badge-count">${grp.items.length} ${grp.items.length === 1 ? 'registro' : 'registros'}</span>
                            </h4>
                            <span style="font-size:0.75rem;color:#64748b;font-weight:500">Subtotais consolidados para este banco</span>
                        </div>
                    </div>
                    <div class="fhist-bank-subtotals">
                        <div class="fhist-bank-subtotal-item pagar">
                            <div class="fhist-bank-subtotal-label" style="color:#dc2626">A Pagar</div>
                            <div class="fhist-bank-subtotal-val" style="color:#dc2626">${fhistFmtCurrency(grpPagar)}</div>
                        </div>
                        <div class="fhist-bank-subtotal-item receber">
                            <div class="fhist-bank-subtotal-label" style="color:#16a34a">A Receber</div>
                            <div class="fhist-bank-subtotal-val" style="color:#16a34a">${fhistFmtCurrency(grpReceber)}</div>
                        </div>
                        <div class="fhist-bank-subtotal-item pago">
                            <div class="fhist-bank-subtotal-label" style="color:#0284c7">Total Pago</div>
                            <div class="fhist-bank-subtotal-val" style="color:#0284c7">${fhistFmtCurrency(grpPago)}</div>
                        </div>
                        <div class="fhist-bank-subtotal-item ${grpSaldo >= 0 ? 'saldo-pos' : 'saldo-neg'}">
                            <div class="fhist-bank-subtotal-label" style="color:${grpSaldo >= 0 ? '#16a34a' : '#dc2626'}">Saldo</div>
                            <div class="fhist-bank-subtotal-val" style="color:${grpSaldo >= 0 ? '#16a34a' : '#dc2626'}">${fhistFmtCurrency(grpSaldo)}</div>
                        </div>
                    </div>
                </div>
                <div class="glass-table-container" style="overflow-x:auto;margin:0;box-shadow:none;border:none">
                    <table style="width:100%;border-collapse:collapse;font-size:0.85rem">
                        ${thead}
                        <tbody>${rowsHtml}</tbody>
                        <tfoot>
                            <tr style="background:rgba(248,250,252,0.9);font-weight:700;border-top:2px solid rgba(226,232,240,0.9)">
                                <td colspan="6" style="padding:0.65rem 0.85rem;text-align:right;font-size:0.8rem;color:#475569;text-transform:uppercase">
                                    Subtotal Pago (${grp.info.nome}):
                                </td>
                                <td style="padding:0.65rem 0.85rem;text-align:right;color:#0284c7;font-weight:800;font-size:0.88rem">
                                    ${fhistFmtCurrency(grpPago)}
                                </td>
                                <td></td>
                            </tr>
                        </tfoot>
                    </table>
                </div>
            </div>`;
        }).join('');

        area.innerHTML = `
            ${kpis}
            ${chips ? `<div class="fhist-chips">${chips}</div>` : ''}
            <div class="fhist-result-header">
                <div class="fhist-result-count">
                    <strong>${fhistData.length}</strong> lançamento(s) encontrado(s) em <strong>${sortedGroups.length}</strong> banco(s)/conta(s)
                </div>
                <div style="display:flex;gap:0.5rem">
                    <button class="btn-secondary-new" onclick="fhistExcelExport()" style="font-size:0.8rem;padding:0.5rem 1rem;display:flex;align-items:center;gap:0.4rem">
                        <i data-lucide="file-spreadsheet" style="width:14px"></i> Excel
                    </button>
                    <button class="btn-secondary-new" onclick="fhistPdfExport()" style="font-size:0.8rem;padding:0.5rem 1rem;display:flex;align-items:center;gap:0.4rem">
                        <i data-lucide="file-text" style="width:14px"></i> PDF
                    </button>
                </div>
            </div>
            <div class="fhist-bank-groups-container">
                ${groupsHtml}
            </div>`;
        if (window.lucide) lucide.createIcons();
        return;
    }

    // MODO PADRÃO (TABELA ÚNICA COM PAGINAÇÃO)
    const totalRecords = fhistData.length;
    const totalPages = Math.ceil(totalRecords / financialPageSize) || 1;
    if (currentPageFhist > totalPages) currentPageFhist = totalPages;
    if (currentPageFhist < 1) currentPageFhist = 1;

    const startIdx = (currentPageFhist - 1) * financialPageSize;
    const endIdx = startIdx + financialPageSize;
    const pageRecords = fhistData.slice(startIdx, endIdx);

    const tbody = `<tbody>${pageRecords.map(l => fhistRenderRowHtml(l)).join('')}</tbody>`;

    // Botões de navegação de páginas do relatório
    let pageButtonsHtml = '';
    const maxButtons = 5;
    let startPage = Math.max(1, currentPageFhist - Math.floor(maxButtons / 2));
    let endPage = Math.min(totalPages, startPage + maxButtons - 1);
    if (endPage - startPage + 1 < maxButtons) {
        startPage = Math.max(1, endPage - maxButtons + 1);
    }
    for (let i = startPage; i <= endPage; i++) {
        pageButtonsHtml += `<button class="page-num ${i === currentPageFhist ? 'active' : ''}" onclick="setPageFhist(${i})">${i}</button>`;
    }

    const paginationFooter = `
        <div class="pagination-footer" style="margin-top:1rem">
            <div class="pagination-info">Mostrando ${startIdx + 1}-${Math.min(endIdx, totalRecords)} de ${totalRecords} registros</div>
            <div class="pagination-controls">
                <button class="btn-page" onclick="changePageFhist(-1)" ${currentPageFhist <= 1 ? 'disabled' : ''}>Anterior</button>
                <div class="page-numbers">${pageButtonsHtml}</div>
                <button class="btn-page" onclick="changePageFhist(1)" ${currentPageFhist >= totalPages ? 'disabled' : ''}>Próxima</button>
            </div>
        </div>`;

    area.innerHTML = `
        ${kpis}
        ${chips ? `<div class="fhist-chips">${chips}</div>` : ''}
        <div class="fhist-result-header">
            <div class="fhist-result-count"><strong>${fhistData.length}</strong> lançamento(s) encontrado(s)</div>
            <div style="display:flex;gap:0.5rem">
                <button class="btn-secondary-new" onclick="fhistExcelExport()" style="font-size:0.8rem;padding:0.5rem 1rem;display:flex;align-items:center;gap:0.4rem">
                    <i data-lucide="file-spreadsheet" style="width:14px"></i> Excel
                </button>
                <button class="btn-secondary-new" onclick="fhistPdfExport()" style="font-size:0.8rem;padding:0.5rem 1rem;display:flex;align-items:center;gap:0.4rem">
                    <i data-lucide="file-text" style="width:14px"></i> PDF
                </button>
            </div>
        </div>
        <div class="glass-table-container" style="overflow-x:auto">
            <table style="width:100%;border-collapse:collapse;font-size:0.85rem">${thead}${tbody}</table>
        </div>
        ${paginationFooter}`;
    if (window.lucide) lucide.createIcons();
}

function changePageFhist(delta) {
    currentPageFhist += delta;
    fhistRenderTabela();
}

function setPageFhist(page) {
    currentPageFhist = page;
    fhistRenderTabela();
}

/** Ordena a tabela por coluna (toggle) */
function fhistSort(key) {
    _fhistSortDir = _fhistSortKey === key ? (_fhistSortDir === 'asc' ? 'desc' : 'asc') : 'asc';
    _fhistSortKey = key;
    fhistData.sort((a,b) => {
        let vA = a[key], vB = b[key];
        if (['valor_total','valor_pago','valor_tributo_total'].includes(key)) { vA=parseFloat(vA)||0; vB=parseFloat(vB)||0; }
        else { vA=(vA||'').toString().toLowerCase(); vB=(vB||'').toString().toLowerCase(); }
        return vA<vB ? (_fhistSortDir==='asc'?-1:1) : vA>vB ? (_fhistSortDir==='asc'?1:-1) : 0;
    });
    fhistRenderTabela();
}

/** Exporta para Excel */
function fhistExcelExport() {
    if (!fhistData.length) return;
    if (typeof XLSX === 'undefined') { alert('Biblioteca Excel não carregada.'); return; }

    const wb = XLSX.utils.book_new();

    // Exportação padrão (tabela consolidada em uma única planilha)
    if (!window.fhistSepararPorBanco) {
        const rows = fhistData.map(l => ({
            Código: l.codigo_sequencial, Tipo: l.tipo,
            Vencimento: fhistFmtDate(l.data_vencimento), Pagamento: fhistFmtDate(l.data_pagamento),
            Favorecido: l.entidade_nome, Descrição: l.descricao,
            'Valor Pago': parseFloat(l.valor_pago)||0,
            Status: l.status, 'NF/Doc': l.num_nf
        }));
        const ws = XLSX.utils.json_to_sheet(rows);
        XLSX.utils.book_append_sheet(wb, ws, 'Histórico Financeiro');
        XLSX.writeFile(wb, `historico_financeiro_${new Date().toISOString().slice(0,10)}.xlsx`);
        return;
    }

    // Exportação com Separação por Banco
    // 1. Aba Consolidado Geral
    const rowsGeral = fhistData.map(l => {
        const contaInfo = fhistGetContaInfo(l.conta_bancaria_id);
        return {
            'Banco / Conta': contaInfo.nome,
            Código: l.codigo_sequencial, Tipo: l.tipo,
            Vencimento: fhistFmtDate(l.data_vencimento), Pagamento: fhistFmtDate(l.data_pagamento),
            Favorecido: l.entidade_nome, Descrição: l.descricao,
            'Valor Pago': parseFloat(l.valor_pago)||0,
            Status: l.status, 'NF/Doc': l.num_nf
        };
    });
    const wsGeral = XLSX.utils.json_to_sheet(rowsGeral);
    XLSX.utils.book_append_sheet(wb, wsGeral, 'Geral Consolidado');

    // 2. Abas individuais por banco
    const groupsMap = new Map();
    fhistData.forEach(item => {
        const key = item.conta_bancaria_id || '__SEM_BANCO__';
        if (!groupsMap.has(key)) {
            groupsMap.set(key, {
                info: fhistGetContaInfo(item.conta_bancaria_id),
                items: []
            });
        }
        groupsMap.get(key).items.push(item);
    });

    const usedSheetNames = new Set(['Geral Consolidado']);
    const sortedGroups = Array.from(groupsMap.values()).sort((a, b) => {
        if (a.info.id === '__SEM_BANCO__') return 1;
        if (b.info.id === '__SEM_BANCO__') return -1;
        return (a.info.nome || '').localeCompare(b.info.nome || '');
    });

    sortedGroups.forEach(grp => {
        let baseName = (grp.info.nome || 'Banco').replace(/[:\\/?*\[\]]/g, '').trim().substring(0, 24) || 'Banco';
        let sheetName = baseName;
        let counter = 2;
        while (usedSheetNames.has(sheetName)) {
            sheetName = `${baseName.substring(0, 20)} (${counter})`;
            counter++;
        }
        usedSheetNames.add(sheetName);

        const rowsBank = grp.items.map(l => ({
            Código: l.codigo_sequencial, Tipo: l.tipo,
            Vencimento: fhistFmtDate(l.data_vencimento), Pagamento: fhistFmtDate(l.data_pagamento),
            Favorecido: l.entidade_nome, Descrição: l.descricao,
            'Valor Pago': parseFloat(l.valor_pago)||0,
            Status: l.status, 'NF/Doc': l.num_nf
        }));

        const totalPago = grp.items.reduce((s, l) => s + (parseFloat(l.valor_pago)||0), 0);
        rowsBank.push({
            Código: 'SUBTOTAL',
            Tipo: '',
            Vencimento: '',
            Pagamento: '',
            Favorecido: '',
            Descrição: `SUBTOTAL PAGO (${grp.info.nome})`,
            'Valor Pago': totalPago,
            Status: '',
            'NF/Doc': ''
        });

        const wsBank = XLSX.utils.json_to_sheet(rowsBank);
        XLSX.utils.book_append_sheet(wb, wsBank, sheetName);
    });

    XLSX.writeFile(wb, `relatorio_por_banco_${new Date().toISOString().slice(0,10)}.xlsx`);
    showToast('Planilha Excel com abas separadas por banco gerada com sucesso!', 'success');
}

/** Exporta para PDF no formato A4 Retrato idêntico à tela */
function fhistPdfExport() {
    if (!fhistData.length) return;
    if (typeof window.jspdf === 'undefined') { alert('Biblioteca PDF não carregada.'); return; }
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF('p', 'mm', 'a4'); // Formato A4 Retrato (210mm x 297mm)

    const pageWidth = 210;
    const margin = 12;
    const contentWidth = pageWidth - (margin * 2); // 186mm

    // 1. Cabeçalho Corporativo
    doc.setFillColor(248, 250, 252);
    doc.roundedRect(margin, 10, contentWidth, 16, 2, 2, 'F');
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(margin, 10, contentWidth, 16, 2, 2, 'D');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(15, 23, 42); // Slate 900
    doc.text('Relatório Financeiro', margin + 4, 17);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(45, 158, 107); // Verde FrotaLink
    doc.text('FrotaLink Gestão', pageWidth - margin - 4, 17, { align: 'right' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139); // Slate 500
    doc.text(`Gerado em: ${new Date().toLocaleString('pt-BR')}  •  Total de Registros: ${fhistData.length}`, margin + 4, 22.5);

    // 2. Cálculo dos Indicadores (KPIs)
    const totalPagar   = fhistData.filter(l=>l.tipo==='PAGAR').reduce((s,l)=>s+(parseFloat(l.valor_total)||0),0);
    const totalReceber = fhistData.filter(l=>l.tipo==='RECEBER').reduce((s,l)=>s+(parseFloat(l.valor_total)||0),0);
    const totalPago    = fhistData.reduce((s,l)=>s+(parseFloat(l.valor_pago)||0),0);
    const saldo        = totalReceber - totalPagar;

    const kpisData = [
        { label: 'LANÇAMENTOS', val: `${fhistData.length}`, color: [217, 119, 6] },
        { label: 'TOTAL A PAGAR', val: fhistFmtCurrency(totalPagar), color: [220, 38, 38] },
        { label: 'TOTAL A RECEBER', val: fhistFmtCurrency(totalReceber), color: [22, 163, 74] },
        { label: 'TOTAL PAGO/RECEBIDO', val: fhistFmtCurrency(totalPago), color: [2, 132, 199] },
        { label: 'SALDO RESULTADO', val: fhistFmtCurrency(saldo), color: saldo >= 0 ? [22, 163, 74] : [220, 38, 38] }
    ];

    // Desenhar os 5 Cards de KPI
    const cardGap = 2.5;
    const cardWidth = (contentWidth - (cardGap * 4)) / 5;
    const cardHeight = 15;
    const kpiY = 29;

    kpisData.forEach((kpi, idx) => {
        const x = margin + idx * (cardWidth + cardGap);
        // Fundo do card
        doc.setFillColor(255, 255, 255);
        doc.roundedRect(x, kpiY, cardWidth, cardHeight, 1.5, 1.5, 'F');
        // Borda suave
        doc.setDrawColor(226, 232, 240);
        doc.roundedRect(x, kpiY, cardWidth, cardHeight, 1.5, 1.5, 'D');

        // Label
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(5.5);
        doc.setTextColor(100, 116, 139);
        doc.text(kpi.label, x + 2.5, kpiY + 4.5);

        // Valor
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.5);
        doc.setTextColor(kpi.color[0], kpi.color[1], kpi.color[2]);
        doc.text(kpi.val, x + 2.5, kpiY + 11.5);
    });

    // 3. Chips de Filtros Ativos
    const dateFieldLabels = { data_vencimento:'Vencimento', data_pagamento:'Pagamento', data_emissao:'Emissão', data_competencia:'Competência' };
    const chipsArr = [];
    if (fhistFiltros.tipo) chipsArr.push(`Tipo: ${fhistFiltros.tipo==='PAGAR'?'Contas a Pagar':'Contas a Receber'}`);
    if (fhistFiltros.dateField) chipsArr.push(`Data: ${dateFieldLabels[fhistFiltros.dateField]||fhistFiltros.dateField}`);
    if (fhistFiltros.dataIni) chipsArr.push(`De: ${fhistFmtDate(fhistFiltros.dataIni)}`);
    if (fhistFiltros.dataFim) chipsArr.push(`Até: ${fhistFmtDate(fhistFiltros.dataFim)}`);
    if (fhistFiltros.status) chipsArr.push(`Status: ${fhistFiltros.status}`);
    if (fhistFiltros.entidades?.length) chipsArr.push(`Favorecidos: ${fhistFiltros.entidades.join(', ')}`);
    if (fhistFiltros.catIds?.length) {
        const names = fhistFiltros.catIds.map(id => {
            const c = (state.categorias||[]).find(x=>x.id===id);
            return c ? `${c.codigo?c.codigo+' ':''}${c.nome}` : id;
        });
        chipsArr.push(`Categorias: ${names.join('; ')}`);
    }

    let startTableY = 48;
    if (chipsArr.length > 0) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.8);
        doc.setTextColor(71, 85, 105);
        const filterStr = "Filtros Aplicados:  " + chipsArr.join("  |  ");
        const splitText = doc.splitTextToSize(filterStr, contentWidth);
        doc.text(splitText, margin, 48);
        startTableY = 48 + (splitText.length * 3.5) + 2;
    }

    // Configuração de estilo de colunas e cabeçalho compartilhados
    const sharedHead = [['CÓD.', 'TIPO', 'VENCIMENTO', 'PAGAMENTO', 'FAVORECIDO', 'DESCRIÇÃO', 'VALOR PAGO', 'STATUS']];
    const sharedStyles = {
        fontSize: 6.8,
        cellPadding: 2,
        textColor: [30, 41, 59],
        lineColor: [241, 245, 249],
        lineWidth: 0.2,
        overflow: 'linebreak',
        valign: 'middle'
    };
    const sharedHeadStyles = {
        fillColor: [45, 158, 107],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 6.8,
        halign: 'left',
        valign: 'middle'
    };
    const sharedColumnStyles = {
        0: { cellWidth: 16, fontStyle: 'bold', textColor: [45, 158, 107] },
        1: { cellWidth: 13, fontStyle: 'bold' },
        2: { cellWidth: 20, halign: 'center' },
        3: { cellWidth: 20, halign: 'center' },
        4: { cellWidth: 42, fontStyle: 'bold' },
        5: { cellWidth: 38 },
        6: { cellWidth: 22, halign: 'right', fontStyle: 'bold', textColor: [2, 132, 199] },
        7: { cellWidth: 15, halign: 'center', fontStyle: 'bold' }
    };
    const didDrawPageFunc = function (data) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5);
        doc.setTextColor(148, 163, 184);
        doc.text(`Página ${doc.internal.getNumberOfPages()}`, pageWidth - margin, 290, { align: 'right' });
        doc.text('FrotaLink • Gestão Financeira Inteligente', margin, 290);
    };

    // 4. MODO COM SEPARAÇÃO POR BANCO
    if (window.fhistSepararPorBanco) {
        const groupsMap = new Map();
        fhistData.forEach(item => {
            const key = item.conta_bancaria_id || '__SEM_BANCO__';
            if (!groupsMap.has(key)) {
                groupsMap.set(key, {
                    info: fhistGetContaInfo(item.conta_bancaria_id),
                    items: []
                });
            }
            groupsMap.get(key).items.push(item);
        });

        const sortedGroups = Array.from(groupsMap.values()).sort((a, b) => {
            if (a.info.id === '__SEM_BANCO__') return 1;
            if (b.info.id === '__SEM_BANCO__') return -1;
            return (a.info.nome || '').localeCompare(b.info.nome || '');
        });

        let currentY = startTableY;

        sortedGroups.forEach(grp => {
            const grpPago = grp.items.reduce((s, l) => s + (parseFloat(l.valor_pago) || 0), 0);

            // Verifica se precisa de quebra de página antes de iniciar o grupo do banco
            if (currentY > 245) {
                doc.addPage();
                currentY = 15;
            }

            // Banner de Cabeçalho do Banco
            doc.setFillColor(241, 245, 249);
            doc.roundedRect(margin, currentY, contentWidth, 7.5, 1.2, 1.2, 'F');
            doc.setDrawColor(203, 213, 225);
            doc.roundedRect(margin, currentY, contentWidth, 7.5, 1.2, 1.2, 'D');

            doc.setFont('helvetica', 'bold');
            doc.setFontSize(8);
            doc.setTextColor(15, 23, 42);
            const fullTitle = `BANCO: ${grp.info.display.toUpperCase()}`;
            const maxW = contentWidth - 65;
            const displayTitle = doc.getTextWidth(fullTitle) > maxW ? fullTitle.substring(0, 48) + '...' : fullTitle;
            doc.text(displayTitle, margin + 3, currentY + 5);

            doc.setFont('helvetica', 'bold');
            doc.setFontSize(7.2);
            doc.setTextColor(45, 158, 107);
            doc.text(`${grp.items.length} itens  •  Subtotal Pago: ${fhistFmtCurrency(grpPago)}`, pageWidth - margin - 3, currentY + 5, { align: 'right' });

            currentY += 8.5;

            doc.autoTable({
                head: sharedHead,
                body: grp.items.map(l => {
                    const hoje = new Date(); hoje.setHours(0,0,0,0);
                    const venc = l.data_vencimento ? new Date(l.data_vencimento+'T00:00:00') : null;
                    const isAtrasado = venc && venc < hoje && l.status === 'ABERTO';
                    const statusDisplay = isAtrasado ? 'ATRASADO' : (l.status || '—');
                    return [
                        l.codigo_sequencial || '—',
                        l.tipo === 'PAGAR' ? 'Pagar' : 'Receber',
                        fhistFmtDate(l.data_vencimento),
                        fhistFmtDate(l.data_pagamento),
                        l.entidade_nome || '—',
                        l.descricao || '—',
                        fhistFmtCurrency(l.valor_pago),
                        statusDisplay
                    ];
                }),
                foot: [[
                    { content: `SUBTOTAL PAGO (${grp.info.nome}):`, colSpan: 6, styles: { halign: 'right', fontStyle: 'bold', textColor: [71, 85, 105], fontSize: 6.8 } },
                    { content: fhistFmtCurrency(grpPago), styles: { halign: 'right', fontStyle: 'bold', textColor: [2, 132, 199], fontSize: 7 } },
                    { content: '', styles: {} }
                ]],
                startY: currentY,
                margin: { left: margin, right: margin, bottom: 14 },
                styles: sharedStyles,
                headStyles: sharedHeadStyles,
                footStyles: {
                    fillColor: [248, 250, 252],
                    lineColor: [226, 232, 240],
                    lineWidth: 0.3
                },
                alternateRowStyles: {
                    fillColor: [248, 250, 252]
                },
                columnStyles: sharedColumnStyles,
                didDrawPage: didDrawPageFunc
            });

            currentY = doc.lastAutoTable.finalY + 8;
        });

        doc.save(`relatorio_financeiro_por_banco_${new Date().toISOString().slice(0,10)}.pdf`);
        showToast('PDF A4 Retrato com separação por banco gerado com sucesso!', 'success');
        return;
    }

    // 4. MODO PADRÃO (TABELA ÚNICA)
    doc.autoTable({
        head: sharedHead,
        body: fhistData.map(l => {
            const hoje = new Date(); hoje.setHours(0,0,0,0);
            const venc = l.data_vencimento ? new Date(l.data_vencimento+'T00:00:00') : null;
            const isAtrasado = venc && venc < hoje && l.status === 'ABERTO';
            const statusDisplay = isAtrasado ? 'ATRASADO' : (l.status || '—');

            return [
                l.codigo_sequencial || '—',
                l.tipo === 'PAGAR' ? 'Pagar' : 'Receber',
                fhistFmtDate(l.data_vencimento),
                fhistFmtDate(l.data_pagamento),
                l.entidade_nome || '—',
                l.descricao || '—',
                fhistFmtCurrency(l.valor_pago),
                statusDisplay
            ];
        }),
        startY: startTableY,
        margin: { left: margin, right: margin, bottom: 14 },
        styles: sharedStyles,
        headStyles: sharedHeadStyles,
        alternateRowStyles: {
            fillColor: [248, 250, 252]
        },
        columnStyles: sharedColumnStyles,
        didDrawPage: didDrawPageFunc
    });

    doc.save(`relatorio_financeiro_${new Date().toISOString().slice(0,10)}.pdf`);
    showToast('PDF A4 Retrato gerado com sucesso!', 'success');
}

/** Exibe o modal de histórico de alterações da nota com linha do tempo vertical */
async function showRecordHistory(id) {
    const l = state.lancamentos.find(item => item.id === id);
    if (!l) return;

    // 1. Preencher Header Card do Modal
    const refCode = document.getElementById('histRefCode');
    const desc = document.getElementById('histDesc');
    const entidade = document.getElementById('histEntidade');
    const valor = document.getElementById('histValor');
    const badge = document.getElementById('histStatusBadge');
    const origemBadge = document.getElementById('histOrigemBadge');

    if (refCode) refCode.innerText = l.codigo_sequencial || ('Ref: ' + l.id.substring(0, 8));
    if (origemBadge) {
        origemBadge.innerText = (l.origem_modulo || 'FINANCEIRO').toUpperCase();
        if (l.origem_modulo === 'COMPRAS') {
            origemBadge.style.background = 'rgba(245, 158, 11, 0.12)';
            origemBadge.style.color = '#d97706';
        } else if (l.origem_modulo === 'MANUTENCAO' || l.origem_modulo === 'MANUTENÇÃO') {
            origemBadge.style.background = 'rgba(239, 68, 68, 0.12)';
            origemBadge.style.color = '#dc2626';
        } else {
            origemBadge.style.background = 'rgba(2, 132, 199, 0.12)';
            origemBadge.style.color = '#0284c7';
        }
    }
    if (desc) desc.innerText = `${l.num_nf ? 'NF ' + l.num_nf + ' - ' : ''}${l.descricao || '-'}`;
    if (entidade) entidade.innerText = l.entidade_nome || '-';
    
    const bruto = parseFloat(l.valor_total) || 0;
    const tributos = parseFloat(l.valor_tributo_total) || 0;
    const liquido = bruto - tributos;
    const valFinal = l.tipo === 'RECEBER' ? liquido : bruto;
    if (valor) valor.innerText = formatCurrency(valFinal);

    if (badge) {
        badge.innerText = l.status;
        badge.className = `status-badge status-${(l.status || 'aberto').toLowerCase()}`;
    }

    const container = document.getElementById('histTimelineContainer');
    if (container) {
        container.innerHTML = `<div style="text-align:center; padding:2.5rem 1rem; color:#64748b;"><i data-lucide="loader-2" class="spin-animation" style="width:26px; height:26px; vertical-align:middle; margin-bottom:8px; color:#10b981;"></i><br>Carregando histórico e montando a linha do tempo...</div>`;
    }
    if (window.lucide) lucide.createIcons();

    const modal = document.getElementById('historyModal');
    if (modal) modal.classList.add('active');

    try {
        const parentLanc = l.pai_id ? (state.lancamentos.find(item => item.id === l.pai_id) || null) : null;

        // 2. Buscar logs de auditoria no Supabase com filtros precisos
        const orConditions = [
            `descricao.ilike.%${l.id}%`
        ];
        if (l.codigo_sequencial) {
            orConditions.push(`descricao.ilike.%${l.codigo_sequencial}%`);
        }
        if (l.pai_id) {
            orConditions.push(`descricao.ilike.%${l.pai_id}%`);
            if (parentLanc && parentLanc.codigo_sequencial) {
                orConditions.push(`descricao.ilike.%${parentLanc.codigo_sequencial}%`);
            }
        }
        if (l.num_nf && String(l.num_nf).trim()) {
            const nfClean = String(l.num_nf).trim();
            // Apenas com prefixo explícito de NF para não casar com valores monetários nem outros números soltos
            orConditions.push(`descricao.ilike.%NF ${nfClean}%`);
            orConditions.push(`descricao.ilike.%NF: ${nfClean}%`);
            orConditions.push(`descricao.ilike.%[NF: ${nfClean}]%`);
        }
        if (l.entidade_nome && l.entidade_nome.trim().length >= 3) {
            const cleanEnt = l.entidade_nome.trim().replace(/[%,*]/g, '');
            orConditions.push(`descricao.ilike.%Entidade: ${cleanEnt}%`);
            orConditions.push(`descricao.ilike.%Favorecido: ${cleanEnt}%`);
        }

        const { data: rawDbLogs } = await supabaseClient
            .from('logs_atividade')
            .select('*')
            .eq('modulo', 'financeiro')
            .or(orConditions.join(','))
            .order('data_hora', { ascending: false });

        // Validação Estrita em Memória: O log deve pertencer com certeza a este lançamento ou seu pai
        const dbLogs = (rawDbLogs || []).filter(log => {
            const d = log.descricao || '';
            // 1. Corresponde ao ID direto do lançamento ou do seu pai
            if (d.includes(l.id) || (l.pai_id && d.includes(l.pai_id))) return true;
            // 2. Corresponde ao Código Sequencial (ex: CAP-2487)
            if (l.codigo_sequencial && d.includes(l.codigo_sequencial)) return true;
            if (parentLanc && parentLanc.codigo_sequencial && d.includes(parentLanc.codigo_sequencial)) return true;
            
            // 3. Notas legadas anteriores ao padrão de código:
            // O log deve pertencer ao Favorecido/Fornecedor deste lançamento
            if (l.entidade_nome && l.entidade_nome.trim().length >= 3) {
                const normEnt = l.entidade_nome.trim().toLowerCase();
                const dLower = d.toLowerCase();
                if (dLower.includes(normEnt)) {
                    // Se for log de inclusão (LANÇOU / CADASTROU / CRIOU)
                    const act = (log.acao || '').toUpperCase();
                    const isInc = act === 'INCLUSÃO' || act === 'INCLUSAO' || dLower.includes('lançou') || dLower.includes('cadastrou') || dLower.includes('criou');
                    if (isInc) {
                        const valStr1 = String(l.valor_total);
                        const valStr2 = parseFloat(l.valor_total).toFixed(2);
                        const hasVal = d.includes(valStr1) || d.includes(valStr2);
                        const logTime = new Date(log.data_hora || log.created_at || Date.now()).getTime();
                        const lancTime = new Date(l.created_at || Date.now()).getTime();
                        const isCloseTime = Math.abs(logTime - lancTime) < 30 * 60 * 1000; // 30 minutos

                        if (hasVal || isCloseTime) return true;
                    }

                    // Se for log com menção explícita de NF
                    if (l.num_nf && String(l.num_nf).trim()) {
                        const nf = String(l.num_nf).trim().toLowerCase();
                        if (dLower.includes(`nf ${nf}`) || dLower.includes(`nf: ${nf}`) || dLower.includes(`[nf: ${nf}]`)) {
                            return true;
                        }
                    }
                }
            }
            return false;
        });

        const historyItems = [];
        const loggedUserDefault = window.currentUser?.user_metadata?.nome_completo || window.currentUser?.email || localStorage.getItem('user_email') || 'Operador';
        const catObj = (state.categorias || []).find(c => c.id === l.categoria_id);
        const ccObj = (state.centrosCusto || []).find(c => c.id === l.centro_custo_id);
        const contaObj = (state.contas || []).find(c => c.id === l.conta_bancaria_id);

        // 3. BLOCO INICIAL (Topo da timeline): Criação / Lançamento da Nota
        const inclusaoLog = (dbLogs || []).find(log => {
            const act = (log.acao || '').toUpperCase();
            const dUpper = (log.descricao || '').toUpperCase();
            return act === 'INCLUSÃO' || act === 'INCLUSAO' || dUpper.includes('LANÇOU') || dUpper.includes('CADASTROU') || dUpper.includes('CRIOU');
        });

        const dataCriacao = inclusaoLog 
            ? new Date(inclusaoLog.data_hora || inclusaoLog.created_at) 
            : new Date(l.created_at || l.data_emissao || l.data_vencimento || Date.now());

        let autorCriacao = 'Usuário não registrado no log';
        if (inclusaoLog && inclusaoLog.usuario_email) {
            autorCriacao = inclusaoLog.usuario_email;
        } else if (l.created_by && String(l.created_by).includes('@')) {
            autorCriacao = l.created_by;
        } else if (l.origem_modulo && l.origem_modulo.toUpperCase() !== 'MANUAL') {
            autorCriacao = `Integrado via ${l.origem_modulo}`;
        } else if (l.origem_modulo === 'MANUAL') {
            autorCriacao = l.created_by || 'Lançamento Manual (Usuário não registrado)';
        }

        historyItems.push({
            id: 'init_event',
            date: dataCriacao,
            user: autorCriacao,
            action: 'NOTA LANÇADA',
            icon: 'file-plus',
            markerColor: '#10b981',
            badgeBg: 'rgba(16, 185, 129, 0.12)',
            badgeColor: '#059669',
            title: l.tipo === 'PAGAR' ? 'Lançamento de Conta a Pagar' : 'Lançamento de Conta a Receber',
            desc: inclusaoLog ? inclusaoLog.descricao : `Lançamento registrado no financeiro: ${l.descricao || 'Sem descrição informada'}`,
            details: [
                { label: 'Origem', value: l.origem_modulo || 'Lançamento Manual' },
                { label: l.tipo === 'RECEBER' ? 'Cliente' : 'Fornecedor', value: l.entidade_nome || '—' },
                { label: 'Documento / NF', value: l.num_nf || getLancamentoNumNF(l) || '—' },
                { label: 'Valor Original', value: formatCurrency(l.valor_total) },
                { label: 'Vencimento', value: formatDate(l.data_vencimento || l.previsao_pagamento) },
                { label: 'Categoria', value: catObj ? catObj.nome : '—' }
            ]
        });

        // 4. BLOCOS INTERMEDIÁRIOS: Alterações vindas de logs_atividade
        if (dbLogs && dbLogs.length > 0) {
            dbLogs.forEach(log => {
                const act = (log.acao || '').toUpperCase();
                const dUpper = (log.descricao || '').toUpperCase();

                // Ignora o log de inclusão que já foi renderizado como marco inicial
                if (inclusaoLog && log.id === inclusaoLog.id) return;
                if ((dUpper.includes('CRIOU') || dUpper.includes('LANÇOU')) && (act === 'INCLUSÃO' || act === 'INCLUSAO')) return;

                let actionName = 'NOTA ALTERADA';
                let iconName = 'edit-3';
                let markerCol = '#0284c7';
                let bBg = 'rgba(2, 132, 199, 0.12)';
                let bCol = '#0284c7';
                let eventTitle = 'Alteração Cadastral';
                let customDetails = [];

                if (dUpper.includes('AJUSTOU PARCELAS') || dUpper.includes('PARCELA')) {
                    actionName = 'AJUSTE DE PARCELAS / VENCIMENTOS';
                    iconName = 'calendar-clock';
                    markerCol = '#0284c7';
                    bBg = 'rgba(2, 132, 199, 0.12)';
                    bCol = '#0284c7';
                    eventTitle = 'Reajuste de Vencimento e Valores de Parcelas';
                } else if (dUpper.includes('ALTEROU PAGAMENTO') || dUpper.includes('EDITOU PAGAMENTO')) {
                    actionName = 'ALTERAÇÃO DE PAGAMENTO';
                    iconName = 'file-pen-line';
                    markerCol = '#8b5cf6';
                    bBg = 'rgba(139, 92, 246, 0.12)';
                    bCol = '#7c3aed';
                    eventTitle = 'Ajuste nos Dados da Baixa';
                } else if (dUpper.includes('ESTORNO') || dUpper.includes('REVERSÃO')) {
                    actionName = 'ESTORNO REALIZADO';
                    iconName = 'rotate-ccw';
                    markerCol = '#dc2626';
                    bBg = 'rgba(220, 38, 38, 0.12)';
                    bCol = '#dc2626';
                    eventTitle = 'Estorno de Pagamento';
                } else if (dUpper.includes('BAIXOU') || dUpper.includes('PAGAMENTO') || dUpper.includes('LIQUIDOU')) {
                    actionName = l.tipo === 'RECEBER' ? 'NOTA RECEBIDA' : 'NOTA PAGA';
                    iconName = 'check-circle-2';
                    markerCol = '#059669';
                    bBg = 'rgba(5, 150, 105, 0.12)';
                    bCol = '#059669';
                    eventTitle = l.tipo === 'RECEBER' ? 'Liquidação / Recebimento da Nota' : 'Liquidação / Pagamento da Nota';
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
                    details: customDetails
                });
            });
        }

        // 5. BLOCOS EXTRAÍDOS DAS OBSERVAÇÕES ESTRUTURADAS (se não tiverem vindo do log)
        const combinedObsText = [l.observacoes || '', parentLanc?.observacoes || ''].filter(Boolean).join('\n');
        if (combinedObsText) {
            const obsLines = combinedObsText.split('\n');
            obsLines.forEach((line, idx) => {
                if (line.includes('[ALTERAÇÃO DE NOTA') || line.includes('[ALTERAÇÃO DE PAGAMENTO') || line.includes('[AJUSTE DE PARCELA') || line.includes('[MOTIVO DIVERGÊNCIA') || line.includes('[MOTIVO ESTORNO')) {
                    let parsedUser = loggedUserDefault;
                    const matchUser = line.match(/por (.*?)]:/);
                    if (matchUser && matchUser[1]) parsedUser = matchUser[1].trim();

                    // Extrair data e hora do texto (ex: (01/10/2026) ou (30/11/2026, 14:34:28) ou (30/11/2026 14:34))
                    let eventDate = new Date(l.updated_at || l.created_at || Date.now());
                    const matchDate = line.match(/\((\d{2}\/\d{2}\/\d{4})(?:[,\s]+(\d{1,2}:\d{2}(?::\d{2})?))?\)/);
                    if (matchDate && matchDate[1]) {
                        const [dd, mm, yyyy] = matchDate[1].split('/');
                        const horaStr = matchDate[2] ? matchDate[2] : '12:00:00';
                        eventDate = new Date(`${yyyy}-${mm}-${dd}T${horaStr.length === 5 ? horaStr + ':00' : horaStr}`);
                    }

                    let act = 'ALTERAÇÃO DE PAGAMENTO';
                    let ic = 'file-pen-line';
                    let mCol = '#8b5cf6';
                    let bgC = 'rgba(139, 92, 246, 0.12)';
                    let fgC = '#7c3aed';
                    let tit = 'Ajuste nos Dados da Baixa';

                    if (line.includes('[ALTERAÇÃO DE NOTA')) {
                        act = 'NOTA ALTERADA';
                        ic = 'file-pen-line';
                        mCol = '#0284c7';
                        bgC = 'rgba(2, 132, 199, 0.12)';
                        fgC = '#0284c7';
                        tit = 'Alteração dos Dados da Nota';
                    } else if (line.includes('[AJUSTE DE PARCELA')) {
                        act = 'AJUSTE DE PARCELAS / VENCIMENTOS';
                        ic = 'calendar-clock';
                        mCol = '#0284c7';
                        bgC = 'rgba(2, 132, 199, 0.12)';
                        fgC = '#0284c7';
                        tit = 'Reajuste de Vencimento e Valores de Parcelas';
                    } else if (line.includes('ESTORNO')) {
                        act = 'ESTORNO REALIZADO';
                        ic = 'rotate-ccw';
                        mCol = '#dc2626';
                        bgC = 'rgba(220, 38, 38, 0.12)';
                        fgC = '#dc2626';
                        tit = 'Reversão de Baixa';
                    } else if (line.includes('DIVERGÊNCIA')) {
                        act = 'DIVERGÊNCIA NA BAIXA';
                        ic = 'alert-triangle';
                        mCol = '#ea580c';
                        bgC = 'rgba(234, 88, 12, 0.12)';
                        fgC = '#ea580c';
                        tit = 'Divergência ou Acréscimo Registrado';
                    }

                    // Evita duplicar se já foi adicionado pelo log na mesma data/hora aproximada
                    const isDup = historyItems.some(item => Math.abs(item.date - eventDate) < 60000 && item.desc.includes(line.substring(0, 30)));
                    if (!isDup) {
                        historyItems.push({
                            id: 'obs_' + idx,
                            date: eventDate,
                            user: parsedUser,
                            action: act,
                            icon: ic,
                            markerColor: mCol,
                            badgeBg: bgC,
                            badgeColor: fgC,
                            title: tit,
                            desc: line.replace(/^\[.*?\]:\s*/, ''),
                            details: []
                        });
                    }
                }
            });
        }

        // 6. BLOCO DE PAGAMENTO / BAIXA (Reconstrução Híbrida garantida para notas pagas ou parciais)
        const isPagoOuParcial = l.status === 'PAGO' || l.status === 'RECEBIDO' || l.status === 'PARCIAL' || (parseFloat(l.valor_pago) > 0);
        const hasPaymentEvent = historyItems.some(i => i.action.includes('PAG') || i.action.includes('BAIXA') || i.action.includes('RECEBIDA'));

        if (isPagoOuParcial && !hasPaymentEvent) {
            const dtPgto = l.data_pagamento ? new Date(l.data_pagamento + 'T12:00:00') : new Date(l.updated_at || Date.now());
            const vPago = parseFloat(l.valor_pago) || parseFloat(l.valor_total) || 0;
            const vDesc = parseFloat(l.valor_desconto) || 0;
            const vJuros = parseFloat(l.valor_juros) || 0;
            const isParc = l.status === 'PARCIAL';

            // Buscar usuário real que baixou / liquidou nos logs de auditoria ou observações estruturadas
            const paymentLog = (dbLogs || []).find(log => {
                const act = (log.acao || '').toUpperCase();
                const dUpper = (log.descricao || '').toUpperCase();
                return dUpper.includes('BAIXOU') || dUpper.includes('PAGAMENTO') || dUpper.includes('LIQUIDOU') || act.includes('BAIXA');
            });

            let paymentUser = null;
            if (paymentLog && paymentLog.usuario_email) {
                paymentUser = paymentLog.usuario_email;
            } else if (l.observacoes) {
                const obsLines = l.observacoes.split('\n');
                for (const line of obsLines) {
                    if (line.includes('[BAIXA') || line.includes('[LIQUIDAÇÃO') || line.includes('[MOTIVO DIVERGÊNCIA BAIXA') || line.includes('[PAGAMENTO')) {
                        const matchUser = line.match(/por (.*?)]/);
                        if (matchUser && matchUser[1]) {
                            paymentUser = matchUser[1].trim();
                            break;
                        }
                    }
                }
            }

            if (!paymentUser) {
                paymentUser = 'Usuário não registrado no log';
            }

            historyItems.push({
                id: 'pay_event',
                date: dtPgto,
                user: paymentUser,
                action: isParc ? 'BAIXA PARCIAL' : (l.tipo === 'RECEBER' ? 'NOTA RECEBIDA' : 'NOTA PAGA'),
                icon: isParc ? 'pie-chart' : 'check-circle-2',
                markerColor: isParc ? '#d97706' : '#059669',
                badgeBg: isParc ? 'rgba(217, 119, 6, 0.12)' : 'rgba(5, 150, 105, 0.12)',
                badgeColor: isParc ? '#d97706' : '#059669',
                title: isParc ? 'Pagamento Parcial Registrado' : (l.tipo === 'RECEBER' ? 'Recebimento Concluído' : 'Liquidação Total Concluída'),
                desc: isParc 
                    ? `Baixa parcial efetuada no valor de ${formatCurrency(vPago)}. Saldo devedor permanece em aberto.`
                    : `Título liquidado integralmente no valor de ${formatCurrency(vPago)}.`,
                details: [
                    { label: 'Valor Baixado', value: formatCurrency(vPago) },
                    { label: 'Conta / Banco', value: contaObj ? contaObj.nome : 'Conta Financeira' },
                    { label: 'Forma de Pagamento', value: l.forma_pagamento || '—' },
                    { label: 'Desconto Concedido', value: vDesc > 0 ? `-${formatCurrency(vDesc)}` : 'R$ 0,00' },
                    { label: 'Juros / Encargos', value: vJuros > 0 ? `+${formatCurrency(vJuros)}` : 'R$ 0,00' },
                    { label: 'Saldo Restante', value: isParc ? formatCurrency(Math.max(0, parseFloat(l.valor_total) - vPago)) : 'R$ 0,00 (Quitado)' }
                ]
            });
        }

        // 7. ORDENAÇÃO CRONOLÓGICA (Top-down):
        // Inicia com o lançamento da nota no topo e termina com a última alteração no rodapé da timeline!
        historyItems.sort((a, b) => b.date.getTime() - a.date.getTime());

        // 8. RENDERIZAÇÃO DA TIMELINE VERTICAL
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
        console.error('Erro ao buscar histórico:', err);
        if (container) {
            container.innerHTML = `<div style="color:#ef4444; font-size:0.85rem; padding:1.5rem; text-align:center;"><i data-lucide="alert-octagon" style="width:22px; height:22px; vertical-align:middle; margin-bottom:6px;"></i><br>Erro ao carregar histórico da nota: ${err.message}</div>`;
            if (window.lucide) lucide.createIcons();
        }
    }
}

window.showRecordHistory = showRecordHistory;

// =============================================================================
// 🏦 MOVIMENTAÇÕES ENTRE BANCOS
// =============================================================================

/**
 * Renderiza a sub-aba completa de movimentações entre bancos:
 * cards de saldo, selects do formulário e histórico de transferências.
 * A tabela de pagamentos por banco só é consultada/gerada ao clicar no botão "Gerar".
 */
window.renderBancoSubTab = async function() {
    _renderBancoSaldoCards();
    _populateTransfSelects();
    _populateAvulsoFields();
    _populatePgBancoFilter();
    _populateTransfFilterBanco();
    await renderHistoricoTransferencias();
    if (typeof window.renderJurosSection === 'function') {
        await window.renderJurosSection();
    }
};

/** Popula os selects do formulário de lançamento avulso */
function _populateAvulsoFields() {
    const contas = state.contas || [];
    const optsConta = contas.map(c => `<option value="${c.id}">${c.nome} (${c.banco || ''} | Saldo: ${formatCurrency(c.saldo_atual)})</option>`).join('');
    const contaSel = document.getElementById('avulso-conta');
    if (contaSel) contaSel.innerHTML = `<option value="">Selecione o banco...</option>${optsConta}`;

    const dataInput = document.getElementById('avulso-data');
    if (dataInput && !dataInput.value) {
        dataInput.value = new Date().toISOString().slice(0, 10);
    }

    _updateAvulsoCategorias();
}

/** Limpa ou reseta o campo de categoria avulso ao trocar o tipo */
window._updateAvulsoCategorias = function() {
    const hidden = document.getElementById('avulso-categoria');
    const search = document.getElementById('avulso-categoria-search');
    if (hidden) hidden.value = '';
    if (search) {
        search.value = '';
        const tipo = document.getElementById('avulso-tipo')?.value || 'PAGAR';
        search.placeholder = tipo === 'PAGAR' ? 'Buscar conta de despesa/taxa...' : 'Buscar conta de receita/rendimento...';
    }
};

/** Busca Inteligente com Hierarquia no Plano de Contas do Lançamento Avulso */
window.handleAvulsoCategoriaSearch = function(el) {
    const query = el.value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    const wrapper = el.closest('.autocomplete-wrapper');
    if (!wrapper) return;
    const resultsDiv = wrapper.querySelector('.autocomplete-results');
    if (!resultsDiv) return;

    const tipo = document.getElementById('avulso-tipo')?.value || 'PAGAR';
    const targetTipo = tipo === 'PAGAR' ? 'DESPESA' : 'RECEITA';

    // Filtra categorias compatíveis com o tipo de operação
    const categorias = (state.categorias || [])
        .filter(c => !c.tipo || c.tipo === targetTipo)
        .sort((a, b) => (a.codigo || '').localeCompare(b.codigo || '', undefined, { numeric: true }));

    const matches = query.length === 0
        ? categorias
        : categorias.filter(c => {
            const nameNorm = (c.nome || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
            const cod = (c.codigo || '').toLowerCase();
            return nameNorm.includes(query) || cod.includes(query);
        });

    if (matches.length === 0) {
        resultsDiv.innerHTML = '<div style="color:#64748b; font-size:0.78rem; padding:0.8rem 1rem; text-align:center;">Nenhuma conta encontrada...</div>';
    } else {
        resultsDiv.innerHTML = matches.map(c => {
            const label = (c.codigo ? `${c.codigo} - ` : '') + c.nome;
            const level = c.codigo ? c.codigo.split('.').length - 1 : 0;
            const indentStyle = `padding-left: ${0.8 + level * 1.1}rem;`;
            const escLabel = label.replace(/'/g, "\\'");

            return `
                <div class="autocomplete-item" style="${indentStyle} padding-top: 0.55rem; padding-bottom: 0.55rem; padding-right: 0.8rem; border-bottom: 1px solid #f1f5f9; cursor: pointer; display: flex; align-items: center; justify-content: space-between;"
                     onmouseover="this.style.background='#f0fdf4'" onmouseout="this.style.background='transparent'"
                     onclick="selectAvulsoCategoria('${c.id}', '${escLabel}')">
                    <span style="font-weight: 700; font-size: 0.82rem; color: #0f172a; text-transform: uppercase;">${label}</span>
                </div>
            `;
        }).join('');
    }

    resultsDiv.style.display = 'block';
};

/** Seleciona uma categoria no autocomplete do Lançamento Avulso */
window.selectAvulsoCategoria = function(id, label) {
    const hidden = document.getElementById('avulso-categoria');
    const search = document.getElementById('avulso-categoria-search');
    if (hidden) hidden.value = id;
    if (search) search.value = label;

    const wrapper = search ? search.closest('.autocomplete-wrapper') : null;
    const resultsDiv = wrapper ? wrapper.querySelector('.autocomplete-results') : null;
    if (resultsDiv) resultsDiv.style.display = 'none';
};

/**
 * Salva um Lançamento Avulso (Taxa bancária, tarifa, rendimento ou ajuste)
 * - Insere registro em fin_lancamentos com status 'PAGO' e origem_modulo = 'AVULSO'
 * - Atualiza imediatamente o saldo da conta bancária
 * - Registra em logs e atualiza o estado geral
 */
window.saveLancamentoAvulso = async function() {
    const tipo      = document.getElementById('avulso-tipo')?.value || 'PAGAR';
    const contaId   = document.getElementById('avulso-conta')?.value;
    const catId     = document.getElementById('avulso-categoria')?.value;
    const valor     = parseFloat(document.getElementById('avulso-valor')?.value);
    const data      = document.getElementById('avulso-data')?.value;
    const descricao = document.getElementById('avulso-descricao')?.value?.trim();

    if (!contaId)   { showToast('Selecione a conta bancária.', 'error'); return; }
    if (!catId)     { showToast('Selecione a categoria / plano de contas.', 'error'); return; }
    if (!valor || valor <= 0) { showToast('Informe um valor válido maior que zero.', 'error'); return; }
    if (!data)      { showToast('Informe a data do lançamento.', 'error'); return; }
    if (!descricao) { showToast('Informe uma descrição / histórico.', 'error'); return; }

    const conta = (state.contas || []).find(c => c.id === contaId);
    if (!conta)     { showToast('Conta bancária não encontrada.', 'error'); return; }

    try {
        const loggedUser = window.currentUser?.user_metadata?.nome_completo || window.currentUser?.email || localStorage.getItem('user_email') || 'Operador';

        // 1. Inserir em fin_lancamentos como já liquidado (PAGO)
        const record = {
            tipo: tipo,
            descricao: descricao,
            entidade_nome: conta.nome,
            valor_total: valor,
            valor_pago: valor,
            data_vencimento: data,
            data_competencia: data,
            data_pagamento: data,
            data_emissao: data,
            categoria_id: catId,
            conta_bancaria_id: contaId,
            status: 'PAGO',
            origem_modulo: 'AVULSO',
            forma_pagamento: 'DEBITO_CONTA',
            observacoes: `Lançamento avulso registrado em ${formatDate(data)} por ${loggedUser}`
        };

        const { data: inserted, error: errInsert } = await supabaseClient
            .from('fin_lancamentos')
            .insert([record])
            .select()
            .single();

        if (errInsert) throw errInsert;

        // 2. Atualizar saldo da conta bancária
        const fator = tipo === 'PAGAR' ? -1 : 1;
        const novoSaldo = (parseFloat(conta.saldo_atual) || 0) + (valor * fator);

        const { error: errConta } = await supabaseClient
            .from('fin_contas_bancarias')
            .update({ saldo_atual: novoSaldo })
            .eq('id', contaId);

        if (errConta) throw errConta;

        // 3. Atualizar state local
        conta.saldo_atual = novoSaldo;
        if (inserted) {
            state.lancamentos = [inserted, ...(state.lancamentos || [])];
        }

        // 4. Limpar formulário
        document.getElementById('avulso-valor').value = '';
        document.getElementById('avulso-descricao').value = '';

        showToast(`${tipo === 'PAGAR' ? 'Saída/Tarifa' : 'Entrada/Rendimento'} de ${formatCurrency(valor)} lançada com sucesso!`, 'success');

        if (typeof registrarLog === 'function') {
            registrarLog('financeiro', 'INCLUSÃO', `DETALHE: Lançamento avulso (${tipo}): ${descricao} - Valor: R$ ${valor} na conta ${conta.nome}`);
        }

        // 5. Atualizar UI
        _renderBancoSaldoCards();
        _populateTransfSelects();
        _populateAvulsoFields();
        renderPagamentosPorBanco();
        if (typeof renderFluxo === 'function') renderFluxo();

    } catch (err) {
        console.error('[saveLancamentoAvulso] Erro:', err);
        showToast('Erro ao salvar lançamento avulso: ' + (err.message || err), 'error');
    }
};

/** Renderiza cards de saldo por banco (dinâmicos conforme período filtrado) */
function _renderBancoSaldoCards(bancoPeriodData = null, selectedBancoId = '') {
    const container = document.getElementById('banco-saldo-cards');
    if (!container) return;
    const contas = state.contas || [];
    if (!contas.length) {
        container.innerHTML = `<div style="color: #64748b; font-size:0.85rem;">Nenhuma conta bancária cadastrada.</div>`;
        return;
    }

    container.innerHTML = contas.map(c => {
        if (!bancoPeriodData) {
            const saldoAtual = parseFloat(c.saldo_atual) || 0;
            const saldoColor = saldoAtual >= 0 ? '#059669' : '#dc2626';
            return `
            <div style="background: #ffffff; border: 1px solid #e2e8f0; border-left: 4px solid ${saldoAtual >= 0 ? '#059669' : '#dc2626'}; border-radius: 12px; padding: 1rem 1.1rem; display:flex; flex-direction:column; gap:0.25rem; box-shadow: 0 1px 3px rgba(0,0,0,0.05); transition: all 0.2s;">
                <div style="display:flex; justify-content:space-between; align-items:center;">
                    <div style="font-size:0.68rem; font-weight:700; text-transform:uppercase; letter-spacing:0.05em; color: #64748b;">${c.banco || 'BANCO'}</div>
                    <span style="font-size:0.62rem; font-weight:800; color:#047857; background:#d1fae5; padding:2px 6px; border-radius:4px; text-transform:uppercase;">Saldo Atual</span>
                </div>
                <div style="font-size:0.85rem; font-weight:700; color: #0f172a; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;" title="${c.nome}">${c.nome}</div>
                <div style="font-size:0.7rem; color: #64748b;">Ag: ${c.agencia || '-'} | CC: ${c.numero_conta || c.conta || '-'}</div>
                <div style="font-size:1.15rem; font-weight:800; color:${saldoColor}; margin-top:0.25rem;">
                    ${formatCurrency(saldoAtual)}
                </div>
                <div style="display:flex; justify-content:space-between; align-items:center; font-size:0.68rem; color:#64748b; margin-top:4px; padding-top:4px; border-top:1px dashed #e2e8f0;">
                    <span>Disponível em Conta</span>
                    <span style="color:#059669; font-weight:700;">Ativo</span>
                </div>
            </div>`;
        }

        const modo = document.getElementById('pgbanco-filter-modo')?.value || 'acumulativo';
        const isAcumulativo = modo === 'acumulativo';
        const data = bancoPeriodData[c.id] || { saldoAnterior: 0, entradas: 0, saidas: 0, resultadoPeriodo: 0, saldo: 0, count: 0 };
        const saldo = data.saldo;
        const saldoAnterior = data.saldoAnterior || 0;
        const resPeriodo = data.resultadoPeriodo !== undefined ? data.resultadoPeriodo : (data.entradas - data.saidas);
        const displayValor = isAcumulativo ? saldo : resPeriodo;
        const valorColor = displayValor >= 0 ? '#059669' : '#dc2626';
        const resColor = resPeriodo >= 0 ? '#059669' : '#dc2626';
        const isSelected = selectedBancoId && selectedBancoId === c.id;

        return `
        <div style="background: ${isSelected ? '#f0fdf4' : '#ffffff'}; border: ${isSelected ? '2px solid #059669' : '1px solid #e2e8f0'}; border-left: 5px solid ${isSelected ? '#059669' : (displayValor >= 0 ? '#10b981' : '#ef4444')}; border-radius: 12px; padding: 1rem 1.1rem; display:flex; flex-direction:column; gap:0.25rem; box-shadow: ${isSelected ? '0 4px 12px rgba(5, 150, 105, 0.15)' : '0 1px 3px rgba(0,0,0,0.05)'}; transition: all 0.2s;">
            <div style="display:flex; justify-content:space-between; align-items:center;">
                <div style="font-size:0.68rem; font-weight:700; text-transform:uppercase; letter-spacing:0.05em; color: ${isSelected ? '#047857' : '#64748b'};">${c.banco || 'BANCO'}</div>
                <span style="font-size:0.62rem; font-weight:800; color:${isSelected ? '#047857' : '#059669'}; background:${isSelected ? '#d1fae5' : '#ecfdf5'}; padding:2px 6px; border-radius:4px; text-transform:uppercase;">
                    ${isSelected ? 'Filtro Selecionado' : (isAcumulativo ? 'Acumulativo' : 'Somente Período')}
                </span>
            </div>
            <div style="font-size:0.85rem; font-weight:700; color: #0f172a; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;" title="${c.nome}">${c.nome}</div>
            <div style="font-size:0.7rem; color: #64748b;">Ag: ${c.agencia || '-'} | CC: ${c.numero_conta || c.conta || '-'}</div>
            <div style="font-size:1.15rem; font-weight:800; color:${valorColor}; margin-top:0.25rem;" title="${isAcumulativo ? 'Saldo acumulado até o fim do período (Saldo Anterior + Entradas - Saídas)' : 'Resultado líquido apenas das movimentações do período (Entradas - Saídas)'}">
                ${formatCurrency(displayValor)}
            </div>
            ${isAcumulativo ? `
            <div style="display:flex; justify-content:space-between; font-size:0.66rem; color:#64748b; margin-top:4px; padding-top:4px; border-top:1px dashed #e2e8f0;">
                <span>Saldo Ant.: <b style="color:${saldoAnterior >= 0 ? '#334155' : '#dc2626'};">${formatCurrency(saldoAnterior)}</b></span>
                <span>Período: <b style="color:${resColor};">${resPeriodo >= 0 ? '+' : ''}${formatCurrency(resPeriodo)}</b></span>
            </div>` : ''}
            <div style="display:flex; justify-content:space-between; font-size:0.68rem; color:#64748b; ${isAcumulativo ? 'margin-top:2px;' : 'margin-top:4px; padding-top:4px; border-top:1px dashed #e2e8f0;'}">
                <span>Entradas: <b style="color:#059669;">+${formatCurrency(data.entradas)}</b></span>
                <span>Saídas: <b style="color:#dc2626;">-${formatCurrency(data.saidas)}</b></span>
            </div>
        </div>`;
    }).join('');
}

/** Popula os selects de origem/destino do formulário de transferência */
function _populateTransfSelects() {
    const contas = state.contas || [];
    const opts = contas.map(c => `<option value="${c.id}">${c.nome} (${c.banco || ''} | Saldo: ${formatCurrency(c.saldo_atual)})</option>`).join('');
    const origemSel = document.getElementById('transf-origem');
    const destinoSel = document.getElementById('transf-destino');
    if (origemSel) origemSel.innerHTML = `<option value="">Selecione a origem...</option>${opts}`;
    if (destinoSel) destinoSel.innerHTML = `<option value="">Selecione o destino...</option>${opts}`;
    // Preencher data padrão = hoje
    const dataInput = document.getElementById('transf-data');
    if (dataInput && !dataInput.value) {
        dataInput.value = new Date().toISOString().slice(0, 10);
    }
}

/** Popula o filtro de banco na tabela Pagamentos por Banco */
function _populatePgBancoFilter() {
    const sel = document.getElementById('pgbanco-filter-banco');
    if (!sel) return;
    const contas = state.contas || [];
    const opts = contas.map(c => `<option value="${c.id}">${c.nome}</option>`).join('');
    sel.innerHTML = `<option value="">Todos os Bancos</option>${opts}`;
}

/** Popula o filtro de banco na tabela Histórico de Transferências */
function _populateTransfFilterBanco() {
    const sel = document.getElementById('transf-filter-banco');
    if (!sel) return;
    const curVal = sel.value;
    const contas = state.contas || [];
    const opts = contas.map(c => `<option value="${c.id}">${c.nome}</option>`).join('');
    sel.innerHTML = `<option value="">Todos os Bancos</option>${opts}`;
    if (curVal) sel.value = curVal;
}

/**
 * Salva uma nova transferência entre bancos:
 * - Insere registro em fin_transferencias_bancarias
 * - Debita da conta origem e credita na conta destino
 */
window.saveTransferencia = async function() {
    const origemId  = document.getElementById('transf-origem')?.value;
    const destinoId = document.getElementById('transf-destino')?.value;
    const valor     = parseFloat(document.getElementById('transf-valor')?.value);
    const data      = document.getElementById('transf-data')?.value;
    const descricao = document.getElementById('transf-descricao')?.value?.trim();

    if (!origemId)  { showToast('Selecione a conta de origem.', 'error');  return; }
    if (!destinoId) { showToast('Selecione a conta de destino.', 'error'); return; }
    if (origemId === destinoId) { showToast('Origem e destino não podem ser iguais.', 'error'); return; }
    if (!valor || valor <= 0)  { showToast('Informe um valor válido.', 'error'); return; }
    if (!data) { showToast('Informe a data da transferência.', 'error'); return; }

    const contaOrigem  = (state.contas || []).find(c => c.id === origemId);
    const contaDestino = (state.contas || []).find(c => c.id === destinoId);
    if (!contaOrigem || !contaDestino) { showToast('Conta não encontrada.', 'error'); return; }

    if ((parseFloat(contaOrigem.saldo_atual) || 0) < valor) {
        if (!confirm(`Saldo insuficiente na conta "${contaOrigem.nome}" (Saldo atual: ${formatCurrency(contaOrigem.saldo_atual)}). Deseja continuar mesmo assim?`)) return;
    }

    try {
        // 1. Registrar a transferência
        const { error: errTransf } = await supabaseClient.from('fin_transferencias_bancarias').insert([{
            conta_origem_id:    origemId,
            conta_destino_id:   destinoId,
            valor:              valor,
            data_transferencia: data,
            descricao:          descricao || null
        }]);
        if (errTransf) throw errTransf;

        // 2. Atualizar saldo origem (debitar)
        const novoSaldoOrigem = (parseFloat(contaOrigem.saldo_atual) || 0) - valor;
        const { error: errO } = await supabaseClient.from('fin_contas_bancarias').update({ saldo_atual: novoSaldoOrigem }).eq('id', origemId);
        if (errO) throw errO;

        // 3. Atualizar saldo destino (creditar)
        const novoSaldoDestino = (parseFloat(contaDestino.saldo_atual) || 0) + valor;
        const { error: errD } = await supabaseClient.from('fin_contas_bancarias').update({ saldo_atual: novoSaldoDestino }).eq('id', destinoId);
        if (errD) throw errD;

        // 4. Atualizar state local e sincronizar saldos reais
        contaOrigem.saldo_atual  = novoSaldoOrigem;
        contaDestino.saldo_atual = novoSaldoDestino;
        const freshTransf = await fetchAllFinTransferenciasPaginated();
        if (freshTransf !== null) {
            state.transferencias = freshTransf;
            await syncBankBalancesFromHistory(true);
        }

        // 5. Limpar form
        document.getElementById('transf-origem').value    = '';
        document.getElementById('transf-destino').value   = '';
        document.getElementById('transf-valor').value     = '';
        document.getElementById('transf-descricao').value = '';

        showToast(`Transferência de ${formatCurrency(valor)} realizada com sucesso!`, 'success');

        // 6. Atualizar UI
        _renderBancoSaldoCards();
        _populateTransfSelects();
        await renderHistoricoTransferencias();
        if (typeof renderPagamentosPorBanco === 'function' && window._pgBancoCurrentGeneratedItems) {
            await renderPagamentosPorBanco();
        }

    } catch (err) {
        console.error('[saveTransferencia] Erro:', err);
        showToast('Erro ao registrar transferência: ' + (err.message || err), 'error');
    }
};

/**
 * Remove uma transferência e estorna os saldos das contas.
 */
window.deleteTransferencia = async function(id) {
    if (!confirm('Deseja estornar esta transferência? Os saldos das contas serão revertidos.')) return;

    try {
        // Buscar a transferência para saber os valores
        const { data: transf, error: errFetch } = await supabaseClient
            .from('fin_transferencias_bancarias')
            .select('*')
            .eq('id', id)
            .single();
        if (errFetch || !transf) throw errFetch || new Error('Transferência não encontrada.');

        // Buscar contas
        const { data: contas, error: errC } = await supabaseClient
            .from('fin_contas_bancarias')
            .select('*')
            .in('id', [transf.conta_origem_id, transf.conta_destino_id]);
        if (errC) throw errC;

        const contaOrigem  = (contas || []).find(c => c.id === transf.conta_origem_id);
        const contaDestino = (contas || []).find(c => c.id === transf.conta_destino_id);

        // Estornar: crédita na origem, débita no destino
        if (contaOrigem) {
            await supabaseClient.from('fin_contas_bancarias').update({
                saldo_atual: (parseFloat(contaOrigem.saldo_atual) || 0) + transf.valor
            }).eq('id', contaOrigem.id);
            const localO = (state.contas || []).find(c => c.id === contaOrigem.id);
            if (localO) localO.saldo_atual = (parseFloat(localO.saldo_atual) || 0) + transf.valor;
        }
        if (contaDestino) {
            await supabaseClient.from('fin_contas_bancarias').update({
                saldo_atual: (parseFloat(contaDestino.saldo_atual) || 0) - transf.valor
            }).eq('id', contaDestino.id);
            const localD = (state.contas || []).find(c => c.id === contaDestino.id);
            if (localD) localD.saldo_atual = (parseFloat(localD.saldo_atual) || 0) - transf.valor;
        }

        // Deletar o registro
        const { error: errDel } = await supabaseClient.from('fin_transferencias_bancarias').delete().eq('id', id);
        if (errDel) throw errDel;

        const freshTransf = await fetchAllFinTransferenciasPaginated();
        if (freshTransf !== null) {
            state.transferencias = freshTransf;
            await syncBankBalancesFromHistory(true);
        }

        showToast('Transferência estornada com sucesso.', 'success');
        _renderBancoSaldoCards();
        _populateTransfSelects();
        await renderHistoricoTransferencias();
        if (typeof renderPagamentosPorBanco === 'function') {
            await renderPagamentosPorBanco();
        }
        if (typeof renderFluxo === 'function') renderFluxo();

    } catch (err) {
        console.error('[deleteTransferencia] Erro:', err);
        showToast('Erro ao estornar transferência: ' + (err.message || err), 'error');
    }
};

/** Manipula mudança no filtro de período do Pagamentos por Banco */
window.handlePgbancoPeriodoChange = function(selectEl) {
    const customContainer = document.getElementById('pgbanco-custom-dates');
    if (customContainer) {
        if (selectEl.value === 'custom') {
            customContainer.style.display = 'flex';
            const ini = document.getElementById('pgbanco-data-ini');
            const fim = document.getElementById('pgbanco-data-fim');
            // Sugere datas caso estejam vazias para conveniência
            if (ini && !ini.value) {
                const now = new Date();
                const y = now.getFullYear();
                const m = String(now.getMonth() + 1).padStart(2, '0');
                ini.value = `${y}-${m}-01`;
            }
            if (fim && !fim.value) {
                const now = new Date();
                fim.value = now.toISOString().slice(0, 10);
            }
            if (ini) ini.focus();
        } else {
            customContainer.style.display = 'none';
        }
    }
    // Não executa automaticamente: aguarda clique no botão "Gerar"
};

/** Manipula mudança no filtro de período do Histórico de Transferências */
window.handleTransfPeriodoChange = function(selectEl) {
    const customContainer = document.getElementById('transf-custom-dates');
    if (customContainer) {
        if (selectEl.value === 'custom') {
            customContainer.style.display = 'flex';
            const ini = document.getElementById('transf-data-ini');
            const fim = document.getElementById('transf-data-fim');
            // Sugere datas caso estejam vazias para conveniência
            if (ini && !ini.value) {
                const now = new Date();
                const y = now.getFullYear();
                const m = String(now.getMonth() + 1).padStart(2, '0');
                ini.value = `${y}-${m}-01`;
            }
            if (fim && !fim.value) {
                const now = new Date();
                fim.value = now.toISOString().slice(0, 10);
            }
            if (ini) ini.focus();
        } else {
            customContainer.style.display = 'none';
        }
    }
};

/**
 * Renderiza a seção dedicada de "Juros e Encargos Financeiros Pagos"
 * Mostra todos os pagamentos liquidados com juros, vínculo com nota e favorecido.
 */
window.renderJurosSection = async function() {
    const tbody = document.getElementById('juros-hist-tbody');
    const kpiEl = document.getElementById('kpi-total-juros-periodo');
    if (!tbody) return;

    // Filtra todos os lançamentos que foram pagos e possuem valor_juros > 0
    const jurosList = (state.lancamentos || []).filter(l => {
        const isPago = (l.status === 'PAGO' || l.status === 'RECEBIDO' || (parseFloat(l.valor_pago) > 0));
        const valJuros = parseFloat(l.valor_juros) || 0;
        return isPago && valJuros > 0;
    }).sort((a, b) => {
        const dateA = new Date(a.data_pagamento || a.data_vencimento || 0).getTime();
        const dateB = new Date(b.data_pagamento || b.data_vencimento || 0).getTime();
        return dateB - dateA;
    });

    const totalJuros = jurosList.reduce((sum, item) => sum + (parseFloat(item.valor_juros) || 0), 0);
    if (kpiEl) kpiEl.innerText = formatCurrency(totalJuros);

    if (jurosList.length === 0) {
        tbody.innerHTML = `<tr><td colspan="9" class="table-empty" style="padding: 1.5rem; text-align: center; color: #64748b;"><i data-lucide="check-circle-2" style="width: 16px; height: 16px; vertical-align: middle; margin-right: 4px; color: #16a34a;"></i> Nenhum pagamento com juros registrado.</td></tr>`;
        if (window.lucide) lucide.createIcons();
        return;
    }

    tbody.innerHTML = jurosList.map(l => {
        const conta = (state.contas || []).find(c => c.id === l.conta_bancaria_id);
        const cat = (state.categorias || []).find(c => c.id === l.categoria_id);
        const bancoNome = conta ? conta.nome : '—';
        const catNome = cat ? `${cat.codigo ? cat.codigo + ' - ' : ''}${cat.nome}` : '—';
        const docRef = l.num_nf ? `NF ${l.num_nf}` : (l.documento || l.descricao || '—');
        const favorecido = l.favorecido || l.entidade_nome || l.fornecedor || '—';
        const dtPgto = l.data_pagamento ? formatDate(l.data_pagamento) : (l.data_vencimento ? formatDate(l.data_vencimento) : '—');
        
        const valorPago = parseFloat(l.valor_pago) || parseFloat(l.valor_total) || 0;
        const valorJuros = parseFloat(l.valor_juros) || 0;
        const valorNota = Math.max(0, valorPago - valorJuros);

        const motivoDisplay = (l.motivo_divergencia || (l.observacoes && l.observacoes.includes('BAIXA COM JUROS') ? 'Juros / Encargos' : '—'));

        return `<tr style="transition: background 0.15s ease;">
            <td style="font-size:0.78rem; font-weight:600; color: #059669;">${dtPgto}</td>
            <td style="font-size:0.78rem; font-weight:700; color: #0f172a;">${bancoNome}</td>
            <td style="font-size:0.78rem; color: #1e293b; font-weight: 600;">${docRef}</td>
            <td style="font-size:0.78rem; color: #334155;">${favorecido}</td>
            <td style="font-size:0.75rem; color: #475569; max-width: 180px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" title="${catNome}">${catNome}</td>
            <td style="text-align:right; font-size:0.78rem; color: #64748b;">${formatCurrency(valorNota)}</td>
            <td style="text-align:right; font-size:0.8rem; font-weight:700; color: #0f172a;">${formatCurrency(valorPago)}</td>
            <td style="text-align:right; font-size:0.82rem; font-weight:800; color: #dc2626;">+ ${formatCurrency(valorJuros)}</td>
            <td style="text-align:center;"><span style="font-size:0.68rem; font-weight:600; background: #fef2f2; color: #991b1b; padding: 2px 8px; border-radius: 6px; border: 1px solid #fee2e2;" title="${motivoDisplay}">${motivoDisplay}</span></td>
        </tr>`;
    }).join('');

    if (window.lucide) lucide.createIcons();
};

/**
 * Renderiza a tabela "Pagamentos por Banco" filtrando os lançamentos e transferências
 * pelo banco, tipo e período selecionados.
 * - Utiliza o valor pago (valor_pago) quando a conta está liquidada/paga.
 * - Inclui as transferências entre contas: saída negativa no banco de origem e entrada positiva no destino.
 */
window.renderPagamentosPorBanco = async function() {
    const tbody   = document.getElementById('pgbanco-tbody');
    const footer  = document.getElementById('pgbanco-footer');
    if (!tbody) return;

    const bancoId   = document.getElementById('pgbanco-filter-banco')?.value   || '';
    const tipoFil   = document.getElementById('pgbanco-filter-tipo')?.value    || '';
    const statusFil = document.getElementById('pgbanco-filter-status')?.value  || '';
    const periodo   = document.getElementById('pgbanco-filter-periodo')?.value || 'current_month';
    const dataIni   = document.getElementById('pgbanco-data-ini')?.value       || '';
    const dataFim   = document.getElementById('pgbanco-data-fim')?.value       || '';

    // Validação estrita do período personalizado
    if (periodo === 'custom') {
        if (!dataIni && !dataFim) {
            tbody.innerHTML = `<tr><td colspan="8" class="table-empty" style="padding: 1.5rem; color: #d97706;"><i data-lucide="calendar" style="width: 18px; height: 18px; vertical-align: middle; margin-right: 6px;"></i> Por favor, informe o intervalo de datas do período personalizado e clique em <b>Gerar</b>.</td></tr>`;
            if (footer) footer.innerHTML = '';
            if (window.lucide) lucide.createIcons();
            showToast('Informe o período personalizado antes de clicar em Gerar.', 'warning');
            return;
        }
        if (dataIni && dataFim && dataIni > dataFim) {
            showToast('A data inicial não pode ser posterior à data final.', 'warning');
            tbody.innerHTML = `<tr><td colspan="8" class="table-empty" style="padding: 1.5rem; color: #dc2626;">A data inicial não pode ser posterior à data final.</td></tr>`;
            if (footer) footer.innerHTML = '';
            return;
        }
    }

    tbody.innerHTML = `<tr><td colspan="8" class="table-empty" style="padding: 1.5rem; color: #059669;"><i data-lucide="loader-2" class="spin-animation" style="width: 18px; height: 18px; vertical-align: middle; margin-right: 6px;"></i> Carregando movimentações do banco...</td></tr>`;
    if (window.lucide) lucide.createIcons();

    const today = new Date();
    const todayStr = getLocalDateStr(today);

    function inPeriod(dateStr) {
        if (!dateStr) return false;
        const dStr = dateStr.slice(0, 10);

        if (periodo === 'today') {
            return dStr === todayStr;
        }
        if (periodo === 'yesterday') {
            const yest = new Date();
            yest.setDate(yest.getDate() - 1);
            return dStr === getLocalDateStr(yest);
        }
        if (periodo === 'current_month') {
            return dStr.substring(0, 7) === todayStr.substring(0, 7);
        }
        if (periodo === 'last_month') {
            const lm = new Date();
            lm.setMonth(lm.getMonth() - 1);
            return dStr.substring(0, 7) === getLocalDateStr(lm).substring(0, 7);
        }
        if (periodo === 'custom') {
            if (dataIni && dStr < dataIni) return false;
            if (dataFim && dStr > dataFim) return false;
            return true;
        }
        return true;
    }

    // Calcula intervalo de datas para buscar no Supabase e garantir que dados antigos ou pagos sejam obtidos
    let queryMinDate = null, queryMaxDate = null;
    if (periodo === 'today') {
        queryMinDate = todayStr;
        queryMaxDate = todayStr;
    } else if (periodo === 'yesterday') {
        const yest = new Date();
        yest.setDate(yest.getDate() - 1);
        queryMinDate = getLocalDateStr(yest);
        queryMaxDate = queryMinDate;
    } else if (periodo === 'current_month') {
        const dIni = new Date(today.getFullYear(), today.getMonth(), 1);
        const dFim = new Date(today.getFullYear(), today.getMonth() + 1, 0);
        queryMinDate = getLocalDateStr(dIni);
        queryMaxDate = getLocalDateStr(dFim);
    } else if (periodo === 'last_month') {
        const dIni = new Date(today.getFullYear(), today.getMonth() - 1, 1);
        const dFim = new Date(today.getFullYear(), today.getMonth(), 0);
        queryMinDate = getLocalDateStr(dIni);
        queryMaxDate = getLocalDateStr(dFim);
    } else if (periodo === 'custom') {
        queryMinDate = dataIni || null;
        queryMaxDate = dataFim || null;
    }

    let lancamentosData = state.lancamentos || [];
    let transferenciasData = state.transferencias || [];

    // Busca paginada completa no Supabase para garantir que nenhum lançamento ou transferência seja truncado
    try {
        if (supabaseClient) {
            const [allTransf, allLanc] = await Promise.all([
                fetchAllFinTransferenciasPaginated(),
                fetchAllFinLancamentosPaginated()
            ]);

            if (allTransf !== null) {
                state.transferencias = allTransf;
                transferenciasData = allTransf;
            }
            if (allLanc !== null) {
                state.lancamentos = allLanc;
                lancamentosData = allLanc;
            }
            if (allLanc !== null && allTransf !== null) {
                await syncBankBalancesFromHistory(true);
            }
        }
    } catch (fetchErr) {
        console.warn('[renderPagamentosPorBanco] Aviso ao buscar dados no Supabase:', fetchErr);
    }

    // 1. Processa os Lançamentos Financeiros (Pagar / Receber)
    let filteredLancamentos = (lancamentosData || []).filter(l => {
        if (tipoFil === 'TRANSFERENCIA') return false; // Usuário escolheu apenas transferências
        if (bancoId && l.conta_bancaria_id !== bancoId) return false;
        if (tipoFil && l.tipo !== tipoFil) return false;
        if (statusFil) {
            if (statusFil === 'PAGO' && l.status !== 'PAGO') return false;
            if (statusFil === 'ABERTO' && l.status === 'PAGO') return false;
        }
        const dateRef = l.data_pagamento || l.data_vencimento || l.previsao_pagamento;
        return inPeriod(dateRef);
    }).map(l => {
        const conta = (state.contas || []).find(c => c.id === l.conta_bancaria_id);
        const bancoNome = conta ? conta.nome : '—';
        const vencStr = l.data_vencimento || l.previsao_pagamento || '';
        const pgtoStr = l.data_pagamento || '';
        
        // Requisito 2: Usar o valor registrado como pago (valor_pago)
        const isPago = l.status === 'PAGO' || (parseFloat(l.valor_pago) > 0);
        const valorFinal = isPago && parseFloat(l.valor_pago) > 0 ? parseFloat(l.valor_pago) : (parseFloat(l.valor_total) || 0);
        const valorJuros = parseFloat(l.valor_juros) || 0;
        const isAvulso = l.origem_modulo === 'AVULSO' || l.origem_modulo === 'ENTRADA_SAIDA_AVULSA';

        return {
            id: l.id,
            isTransferencia: false,
            isAvulso: isAvulso,
            origemModulo: l.origem_modulo,
            categoriaId: l.categoria_id,
            bancoNome: bancoNome,
            contaId: l.conta_bancaria_id,
            vencStr: vencStr,
            pgtoStr: pgtoStr,
            entidade: l.entidade_nome || '—',
            descricao: l.descricao || '—',
            tipo: l.tipo,
            valor: valorFinal,
            valorJuros: valorJuros,
            status: l.status,
            sortDate: new Date(pgtoStr || vencStr || 0).getTime()
        };
    });

    // 2. Processa as Transferências entre Bancos (Saída no banco de origem e Entrada no destino)
    let transferRows = [];
    if (!statusFil || statusFil === 'PAGO') {
        // Transferências são liquidadas/pagas por natureza
        (transferenciasData || []).filter(t => inPeriod(t.data_transferencia)).forEach(t => {
            const valNum = Math.abs(parseFloat(t.valor) || 0);
            const dataStr = t.data_transferencia || '';
            const desc = t.descricao ? `Transf.: ${t.descricao}` : 'Transferência entre contas';

            // Perna 1: Saída da Conta Origem (Negativa no banco de origem)
            if (!bancoId || t.conta_origem_id === bancoId) {
                if (!tipoFil || tipoFil === 'PAGAR' || tipoFil === 'TRANSFERENCIA') {
                    transferRows.push({
                        isTransferencia: true,
                        transfId: t.id,
                        bancoNome: t.conta_origem_nome || 'Conta Origem',
                        contaId: t.conta_origem_id,
                        vencStr: dataStr,
                        pgtoStr: dataStr,
                        entidade: `Para: ${t.conta_destino_nome || 'Conta Destino'}`,
                        descricao: desc,
                        tipo: 'TRANSF. SAÍDA',
                        valor: -valNum,
                        status: 'PAGO',
                        sortDate: new Date(dataStr + 'T00:00:00').getTime()
                    });
                }
            }

            // Perna 2: Entrada na Conta Destino (Positiva no banco de destino)
            if (!bancoId || t.conta_destino_id === bancoId) {
                if (!tipoFil || tipoFil === 'RECEBER' || tipoFil === 'TRANSFERENCIA') {
                    transferRows.push({
                        isTransferencia: true,
                        transfId: t.id,
                        bancoNome: t.conta_destino_nome || 'Conta Destino',
                        contaId: t.conta_destino_id,
                        vencStr: dataStr,
                        pgtoStr: dataStr,
                        entidade: `De: ${t.conta_origem_nome || 'Conta Origem'}`,
                        descricao: desc,
                        tipo: 'TRANSF. ENTRADA',
                        valor: valNum,
                        status: 'PAGO',
                        sortDate: new Date(dataStr + 'T00:00:00').getTime()
                    });
                }
            }
        });
    }

    // 3. Combina e ordena os registros
    let allRows = [...filteredLancamentos, ...transferRows].sort((a, b) => b.sortDate - a.sortDate);

    // Guarda os dados gerados na memória para uso na exportação exata
    window._pgBancoCurrentGeneratedItems = allRows;

    // 4. Calcular saldo anterior + movimentações do período para os cards dinâmicos por banco
    const bancoPeriodTotals = {};
    (state.contas || []).forEach(c => {
        bancoPeriodTotals[c.id] = {
            saldoAnterior: parseFloat(c.saldo_inicial) || 0,
            entradas: 0,
            saidas: 0,
            resultadoPeriodo: 0,
            saldo: 0,
            count: 0
        };
    });

    (lancamentosData || []).forEach(l => {
        if (!l.conta_bancaria_id || !bancoPeriodTotals[l.conta_bancaria_id]) return;
        const dateRef = (l.data_pagamento || l.data_vencimento || l.previsao_pagamento || '').slice(0, 10);
        const vp = parseFloat(l.valor_pago) || 0;
        const isLiquidado = l.status === 'PAGO' || (l.status === 'PARCIAL' && vp > 0);
        const val = vp > 0 ? vp : (parseFloat(l.valor_total) || 0);

        // Acumula no Saldo Anterior apenas movimentações liquidadas anteriores ao início do período filtrado
        if (queryMinDate && dateRef && dateRef < queryMinDate) {
            if (!isLiquidado) return;
            if (l.tipo === 'RECEBER') bancoPeriodTotals[l.conta_bancaria_id].saldoAnterior += val;
            else if (l.tipo === 'PAGAR') bancoPeriodTotals[l.conta_bancaria_id].saldoAnterior -= val;
            return;
        }

        if (!inPeriod(dateRef)) return;
        if (tipoFil === 'TRANSFERENCIA') return;
        if (tipoFil && l.tipo !== tipoFil) return;
        if (statusFil) {
            if (statusFil === 'PAGO' && !isLiquidado) return;
            if (statusFil === 'ABERTO' && l.status === 'PAGO') return;
        }

        if (l.tipo === 'RECEBER') {
            bancoPeriodTotals[l.conta_bancaria_id].entradas += val;
            bancoPeriodTotals[l.conta_bancaria_id].count++;
        } else if (l.tipo === 'PAGAR') {
            bancoPeriodTotals[l.conta_bancaria_id].saidas += val;
            bancoPeriodTotals[l.conta_bancaria_id].count++;
        }
    });

    (transferenciasData || []).forEach(t => {
        const valNum = Math.abs(parseFloat(t.valor) || 0);
        const dStr = (t.data_transferencia || '').slice(0, 10);

        if (queryMinDate && dStr && dStr < queryMinDate) {
            if (t.conta_origem_id && bancoPeriodTotals[t.conta_origem_id]) {
                bancoPeriodTotals[t.conta_origem_id].saldoAnterior -= valNum;
            }
            if (t.conta_destino_id && bancoPeriodTotals[t.conta_destino_id]) {
                bancoPeriodTotals[t.conta_destino_id].saldoAnterior += valNum;
            }
            return;
        }

        if (!inPeriod(dStr)) return;
        if (statusFil && statusFil !== 'PAGO') return;

        if (t.conta_origem_id && bancoPeriodTotals[t.conta_origem_id]) {
            if (!tipoFil || tipoFil === 'PAGAR' || tipoFil === 'TRANSFERENCIA') {
                bancoPeriodTotals[t.conta_origem_id].saidas += valNum;
                bancoPeriodTotals[t.conta_origem_id].count++;
            }
        }
        if (t.conta_destino_id && bancoPeriodTotals[t.conta_destino_id]) {
            if (!tipoFil || tipoFil === 'RECEBER' || tipoFil === 'TRANSFERENCIA') {
                bancoPeriodTotals[t.conta_destino_id].entradas += valNum;
                bancoPeriodTotals[t.conta_destino_id].count++;
            }
        }
    });

    Object.keys(bancoPeriodTotals).forEach(cId => {
        const b = bancoPeriodTotals[cId];
        b.resultadoPeriodo = b.entradas - b.saidas;
        b.saldo = b.saldoAnterior + b.resultadoPeriodo;
    });

    // Atualiza os cards de banco dinamicamente com os valores do período filtrado
    _renderBancoSaldoCards(bancoPeriodTotals, bancoId);

    if (!allRows.length) {
        window._pgBancoLastContext = { bancoPeriodTotals, bancoId, totalPagar: 0, totalReceber: 0 };
        tbody.innerHTML = `<tr><td colspan="9" class="table-empty">Nenhum lançamento ou transferência encontrado para o período/filtro selecionado.</td></tr>`;
        if (footer) footer.innerHTML = '';
        return;
    }

    const STATUS_MAP = { ABERTO: 'Aberto', PAGO: 'Pago', PARCIAL: 'Parcial', CANCELADO: 'Cancelado', ATRASADO: 'Atrasado' };
    const STATUS_COLOR = { ABERTO: '#d97706', PAGO: '#059669', PARCIAL: '#2563eb', CANCELADO: '#64748b', ATRASADO: '#dc2626' };
    const STATUS_BG    = { ABERTO: '#fef3c7', PAGO: '#d1fae5', PARCIAL: '#dbeafe', CANCELADO: '#f1f5f9', ATRASADO: '#fee2e2' };

    let totalPagar = 0, totalReceber = 0;

    tbody.innerHTML = allRows.map(row => {
        let valorDisplay = '';
        let tipoColor = '#0f172a';
        let valorColor = '#0f172a';

        if (row.isTransferencia) {
            if (row.valor < 0) {
                totalPagar += Math.abs(row.valor);
                tipoColor = '#dc2626';
                valorColor = '#dc2626';
                valorDisplay = `- ${formatCurrency(Math.abs(row.valor))}`;
            } else {
                totalReceber += row.valor;
                tipoColor = '#059669';
                valorColor = '#059669';
                valorDisplay = `+ ${formatCurrency(row.valor)}`;
            }
        } else {
            if (row.tipo === 'PAGAR') {
                totalPagar += row.valor;
                tipoColor = '#dc2626';
                valorColor = '#dc2626';
                valorDisplay = formatCurrency(row.valor);
            } else {
                totalReceber += row.valor;
                tipoColor = '#059669';
                valorColor = '#059669';
                valorDisplay = formatCurrency(row.valor);
            }
        }

        const statusColor = STATUS_COLOR[row.status] || '#059669';
        const statusBg    = STATUS_BG[row.status] || '#d1fae5';

        // Identificação Visual Clara para Lançamentos da Seção Avulsa
        let descHtml = '';
        if (row.isAvulso) {
            descHtml = `<div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                <span class="badge-avulso" style="display:inline-flex; align-items:center; gap:4px; font-size:0.68rem; font-weight:700; padding:2px 7px; border-radius:12px; background:rgba(2, 132, 199, 0.12); color:#0284c7; border:1px solid rgba(2, 132, 199, 0.25);"><i data-lucide="receipt" style="width:11px; height:11px;"></i> Avulso / Caixa</span>
                <span style="font-weight:600; color:#0f172a;">${row.descricao}</span>
            </div>`;
        } else {
            descHtml = `<span>${row.descricao}</span>`;
        }

        // Coluna de Ações: Habilitada para Lançamentos Avulsos (Editar/Excluir) e Transferências entre Contas (Estornar)
        let acoesHtml = '';
        if (row.isAvulso && row.id) {
            acoesHtml = `
                <div style="display:inline-flex; align-items:center; justify-content:center; gap:6px;">
                    <button type="button" class="btn-action-avulso-edit" onclick="event.stopPropagation(); openEditAvulsoModal('${row.id}')"
                        title="Editar Lançamento Avulso (Atalho: F3)"
                        style="width:28px; height:28px; padding:0; background:#e0f2fe; color:#0369a1; border:1px solid #bae6fd; border-radius:6px; cursor:pointer; display:inline-flex; align-items:center; justify-content:center; transition:all 0.15s; box-shadow:0 1px 2px rgba(0,0,0,0.03);"
                        onmouseover="this.style.background='#bae6fd'; this.style.transform='scale(1.06)'" onmouseout="this.style.background='#e0f2fe'; this.style.transform='scale(1)'">
                        <i data-lucide="edit-2" style="width:13px; height:13px;"></i>
                    </button>
                    <button type="button" class="btn-action-avulso-del" onclick="event.stopPropagation(); deleteLancamentoAvulso('${row.id}')"
                        title="Excluir Lançamento Avulso (Atalho: F4)"
                        style="width:28px; height:28px; padding:0; background:#fee2e2; color:#b91c1c; border:1px solid #fecaca; border-radius:6px; cursor:pointer; display:inline-flex; align-items:center; justify-content:center; transition:all 0.15s; box-shadow:0 1px 2px rgba(0,0,0,0.03);"
                        onmouseover="this.style.background='#fecaca'; this.style.transform='scale(1.06)'" onmouseout="this.style.background='#fee2e2'; this.style.transform='scale(1)'">
                        <i data-lucide="trash-2" style="width:13px; height:13px;"></i>
                    </button>
                </div>
            `;
        } else if (row.isTransferencia && row.transfId) {
            acoesHtml = `
                <div style="display:inline-flex; align-items:center; justify-content:center;">
                    <button type="button" class="btn-action-transf-undo" onclick="event.stopPropagation(); deleteTransferencia('${row.transfId}')"
                        title="Estornar Transferência entre Contas"
                        style="width:28px; height:28px; padding:0; background:#fee2e2; color:#dc2626; border:1px solid #fca5a5; border-radius:6px; cursor:pointer; display:inline-flex; align-items:center; justify-content:center; transition:all 0.15s; box-shadow:0 1px 2px rgba(0,0,0,0.03);"
                        onmouseover="this.style.background='#fecaca'; this.style.transform='scale(1.06)'" onmouseout="this.style.background='#fee2e2'; this.style.transform='scale(1)'">
                        <i data-lucide="undo-2" style="width:13px; height:13px;"></i>
                    </button>
                </div>
            `;
        } else {
            acoesHtml = `<span style="color:#cbd5e1; font-size:0.75rem;">—</span>`;
        }

        const safeDesc = (row.descricao || '').replace(/"/g, '&quot;');

        return `<tr class="pgbanco-row" data-id="${row.id || ''}" data-is-avulso="${row.isAvulso ? 'true' : 'false'}" data-desc="${safeDesc}" onclick="selectPgBancoRow(this)" style="cursor: pointer; transition: background 0.15s ease;">
            <td style="font-size:0.78rem; font-weight:700; color: #0f172a;">${row.bancoNome}</td>
            <td style="font-size:0.78rem; color: #334155;">${row.vencStr ? formatDate(row.vencStr) : '—'}</td>
            <td style="font-size:0.78rem; font-weight:600; color: #059669;">${row.pgtoStr ? formatDate(row.pgtoStr) : '—'}</td>
            <td style="font-size:0.78rem; color: #334155; font-weight: 500;">${row.entidade}</td>
            <td style="font-size:0.78rem; color: #334155; max-width:260px; overflow:hidden; text-overflow:ellipsis;" title="${row.descricao}">${descHtml}</td>
            <td><span style="font-size:0.68rem; font-weight:800; color:${tipoColor}; text-transform:uppercase;">${row.tipo}</span></td>
            <td style="text-align:right; font-weight:800; font-size:0.82rem; color: ${valorColor};">
                <div>${valorDisplay}</div>
                ${row.valorJuros > 0 ? `<div style="font-size:0.68rem; font-weight:800; color:#dc2626; margin-top:1px;" title="Acréscimo de Juros">+${formatCurrency(row.valorJuros)} juros</div>` : ''}
            </td>
            <td><span style="font-size:0.68rem; font-weight:700; color:${statusColor}; background:${statusBg}; padding:2px 8px; border-radius:6px;">${STATUS_MAP[row.status] || row.status}</span></td>
            <td style="text-align:center;">${acoesHtml}</td>
        </tr>`;
    }).join('');

    window._pgBancoLastContext = { bancoPeriodTotals, bancoId, totalPagar, totalReceber };
    _renderPgBancoSummaryFooter(totalPagar, totalReceber, bancoPeriodTotals, bancoId);

    if (window.lucide) lucide.createIcons();
};

function _calcPgBancoSaldoAnteriorTotal(bancoPeriodTotals, bancoId) {
    if (!bancoPeriodTotals) return 0;
    if (bancoId && bancoPeriodTotals[bancoId]) {
        return bancoPeriodTotals[bancoId].saldoAnterior || 0;
    }
    return Object.values(bancoPeriodTotals).reduce((acc, b) => acc + (b.saldoAnterior || 0), 0);
}

function _renderPgBancoSummaryFooter(totalPagar, totalReceber, bancoPeriodTotals, bancoId) {
    const footer = document.getElementById('pgbanco-footer');
    if (!footer) return;

    const modo = document.getElementById('pgbanco-filter-modo')?.value || 'acumulativo';
    const saldoPeriodo = totalReceber - totalPagar;

    if (modo === 'acumulativo') {
        const saldoAnteriorTotal = _calcPgBancoSaldoAnteriorTotal(bancoPeriodTotals, bancoId);
        const saldoAcumulado = saldoAnteriorTotal + saldoPeriodo;
        footer.innerHTML = `
            <span>Saldo Anterior: <span style="color:${saldoAnteriorTotal >= 0 ? '#334155' : '#dc2626'}; font-weight:800;">${formatCurrency(saldoAnteriorTotal)}</span></span>
            <span>Saídas / A Pagar: <span style="color:#dc2626; font-weight:800;">${formatCurrency(totalPagar)}</span></span>
            <span>Entradas / A Receber: <span style="color:#059669; font-weight:800;">${formatCurrency(totalReceber)}</span></span>
            <span>Saldo Acumulado: <span style="color:${saldoAcumulado >= 0 ? '#059669' : '#dc2626'}; font-weight:900;">${formatCurrency(saldoAcumulado)}</span></span>
        `;
    } else {
        footer.innerHTML = `
            <span>Saídas / A Pagar: <span style="color:#dc2626; font-weight:800;">${formatCurrency(totalPagar)}</span></span>
            <span>Entradas / A Receber: <span style="color:#059669; font-weight:800;">${formatCurrency(totalReceber)}</span></span>
            <span>Saldo Período: <span style="color:${saldoPeriodo >= 0 ? '#059669' : '#dc2626'}; font-weight:900;">${formatCurrency(saldoPeriodo)}</span></span>
        `;
    }
}

window.handlePgbancoModoChange = function() {
    const ctx = window._pgBancoLastContext;
    if (!ctx) return;

    if (ctx.bancoPeriodTotals) {
        _renderBancoSaldoCards(ctx.bancoPeriodTotals, ctx.bancoId);
    }
    if (window._pgBancoCurrentGeneratedItems && window._pgBancoCurrentGeneratedItems.length > 0) {
        _renderPgBancoSummaryFooter(ctx.totalPagar, ctx.totalReceber, ctx.bancoPeriodTotals, ctx.bancoId);
    }
};

/**
 * Seleciona e destaca uma linha na tabela de Pagamentos por Banco para facilitar a conferência/conciliação.
 */
window.selectPgBancoRow = function(rowEl) {
    if (!rowEl) return;
    const tbody = document.getElementById('pgbanco-tbody');
    if (!tbody) return;

    tbody.querySelectorAll('.pgbanco-row').forEach(r => {
        r.classList.remove('pgbanco-row-selected');
        r.style.backgroundColor = '';
        r.style.outline = '';
    });

    rowEl.classList.add('pgbanco-row-selected');
    rowEl.style.backgroundColor = '#ecfdf5'; // Verde suave elegante
    rowEl.style.outline = '2px solid #10b981'; // Borda verde destacada

    // Se for avulso, exibe barra flutuante de atalhos rápidos F3/F4
    const isAvulso = rowEl.dataset.isAvulso === 'true';
    const shortcutBar = document.getElementById('pgbanco-shortcut-bar');
    const descEl = document.getElementById('pgbanco-selected-desc');

    if (shortcutBar) {
        if (isAvulso) {
            shortcutBar.style.display = 'flex';
            if (descEl) descEl.innerText = rowEl.dataset.desc || 'Lançamento Avulso';
        } else {
            shortcutBar.style.display = 'none';
        }
    }

    // Mantém a linha visível no scroll se necessário
    rowEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
};

window.triggerSelectedAvulsoEdit = function() {
    const selectedRow = document.querySelector('.pgbanco-row.pgbanco-row-selected');
    if (selectedRow && selectedRow.dataset.isAvulso === 'true' && selectedRow.dataset.id) {
        openEditAvulsoModal(selectedRow.dataset.id);
    } else {
        showToast('Selecione uma linha de lançamento avulso para editar (F3).', 'info');
    }
};

window.triggerSelectedAvulsoDelete = function() {
    const selectedRow = document.querySelector('.pgbanco-row.pgbanco-row-selected');
    if (selectedRow && selectedRow.dataset.isAvulso === 'true' && selectedRow.dataset.id) {
        deleteLancamentoAvulso(selectedRow.dataset.id);
    } else {
        showToast('Selecione uma linha de lançamento avulso para excluir (F4).', 'info');
    }
};

// Atalhos Globais: F3 para Editar Avulso, F4 para Excluir Avulso, e Setas para navegação
document.addEventListener('keydown', function(e) {
    // Atalhos F3 e F4 quando uma linha avulsa estiver selecionada na tabela
    if (e.key === 'F3' || e.key === 'F4') {
        if (document.querySelector('.modal-overlay.active')) return;
        const selectedRow = document.querySelector('.pgbanco-row.pgbanco-row-selected');
        if (selectedRow && selectedRow.dataset.isAvulso === 'true' && selectedRow.dataset.id) {
            e.preventDefault();
            if (e.key === 'F3') {
                openEditAvulsoModal(selectedRow.dataset.id);
            } else if (e.key === 'F4') {
                deleteLancamentoAvulso(selectedRow.dataset.id);
            }
            return;
        }
    }

    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;

    // Se o usuário estiver digitando em um input/select/textarea, não intercepta as setas
    const activeEl = document.activeElement;
    if (activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'SELECT' || activeEl.tagName === 'TEXTAREA' || activeEl.isContentEditable)) {
        return;
    }

    const tbody = document.getElementById('pgbanco-tbody');
    if (!tbody) return;

    const rows = Array.from(tbody.querySelectorAll('.pgbanco-row'));
    if (!rows.length) return;

    const selectedIdx = rows.findIndex(r => r.classList.contains('pgbanco-row-selected'));

    if (selectedIdx === -1) {
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            selectPgBancoRow(rows[0]);
        }
    } else {
        if (e.key === 'ArrowDown') {
            if (selectedIdx < rows.length - 1) {
                e.preventDefault();
                selectPgBancoRow(rows[selectedIdx + 1]);
            }
        } else if (e.key === 'ArrowUp') {
            if (selectedIdx > 0) {
                e.preventDefault();
                selectPgBancoRow(rows[selectedIdx - 1]);
            }
        }
    }
});

// Funções do Modal de Edição de Lançamento Avulso (F3)
window.openEditAvulsoModal = function(id) {
    const l = (state.lancamentos || []).find(item => item.id === id);
    if (!l) {
        showToast('Lançamento não encontrado.', 'error');
        return;
    }

    document.getElementById('edit-avulso-id').value = l.id;
    document.getElementById('edit-avulso-tipo').value = l.tipo || 'PAGAR';

    // Popula contas bancárias
    const contaSel = document.getElementById('edit-avulso-conta');
    if (contaSel) {
        const contas = state.contas || [];
        contaSel.innerHTML = contas.map(c => `<option value="${c.id}">${c.nome} (${c.banco || ''} | Saldo: ${formatCurrency(c.saldo_atual)})</option>`).join('');
        if (l.conta_bancaria_id) contaSel.value = l.conta_bancaria_id;
    }

    // Categoria / Plano de Contas
    const cat = (state.categorias || []).find(c => c.id === l.categoria_id);
    const catHidden = document.getElementById('edit-avulso-categoria');
    const catSearch = document.getElementById('edit-avulso-categoria-search');
    if (catHidden) catHidden.value = l.categoria_id || '';
    if (catSearch) catSearch.value = cat ? `${cat.codigo ? cat.codigo + ' - ' : ''}${cat.nome}` : '';

    // Valor, Data, Descrição
    const valorVal = parseFloat(l.valor_pago) || parseFloat(l.valor_total) || 0;
    document.getElementById('edit-avulso-valor').value = valorVal.toFixed(2);
    document.getElementById('edit-avulso-data').value = l.data_pagamento || l.data_vencimento || new Date().toISOString().slice(0, 10);
    document.getElementById('edit-avulso-descricao').value = l.descricao || '';

    const modal = document.getElementById('editAvulsoModal');
    if (modal) modal.classList.add('active');
    if (window.lucide) lucide.createIcons();
};

window.handleEditAvulsoCategoriaSearch = function(el) {
    const query = el.value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    const wrapper = el.closest('.autocomplete-wrapper');
    if (!wrapper) return;
    const resultsDiv = wrapper.querySelector('.autocomplete-results');
    if (!resultsDiv) return;

    if (!query) {
        resultsDiv.style.display = 'none';
        return;
    }

    const tipo = document.getElementById('edit-avulso-tipo')?.value || 'PAGAR';
    const cats = (state.categorias || []).filter(c => {
        const matchTipo = (tipo === 'PAGAR' ? c.tipo === 'DESPESA' : c.tipo === 'RECEITA');
        const str = `${c.codigo || ''} ${c.nome || ''}`.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
        return matchTipo && str.includes(query);
    });

    if (cats.length === 0) {
        resultsDiv.innerHTML = '<div style="padding:0.6rem 0.8rem; font-size:0.78rem; color:#94a3b8;">Nenhuma conta encontrada</div>';
        resultsDiv.style.display = 'block';
        return;
    }

    resultsDiv.innerHTML = cats.map(c => `
        <div onclick="selectEditAvulsoCategoria('${c.id}', '${(c.codigo ? c.codigo + ' - ' : '') + c.nome.replace(/'/g, "\\'")}')"
            style="padding:0.55rem 0.8rem; font-size:0.78rem; cursor:pointer; border-bottom:1px solid #f1f5f9; display:flex; justify-content:space-between;"
            onmouseover="this.style.background='#f8fafc'" onmouseout="this.style.background='transparent'">
            <span style="font-weight:700; color:#0f172a;">${c.codigo ? c.codigo + ' - ' : ''}${c.nome}</span>
        </div>
    `).join('');
    resultsDiv.style.display = 'block';
};

window.selectEditAvulsoCategoria = function(id, name) {
    const hidden = document.getElementById('edit-avulso-categoria');
    const search = document.getElementById('edit-avulso-categoria-search');
    if (hidden) hidden.value = id;
    if (search) search.value = name;
    const results = search?.closest('.autocomplete-wrapper')?.querySelector('.autocomplete-results');
    if (results) results.style.display = 'none';
};

window._updateEditAvulsoCategorias = function() {
    const hidden = document.getElementById('edit-avulso-categoria');
    const search = document.getElementById('edit-avulso-categoria-search');
    if (hidden) hidden.value = '';
    if (search) search.value = '';
};

window.handleSaveEditAvulso = async function(e) {
    e.preventDefault();
    const id = document.getElementById('edit-avulso-id')?.value;
    const tipo = document.getElementById('edit-avulso-tipo')?.value;
    const contaId = document.getElementById('edit-avulso-conta')?.value;
    const catId = document.getElementById('edit-avulso-categoria')?.value;
    const valor = parseFloat(document.getElementById('edit-avulso-valor')?.value) || 0;
    const data = document.getElementById('edit-avulso-data')?.value;
    const descricao = (document.getElementById('edit-avulso-descricao')?.value || '').trim();

    if (!id) return;
    if (!contaId) { showToast('Selecione a conta bancária.', 'error'); return; }
    if (!catId) { showToast('Selecione o plano de contas/categoria.', 'error'); return; }
    if (valor <= 0) { showToast('Informe um valor válido maior que zero.', 'error'); return; }
    if (!data) { showToast('Informe a data do lançamento.', 'error'); return; }
    if (!descricao) { showToast('Informe a descrição.', 'error'); return; }

    const oldL = (state.lancamentos || []).find(item => item.id === id);
    if (!oldL) { showToast('Lançamento original não encontrado.', 'error'); return; }

    const novaConta = (state.contas || []).find(c => c.id === contaId);
    const velhaConta = (state.contas || []).find(c => c.id === oldL.conta_bancaria_id);
    if (!novaConta) { showToast('Conta bancária não encontrada.', 'error'); return; }

    try {
        const loggedUser = window.currentUser?.user_metadata?.nome_completo || window.currentUser?.email || localStorage.getItem('user_email') || 'Operador';

        // 1. Reverter impacto antigo e aplicar novo nas contas
        const oldFator = oldL.tipo === 'PAGAR' ? -1 : 1;
        const oldValor = parseFloat(oldL.valor_pago) || parseFloat(oldL.valor_total) || 0;
        
        if (novaConta.id === velhaConta?.id) {
            const novoFator = tipo === 'PAGAR' ? -1 : 1;
            const saldoBase = (parseFloat(novaConta.saldo_atual) || 0) - (oldValor * oldFator);
            const saldoFinal = saldoBase + (valor * novoFator);

            const { error: errC } = await supabaseClient
                .from('fin_contas_bancarias')
                .update({ saldo_atual: saldoFinal })
                .eq('id', novaConta.id);
            if (errC) throw errC;
            novaConta.saldo_atual = saldoFinal;
        } else {
            if (velhaConta) {
                const saldoVelhaFinal = (parseFloat(velhaConta.saldo_atual) || 0) - (oldValor * oldFator);
                await supabaseClient.from('fin_contas_bancarias').update({ saldo_atual: saldoVelhaFinal }).eq('id', velhaConta.id);
                velhaConta.saldo_atual = saldoVelhaFinal;
            }
            const novoFator = tipo === 'PAGAR' ? -1 : 1;
            const saldoNovaFinal = (parseFloat(novaConta.saldo_atual) || 0) + (valor * novoFator);
            await supabaseClient.from('fin_contas_bancarias').update({ saldo_atual: saldoNovaFinal }).eq('id', novaConta.id);
            novaConta.saldo_atual = saldoNovaFinal;
        }

        // 2. Atualiza fin_lancamentos
        const logEdit = `[EDIÇÃO AVULSO (${formatDate(data)}) por ${loggedUser}]: Alterado de R$ ${oldValor.toFixed(2)} para R$ ${valor.toFixed(2)}`;
        const updatePayload = {
            tipo: tipo,
            descricao: descricao,
            entidade_nome: novaConta.nome,
            valor_total: valor,
            valor_pago: valor,
            data_vencimento: data,
            data_competencia: data,
            data_pagamento: data,
            data_emissao: data,
            categoria_id: catId,
            conta_bancaria_id: contaId,
            status: 'PAGO',
            observacoes: oldL.observacoes ? `${oldL.observacoes}\n${logEdit}` : logEdit
        };

        const { error: errL } = await supabaseClient
            .from('fin_lancamentos')
            .update(updatePayload)
            .eq('id', id);
        if (errL) throw errL;

        // 3. Atualiza state local
        Object.assign(oldL, updatePayload);

        if (typeof registrarLog === 'function') {
            registrarLog('financeiro', 'ALTERAÇÃO', `DETALHE: Editou lançamento avulso (${tipo}): ${descricao} - Novo Valor: R$ ${valor} na conta ${novaConta.nome}`);
        }

        closeModal('editAvulsoModal');
        _renderBancoSaldoCards();
        await renderPagamentosPorBanco();
        if (typeof renderFluxo === 'function') renderFluxo();
        showToast('Lançamento avulso atualizado com sucesso!', 'success');

    } catch (err) {
        console.error('[handleSaveEditAvulso] Erro:', err);
        showToast('Erro ao atualizar lançamento avulso: ' + (err.message || err), 'error');
    }
};

window.deleteLancamentoAvulso = async function(id) {
    const l = (state.lancamentos || []).find(item => item.id === id);
    if (!l) {
        showToast('Lançamento não encontrado.', 'error');
        return;
    }

    const conta = (state.contas || []).find(c => c.id === l.conta_bancaria_id);
    const valor = parseFloat(l.valor_pago) || parseFloat(l.valor_total) || 0;
    const fator = l.tipo === 'PAGAR' ? -1 : 1;
    const contaNome = conta ? conta.nome : 'Conta Bancária';

    const confirmar = confirm(`Deseja realmente EXCLUIR este lançamento avulso?\n\n• Descrição: ${l.descricao}\n• Valor: ${formatCurrency(valor)}\n• Tipo: ${l.tipo === 'PAGAR' ? 'Saída/Tarifa' : 'Entrada/Rendimento'}\n• Conta: ${contaNome}\n\nO valor de ${formatCurrency(valor)} será estornado automaticamente no saldo bancário.`);
    if (!confirmar) return;

    try {
        // 1. Estornar saldo da conta bancária
        if (conta) {
            const novoSaldo = (parseFloat(conta.saldo_atual) || 0) - (valor * fator);
            const { error: errConta } = await supabaseClient
                .from('fin_contas_bancarias')
                .update({ saldo_atual: novoSaldo })
                .eq('id', conta.id);
            if (errConta) throw errConta;
            conta.saldo_atual = novoSaldo;
        }

        // 2. Excluir de fin_lancamentos
        const { error: errDel } = await supabaseClient
            .from('fin_lancamentos')
            .delete()
            .eq('id', id);
        if (errDel) throw errDel;

        // 3. Atualizar state local
        state.lancamentos = (state.lancamentos || []).filter(item => item.id !== id);

        if (typeof registrarLog === 'function') {
            registrarLog('financeiro', 'EXCLUSÃO', `DETALHE: Excluiu lançamento avulso (${l.tipo}): ${l.descricao} - Valor Estornado: R$ ${valor} na conta ${contaNome}`);
        }

        _renderBancoSaldoCards();
        await renderPagamentosPorBanco();
        if (typeof renderFluxo === 'function') renderFluxo();
        showToast(`Lançamento excluído e saldo de ${formatCurrency(valor)} estornado com sucesso!`, 'success');

    } catch (err) {
        console.error('[deleteLancamentoAvulso] Erro:', err);
        showToast('Erro ao excluir lançamento avulso: ' + (err.message || err), 'error');
    }
};

/**
 * Alterna a expansão da tabela de Pagamentos por Banco entre o limite padrão (380px com scroll)
 * e a visão expandida completa (mostrando todas as linhas filtradas).
 */
window.toggleExpandPgBanco = function() {
    const container = document.getElementById('pgbanco-table-container');
    const textEl = document.getElementById('btn-toggle-expand-pgbanco-text');
    const iconEl = document.getElementById('btn-toggle-expand-pgbanco-icon');
    if (!container) return;

    const isExpanded = container.style.maxHeight === 'none';

    if (isExpanded) {
        container.style.maxHeight = '380px';
        if (textEl) textEl.textContent = 'Expandir tabela';
        if (iconEl) iconEl.setAttribute('data-lucide', 'chevron-down');
    } else {
        container.style.maxHeight = 'none';
        if (textEl) textEl.textContent = 'Recolher tabela';
        if (iconEl) iconEl.setAttribute('data-lucide', 'chevron-up');
    }

    if (window.lucide) lucide.createIcons();
};

/**
 * Renderiza o histórico de transferências bancárias com filtragem por banco e período,
 * atualizando a tabela e o rodapé de totalizadores.
 */
window.renderHistoricoTransferencias = async function() {
    const tbody = document.getElementById('transf-hist-tbody');
    const footerQtd = document.getElementById('transf-footer-qtd');
    const footerTotal = document.getElementById('transf-footer-total');
    if (!tbody) return;

    const bancoId   = document.getElementById('transf-filter-banco')?.value   || '';
    const direcao   = document.getElementById('transf-filter-direcao')?.value || 'ambos';
    const periodo   = document.getElementById('transf-filter-periodo')?.value || 'current_month';
    const dataIni   = document.getElementById('transf-data-ini')?.value       || '';
    const dataFim   = document.getElementById('transf-data-fim')?.value       || '';

    // Validação estrita do período personalizado
    if (periodo === 'custom') {
        if (!dataIni && !dataFim) {
            tbody.innerHTML = `<tr><td colspan="6" class="table-empty" style="padding: 1.5rem; color: #d97706;"><i data-lucide="calendar" style="width: 18px; height: 18px; vertical-align: middle; margin-right: 6px;"></i> Por favor, informe o intervalo de datas do período personalizado e clique em <b>Gerar</b>.</td></tr>`;
            if (footerQtd) footerQtd.textContent = '0';
            if (footerTotal) footerTotal.textContent = 'R$ 0,00';
            if (window.lucide) lucide.createIcons();
            showToast('Informe o período personalizado antes de clicar em Gerar.', 'warning');
            return;
        }
        if (dataIni && dataFim && dataIni > dataFim) {
            showToast('A data inicial não pode ser posterior à data final.', 'warning');
            tbody.innerHTML = `<tr><td colspan="6" class="table-empty" style="padding: 1.5rem; color: #dc2626;">A data inicial não pode ser posterior à data final.</td></tr>`;
            if (footerQtd) footerQtd.textContent = '0';
            if (footerTotal) footerTotal.textContent = 'R$ 0,00';
            return;
        }
    }

    tbody.innerHTML = `<tr><td colspan="6" class="table-empty" style="padding: 1.5rem; color: #059669;"><i data-lucide="loader-2" class="spin-animation" style="width: 18px; height: 18px; vertical-align: middle; margin-right: 6px;"></i> Carregando transferências...</td></tr>`;
    if (window.lucide) lucide.createIcons();

    try {
        if (!supabaseClient) throw new Error('Supabase não inicializado.');

        const today = new Date();
        const todayStr = getLocalDateStr(today);

        function inTransfPeriod(dateStr) {
            if (!dateStr) return false;
            const dStr = dateStr.slice(0, 10);
            if (periodo === 'all') return true;
            if (periodo === 'today') return dStr === todayStr;
            if (periodo === 'yesterday') {
                const yest = new Date();
                yest.setDate(yest.getDate() - 1);
                return dStr === getLocalDateStr(yest);
            }
            if (periodo === 'current_month') {
                return dStr.substring(0, 7) === todayStr.substring(0, 7);
            }
            if (periodo === 'last_month') {
                const lm = new Date();
                lm.setMonth(lm.getMonth() - 1);
                return dStr.substring(0, 7) === getLocalDateStr(lm).substring(0, 7);
            }
            if (periodo === 'custom') {
                if (dataIni && dStr < dataIni) return false;
                if (dataFim && dStr > dataFim) return false;
                return true;
            }
            return true;
        }

        // Busca da View Otimizada no banco com nomes de contas resolvidos
        const { data: transferencias, error } = await supabaseClient
            .from('view_transferencias_detalhada')
            .select('*')
            .order('data_transferencia', { ascending: false })
            .order('created_at', { ascending: false })
            .limit(2000);

        if (error) throw error;

        // Filtra em memória pelos critérios selecionados
        const filtered = (transferencias || []).filter(t => {
            if (bancoId) {
                if (direcao === 'origem' && t.conta_origem_id !== bancoId) return false;
                if (direcao === 'destino' && t.conta_destino_id !== bancoId) return false;
                if (direcao === 'ambos' && t.conta_origem_id !== bancoId && t.conta_destino_id !== bancoId) return false;
            }

            if (!inTransfPeriod(t.data_transferencia)) return false;

            return true;
        });

        // Salva para exportação imediata
        window._transfCurrentGeneratedItems = filtered;

        const totalQtd = filtered.length;
        const totalValor = filtered.reduce((acc, t) => acc + (parseFloat(t.valor) || 0), 0);

        if (footerQtd) footerQtd.textContent = `${totalQtd} ${totalQtd === 1 ? 'transferência' : 'transferências'}`;
        if (footerTotal) footerTotal.textContent = formatCurrency(totalValor);

        if (!filtered.length) {
            tbody.innerHTML = `<tr><td colspan="6" class="table-empty" style="color: #64748b; padding: 2rem;"><i data-lucide="search-x" style="width: 18px; height: 18px; vertical-align: middle; margin-right: 6px; color: #f59e0b;"></i> Nenhuma transferência encontrada para os filtros selecionados.</td></tr>`;
            if (window.lucide) lucide.createIcons();
            return;
        }

        tbody.innerHTML = filtered.map(t => {
            const origemNome  = t.conta_origem_nome || '—';
            const destinoNome = t.conta_destino_nome || '—';
            const dataFmt = t.data_transferencia ? formatDate(t.data_transferencia) : '—';

            return `<tr>
                <td style="font-size:0.78rem; white-space:nowrap; color: #334155; font-weight:600;">${dataFmt}</td>
                <td style="font-size:0.78rem; font-weight:600; color: #0f172a;">${origemNome}</td>
                <td style="font-size:0.78rem; font-weight:600; color: #059669;">${destinoNome}</td>
                <td style="text-align:right; font-weight:800; color: #059669; font-size:0.88rem;">${formatCurrency(t.valor)}</td>
                <td style="font-size:0.75rem; color: #64748b; max-width:240px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${(t.descricao || '').replace(/"/g, '&quot;')}">${t.descricao || '—'}</td>
                <td style="text-align:center;">
                    <button onclick="deleteTransferencia('${t.id}')" title="Estornar transferência"
                        style="background: #fee2e2; color: #dc2626; border: 1px solid #fca5a5; border-radius:6px; padding:3px 8px; cursor:pointer; font-size:0.7rem; font-weight:700; display:inline-flex; align-items:center; gap:4px; transition:all 0.2s;"
                        onmouseover="this.style.background='#fecaca'" onmouseout="this.style.background='#fee2e2'">
                        <i data-lucide="undo-2" style="width:11px;height:11px;"></i> Estornar
                    </button>
                </td>
            </tr>`;
        }).join('');

        if (window.lucide) lucide.createIcons();

    } catch (err) {
        console.error('[renderHistoricoTransferencias] Erro:', err);
        tbody.innerHTML = `<tr><td colspan="6" class="table-empty" style="color: #dc2626;">Erro ao carregar: ${err.message || err}</td></tr>`;
        if (footerQtd) footerQtd.textContent = '0';
        if (footerTotal) footerTotal.textContent = 'R$ 0,00';
    }
};

/** Alterna visibilidade do dropdown de exportação de Transferências */
window.toggleExportTransfDropdown = function() {
    const dropdown = document.getElementById('exportTransfDropdown');
    if (!dropdown) return;
    if (dropdown.style.display === 'none' || !dropdown.style.display) {
        dropdown.style.display = 'block';
        if (window.lucide) lucide.createIcons();
    } else {
        dropdown.style.display = 'none';
    }
};

/** Alterna visibilidade do dropdown de exportação de Pagamentos por Banco */
window.toggleExportPgBancoDropdown = function() {
    const dropdown = document.getElementById('exportPgBancoDropdown');
    if (!dropdown) return;
    if (dropdown.style.display === 'none' || !dropdown.style.display) {
        dropdown.style.display = 'block';
        if (window.lucide) lucide.createIcons();
    } else {
        dropdown.style.display = 'none';
    }
};

// Fechar dropdowns de exportação ao clicar fora
document.addEventListener('click', function(e) {
    const dropdownPg = document.getElementById('exportPgBancoDropdown');
    const btnPg = document.getElementById('btn-export-pgbanco');
    if (dropdownPg && btnPg && !btnPg.contains(e.target) && !dropdownPg.contains(e.target)) {
        dropdownPg.style.display = 'none';
    }

    const dropdownTransf = document.getElementById('exportTransfDropdown');
    const btnTransf = document.getElementById('btn-export-transf');
    if (dropdownTransf && btnTransf && !btnTransf.contains(e.target) && !dropdownTransf.contains(e.target)) {
        dropdownTransf.style.display = 'none';
    }
});

/**
 * Exporta a tabela "Pagamentos por Banco" exatamente com os filtros e dados ativos na tela.
 */
window.exportPgBanco = async function(format) {
    const dropdown = document.getElementById('exportPgBancoDropdown');
    if (dropdown) dropdown.style.display = 'none';

    const bancoId   = document.getElementById('pgbanco-filter-banco')?.value   || '';
    const tipoFil   = document.getElementById('pgbanco-filter-tipo')?.value    || '';
    const statusFil = document.getElementById('pgbanco-filter-status')?.value  || '';
    const periodo   = document.getElementById('pgbanco-filter-periodo')?.value || 'current_month';
    const dataIni   = document.getElementById('pgbanco-data-ini')?.value       || '';
    const dataFim   = document.getElementById('pgbanco-data-fim')?.value       || '';
    const modo      = document.getElementById('pgbanco-filter-modo')?.value    || 'acumulativo';
    const isAcumulativo = modo === 'acumulativo';

    if (periodo === 'custom' && !dataIni && !dataFim) {
        showToast('Por favor, informe o período personalizado e clique em "Gerar" antes de exportar.', 'warning');
        return;
    }

    // Se ainda não gerou ou não há dados em memória, aciona a geração
    if (!window._pgBancoCurrentGeneratedItems) {
        await window.renderPagamentosPorBanco();
    }

    const items = window._pgBancoCurrentGeneratedItems || [];

    if (!items.length) {
        showToast('Nenhum dado encontrado para exportação. Clique em "Gerar" para filtrar os registros.', 'warning');
        return;
    }

    const STATUS_MAP = { ABERTO: 'Aberto', PAGO: 'Pago', PARCIAL: 'Parcial', CANCELADO: 'Cancelado', ATRASADO: 'Atrasado' };
    let totalPagar = 0, totalReceber = 0;

    items.forEach(row => {
        if (row.isTransferencia) {
            if (row.valor < 0) totalPagar += Math.abs(row.valor);
            else totalReceber += row.valor;
        } else {
            if (row.tipo === 'PAGAR') totalPagar += row.valor;
            else totalReceber += row.valor;
        }
    });
    const saldoTotal = totalReceber - totalPagar;
    const saldoAnteriorTotal = _calcPgBancoSaldoAnteriorTotal(window._pgBancoLastContext?.bancoPeriodTotals, bancoId);
    const saldoAcumulado = saldoAnteriorTotal + saldoTotal;
    const modoLabel = isAcumulativo ? 'Acumulativo (com Saldo Anterior)' : 'Somente do Período';

    // Obter rótulos dos filtros aplicados para o cabeçalho
    const bancoObj = (state.contas || []).find(c => c.id === bancoId);
    const bancoLabel = bancoObj ? bancoObj.nome : 'Todos os Bancos';
    let tipoLabel = 'Pagar + Receber + Transf.';
    if (tipoFil === 'PAGAR') tipoLabel = 'Somente Saídas (Pagar)';
    else if (tipoFil === 'RECEBER') tipoLabel = 'Somente Entradas (Receber)';
    else if (tipoFil === 'TRANSFERENCIA') tipoLabel = 'Somente Transferências';

    const statusLabel = statusFil === 'PAGO' ? 'Pagas / Concluídas' : (statusFil === 'ABERTO' ? 'Abertas' : 'Todos os Status');
    
    let periodoLabel = 'Mês Atual';
    if (periodo === 'today') periodoLabel = 'Hoje';
    else if (periodo === 'yesterday') periodoLabel = 'Ontem';
    else if (periodo === 'last_month') periodoLabel = 'Mês Anterior';
    else if (periodo === 'custom') periodoLabel = `Personalizado (${formatDate(dataIni)} até ${formatDate(dataFim)})`;

    if (format === 'excel') {
        const rows = [
            ['FROTALINK - RELATÓRIO DE PAGAMENTOS POR BANCO'],
            [`Gerado em: ${new Date().toLocaleDateString('pt-BR')} às ${new Date().toLocaleTimeString('pt-BR')}`],
            [`Filtros: Banco: ${bancoLabel} | Tipo: ${tipoLabel} | Status: ${statusLabel} | Período: ${periodoLabel} | Modo: ${modoLabel}`],
            [],
            ['Banco', 'Vencimento', 'Data Pagamento', 'Favorecido / Cliente', 'Descrição', 'Tipo', 'Valor (R$)', 'Status']
        ];

        items.forEach(row => {
            rows.push([
                row.bancoNome,
                row.vencStr ? formatDate(row.vencStr) : '—',
                row.pgtoStr ? formatDate(row.pgtoStr) : '—',
                row.entidade || '—',
                row.descricao || '—',
                row.tipo,
                row.valor,
                STATUS_MAP[row.status] || row.status
            ]);
        });

        rows.push([]);
        rows.push(['TOTAIS:', '', '', '', '', '', '', '']);
        if (isAcumulativo) {
            rows.push(['Saldo Anterior:', saldoAnteriorTotal]);
            rows.push(['Saídas / A Pagar:', totalPagar]);
            rows.push(['Entradas / A Receber:', totalReceber]);
            rows.push(['Resultado do Período:', saldoTotal]);
            rows.push(['Saldo Acumulado:', saldoAcumulado]);
        } else {
            rows.push(['Saídas / A Pagar:', totalPagar]);
            rows.push(['Entradas / A Receber:', totalReceber]);
            rows.push(['Saldo do Período:', saldoTotal]);
        }

        try {
            const ws = XLSX.utils.aoa_to_sheet(rows);
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, "Pagamentos por Banco");
            XLSX.writeFile(wb, `Pagamentos_Por_Banco_${new Date().toISOString().slice(0, 10)}.xlsx`);
            showToast("Relatório exportado em Excel com sucesso!", "success");
        } catch (e) {
            showToast("Falha ao exportar excel: " + e.message, "error");
        }
    } else if (format === 'pdf') {
        try {
            const { jsPDF } = window.jspdf;
            const doc = new jsPDF('p', 'mm', 'a4');
            const pageWidth = doc.internal.pageSize.getWidth();
            const margin = 10;

            // 1. Header do PDF
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(14);
            doc.setTextColor(5, 150, 105); // Verde FrotaLink
            doc.text("FROTALINK • GESTÃO FINANCEIRA", margin, 16);

            doc.setFontSize(11);
            doc.setTextColor(15, 23, 42);
            doc.text("Relatório de Movimentações e Pagamentos por Banco", margin, 23);

            doc.setFont('helvetica', 'normal');
            doc.setFontSize(7.5);
            doc.setTextColor(100, 116, 139);
            doc.text(`Gerado em ${new Date().toLocaleDateString('pt-BR')} às ${new Date().toLocaleTimeString('pt-BR')}`, pageWidth - margin, 16, { align: 'right' });

            // Linha divisória
            doc.setDrawColor(226, 232, 240);
            doc.setLineWidth(0.4);
            doc.line(margin, 26, pageWidth - margin, 26);

            // 2. Filtros Aplicados
            doc.setFontSize(7.2);
            doc.setTextColor(51, 65, 85);
            const filtroTexto = `Filtros: Banco: ${bancoLabel}   |   Tipo: ${tipoLabel}   |   Status: ${statusLabel}   |   Período: ${periodoLabel}   |   Modo: ${modoLabel}`;
            doc.text(filtroTexto, margin, 31);

            // 3. Tabela com jsPDF-AutoTable
            const body = items.map(row => {
                let valorStr = '';
                if (row.isTransferencia) {
                    valorStr = row.valor < 0 ? `- ${formatCurrency(Math.abs(row.valor))}` : `+ ${formatCurrency(row.valor)}`;
                } else {
                    valorStr = formatCurrency(row.valor);
                }
                return [
                    row.bancoNome,
                    row.vencStr ? formatDate(row.vencStr) : '—',
                    row.pgtoStr ? formatDate(row.pgtoStr) : '—',
                    row.entidade || '—',
                    row.descricao || '—',
                    row.tipo,
                    valorStr,
                    STATUS_MAP[row.status] || row.status
                ];
            });

            doc.autoTable({
                startY: 34,
                margin: { left: margin, right: margin, bottom: 18 },
                head: [['BANCO', 'VENCIMENTO', 'DATA PGTO', 'FAVORECIDO / CLIENTE', 'DESCRIÇÃO', 'TIPO', 'VALOR', 'STATUS']],
                body: body,
                theme: 'plain',
                headStyles: {
                    fillColor: [240, 253, 244],
                    textColor: [5, 150, 105],
                    fontStyle: 'bold',
                    fontSize: 7,
                    halign: 'left',
                    cellPadding: { top: 2.8, right: 1.2, bottom: 2.8, left: 1.2 }
                },
                styles: {
                    fontSize: 6.8,
                    cellPadding: { top: 2.2, right: 1.2, bottom: 2.2, left: 1.2 },
                    textColor: [15, 23, 42],
                    lineColor: [241, 245, 249],
                    lineWidth: 0.2,
                    valign: 'middle'
                },
                columnStyles: {
                    0: { cellWidth: 24, fontStyle: 'bold' },
                    1: { cellWidth: 20, halign: 'center' },
                    2: { cellWidth: 20, halign: 'center', fontStyle: 'bold' },
                    3: { cellWidth: 33 },
                    4: { cellWidth: 32 },
                    5: { cellWidth: 20, halign: 'center', fontStyle: 'bold' },
                    6: { cellWidth: 24, halign: 'right', fontStyle: 'bold' },
                    7: { cellWidth: 17, halign: 'center' }
                },
                didParseCell: function(data) {
                    if (data.section === 'body') {
                        if (data.column.index === 5) {
                            const rawTipo = String(data.cell.raw || '');
                            if (rawTipo.includes('PAGAR') || rawTipo.includes('SAÍDA')) {
                                data.cell.styles.textColor = [220, 38, 38];
                            } else {
                                data.cell.styles.textColor = [5, 150, 105];
                            }
                        }
                        if (data.column.index === 6) {
                            const rawVal = String(data.cell.raw || '');
                            if (rawVal.startsWith('-')) {
                                data.cell.styles.textColor = [220, 38, 38];
                            }
                        }
                        if (data.column.index === 7) {
                            if (data.cell.raw === 'Pago') data.cell.styles.textColor = [5, 150, 105];
                            else if (data.cell.raw === 'Aberto') data.cell.styles.textColor = [217, 119, 6];
                            else if (data.cell.raw === 'Atrasado') data.cell.styles.textColor = [220, 38, 38];
                        }
                    }
                },
                didDrawPage: function(data) {
                    doc.setFontSize(7);
                    doc.setTextColor(148, 163, 184);
                    doc.text(`Página ${doc.internal.getNumberOfPages()}`, pageWidth - margin, 290, { align: 'right' });
                    doc.text('FrotaLink • Movimentações Financeiras', margin, 290);
                }
            });

            // 4. Totais no Rodapé da última página
            let finalY = doc.lastAutoTable.finalY + 6;
            const boxHeight = isAcumulativo ? 14.5 : 9.5;
            if (finalY + boxHeight > 282) {
                doc.addPage();
                finalY = 20;
            }

            doc.setFillColor(248, 250, 252);
            doc.setDrawColor(226, 232, 240);
            doc.setLineWidth(0.3);
            doc.roundedRect(margin, finalY, pageWidth - (margin * 2), boxHeight, 2, 2, 'FD');

            doc.setFontSize(7.8);
            doc.setFont('helvetica', 'bold');

            if (isAcumulativo) {
                const row1Y = finalY + 5.2;
                const row2Y = finalY + 11.0;

                doc.setTextColor(saldoAnteriorTotal >= 0 ? 51 : 220, saldoAnteriorTotal >= 0 ? 65 : 38, saldoAnteriorTotal >= 0 ? 85 : 38);
                doc.text(`Saldo Anterior: ${formatCurrency(saldoAnteriorTotal)}`, margin + 6, row1Y);

                doc.setTextColor(saldoTotal >= 0 ? 5 : 220, saldoTotal >= 0 ? 150 : 38, saldoTotal >= 0 ? 105 : 38);
                doc.text(`Resultado do Período: ${saldoTotal >= 0 ? '+' : ''}${formatCurrency(saldoTotal)}`, pageWidth - margin - 6, row1Y, { align: 'right' });

                doc.setTextColor(220, 38, 38);
                doc.text(`Saídas / A Pagar: ${formatCurrency(totalPagar)}`, margin + 6, row2Y);

                doc.setTextColor(5, 150, 105);
                doc.text(`Entradas / A Receber: ${formatCurrency(totalReceber)}`, pageWidth / 2, row2Y, { align: 'center' });

                doc.setTextColor(saldoAcumulado >= 0 ? 5 : 220, saldoAcumulado >= 0 ? 150 : 38, saldoAcumulado >= 0 ? 105 : 38);
                doc.text(`Saldo Acumulado: ${formatCurrency(saldoAcumulado)}`, pageWidth - margin - 6, row2Y, { align: 'right' });
            } else {
                const textY = finalY + 6.2;

                // 1. Saídas / A Pagar (Alinhado à esquerda)
                doc.setTextColor(220, 38, 38);
                doc.text(`Saídas / A Pagar: ${formatCurrency(totalPagar)}`, margin + 6, textY);

                // 2. Entradas / A Receber (Centralizado)
                doc.setTextColor(5, 150, 105);
                doc.text(`Entradas / A Receber: ${formatCurrency(totalReceber)}`, pageWidth / 2, textY, { align: 'center' });

                // 3. Saldo do Período (Alinhado à direita)
                doc.setTextColor(saldoTotal >= 0 ? 5 : 220, saldoTotal >= 0 ? 150 : 38, saldoTotal >= 0 ? 105 : 38);
                doc.text(`Saldo do Período: ${formatCurrency(saldoTotal)}`, pageWidth - margin - 6, textY, { align: 'right' });
            }

            doc.save(`Pagamentos_Por_Banco_${new Date().toISOString().slice(0, 10)}.pdf`);
            showToast("Relatório exportado em PDF com sucesso!", "success");
        } catch (e) {
            console.error(e);
            showToast("Falha ao exportar PDF: " + e.message, "error");
        }
    }
};

/**
 * Exporta a tabela "Histórico de Transferências" com os filtros e dados ativos na tela.
 */
window.exportTransferencias = async function(format) {
    const dropdown = document.getElementById('exportTransfDropdown');
    if (dropdown) dropdown.style.display = 'none';

    const bancoId   = document.getElementById('transf-filter-banco')?.value   || '';
    const direcao   = document.getElementById('transf-filter-direcao')?.value || 'ambos';
    const periodo   = document.getElementById('transf-filter-periodo')?.value || 'current_month';
    const dataIni   = document.getElementById('transf-data-ini')?.value       || '';
    const dataFim   = document.getElementById('transf-data-fim')?.value       || '';

    if (periodo === 'custom' && !dataIni && !dataFim) {
        showToast('Por favor, informe o período personalizado e clique em "Gerar" antes de exportar.', 'warning');
        return;
    }

    if (!window._transfCurrentGeneratedItems) {
        await window.renderHistoricoTransferencias();
    }

    const items = window._transfCurrentGeneratedItems || [];

    if (!items.length) {
        showToast('Nenhum dado encontrado para exportação.', 'warning');
        return;
    }

    const totalQtd = items.length;
    const totalValor = items.reduce((acc, t) => acc + (parseFloat(t.valor) || 0), 0);

    const bancoObj = (state.contas || []).find(c => c.id === bancoId);
    const bancoLabel = bancoObj ? bancoObj.nome : 'Todos os Bancos';
    let direcaoLabel = 'Origem ou Destino';
    if (direcao === 'origem') direcaoLabel = 'Somente Origem (Saída)';
    else if (direcao === 'destino') direcaoLabel = 'Somente Destino (Entrada)';

    let periodoLabel = 'Mês Atual';
    if (periodo === 'today') periodoLabel = 'Hoje';
    else if (periodo === 'yesterday') periodoLabel = 'Ontem';
    else if (periodo === 'last_month') periodoLabel = 'Mês Anterior';
    else if (periodo === 'all') periodoLabel = 'Todos os Períodos';
    else if (periodo === 'custom') periodoLabel = `Personalizado (${formatDate(dataIni)} até ${formatDate(dataFim)})`;

    if (format === 'excel') {
        const rows = [
            ['FROTALINK - HISTÓRICO DE TRANSFERÊNCIAS BANCÁRIAS'],
            [`Gerado em: ${new Date().toLocaleDateString('pt-BR')} às ${new Date().toLocaleTimeString('pt-BR')}`],
            [`Filtros: Banco: ${bancoLabel} | Direção: ${direcaoLabel} | Período: ${periodoLabel}`],
            [],
            ['Data', 'Conta Origem', 'Conta Destino', 'Valor (R$)', 'Descrição']
        ];

        items.forEach(t => {
            rows.push([
                t.data_transferencia ? formatDate(t.data_transferencia) : '—',
                t.conta_origem_nome || '—',
                t.conta_destino_nome || '—',
                parseFloat(t.valor) || 0,
                t.descricao || '—'
            ]);
        });

        rows.push([]);
        rows.push(['TOTAIS:', '', '', '', '']);
        rows.push(['Quantidade de Transferências:', totalQtd]);
        rows.push(['Volume Total Transferido:', totalValor]);

        try {
            const ws = XLSX.utils.aoa_to_sheet(rows);
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, "Transferências");
            XLSX.writeFile(wb, `Transferencias_Bancarias_${new Date().toISOString().slice(0, 10)}.xlsx`);
            showToast("Relatório de transferências exportado em Excel com sucesso!", "success");
        } catch (e) {
            showToast("Falha ao exportar excel: " + e.message, "error");
        }
    } else if (format === 'pdf') {
        try {
            const { jsPDF } = window.jspdf;
            const doc = new jsPDF('p', 'mm', 'a4');
            const pageWidth = doc.internal.pageSize.getWidth();
            const margin = 10;

            // 1. Header do PDF
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(14);
            doc.setTextColor(5, 150, 105); // Verde FrotaLink
            doc.text("FROTALINK • GESTÃO FINANCEIRA", margin, 16);

            doc.setFontSize(11);
            doc.setTextColor(15, 23, 42);
            doc.text("Relatório de Histórico de Transferências Bancárias", margin, 23);

            doc.setFont('helvetica', 'normal');
            doc.setFontSize(7.5);
            doc.setTextColor(100, 116, 139);
            doc.text(`Gerado em ${new Date().toLocaleDateString('pt-BR')} às ${new Date().toLocaleTimeString('pt-BR')}`, pageWidth - margin, 16, { align: 'right' });

            // Linha divisória
            doc.setDrawColor(226, 232, 240);
            doc.setLineWidth(0.4);
            doc.line(margin, 26, pageWidth - margin, 26);

            // 2. Filtros Aplicados
            doc.setFontSize(7.2);
            doc.setTextColor(51, 65, 85);
            const filtroTexto = `Filtros: Banco: ${bancoLabel}   |   Direção: ${direcaoLabel}   |   Período: ${periodoLabel}`;
            doc.text(filtroTexto, margin, 31);

            // 3. Tabela com jsPDF-AutoTable
            const body = items.map(t => [
                t.data_transferencia ? formatDate(t.data_transferencia) : '—',
                t.conta_origem_nome || '—',
                t.conta_destino_nome || '—',
                formatCurrency(t.valor),
                t.descricao || '—'
            ]);

            doc.autoTable({
                startY: 34,
                margin: { left: margin, right: margin, bottom: 18 },
                head: [['DATA', 'CONTA ORIGEM', 'CONTA DESTINO', 'VALOR', 'DESCRIÇÃO']],
                body: body,
                theme: 'plain',
                headStyles: {
                    fillColor: [240, 253, 244],
                    textColor: [5, 150, 105],
                    fontStyle: 'bold',
                    fontSize: 7.2,
                    halign: 'left',
                    cellPadding: { top: 2.8, right: 1.5, bottom: 2.8, left: 1.5 }
                },
                styles: {
                    fontSize: 7,
                    cellPadding: { top: 2.2, right: 1.5, bottom: 2.2, left: 1.5 },
                    textColor: [15, 23, 42],
                    lineColor: [241, 245, 249],
                    lineWidth: 0.2,
                    valign: 'middle'
                },
                columnStyles: {
                    0: { cellWidth: 22, halign: 'center', fontStyle: 'bold' },
                    1: { cellWidth: 42, fontStyle: 'bold' },
                    2: { cellWidth: 42, fontStyle: 'bold', textColor: [5, 150, 105] },
                    3: { cellWidth: 28, halign: 'right', fontStyle: 'bold', textColor: [5, 150, 105] },
                    4: { cellWidth: 56 }
                },
                foot: [[
                    { content: `TOTAL DE TRANSFERÊNCIAS: ${totalQtd}`, colSpan: 3, styles: { halign: 'left', fontStyle: 'bold', textColor: [51, 65, 85], fontSize: 7.2 } },
                    { content: formatCurrency(totalValor), styles: { halign: 'right', fontStyle: 'bold', textColor: [5, 150, 105], fontSize: 7.5 } },
                    { content: '', styles: {} }
                ]],
                footStyles: {
                    fillColor: [248, 250, 252],
                    lineColor: [226, 232, 240],
                    lineWidth: 0.3
                },
                didDrawPage: function(data) {
                    doc.setFontSize(7);
                    doc.setFont('helvetica', 'normal');
                    doc.setTextColor(148, 163, 184);
                    doc.text('FrotaLink • Gestão Financeira Inteligente', margin, doc.internal.pageSize.getHeight() - 7);
                    doc.text(`Página ${doc.internal.getNumberOfPages()}`, pageWidth - margin, doc.internal.pageSize.getHeight() - 7, { align: 'right' });
                }
            });

            doc.save(`Transferencias_Bancarias_${new Date().toISOString().slice(0, 10)}.pdf`);
            showToast("Relatório de transferências exportado em PDF com sucesso!", "success");
        } catch (e) {
            console.error('[exportTransferencias] Erro ao exportar PDF:', e);
            showToast("Falha ao exportar PDF: " + e.message, "error");
        }
    }
};
